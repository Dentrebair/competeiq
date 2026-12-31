/** Hands the signed part of a link from a message to the server, and reads what it allows. */
export async function openSignedLink(body: { token: string | null; answer?: string }): Promise<Record<string, unknown>> {
  const response = await fetch("/api/go", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !result) throw new Error(typeof result?.error === "string" ? result.error : "Something went wrong. Try the link again in a moment.");
  return result;
}

/** The part after "#", which browsers never send. Taken out of the address bar once read, so it is not copied along. */
export function takeToken(): string {
  const token = window.location.hash.slice(1);
  if (token) window.history.replaceState(null, "", window.location.pathname);
  return token;
}
