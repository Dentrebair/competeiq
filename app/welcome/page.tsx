import type { Metadata } from "next";

import { Hero, HomeBar } from "@/components/home/hero";
import { Closing, Compared, FreeTool, People, Questions, Steps, Trust, TryIt, Watched } from "@/components/home/sections";

const title = "REAL-LEAD: know what your rivals changed, and what to do next";
const description = "Watches the Shopify stores you compete with and shows you when prices, sales, products or stock change. One click tells you what it means and what to do.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, type: "website", siteName: "REAL-LEAD" },
  // The one page meant to be found. The rest stays out of search results (app/layout.tsx).
  robots: { index: true, follow: true },
};

/**
 * The homepage, for people without a login. `proxy.ts` shows it at "/", where an owner gets
 * their Overview. Everything it says the product does, it does today: change both together.
 */
export default function HomePage() {
  return (
    <div className="@container">
      <HomeBar />
      <main>
        <Hero />
        <Watched />
        <TryIt />
        <FreeTool />
        <Compared />
        <Steps />
        <People />
        <Trust />
        <Questions />
      </main>
      <Closing />
    </div>
  );
}
