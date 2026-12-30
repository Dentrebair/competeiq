/** The only addresses a message is ever posted to. The database checks the same (supabase/37). Client-safe. */
const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;

export const isSlackWebhook = (value: string): boolean => value.length <= 300 && SLACK_WEBHOOK.test(value);
