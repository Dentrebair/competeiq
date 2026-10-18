import { describe, expect, it } from "vitest";

import { tidyText } from "@/lib/tidy-text";

describe("tidyText", () => {
  it("replaces an em dash with a comma", () => {
    expect(tidyText("Matching their price — a risky move")).toBe("Matching their price, a risky move");
    expect(tidyText("Matching their price—a risky move")).toBe("Matching their price, a risky move");
  });

  it("drops an em dash at the edge of a sentence or before punctuation", () => {
    expect(tidyText("— Hold for now.")).toBe("Hold for now.");
    expect(tidyText("Wait for it —.")).toBe("Wait for it.");
    expect(tidyText("line one\n— line two")).toBe("line one\nline two");
  });

  it("keeps a sentence readable when the dash sat between two words", () => {
    expect(tidyText("Failed — why?")).toBe("Failed, why?");
  });

  it("turns a semicolon into a full stop and capitalises the next word", () => {
    expect(tidyText("A quiet day; no competitor moved.")).toBe("A quiet day. No competitor moved.");
    expect(tidyText("First point ;second point")).toBe("First point. Second point");
    expect(tidyText("Ends with one;")).toBe("Ends with one.");
  });

  it("leaves en dashes, hyphens and ordinary text alone", () => {
    expect(tidyText("Price band $1.59–$299.99, mid-market, e-commerce.")).toBe("Price band $1.59–$299.99, mid-market, e-commerce.");
  });

  it("contains no em dash or semicolon afterwards, whatever went in", () => {
    const messy = "a — b — c; d;e — — f ;";
    const out = tidyText(messy);
    expect(out).not.toMatch(/[—;]/);
  });

  it("handles empty, null and undefined", () => {
    expect(tidyText("")).toBe("");
    expect(tidyText(null)).toBe("");
    expect(tidyText(undefined)).toBe("");
  });
});
