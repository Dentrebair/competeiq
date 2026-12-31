import type { Severity } from "@/lib/types/database";
import type { SignalType } from "@/lib/signals";

/** A change the homepage shows, in the parts the app shows a real one in. Every store and price here is made up. */
export interface Example {
  store: string;
  signal: SignalType;
  severity: Severity;
  title: string;
  item: string;
  before: string;
  after: string;
  meaning: string[];
  next: string;
  channel: string;
  /** One line of ready-to-use text each. */
  draft: string[];
}

export const EXAMPLES: Example[] = [
  {
    store: "Oakmoor Coffee",
    signal: "promo_discount",
    severity: "high",
    title: "25% off 6 blends",
    item: "House Blend, 12 oz",
    before: "$20",
    after: "$15",
    meaning: ["Your House Blend at $19 now looks $4 dearer.", "Six blends went on sale together, so shoppers will notice."],
    next: "Keep your price. Offer two bags for $34, so the better deal comes with a bigger order.",
    channel: "Email",
    draft: ["Subject: Two bags, one good price", "Hi [first name], two bags of House Blend are now $34.", "One for the kitchen, one for the office."],
  },
  {
    store: "Fernwick Skin",
    signal: "inventory_status",
    severity: "high",
    title: "Vitamin C Serum sold out",
    item: "All sizes",
    before: "In stock",
    after: "Sold out",
    meaning: ["They still run 3 ads for it, so those clicks reach a sold-out page.", "Yours is in stock at $28. You don't need a discount to win them."],
    next: "Put your serum first on your homepage and in your ads, at full price.",
    channel: "Instagram ads",
    draft: ["Hook 1: The vitamin C serum that's in stock.", "Hook 2: One serum. Every morning. $28.", "Budget: move spend here while theirs is sold out."],
  },
  {
    store: "Tailbrook Pets",
    signal: "sku_price_change",
    severity: "medium",
    title: "8% price rise on Salmon Dinner",
    item: "12 lb bag",
    before: "$62",
    after: "$67",
    meaning: ["Your $58 bag is now $9 cheaper.", "You may have room to raise your own price."],
    next: "Hold your price for two weeks, and lead with it where prices show side by side.",
    channel: "Google Shopping",
    draft: ["Title: Salmon Dog Food, Grain Free, 12 lb Bag", "Bid rule: when someone searches for salmon dog food, bid higher while your bag costs less."],
  },
];
