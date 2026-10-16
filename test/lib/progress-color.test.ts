import { describe, expect, it } from "vitest";

import { progressColor } from "@/lib/progress-color";

describe("progressColor", () => {
  it("is red at the start and green at the end", () => {
    expect(progressColor(0)).toBe("var(--sev-critical)");
    expect(progressColor(100)).toBe("var(--sev-low)");
  });

  it("passes through yellow then orange on the way", () => {
    expect(progressColor(33.34)).toContain("--sev-medium");
    expect(progressColor(66.67)).toContain("--sev-high");
    expect(progressColor(50)).toMatch(/--sev-medium.*--sev-high|--sev-high.*--sev-medium/);
  });

  it("blends between neighbouring stops rather than jumping", () => {
    expect(progressColor(15)).toMatch(/^color-mix\(in oklab, var\(--sev-medium\) \d+%, var\(--sev-critical\)\)$/);
  });

  it("clamps out-of-range and non-numeric input", () => {
    expect(progressColor(-20)).toBe(progressColor(0));
    expect(progressColor(250)).toBe(progressColor(100));
    expect(progressColor(Number.NaN)).toBe(progressColor(0));
  });
});
