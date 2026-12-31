import type { AdFacts, AlertEvent } from "@/lib/alert-events";
import type { DraftContent } from "@/lib/agent/draft";
import { ownWords } from "@/lib/agent/prompt";
import type { BusinessStage, PricingPosture } from "@/lib/merchant-profile";

/**
 * The checks a draft has to pass before anyone sees it. Plain code, no model.
 *
 * They catch what can be told from the words: a price cut the owner has ruled out, a
 * figure that was never in the evidence, a product they do not sell, a promise to
 * customers the owner never made. They cannot judge
 * whether the advice is good. Where a check could go either way it rejects, because a
 * wrong rejection costs one rewrite and a wrong pass costs the owner's margin.
 */

const MONEY = "[$£€¥₹]\\s?\\d";
const PERCENT = "(?:\\d+(?:\\.\\d+)?|[\\]_X])\\s?%";

/** An offer of money off, however it is worded. */
const DISCOUNT_OFFERS = [
  new RegExp(`${PERCENT}\\s*(?:off|discount|less|cheaper|savings?|markdown|reduction)`, "i"),
  new RegExp(`\\b(?:save|saves|saving|take|enjoy|get)\\s+(?:an?\\s+)?(?:extra\\s+|up to\\s+)?(?:${MONEY}|\\[[^\\]]*\\]\\s?%|${PERCENT})`, "i"),
  new RegExp(`${MONEY}[\\d,.]*\\s*(?:off|discount)\\b`, "i"),
  // "A $6 credit toward their next order" is money off by another name.
  new RegExp(`${MONEY}[\\d,.]*\\s*(?:\\w+\\s+)?(?:credits?|coupons?|vouchers?|rebates?)\\b`, "i"),
  /\b(?:discount|promo|promotional|coupon)\s+codes?\b/i,
  /\bhalf[- ](?:price|off)\b/i,
  /\b(?:our|your|an?|new)\s+(?:sale|reduced|discounted|lower|lowered|slashed)\s+pric(?:e|es|ing)\b/i,
  /\b(?:our|your|an?)\s+(?:\S+\s+)?price\s+(?:cut|drop|reduction|markdown)s?\b/i,
  /(?<!\b(?:the|this|that)\s)\b(?:flash|clearance|sitewide|storewide|weekend|limited[- ]time)\s+(?:sale|discount)\b/i,
  /\b(?:run|offer|launch|start|give|introduce|test|add)\w*\s+(?:an?\s+|your\s+own\s+)?(?:\S+\s+){0,2}?(?:discount|sale|markdown|price promotion)\b/i,
];

/** Moving the price itself, or following the competitor's. */
const PRICE_MOVES = [
  // Not after "the" or "their": "the lower price" describes one, "lower the price" is an instruction.
  /(?<!\b(?:the|an?|our|your|their|its|this|that)\s)\b(?:cut|cutting|drop|dropping|lower|lowering|reduce|reducing|slash|slashing|decrease|decreasing|trim|trimming)\s+(?:\S+\s+){0,5}?pric(?:e|es|ing)\b(?!\s+(?:sensitiv|compar|anxi|gap|objection|worr|extension))/i,
  // "Drop Morning Ritual by 20%", with no "price" in it. Bids, budgets and costs may go down as they like.
  new RegExp(
    `(?<!\\b(?:the|an?|our|your|their|its|this|that)\\s)\\b(?:cut|drop|lower|reduce|slash|trim)(?:ting|ping|ing)?\\s+(?!(?:\\S+\\s+){0,6}?(?:bids?|budgets?|spend\\w*|ads?|costs?|thresholds?|minimums?|frequency|stock|inventory|orders?|waste)\\b)(?:\\S+\\s+){1,6}?(?:by|to)\\s+(?:${MONEY}|${PERCENT})`,
    "i",
  ),
  /\b(?:discount|discounting|mark down|marking down)\s+(?:your|the|this|these|all|every|its)\b/i,
  /\bmatch(?:ing)?\s+(?:\S+\s+){0,4}?(?:pric(?:e|es|ing)|discounts?|sales?|offers?|\d+(?:\.\d+)?\s?%)(?=\W|$)/i,
  /\bprice[- ]match(?:ing|es)?\b/i,
  /\bundercut(?:ting)?\b/i,
];

