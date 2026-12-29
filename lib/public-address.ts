import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Whether a web address someone typed leads to the public internet.
 *
 * The app and the worker fetch any store address an owner gives them. Without this, an
 * address (or a page that redirects) could point them at our own network: this machine,
 * other private services, or a cloud host's settings page. A name is looked up first,
 * because a harmless-looking one can resolve to a private address.
 *
 * What it does not stop: a name that changes its answer between this lookup and the
 * request itself. The caller only ever makes a GET and shows no raw response.
 */

const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) {
  PRIVATE.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(net, prefix, "ipv6");
}

export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  return version === 0 || PRIVATE.check(ip, version === 6 ? "ipv6" : "ipv4");
}

const INTERNAL_NAME = /(^|\.)(localhost|local|internal|intranet|home\.arpa)$/i;

/** False when it is private, uses an unusual port, or cannot be looked up in time. */
export async function isPublicUrl(address: string, signal?: AbortSignal): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  // `port` is empty for 80 and 443. No storefront is on anything else.
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return false;

  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host)) return !isPrivateAddress(host);
  if (INTERNAL_NAME.test(host)) return false;

  try {
    const stopped = new Promise<never>((_, reject) => {
      if (signal?.aborted) reject(new Error("stopped"));
      signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
    });
    const found = await Promise.race([lookup(host, { all: true }), stopped]);
    return found.length > 0 && found.every(({ address: ip }) => !isPrivateAddress(ip));
  } catch {
    return false;
  }
}
