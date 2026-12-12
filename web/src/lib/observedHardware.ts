// 0.9.20: the hardware a tool saw, beside what the record says (P-336): of an item its
// vendor, PID and serial number, and of a stack what was seen at each member number. The
// server says whether it differs, and which model of the catalog was seen; this turns that
// into words and rows, and the part a person takes into the record into a change.

import type { Schemas } from "../api/client";

type Item = Schemas["ItemOut"];
type DeviceGroup = Schemas["DeviceGroupOut"];
export type SeenMember = Schemas["ObservedMemberOut"];
export type MemberDifference = Schemas["MemberDifference"];

/** What was seen of one device, the vendor and the PID as they were seen. */
interface Seen {
  vendor?: string | null;
  pid?: string | null;
  serial_number?: string | null;
}

/** What was seen, in one line: "Example Networks SW-48, EXN0000X900". Blank for nothing. */
export function seenText({ vendor, pid, serial_number }: Seen): string {
  const model = [vendor, pid].filter(Boolean).join(" ");
  return [model, serial_number].filter(Boolean).join(", ");
}

type ItemSeen = Pick<
  Item,
  "serial_number" | "catalog_entry_hid" | "observed_serial_number" | "observed_model"
>;

/** The part of an item's record that one press changes to what was seen. */
export interface Taken {
  catalog_entry_hid?: string;
  serial_number?: string;
}

/**
 * What of the hardware seen is not on the record and can be put there: the serial number,
 * and the model where the catalog has it. The server has said that something differs.
 */
export function takenIn(item: ItemSeen): Taken {
  const { observed_serial_number: serial, observed_model: model } = item;
  const same = serial?.toLowerCase() === item.serial_number?.toLowerCase();
  return {
    ...(model && model.hid !== item.catalog_entry_hid ? { catalog_entry_hid: model.hid } : {}),
    ...(serial && !same ? { serial_number: serial } : {}),
  };
}

/** The button that does it, by what it changes. Blank where there is nothing to take. */
export function takeLabel(taken: Taken): string {
  const what = [
    ...(taken.catalog_entry_hid ? ["the model"] : []),
    ...(taken.serial_number ? ["the serial number"] : []),
  ].join(" and ");
  return what === "" ? "" : `Take ${what} into the record`;
}

/** What the page says once it is done. */
export function takenText(taken: Taken, item: Pick<Item, "observed_model">): string {
  const model = item.observed_model;
  const what = [
    ...(taken.catalog_entry_hid && model ? [`the model ${model.vendor} ${model.pid}`] : []),
    ...(taken.serial_number ? [`the serial number ${taken.serial_number}`] : []),
  ];
  return `The record has ${what.join(" and ")} now, as ${what.length > 1 ? "they were" : "it was"} seen.`;
}

// --- the members of a stack ---------------------------------------------------------------

export type StackSeen = Pick<DeviceGroup, "observed_members" | "members_differ">;

/** One row of the members seen: a number of the stack, or a member that has none. */
export interface MemberRow {
  key: string;
  position: number | null;
  /** What was seen there. Null for a member on record of which nothing was seen. */
  seen: (Seen & { role: string | null }) | null;
  /** Where that is not what is on record. Null where it is, or where nothing is compared. */
  difference: MemberDifference | null;
}

/**
 * A row for each number that was seen, and for each member on record that was not, by the
 * number, one with no number last.
 */
export function memberRows({ observed_members, members_differ }: StackSeen): MemberRow[] {
  const differing = (members_differ ?? []).map((difference) => ({
    key: `${difference.position} ${difference.reason} ${difference.member?.hid ?? ""}`,
    position: difference.position,
    seen: difference.seen,
    difference,
  }));
  const same = observed_members
    .filter((one) => !differing.some((row) => row.seen && row.position === one.position))
    .map((one) => ({
      key: `${one.position}`,
      position: one.position,
      seen: one,
      difference: null,
    }));
  // No member number is as large: one with none stands after every number.
  const place = (row: MemberRow) => row.position ?? Number.MAX_SAFE_INTEGER;
  return [...differing, ...same].sort((one, other) => place(one) - place(other));
}

const DIFFERENCES: Readonly<Record<MemberDifference["reason"], string>> = {
  other: "Other hardware seen",
  not_seen: "Not seen",
  not_recorded: "Not on record",
};

/** Which of the three a difference is, in words. */
export function differenceLabel(reason: MemberDifference["reason"]): string {
  return DIFFERENCES[reason];
}

/** What was seen at one member number, in one line: "2: Example Networks SW-48 (member)". */
export function memberSeenText(one: Partial<SeenMember> & { position: number }): string {
  const role = one.role ? ` (${one.role})` : "";
  return `${one.position}: ${seenText(one) || "nothing said of it"}${role}`;
}

/** Whether a value of a file's row is what was seen at a member number. */
export function isMemberSeen(value: unknown): value is SeenMember {
  return (
    typeof value === "object" &&
    value !== null &&
    "position" in value &&
    typeof value.position === "number"
  );
}
