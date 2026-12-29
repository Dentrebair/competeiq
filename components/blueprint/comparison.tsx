import type { ReactNode } from "react";

import type { StoreFigures } from "@/lib/blueprint/catalogue";
import type { PriceRow, RowStatus } from "@/lib/blueprint/price-map";
import { STATUS_LABEL, rangeLabel, type BlueprintReport } from "@/lib/blueprint/report";
import type { Storefront } from "@/lib/blueprint/storefront";
import { formatPrice } from "@/lib/format";

/** The counted half of a Launch Blueprint: tables of figures, no advice. */

type Column = { key: string; name: string; figures: StoreFigures | null; storefront: Storefront | null; sameCurrency: boolean };

function columnsOf(report: BlueprintReport): Column[] {
  const own: Column[] = report.own
    ? [{ key: "own", name: "Your store", figures: report.own.figures, storefront: report.own.storefront, sameCurrency: report.positions.length > 0 || report.rows.some((r) => r.own !== null) }]
    : [];
  return [
    ...own,
    ...report.rivals
      .filter((rival) => rival.figures)
      .map((rival) => ({ key: rival.id, name: rival.name, figures: rival.figures, storefront: rival.storefront, sameCurrency: rival.compared })),
  ];
}

const cell = "px-2.5 py-2.5 text-left align-top sm:px-3";
/** Row names wrap on a phone, so the figures beside them can be seen without scrolling. */
const rowName = `${cell} max-w-[7.5rem] sm:max-w-none`;
const NONE = <span className="text-ink-faint">Not shown</span>;

