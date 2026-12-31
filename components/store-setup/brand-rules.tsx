"use client";

import { useState, useTransition, type FormEvent } from "react";

import { addBrandRule, removeBrandRule } from "@/app/actions/brand-rules";
import { Button, quietLink } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { ErrorText } from "@/components/ui/notice";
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
    <Fold card icon="rules" hue="purple" title="Your rules" hint={rules.length ? `${rules.length} ${rules.length === 1 ? "rule" : "rules"}` : "Optional"}>
      <p className="text-base text-ink-muted">What the AI must always follow when it writes for you. Still check its work: only your answer about discounts is also enforced automatically.</p>
      {rules.length ? (
        <ul className="mt-4 divide-y divide-border rounded-xl bg-surface-sunken">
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
                className={`shrink-0 text-sm ${quietLink}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {rules.length < MAX_RULES ? (
        <form onSubmit={add} className="mt-4">
          <Field id="rule-text" label="New rule">
            <Input
              id="rule-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={MAX_RULE_CHARS}
              placeholder="For example: never name a competitor in an ad"
              className="w-full"
            />
          </Field>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Select showLabel label="Applies to" value={channel} onChange={(event) => setChannel(isSalesChannel(event.target.value) ? event.target.value : "")}>
              <option value="">Everywhere</option>
              {Object.entries(CHANNEL_LABEL).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
            <Button type="submit" disabled={pending || text.trim().length < 3}>
              Add rule
            </Button>
          </div>
        </form>
      ) : (
        <p className="mt-3 text-sm text-ink-muted">That is the most rules you can have. Remove one to add another.</p>
      )}
      <ErrorText className="mt-3">{error}</ErrorText>
    </Fold>
  );
}
