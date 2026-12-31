import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";

import { NONCE_HEADER } from "@/lib/security-headers";

import { FONTS } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "REAL-LEAD",
  description: "Competitor intelligence for ecommerce and D2C brands.",
  // Invited brands only: keep it out of search results entirely.
  robots: { index: false, follow: false },
};

/** Lets the tab bar sit against the bottom edge of a phone, clear of its home line. */
export const viewport: Viewport = { viewportFit: "cover", themeColor: "#1019ec" };

/**
 * Applied before first paint, on purpose.
 *
 * The theme lives in localStorage, which React cannot read during SSR. Setting
 * `data-theme` from an effect instead would paint the wrong theme first and
 * correct it a frame later — a white flash on every navigation for anyone who
 * chose dark. This runs synchronously in <head>, before the body renders.
 *
 * It only ever writes an *explicit* choice. With nothing stored the attribute
 * stays absent, which is what lets `prefers-color-scheme` decide — the
 * three-state behaviour the stylesheet is built around.
 */
const THEME_SCRIPT = `
try {
  var t = localStorage.getItem("competeiq-theme");
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t;
} catch (e) {}
`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading it also makes every page render per request, which the one-time code needs.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en" className={`h-full ${FONTS}`}>
      <head>
        {/* Browsers hide the code from scripts once read, so React would report a mismatch. */}
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full font-sans antialiased">{children}</body>
    </html>
  );
}
