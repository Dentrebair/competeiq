import type { AlertAction, FollowUpAnswer } from "@/lib/follow-up";
import { RESULT_AFTER_DAYS, RESULT_UNTIL_DAYS, answerAsFeedback } from "@/lib/follow-up";
import type { LinkSource } from "@/lib/notify/links";
import { CHECK_IN } from "@/lib/quotas";
import type { Alert } from "@/lib/types/database";

import { getPipelineDb } from "./pool";

/**
 * What the worker reads and writes to send messages and hear back. The worker's login goes
 * around the brand rules, so every query here names its brand.
 */

export interface Destination {
  brand_id: string;
  email: string | null;
  slack_webhook: string | null;
  weekly_on: boolean;
}

const DESTINATION = `
  select d.brand_id, case when d.email_on then d.email end as email, d.slack_webhook, d.weekly_on
    from public.brand_delivery d join public.brands b on b.id = d.brand_id and b.active`;

/** Where a brand wants its messages, or null when it wants none or is switched off. */
export async function getDestination(brandId: string): Promise<Destination | null> {
  const { rows } = await getPipelineDb().query<Destination>(`${DESTINATION} where d.brand_id = $1`, [brandId]);
  return rows[0] && channelsOf(rows[0]).length ? rows[0] : null;
}

export async function getDestinations(): Promise<Destination[]> {
  const { rows } = await getPipelineDb().query<Destination>(`${DESTINATION} order by d.brand_id`);
  return rows.filter((row) => channelsOf(row).length);
}

export const channelsOf = (to: Pick<Destination, "email" | "slack_webhook">): LinkSource[] => [
  ...(to.email ? (["email"] as const) : []),
  ...(to.slack_webhook ? (["slack"] as const) : []),
];

const ALERT_COLUMNS = `
  a.id, a.created_at, a.competitor_id, a.competitor_name, a.signal_type, a.severity, a.summary, a.impact, a.recommended_action,
  a.product_title, a.product_handle, a.product_url, a.currency, a.previous_price, a.current_price, a.delta_pct,
  a.ai_available, a.impact_score, a.event, a.facts, a.matched_product, a.move_channel`;

/** node-postgres gives bigint and numeric back as text, and times as dates. The app expects neither. */
function toAlert(row: Record<string, unknown>): Alert {
  const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return {
    ...row,
    id: Number(row.id),
    created_at: new Date(row.created_at as string).toISOString(),
    previous_price: number(row.previous_price),
    current_price: number(row.current_price),
    delta_pct: number(row.delta_pct),
    impact_score: number(row.impact_score),
  } as unknown as Alert;
}

const readAlerts = async (from: string, values: unknown[]): Promise<Alert[]> =>
  (await getPipelineDb().query(`select ${ALERT_COLUMNS} from ${from}`, values)).rows.map(toAlert);

export const getAlerts = (brandId: string, ids: string[]): Promise<Alert[]> =>
  readAlerts("public.alerts a where a.brand_id = $1 and a.id = any($2::bigint[]) order by a.id", [brandId, ids]);

export const getAlertsBetween = (brandId: string, from: Date, to: Date): Promise<Alert[]> =>
  readAlerts("public.alerts a where a.brand_id = $1 and a.created_at >= $2 and a.created_at < $3 order by a.created_at desc limit 500", [brandId, from, to]);

/** Used a day or more ago, not asked about yet and not answered already. */
export const getAlertsToAskAbout = (brandId: string): Promise<Alert[]> =>
  readAlerts(
    `public.alert_follow_ups f join public.alerts a on a.id = f.alert_id
     where f.brand_id = $1 and f.asked_at is null
       and f.first_action_at <= now() - make_interval(hours => $2) and f.first_action_at > now() - make_interval(hours => $3)
       and not exists (select 1 from public.recommendation_feedback r where r.alert_id = f.alert_id and r.verdict <> 'useful')
     order by f.first_action_at limit $4`,
    [brandId, CHECK_IN.afterHours, CHECK_IN.untilHours, CHECK_IN.maxPerMessage],
  );

