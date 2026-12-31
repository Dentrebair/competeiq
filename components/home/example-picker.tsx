"use client";

import { useState } from "react";

import { CARD, Panel } from "@/components/page-header";
import { SignalTile } from "@/components/ui/chips";
import { Icon, TileLabel } from "@/components/ui/icon";

import { EXAMPLES } from "./examples";
import { ExampleHeading } from "./parts";

/** Changes on the left and the open one on the right, as in the app. */
export function ExamplePicker() {
  const [open, setOpen] = useState(0);
  const example = EXAMPLES[open];

  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] @3xl:gap-5">
      <ul aria-label="Example changes" className="flex flex-col gap-3">
        {EXAMPLES.map(({ store, signal, title }, index) => (
          <li key={store}>
            <button
              type="button"
              aria-pressed={index === open}
              onClick={() => setOpen(index)}
              className={`flex w-full items-center gap-3.5 rounded-2xl border p-4 text-left transition-colors ${
                index === open ? "border-accent bg-blue-wash" : "border-border bg-surface hover:border-accent"
              }`}
            >
              <SignalTile type={signal} className="size-9 rounded-lg" />
              <span className="min-w-0">
                <span className="block text-sm text-ink-muted">{store}</span>
                <span className="block text-base font-semibold leading-snug text-ink">{title}</span>
              </span>
            </button>
          </li>
        ))}
        <li className="px-1 text-sm text-ink-faint">Made-up stores and prices, shown the way the app shows real ones.</li>
      </ul>

      <Panel aria-live="polite" aria-label="The change you picked" className="p-5 sm:p-7">
        <div key={open} className="animate-appear">
          <ExampleHeading example={example} big />

          <p className="mt-6 inline-flex items-center gap-1.5 rounded-md bg-purple-wash px-2.5 py-1 text-sm font-semibold text-purple-ink">
            <Icon name="sparkles" className="size-4" />
            Below: what AI writes when you ask
          </p>

          <TileLabel icon="eye" hue="sky" className="mt-4">
            What it means for you
          </TileLabel>
          <ul className="mt-2 flex max-w-xl list-disc flex-col gap-1.5 pl-5 text-base leading-snug text-ink marker:text-sky">
            {example.meaning.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>

          <div className="mt-6 rounded-2xl bg-blue-wash p-4 sm:p-5">
            <TileLabel icon="bulb" hue="amber">
              What you could do
            </TileLabel>
            <p className="mt-2 max-w-xl text-lg font-medium leading-snug text-ink">{example.next}</p>
          </div>

          <TileLabel icon="pencil" hue="blue" className="mt-6">
            Ready-to-use text · {example.channel}
          </TileLabel>
          <div className={`mt-2.5 flex flex-col gap-2 bg-surface-sunken p-4 text-base leading-snug text-ink ${CARD.replace("bg-surface", "")}`}>
            {example.draft.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </div>
      </Panel>
    </div>
  );
}
