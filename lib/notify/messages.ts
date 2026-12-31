import { adBadge, eventBadge, factLines } from "@/lib/alert-events";
import { whatChanged } from "@/lib/alert-facts";
import { alertMovement, alertTitle } from "@/lib/alert-title";
import { startFor } from "@/lib/calculator/start";
import type { HeroProduct } from "@/lib/merchant-profile";
import { offerTags } from "@/lib/offer-facts";
import type { Alert } from "@/lib/types/database";
import { webAddress } from "@/lib/web-address";
import type { WeeklyDigest } from "@/lib/weekly-digest";

import { linkToken, type LinkClaim, type LinkSource } from "./links";
import type { Block, Message, MessageLink, Tone } from "./message";

/** What each message says. The same words go to email and to Slack. */

export interface MessageContext {
  /** The web app's address, without a slash at the end. */
  appUrl: string;
  brandId: string;
  source: LinkSource;
  secret: string;
}

const app = ({ appUrl }: MessageContext, path: string) => `${appUrl}${path}`;
const signed = (ctx: MessageContext, claim: LinkClaim) => `${ctx.appUrl}${claim.act === "calculate" ? "/calculator" : "/go"}#${linkToken(claim, ctx.secret)}`;

const footer = (ctx: MessageContext, text: string): Message["footer"] => ({
  text,
  link: { label: "Change what we send", href: app(ctx, "/store-setup#alerts") },
});

const SEVERITY: Record<string, { label: string; tone: Tone }> = {
  high: { label: "High priority", tone: "alert" },
  critical: { label: "High priority", tone: "alert" },
  medium: { label: "Medium priority", tone: "plain" },
};

/** The most urgent first: how severe it is, then ads wasted on a dead page. */
export function mostUrgentFirst(alerts: Alert[]): Alert[] {
  const rank = (alert: Alert) => (["critical", "high"].includes(alert.severity) ? 2 : alert.severity === "medium" ? 1 : 0);
  return [...alerts].sort(
    (a, b) =>
      rank(b) - rank(a) ||
      Number(Boolean(b.facts?.ads?.dead_end)) - Number(Boolean(a.facts?.ads?.dead_end)) ||
      a.id - b.id,
  );
}

const openAlert = (ctx: MessageContext, alert: Alert) => app(ctx, `/alerts?alert=${alert.id}`);

function rivalLinks(ctx: MessageContext, alert: Alert): MessageLink[] {
  const claim = { brandId: ctx.brandId, alertId: alert.id, source: ctx.source, act: "open" as const };
  const product = webAddress(alert.product_url);
  const ad = webAddress(alert.facts?.ads?.url);
  return [
    ...(product ? [{ label: "View their product", href: signed(ctx, { ...claim, what: "rival_link", href: product }) }] : []),
    ...(ad ? [{ label: "View their ad", href: signed(ctx, { ...claim, what: "ad_link", href: ad }) }] : []),
  ];
}

/** What the calculator may open with: names and prices anyone can see in their store. */
export type PublicProfile = { hero_products?: HeroProduct[] | null; currency?: string | null };

/** Their sale in the profit calculator, without a login. The owner's costs are never in it. */
function calculatorLink(ctx: MessageContext, alert: Alert, profile: PublicProfile | null): MessageLink[] {
  const start = startFor(alert, profile);
  return start ? [{ label: "Check my profit", href: signed(ctx, { brandId: ctx.brandId, alertId: alert.id, source: ctx.source, act: "calculate", start }) }] : [];
}

/**
 * One check, one message: the most urgent change in full, any others in a line each. Only what
 * was measured. What it means and what to do are written in the app, when they ask (ADR-0015).
 */
export function alertMessage(ctx: MessageContext, alerts: Alert[], profile: PublicProfile | null = null): Message {
  const [top, ...others] = mostUrgentFirst(alerts);
  const ads = adBadge(top.facts);
  const event = eventBadge(top.event);
  const title = alertTitle(top);
  const found = whatChanged(top) ?? top.summary;

  const blocks: Block[] = [
    { kind: "section", label: "What changed", text: found, notes: factLines(top) },
    {
      kind: "links",
      links: [
        ...calculatorLink(ctx, top, profile),
        ...rivalLinks(ctx, top),
        { label: "Decide what to do", href: openAlert(ctx, top) },
      ],
    },
  ];
  if (others.length) {
    blocks.push({
      kind: "list",
      label: `Also from ${top.competitor_name}`,
      items: others.map((alert) => ({
        text: alertTitle(alert),
        detail: alertMovement(alert) ?? undefined,
        links: [{ label: "Open", href: openAlert(ctx, alert) }],
      })),
    });
  }

  return {
    subject: `${top.competitor_name}: ${title}${others.length ? ` and ${others.length} more` : ""}`,
    preview: found,
    tags: [
      ...(SEVERITY[top.severity] ? [SEVERITY[top.severity]] : []),
      ...(event ? [{ label: event, tone: "plain" as const }] : []),
      ...(ads ? [{ label: ads.label, tone: ads.tone === "unknown" ? ("plain" as const) : ads.tone }] : []),
      ...offerTags(top.facts),
    ],
    title,
    meta: top.competitor_name,
    blocks,
    footer: footer(ctx, "Sent because something important changed at a competitor you follow."),
  };
}

