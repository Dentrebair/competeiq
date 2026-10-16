import { progressColor } from "@/lib/progress-color";

/**
 * The app's one progress indicator: a ring that fills, with the percent in the
 * middle, going from red through yellow and orange to green as it completes.
 *
 * `spinning` adds a small turning arc while work is in flight, so a long stage
 * never looks stalled. `color` overrides the ramp for a finished state (a failed
 * run is red, whatever percent it reached).
 */
export function ProgressRing({
  percent,
  size = 56,
  spinning = false,
  color,
  label,
}: {
  percent: number;
  size?: number;
  spinning?: boolean;
  color?: string;
  label?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  const stroke = Math.max(4, Math.round(size / 9));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const tint = color ?? progressColor(clamped);
  const center = size / 2;

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `${clamped}% complete`}
    >
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="-rotate-90">
        <circle cx={center} cy={center} r={radius} fill="none" strokeWidth={stroke} className="stroke-border" />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className="transition-[stroke-dashoffset,stroke] duration-700 ease-out"
          style={{ stroke: tint }}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped / 100)}
        />
      </svg>
      {spinning ? (
        <svg
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          aria-hidden
          className="absolute inset-0 motion-safe:animate-spin motion-reduce:hidden [animation-duration:2.4s]"
        >
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            style={{ stroke: tint, opacity: 0.45 }}
            strokeDasharray={`${circumference * 0.12} ${circumference}`}
          />
        </svg>
      ) : null}
      <span
        className="absolute inset-0 grid place-items-center font-semibold tabular-nums text-ink"
        style={{ fontSize: Math.max(10, Math.round(size / 4.5)) }}
      >
        {clamped}%
      </span>
    </div>
  );
}
