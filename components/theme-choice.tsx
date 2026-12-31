"use client";

import { useSyncExternalStore } from "react";

import { Segmented } from "@/components/ui/segmented";

const LABEL = { auto: "Automatic", light: "Light", dark: "Dark" };
type Theme = keyof typeof LABEL;

const KEY = "competeiq-theme";
const listeners = new Set<() => void>();

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** The page itself remembers the choice: app/layout.tsx puts it on <html> before anything is drawn. */
const read = (): Theme => (document.documentElement.dataset.theme as Theme | undefined) ?? "auto";

function choose(theme: Theme) {
  const root = document.documentElement;
  if (theme === "auto") delete root.dataset.theme;
  else root.dataset.theme = theme;
  try {
    if (theme === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Private browsing. It still applies until the page is closed.
  }
  for (const tell of listeners) tell();
}

/** Light, dark, or whatever the device is set to. */
export function ThemeChoice() {
  const theme = useSyncExternalStore(subscribe, read, () => "auto" as const);
  return <Segmented label="Appearance" value={theme} onChange={choose} options={(Object.keys(LABEL) as Theme[]).map((value) => ({ value, label: LABEL[value] }))} />;
}
