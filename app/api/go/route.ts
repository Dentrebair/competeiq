import { FOLLOW_UP, isAnswerTo } from "@/lib/follow-up";
import { linkSecret, readLinkToken, type LinkClaim } from "@/lib/notify/links";
import type { JobData } from "@/lib/queue/jobs";
import { enqueue } from "@/lib/queue/intake";

/**
 * What a link in an email or a Slack message does. The owner may not be logged in there, so
 * the signature on the link is the permission: for one alert, one thing, for 30 days.
 *
 * The brand and the address come from inside the signed part, never from the request.
 */

const MAX_BODY = 6_000;
const headers = { "Cache-Control": "no-store" };
const refuse = (error: string, status: number) => Response.json({ error }, { status, headers });

/** The same thing pressed twice in a few seconds is one thing. */
const record = (data: JobData["record_action"], what: string) =>
  enqueue("record_action", data, { singletonKey: `${data.brandId}:${data.alertId}:${what}`, singletonSeconds: 5 });

function logFailure(claim: LinkClaim, error: unknown) {
  console.error(JSON.stringify({ event: "record_action_failed", alertId: claim.alertId, act: claim.act, error: error instanceof Error ? error.message : String(error) }));
}

export async function POST(request: Request) {
  const secret = linkSecret();
  if (!secret) {
    console.error(JSON.stringify({ event: "link_secret_missing" }));
    return refuse("Links aren't set up on the server yet. Open REAL-LEAD to find the alert.", 503);
  }

  let body: { token?: unknown; answer?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return refuse("That link isn't complete.", 400);
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return refuse("That link isn't complete.", 400);
    body = parsed;
  } catch {
    return refuse("That link isn't complete.", 400);
  }

  const claim = typeof body.token === "string" ? readLinkToken(body.token, secret) : null;
  if (!claim) return refuse("This link has run out or isn't complete. Open REAL-LEAD to find the alert.", 410);
  const about = { brandId: claim.brandId, alertId: claim.alertId, source: claim.source };

  if (claim.act === "open") {
    // Getting them there matters more than noting that they went.
    await record({ ...about, action: claim.what }, claim.what).catch((error) => logFailure(claim, error));
    return Response.json({ href: claim.href }, { headers });
  }

  if (claim.act === "calculate") {
    await record({ ...about, action: "open_calculator" }, "open_calculator").catch((error) => logFailure(claim, error));
    return Response.json({ start: claim.start }, { headers });
  }

  if (!(claim.ask in FOLLOW_UP)) return refuse("That link isn't complete.", 400);
  // Opening the link only asks the question. Some mail services open every link by themselves.
  if (body.answer === undefined) return Response.json({ ask: claim.ask, title: claim.title }, { headers });
  if (!isAnswerTo(claim.ask, body.answer)) return refuse("That answer wasn't recognised.", 400);
  try {
    await record({ ...about, answer: body.answer }, body.answer);
  } catch (error) {
    logFailure(claim, error);
    return refuse("Couldn't save your answer. Try again in a moment.", 503);
  }
  return Response.json({ ok: true }, { headers });
}
