import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

import { NONCE_HEADER, contentSecurityPolicy } from "@/lib/security-headers";

/**
 * Proxy — session refresh and an optimistic auth bounce.
 *
 * This file is `proxy.ts`, not `middleware.ts`. Next 16 renamed the convention
 * and the named export; `middleware.ts` still works but is deprecated. Proxy runs
 * on the `nodejs` runtime and that is not configurable — which suits us, since the
 * Supabase client wants full Node APIs.
 *
 * Three jobs, and only three:
 *   1. Refresh the Supabase session cookie. Server Components get a read-only
 *      cookie store and cannot write a rotated token, so if this file stops
 *      running, sessions quietly stop renewing and users get logged out mid-use.
 *   2. Bounce obviously-anonymous traffic away from app routes so we don't render
 *      a shell that is only going to redirect. At "/" it gets the homepage instead.
 *   3. Tell the browser which scripts it may run, with a one-time code per page view
 *      (lib/security-headers.ts). Next reads the same header and puts the code on its own.
 *
 * It is NOT the authorization boundary. That is lib/dal.ts, checked per read.
 * Do not add data access or permission logic here.
 */

/** The homepage for people who do not have a login. They see it at "/", where an owner sees their Overview. */
const HOMEPAGE = "/welcome";

/**
 * Routes reachable without a session. Everything else requires one. `/go` is where links in
 * emails land, and `/calculator` is free for anybody and reads nothing of an owner's.
 */
const PUBLIC_PREFIXES = ["/login", "/auth", "/go", "/calculator", HOMEPAGE] as const;

function isPublic(pathname: string): boolean {
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Refreshes the login if it is due, and says whether there is one.
 *
 * Both calls renew an expiring token; skipping them would stop renewals. `getClaims()` checks
 * the token's signature here instead of asking Supabase, which saves a round trip before every
 * page. It cannot see that a login was ended elsewhere, but `requireUser()` asks Supabase about
 * that before any data is read. The login page asks too: if the two disagreed there, somebody
 * whose login was ended would be sent back and forth between the pages forever.
 */
async function isSignedIn(supabase: ReturnType<typeof createServerClient>, pathname: string): Promise<boolean> {
  if (pathname === "/login") return Boolean((await supabase.auth.getUser()).data.user);
  return Boolean((await supabase.auth.getClaims()).data?.claims);
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = contentSecurityPolicy(nonce, {
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    dev: process.env.NODE_ENV === "development",
  });
  const proceed = (instead?: URL) => {
    // Set over whatever arrived, so a visitor can never choose the code themselves.
    const headers = new Headers(request.headers);
    headers.set(NONCE_HEADER, nonce);
    headers.set("Content-Security-Policy", policy);
    const next = instead ? NextResponse.rewrite(instead, { request: { headers } }) : NextResponse.next({ request: { headers } });
    next.headers.set("Content-Security-Policy", policy);
    return next;
  };

  // This response object accumulates any refreshed cookies. It must be the one
  // we return — building a fresh NextResponse at the end instead would drop the
  // rotated token and log the user out on the following request.
  let response = proceed();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = proceed();
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const { pathname, search } = request.nextUrl;
  const signedIn = await isSignedIn(supabase, pathname);

  if (!signedIn && pathname === "/") {
    const homepage = proceed(new URL(HOMEPAGE, request.url));
    // A login that ran out is cleared here too.
    for (const cookie of response.cookies.getAll()) homepage.cookies.set(cookie);
    return homepage;
  }

  if (!signedIn && !isPublic(pathname)) {
    const loginUrl = new URL("/login", request.url);
    // Preserve where they were headed so login can return them there.
    // The search part too: a link in an email names its alert there.
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  if (signedIn && pathname === "/login") {
    return NextResponse.redirect(new URL("/", request.url));
  }

  return response;
}

export const config = {
  /**
   * Without a matcher, proxy runs on *everything* — including `_next/static`,
   * `_next/image`, and files in `public/`. An auth redirect on those paths blocks
   * CSS and JS from loading, which presents as a completely unstyled or broken
   * page rather than as an auth problem.
   *
   * The negative lookahead also excludes /api: Route Handlers authenticate
   * themselves via requireUserOrRespond() and must answer 401, not 307 to an
   * HTML login page, or fetch() callers get an unparseable response.
   */
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
