import type { Hue } from "@/components/ui/hue";
import type { IconName } from "@/components/ui/icon";

export interface Place {
  href: string;
  label: string;
  icon: IconName;
  hue: Hue;
  /** The page's big heading, without its full stop. Missing where it depends on the news. */
  headline?: string;
  /** The one line under it. */
  line?: string;
}

/** The pages: how each is named in the menu, what it opens with, and the icon and colour of links to it. */
export const PLACES = {
  overview: { href: "/", label: "Overview", icon: "overview", hue: "sky" },
  blueprint: { href: "/blueprint", label: "Launch Blueprint", icon: "blueprint", hue: "pink", headline: "Find where to start", line: "How your competitors price and sell, side by side." },
  alerts: { href: "/alerts", label: "Alerts", icon: "alerts", hue: "red", headline: "Every change, sorted", line: "Open one to see what they did. AI helps when you ask it to." },
  competitors: { href: "/competitors", label: "Competitors", icon: "competitors", hue: "blue", headline: "The stores you watch" },
  reports: { href: "/reports", label: "Reports", icon: "reports", hue: "teal", headline: "The bigger picture", line: "Your week, your briefings and a record of every change." },
  setup: { href: "/store-setup", label: "Store setup", icon: "setup", hue: "orange", headline: "Tell us what you sell", line: "The more we know, the better the advice." },
  calculator: { href: "/calculator", label: "Free tool", icon: "target", hue: "green", headline: "Should you match their sale?", line: "Put in three numbers. See what matching costs you, and what a bundle earns." },
  account: { href: "/account", label: "Account", icon: "user", hue: "slate", headline: "Your account", line: "How the app looks, and what you have used so far." },
} satisfies Record<string, Place>;

export type PlaceName = keyof typeof PLACES;

/** Exact for "/", and by its beginning for the rest, so a page inside another keeps it lit. */
export const isAt = (href: string, pathname: string): boolean => (href === "/" ? pathname === "/" : pathname.startsWith(href));

export const placeAt = (pathname: string): PlaceName => (Object.keys(PLACES) as PlaceName[]).find((name) => isAt(PLACES[name].href, pathname)) ?? "overview";
