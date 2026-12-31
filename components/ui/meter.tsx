import { BAR, type Hue } from "@/components/ui/hue";

/** How much of a limit is used, as words first and a bar second. A limit of 0 means switched off. */
export function Meter({ label, hue, used, limit, note, money = false }: { label: string; hue: Hue; used: number; limit: number; note?: string; money?: boolean }) {
  const show = (value: number) => (money ? `$${value.toFixed(2)}` : String(value));
  const share = limit > 0 ? Math.min(1, used / limit) : 0;
  return (
    <div>
      <dt className="text-base font-semibold text-ink">{label}</dt>
      <dd>
        <p className="tabular mt-0.5 text-base text-ink-muted">
          {limit > 0 ? `${show(used)} of ${show(limit)} used${share === 1 ? ", none left" : ""}` : "Not switched on for your account"}
        </p>
        {limit > 0 ? (
          <span aria-hidden className="mt-2 block h-2 overflow-hidden rounded-full bg-fill">
            <span className={`block h-full rounded-full ${BAR[share === 1 ? "red" : hue]}`} style={{ width: `${share * 100}%` }} />
          </span>
        ) : null}
        {note ? <p className="mt-2 text-sm text-ink-muted">{note}</p> : null}
      </dd>
    </div>
  );
}
