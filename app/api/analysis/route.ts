import {
  ANALYSIS_ASK,
  ANALYSIS_CALL,
  ANALYSIS_SCHEMA,
  ANALYSIS_SYSTEM_PROMPT,
  alertContext,
  allowedAnalysis,
  isAnalysisPart,
  parseAnalysis,
  type AnalysisFrame,
} from "@/lib/analysis";
import { limitNote, postureFor } from "@/lib/calculator/start";
import { brandContextBlock, readBrandProfile } from "@/lib/brand-profile";
import { requireUserOrRespond } from "@/lib/dal";
import { isGeminiConfigured, thoughtTitle, type StreamEvent } from "@/lib/gemini";
import { aiSpendingStop, meteredStream } from "@/lib/ai-usage";
import { createClient } from "@/lib/supabase/server";
import type { Alert } from "@/lib/types/database";
import { ShownError, userError } from "@/lib/user-messages";

/**
 * Write one thing about one alert: what it means for the owner, or two ways to answer it.
 * Only ever because they pressed a button (ADR-0015).
 *
 * A Route Handler rather than a Server Action for the same reason chat is one: it takes ten
 * seconds or more, and a button that says "working…" for that long reads as broken. An
 * action returns once. This streams the model's own reasoning steps as it works through
 * them, by title ("Evaluating the Options"), so the person waiting sees where it is, not an
 * animation pretending to know.
 *
 * Saves on completion, upserting on `alert_id`: one row per alert, holding both parts. Only
 * the part that was asked for is written, so the other stays, and asking again replaces it. Nothing is saved from a partial answer: half a JSON
 * document is worth nothing, so a cut-off run ends in an error, not a fragment.
 */

function encodeFrame(frame: AnalysisFrame): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(frame)}\n`);
}

export async function POST(request: Request) {
  const unauthorized = await requireUserOrRespond();
  if (unauthorized) return unauthorized;

  if (!isGeminiConfigured()) {
    return Response.json(
      { error: "AI is not set up yet. GEMINI_API_KEY is missing. The alerts themselves are unaffected." },
      { status: 503 },
    );
  }

  let body: { alertId?: unknown; part?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }

  const { alertId, part } = body;
  if (!isAnalysisPart(part)) return Response.json({ error: "Say what to write." }, { status: 400 });
  if (typeof alertId !== "number" || !Number.isInteger(alertId) || alertId <= 0) {
    return Response.json({ error: "Say which alert this is about." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: alertRow, error: alertError } = await supabase
    .from("alerts")
    .select("*")
    .eq("id", alertId)
    .maybeSingle();

  if (alertError) return Response.json({ error: userError("read_alert_failed", alertError.message, "Couldn't read that alert. Try again.") }, { status: 500 });
  if (!alertRow) return Response.json({ error: "That alert no longer exists." }, { status: 404 });

  const stop = await aiSpendingStop(supabase);
  if (stop) return Response.json({ error: stop.error }, { status: stop.status });

  const [brandContext, profile] = await Promise.all([brandContextBlock(), readBrandProfile()]);
  const alert = alertRow as Alert;
  const prompt = `${brandContext}${[alertContext(alert), limitNote(profile, alert), ANALYSIS_ASK[part]].filter(Boolean).join("\n\n")}`;

  // Stops the upstream request when the reader goes away, so closing the page
  // stops spending tokens on an analysis nobody will see.
  const upstream = new AbortController();
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: AnalysisFrame) => {
        try {
          controller.enqueue(encodeFrame(frame));
        } catch {
          // The reader has gone; there is nobody to tell.
        }
      };

      try {
        let text = "";
        let lastTitle: string | null = null;
        let writing = false;
        let finished: Extract<StreamEvent, { type: "done" }> | null = null;

        for await (const event of meteredStream(supabase, "analysis", [{ role: "user", content: prompt }], {
          ...ANALYSIS_CALL,
          system: ANALYSIS_SYSTEM_PROMPT[part],
          schema: ANALYSIS_SCHEMA[part],
          signal: upstream.signal,
        })) {
          if (event.type === "thinking") {
            const title = thoughtTitle(event.text);
            if (title && title !== lastTitle) {
              lastTitle = title;
              send({ type: "phase", title });
            }
          } else if (event.type === "text") {
            text += event.text;
            if (!writing) {
              writing = true;
              send({ type: "writing" });
            }
          } else if (event.type === "done") {
            finished = event;
          }
        }

        if (!finished || finished.truncated) {
          throw new ShownError("It was cut off before it finished. Try again.");
        }

        const content = parseAnalysis(part, text);
        if (!content) throw new ShownError("The answer did not come back in the expected shape. Try again.");

        // Not worth another wait to replace the part they have ruled out, so it is left out
        // unless nothing else remains.
        const allowed = allowedAnalysis(content, postureFor(profile, alert), alert);
        if (!allowed) {
          throw new ShownError(
            part === "options"
              ? "Every option it came up with goes against what you set in Store setup, or couldn't be backed up. Try again."
              : "What it wrote couldn't be backed up, so we left it out. Try again.",
          );
        }

        const { data: saved, error: saveError } = await supabase
          .from("alert_analyses")
          .upsert(
            { alert_id: alertId, ...allowed, model: finished.model, usage: finished.usage },
            { onConflict: "alert_id" },
          )
          .select()
          .single();

        if (saveError || !saved) {
          throw new Error(`Written but could not be saved: ${saveError?.message ?? "no row returned"}`);
        }

        send({ type: "done", analysis: saved });
      } catch (error) {
        if (cancelled) return;
        send({ type: "error", message: userError("analysis_failed", error, "That couldn't be finished. Try again.", { alertId, part }) });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the reader cancelling.
        }
      }
    },

    /** The operator navigated away or closed the page mid-analysis. */
    cancel() {
      cancelled = true;
      upstream.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      // Streaming through a proxy that buffers defeats the entire point.
      "X-Accel-Buffering": "no",
    },
  });
}
