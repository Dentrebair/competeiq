/**
 * Read a newline-delimited JSON stream as it arrives.
 *
 * Chunk boundaries land anywhere, including in the middle of a line, so what has
 * not yet ended in a newline stays in the buffer instead of being parsed: parsing
 * whatever arrived kills roughly one reply in ten on a truncated line. A line that
 * is not valid JSON is skipped rather than ending the stream.
 *
 * No imports and no `server-only`: the browser reads these streams.
 */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parse = (line: string): Record<string, unknown> | null => {
    if (!line.trim()) return null;
    try {
      const value: unknown = JSON.parse(line);
      return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const frame = parse(line);
        if (frame) yield frame;
      }
    }

    // A final line the server did not end with a newline is still a line.
    buffer += decoder.decode();
    const last = parse(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
