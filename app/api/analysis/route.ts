import {
  ANALYSIS_CALL,
  ANALYSIS_SCHEMA,
  ANALYSIS_SYSTEM_PROMPT,
  alertContext,
  parseAnalysis,
  type AnalysisFrame,
} from "@/lib/analysis";
import { priceCutIn } from "@/lib/agent/guardrails";
import { brandContextBlock, readBrandProfile } from "@/lib/brand-profile";
import { requireUserOrRespond } from "@/lib/dal";
import { isGeminiConfigured, thoughtTitle, type StreamEvent } from "@/lib/gemini";
import { aiSpendingStop, meteredStream } from "@/lib/ai-usage";
import { createClient } from "@/lib/supabase/server";
import type { Alert } from "@/lib/types/database";

/**
 * Generate (or regenerate) the deeper analysis for one alert, streaming its
 * progress.
 *
 * A Route Handler rather than a Server Action for the same reason chat is one: it
 * takes 30 to 40 seconds, and a button that says "working…" for that long reads as
 * broken. An action returns once. This streams the model's own reasoning steps as
 * it works through them, by title ("Evaluating the Options"), so the person
 * waiting sees where it is, not an animation pretending to know.
 *
 * Saves on completion, upserting on `alert_id`: one analysis per alert, and asking
 * again replaces the old one rather than accumulating stale takes on a move that
 * has since been resolved. Nothing is saved from a partial answer: half a JSON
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
      { error: "Deeper analysis is not set up yet. GEMINI_API_KEY is missing. The alerts themselves are unaffected." },
      { status: 503 },
    );
  }

  let body: { alertId?: unknown };
  try {
    body = (await request.json()) as { alertId?: unknown };
  } catch {
    return Response.json({ error: "Malformed request body." }, { status: 400 });
  }

  const alertId = body.alertId;
  if (typeof alertId !== "number" || !Number.isInteger(alertId) || alertId <= 0) {
    return Response.json({ error: "Say which alert to analyse." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: alertRow, error: alertError } = await supabase
    .from("alerts")
    .select("*")
    .eq("id", alertId)
    .maybeSingle();

  if (alertError) return Response.json({ error: `Could not read that alert: ${alertError.message}` }, { status: 500 });
  if (!alertRow) return Response.json({ error: "That alert no longer exists." }, { status: 404 });

  const stop = await aiSpendingStop(supabase);
  if (stop) return Response.json({ error: stop.error }, { status: stop.status });

  const [brandContext, profile] = await Promise.all([brandContextBlock(), readBrandProfile()]);
  const prompt = `${brandContext}${alertContext(alertRow as Alert)}

Give the deeper impact reading and the alternatives.`;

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
          system: ANALYSIS_SYSTEM_PROMPT,
          schema: ANALYSIS_SCHEMA,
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
          throw new Error("The analysis was cut off before it finished. Try again.");
        }

        const content = parseAnalysis(text);
        if (!content) throw new Error("The analysis did not come back in the expected shape. Try again.");

        // An option the owner has ruled out is not a choice. Not worth another 40 seconds
        // to replace one, so it is left out unless nothing else remains.
        const alternatives = content.alternatives.filter(
          ({ approach, action }) => !priceCutIn(`${approach}\n${action}`, profile?.pricing_posture, alertRow.competitor_name),
        );
        if (alternatives.length === 0) {
          throw new Error("Every option it came up with was a price cut, which you've ruled out in Store setup. Try again.");
        }

        const { data: saved, error: saveError } = await supabase
          .from("alert_analyses")
          .upsert(
            {
              alert_id: alertId,
              alternatives,
              deeper_impact: content.deeper_impact,
              model: finished.model,
              usage: finished.usage,
            },
            { onConflict: "alert_id" },
          )
          .select()
          .single();

        if (saveError || !saved) {
          throw new Error(`Analysis generated but could not be saved: ${saveError?.message ?? "no row returned"}`);
        }

        send({ type: "done", analysis: saved });
      } catch (error) {
        if (cancelled) return;
        console.error(
          JSON.stringify({ event: "analysis_failed", alertId, error: error instanceof Error ? error.message : String(error) }),
        );
        send({ type: "error", message: error instanceof Error ? error.message : "The analysis failed." });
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
