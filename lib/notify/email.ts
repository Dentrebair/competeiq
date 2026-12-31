import type { Block, Message, MessageLink, Tone } from "./message";

/** A message as an email: HTML that old mail apps can show, and the same words as plain text. */

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// The same colours as the app (app/globals.css). Mail apps cannot read those, so they are written out.
const INK = "#0b0c14";
const MUTED = "#5f616c";
const LINE = "#e3e4de";
const LINK = "#1019ec";
const TAG: Record<Tone, string> = {
  alert: "background:#ffd9d7;color:#b3161f",
  calm: "background:#c9f2d9;color:#0e6237",
  plain: "background:#e9e9e3;color:#484a54",
};
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

const link = ({ label, href }: MessageLink) => `<a href="${escape(href)}" style="color:${LINK};font-weight:600">${escape(label)}</a>`;
const label = (text: string) =>
  `<p style="margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.04em;color:${MUTED};text-transform:uppercase">${escape(text)}</p>`;
const paragraph = (text: string, style = "") => `<p style="margin:0 0 6px;font-size:15px;line-height:1.5;${style}">${escape(text)}</p>`;

function html(block: Block): string {
  switch (block.kind) {
    case "section":
      return label(block.label) + paragraph(block.text) + (block.notes ?? []).map((note) => paragraph(note, `color:${MUTED};font-size:14px`)).join("");
    case "links":
      return `<p style="margin:0;font-size:15px;line-height:1.9">${block.links.map(link).join(" &nbsp;&middot;&nbsp; ")}</p>`;
    case "list":
      return (
        label(block.label) +
        block.items
          .map(
            (item) =>
              `<div style="padding:8px 0;border-top:1px solid ${LINE}">${paragraph(item.text, "margin:0;font-weight:600")}${
                item.detail ? paragraph(item.detail, `margin:2px 0 0;font-size:14px;color:${MUTED}`) : ""
              }${item.links?.length ? `<p style="margin:4px 0 0;font-size:14px">${item.links.map(link).join(" &nbsp;&middot;&nbsp; ")}</p>` : ""}</div>`,
          )
          .join("")
      );
    case "text":
      return paragraph(block.text);
  }
}

function plain(block: Block): string {
  const links = (all: MessageLink[]) => all.map(({ label: name, href }) => `${name}: ${href}`).join("\n");
  switch (block.kind) {
    case "section":
      return [block.label.toUpperCase(), block.text, ...(block.notes ?? [])].join("\n");
    case "links":
      return links(block.links);
    case "list":
      return [
        block.label.toUpperCase(),
        ...block.items.map((item) => [`- ${item.text}`, item.detail, item.links?.length ? links(item.links) : null].filter(Boolean).join("\n")),
      ].join("\n");
    case "text":
      return block.text;
  }
}

export function renderEmail(message: Message): { subject: string; html: string; text: string } {
  const { subject, preview, tags, title, meta, blocks, footer } = message;
  const tagRow = tags
    .map((tag) => `<span style="display:inline-block;margin:0 6px 6px 0;padding:3px 9px;border-radius:3px;font-size:12px;font-weight:700;${TAG[tag.tone]}">${escape(tag.label)}</span>`)
    .join("");
  return {
    // A line break in a subject would start a new mail header.
    subject: subject.replace(/\s+/g, " ").trim().slice(0, 150),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f5f5f1;${FONT};color:${INK}">
<div style="display:none;max-height:0;overflow:hidden">${escape(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:10px">
<tr><td style="padding:24px 24px 8px">${tagRow ? `<div>${tagRow}</div>` : ""}<h1 style="margin:4px 0;font-size:20px;line-height:1.3">${escape(title)}</h1>${
      meta ? `<p style="margin:0;font-size:14px;color:${MUTED}">${escape(meta)}</p>` : ""
    }</td></tr>
${blocks.map((block) => `<tr><td style="padding:12px 24px">${html(block)}</td></tr>`).join("\n")}
<tr><td style="padding:16px 24px 20px;border-top:1px solid ${LINE};font-size:13px;color:${MUTED}">${escape(footer.text)} ${link(footer.link)}</td></tr>
</table></td></tr></table></body></html>`,
    text: [
      [tags.map((tag) => tag.label.toUpperCase()).join(" | "), title, meta].filter(Boolean).join("\n"),
      ...blocks.map(plain),
      `${footer.text} ${footer.link.label}: ${footer.link.href}`,
    ].join("\n\n"),
  };
}
