/**
 * Which of a competitor's products the owner chose to monitor: a number of them,
 * the whole store, or specific ones by link.
 *
 * Pure and client-safe: the same check runs in the form (to explain a mistake at
 * once) and in the server action (which is the one that counts). The database
 * enforces the same limits (supabase/30).
 */
import type { SignalType } from "@/lib/signals";


/** The most products one check will read from a store, whatever was chosen. */
export const MAX_PRODUCTS_PER_CHECK = 500;

/** Up to this many are read by name from the store's list (planRead). The PRD asks for up to 10. */
export const MAX_SPECIFIC_PRODUCTS = 25;

export const COUNT_CHOICES = [1, 5, 10, 25, 50, 100, 250] as const;

export type ScopeMode = "count" | "whole_store" | "specific";

export type MonitoringScope =
  | { mode: "count"; limit: number }
  | { mode: "whole_store" }
  | { mode: "specific"; handles: string[] };

/** The choice as stored on `competitors`. */
export type ScopeColumns = {
  scope_mode: ScopeMode;
  scope_limit: number | null;
  scope_handles: string[];
};

/**
 * Why this choice of products can never report a signal, or null when it can. Without
 * it the signal would show as tracked and stay silent for good.
 *
 * Only the whole store can say what joined or left it: a set number is the same products
 * every time.
 */
export const scopeGap = (signal: SignalType, mode: ScopeMode): string | null =>
  signal === "catalog_change" && mode !== "whole_store" ? "New and removed products are only reported for the whole store" : null;

/** The form's raw values: a number from the list, or one of the three named choices. */
export interface ScopeInput {
  /** "" until the owner picks one. Nothing is chosen for them. */
  choice: string;
  custom: string;
  links: string;
}

export const EMPTY_SCOPE_INPUT: ScopeInput = { choice: "", custom: "", links: "" };

export type ScopeCheck = { ok: true; scope: MonitoringScope } | { ok: false; error: string };

const products = (n: number) => `${n} ${n === 1 ? "product" : "products"}`;

const bareHost = (host: string) => host.replace(/^www\./, "").toLowerCase();

/** One spelling per product: a store can publish the same handle percent-encoded or not. */
export function handleKey(handle: string): string {
  try {
    return decodeURIComponent(handle).toLowerCase();
  } catch {
    return handle.toLowerCase();
  }
}

/** The handle in a product link, or null when the link is not to a product on this store. */
function handleFromLink(link: string, domain: string): string | null {
  let url: URL;
  try {
    url = new URL(link.includes("://") ? link : `https://${link}`);
  } catch {
    return null;
  }
  if (bareHost(url.hostname) !== bareHost(domain)) return null;
  // Also matches /collections/<c>/products/<handle> and /en-gb/products/<handle>.
  return url.pathname.match(/\/products\/([^/]+)/)?.[1] ?? null;
}

export function checkScopeInput(input: ScopeInput, domain: string): ScopeCheck {
  if (input.choice === "whole_store") return { ok: true, scope: { mode: "whole_store" } };

  if (input.choice === "specific") {
    const links = input.links.split(/[\s,]+/).filter(Boolean);
    if (links.length === 0) return { ok: false, error: "Paste at least one product link." };

    const handles = new Map<string, string>();
    for (const link of links) {
      const handle = handleFromLink(link, domain);
      if (!handle) {
        return { ok: false, error: `"${link}" is not a product link on ${bareHost(domain)}. It should contain /products/.` };
      }
      if (!handles.has(handleKey(handle))) handles.set(handleKey(handle), handle);
    }
    if (handles.size > MAX_SPECIFIC_PRODUCTS) {
      return { ok: false, error: `Paste up to ${MAX_SPECIFIC_PRODUCTS} product links. You have ${handles.size}.` };
    }
    return { ok: true, scope: { mode: "specific", handles: [...handles.values()] } };
  }

  const raw = (input.choice === "custom" ? input.custom : input.choice).trim();
  if (!raw) {
    return {
      ok: false,
      error: input.choice === "custom" ? "Enter how many products to monitor." : "Choose how many products to monitor.",
    };
  }
  const limit = Number(raw);
  if (!/^\d+$/.test(raw) || limit < 1 || limit > MAX_PRODUCTS_PER_CHECK) {
    return { ok: false, error: `Enter a whole number from 1 to ${MAX_PRODUCTS_PER_CHECK}.` };
  }
  return { ok: true, scope: { mode: "count", limit } };
}

