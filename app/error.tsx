"use client";

import { Broken } from "@/components/ui/broken";

/** For a problem outside the app's own pages, or in the menu around them. */
export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return <Broken retry={retry} />;
}
