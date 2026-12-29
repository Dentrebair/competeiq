import { listedWithin, type CatalogueProduct } from "./catalogue";
import type { Grouping } from "./categories";

/**
 * Where competitors' products sit, by category and price, and where nobody is.
 *
 * All arithmetic, so a price range the owner is shown is always one that was worked out
 * from real prices. An empty range is a place to look at, not proof that anyone wants it.
 */
export type RowStatus = "crowded" | "shared" | "single" | "light" | "open";

export type PriceRow = {
  id: string;
  category: string;
  /** Whether this is something the owner sells or plans to sell. */
  fits: boolean;
  /** From this price up to, not including, `to`. Null at an open end. */
  from: number | null;
  to: number | null;
  /** Products per competitor, by competitor id. */
  rivals: Record<string, number>;
  total: number;
  new_90d: number;
  /** The owner's own products here. Null when their store is not compared. */
  own: number | null;
  status: RowStatus;
};

const MAX_CATEGORIES = 6;
/** Of those, how many may be outside what the owner sells. */
const MAX_OTHER = 2;
/** Fewer than this cannot show a gap, so the category stays one row. */
const MIN_TO_SPLIT = 4;

/** A price people would recognise as a boundary: 15, 40, 250. */
function rounded(value: number): number {
  const step = value < 10 ? 1 : value < 50 ? 5 : value < 200 ? 10 : value < 1000 ? 50 : 100;
  return Math.round(value / step) * step;
}

/** The boundaries between price ranges, evenly spaced in proportion, not in dollars. */
export function priceEdges(prices: number[]): number[] {
  if (prices.length < MIN_TO_SPLIT) return [];
  const sorted = [...prices].sort((a, b) => a - b);
  // One odd price should not stretch the ranges for everything else.
  const trim = sorted.length >= 20 ? Math.floor(sorted.length * 0.05) : 0;
  const [low, high] = [sorted[trim], sorted[sorted.length - 1 - trim]];
  const spread = high / low;
  if (spread < 1.3) return [];
  const parts = spread < 2 ? 2 : spread < 4 ? 3 : 4;
  const edges = Array.from({ length: parts - 1 }, (_, i) => rounded(low * spread ** ((i + 1) / parts)));
  return [...new Set(edges)].filter((edge) => edge > low && edge <= high);
}

/**
 * crowded: every competitor is here, with at least 4 products and 40% of the category
 * open:    none is
 * light:   one or two products
 * single:  more, but all from one of several competitors
 */
function statusOf(counts: number[], total: number, inCategory: number): RowStatus {
  if (total === 0) return "open";
  const present = counts.filter((count) => count > 0).length;
  if (present === counts.length && total >= 4 && total / inCategory >= 0.4) return "crowded";
  if (total <= 2) return "light";
  return counts.length > 1 && present === 1 ? "single" : "shared";
}

export function priceMap(
  rivals: { id: string; products: CatalogueProduct[] }[],
  own: CatalogueProduct[] | null,
  grouping: Grouping,
  now: Date,
): PriceRow[] {
  type Entry = { rival: string; product: CatalogueProduct; price: number };
  const categories = new Map<string, { name: string; fits: boolean; entries: Entry[] }>();
  for (const { id, products } of rivals) {
    for (const product of products) {
      const category = grouping.categoryOf(product);
      if (!category || product.price === null) continue;
      const key = category.name.toLowerCase();
      const held = categories.get(key) ?? { ...category, entries: [] };
      held.entries.push({ rival: id, product, price: product.price });
      categories.set(key, held);
    }
  }

  const busiest = [...categories.entries()].sort(([, a], [, b]) => b.entries.length - a.entries.length);
  const fitting = busiest.filter(([, c]) => c.fits);
  const other = busiest.filter(([, c]) => !c.fits);
  // The owner's own niche first. With nothing in it, the rest is all there is to show.
  const chosen = [...fitting, ...other.slice(0, fitting.length ? MAX_OTHER : MAX_CATEGORIES)].slice(0, MAX_CATEGORIES);

  const rows: Omit<PriceRow, "id">[] = [];
  for (const [key, { name, fits, entries }] of chosen) {
    const edges = priceEdges(entries.map((e) => e.price));
    const bounds: (number | null)[] = [null, ...edges, null];
    const mine = own?.filter((p) => p.price !== null && grouping.categoryOf(p)?.name.toLowerCase() === key);
    for (let i = 0; i < bounds.length - 1; i++) {
      const [from, to] = [bounds[i], bounds[i + 1]];
      const inside = (price: number) => (from === null || price >= from) && (to === null || price < to);
      const here = entries.filter((e) => inside(e.price));
      const counts = Object.fromEntries(rivals.map(({ id }) => [id, here.filter((e) => e.rival === id).length]));
      rows.push({
        category: name,
        fits,
        from,
        to,
        rivals: counts,
        total: here.length,
        new_90d: here.filter((e) => listedWithin(e.product, 90, now)).length,
        own: mine ? mine.filter((p) => inside(p.price!)).length : null,
        status: statusOf(Object.values(counts), here.length, entries.length),
      });
    }
  }
  return rows.map((row, i) => ({ id: `r${i + 1}`, ...row }));
}
