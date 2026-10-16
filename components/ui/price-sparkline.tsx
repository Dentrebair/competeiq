/** A line of a product's recent prices. Decorative support for the numbers beside it, never the only place a value appears. */
export function PriceSparkline({ values, currency }: { values: number[]; currency: string | null }) {
  const width = 120;
  const height = 32;
  const pad = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const points = values.map((value, index) => {
    const x = pad + (index / (values.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (value - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const last = points[points.length - 1];
  const first = values[0];
  const latest = values[values.length - 1];
  const label = `Price history across ${values.length - 1} changes: ${first} to ${latest}${
    currency ? ` ${currency}` : ""
  }`;

  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} className="h-8 w-[120px] text-ink-muted">
      <polyline
        points={points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last[0]} cy={last[1]} r="2.5" className="fill-accent" />
    </svg>
  );
}
