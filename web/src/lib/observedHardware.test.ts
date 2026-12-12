import { describe, expect, it } from "vitest";
import {
  differenceLabel,
  memberRows,
  memberSeenText,
  type StackSeen,
  seenText,
  takeLabel,
  takenIn,
  takenText,
} from "./observedHardware";

const model = (hid: string, pid: string) => ({ hid, vendor: "Example Networks", pid }) as never;

/** A switch on record as SW-48 with one serial number, where another was seen. */
const item = {
  serial_number: "EXN0000X001",
  catalog_entry_hid: "m-48",
  observed_vendor: "Example Networks",
  observed_pid: "SW-48",
  observed_serial_number: "EXN0000X900",
  observed_model: model("m-48", "SW-48"),
};

describe("what was seen of an item's hardware (P-336)", () => {
  it("is said in one line, whatever of it was seen", () => {
    expect(
      seenText({ vendor: "Example Networks", pid: "SW-48", serial_number: "EXN0000X900" }),
    ).toBe("Example Networks SW-48, EXN0000X900");
    expect(seenText({ vendor: null, pid: null, serial_number: "EXN0000X900" })).toBe("EXN0000X900");
    expect(seenText({ vendor: null, pid: "SW-48", serial_number: null })).toBe("SW-48");
    expect(seenText({ vendor: null, pid: null, serial_number: null })).toBe("");
  });

  it("is taken into the record by what differs of it, and the press says what", () => {
    expect(takenIn(item)).toEqual({ serial_number: "EXN0000X900" });
    expect(takeLabel(takenIn(item))).toBe("Take the serial number into the record");
    expect(takenText(takenIn(item), item)).toBe(
      "The record has the serial number EXN0000X900 now, as it was seen.",
    );

    const other = { ...item, observed_pid: "SW-24", observed_model: model("m-24", "SW-24") };
    expect(takenIn(other)).toEqual({ serial_number: "EXN0000X900", catalog_entry_hid: "m-24" });
    expect(takeLabel(takenIn(other))).toBe("Take the model and the serial number into the record");
    expect(takenText(takenIn(other), other)).toBe(
      "The record has the model Example Networks SW-24 and the serial number EXN0000X900 now, as they were seen.",
    );

    const alone = { ...other, observed_serial_number: "exn0000x001" };
    // The same serial number in other letters is no difference, as the server has it.
    expect(takenIn(alone)).toEqual({ catalog_entry_hid: "m-24" });
    expect(takeLabel(takenIn(alone))).toBe("Take the model into the record");
  });

  it("offers no press for a model the catalog has not got", () => {
    const unknown = {
      ...item,
      observed_pid: "SW-NEW",
      observed_serial_number: null,
      observed_model: null,
    };
    expect(takenIn(unknown)).toEqual({});
    expect(takeLabel(takenIn(unknown))).toBe("");
  });
});

describe("what was seen of a stack's members (P-336)", () => {
  const seen = (position: number, serial: string, role: "master" | "member" | null = "member") => ({
    position,
    serial_number: serial,
    vendor: "Example Networks",
    pid: "SW-48",
    role,
  });
  const member = (name: string, serial: string) => ({
    hid: `i-${name}`,
    name,
    serial_number: serial,
    pid: "SW-48",
  });
  const { position: _, ...other } = seen(2, "EXN0000X900");
  const { position: __, ...stranger } = seen(4, "EXN0000X904", null);
  const stack: StackSeen = {
    observed_members: [
      seen(1, "EXN0000X001", "master"),
      seen(2, "EXN0000X900"),
      seen(4, "EXN0000X904", null),
    ],
    members_differ: [
      { position: 2, reason: "other", member: member("sw-2", "EXN0000X002"), seen: other },
      { position: 3, reason: "not_seen", member: member("sw-3", "EXN0000X003"), seen: null },
      { position: 4, reason: "not_recorded", member: null, seen: stranger },
      { position: null, reason: "not_seen", member: member("sw-5", "EXN0000X005"), seen: null },
    ],
  };

  it("is a row for each number, those as on record among them, and one with no number last", () => {
    const rows = memberRows(stack);
    expect(rows.map((row) => [row.position, row.difference?.reason ?? "same"])).toEqual([
      [1, "same"],
      [2, "other"],
      [3, "not_seen"],
      [4, "not_recorded"],
      [null, "not_seen"],
    ]);
    expect(rows[1]?.seen?.serial_number).toBe("EXN0000X900");
    expect(rows[2]?.seen).toBeNull();
    expect(new Set(rows.map((row) => row.key)).size).toBe(5);
  });

  it("has a row for each number that was seen where nothing is compared, as of a retired stack", () => {
    const rows = memberRows({ ...stack, members_differ: null });
    expect(rows.map((row) => row.position)).toEqual([1, 2, 4]);
    expect(rows.every((row) => row.difference === null)).toBe(true);
  });

  it("says in words which of the three each difference is", () => {
    expect(differenceLabel("other")).toBe("Other hardware seen");
    expect(differenceLabel("not_seen")).toBe("Not seen");
    expect(differenceLabel("not_recorded")).toBe("Not on record");
  });

  it("is said in one line for each number, as the preview of a file says it", () => {
    expect(memberSeenText(seen(1, "EXN0000X001", "master"))).toBe(
      "1: Example Networks SW-48, EXN0000X001 (master)",
    );
    expect(memberSeenText({ position: 3 })).toBe("3: nothing said of it");
  });
});
