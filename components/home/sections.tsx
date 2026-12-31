import Link from "next/link";

import { CARD, Panel, PanelHeading, WIDTH } from "@/components/page-header";
import { BrandMark, Rings } from "@/components/ui/brand";
import { buttonClass } from "@/components/ui/button";
import { SignalIcon, signalHue } from "@/components/ui/chips";
import { Fold } from "@/components/ui/fold";
import { INK, SOFT, type Hue } from "@/components/ui/hue";
import { Icon, IconTile, type IconName } from "@/components/ui/icon";
import type { SignalType } from "@/lib/signals";

import { AccessForm } from "./access-form";
import { ExamplePicker } from "./example-picker";
import { Section, SectionHeading } from "./parts";

const WATCHED: { signal: SignalType; name: string; why: string }[] = [
  { signal: "promo_discount", name: "Sales", why: "Know when one starts, and how deep it goes." },
  { signal: "sku_price_change", name: "Prices", why: "Spot a cut, or a rise that gives you room too." },
  { signal: "catalog_change", name: "Products", why: "Watch a whole store to see launches and removals." },
  { signal: "inventory_status", name: "Stock", why: "Be the one in stock when they sell out." },
];

/** Overlaps the blue, like the first card of every page in the app. */
export const Watched = () => (
  <div className={`relative -mt-18 lg:-mt-22 ${WIDTH}`}>
    <Panel className="p-5 sm:p-8">
      <PanelHeading label="What it watches" title="Four moves worth knowing about" />
      <ul className="mt-6 grid grid-cols-2 gap-3 @5xl:grid-cols-4 @5xl:gap-4">
        {WATCHED.map(({ signal, name, why }) => (
          <li key={signal} className={`rounded-2xl p-4 sm:p-5 ${SOFT[signalHue(signal)]}`}>
            <SignalIcon type={signal} className="size-6" />
            <h3 className="mt-4 font-display text-xl font-bold leading-none tracking-tight sm:mt-5 sm:text-2xl">{name}</h3>
            <p className="mt-2 text-base font-medium leading-snug">{why}</p>
          </li>
        ))}
      </ul>
    </Panel>
  </div>
);

export const TryIt = () => (
  <Section id="example" label="Try it" title="Pick a move, see your answer" line="What changed comes by itself. What it means, what to do and the words to do it with are one click away.">
    <ExamplePicker />
  </Section>
);

/** Something to use before asking for a login. */
export const FreeTool = () => (
  <div className={`pt-20 sm:pt-28 ${WIDTH}`}>
    <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-6 rounded-2xl bg-green-wash p-6 sm:p-10">
      <SectionHeading label="Free, no login" title="Should you match their sale?" line="Put in three numbers. See what a cut costs you, and what a bundle earns instead." />
      <Link href="/calculator" className={buttonClass()}>
        Open the calculator
      </Link>
    </div>
  </div>
);

const COMPARED: [byHand: string, withUs: string][] = [
  ["Open every rival's site, one by one", "Every check covers the products you chose"],
  ["Remember last week's prices", "Old and new price, side by side"],
  ["Wonder if it matters", "Rated high, medium or low"],
  ["Start your reply from a blank page", "Start from a draft for your channel"],
];

export const Compared = () => (
  <Section label="Why not just look yourself?" title="By hand, you find out late">
    <div className="grid gap-4 @3xl:grid-cols-2 @3xl:gap-5">
      <CompareCard title="Checking by hand" points={COMPARED.map(([byHand]) => byHand)} />
      <CompareCard title="With REAL-LEAD" points={COMPARED.map(([, withUs]) => withUs)} ours />
    </div>
  </Section>
);

const CompareCard = ({ title, points, ours = false }: { title: string; points: string[]; ours?: boolean }) => (
  <div className={`rounded-2xl border p-6 sm:p-8 ${ours ? "border-accent bg-surface" : "border-border"}`}>
    <h3 className={`font-display text-xl font-bold tracking-tight ${ours ? "text-accent" : "text-ink-muted"}`}>{title}</h3>
    <ul className="mt-5 flex flex-col gap-4">
      {points.map((point) => (
        <li key={point} className={`flex items-start gap-3 text-lg leading-snug ${ours ? "font-medium text-ink" : "text-ink-muted"}`}>
          <IconTile hue={ours ? "green" : "slate"} className="size-6 rounded-md">
            <Icon name={ours ? "check" : "plus"} className={ours ? "size-4" : "size-4 rotate-45"} />
          </IconTile>
          {point}
        </li>
      ))}
    </ul>
  </div>
);

const STEPS: { title: string; text: string; icon: IconName }[] = [
  { title: "Tell us what you sell", text: "Your main products, and whether you ever discount.", icon: "setup" },
  { title: "Pick your rivals", text: "We suggest stores like yours. You choose who to follow.", icon: "competitors" },
  { title: "Choose what to watch", text: "One product, ten, or the whole store.", icon: "target" },
  { title: "Read and act", text: "Open a change. Ask AI for ideas or ready text when you want them.", icon: "sparkles" },
];

