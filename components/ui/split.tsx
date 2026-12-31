"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { Panel } from "@/components/page-header";
import { textLink } from "@/components/ui/button";
import { Chevron } from "@/components/ui/field";

/**
 * A list on the left and what was picked from it on the right. Where there is only room for
 * one, what was picked takes the list's place, with a way back.
 */
export function Split({
  list,
  picked,
  opened,
  onBack,
  back,
  label,
  empty,
  children,
}: {
  list: ReactNode;
  /** Which one is on the right. */
  picked: number | null;
  /** They chose it. One shown by itself must not hide the list on a phone. */
  opened: boolean;
  onBack: () => void;
  back: string;
  /** Names the right side when read aloud. */
  label: string;
  /** On the right while nothing is picked. */
  empty: ReactNode;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);

  // In one column the pick takes the place of the list, so go to its top. The button shows only then.
  useEffect(() => {
    if (picked === null || !opened || !button.current?.offsetParent) return;
    button.current.focus({ preventScroll: true });
    button.current.closest("section")?.scrollIntoView();
  }, [picked, opened]);

  return (
    <div className="grid grid-cols-1 items-start gap-4 @3xl:grid-cols-[320px_minmax(0,1fr)] @5xl:grid-cols-[372px_minmax(0,1fr)]">
      <Panel className={`overflow-hidden ${opened ? "hidden @3xl:block" : ""}`}>{list}</Panel>
      {picked === null ? (
        <Panel className="hidden place-items-center px-8 py-20 text-center text-base text-ink-muted @3xl:grid">{empty}</Panel>
      ) : (
        <Panel
          key={picked}
          aria-label={label}
          className={`animate-appear scroll-mt-4 p-5 @3xl:sticky @3xl:top-4 @3xl:max-h-[calc(100dvh-2rem)] lg:@3xl:top-20 lg:@3xl:max-h-[calc(100dvh-6rem)] @3xl:overflow-y-auto @3xl:p-8 ${opened ? "" : "hidden @3xl:block"}`}
        >
          <button ref={button} type="button" onClick={onBack} className={`-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 text-base @3xl:hidden ${textLink}`}>
            <Chevron className="size-5 rotate-90" />
            {back}
          </button>
          {children}
        </Panel>
      )}
    </div>
  );
}