/** Acted on about a week ago, and nothing said since about whether it worked. */
export const getAlertsActedOn = (brandId: string): Promise<Alert[]> =>
  readAlerts(
    `public.recommendation_feedback r join public.alerts a on a.id = r.alert_id
     where a.brand_id = $1 and r.verdict = 'acted_on'
       and r.updated_at <= now() - make_interval(days => $2) and r.updated_at > now() - make_interval(days => $3)
     order by r.updated_at limit $4`,
    [brandId, RESULT_AFTER_DAYS, RESULT_UNTIL_DAYS, CHECK_IN.maxPerMessage],
  );

export async function markAsked(brandId: string, alertIds: number[]): Promise<void> {
  await getPipelineDb().query("update public.alert_follow_ups set asked_at = now() where brand_id = $1 and alert_id = any($2::bigint[])", [brandId, alertIds]);
}

/** Whether a brand has already been asked something lately. */
export async function askedRecently(brandId: string): Promise<boolean> {
  const { rows } = await getPipelineDb().query<{ yes: boolean }>(
    `select exists (select 1 from public.deliveries
                     where brand_id = $1 and kind = 'check_in' and status = 'sent' and created_at > now() - make_interval(hours => $2)) as yes`,
    [brandId, CHECK_IN.hoursBetweenMessages],
  );
  return rows[0].yes;
}

// --- Sending -----------------------------------------------------------------

export interface DeliveryClaim {
  id: string;
  dedupe_key: string;
}

/**
 * Take these messages to send, leaving out any that were sent or are being sent. One that
 * failed can be taken again. A worker that stops between here and the mail service loses the
 * message rather than sending it twice; the alert itself is in the app either way.
 */
export async function claimDeliveries(
  brandId: string,
  channel: LinkSource,
  kind: "alert" | "check_in" | "weekly" | "test",
  messages: { dedupeKey: string; alertId?: number }[],
): Promise<DeliveryClaim[]> {
  const { rows } = await getPipelineDb().query<DeliveryClaim>(
    `insert into public.deliveries as d (brand_id, channel, kind, dedupe_key, alert_id)
     select $1, $2, $3, m.key, m.alert_id from unnest($4::text[], $5::bigint[]) as m(key, alert_id)
     on conflict (brand_id, channel, dedupe_key) do update set status = 'sending', error = null, updated_at = now() where d.status = 'failed'
     returning d.id, d.dedupe_key`,
    [brandId, channel, kind, messages.map((m) => m.dedupeKey), messages.map((m) => m.alertId ?? null)],
  );
  return rows;
}

export async function settleDeliveries(ids: string[], error: string | null): Promise<void> {
  await getPipelineDb().query("update public.deliveries set status = $2, error = $3, updated_at = now() where id = any($1::uuid[])", [
    ids,
    error === null ? "sent" : "failed",
    error,
  ]);
}

// --- Hearing back ------------------------------------------------------------

/** The first thing they did with an alert. Later ones change nothing. False when it is not that brand's alert. */
export async function recordAction(brandId: string, alertId: number, action: AlertAction, source: LinkSource): Promise<boolean> {
  const { rowCount } = await getPipelineDb().query(
    `with mine as (select a.id, a.brand_id from public.alerts a where a.id = $1 and a.brand_id = $2),
     added as (insert into public.alert_follow_ups (alert_id, brand_id, first_action, source)
               select id, brand_id, $3, $4 from mine on conflict (alert_id) do nothing)
     select 1 from mine`,
    [alertId, brandId, action, source],
  );
  return (rowCount ?? 0) > 0;
}

/** Their answer. One about results is never replaced by an older question's. False when it is not that brand's alert. */
export async function recordAnswer(brandId: string, alertId: number, answer: FollowUpAnswer): Promise<boolean> {
  const { verdict, reason } = answerAsFeedback(answer);
  const { rowCount } = await getPipelineDb().query(
    `with mine as (select a.id from public.alerts a where a.id = $1 and a.brand_id = $2),
     saved as (insert into public.recommendation_feedback as f (alert_id, verdict, reason) select id, $3, $4 from mine
               on conflict (alert_id) do update set verdict = excluded.verdict, reason = excluded.reason
               where f.verdict not in ('drove_results', 'no_results') or excluded.verdict in ('drove_results', 'no_results'))
     select 1 from mine`,
    [alertId, brandId, verdict, reason],
  );
  return (rowCount ?? 0) > 0;
}
