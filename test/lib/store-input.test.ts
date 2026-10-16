import { describe, expect, it } from "vitest";

import { classifyStoreInput } from "@/lib/store-input";

describe("classifyStoreInput", () => {
  it("recognises web addresses in the forms people paste", () => {
    for (const input of ["gymshark.com", "https://gymshark.com", "http://www.gymshark.com/", "shop.example.co.uk/collections/all", "yourstore.myshopify.com", "  gymshark.com  "]) {
      expect(classifyStoreInput(input), input).toBe("url");
    }
  });

  it("treats prose as a description, even if it mentions a domain", () => {
    expect(classifyStoreInput("We sell slim wallets for commuters")).toBe("description");
    expect(classifyStoreInput("like gymshark.com but cheaper")).toBe("description");
  });

  it("does not guess a bare word into a domain", () => {
    expect(classifyStoreInput("gymshark")).toBe("description");
  });

  it("calls blank input empty", () => {
    expect(classifyStoreInput("")).toBe("empty");
    expect(classifyStoreInput("   ")).toBe("empty");
  });
});
