import { log, logError } from "../log";
import { getBriefingNews, takeDigestLock, writeDigestFailure } from "../db";
import { enqueueFromWorker } from "../queue-client";

/**
 * The daily briefing nobody has to ask for, one per brand.
 *
 * Off unless a brand switched automatic checks on for a competitor: until then new alerts
 * only come from checks its owner ran themselves. Skipped on a day with nothing that needs
 * attention, because a briefing about nothing costs money and trust. The writing itself is
 * generate_digest, the same job the Generate button uses.
 */
export async function dailyBriefing(): Promise<void> {
  let failure: unknown = null;
  try {
    const brands = await getBriefingNews();
    if (brands.length === 0) log("daily_briefing_skipped", { reason: "automatic_checks_off" });

    for (const { brand_id: brandId, important } of brands) {
      try {
        await briefBrand(brandId, important);
      } catch (error) {
        // One brand's failure must not cost the rest their briefing. The retry below comes
        // back for this one, and finds the others already being written.
        logError("daily_briefing_failed", error, { brandId });
        failure ??= error;
      }
    }
  } catch (error) {
    logError("daily_briefing_failed", error);
    throw error;
  }
  if (failure) throw failure;
}

async function briefBrand(brandId: string, important: number): Promise<void> {
  if (important === 0) {
    log("daily_briefing_skipped", { brandId, reason: "nothing_important" });
    return;
  }

  const digestId = await takeDigestLock(brandId);
  if (!digestId) {
    log("daily_briefing_skipped", { brandId, reason: "already_being_written" });
    return;
  }

  try {
    await enqueueFromWorker("generate_digest", { digestId }, { singletonKey: digestId });
  } catch (error) {
    // Release the lock now, or this job's own retry would find it taken.
    await writeDigestFailure(digestId, "The briefing could not be started.");
    throw error;
  }
  log("daily_briefing_requested", { brandId, digestId, important });
}
