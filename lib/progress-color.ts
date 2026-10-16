/**
 * The app's progress palette: a light red at the start, through yellow and
 * orange, to a grass green at 100%. Fixed colours rather than theme tokens so it
 * reads as the same bright, friendly ramp in light and dark mode.
 *
 * Interpolated in HSL, so the orange-to-green stretch passes through lime instead
 * of muddying to brown.
 */
type Stop = { at: number; h: number; s: number; l: number };

export const PROGRESS_STOPS: readonly Stop[] = [
  { at: 0, h: 2, s: 90, l: 68 }, // light red
  { at: 33, h: 48, s: 96, l: 62 }, // yellow
  { at: 66, h: 27, s: 96, l: 64 }, // orange
  { at: 100, h: 100, s: 62, l: 46 }, // grass green
];

export function progressColor(percent: number): string {
  const p = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const upper = PROGRESS_STOPS.findIndex((stop) => p <= stop.at);
  const to = PROGRESS_STOPS[upper === -1 ? PROGRESS_STOPS.length - 1 : upper];
  const from = PROGRESS_STOPS[Math.max(0, (upper === -1 ? PROGRESS_STOPS.length - 1 : upper) - 1)];
  const t = to.at === from.at ? 1 : (p - from.at) / (to.at - from.at);
  const mix = (a: number, b: number) => Math.round((a + (b - a) * t) * 10) / 10;
  return `hsl(${mix(from.h, to.h)} ${mix(from.s, to.s)}% ${mix(from.l, to.l)}%)`;
}

/**
 * How long a finished ring rests at 100% before the result replaces it, so the
 * operator sees it complete rather than vanish at 80%.
 */
export const COMPLETE_HOLD_MS = 700;

export const holdAtComplete = (ms: number = COMPLETE_HOLD_MS) => new Promise<void>((resolve) => setTimeout(resolve, ms));
