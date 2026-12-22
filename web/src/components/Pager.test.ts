import { describe, expect, it } from "vitest";
import { lastPage, toOffset } from "./Pager";

describe("the last page of a list", () => {
  it("begins where its last row is on it, also where that row fills it (P-397)", () => {
    expect(lastPage(41, 20)).toBe(40);
    expect(lastPage(40, 20)).toBe(20);
    expect(lastPage(21, 20)).toBe(20);
    expect(lastPage(20, 20)).toBe(0);
    expect(lastPage(1, 20)).toBe(0);
    expect(lastPage(0, 20)).toBe(0);
  });
});

describe("an offset from an address", () => {
  it("is a whole number that is not negative, and 0 for what is none", () => {
    expect(toOffset("50")).toBe(50);
    for (const text of [null, "", "-50", "ten"]) expect(toOffset(text)).toBe(0);
  });
});
