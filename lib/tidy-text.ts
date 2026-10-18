/**
 * Text for people to read: no em dashes and no semicolons.
 *
 * Generated text (alerts, options, the briefing, chat) leans on both, and they make
 * short advice read like a legal clause. Each is replaced by the plainer
 * punctuation it stood in for: an em dash becomes a comma (or disappears at the
 * edge of a sentence), and a semicolon becomes a full stop with a capital after it.
 *
 * Applied where text is shown, so it also cleans everything stored earlier.
 * En dashes (ranges like $1.59–$299.99) are left alone. Client-safe.
 */
export function tidyText(text: string | null | undefined): string {
  if (!text) return text ?? "";

  return (
    text
      // A semicolon ends the clause: ". " and a capital letter for what follows.
      .replace(/\s*;\s*(\S)?/g, (_match, next: string | undefined) => (next ? `. ${next.toUpperCase()}` : "."))
      // An em dash at the start of a line, or before punctuation, just goes.
      .replace(/(^|\n)\s*—\s*/g, "$1")
      .replace(/\s*—\s*(?=[.,!?:])/g, "")
      // Anywhere else it becomes a comma.
      .replace(/\s*—\s*/g, ", ")
      .replace(/,\s*,/g, ",")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+$/gm, "")
  );
}
