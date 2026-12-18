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
  | "serial_number"
  | "catalog_entry_hid"
  | "observed_pid"
  | "observed_serial_number"
  | "observed_model"
>;

/** Whether two serial numbers are one, in whatever letters. */
function sameSerial(one: string | null | undefined, other: string | null | undefined): boolean {
  return one?.toLowerCase() === other?.toLowerCase();
}

/** Whether a model was seen that the catalog does not know, or cannot tell from another. */
export function modelUnknown(item: Pick<Item, "observed_pid" | "observed_model">): boolean {
  return Boolean(item.observed_pid) && item.observed_model === null;
}

/** The part of an item's record that one press changes to what was seen. */
export interface Taken {
  catalog_entry_hid?: string;
  serial_number?: string;
}

/**
 * What of the hardware seen is not on the record and can be put there: the serial number,
 * and the model where the catalog has it. The server has said that something differs. Where
 * a model was seen that the catalog does not know, nothing: the serial number alone would
 * stand on the record with the model of another device.
 */
export function takenIn(item: ItemSeen): Taken {
  const { observed_serial_number: serial, observed_model: model } = item;
  if (modelUnknown(item)) return {};
  return {
    ...(model && model.hid !== item.catalog_entry_hid ? { catalog_entry_hid: model.hid } : {}),
    ...(serial && !sameSerial(serial, item.serial_number) ? { serial_number: serial } : {}),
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

/** What was seen in an item's place, for the form that replaces it. */
export interface SeenInPlace {
  pid: string | null;
  serial_number: string | null;
  model: { hid: string } | null;
}

/**
 * What the form of a new item starts with, where it takes the place of one that other
 * hardware was seen in place of: the serial number seen, and the model where the catalog
 * has it. `at` is what was seen at its number in a stack, which goes before what was seen
 * of the item itself. A model that the catalog does not know leaves the model to be chosen;
 * where none was seen it is that of the item that leaves, as before.
 */
export function newItemFrom(
  item: ItemSeen & Pick<Item, "hardware_differs">,
  at: SeenInPlace | null = null,
): { catalog_entry_hid: string; serial_number: string } {
  const own: SeenInPlace | null = item.hardware_differs
    ? {
        pid: item.observed_pid,
        serial_number: item.observed_serial_number,
        model: item.observed_model,
      }
    : null;
  const seen = at ?? own;
  return {
    catalog_entry_hid: seen?.model?.hid ?? (seen?.pid ? "" : (item.catalog_entry_hid ?? "")),
    serial_number: seen?.serial_number ?? "",
  };
}

/**
 * The item that took the place of this one, where that is what was seen: two serial numbers
 * then stand beside each other, and nothing differs. Null where it is not so.
 */
export function tookItsPlace(
  item: Pick<
    Item,
    "hardware_differs" | "serial_number" | "observed_serial_number" | "replacements"
  >,
): Schemas["ItemRef"] | null {
  const seen = item.observed_serial_number;
  if (item.hardware_differs !== false || !seen || sameSerial(seen, item.serial_number)) return null;
  const came = item.replacements.find(
    (one) => one.part === "left" && sameSerial(one.item.serial_number, seen),
  );
  return came?.item ?? null;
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

/**
 * The member on record at a number, after its name: its model and its serial number. 0.9.27:
 * a member known by its serial number alone is named by it already, and it is not said twice
 * (P-383 (2)).
 */
export function onRecordText(member: Schemas["MemberOnRecord"]): string {
  const named = member.serial_number === member.name;
  const said = seenText({ pid: member.pid, serial_number: named ? null : member.serial_number });
  if (said !== "") return said;
  return member.serial_number ? "no model" : "no model and no serial number";
}

/** The number at which a member that its own number did not show was seen, if it was. */
function seenAt(row: MemberRow, rows: readonly MemberRow[]): number | null {
  const hid = row.difference?.member?.hid;
  return (
    rows.find((one) => hid !== undefined && one.difference?.item?.hid === hid)?.position ?? null
  );
}

/**
 * Which difference a row is, in words. Blank for none. A serial number that is another
 * member's is that member at another number, and no other hardware.
 */
export function differenceText(row: MemberRow, rows: readonly MemberRow[]): string {
  if (!row.difference) return "";
  const { reason, item } = row.difference;
  if (item?.member) {
    return item.position === null ? "A member with no number" : `Member ${item.position} on record`;
  }
  if (reason === "other") return "Other hardware seen";
  if (reason === "not_recorded") return "No member of this stack";
  const at = seenAt(row, rows);
  return at === null ? "Not seen" : `Seen at ${at}`;
}

/** What is done about the differences there are, a sentence or two for each kind. */
export function memberAdvice(rows: readonly MemberRow[]): string[] {
  const differing = rows.filter((row) => row.difference !== null);
  const are = (test: (row: MemberRow) => boolean) => differing.some(test);
  const reason = (row: MemberRow) => row.difference?.reason;
  const isMember = (row: MemberRow) => row.difference?.item?.member === true;
  const advice: string[] = [];
  if (are((row) => isMember(row) && reason(row) === "other")) {
    advice.push(
      "Where members changed numbers, press Change on the row of one and clear its position. Then set the position of both.",
    );
  } else if (are(isMember)) {
    advice.push("Where a member changed its number, press Change on its row and set its position.");
  }
  // An item is in one stack at a time: added here, or put in a member's place, it is refused.
  for (const { difference } of differing) {
    const item = difference?.item;
    if (!item?.stack) continue;
    advice.push(
      `${item.name} is a member of the stack ${item.stack.name}. Press End on its row there first.`,
    );
  }
  if (are((row) => !isMember(row) && reason(row) === "other")) {
    advice.push(
      "Where another device stands at a number now, press Replace on the row of its member. Where the serial number on record is wrong, correct it on the page of the item.",
    );
  }
  if (are((row) => reason(row) === "not_seen" && seenAt(row, rows) === null)) {
    advice.push("Where a member has left, press End on its row.");
  }
  if (are((row) => !isMember(row) && reason(row) === "not_recorded")) {
    advice.push("One that is no member of this stack is added with Add members.");
  }
  return advice;
}

/**
 * What was seen at the number of a member, where it is other hardware: what the form that
 * replaces the member starts with. Null where it is another member of the stack.
 */
export function seenAtMember(
  group: Pick<StackSeen, "members_differ">,
  itemHid: string,
): SeenInPlace | null {
  const at = group.members_differ?.find(
    (one) => one.reason === "other" && one.member?.hid === itemHid,
  );
  if (!at?.seen || at.item?.member) return null;
  return { pid: at.seen.pid, serial_number: at.seen.serial_number, model: at.model };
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
