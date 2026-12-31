"use client";

import { useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";

import { connectSlack, disconnectSlack, sendTest, setDelivery, type DeliveryResult } from "@/app/actions/delivery";
import { TimeAgo } from "@/components/time-ago";
import { Button } from "@/components/ui/button";
import { Field, Input, Switch } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { Notice } from "@/components/ui/notice";
import type { BrandDelivery, Delivery } from "@/lib/types/database";

type Channel = Delivery["channel"];
/** The newest message to each place, which is how an owner finds out that sending stopped working. */
export type LastSent = Partial<Record<Channel, Pick<Delivery, "status" | "error" | "created_at">>>;

const NONE: Pick<BrandDelivery, "email_on" | "slack_connected" | "weekly_on"> = { email_on: false, slack_connected: false, weekly_on: true };

const ID = "alerts";

/** Where alerts are sent. Nothing is, until one of these is switched on. */
export function AlertDelivery({ email, settings, last }: { email: string; settings: BrandDelivery | null; last: LastSent }) {
  const [now, setNow] = useState(settings ?? NONE);
  const [address, setAddress] = useState("");
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  /** Shown at once, and put back if it could not be saved. */
  const run = (save: () => Promise<DeliveryResult>, change: Partial<typeof now> = {}, done?: string) => {
    const before = now;
    setMessage(null);
    setNow({ ...before, ...change });
    startTransition(async () => {
      const result = await save().catch((): DeliveryResult => ({ ok: false, error: "Couldn't reach REAL-LEAD. Try again." }));
      if (!result.ok) {
        setNow(before);
        setMessage({ tone: "error", text: result.error });
        return;
      }
      if ("slack_connected" in change) setAddress("");
      const text = result.notice ?? done;
      if (text) setMessage({ tone: "info", text });
    });
  };

  const connect = (event: FormEvent) => {
    event.preventDefault();
    run(() => connectSlack(address), { slack_connected: true }, "Slack is connected. Send a test to check it.");
  };
  // An address is saved with the switch, so switching back on after a login change uses the new one.
  const to = settings?.email && settings.email_on ? settings.email : email;
  const places = [now.email_on ? "Email" : "", now.slack_connected ? "Slack" : ""].filter(Boolean);
  const sending = places.length > 0;

  // Messages link here to change where they go, so arriving that way finds it open.
  useEffect(() => {
    const panel = document.getElementById(ID);
    if (window.location.hash === `#${ID}` && panel instanceof HTMLDetailsElement) panel.open = true;
  }, []);

  return (
    <Fold card id={ID} icon="alerts" hue="red" title="Where to send your alerts" hint={sending ? places.join(" and ") : "Not sent anywhere yet"}>
      <p className="text-base text-ink-muted">One short message when something important changes. Smaller changes wait for Monday&apos;s summary.</p>
      <div className="mt-2 divide-y divide-border">
        <Row
          title="Email"
          detail={`To ${to}, the address you log in with.`}
          last={now.email_on ? last.email : undefined}
          control={<Switch label="Send alerts by email" checked={now.email_on} disabled={pending} onChange={(on) => run(() => setDelivery("email_on", on), { email_on: on })} />}
        >
          {now.email_on ? (
            <Button variant="soft" tone="blue" size="sm" disabled={pending} onClick={() => run(() => sendTest("email"))}>
              Send a test email
            </Button>
          ) : null}
        </Row>

        <Row
          title="Slack"
          detail={now.slack_connected ? "Connected. The address is hidden because anyone who has it can post to your Slack." : "Posts to one channel you choose."}
          last={now.slack_connected ? last.slack : undefined}
        >
          {now.slack_connected ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="soft" tone="blue" size="sm" disabled={pending} onClick={() => run(() => sendTest("slack"))}>
                Send a test to Slack
              </Button>
              <Button variant="soft" tone="red" size="sm" disabled={pending} onClick={() => run(disconnectSlack, { slack_connected: false }, "Slack is disconnected.")}>
                Disconnect
              </Button>
            </div>
          ) : (
            <form onSubmit={connect}>
              <Field
                id="slack-webhook"
                label="Slack webhook address"
                hint="In Slack, open Apps, add Incoming Webhooks, choose a channel, then copy the address it gives you."
              >
                <div className="flex flex-wrap gap-2">
                  <Input
                    id="slack-webhook"
                    // Hidden like a password, because it works like one.
                    type="password"
                    autoComplete="off"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    placeholder="https://hooks.slack.com/services/…"
                    className="flex-1 basis-60"
                  />
                  <Button type="submit" variant="soft" tone="blue" disabled={pending || !address.trim()}>
                    Connect
                  </Button>
                </div>
              </Field>
            </form>
          )}
        </Row>

        <Row
          title="Monday summary"
          detail={sending ? "The smaller changes from last week, and whether your moves worked. Skipped when there is nothing in it." : "Switch on email or Slack first."}
          control={
            <Switch
              label="Send the Monday summary"
              checked={sending && now.weekly_on}
              disabled={pending || !sending}
              onChange={(on) => run(() => setDelivery("weekly_on", on), { weekly_on: on })}
            />
          }
        />
      </div>
      {message ? (
        <Notice tone={message.tone} className="mt-4">
          {message.text}
        </Notice>
      ) : null}
    </Fold>
  );
}

function Row({
  title,
  detail,
  last,
  control,
  children,
}: {
  title: string;
  detail: string;
  last?: LastSent[Channel];
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          <p className="break-words text-sm text-ink-muted">{detail}</p>
          {last?.status === "sent" ? (
            <p className="mt-1 text-sm text-ink-muted">
              Last message sent <TimeAgo iso={last.created_at} />.
            </p>
          ) : null}
        </div>
        {control}
      </div>
      {last?.status === "failed" ? (
        <Notice className="mt-3">
          The last message didn&apos;t get through (<TimeAgo iso={last.created_at} />). {last.error}
        </Notice>
      ) : null}
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}
