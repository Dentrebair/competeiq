import type { SalesChannel } from "@/lib/merchant-profile";

/**
 * What each channel is like, what the owner can change there, and what a finished
 * draft looks like. Facts about the channel only: what to do about a given move is
 * worked out per alert, so there are no scripts here to go stale.
 */
export type ChannelLens = {
  /** How people behave here, and why a competitor's move matters. */
  nature: string;
  levers: string;
  /** What `asset` must contain. */
  deliverable: string;
};

export const CHANNEL_LENS: Record<SalesChannel, ChannelLens> = {
  google_shopping: {
    nature: "Products sit side by side with prices showing, so shoppers here are the most price-sensitive.",
    levers: "Bundle and multipack listings in the product feed, promotion badges in Merchant Center, and bids split by search term.",
    deliverable: "A product feed title and badge text, then one bid rule in the form 'when this happens, do that'.",
  },
  meta_ads: {
    nature: "People discover products here and are shown ads again later. The same audience often sees competitors' ads.",
    levers: "The hook and angle of the ad, how budget is paced (sudden edits restart the ad's learning), and what the landing page leads with.",
    deliverable: "Two or three ad hooks, each on its own line, then one line on what to do with the budget.",
  },
  email_sms_klaviyo: {
    nature: "These people already know the brand. Those who looked but did not buy are often comparing stores.",
    levers: "Who receives it (for example visited recently but has not ordered), perks that are not discounts, and abandoned-cart copy.",
    deliverable: "Who to send it to, a subject line, then a message of about four short lines that works as an email or a text.",
  },
  organic_ig_tiktok_creators: {
    nature: "Trust and identity matter more than small price gaps. Objections show up in comments and direct messages.",
    levers: "Stories and Reels that show what the product is worth, and creator links to a bundle rather than a deeper code.",
    deliverable: "A three-slide Story or Reel script, one line per slide, then one line of guidance for a creator.",
  },
  youtube: {
    nature: "People research carefully here and search for one brand against another.",
    levers: "Video descriptions, pinned comments, how a comparison is framed, and links from partner creators.",
    deliverable: "A pinned comment or description update, then two or three talking points.",
  },
  tiktok_ads_shop: {
    nature: "Impulse buying. Shoppers respond quickly to a clear offer.",
    levers: "The opening seconds of the video, how a bundle listing is presented, and the brief given to creators.",
    deliverable: "A hook for the first three seconds, a short script, then how to word the offer on the listing.",
  },
  seo: {
    nature: "Traffic builds slowly from searches such as 'best X' and 'alternative to Y'.",
    levers: "Comparison and alternative pages, and pages for products a competitor has stopped selling.",
    deliverable: "A page title, a main heading, then a short outline of the page, one block per line.",
  },
};
