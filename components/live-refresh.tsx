"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { NotUpdating } from "@/components/ui/chips";
import { connectionState, type Connection } from "@/lib/realtime";
import { createClient } from "@/lib/supabase/client";

/** One check can write many alerts at once. They are shown together, with one reload. */
const SETTLE_MS = 1500;

/**
 * Keeps a server-rendered page up to date: asks the server for it again when an alert arrives
 * or a briefing changes, and says so if it has stopped listening. Anything half typed or opened
 * stays as it was.
 */
export function LiveRefresh() {
  const router = useRouter();
  const [connection, setConnection] = useState<Connection>("connecting");

  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(waiting);
      waiting = setTimeout(() => router.refresh(), SETTLE_MS);
    };
    const supabase = createClient();
    const channel = supabase
      .channel("live-refresh")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "alerts" }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "digests" }, refresh)
      .subscribe((status) => setConnection((before) => connectionState(status) ?? before));
    return () => {
      clearTimeout(waiting);
      void supabase.removeChannel(channel);
    };
  }, [router]);

  return connection === "error" ? <NotUpdating /> : null;
}
