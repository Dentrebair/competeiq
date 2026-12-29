import { readStoreDraft, readStoreDraftFromDescription, saveBrandProfile } from "@/app/actions/onboarding";
import { aiSpendingStop } from "@/lib/ai-usage";
import { requireUserOrRespond } from "@/lib/dal";
import { MAX_SEARCH_ROUNDS } from "@/lib/discovery-config";
import type { DiscoveryFrame, DiscoveryRequest } from "@/lib/discovery-frames";
import { createProgress } from "@/lib/discovery-progress";
import { alternativesPrompt, bareDomain, profilePrompt, runDiscovery } from "@/lib/discovery";
import { isGeminiConfigured } from "@/lib/gemini";
import { MAX_DESCRIPTION_CHARS, MAX_URL_CHARS, classifyStoreInput } from "@/lib/store-input";
import { createClient } from "@/lib/supabase/server";
import type { BrandProfile } from "@/lib/types/database";

/**
 * Find competitors, streaming what it is doing.
 *
 * A Route Handler rather than a Server Action for the same reason chat and
 * analysis are: it takes up to three and a half minutes, and an action returns
 * once, which leaves a person watching nothing. This sends each real step as it
 * happens (the web searches, each store as it is checked, the matches as they are
 * scored) and the best suggestions after every round, so the first are readable in
 * about a minute while it keeps looking for stronger ones.
 *
 * Everything found is saved as it goes, so closing the page, or stopping, keeps it.
 */

function encodeFrame(frame: DiscoveryFrame): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(frame)}\n`);
}

function parseRequest(body: unknown): DiscoveryRequest | string {
  if (!body || typeof body !== "object") return "Say what to search for.";
  const { mode, input, name, url } = body as Record<string, unknown>;

  if (mode === "profile") return { mode };

  if (mode === "input") {
    if (typeof input !== "string" || classifyStoreInput(input) === "empty") {
      return "Enter your website address, or describe your business.";
    }
    const kind = classifyStoreInput(input);
    if (kind === "url" && input.trim().length > MAX_URL_CHARS) return "That web address is too long.";
    if (kind === "description" && input.trim().length > MAX_DESCRIPTION_CHARS) {
      return `Keep the description under ${MAX_DESCRIPTION_CHARS} characters.`;
    }
    return { mode, input };
  }

  if (mode === "alternatives") {
    if (typeof name !== "string" || !name.trim() || typeof url !== "string" || !url.trim()) {
      return "Say which site to find alternatives for.";
    }
    return { mode, name: name.trim().slice(0, 120), url: url.trim().slice(0, MAX_URL_CHARS) };
  }

  return "Unknown search.";
}

export async function POST(request: Request) {
  const unauthorized = await requireUserOrRespond();
  if (unauthorized) return unauthorized;

  if (!isGeminiConfigured()) {
    return Response.json(
      { error: "Competitor suggestions need GEMINI_API_KEY. You can still add competitors by hand." },
      { status: 503 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }

  const parsed = parseRequest(raw);
  if (typeof parsed === "string") return Response.json({ error: parsed }, { status: 400 });
  const req = parsed;

  const supabase = await createClient();
  const stop = await aiSpendingStop(supabase);
  if (stop) return Response.json({ error: stop.error }, { status: stop.status });

  // Stops the work when the reader goes away, so closing the page stops the spend.
  const upstream = new AbortController();
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: DiscoveryFrame) => {
        try {
          controller.enqueue(encodeFrame(frame));
        } catch {
          // The reader has gone; there is nobody to tell.
        }
      };

      try {
        const rounds = req.mode === "alternatives" ? 1 : MAX_SEARCH_ROUNDS;
        const progress = createProgress({ profile: req.mode === "input", rounds });

        // ---- Learn the operator's business, when they just told us about it ----
        if (req.mode === "input") {
          const isUrl = classifyStoreInput(req.input) === "url";
          send({
            type: "progress",
            percent: progress.at({ stage: "profile", fraction: 0 }),
            stage: "profile",
            label: isUrl ? "Reading your store" : "Reading your description",
          });

          const draft = isUrl ? await readStoreDraft(req.input.trim()) : await readStoreDraftFromDescription(req.input);
          if (!draft.ok) {
            send({ type: "error", message: draft.error });
            return;
          }

          const saved = await saveBrandProfile(draft.draft);
          if (!saved.ok) {
            send({ type: "error", message: saved.error ?? "Could not save your store profile." });
            return;
          }

          const understood = draft.draft.categories.slice(0, 5);
          send({
            type: "activity",
            tone: "ok",
            text: understood.length
              ? `Understood your business: ${understood.join(", ")}`
              : "Saved your business as described",
          });
          send({
            type: "progress",
            percent: progress.at({ stage: "profile", fraction: 1 }),
            stage: "profile",
            label: "Saved your profile",
          });
        }

        // ---- What to search for, and what not to propose again ------------------
        const [{ data: profileRow }, { data: existing }, { data: seen }] = await Promise.all([
          supabase.from("brand_profile").select("*").limit(1).maybeSingle(),
          supabase.from("competitors").select("domain"),
          supabase.from("competitor_suggestions").select("domain"),
        ]);

        const stored = profileRow as BrandProfile | null;
        // Before launch there is no store to take categories from, so what the owner
        // plans to sell is what a match is scored on.
        const profile =
          stored?.target_niche && !stored.categories.length ? { ...stored, categories: [stored.target_niche] } : stored;
        if (req.mode !== "alternatives" && !profile) {
          send({ type: "error", message: "Tell us about your business in Store setup first. Suggestions are based on what you sell." });
          return;
        }

        // Never re-propose something already monitored or already dismissed. A product
        // that keeps suggesting the site you rejected reads as not listening.
        const excluded = new Set<string>([
          ...(req.mode === "alternatives"
            ? [bareDomain(req.url)]
            : profile?.url
              ? [bareDomain(profile.url)]
              : []),
          ...((existing ?? []) as { domain: string }[]).map((row) => row.domain),
          ...((seen ?? []) as { domain: string }[]).map((row) => row.domain),
        ]);

        const outcome = await runDiscovery({
          supabase,
          // Alternatives are unscored: they are substitutes for one specific site, not
          // the operator's own competitors, so a score against their brand would hide
          // valid answers.
          profile: req.mode === "alternatives" ? null : profile,
          promptFor: req.mode === "alternatives" ? alternativesPrompt(req.name, req.url) : profilePrompt(profile!),
          excluded,
          maxRounds: rounds,
          progress,
          signal: upstream.signal,
          emit: send,
        });

        send({ type: "progress", percent: progress.finished(), stage: "saving", label: "Done" });
        send({ type: "results", ...outcome, final: true });
      } catch (error) {
        if (cancelled) return;
        console.error(
          JSON.stringify({ event: "discovery_failed", mode: req.mode, error: error instanceof Error ? error.message : String(error) }),
        );
        send({ type: "error", message: error instanceof Error ? error.message : "The search failed." });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the reader cancelling.
        }
      }
    },

    /** The operator stopped it or left the page. Whatever was found is already saved. */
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
