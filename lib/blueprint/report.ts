import { formatPrice } from "@/lib/format";
import { isSelling, sameProduct, type BusinessStage, type HeroProduct } from "@/lib/merchant-profile";

import { isGiftCard, priceSpread, storeFigures, type CatalogueProduct, type PriceSpread, type StoreFigures } from "./catalogue";
import type { Grouping } from "./categories";
import { priceMap, type PriceRow, type RowStatus } from "./price-map";
import type { Storefront } from "./storefront";

/**
 * The comparison half of a Launch Blueprint (ADR-0010), and what it admits it cannot know.
 *
 * Pure and client-safe: the worker builds it, the screen shows it, and the plan is written
 * from the same words the screen uses.
 */

/** Why a competitor has nothing to compare. */
export type UnreadReason = "not_checked" | "blocked" | "failed" | "empty";

export type RivalInput = {
  id: string;
  name: string;
  /** Null when no check has read anything. */
  read: { products: CatalogueProduct[]; currency: string | null; whole: boolean; checkedAt: string } | null;
  unread?: UnreadReason;
  storefront: Storefront | null;
};

export type OwnInput = { products: CatalogueProduct[]; mayHaveMore: boolean; currency: string | null; storefront: Storefront | null } | null;

export type RivalReport = {
  id: string;
  name: string;
  state: "whole" | "partial" | "unread";
  unread: UnreadReason | null;
  checked_at: string | null;
  currency: string | null;
  /** False when it sells in another currency, so its prices are left out of the comparison. */
  compared: boolean;
  figures: StoreFigures | null;
  storefront: Storefront | null;
};

export type CategoryPrices = PriceSpread & { category: string; products: number; own_median: number | null };

/** Where one of the owner's main products sits among competitors' prices in its category. */
export type OwnPosition = { title: string; price: number; category: string; rival_median: number; cheaper_pct: number };

export type BlueprintReport = {
  version: 1;
  stage: BusinessStage;
  currency: string | null;
  rivals: RivalReport[];
  own: { figures: StoreFigures; storefront: Storefront | null } | null;
  all: StoreFigures | null;
  shipping: { min: number; max: number } | null;
  categories: CategoryPrices[];
  rows: PriceRow[];
  positions: OwnPosition[];
  grouped_by_ai: boolean;
  caveats: string[];
};

const UNREAD_TEXT: Record<UnreadReason, string> = {
  not_checked: "has not been checked yet",
  blocked: "does not share its product list publicly",
  failed: "could not be read at its last check",
  empty: "had no products to compare at its last check",
};

const list = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);
const products = (n: number) => `${n} ${n === 1 ? "product" : "products"}`;

/** The currency most of the competitors sell in: the owner's own, when any of them use it. */
function sharedCurrency(rivals: RivalInput[], own: string | null): string | null {
  const used = rivals.flatMap((r) => (r.read?.currency ? [r.read.currency] : []));
  if (own && used.includes(own)) return own;
  const count = (currency: string) => used.filter((c) => c === currency).length;
  return [...new Set(used)].sort((a, b) => count(b) - count(a))[0] ?? null;
}

