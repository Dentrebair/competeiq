import type { Block, Message, MessageLink } from "./message";

/**
 * A message as a Slack post, sent to an incoming webhook.
 *
 * Links, not buttons. A Slack button reports every press back to an app that has to answer it,
 * and a webhook has nothing listening, so owners would see a warning triangle.
 */

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Slack ends a link at ">" and its label at "|". */
const link = ({ label, href }: MessageLink) => `<${escape(href).replace(/\|/g, "%7C")}|${escape(label).replace(/\|/g, "/")}>`;

const HEADER_CHARS = 150;
const SECTION_CHARS = 3000;
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text: cut(text, SECTION_CHARS) } });
const context = (text: string) => ({ type: "context", elements: [{ type: "mrkdwn", text: cut(text, SECTION_CHARS) }] });

function render(block: Block): object[] {
  switch (block.kind) {
    case "section":
      return [
        section(`*${escape(block.label)}*\n${escape(block.text)}`),
        ...(block.notes?.length ? [context(block.notes.map(escape).join("\n"))] : []),
      ];
    case "links":
      return [section(block.links.map(link).join("  ·  "))];
    case "list":
      return [
        section(`*${escape(block.label)}*`),
        ...block.items.map((item) =>
          section([`• *${escape(item.text)}*`, item.detail ? escape(item.detail) : null, item.links?.length ? item.links.map(link).join("  ·  ") : null].filter(Boolean).join("\n")),
        ),
      ];
    case "text":
      return [section(escape(block.text))];
  }
}

export function renderSlack({ subject, tags, title, meta, blocks, footer }: Message): { text: string; blocks: object[] } {
  const line = [tags.map((tag) => `*${escape(tag.label)}*`).join(" · "), meta ? escape(meta) : null].filter(Boolean).join("  |  ");
  return {
    // What a phone notification shows. "<!channel>" in here would page everyone, so it is escaped too.
    text: escape(subject),
    blocks: [
      // A header is shown as it is, "&lt;" included, so the brackets are dropped instead.
      { type: "header", text: { type: "plain_text", text: cut(title.replace(/[<>]/g, "").replace(/\s+/g, " "), HEADER_CHARS), emoji: false } },
      ...(line ? [context(line)] : []),
      ...blocks.flatMap(render),
      context(`${escape(footer.text)} ${link(footer.link)}`),
    ],
  };
}
