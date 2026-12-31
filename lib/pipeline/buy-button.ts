import type { BuyButton } from "@/lib/offer-facts";

/**
 * What a product page offers in place of buying, read from its buttons.
 *
 * Only for a product already known to be sold out: some stores keep a hidden "Notify me"
 * button on every page. Tried on 45 real pages on 2026-12-31. Others draw the button in the
 * browser, so "could not tell" (null) is a normal answer and is never reported as "no waitlist".
 */

const PREORDER = /\bpre[\s-]?order\b/i;
const WAITLIST = /\b(?:notify me|email me|text me|tell me|alert me|remind me|let me know|(?:join|get on) (?:the |our )?wait\s?list|back[\s-]in[\s-]stock)\b/i;
const SOLD_OUT = /\b(?:sold[\s-]?out|out of stock|(?:currently |temporarily )?unavailable)\b/i;
const ADD = /\badd to (?:cart|bag|basket)\b|\bbuy (?:it )?now\b/i;
/** Tools that add a waitlist button in the browser. With one of them, not seeing a button proves nothing. */
const WAITLIST_TOOL = /back-?in-?stock|klaviyo[^"'\s]{0,40}bis|swym|notify-?me|restock|\bamp_bis\b|appikon/i;

type PageButton = { text: string; disabled: boolean };

const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&#39;|&rsquo;/gi, "'").replace(/\s+/g, " ").trim();
const LONGEST_LABEL = 60;

function buttonsIn(html: string): PageButton[] {
  const found: PageButton[] = [];
  for (const [, attributes, inside] of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    found.push({ text: plain(inside), disabled: /\sdisabled\b|aria-disabled=["']true/i.test(` ${attributes}`) });
  }
  for (const [, attributes] of html.matchAll(/<input\b([^>]*type=["']submit["'][^>]*)>/gi)) {
    found.push({ text: plain(/\bvalue=["']([^"']*)/i.exec(attributes)?.[1] ?? ""), disabled: /\sdisabled\b/i.test(` ${attributes}`) });
  }
  for (const [, inside] of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = plain(inside);
    if (WAITLIST.test(text) || PREORDER.test(text)) found.push({ text, disabled: false });
  }
  return found.filter(({ text }) => text && text.length <= LONGEST_LABEL);
}

export function buyButton(html: string): BuyButton | null {
  const page = html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, " ");
  const buttons = buttonsIn(page);
  if (buttons.some(({ text, disabled }) => !disabled && PREORDER.test(text))) return "preorder";
  // Often switched off until an email has been typed, so it counts either way.
  if (buttons.some(({ text }) => WAITLIST.test(text))) return "waitlist";
  if (WAITLIST_TOOL.test(html) || WAITLIST.test(plain(page))) return null;
  return buttons.some(({ text, disabled }) => SOLD_OUT.test(text) || (disabled && ADD.test(text))) ? "sold_out" : null;
}