export function buildReport({
  stage,
  rivals,
  own,
  ownCurrency,
  heroes,
  grouping,
  now,
}: {
  stage: BusinessStage;
  rivals: RivalInput[];
  own: OwnInput;
  ownCurrency: string | null;
  heroes: HeroProduct[];
  grouping: Grouping;
  now: Date;
}): BlueprintReport {
  const real = (list: CatalogueProduct[]) => list.filter((p) => !isGiftCard(p));
  const currency = sharedCurrency(rivals, ownCurrency);

  const reports = rivals.map((rival): RivalReport => {
    const items = rival.read ? real(rival.read.products) : [];
    const read = rival.read && items.length > 0 ? rival.read : null;
    return {
      id: rival.id,
      name: rival.name,
      state: !read ? "unread" : read.whole ? "whole" : "partial",
      unread: read ? null : (rival.unread ?? "empty"),
      checked_at: rival.read?.checkedAt ?? null,
      currency: rival.read?.currency ?? null,
      compared: Boolean(read) && read!.currency === currency,
      figures: read ? storeFigures(items, now) : null,
      storefront: rival.storefront,
    };
  });
  const compared = reports
    .filter((r) => r.compared)
    .map((r) => ({ id: r.id, name: r.name, products: real(rivals.find((rival) => rival.id === r.id)!.read!.products) }));
  const pooled = compared.flatMap((r) => r.products);

  // Prices in different currencies cannot sit side by side, so the owner's store joins only when they match.
  const mine = own && own.products.length > 0 && own.currency !== null && own.currency === currency ? real(own.products) : null;
  const rows = priceMap(compared, mine, grouping, now);

  const inCategory = (items: CatalogueProduct[], name: string) =>
    items.filter((p) => grouping.categoryOf(p)?.name.toLowerCase() === name.toLowerCase());
  const categories = [...new Set(rows.map((row) => row.category))].flatMap((category): CategoryPrices[] => {
    const theirs = inCategory(pooled, category).filter((p) => p.price !== null);
    const spread = priceSpread(theirs);
    return spread
      ? [{ category, products: theirs.length, ...spread, own_median: mine ? (priceSpread(inCategory(mine, category))?.median ?? null) : null }]
      : [];
  });

  const positions = (mine ? heroes : []).flatMap((hero): OwnPosition[] => {
    const product = mine!.find((p) => sameProduct(hero, { handle: p.handle, title: p.title }));
    const category = product ? grouping.categoryOf(product)?.name : null;
    if (!product?.price || !category) return [];
    const prices = inCategory(pooled, category).map((p) => p.price).filter((p): p is number => p !== null);
    if (prices.length === 0) return [];
    return [
      {
        title: hero.title,
        price: product.price,
        category,
        rival_median: priceSpread(inCategory(pooled, category))!.median,
        cheaper_pct: Math.round((prices.filter((p) => p < product.price!).length / prices.length) * 100),
      },
    ];
  });

  const thresholds = reports.filter((r) => r.compared).flatMap((r) => r.storefront?.free_shipping_over ?? []);

  const caveats: string[] = ["This comes from public product pages. No one outside a store can see its sales, revenue or how many people buy."];
  const partial = reports.filter((r) => r.state === "partial");
  if (partial.length) {
    caveats.push(
      `Only part of ${list(partial.map((r) => `${r.name} (${products(r.figures!.products)})`))} was read, so an empty price range may just be one we did not read. You can choose how many products to read on the Competitors page.`,
    );
  }
  for (const rival of reports) if (rival.unread) caveats.push(`${rival.name} ${UNREAD_TEXT[rival.unread]}, so it is not in the comparison.`);
  const foreign = reports.filter((r) => r.figures && !r.compared);
  if (foreign.length) caveats.push(`${list(foreign.map((r) => r.name))} ${foreign.length === 1 ? "sells" : "sell"} in another currency, so ${foreign.length === 1 ? "its" : "their"} prices are left out.`);
  const soldOut = reports.filter((r) => r.figures?.sold_out_pct === 100);
  if (soldOut.length) caveats.push(`Everything at ${list(soldOut.map((r) => r.name))} was sold out. ${soldOut.length === 1 ? "It" : "They"} may be paused, taking pre-orders or between batches.`);
  if (pooled.length && pooled.every((p) => !p.discountPct)) caveats.push("None of the products compared were on sale. That is how things stood when they were read, not a rule in this niche.");
  if (compared.length === 1) caveats.push("Only one competitor could be compared, so treat this as a look at one store, not at the market.");
  if (!grouping.byAi && rows.length) caveats.push("Products are grouped by each store's own category names, which may not match one another.");
  const noOrder = reports.filter((r) => r.figures && !r.storefront?.best_sellers);
  if (noOrder.length) caveats.push(`${list(noOrder.map((r) => r.name))} ${noOrder.length === 1 ? "does" : "do"} not show a best-selling order we could read.`);
  if (own?.mayHaveMore) caveats.push(`Only the first ${products(own.products.length)} of your own store were read.`);
  if (isSelling(stage) && !mine) {
    caveats.push(
      !own || own.products.length === 0
        ? "Your own store's products could not be read, so this compares competitors only."
        : "Your store's currency is not known or differs from theirs, so your prices are not compared.",
    );
  }

  return {
    version: 1,
    stage,
    currency,
    rivals: reports,
    own: own && own.products.length ? { figures: storeFigures(real(own.products), now), storefront: own.storefront } : null,
    all: pooled.length ? storeFigures(pooled, now) : null,
    shipping: thresholds.length ? { min: Math.min(...thresholds), max: Math.max(...thresholds) } : null,
    categories,
    rows,
    positions,
    grouped_by_ai: grouping.byAi,
    caveats,
  };
}

