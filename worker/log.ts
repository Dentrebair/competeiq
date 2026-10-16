/** One JSON line per event, so Railway's log search can filter on `event`. */

export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...data }));
}

/**
 * A readable reason for anything that can be thrown or emitted.
 *
 * Not just `error.message`: connection libraries emit AggregateErrors with an
 * empty message and the real causes in `errors`, and plain objects with no
 * `Error` prototype at all. `String(error)` on those is "[object Object]", which
 * turned a real connection failure into a log line nobody could act on.
 */
export function describeError(error: unknown): string {
  if (error instanceof AggregateError && error.errors.length > 0) {
    const causes = error.errors.map(describeError).join("; ");
    return error.message ? `${error.message} (${causes})` : causes;
  }
  if (error instanceof Error) return error.message || error.name;

  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
    try {
      return JSON.stringify(error);
    } catch {
      return "an unreadable error object";
    }
  }
  return String(error);
}

export function logError(event: string, error: unknown, data: Record<string, unknown> = {}): void {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      error: describeError(error),
      ...data,
    }),
  );
}
