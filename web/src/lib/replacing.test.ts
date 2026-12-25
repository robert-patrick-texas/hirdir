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
      "sw-2 is registered with NetWatch already, and sw-1 has a registration to hand on. Remove one of the two first, or leave both where they are",
    fields: {
      new_item_hid: "this item is registered with NetWatch already",
      keep_registrations: "true leaves both where they are",
    },
    existing: { record_type: "registration", hid: "r-1", label: "sw-2 with NetWatch" },
  });
  const ahead = new ApiError({
    status: 422,
    title: "Not acceptable",
    detail:
      "1 registration of sw-1 goes to the new one on the day the replacement is recorded: choose today or before, or leave it where it is",
    fields: {
      replaced_on: "a day that has come, today or before",
      keep_registrations: "true leaves it where it is",
    },
  });

  it("is said by the box of the form, not by the field of the request", () => {
    for (const [error, says, field] of [
      [both, /^Both items are registered with the same system/, "new_item_hid"],
      [ahead, /^A registration goes to the new one on a day that has come/, "replaced_on"],
    ] as const) {
      const said = inFormWords(error);
      expect(said?.message).toMatch(says);
      expect(said?.message).toContain("clear the box of the registrations");
      // The sentence says what the box does, and the box does not say it again.
      expect(said?.fields).toEqual({ [field]: error.fields[field] });
      expect(said?.status).toBe(error.status);
    }
    // The registration has no page: the sentence of the field names it.
    expect(inFormWords(both)?.existing).toBeNull();
  });

  it("leaves every other refusal as the server said it", () => {
    const other = new ApiError({ status: 409, title: "Stale version", detail: "it has changed" });
    expect(inFormWords(other)).toBe(other);
    // What runs on the item is refused on the day too, and has a box of its own (P-247).
    const hosted = new ApiError({
      status: 422,
      title: "Not acceptable",
      detail: "1 item runs on sw-1, and goes to the new one on the day it is recorded",
      fields: { replaced_on: "a day that has come, today or before" },
    });
    expect(inFormWords(hosted)).toBe(hosted);
    expect(inFormWords(null)).toBeNull();
  });
});