export function scopeToColumns(scope: MonitoringScope): ScopeColumns {
  return {
    scope_mode: scope.mode,
    scope_limit: scope.mode === "count" ? scope.limit : null,
    scope_handles: scope.mode === "specific" ? scope.handles : [],
  };
}

export function scopeFromColumns(row: ScopeColumns): MonitoringScope {
  if (row.scope_mode === "whole_store") return { mode: "whole_store" };
  if (row.scope_mode === "specific") return { mode: "specific", handles: row.scope_handles };
  return { mode: "count", limit: row.scope_limit ?? 1 };
}

/** The saved choice as form values, for editing it. */
export function scopeToInput(row: ScopeColumns, storeUrl: string): ScopeInput {
  const scope = scopeFromColumns(row);
  if (scope.mode === "whole_store") return { ...EMPTY_SCOPE_INPUT, choice: "whole_store" };
  if (scope.mode === "specific") {
    return { ...EMPTY_SCOPE_INPUT, choice: "specific", links: scope.handles.map((h) => productLink(storeUrl, h)).join("\n") };
  }
  const listed = (COUNT_CHOICES as readonly number[]).includes(scope.limit);
  return listed
    ? { ...EMPTY_SCOPE_INPUT, choice: String(scope.limit) }
    : { ...EMPTY_SCOPE_INPUT, choice: "custom", custom: String(scope.limit) };
}

export function productLink(storeUrl: string, handle: string): string {
  return `${new URL(storeUrl.includes("://") ? storeUrl : `https://${storeUrl}`).origin}/products/${handle}`;
}

/** Whether saving would change anything. The same number again does: it picks the newest products afresh. */
export function scopeChanges(row: ScopeColumns, next: MonitoringScope): boolean {
  if (next.mode === "count") return true;
  const now = scopeFromColumns(row);
  if (now.mode !== next.mode) return true;
  if (now.mode !== "specific" || next.mode !== "specific") return false;
  const saved = new Set(now.handles.map(handleKey));
  return saved.size !== next.handles.length || next.handles.some((h) => !saved.has(handleKey(h)));
}

/** What was chosen, before any check has said what the store really has. */
export function describeChoice(scope: MonitoringScope): string {
  switch (scope.mode) {
    case "count":
      return `Up to ${products(scope.limit)}`;
    case "whole_store":
      return `Whole store, up to ${products(MAX_PRODUCTS_PER_CHECK)}`;
    case "specific":
      return `${products(scope.handles.length)} you chose`;
  }
}

/** What a finished check found, against what was chosen. Written by the worker with the run's summary. */
export interface ScopeResult {
  mode: ScopeMode;
  /** How many were asked for. Null for the whole store. */
  chosen: number | null;
  monitoring: number;
  /** The check stopped at a limit, so the store's real size is not known. */
  may_have_more: boolean;
  /** Monitored products this check could not read. Not the same as removed. */
  missing: number;
}

export function describeScopeResult(result: ScopeResult): string {
  const { mode, chosen, monitoring, may_have_more, missing } = result;
  const more = may_have_more ? " This store may have more." : "";

  if (mode === "specific") {
    const unread = missing > 0 ? ` ${missing} couldn't be read. Check that ${missing === 1 ? "its link still works" : "their links still work"}.` : "";
    return `Monitoring the ${products(monitoring)} you chose.${unread}`;
  }

  const unread = missing > 0 ? ` ${missing} couldn't be read this time.` : "";
  if (mode === "whole_store") {
    return may_have_more
      ? `Monitoring ${products(monitoring)}.${more}${unread}`
      : `Monitoring the whole store: ${products(monitoring)}.${unread}`;
  }
  if (chosen !== null && monitoring < chosen) {
    return `You chose ${chosen}. We found ${products(monitoring)} and ${
      monitoring === 1 ? "are monitoring it" : `are monitoring all ${monitoring}`
    }.${unread}`;
  }
  return `Monitoring ${products(monitoring)}.${more}${unread}`;
}
