"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Button, textLink } from "@/components/ui/button";
import { ErrorText } from "@/components/ui/notice";
import { ANSWER_LABEL, FOLLOW_UP, type FollowUpAnswer, type FollowUpQuestion } from "@/lib/follow-up";

type State =
  | { at: "loading" }
  | { at: "leaving"; href: string }
  | { at: "asking"; ask: FollowUpQuestion; title: string }
  | { at: "problem"; message: string };

async function post(body: object): Promise<Record<string, unknown>> {
  const response = await fetch("/api/go", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !result) throw new Error(typeof result?.error === "string" ? result.error : "Something went wrong. Try the link again in a moment.");
  return result;
}

const messageOf = (error: unknown) => (error instanceof Error && error.name === "Error" ? error.message : "Couldn't reach REAL-LEAD. Check your connection and try again.");

/** Reads the signed part after "#", then either goes on to the address or asks the question. */
export function GoLink() {
  const [state, setState] = useState<State>({ at: "loading" });
  const [saving, setSaving] = useState<FollowUpAnswer | null>(null);
  const [answered, setAnswered] = useState<FollowUpAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const token = useRef<string | null>(null);

  useEffect(() => {
    // React runs this twice in development. The link is read once and then taken out of the address bar.
    if (token.current !== null) return;
    token.current = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    const read = token.current ? post({ token: token.current }) : Promise.reject(new Error("This link isn't complete. Open it from the message again."));
    read
      .then((result) => {
        if (typeof result.href === "string") {
          setState({ at: "leaving", href: result.href });
          window.location.replace(result.href);
        } else setState({ at: "asking", ask: result.ask as FollowUpQuestion, title: String(result.title) });
      })
      .catch((caught) => setState({ at: "problem", message: messageOf(caught) }));
  }, []);

  const answer = async (choice: FollowUpAnswer) => {
    setSaving(choice);
    setError(null);
    try {
      await post({ token: token.current, answer: choice });
      setAnswered(choice);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(null);
    }
  };

  if (state.at === "loading" || state.at === "leaving") {
    return (
      <div aria-live="polite">
        <h1 className="text-xl font-bold tracking-tight text-ink">One moment</h1>
        <p className="mt-2 text-base text-ink-muted">
          {state.at === "leaving" ? (
            <>
              Taking you there. If nothing happens,{" "}
              <a href={state.href} rel="noreferrer" className={textLink}>
                open the page yourself
              </a>
              .
            </>
          ) : (
            "Opening your link."
          )}
        </p>
      </div>
    );
  }

  if (state.at === "problem") {
    return (
      <>
        <h1 className="text-xl font-bold tracking-tight text-ink">We couldn&apos;t open that link</h1>
        <ErrorText className="mt-2">{state.message}</ErrorText>
        <Link href="/alerts" className={`mt-5 inline-block text-base ${textLink}`}>
          Go to your alerts
        </Link>
      </>
    );
  }

  const { question, answers } = FOLLOW_UP[state.ask];
  return (
    <>
      <p className="text-base text-ink-muted">{state.title}</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{question}</h1>
      <div className="mt-5 flex flex-col gap-2.5" role="group" aria-label={question}>
        {answers.map((choice) => (
          <Button key={choice} variant={answered === choice ? "accent" : "outline"} aria-pressed={answered === choice} disabled={saving !== null} onClick={() => void answer(choice)}>
            {saving === choice ? "Saving…" : ANSWER_LABEL[choice]}
          </Button>
        ))}
      </div>
      <ErrorText className="mt-4">{error}</ErrorText>
      <p role="status" className="mt-4 text-base text-ink-muted">
        {answered ? "Saved, thank you. You can change it here, or close this page." : "One tap is enough. Later suggestions learn from your answer."}
      </p>
    </>
  );
}
