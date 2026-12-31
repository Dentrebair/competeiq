import Link from "next/link";

import { Headline, Rings } from "@/components/ui/brand";
import { SeverityChip } from "@/components/ui/chips";
import { Icon, type IconName } from "@/components/ui/icon";

const STEPS: { title: string; text: string; href: string; icon: IconName }[] = [
  { title: "Follow", text: "Pick a rival store and how many products to watch.", href: "/competitors", icon: "competitors" },
  { title: "Check", text: "Press Run now. Each check is compared with the last.", href: "/competitors", icon: "play" },
  { title: "Read", text: "See what changed, the old price beside the new.", href: "/alerts", icon: "alerts" },
  { title: "Act", text: "Open AI inference for ideas and ready-made text, only when you want them.", href: "/alerts", icon: "sparkles" },
];

const GRADES = [
  { severity: "high", meaning: "Look today" },
  { severity: "medium", meaning: "Look this week" },
  { severity: "low", meaning: "Good to know" },
];

/** How the app is used, in four steps and the three colours. Always on the Overview, under the news. */
export const Guide = () => (
  <section aria-labelledby="guide" className="on-blue relative isolate mt-4 overflow-hidden rounded-2xl bg-hero p-6 text-on-solid sm:p-10">
    <Rings className="absolute -right-20 -top-36 -z-10 hidden size-80 @5xl:block" />
    <p className="eyebrow text-sun">How it works</p>
    <h2 id="guide" className="mt-2 text-[28px] font-extrabold leading-tight sm:text-4xl">
      <Headline>How to use REAL-LEAD</Headline>
    </h2>
    <ol className="mt-7 grid gap-x-8 gap-y-6 @2xl:grid-cols-2 @5xl:grid-cols-4">
      {STEPS.map(({ title, text, href, icon }, index) => (
        <li key={title}>
          <Link href={href} className="group flex h-full gap-4 rounded-md @5xl:flex-col">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-lg bg-on-solid text-hero">
              <Icon name={icon} className="size-5.5" />
            </span>
            <span>
              <span className="flex items-center gap-2 text-lg font-semibold">
                {index + 1}. {title}
                <Icon name="right" className="size-4.5 transition-transform group-hover:translate-x-1" />
              </span>
              <span className="mt-1 block text-base leading-snug text-on-solid-muted">{text}</span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
    <ul aria-label="What the colours mean" className="mt-8 flex flex-wrap gap-x-7 gap-y-3 border-t border-on-solid/25 pt-6 text-base">
      {GRADES.map(({ severity, meaning }) => (
        <li key={severity} className="flex items-center gap-2.5">
          <SeverityChip severity={severity} />
          {meaning}
        </li>
      ))}
    </ul>
  </section>
);
