import { describe, expect, it } from "vitest";
import {
  differenceText,
  memberAdvice,
  memberRows,
  memberSeenText,
  newItemFrom,
  onRecordText,
  type StackSeen,
  seenAtMember,
  seenText,
  takeLabel,
  takenIn,
  takenText,
  tookItsPlace,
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

  it("offers no press where a model was seen that the catalog does not know", () => {
    // Nor the serial number alone: the record would have one maker's model with another's.
    const unknown = { ...item, observed_pid: "SW-NEW", observed_model: null };
    expect(takenIn(unknown)).toEqual({});
    expect(takeLabel(takenIn(unknown))).toBe("");
    // Where no model was seen, the serial number is all there is to take.
    const alone = { ...item, observed_pid: null, observed_model: null };
    expect(takenIn(alone)).toEqual({ serial_number: "EXN0000X900" });
  });

  it("starts the new item that takes its place", () => {
    const other = { ...item, hardware_differs: true, observed_model: model("m-24", "SW-24") };
    expect(newItemFrom(other)).toEqual({
      catalog_entry_hid: "m-24",
      serial_number: "EXN0000X900",
    });
    // A model the catalog does not know is not taken for the one on record.
    expect(newItemFrom({ ...other, observed_pid: "SW-NEW", observed_model: null })).toEqual({
      catalog_entry_hid: "",
      serial_number: "EXN0000X900",
    });
    // What was seen of it at its number in the stack goes before what was seen of itself.
    expect(
      newItemFrom(
        { ...other, hardware_differs: null },
        { pid: null, serial_number: "EXN0000X902", model: null },
      ),
    ).toEqual({ catalog_entry_hid: "m-48", serial_number: "EXN0000X902" });
    // Nothing seen, or nothing that differs: the same model, more often than not.
    expect(newItemFrom({ ...other, hardware_differs: false })).toEqual({
      catalog_entry_hid: "m-48",
      serial_number: "",
    });
  });

  it("is said to be the item that took its place, where the replacement is on record", () => {
    const came = { hid: "i-2", name: "sw-2", serial_number: "EXN0000X900" };
    const left = { ...item, hardware_differs: false, replacements: [{ part: "left", item: came }] };
    expect(tookItsPlace(left as never)?.hid).toBe("i-2");
    expect(tookItsPlace({ ...left, hardware_differs: true } as never)).toBeNull();
    // The one that came in place of another, and one seen as it is recorded.
    expect(
      tookItsPlace({ ...left, replacements: [{ part: "came", item: came }] } as never),
    ).toBeNull();
    expect(tookItsPlace({ ...left, observed_serial_number: "EXN0000X001" } as never)).toBeNull();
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
  const NOBODY = { item: null, model: null };
  const stack: StackSeen = {
    observed_members: [
      seen(1, "EXN0000X001", "master"),
      seen(2, "EXN0000X900"),
      seen(4, "EXN0000X904", null),
    ],
    members_differ: [
      {
        position: 2,
        reason: "other",
        member: member("sw-2", "EXN0000X002"),
        seen: other,
        ...NOBODY,
      },
      {
        position: 3,
        reason: "not_seen",
        member: member("sw-3", "EXN0000X003"),
        seen: null,
        ...NOBODY,
      },
      { position: 4, reason: "not_recorded", member: null, seen: stranger, ...NOBODY },
      {
        position: null,
        reason: "not_seen",
        member: member("sw-5", "EXN0000X005"),
        seen: null,
        ...NOBODY,
      },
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

  const said = (found: StackSeen) => {
    const rows = memberRows(found);
    return rows.map((row) => differenceText(row, rows));
  };

  it("says in words which of the three each difference is, and what is done about each", () => {
    expect(said(stack)).toEqual([
      "",
      "Other hardware seen",
      "Not seen",
      "No member of this stack",
      "Not seen",
    ]);
    expect(memberAdvice(memberRows(stack))).toEqual([
      "Where another device stands at a number now, press Replace on the row of its member. Where the serial number on record is wrong, correct it on the page of the item.",
      "Where a member has left, press End on its row.",
      "One that is no member of this stack is added with Add members.",
    ]);
    expect(memberAdvice(memberRows({ ...stack, members_differ: [] }))).toEqual([]);
  });

  it("says that one seen here is in another stack, and to end it there before it is added", () => {
    const item = { hid: "i-sw-9", name: "sw-9", member: false, position: null };
    const come = (stack: { hid: string; name: string; type: string } | null): StackSeen => ({
      observed_members: [seen(4, "EXN0000X904", null)],
      members_differ: [
        {
          position: 4,
          reason: "not_recorded",
          member: null,
          seen: stranger,
          item: { ...item, stack },
          model: null,
        },
      ],
    });
    const add = "One that is no member of this stack is added with Add members.";
    expect(memberAdvice(memberRows(come(null)))).toEqual([add]);
    expect(
      memberAdvice(memberRows(come({ hid: "g-2", name: "site-9-stack", type: "stack" }))),
    ).toEqual([
      "sw-9 is a member of the stack site-9-stack. Press End on its row there first.",
      add,
    ]);
  });

  const asMember = (name: string, position: number | null) => ({
    hid: `i-${name}`,
    name,
    member: true,
    position,
    stack: null,
  });

  it("says that two members changed numbers, and how that is recorded, and not to replace", () => {
    const swapped: StackSeen = {
      observed_members: [seen(1, "EXN0000X002"), seen(2, "EXN0000X001")],
      members_differ: [
        {
          position: 1,
          reason: "other",
          member: member("sw-1", "EXN0000X001"),
          seen: { ...other, serial_number: "EXN0000X002" },
          item: asMember("sw-2", 2),
          model: null,
        },
        {
          position: 2,
          reason: "other",
          member: member("sw-2", "EXN0000X002"),
          seen: { ...other, serial_number: "EXN0000X001" },
          item: asMember("sw-1", 1),
          model: null,
        },
      ],
    };
    expect(said(swapped)).toEqual(["Member 2 on record", "Member 1 on record"]);
    expect(memberAdvice(memberRows(swapped))).toEqual([
      "Where members changed numbers, press Change on the row of one and clear its position. Then set the position of both.",
    ]);
    // What was seen there is another member: nothing of it is for an item that comes.
    expect(seenAtMember(swapped, "i-sw-1")).toBeNull();
  });

  it("says where a member that moved to a free number was seen, and not that it has left", () => {
    const moved: StackSeen = {
      observed_members: [seen(4, "EXN0000X003")],
      members_differ: [
        {
          position: 3,
          reason: "not_seen",
          member: member("sw-3", "EXN0000X003"),
          seen: null,
          ...NOBODY,
        },
        {
          position: 4,
          reason: "not_recorded",
          member: null,
          seen: { ...other, serial_number: "EXN0000X003" },
          item: asMember("sw-3", 3),
          model: null,
        },
      ],
    };
    expect(said(moved)).toEqual(["Seen at 4", "Member 3 on record"]);
    expect(memberAdvice(memberRows(moved))).toEqual([
      "Where a member changed its number, press Change on its row and set its position.",
    ]);
  });

  it("gives what was seen at a member's number to the form that replaces it", () => {
    expect(seenAtMember(stack, "i-sw-2")?.serial_number).toBe("EXN0000X900");
    expect(seenAtMember(stack, "i-sw-3")).toBeNull();
    expect(seenAtMember({ ...stack, members_differ: null }, "i-sw-2")).toBeNull();
  });

  it("is said in one line for each number, as the preview of a file says it", () => {
    expect(memberSeenText(seen(1, "EXN0000X001", "master"))).toBe(
      "1: Example Networks SW-48, EXN0000X001 (master)",
    );
    expect(memberSeenText({ position: 3 })).toBe("3: nothing said of it");
  });
});

// 0.9.27: a member is named by its name, host name, serial number or asset tag (P-383 (2)).
describe("the member on record at a number, after its name", () => {
  it.each([
    ["a name, a model and a serial number", "Core A", "SW-48", "EXN0000X001", "SW-48, EXN0000X001"],
    ["its serial number for a name, said once", "EXN0000X001", "SW-48", "EXN0000X001", "SW-48"],
    ["its serial number for a name, and no model", "EXN0000X001", null, "EXN0000X001", "no model"],
    ["a name and nothing else", "Core A", null, null, "no model and no serial number"],
  ] as const)("%s", (_, name, pid, serial_number, said) => {
    expect(onRecordText({ hid: "ITM-000001", name, pid, serial_number })).toBe(said);
  });
});
