/**
 * One message, before it is an email or a Slack post. Everything here is plain text: each
 * renderer escapes it for where it is going, so no wording can break out of its place.
 */

export type MessageLink = { label: string; href: string };

export type Block =
  | { kind: "section"; label: string; text: string; notes?: string[] }
  | { kind: "links"; links: MessageLink[] }
  | { kind: "list"; label: string; items: { text: string; detail?: string; links?: MessageLink[] }[] }
  | { kind: "text"; text: string };

export type Tone = "alert" | "calm" | "plain";

export type Message = {
  subject: string;
  /** Shown beside the subject in an inbox. */
  preview: string;
  /** Short labels above the title, such as "High" and "Active ads". */
  tags: { label: string; tone: Tone }[];
  title: string;
  /** Whose store, and when. */
  meta?: string;
  blocks: Block[];
  footer: { text: string; link: MessageLink };
};
