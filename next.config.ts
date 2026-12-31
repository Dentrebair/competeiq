import path from "node:path";

import type { NextConfig } from "next";

import { SECURITY_HEADERS } from "./lib/security-headers";

const nextConfig: NextConfig = {
  /** No need to announce what the site is built with. */
  poweredByHeader: false,
  /**
   * Turns off /_next/image, which is on by default and open to anyone. The app shows no images
   * through it, and it has had several serious security holes.
   */
  images: { unoptimized: true },
  /** Pages that have become part of another one. */
  redirects: async () => [
    { source: "/pricing", destination: "/account", permanent: true },
    { source: "/limits", destination: "/account", permanent: true },
    { source: "/intelligence", destination: "/alerts", permanent: true },
  ],
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],

  /**
   * Pin the Turbopack workspace root to this project.
   *
   * There is a stray package-lock.json in /Users/ajay (outside this repo). Next
   * walks upward looking for a lockfile to infer the workspace root, finds that
   * one, and warns. It currently ignores it because it sits outside the git repo,
   * but "currently" is doing a lot of work in that sentence — pinning the root
   * removes the ambiguity rather than relying on that fallback.
   *
   * Worth deleting that stray lockfile too; something ran `npm install` in your
   * home directory at some point.
   */
  turbopack: {
    root: path.resolve(import.meta.dirname),
  },
};

export default nextConfig;
