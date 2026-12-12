import { describe, expect, it } from "vitest";
import { askedToLetGo, namesText, registeredLines } from "./registerGroups";

const NETWATCH = { value: "s-1", label: "NetWatch" };
const VAULT = { value: "s-2", label: "Config Vault" };
const group = (label: string, systems: string[]) => ({ hid: `g-${label}`, label, systems });

describe("many device groups and external systems (P-349)", () => {
  it("names the groups, ten at most, and says how many more there are", () => {
    expect(namesText(["site2-a"])).toBe("site2-a");
    expect(namesText(["site2-a", "site2-b", "site2-c"])).toBe("site2-a, site2-b and site2-c");
    const many = Array.from({ length: 13 }, (_, n) => `g${n + 1}`);
    expect(namesText(many)).toBe("g1, g2, g3, g4, g5, g6, g7, g8, g9, g10 and 3 more");
  });

  it("says of each system which groups it is asked to take, and which it had already", () => {
    const answer = {
      changed: [group("site2-a", ["s-1", "s-2"]), group("site2-b", ["s-2"])],
      already: [{ hid: "g-c", label: "site2-c" }],
    };
    // Only those that were not registered already are counted, for each system by itself.
    expect(registeredLines("register", [NETWATCH, VAULT], answer)).toEqual([
      "NetWatch is asked to take site2-a.",
      "site2-b and site2-c were registered with NetWatch already.",
      "Config Vault is asked to take 2 groups: site2-a and site2-b.",
      "site2-c was registered with Config Vault already.",
    ]);
  });

  it("says which groups left a system, and which it did not have", () => {
    const answer = {
      changed: [group("site2-a", ["s-1"]), group("site2-b", ["s-1"])],
      already: [{ hid: "g-c", label: "site2-c" }],
    };
    expect(registeredLines("leave", [NETWATCH], answer)).toEqual([
      "2 groups left NetWatch: site2-a and site2-b.",
      "site2-c was not registered with NetWatch.",
    ]);
    expect(
      registeredLines("leave", [NETWATCH], { changed: [group("site2-a", ["s-1"])], already: [] }),
    ).toEqual(["site2-a left NetWatch."]);
    // All of them refused, or gone: nothing to say of any.
    expect(registeredLines("leave", [NETWATCH], { changed: [], already: [] })).toEqual([]);
  });

  it("asks first of each system that has one of the groups, or had it, and of no other", () => {
    const row = (name: string, system: string, status: string, confirmed: string | null) =>
      ({
        hid: `g-${name}`,
        name,
        registrations: [{ system_hid: system, status, confirmed_at: confirmed }],
      }) as never;
    const at = "2026-12-12T15:00:00Z";
    const rows = [
      row("site2-a", "s-1", "registered", at),
      row("site2-b", "s-1", "pending", null),
      row("site2-c", "s-1", "pending", at),
      row("site2-d", "s-2", "pending", null),
      // It left before: there is nothing to let go of.
      row("site2-e", "s-2", "removed", at),
    ];
    expect(askedToLetGo(rows, [NETWATCH, VAULT])).toEqual([
      { system: "NetWatch", groups: ["site2-a", "site2-c"] },
    ]);
    // Registered again since the list was read, the system had it.
    expect(askedToLetGo(rows, [VAULT], new Set(["g-site2-e"]))).toEqual([
      { system: "Config Vault", groups: ["site2-e"] },
    ]);
  });
});
