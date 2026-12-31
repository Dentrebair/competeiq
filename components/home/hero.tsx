import Link from "next/link";

import { CARD, WIDTH } from "@/components/page-header";
import { BrandMark, Headline, Rings } from "@/components/ui/brand";
import { buttonClass } from "@/components/ui/button";
import { Icon, TileLabel } from "@/components/ui/icon";

import { EXAMPLES } from "./examples";
import { ExampleHeading } from "./parts";

const LINKS = [
  { href: "#example", label: "See an example" },
  { href: "#how", label: "How it works" },
  { href: "#questions", label: "Questions" },
];

/** The same white bar as in the app, with parts of the homepage instead of places. */
export const HomeBar = ({ home = "" }: { /** The homepage's address, on any other page. */ home?: string }) => (
  <div className={`relative z-30 lg:sticky lg:top-0 ${WIDTH}`}>
    <div className="flex h-14 items-center gap-1 rounded-b-2xl border-x border-b border-border bg-surface px-4 lg:h-16 lg:px-5 lg:shadow-[0_10px_30px_-18px_rgb(3_6_29/0.45)]">
      <Link href="/" className="mr-auto flex items-center gap-2.5 whitespace-nowrap font-display text-xl font-bold tracking-tight text-ink">
        <BrandMark />
        REAL-LEAD
      </Link>
      <nav aria-label="On this page" className="mr-3 hidden gap-1 whitespace-nowrap @4xl:flex">
        {LINKS.map(({ href, label }) => (
          <a key={href} href={`${home}${href}`} className="flex min-h-11 items-center rounded-md px-3 text-[15px] font-semibold text-ink transition-colors hover:text-accent">
            {label}
          </a>
        ))}
        <Link href="/calculator" className="flex min-h-11 items-center rounded-md px-3 text-[15px] font-semibold text-ink transition-colors hover:text-accent">
          Free calculator
        </Link>
      </nav>
      <Link href="/login" className="flex min-h-11 items-center whitespace-nowrap rounded-md px-3 text-[15px] font-semibold text-accent hover:text-accent-hover">
        Sign in
      </Link>
      {/* A phone has the same button just below. */}
      <span className="hidden whitespace-nowrap @xl:block">
        <a href={`${home}#access`} className={buttonClass({ size: "sm" })}>
          Request access
        </a>
      </span>
    </div>
  </div>
);

const PROMISES = ["No Shopify login", "Nothing to install", "Public pages only"];

/** The promise, and beside it the two halves of the product: their move, and yours. */
export const Hero = () => (
  <header className="on-blue relative isolate -mt-14 overflow-hidden rounded-b-3xl bg-linear-to-b from-hero from-60% to-hero-deep pb-30 pt-26 text-on-solid lg:-mt-16 lg:pb-40 lg:pt-36">
    <Rings className="absolute -right-40 -top-24 -z-10 size-96 @5xl:-right-24 @5xl:-top-16 @5xl:size-[760px]" />
    <div className={`grid items-center gap-x-12 gap-y-12 @5xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] ${WIDTH}`}>
      <div>
        <p className="eyebrow text-sun">For Shopify and D2C brands</p>
        <h1 className="mt-4 text-[42px] font-extrabold leading-[1.02] tracking-[-0.03em] sm:text-[60px]">
          Your rival just cut prices.{" "}
          <span className="sm:block">
            <Headline>Know your next move</Headline>
          </span>
        </h1>
        <p className="mt-5 max-w-xl text-lg leading-snug sm:text-xl sm:leading-snug">
          REAL-LEAD watches the stores you compete with and shows you what changed in prices, sales, products and stock. One click tells you what it means and what to do.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <a href="#access" className={buttonClass({ variant: "bright" })}>
            Request access
          </a>
          <a href="#example" className={buttonClass({ variant: "clear" })}>
            See an example
          </a>
        </div>
        <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-base">
          {PROMISES.map((promise) => (
            <li key={promise} className="flex items-center gap-2">
              <Icon name="check" className="size-4.5 text-sun" />
              {promise}
            </li>
          ))}
        </ul>
      </div>

      <div className="text-ink">
        <div className={`mr-6 p-5 sm:mr-14 sm:p-6 ${CARD}`}>
          <p className="eyebrow mb-4 text-ink-faint">Their move</p>
          <ExampleHeading example={EXAMPLES[0]} />
        </div>
        <div className={`relative -mt-3 ml-6 p-5 shadow-[0_24px_50px_-24px_rgb(3_6_29/0.65)] sm:ml-14 sm:p-6 ${CARD}`}>
          <TileLabel icon="bulb" hue="amber">
            Your move
          </TileLabel>
          <p className="mt-3 text-lg font-medium leading-snug">{EXAMPLES[0].next}</p>
          <p className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-base text-ink-muted">
            <Icon name="pencil" className="size-4.5 text-accent" />
            The email is one click away
          </p>
        </div>
        <p className="mt-4 text-right text-sm text-on-solid">Example. Made-up store.</p>
      </div>
    </div>
  </header>
);
