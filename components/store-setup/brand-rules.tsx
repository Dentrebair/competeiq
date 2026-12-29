"use client";

import { useState, useTransition, type FormEvent } from "react";

import { addBrandRule, removeBrandRule } from "@/app/actions/brand-rules";
import { CHANNEL_LABEL, MAX_RULES, MAX_RULE_CHARS, isSalesChannel, type SalesChannel } from "@/lib/merchant-profile";
import type { BrandRule } from "@/lib/types/database";

/** The owner's own rules. Each is saved on its own, the moment it is added or removed. */
export function BrandRules({ initial }: { initial: BrandRule[] }) {
  const [rules, setRules] = useState(initial);
  const [text, setText] = useState("");
  const [channel, setChannel] = useState<SalesChannel | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const add = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await addBrandRule(text, channel || null);
      if (!result.ok) return setError(result.error);
      setRules((all) => [...all, result.rule]);
      setText("");
    });
  };

  const remove = (id: string) => {
    setError(null);
    startTransition(async () => {
      const result = await removeBrandRule(id);
      if (result.ok) setRules((all) => all.filter((rule) => rule.id !== id));
      else setError(result.error ?? "Couldn't remove the rule.");
    });
  };

  return (
    <section className="mb-6 rounded-2xl border border-border bg-surface p-6 shadow-sm">
      <h2 className="text-xl font-bold tracking-tight text-ink">Your rules (optional)</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-muted">
        Things the AI must always follow when it suggests something or writes for you. It is told every rule, but check its work: only your
        answer about discounts is also enforced automatically.
      </p>

      {rules.length ? (
        <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
          {rules.map((rule) => (
            <li key={rule.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <span className="min-w-0 break-words text-base text-ink">
                {rule.rule_text}
                <span className="block text-sm text-ink-faint">{rule.channel ? `Only for ${CHANNEL_LABEL[rule.channel]}` : "Everywhere"}</span>
              </span>
              <button
                type="button"
                onClick={() => remove(rule.id)}
                disabled={pending}
                aria-label={`Remove the rule: ${rule.rule_text}`}
                className="shrink-0 text-sm font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {rules.length < MAX_RULES ? (
        <form onSubmit={add} className="mt-4">
          <label htmlFor="rule-text" className="block text-sm font-semibold text-ink">
            New rule
          </label>
          <input
            id="rule-text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_RULE_CHARS}
            placeholder="For example: never name a competitor in an ad"
            className="mt-2 w-full rounded-lg border border-border bg-surface px-4 py-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="flex min-w-0 max-w-full items-center gap-2 text-sm font-semibold text-ink">
              Applies to
              <select
                value={channel}
                onChange={(event) => setChannel(isSalesChannel(event.target.value) ? event.target.value : "")}
                className="min-w-0 rounded-lg border border-border bg-surface px-3 py-2.5 text-base font-normal text-ink focus:border-accent focus:outline-none"
              >
                <option value="">Everywhere</option>
                {Object.entries(CHANNEL_LABEL).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={pending || text.trim().length < 3}
              className="rounded-lg bg-solid px-4 py-2.5 text-base font-semibold text-solid-ink transition-colors hover:bg-solid-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              Add rule
            </button>
          </div>
        </form>
      ) : (
        <p className="mt-3 text-sm text-ink-muted">That is the most rules you can have. Remove one to add another.</p>
      )}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-sev-critical">
          {error}
        </p>
      ) : null}
    </section>
  );
}
