"use client";

import { useActionState } from "react";

import { requestAccess, type AccessState } from "@/app/actions/access";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Icon, IconTile } from "@/components/ui/icon";
import { ErrorText } from "@/components/ui/notice";

const INITIAL: AccessState = { error: null, sentTo: null, email: "", store: "" };

/** The last thing on the homepage: an email address and the store it is for. */
export function AccessForm() {
  const [state, action, sending] = useActionState(requestAccess, INITIAL);

  if (state.sentTo) {
    return (
      <div role="status">
        <IconTile hue="green" className="size-11 rounded-lg">
          <Icon name="check" className="size-6" />
        </IconTile>
        <p className="mt-4 font-display text-2xl font-bold leading-tight tracking-tight">You&rsquo;re on the list</p>
        <p className="mt-2 text-base text-ink-muted">
          We&rsquo;ll write to <span className="break-words font-medium text-ink">{state.sentTo}</span>.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-5">
      <Field id="access-email" label="Your email">
        <Input id="access-email" name="email" type="email" autoComplete="email" required maxLength={254} defaultValue={state.email} placeholder="you@yourbrand.com" className="w-full" />
      </Field>
      <Field id="access-store" label="Your store address (optional)">
        <Input id="access-store" name="store" inputMode="url" autoComplete="url" autoCapitalize="none" maxLength={200} defaultValue={state.store} placeholder="yourbrand.com" className="w-full" />
      </Field>
      {/* For programs that fill in every box they find. People never see it. */}
      <input name="leave_empty" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />

      <ErrorText>{state.error}</ErrorText>

      <Button type="submit" disabled={sending}>
        {sending ? "Sending…" : "Request access"}
      </Button>
      <p className="text-sm text-ink-muted">By invitation for now. We only use this to reply to you.</p>
    </form>
  );
}