function Table({ label, head, children }: { label: string; head: ReactNode[]; children: ReactNode }) {
  return (
    // Scrolls inside its own card, so a phone never scrolls the page sideways.
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-max border-collapse text-base text-ink">
        <thead className="bg-surface-sunken text-sm text-ink-muted">
          <tr>
            {head.map((name, i) => (
              <th key={i} scope="col" className={`${cell} max-w-[200px] font-semibold`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_tr]:border-t [&_tr]:border-border">{children}</tbody>
      </table>
    </div>
  );
}

function Rows({ columns, rows }: { columns: Column[]; rows: [string, (column: Column) => ReactNode][] }) {
  return rows.map(([label, value]) => (
    <tr key={label}>
      <th scope="row" className={`${rowName} font-medium text-ink-muted`}>
        {label}
      </th>
      {columns.map((column) => (
        <td key={column.key} className={`${cell} tabular max-w-[260px]`}>
          {value(column) ?? NONE}
        </td>
      ))}
    </tr>
  ));
}

const percent = (value: number | null) => (value === null ? null : `${value}%`);

export function OffersTable({ report }: { report: BlueprintReport }) {
  const columns = columnsOf(report);
  const price = (value: number) => formatPrice(value, report.currency);
  return (
    <Table label="Offers and prices by store" head={["", ...columns.map((c) => c.name)]}>
      <Rows
        columns={columns}
        rows={[
          ["Products compared", ({ figures }) => figures?.products],
          ["Prices", ({ figures, sameCurrency }) => (!sameCurrency ? "Another currency" : figures?.price ? `${price(figures.price.min)} to ${price(figures.price.max)}` : null)],
          ["Middle price", ({ figures, sameCurrency }) => (sameCurrency && figures?.price ? price(figures.price.median) : null)],
          ["On sale", ({ figures }) => (figures?.on_sale_pct == null ? null : figures.average_discount_pct ? `${figures.on_sale_pct}%, by ${figures.average_discount_pct}% on average` : `${figures.on_sale_pct}%`)],
          ["Bundles and packs", ({ figures }) => percent(figures?.bundle_pct ?? null)],
          ["Listed in the last 90 days", ({ figures }) => (figures ? `${figures.new_90d}${figures.new_30d ? `, ${figures.new_30d} in the last 30` : ""}` : null)],
        ]}
      />
    </Table>
  );
}

const yes = (seen: boolean) => (seen ? "Yes" : <span className="text-ink-faint">Not seen</span>);

export function DemandTable({ report }: { report: BlueprintReport }) {
  const columns = columnsOf(report);
  return (
    <Table label="Demand hints and website by store" head={["", ...columns.map((c) => c.name)]}>
      <Rows
        columns={columns}
        rows={[
          ["Sold out right now", ({ figures }) => percent(figures?.sold_out_pct ?? null)],
          ["First in its best-selling order", ({ storefront }) => (storefront?.best_sellers ? storefront.best_sellers.slice(0, 3).join(", ") : null)],
          ["Free shipping", ({ storefront: s, sameCurrency }) => (!s ? null : s.free_shipping_over !== null && sameCurrency ? `Over ${formatPrice(s.free_shipping_over, report.currency)}` : yes(s.free_shipping))],
          ["Bundles on its home page", ({ storefront: s }) => s && yes(s.bundles)],
          ["Subscriptions on its home page", ({ storefront: s }) => s && yes(s.subscriptions)],
          ["Tools it uses", ({ storefront: s }) => s && (s.tools.length ? s.tools.join(", ") : yes(false))],
        ]}
      />
    </Table>
  );
}

const STATUS_STYLE: Record<RowStatus, string> = {
  open: "bg-accent-wash text-accent",
  light: "bg-sec-evidence-wash text-sec-evidence",
  shared: "bg-surface-sunken text-ink-muted",
  single: "bg-sec-evidence-wash text-sec-evidence",
  crowded: "bg-sev-high-wash text-sev-high",
};

export function StatusTag({ status }: { status: RowStatus }) {
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-sm font-medium ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}

export function PriceMapTable({ report }: { report: BlueprintReport }) {
  const rivals = report.rivals.filter((rival) => rival.compared);
  const showOwn = report.rows.some((row) => row.own !== null);
  return (
    <Table
      label="Where products sit by category and price"
      head={["Category and price", "How busy", ...(showOwn ? ["Your store"] : []), ...rivals.map((r) => r.name), "New in 90 days"]}
    >
      {report.rows.map((row: PriceRow, i) => (
          <tr key={row.id}>
            <th scope="row" className={`${rowName} font-normal`}>
              {row.category !== report.rows[i - 1]?.category ? (
                <span className="block font-semibold">
                  {row.category}
                  {report.grouped_by_ai && !row.fits ? <span className="font-normal text-ink-faint"> · outside what you sell</span> : null}
                </span>
              ) : null}
              <span className="tabular text-ink-muted">{rangeLabel(row, report)}</span>
            </th>
            <td className={cell}>
              <StatusTag status={row.status} />
            </td>
            {showOwn ? <td className={`${cell} tabular`}>{row.own ?? 0}</td> : null}
            {rivals.map((rival) => (
              <td key={rival.id} className={`${cell} tabular ${row.rivals[rival.id] ? "" : "text-ink-faint"}`}>
                {row.rivals[rival.id] ?? 0}
              </td>
            ))}
            <td className={`${cell} tabular ${row.new_90d ? "" : "text-ink-faint"}`}>{row.new_90d}</td>
          </tr>
      ))}
    </Table>
  );
}

/** Where the owner's main products sit among the competitors' prices. */
export function OwnPositions({ report }: { report: BlueprintReport }) {
  if (report.positions.length === 0) return null;
  return (
    <div className="mt-5">
      <h3 className="text-base font-semibold text-ink">Your main products against theirs</h3>
      <ul className="mt-2 space-y-1.5 text-base text-ink">
        {report.positions.map((p) => (
          <li key={p.title}>
            <span className="font-medium">{p.title}</span> starts at {formatPrice(p.price, report.currency)}. The middle price for {p.category} is{" "}
            {formatPrice(p.rival_median, report.currency)}, and {p.cheaper_pct}% of their products cost less than yours.
          </li>
        ))}
      </ul>
    </div>
  );
}
