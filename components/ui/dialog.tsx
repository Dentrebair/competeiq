"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { Headline, Rings } from "@/components/ui/brand";

/**
 * The blue strip a window or a side panel opens with, like the top of every page. On paper it
 * is plain text, because most printers leave the blue out and white words would vanish.
 */
export const WindowHeader = ({ label, title, line, onClose }: { label: string; /** Without a full stop. */ title: string; line?: string; onClose: () => void }) => (
  <header className="on-blue relative isolate flex shrink-0 items-start justify-between gap-4 overflow-hidden bg-hero px-5 py-5 text-on-solid sm:px-6 print:bg-transparent print:p-0 print:text-ink">
    <Rings className="absolute -right-14 -top-24 -z-10 size-60 print:hidden" />
    <div className="min-w-0">
      <p className="eyebrow tabular text-on-solid print:text-ink">{label}</p>
      <h2 className="mt-1 text-2xl leading-tight">
        <Headline>{title}</Headline>
      </h2>
      {line ? <p className="mt-1 line-clamp-2 text-sm">{line}</p> : null}
    </div>
    <button
      type="button"
      onClick={onClose}
      className="-mr-1.5 -mt-1.5 grid size-10 shrink-0 place-items-center rounded-md transition-colors hover:bg-on-solid/15 pointer-coarse:size-11 print:hidden"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="m3 3 10 10M13 3 3 13" />
      </svg>
      <span className="sr-only">Close</span>
    </button>
  </header>
);

const WIDTH = { sm: "max-w-sm", lg: "max-w-lg", xl: "max-w-xl", wide: "max-w-5xl" };

/**
 * A window over the page. The browser's own dialog, so focus stays inside it, Escape closes
 * it and everything behind it is out of reach, without any of that being rebuilt here.
 */
export function Dialog({
  label,
  title,
  width = "sm",
  startAtTop = false,
  footer,
  onClose,
  children,
}: {
  /** The small capitals above the title. */
  label: string;
  /** Without a full stop. Also read aloud when it opens. */
  title: string;
  width?: keyof typeof WIDTH;
  /** For a window to read first, even though it has boxes to type in. */
  startAtTop?: boolean;
  /** Buttons that stay in view while the rest scrolls. */
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      // A form is ready to type in. Anything else starts at the top.
      if (!startAtTop) element.querySelector<HTMLElement>("input, select, textarea")?.focus();
    }
    return () => element?.close();
  }, [startAtTop]);

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        // The parent decides whether it is open, so the browser must not close it by itself.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // The dark area around it belongs to the dialog element; anything inside is a child.
        if (event.target === event.currentTarget) onClose();
      }}
      className={`m-auto w-[calc(100%-2rem)] overflow-hidden rounded-2xl bg-surface text-ink shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm open:animate-appear ${WIDTH[width]}`}
    >
      <div className="flex max-h-[88dvh] flex-col print:max-h-none">
        <WindowHeader label={label} title={title} onClose={onClose} />
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 print:overflow-visible print:px-0">{children}</div>
        {footer ? <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-5 py-4 sm:px-6 print:hidden">{footer}</footer> : null}
      </div>
    </dialog>
  );
}
