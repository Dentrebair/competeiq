"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A window over the page. The browser's own dialog, so focus stays inside it, Escape closes
 * it and everything behind it is out of reach, without any of that being rebuilt here.
 */
export function Dialog({
  label,
  onClose,
  children,
  className = "m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-border p-6",
}: {
  /** Read aloud when it opens. */
  label: string;
  onClose: () => void;
  children: ReactNode;
  /** Replaces the size and position, for a panel that is not a small box in the middle. */
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(event) => {
        // The parent decides whether it is open, so the browser must not close it by itself.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // The dark area around it belongs to the dialog element; anything inside is a child.
        if (event.target === event.currentTarget) onClose();
      }}
      className={`bg-surface text-ink shadow-[var(--shadow-raised)] backdrop:bg-black/45 ${className}`}
    >
      {children}
    </dialog>
  );
}
