import { describe, expect, it } from "vitest";
import { lastPage, shownText, toOffset } from "./Pager";

describe("which rows of a list are on show", () => {
  it("is said of several rows, of one and of none (P-397)", () => {
    expect(shownText(1200, 50, 50, "users")).toBe("51–100 of 1,200 users");
    expect(shownText(51, 50, 50, "users")).toBe("51 of 51 users");
    expect(shownText(1, 50, 0, "users")).toBe("1 of 1");
    expect(shownText(0, 50, 0, "users")).toBe("No users");
  });
});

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
