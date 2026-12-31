import { AppNav } from "@/components/app-nav";
import { ChatProvider } from "@/components/chat-provider";
import { ALERTS_SHOWN } from "@/lib/alert-events";
import { requireUser } from "@/lib/dal";
import { isEarlyStage } from "@/lib/merchant-profile";
import { followedBy, needsAttention } from "@/lib/overview";
import { createClient } from "@/lib/supabase/server";

/**
 * The authenticated shell. `/login` sits outside this route group so it renders
 * without the navigation: places you cannot go to yet read as broken.
 *
 * Route groups do not appear in the URL, so `/`, `/alerts` and the rest are
 * unchanged by living under `(app)`.
 */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  // The authorization boundary — see lib/dal.ts for why this is here and not in
  // proxy.ts. Every page inside this group is covered by it, and each still
  // calls requireUser() itself: a layout is not a guarantee, because a page can
  // be rendered without its layout during some navigations.
  const user = await requireUser();
  const supabase = await createClient();

  // Drives the badge on Alerts: the same number the Alerts page shows as important.
  const [{ data: unread }, { data: competitors }, { data: profile }] = await Promise.all([
    supabase.from("alerts").select("is_read, severity, ai_available, event, product_title, competitor_id, competitor_name").eq("is_read", false).order("created_at", { ascending: false }).limit(ALERTS_SHOWN),
    supabase.from("competitors").select("id, name"),
    supabase.from("brand_profile").select("stage").limit(1).maybeSingle(),
  ]);
  const followed = followedBy(competitors ?? []);
  const waiting = (unread ?? []).filter((alert) => followed(alert) && needsAttention(alert)).length;

  return (
    <ChatProvider>
      <div className="min-h-dvh">
        <AppNav email={user.email ?? ""} unreadCount={waiting} showBlueprint={isEarlyStage(profile?.stage)} />
        {/* A container: opening the chat narrows the page but not the window, so layouts inside
            use @2xl, @3xl and @5xl (the page's width) instead of md, lg and xl.
            The space at the bottom keeps the last line clear of the tab bar. */}
        <div className="@container pb-28 lg:pb-16">{children}</div>
      </div>
    </ChatProvider>
  );
}
