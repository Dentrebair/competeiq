"use client";

import { useCallback, useEffect, useState } from "react";

import { markAlertRead, markAlertUnread } from "@/app/actions/alerts";
import { connectionState, type Connection } from "@/lib/realtime";
import { createClient } from "@/lib/supabase/client";
import type { Alert, SignalConfig } from "@/lib/types/database";

/**
 * Whether a Realtime payload carries enough to render a row.
 *
 * `payload.new` is typed as `T` but is genuinely `T | {}` at runtime — Supabase
 * sends partial records for oversized payloads and rows the subscriber can only
 * partly read. Feeding one straight into state put `undefined` where the
 * renderer expected strings and took down the whole list.
 */
function isRenderableAlert(row: unknown): row is Alert {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Partial<Alert>;
  return (
    typeof candidate.id === "number" &&
    typeof candidate.severity === "string" &&
    typeof candidate.summary === "string" &&
    typeof candidate.created_at === "string"
  );
}

/** The alerts on screen, kept up to date by Supabase, and marking one read. */
export function useLiveAlerts(initialAlerts: Alert[], initialConfigs: SignalConfig[]) {
  const [alerts, setAlerts] = useState<Alert[]>(initialAlerts);
  const [configs, setConfigs] = useState<SignalConfig[]>(initialConfigs);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [error, setError] = useState<string | null>(null);
  /** Live payloads we could not render. Surfaced, never silently dropped. */
  const [missedLive, setMissedLive] = useState(0);

  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel("alerts-table")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "alerts" }, (payload) => {
        if (!isRenderableAlert(payload.new)) {
          setMissedLive((n) => n + 1);
          return;
        }
        const incoming = payload.new;
        // The server-rendered page and the live stream overlap, so never trust that an insert is new.
        setAlerts((prev) => (prev.some((a) => a.id === incoming.id) ? prev : [incoming, ...prev]));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "alerts" }, (payload) => {
        if (!isRenderableAlert(payload.new)) return;
        const updated = payload.new;
        setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "signal_configs" }, (payload) => {
        if (!payload.new || typeof payload.new !== "object") return;
        const updated = payload.new as Partial<SignalConfig>;
        setConfigs((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
      })
      .subscribe((status) => setConnection((before) => connectionState(status) ?? before));

    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  const toggleRead = useCallback(async (alert: Alert) => {
    const next = !alert.is_read;
    const show = (is_read: boolean, read_at: string | null) =>
      setAlerts((prev) => prev.map((a) => (a.id === alert.id ? { ...a, is_read, read_at } : a)));

    // Optimistic: the operator should not wait on a round trip to triage.
    show(next, next ? new Date().toISOString() : null);
    setError(null);

    const result = next ? await markAlertRead(alert.id) : await markAlertUnread(alert.id);
    if (!result.ok) {
      // Roll back rather than leave the UI asserting something untrue.
      show(alert.is_read, alert.read_at);
      setError(result.error ?? "Could not update that alert.");
    }
  }, []);

  return { alerts, configs, connection, error, missedLive, toggleRead };
}
