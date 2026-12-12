import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { inFormWords, newItemJoining, replaceWaits } from "./replacing";

describe("what a new item made in Replace is known by (P-242, P-243)", () => {
  it("holds what is typed, and nothing blank", () => {
    expect(
      newItemJoining({
        hostname: " site2-sw-new01 ",
        serial_number: "EXS0001",
        catalog_entry_hid: "0193a1f4-0401",
        name: "",
        asset_tag: "   ",
      }),
    ).toEqual({
      hostname: "site2-sw-new01",
      serial_number: "EXS0001",
      catalog_entry_hid: "0193a1f4-0401",
    });
  });
});

describe("Replace waits for an item a stack would leave with nothing to be known by", () => {
  const alone = { drop: true, joining: newItemJoining({ hostname: "site2-sw-new01" }) };

  it("waits in a stack for one known by its host name alone that takes the stack's name", () => {
    expect(replaceWaits(true, alone)).toBe(true);
  });

  it("does not wait for a new item with a serial number and its model, or a name", () => {
    const serial = newItemJoining({
      hostname: "site2-sw-new01",
      serial_number: "EXS0001",
      catalog_entry_hid: "0193a1f4-0401",
    });
    expect(replaceWaits(true, { drop: true, joining: serial })).toBe(false);
    expect(
      replaceWaits(true, {
        drop: true,
        joining: newItemJoining({ hostname: "site2-sw-new01", name: "New 01" }),
      }),
    ).toBe(false);
  });

  it("does not wait where the box is unticked, or out of a stack", () => {
    expect(replaceWaits(true, { ...alone, drop: false })).toBe(false);
    expect(replaceWaits(false, alone)).toBe(false);
    expect(replaceWaits(true, null)).toBe(false);
  });
});

describe("a refusal about the registrations of the item that leaves (P-332, P-349)", () => {
  const both = new ApiError({
    status: 409,
    title: "Conflict",
    detail:
      "there is a registration of sw-2 with NetWatch already, and sw-1 has one to hand on: one of the two is removed first, or both are left where they are with keep_registrations",
    fields: { new_item_hid: "this item is registered with NetWatch already" },
    existing: { record_type: "registration", hid: "r-1", label: "sw-2 with NetWatch" },
  });
  const ahead = new ApiError({
    status: 422,
    title: "Not acceptable",
    detail: "1 registration of sw-1 would be handed on, unless keep_registrations is true",
    fields: { replaced_on: "a day that has come, today or before" },
  });

  it("is said by the box of the form, not by the field of the request", () => {
    for (const [error, says] of [
      [both, /^Both items are registered with the same system/],
      [ahead, /^A registration goes to the new one on a day that has come/],
    ] as const) {
      const said = inFormWords(error);
      expect(said?.message).toMatch(says);
      expect(said?.message).toContain("untick the box of the registrations");
      expect(said?.message).not.toContain("keep_registrations");
      expect(said?.fields).toEqual(error.fields);
      expect(said?.status).toBe(error.status);
    }
    // The registration has no page: the sentence of the field names it.
    expect(inFormWords(both)?.existing).toBeNull();
  });

  it("leaves every other refusal as the server said it", () => {
    const other = new ApiError({ status: 409, title: "Stale version", detail: "it has changed" });
    expect(inFormWords(other)).toBe(other);
    expect(inFormWords(null)).toBeNull();
  });
});