/** "Do not cut your price" is advice the owner wants. "Don't miss 20% off" is not. */
const NEGATED =
  /\b(?:no|not|never|don['’]t|doesn['’]t|won['’]t|without|instead of|rather than|avoid|resist|skip|against|nor)\b(?!\s+(?:miss|wait|forget|sleep|let|only))[^,:]*$/i;

/**
 * Whether what follows is the competitor's doing. They have to be named within a few words,
 * in the same thought: "their 20% off" is, "they are at $16 so take 20% off" is not.
 */
const theirDoing = (competitor?: Competitors) =>
  new RegExp(
    `\\b(?:their|they|they['’]re|theirs|rivals?|competitors?${names(competitor).map((name) => `|${escape(name)}`).join("")})(?:['’]s)?(?:\\s+(?!(?:so|and|then|but|or|now)\\b)[^\\s,:]+){0,3}\\s*$`,
    "i",
  );

type Competitors = string | string[] | null;
const names = (competitor?: Competitors): string[] => [competitor ?? []].flat().filter(Boolean);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const BUNDLE = /\b(?:bundles?|multi-?packs?|\w+-packs?|packs? of|buy (?:two|three|2|3)|kits?|subscri\w+)\b/i;

/**
 * The words in `text` that break the owner's position on discounts, or null.
 *
 * An owner who never discounts cannot be told to take money off anything. One who
 * prefers bundles can be offered money off a bundle, but not a lower price. Saying what
 * the competitor is doing ("their 20% off sale") is allowed: only what the owner is told
 * to do counts.
 */
export function priceCutIn(text: string | null | undefined, posture: PricingPosture | null | undefined, competitor?: Competitors): string | null {
  if (!text || (posture !== "never_discount" && posture !== "bundle_preferred")) return null;
  const theirs = theirDoing(competitor);
  for (const sentence of sentences(text)) {
    const move = told(sentence, PRICE_MOVES, theirs);
    if (move) return move;
    if (posture === "bundle_preferred" && BUNDLE.test(sentence)) continue;
    const offer = told(sentence, DISCOUNT_OFFERS, theirs);
    if (offer) return offer;
  }
  return null;
}

const sentences = (text: string) => text.split(/(?<=[.!?;])\s+|\n+/);

/** The first match that is about the owner: not advised against, and not the competitor's doing. */
function told(sentence: string, patterns: RegExp[], theirs: RegExp): string | null {
  for (const pattern of patterns) {
    for (const match of sentence.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      // Up to the end of the match, so "offer no discount" counts as advice against one.
      const ruledOut = NEGATED.test(sentence.slice(0, match.index + match[0].length));
      if (!ruledOut && !theirs.test(sentence.slice(0, match.index))) return match[0].trim();
    }
  }
  return null;
}

/**
 * Things a customer would hold the owner to, that no comparison of stores can know:
 * stock running out, how fast it arrives, what is in it, what it does for them, what others say.
 */
const CUSTOMER_CLAIMS = [
  /\b(?:sells?|selling|going)\s+(?:out|fast|quickly)\b/i,
  /\b(?:almost|nearly)\s+(?:gone|sold out)\b|\bwhile\s+(?:supplies|stocks?)\s+lasts?\b|\bbefore\s+(?:it['’]?s|it is|they['’]?re|they are)\s+gone\b|\bonly\s+(?:a\s+few|\d+)\s+left\b/i,
  /\blimited\s+(?:stocks?|supply|supplies|quantit\w+|batch(?:es)?|run)\b/i,
  /\b(?:fast|faster|quick|rapid|speedy|express|same[- ]day|next[- ]day|overnight|\d+[- ](?:day|hour))\s+(?:dispatch|delivery|shipping)\b/i,
  /\b(?:ships?|shipped|dispatched|delivered|arrives?)\s+(?:today|tomorrow|same[- ]day|next[- ]day|overnight|(?:with)?in\s+\d+)\b/i,
  /\b(?:caffeine|sugar|gluten|dairy|lactose|grain|soy|nut|allergen|additive|preservative|fragrance|paraben|sul(?:f|ph)ate|toxin|chemical|cruelty)s?[- ]free\b/i,
  /\b(?:hypoallergenic|non[- ]toxic|all[- ]natural|100%\s+(?:natural|organic|vegan)|certified\s+\w+|(?:roast|made?|make|bake)\w*\s+(?:\w+\s+)?to\s+order)\b/i,
  /\bvisibl[ey]\s+(?:\S+\s+)?(?:skin|results?|difference|improvements?)\b|\b(?:clinically|scientifically|dermatologist|vet|doctor)[- ](?:proven|tested|approved|recommended)\b/i,
  /\b(?:cures?|heals?|boosts?\s+(?:your\s+)?immun\w+|guaranteed?|risk[- ]free|money[- ]back)\b/i,
  /\b(?:award[- ]winning|best[- ]?sell(?:er|ers|ing)|top[- ]rated|customer favou?rites?|(?:five|5)[- ]star)\b|\b(?:loved|trusted)\s+by\b/i,
];

/** Kept apart from the rest: here "without" and "no" are the claim, not advice against one. */
const FREE_FROM =
  /\b(?:without|zero|no)\s+(?:any\s+|added\s+)?(?:caffeine|sugar|gluten|additives|preservatives|fragrance|parabens|sul(?:f|ph)ates|chemicals)\b/i;

/** A promise in customer-facing text that the owner's own details do not back up, or null. */
export function unbackedClaim(text: string, evidence: string, competitor?: Competitors): string | null {
  const own = ownWords(evidence).toLowerCase();
  const theirs = theirDoing(competitor);
  const freeFrom = FREE_FROM.exec(text)?.[0];
  if (freeFrom && !own.includes(freeFrom.toLowerCase())) return freeFrom;
  for (const sentence of sentences(text)) {
    for (const pattern of CUSTOMER_CLAIMS) {
      const claim = told(sentence, [pattern], theirs);
      if (claim && !own.includes(claim.toLowerCase())) return claim;
    }
  }
  return null;
}

/** Money and percentages written in a text. */
export function figuresIn(text: string): { money: number[]; percents: number[] } {
  const number = (raw: string) => Number(raw.replace(/,/g, ""));
  const amount = "(\\d[\\d,]*(?:\\.\\d+)?)";
  const code = "(?:USD|EUR|GBP|CAD|AUD|NZD|INR|JPY|SGD|AED|CHF|SEK|NOK|DKK|ZAR|BRL|MXN)";
  const money = [
    ...text.matchAll(new RegExp(`(?:[$£€¥₹]|\\bRs\\.?|\\b${code})\\s?${amount}`, "g")),
    ...text.matchAll(new RegExp(`${amount}\\s?(?:${code}\\b|dollars\\b|pounds\\b|euros\\b)`, "gi")),
  ].map((match) => number(match[1]));
  const percents = [...text.matchAll(new RegExp(`${amount}\\s?(?:%|percent\\b)`, "gi"))].map((match) => number(match[1]));
  return { money, percents };
}

/** Figures in `text` that `evidence` does not contain. A percentage may be rounded; a price may not. */
export function ungroundedFigures(text: string, evidence: string): string[] {
  const used = figuresIn(text);
  const known = figuresIn(evidence);
  const money = used.money.filter((value) => !known.money.some((k) => Math.abs(k - value) < 0.005));
  const percents = used.percents.filter(
    (value) => value !== 100 && !known.percents.some((k) => Math.abs(k - value) < 0.05 || Math.round(k) === value),
  );
  return [...new Set([...money.map((value) => `the amount ${value}`), ...percents.map((value) => `${value}%`)])];
}

/** Sales and advertising figures nobody outside the competitor could know. */
const INVENTED_SALES =
  /\b\d[\d,.]*\s?[km]?\+?\s+(?:units|orders|customers|buyers|sales)\b|\b(?:revenue|turnover|conversion rate|sales volume|roas|ctr|cvr|cpa|cpc|cpm|ad spend|ad budget)\s+(?:of|is|was|at|fell|dropped|rose|grew)\b|\b(?:spend|spends|spending|spent)\s+[$£€¥₹]\s?\d[\d,.]*[km]?\s+(?:on|a|per)\b/i;

const THEM = "(?:they|their|competitors?|rivals?)";
const ADVERTISING = [
  new RegExp(`\\b${THEM}(?:['’](?:re|s|ve))?\\b[^.!?;]{0,60}?\\b(?:active(?:ly)?|current(?:ly)?|live|paid|running|heavy|heavily|still|meta|facebook|instagram)\\s+(?:\\S+\\s+){0,3}?(?:ads?|advertis\\w+|campaigns?|promoting)\\b`, "gi"),
  new RegExp(`\\b(?:they|competitors?|rivals?)(?:['’](?:re|s))?\\b[^.!?;]{0,30}?\\b(?:advertis(?:es?|ing)|runs?|running|buying|paying for|spend(?:s|ing)?\\s+on)\\s+(?:\\S+\\s+){0,3}?(?:ads?|advertising|campaigns?|it|this)\\b`, "gi"),
  new RegExp(`\\b${THEM}\\s+(?:ads?|ad\\s+campaigns?|ad\\s+spend|paid\\s+traffic|advertising)\\b`, "gi"),
];
/** Saying it is unknown, or that there is none, is the right thing to say. */
const NOT_CLAIMED = /\b(?:no|not|none|never|without|unknown|unclear|whether|if|don['’]t|doesn['’]t|didn['’]t|aren['’]t|isn['’]t|can['’]t|cannot|couldn['’]t|unless|any)\b/i;

/**
 * A claim that the competitor is advertising, when no ad of theirs was found. Null when ads
 * were found, or when nobody looked, since then the text was never told anything about ads
 * and says whatever it did before.
 */
export function adClaimIn(text: string | null | undefined, ads: AdFacts | undefined, competitor?: Competitors): string | null {
  if (!text || !ads || ads.status === "found") return null;
  const named = names(competitor).reduce((all, name) => all.replace(new RegExp(escape(name), "gi"), "they"), text);
  for (const sentence of sentences(named)) {
    if (NOT_CLAIMED.test(sentence)) continue;
    for (const pattern of ADVERTISING) {
      const claim = sentence.match(pattern)?.[0];
      if (claim) return claim.trim();
    }
  }
  return null;
}

/** The text without the sentences that make such a claim. */
export const withoutAdClaims = (text: string, ads: AdFacts | undefined, competitor?: Competitors): string =>
  sentences(text).filter((sentence) => !adClaimIn(sentence, ads, competitor)).join(" ");

const NEW_PRODUCT =
  /\b(?:develop|manufacture|formulate|create|launch|introduce|release|source|build)(?:ing)?\s+(?:an?|your own|our own|a new)\s+(?:\S+\s+){0,3}?(?:product|flavou?r|blend|sku|variant|version|range|product line)\b(?!\s+(?:page|video|ad|feed|listing|bundle|photo|comparison|title|description|highlight|demo|carousel|story|reel))/i;

const LINK = /\b(?:https?:\/\/|www\.)[^\s)\]]+|\b[a-z0-9-]+\.(?:com|co|shop|store|net|io|org)\b/gi;

export type DraftCheck = {
  posture: PricingPosture | null;
  stage: BusinessStage | null;
  event: AlertEvent | null;
  /** Who the advice may talk about without it counting as the owner's own doing. */
  competitor: string | string[];
  /** Everything the model was shown that a figure may come from. */
  evidence: string;
  /** The owner's products that may be named. */
  products: string[];
  /** The owner's own site, the only address a draft may link to. */
  ownHost: string | null;
  /** What was found of the competitor's ads. Left out when nobody looked. */
  ads?: AdFacts;
};

/** What is wrong with a draft, in words the model can act on. Empty when it passes. */
export const checkDraft = (draft: DraftContent, check: DraftCheck): string[] =>
  checkAdvice(
    {
      context: [draft.diagnosis],
      actions: [draft.recommended_move, ...draft.execution_steps, draft.asset.content],
      ready: draft.asset.content,
      products: draft.own_products,
    },
    check,
  );

export type Advice = {
  /** What it says is happening. */
  context: string[];
  /** What it tells the owner to do, or gives them to use. */
  actions: string[];
  /** The part to be pasted somewhere, which must not carry a stranger's link. */
  ready: string;
  /** The owner's products it says it names. */
  products: string[];
};

/** The checks every piece of written advice goes through, whatever its shape. */
export function checkAdvice({ context, actions, ready, products }: Advice, check: DraftCheck): string[] {
  const everything = [...context, ...actions].join("\n");
  const problems: string[] = [];

  for (const action of actions) {
    const cut = priceCutIn(action, check.posture, check.competitor);
    if (cut) {
      problems.push(
        `"${cut}" offers a price cut, which the owner has ruled out. Use a bundle, a free-shipping threshold, a gift with purchase, positioning, or hold steady.`,
      );
      break;
    }
  }

  const invented = ungroundedFigures(everything, check.evidence);
  if (invented.length) {
    problems.push(
      `These figures are not in the evidence: ${invented.join(", ")}. Use only figures you were given. Where the owner has to choose one, write a placeholder such as [your amount].`,
    );
  }

  const claim = unbackedClaim(ready, check.evidence, check.competitor);
  if (claim) {
    problems.push(`"${claim}" promises customers something the owner never told us. Remove it, or write a placeholder in [brackets] for them to fill in.`);
  }

  const known = check.products.map((title) => title.toLowerCase());
  const unknown = products.filter((title) => !known.includes(title.toLowerCase()));
  if (unknown.length) {
    problems.push(`The owner does not list these products: ${unknown.join(", ")}. Name only products from their list, copied exactly.`);
  }

  const sales = INVENTED_SALES.exec(everything);
  if (sales) problems.push(`"${sales[0]}" states sales figures nobody here knows. Remove it.`);

  const advertising = adClaimIn(everything, check.ads, check.competitor);
  if (advertising) {
    problems.push(`"${advertising}" says the competitor is advertising. ${check.ads?.status === "none" ? "No ads were found." : "Nobody knows whether they are."} Remove it.`);
  }

  if (check.event === "launch" && check.stage !== "early_prelaunch") {
    const build = NEW_PRODUCT.exec(actions.join("\n"));
    if (build) problems.push(`"${build[0]}" suggests making a new product. Work with what the owner already sells.`);
  }

  const links = [...ready.matchAll(LINK)]
    .map((match) => match[0])
    .filter((link) => !check.ownHost || !link.toLowerCase().includes(check.ownHost));
  if (links.length) problems.push(`Remove ${links.join(", ")}. Write [link] where a link belongs.`);

  return problems;
}