const answerLink = (ctx: MessageContext, alert: Alert, ask: "how" | "result"): string =>
  signed(ctx, { brandId: ctx.brandId, alertId: alert.id, source: ctx.source, act: "answer", ask, title: `${alert.competitor_name}: ${alertTitle(alert)}` });

/** A day after they did something with an alert. Several waiting are asked about together. */
export function checkInMessage(ctx: MessageContext, alerts: Alert[]): Message {
  const one = alerts.length === 1;
  return {
    subject: one ? `How did it go with ${alerts[0].competitor_name}?` : `How did these ${alerts.length} go?`,
    preview: "One tap. It makes the next suggestion better.",
    tags: [],
    title: one ? "How did it go?" : "How did these go?",
    blocks: [
      { kind: "text", text: `You opened ${one ? "this alert" : "these alerts"} yesterday. Did you act on ${one ? "it" : "them"}? "No time yet" is a fine answer and is never held against anything.` },
      {
        kind: "list",
        label: one ? "The alert" : "The alerts",
        items: alerts.map((alert) => ({
          text: `${alert.competitor_name}: ${alertTitle(alert)}`,
          links: [{ label: "Tell us how it went", href: answerLink(ctx, alert, "how") }, { label: "Open", href: openAlert(ctx, alert) }],
        })),
      },
    ],
    footer: footer(ctx, "We ask once for each alert you use."),
  };
}

const LISTED_PER_SECTION = 4;

/** Monday's quiet summary: the smaller changes, and whether last week's moves worked. */
export function weeklyMessage(
  ctx: MessageContext,
  { digest, acted, briefs }: { digest: WeeklyDigest; acted: Alert[]; briefs: { competitor_id: string; competitor_name: string }[] },
): Message | null {
  if (digest.sections.length === 0 && acted.length === 0 && briefs.length === 0) return null;
  const quiet = digest.sections.reduce((sum, section) => sum + section.alerts.length, 0);
  const blocks: Block[] = digest.sections.map((section) => {
    const more = section.alerts.length - LISTED_PER_SECTION;
    return {
      kind: "list",
      label: section.title,
      items: section.alerts.slice(0, LISTED_PER_SECTION).map((alert, i) => ({
        text: `${alert.competitor_name}: ${alertTitle(alert)}`,
        detail: more > 0 && i === LISTED_PER_SECTION - 1 ? `and ${more} more like this` : undefined,
      })),
    };
  });
  if (acted.length) {
    blocks.push({
      kind: "list",
      label: "Did it work?",
      items: acted.map((alert) => ({
        text: `${alert.competitor_name}: ${alertTitle(alert)}`,
        detail: "You acted on this about a week ago.",
        links: [{ label: "Tell us if it worked", href: answerLink(ctx, alert, "result") }],
      })),
    });
  }
  if (briefs.length) {
    blocks.push({
      kind: "list",
      label: "New this month: what their unhappy customers say",
      items: briefs.map((brief) => ({
        text: brief.competitor_name,
        links: [{ label: "Read the brief", href: app(ctx, `/reports?brief=${brief.competitor_id}`) }],
      })),
    });
  }
  blocks.push({ kind: "links", links: [{ label: "See the whole week", href: app(ctx, "/reports") }] });
  return {
    subject: quiet ? `Your competitors last week: ${quiet} smaller ${quiet === 1 ? "change" : "changes"}` : "Your competitors last week",
    preview: digest.important ? `${digest.important} needed attention and ${digest.important === 1 ? "was" : "were"} sent at the time.` : "Nothing needed attention.",
    tags: [],
    title: "Last week in brief",
    meta: digest.important
      ? `${digest.important} ${digest.important === 1 ? "change" : "changes"} needed attention. The rest is below.`
      : "Nothing needed attention. These are the smaller changes.",
    blocks,
    footer: footer(ctx, "Sent on Mondays, and only when there is something in it."),
  };
}

export const testMessage = (ctx: MessageContext): Message => ({
  subject: "REAL-LEAD is connected",
  preview: "Alerts will arrive here.",
  tags: [],
  title: "This is where your alerts will arrive",
  blocks: [
    { kind: "text", text: "You'll get one message when something important changes at a competitor you follow. Smaller changes wait for Monday's summary." },
    { kind: "links", links: [{ label: "Open REAL-LEAD", href: app(ctx, "/") }] },
  ],
  footer: footer(ctx, "You asked for this test."),
});
