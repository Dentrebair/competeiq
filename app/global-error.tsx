"use client";

import { FONTS } from "@/app/fonts";
import { Broken } from "@/components/ui/broken";

import "./globals.css";

/** The last resort: the frame around every page failed, so this brings its own. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className={`h-full ${FONTS}`}>
      <body className="min-h-full font-sans antialiased">
        <title>REAL-LEAD</title>
        <Broken retry={retry} />
      </body>
    </html>
  );
}
