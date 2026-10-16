import type { CompetitorSuggestion } from "@/lib/types/database";

/**
 * What the discovery route sends and the browser reads. Types only, so the
 * browser can share them without importing anything that touches the server.
 */

export type DiscoveryStage = "profile" | "searching" | "checking" | "saving";

export type DiscoveryRequest =
  /** Use the saved brand profile. */
  | { mode: "profile" }
  /** A web address or a description: read it, save it as the profile, then find competitors. */
  | { mode: "input"; input: string }
  /** Stand-ins for one specific site that could not be added. Unscored. */
  | { mode: "alternatives"; name: string; url: string };

export type DiscoveryFrame =
  /** Where it is. `percent` is work completed, weighted by how long each stage really takes. */
  | { type: "progress"; percent: number; stage: DiscoveryStage; label: string; round?: number; rounds?: number }
  /** One thing it just did or found, for the live log. */
  | { type: "activity"; text: string; tone: "info" | "ok" | "skip" }
  /** The best open suggestions so far. Sent after every round, so there is something to read long before the end. */
  | {
      type: "results";
      suggestions: CompetitorSuggestion[];
      rejected: { domain: string; reason: string }[];
      belowThreshold: number;
      strongMatches: number | null;
      final: boolean;
    }
  | { type: "error"; message: string };
