/** What Supabase's connection says, in the three states a screen shows. */
export type Connection = "connecting" | "live" | "error";

/** Null for a status that changes nothing, such as closing the page. */
export function connectionState(status: string): Connection | null {
  if (status === "SUBSCRIBED") return "live";
  return status === "CHANNEL_ERROR" || status === "TIMED_OUT" ? "error" : null;
}