/** "$15.00 to $25.00", "Under $15.00", "$25.00 or more". */
export function rangeLabel(row: Pick<PriceRow, "from" | "to" | "category">, report: Pick<BlueprintReport, "currency" | "categories">): string {
  const price = (value: number) => formatPrice(value, report.currency) ?? String(value);
  if (row.from !== null && row.to !== null) return `${price(row.from)} to ${price(row.to)}`;
  if (row.to !== null) return `Under ${price(row.to)}`;
  if (row.from !== null) return `${price(row.from)} or more`;
  // Too few products to split, so the row is the whole category.
  const spread = report.categories.find((c) => c.category === row.category);
  if (!spread) return "Any price";
  return spread.min === spread.max ? price(spread.min) : `${price(spread.min)} to ${price(spread.max)}`;
}

export const STATUS_LABEL: Record<RowStatus, string> = { crowded: "Crowded", shared: "Some competition", single: "One store only", light: "Few products", open: "Open" };

const STATUS_FACT: Record<RowStatus, string> = {
  crowded: "crowded",
  shared: "some competition",
  single: "only one of these stores sells here",
  light: "very few products",
  open: "none of these stores had a product here",
};

/** The report in words, for a model. Every figure in it was counted or read, never written by a model. */
export function reportFacts(report: BlueprintReport): string {
  const price = (value: number) => formatPrice(value, report.currency) ?? String(value);
  const spread = (s: PriceSpread) => `lowest ${price(s.min)}, middle ${price(s.median)}, highest ${price(s.max)}`;
  const figures = (f: StoreFigures) =>
    [
      products(f.products),
      f.price ? `prices: ${spread(f.price)}` : null,
      f.on_sale_pct === null ? null : `${f.on_sale_pct}% on sale${f.average_discount_pct ? `, by ${f.average_discount_pct}% on average` : ""}`,
      f.bundle_pct === null ? null : `${f.bundle_pct}% bundles or packs`,
      `${f.new_90d} listed in the last 90 days`,
      f.sold_out_pct === null ? null : `${f.sold_out_pct}% sold out now`,
    ].filter(Boolean).join("; ");
  const pages = (s: Storefront) =>
    [
      s.free_shipping_over !== null ? `free shipping over ${price(s.free_shipping_over)}` : s.free_shipping ? "mentions free shipping" : "no free shipping seen",
      s.bundles ? "offers bundles" : "no bundles seen",
      s.subscriptions ? "offers subscriptions" : "no subscriptions seen",
      s.best_sellers ? `its own best-selling order starts: ${s.best_sellers.join(", ")}` : null,
    ].filter(Boolean).join("; ");

  const lines: string[] = ["Prices are for each product's cheapest size."];
  if (report.all) lines.push(`All compared competitors: ${figures(report.all)}`);
  for (const rival of report.rivals.filter((r) => r.compared && r.figures)) {
    lines.push(`${rival.name}: ${figures(rival.figures!)}`);
    if (rival.storefront) lines.push(`${rival.name}, on its website: ${pages(rival.storefront)}`);
  }
  if (report.shipping) {
    const { min, max } = report.shipping;
    lines.push(`Free shipping starts at ${min === max ? price(min) : `${price(min)} to ${price(max)}`} where a store says`);
  }
  lines.push("", "Prices by category (competitors):");
  for (const c of report.categories) lines.push(`- ${c.category}: ${products(c.products)}, ${spread(c)}`);
  lines.push("", "Price ranges (id, category, range, competitors' products, how busy):");
  for (const row of report.rows) {
    lines.push(
      `- ${row.id}: ${row.category}, ${rangeLabel(row, report)}, ${products(row.total)}, ${STATUS_FACT[row.status]}${row.fits ? "" : ", not the owner's niche"}`,
    );
  }
  return lines.join("\n");
}

/** The owner's side of it, kept apart because these are their own figures, not a competitor's. */
export function ownFacts(report: BlueprintReport): string {
  if (!report.own) return "";
  const price = (value: number) => formatPrice(value, report.currency) ?? String(value);
  const lines = report.positions.map(
    (p) => `- ${p.title}: ${price(p.price)}. In ${p.category}, the competitors' middle price is ${price(p.rival_median)} and ${p.cheaper_pct}% of their products cost less.`,
  );
  const site = report.own.storefront;
  if (site) {
    lines.push(
      `- On the owner's website: ${site.free_shipping ? "free shipping is mentioned" : "no free shipping seen"}, ${site.bundles ? "bundles offered" : "no bundles seen"}, ${site.subscriptions ? "subscriptions offered" : "no subscriptions seen"}.`,
    );
  }
  return lines.length ? `The owner's own store, compared:\n${lines.join("\n")}` : "";
}
