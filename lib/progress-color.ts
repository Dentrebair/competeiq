/**
 * The colour of a progress indicator at `percent`: red at the start, through
 * yellow and orange, to green at the end. Built from the severity tokens, so it
 * follows the theme (including dark mode) instead of carrying its own hex values.
 */
const STOPS = ["var(--sev-critical)", "var(--sev-medium)", "var(--sev-high)", "var(--sev-low)"] as const;

export function progressColor(percent: number): string {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const position = (clamped / 100) * (STOPS.length - 1);
  const index = Math.min(STOPS.length - 2, Math.floor(position));
  const into = Math.round((position - index) * 100);
  if (into === 0) return STOPS[index];
  if (into === 100) return STOPS[index + 1];
  return `color-mix(in oklab, ${STOPS[index + 1]} ${into}%, ${STOPS[index]})`;
}
