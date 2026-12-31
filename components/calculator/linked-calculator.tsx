"use client";

import { useEffect, useRef, useState } from "react";

import { ProfitCalculator } from "@/components/calculator/calculator";
import { Notice } from "@/components/ui/notice";
import { calculatorStart, type CalculatorStart } from "@/lib/calculator/start";
import { openSignedLink, takeToken } from "@/lib/go-client";

/** Empty for anybody who finds the page, and filled with a competitor's sale when it was opened from a message about one. */
export function LinkedCalculator() {
  const [start, setStart] = useState<CalculatorStart>({});
  const [state, setState] = useState<"blank" | "filled" | "failed">("blank");
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const token = takeToken();
    if (!token) return;
    openSignedLink({ token })
      .then((result) => {
        setStart(calculatorStart(result.start));
        setState("filled");
      })
      // The calculator works without it, so an old link is a smaller calculator and not an error.
      .catch(() => setState("failed"));
  }, []);

  return (
    <>
      {state === "failed" ? (
        <Notice tone="warning" className="mb-6">
          We couldn&apos;t load their sale from that link. You can still fill in the numbers yourself.
        </Notice>
      ) : null}
      {/* Boxes take their first values once, so a filled one is a new one. */}
      <ProfitCalculator key={state === "filled" ? "filled" : "blank"} start={start} />
    </>
  );
}
