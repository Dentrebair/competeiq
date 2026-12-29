"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { DraftFeedback, DraftFrame, FallbackNote } from "@/lib/agent/draft";
import { readNdjson } from "@/lib/ndjson";
import { holdAtComplete } from "@/lib/progress-color";
import type { SalesChannel } from "@/lib/merchant-profile";
import type { ChannelDraft } from "@/lib/types/database";

/** What a draft is written for, as the route is told. */
export type DraftSubject = { alertId: number } | { blueprintId: string };

const isAbout = (draft: ChannelDraft, subject: DraftSubject) =>
  "alertId" in subject ? draft.alert_id === subject.alertId : draft.blueprint_id === subject.blueprintId;

/** The drafts a screen holds: the newest per subject and channel, and how to change them. */
export function useDraftStore(initial: ChannelDraft[]) {
  const [drafts, setDrafts] = useState(initial);
  return {
    about: (subject: DraftSubject): Map<SalesChannel, ChannelDraft> => {
      const newest = new Map<SalesChannel, ChannelDraft>();
      for (const draft of drafts) {
        if (!isAbout(draft, subject)) continue;
        const held = newest.get(draft.channel);
        if (!held || draft.created_at > held.created_at) newest.set(draft.channel, draft);
      }
      return newest;
    },
    add: (draft: ChannelDraft) => setDrafts((all) => [...all, draft]),
    answer: (id: string, feedback: DraftFeedback | null) =>
      setDrafts((all) => all.map((draft) => (draft.id === id ? { ...draft, feedback } : draft))),
  };
}

export type DraftStore = ReturnType<typeof useDraftStore>;

type Run<K> = { key: K; steps: string[]; startedAt: number; completing: boolean };
type Ended<K> = { key: K } & ({ note: FallbackNote } | { error: string });

/**
 * Ask the agent for one thing at a time and report each step as it happens. `key` says
 * which one is running, such as the channel. Leaving the page or pressing Stop ends the
 * request, which stops the spending.
 */
export function useAgentRun<K extends string, T>(url: string, onResult: (result: T) => void) {
  const [run, setRun] = useState<Run<K> | null>(null);
  const [ended, setEnded] = useState<Ended<K> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const onDone = useRef(onResult);
  useEffect(() => {
    onDone.current = onResult;
  }, [onResult]);
  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(
    async (key: K, body: object) => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setEnded(null);
      setRun({ key, steps: [], startedAt: Date.now(), completing: false });

      const end = (result: Ended<K> | null) => {
        if (abort.signal.aborted) return;
        setEnded(result);
        setRun(null);
      };
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: abort.signal,
        });
        if (!response.ok || !response.body) {
          const detail = await response.json().catch(() => null);
          throw new Error(detail?.error ?? `The draft failed (${response.status}).`);
        }
        for await (const raw of readNdjson(response.body)) {
          const frame = raw as unknown as DraftFrame;
          if (frame.type === "step") {
            setRun((now) => now && { ...now, steps: [...now.steps, frame.label] });
          } else if (frame.type === "done") {
            setRun((now) => now && { ...now, completing: true });
            await holdAtComplete();
            if (abort.signal.aborted) return;
            onDone.current(frame.draft as T);
            return end(null);
          } else if (frame.type === "fallback") return end({ key, note: frame.note });
          else if (frame.type === "error") return end({ key, error: frame.message });
        }
        // A stream that closed without saying how it went is a failure, not a success.
        end({ key, error: "The draft ended unexpectedly. Try again." });
      } catch (caught) {
        end({ key, error: caught instanceof Error ? caught.message : "The draft failed." });
      }
    },
    [url],
  );

  const stop = useCallback(() => {
    controller.current?.abort();
    setRun(null);
  }, []);

  return { run, ended, start, stop };
}
