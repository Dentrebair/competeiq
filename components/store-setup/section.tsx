"use client";

import { useState, type ReactNode } from "react";

import { Fold } from "@/components/ui/fold";
import type { Hue } from "@/components/ui/hue";
import type { IconName } from "@/components/ui/icon";

/**
 * One question in Store setup. Open until it has been answered, and then one line that says
 * the answer. It never closes by itself while somebody is on the page, and opens again if a
 * change elsewhere leaves it without an answer.
 */
export function SetupSection({ title, icon, hue, answer, children }: { title: string; icon: IconName; hue: Hue; /** What is saved, in a few words. */ answer?: string | null; children: ReactNode }) {
  const answered = Boolean(answer);
  const [open, setOpen] = useState(!answered);
  const [before, setBefore] = useState(answered);
  if (answered !== before) {
    setBefore(answered);
    if (!answered) setOpen(true);
  }
  return (
    <Fold card title={title} icon={icon} hue={hue} hint={answer} defaultOpen={open}>
      <div className="max-w-3xl">{children}</div>
    </Fold>
  );
}
