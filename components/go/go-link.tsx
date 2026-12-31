"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ANSWER_HUE } from "@/components/ui/hue";
import { Button, textLink } from "@/components/ui/button";
import { CenteredHeading } from "@/components/ui/centered";
import { ErrorText } from "@/components/ui/notice";
import { ANSWER_LABEL, FOLLOW_UP, type FollowUpAnswer, type FollowUpQuestion } from "@/lib/follow-up";
import { openSignedLink, takeToken } from "@/lib/go-client";

type State =
  | { at: "loading" }
  | { at: "leaving"; href: string }
  | { at: "asking"; ask: FollowUpQuestion; title: string }
  | { at: "problem"; message: string };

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
    token.current = takeToken();
    const read = token.current ? openSignedLink({ token: token.current }) : Promise.reject(new Error("This link isn't complete. Open it from the message again."));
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
      await openSignedLink({ token: token.current, answer: choice });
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
        <CenteredHeading label="Your link">One moment</CenteredHeading>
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
        <CenteredHeading label="Your link">{"We couldn't open that link"}</CenteredHeading>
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
      <CenteredHeading label="Your turn">{question}</CenteredHeading>
      <p className="mt-2 text-base text-ink-muted">{state.title}</p>
      <div className="mt-5 flex flex-col gap-2.5" role="group" aria-label={question}>
        {answers.map((choice) => (
          <Button key={choice} variant={answered === choice ? "solid" : "soft"} tone={ANSWER_HUE[choice]} aria-pressed={answered === choice} disabled={saving !== null} onClick={() => void answer(choice)}>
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
