import type { Metadata } from "next";

import { LinkedCalculator } from "@/components/calculator/linked-calculator";
import { HomeBar } from "@/components/home/hero";
import { PageBody, PageHeader, Panel, PanelHeading } from "@/components/page-header";
import { buttonClass } from "@/components/ui/button";

const title = "Should you match a rival's discount? Free profit calculator";
const description = "Put in your price and two costs. See what matching a competitor's sale does to your profit, how many more orders you'd need, and what a bundle earns instead.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, type: "website", siteName: "REAL-LEAD" },
  robots: { index: true, follow: true },
  // A link from a message carries its signed part in the address until the page has read it.
  referrer: "no-referrer",
};

/**
 * Free for anybody, without a login. Links in alert emails and Slack messages open it with
 * the competitor's sale filled in. It never knows what an owner's products cost them.
 */
export default function CalculatorPage() {
  return (
    <div className="@container pb-16">
      <HomeBar home="/welcome" />
      <PageHeader place="calculator" />
      <main>
        <PageBody>
          <Panel className="p-5 sm:p-8">
            <LinkedCalculator />
          </Panel>
          <Panel className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5 p-5 sm:p-8">
            <PanelHeading
              label="REAL-LEAD"
              title="Hear about their next sale first"
              description="It watches your rivals' stores and shows you what they change. One click tells you what it means and what to do."
            />
            <a href="/welcome#access" className={buttonClass()}>
              Request access
            </a>
          </Panel>
        </PageBody>
      </main>
    </div>
  );
}