export const Steps = () => (
  <section id="how" className={`pt-20 sm:pt-28 ${WIDTH}`}>
    <div className="relative isolate overflow-hidden rounded-2xl bg-hero p-6 text-on-solid sm:p-12">
      <Rings className="absolute -right-24 -top-40 -z-10 hidden size-[420px] @5xl:block" />
      <SectionHeading label="How it works" title="Set up once, then just read" onBlue />
      <ol className="mt-9 grid gap-x-8 gap-y-7 @2xl:grid-cols-2 @5xl:grid-cols-4">
        {STEPS.map(({ title, text, icon }, index) => (
          <li key={title} className="flex gap-4 @5xl:flex-col">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-lg bg-on-solid text-hero">
              <Icon name={icon} className="size-5.5" />
            </span>
            <span>
              <span className="block text-lg font-semibold leading-snug">
                {index + 1}. {title}
              </span>
              <span className="mt-1 block text-base leading-snug text-on-solid-muted">{text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  </section>
);

const PEOPLE: { who: string; hue: Hue; icon: IconName; title: string; text: string }[] = [
  { who: "Planning to launch", hue: "pink", icon: "flag", title: "Price it right the first time", text: "See how rivals price, bundle and discount. Then get a 30-day launch plan built on it." },
  { who: "Growing a store", hue: "orange", icon: "bag", title: "Answer without a price war", text: "Know when a rival undercuts you or sells out, and what to do besides cutting your own price." },
  { who: "Running the marketing", hue: "teal", icon: "pencil", title: "Turn their move into your copy", text: "Drafts for email, Instagram, TikTok, Google Shopping, YouTube and search." },
];

export const People = () => (
  <Section label="Who it's for" title="Useful before your first sale, and after">
    <ul className="grid gap-4 @3xl:grid-cols-3 @3xl:gap-5">
      {PEOPLE.map(({ who, hue, icon, title, text }) => (
        <li key={who} className={`p-6 ${CARD}`}>
          <IconTile hue={hue} className="size-9 rounded-lg">
            <Icon name={icon} className="size-5" />
          </IconTile>
          <p className={`eyebrow mt-5 ${INK[hue]}`}>{who}</p>
          <h3 className="mt-1.5 font-display text-2xl font-bold leading-tight tracking-tight">{title}</h3>
          <p className="mt-2 text-base text-ink-muted">{text}</p>
        </li>
      ))}
    </ul>
  </Section>
);

const TRUST: { icon: IconName; hue: Hue; title: string; text: string }[] = [
  { icon: "eye", hue: "sky", title: "Real prices", text: "Read from the store's own public pages. The before and after stay with every change." },
  { icon: "rules", hue: "amber", title: "Fixed rules, not moods", text: "Rules decide what counts as high. AI writes only when you ask it to." },
  { icon: "shield", hue: "green", title: "Your call on discounts", text: "Say you never discount, and its ideas won't tell you to." },
  { icon: "check", hue: "teal", title: "Honest about gaps", text: "Nobody outside a store can see its sales, so you'll never get a made-up number." },
  { icon: "bag", hue: "blue", title: "Hands off your store", text: "It never changes your prices or messages your customers. You press send." },
  { icon: "user", hue: "purple", title: "Yours alone", text: "Each brand has its own login. No other brand can see what you follow." },
];

export const Trust = () => (
  <Section label="Why trust it" title="Facts first, advice second">
    <ul className="grid gap-x-10 gap-y-8 @2xl:grid-cols-2 @5xl:grid-cols-3">
      {TRUST.map(({ icon, hue, title, text }) => (
        <li key={title} className="flex gap-4">
          <IconTile hue={hue} className="size-9 rounded-lg">
            <Icon name={icon} className="size-5" />
          </IconTile>
          <div>
            <h3 className="text-lg font-semibold leading-snug">{title}</h3>
            <p className="mt-1 text-base text-ink-muted">{text}</p>
          </div>
        </li>
      ))}
    </ul>
  </Section>
);

const QUESTIONS: [question: string, answer: string][] = [
  ["Which stores can I watch?", "Shopify stores that are open to the public. We test each one first and tell you if it can't be read."],
  ["How often does it check?", "Once a day at most for each store. Press Run now yourself, or switch on automatic checks."],
  ["Does it look at their ads?", "Yes. When a rival starts a sale or sells out, it looks for matching ads in Meta's public Ad Library. If it can't check, it says so."],
  ["Can my team use it too?", "Yes. A second person can have their own login to the same brand."],
  ["I'm not selling yet. Is it too early?", "No. Follow two rivals and it compares their prices, sales and products side by side, so you can plan your first offer."],
];

export const Questions = () => (
  <section id="questions" className={`pt-20 sm:pt-28 ${WIDTH}`}>
    <div className="grid gap-x-14 gap-y-8 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <SectionHeading label="Questions" title="Good to know" />
      <Panel className="px-5 sm:px-7">
        {QUESTIONS.map(([question, answer], index) => (
          <Fold key={question} title={question} className={index ? "" : "border-t-0"}>
            <p className="max-w-xl text-base text-ink-muted">{answer}</p>
          </Fold>
        ))}
      </Panel>
    </div>
  </section>
);

/** The way in, and the foot of the page. */
export const Closing = () => (
  <footer id="access" className="on-blue relative isolate mt-20 overflow-hidden rounded-t-3xl bg-linear-to-b from-hero to-hero-deep text-on-solid sm:mt-28">
    <Rings className="absolute -left-48 -bottom-40 -z-10 size-[640px] max-w-none" />
    <div className={`grid items-center gap-x-14 gap-y-10 py-16 sm:py-24 @5xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] ${WIDTH}`}>
      <SectionHeading label="Get started" title="Be ready for their next move" line="Tell us your store. We'll write back about getting you in." onBlue />
      <div className={`p-6 text-ink sm:p-8 ${CARD}`}>
        <AccessForm />
      </div>
    </div>
    <div className={`pb-8 ${WIDTH}`}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-on-solid/25 pt-6 text-base">
        <p className="mr-auto flex items-center gap-2.5 font-display text-lg font-bold tracking-tight">
          <BrandMark className="size-7 rounded-md ring-1 ring-on-solid/40" />
          REAL-LEAD
        </p>
        <p>Reads public store pages only.</p>
        <Link href="/login" className="flex min-h-11 items-center font-medium underline decoration-1 underline-offset-4">
          Sign in
        </Link>
      </div>
    </div>
  </footer>
);
