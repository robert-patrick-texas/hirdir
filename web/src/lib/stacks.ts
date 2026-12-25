// 0.9.6: working a stack (P-220, P-222). A stack is known by its name, and its members,
// which have no name of their own, by the stack they are in and their position in it.

import type { ExistingRecord } from "../api/client";
import { any, type FilterNode, isCondition } from "./filter";
import { itemName, listed } from "./format";
import { existingPath } from "./problems";
import { registrationsWith } from "./systems";

// The most device groups the line above the items names.
export const MOST_NAMED = 3;

/**
 * The words a filter of the item list looks for in the names of the groups: the values
 * of its conditions `group.name` `contains` or `eq`, as the plain words of the list send
 * them, each once, in the order they stand.
 */
export function groupWords(filter: FilterNode | null | undefined): string[] {
  const found: string[] = [];
  const walk = (node: FilterNode) => {
    if (isCondition(node)) {
      if (
        node.field === "group.name" &&
        (node.op === "contains" || node.op === "eq") &&
        typeof node.value === "string" &&
        node.value.trim() !== "" &&
        !found.includes(node.value.trim())
      ) {
        found.push(node.value.trim());
      }
      return;
    }
    for (const part of "and" in node ? node.and : node.or) walk(part);
  };
  if (filter) walk(filter);
  return found;
}

/** Whether two lists of words are the same words in the same order. */
export function sameWords(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((word, index) => word === other[index]);
}

/** The device groups those words name: a group whose name or host name is one of them. */
export function namedBy(words: readonly string[]): FilterNode | null {
  return any(
    ...words.flatMap((value) => [
      { field: "name", op: "eq" as const, value },
      { field: "hostname", op: "eq" as const, value },
    ]),
  );
}

/** A group a member is in, as an item names it. */
export interface Membership {
  group_hid: string;
  name: string;
  type: string;
  position: number | null;
}

/** The stack an item is a current member of: one at most. */
export function stackOf<T extends { type: string }>(groups: readonly T[]): T | undefined {
  return groups.find((group) => group.type === "stack");
}

/** A member as the item list names it: its stack and its position, "cw07-idf03-acc1 #2". */
export function memberText(groups: readonly Membership[]): string {
  const stack = stackOf(groups);
  if (!stack) return "";
  return stack.position === null ? stack.name : `${stack.name} #${stack.position}`;
}

// --- The forms of a stack's page (P-217 to P-219) -----------------------------------

/**
 * The position to offer a member about to be added (P-219): the stack's `next_position`,
 * the lowest that no current member holds, or else 1, passing over those that the other
 * members of the same request are given, so that a replacement takes the place of the one
 * that left.
 */
export function offeredPosition(
  next: number | null | undefined,
  used: ReadonlyArray<number | null | undefined>,
): number {
  const held = new Set(used.filter((one): one is number => typeof one === "number"));
  let position = next ?? 1;
  while (held.has(position)) position += 1;
  return position;
}

/** The fields of a member added that a refusal names, as `members.0.position`. */
export const MEMBER_FIELDS = ["position", "drop_identity", "disposition", "expected_online"];

/** What the server refused of the members sent, by the HID of each item, to say by its row. */
export interface RefusedRows {
  errors: Record<string, string>;
  /** The member that holds a position refused, as a link (P-219). */
  holders: Record<string, { to: string; label: string }>;
}

/**
 * The refusals of the members of one request, by row: each field the server named, as
 * `members.1.position`, put beside the item sent at that place in the list; and, for a
 * position another member holds, that member as the refusal's `existing` names it.
 */
export function refusedRows(
  sent: ReadonlyArray<{ item_hid: string }>,
  refused: Readonly<Record<string, string>>,
  existing: Pick<ExistingRecord, "record_type" | "hid" | "label"> | null,
): RefusedRows {
  const errors: Record<string, string> = {};
  const holders: Record<string, { to: string; label: string }> = {};
  sent.forEach((member, index) => {
    const said = MEMBER_FIELDS.map((field) => refused[`members.${index}.${field}`]).filter(
      (message): message is string => Boolean(message),
    );
    if (said.length > 0) errors[member.item_hid] = said.join(" ");
    const to = existing ? existingPath(existing) : null;
    if (refused[`members.${index}.position`] && existing && to) {
      holders[member.item_hid] = { to, label: existing.label };
    }
  });
  return { errors, holders };
}

/** What of a switch the form needs to say what joining a stack removes, and what it is. */
export interface Joining {
  /** 0.9.8: what else it is known by, besides its host name (P-243). */
  name?: string | null;
  asset_tag?: string | null;
  serial_number?: string | null;
  catalog_entry_hid?: string | null;
  hostname?: string | null;
  fqdn?: string | null;
  addresses?: ReadonlyArray<{ address: string }>;
  /** Its own location, not the one in force. */
  location?: { path: string } | null;
  lifecycle_state?: string | null;
  disposition?: string | null;
  /** 0.9.8: how many things run on it, which go to the stack it joins (P-252). */
  hosted_count?: number;
  /** 0.9.20: the systems that take its stack from then on, of those it is registered with. */
  registered?: readonly string[];
}

/** "1 thing", "2 things": what runs on an item, counted. */
function things(count: number): string {
  return count === 1 ? "1 thing" : `${count} things`;
}

/**
 * 0.9.8: what a switch that becomes a member of a stack hands to it (P-252): what runs on
 * a stack runs on the stack, and not on a member. Blank where nothing runs on it.
 */
export function hostedText(count: number | null | undefined): string {
  if (!count || count <= 0) return "";
  return count === 1
    ? "The 1 thing that runs on it will run on the stack."
    : `The ${count} things that run on it will run on the stack.`;
}

/**
 * 0.9.20: what becomes of the registrations of a switch that joins a stack, with systems
 * that know the node (P-349): they stay on the switch, which those systems take no more,
 * until a person clears each box. Blank where it has none.
 */
export function staysText(systems: readonly string[] | undefined): string {
  if (!systems || systems.length === 0) return "";
  const one = systems.length === 1;
  return `Its ${registrationsWith(systems)} ${one ? "stays" : "stay"} on it until a person clears ${one ? "it: the system takes" : "them: the systems take"} the stack in its place.`;
}

/**
 * 0.9.8: whether an item is known by its host name alone: no name, no asset tag, and no
 * serial number with a model (P-243). A stack takes the host name of a switch that joins
 * it with its name and place, or is made of it, and the server refuses to leave an item
 * with nothing to know it by: such an item is given one of the three first.
 */
export function knownByHostAlone(item: Joining): boolean {
  return (
    Boolean(item.hostname) &&
    !item.name &&
    !item.asset_tag &&
    !(item.serial_number && item.catalog_entry_hid)
  );
}

/** What is said of an item known by its host name alone, which a stack would take. */
export function hostAloneText(name: string): string {
  return `${name} is known by its host name alone, which the stack takes. First it gets a name, a serial number with its model or an asset tag, or it keeps its own name.`;
}

/**
 * Exactly what joining a stack with its name and place will remove from this switch
 * (P-217): its host name, its FQDN, each of its addresses and its own location, as the
 * switch has them. None, for a switch that has none of them.
 */
export function dropsOf(item: Joining): string[] {
  return [
    ...(item.hostname ? [`the host name ${item.hostname}`] : []),
    ...(item.fqdn ? [`the FQDN ${item.fqdn}`] : []),
    ...(item.addresses ?? []).map((one) => `the address ${one.address}`),
    ...(item.location ? [`its own location ${item.location.path}`] : []),
  ];
}

/** The line under the box: what is about to go, before it goes. */
export function dropsText(name: string, item: Joining): string {
  const drops = dropsOf(item);
  if (drops.length === 0) {
    return `${name} has no host name, FQDN, address or location of its own: nothing is removed.`;
  }
  return `Removed from ${name}: ${listed(drops)}. The stack's are in force for it.`;
}

/** The disposition and intent a member of a stack is offered with, as the form holds them. */
export interface JoinStanding {
  /** A disposition, or blank to leave it as it is. */
  disposition: string;
  /** "true", "false", or blank to leave it as it is. */
  online: string;
}

/**
 * What a switch that joins a stack is offered (P-217): a spare is offered Production and
 * expected online, where the rule of its state allows them; anything else is left as it
 * is. `allowed` is the dispositions the rule of its state allows, and `intents` the
 * intents it allows with Production.
 */
export function joinStanding(
  item: Joining,
  allowed: readonly string[],
  intents: readonly boolean[],
): JoinStanding {
  if (item.disposition !== "Spare" || !allowed.includes("Production")) {
    return { disposition: "", online: "" };
  }
  return { disposition: "Production", online: intents.includes(true) ? "true" : "" };
}

/**
 * What the answer to an add says was done to one member (P-217): where it joined, and for
 * one that took the stack's name and place, what was removed and what it is now.
 */
export function joinedText(
  group: string,
  name: string,
  position: number | null,
  sent: { drop_identity?: boolean; disposition?: string | null; expected_online?: boolean | null },
  has: Joining | undefined,
): string {
  const where = position === null ? "" : ` as member ${position}`;
  const said = [`${name} added to ${group}${where}.`];
  if (sent.drop_identity) {
    const drops = dropsOf(has ?? {});
    said.push(
      drops.length > 0
        ? `It takes the stack's name and place: ${listed(drops)} removed.`
        : "It takes the stack's name and place.",
    );
  }
  const now = [
    ...(sent.disposition ? [sent.disposition] : []),
    ...(sent.expected_online === true ? ["expected online"] : []),
    ...(sent.expected_online === false ? ["not expected online"] : []),
  ];
  if (now.length > 0) said.push(`It is ${listed(now)} now.`);
  return said.join(" ");
}

/** An intent of a form, as it is sent: blank is left out. */
export function onlineValue(online: string): boolean | undefined {
  if (online === "true") return true;
  if (online === "false") return false;
  return undefined;
}

// What becomes of a member that leaves a stack (P-218).
export const LEAVING = ["pool", "returned", "excess", "nothing"] as const;
export type Leaving = (typeof LEAVING)[number];

export const LEAVING_LABELS: Readonly<Record<Leaving, string>> = {
  pool: "To the spare pool",
  returned: "To be returned to the manufacturer",
  excess: "Excess",
  nothing: "Nothing now",
};

/** The fields of what becomes of the item, as the form holds them: blank is left as it is. */
export interface LeavingValues {
  hostname: string;
  fqdn: string;
  location_hid: string;
  lifecycle_state: string;
  state_reason: string;
  disposition: string;
  online: string;
  /** 0.9.8: a value of the item_condition list, blank to leave it as it is (P-245). */
  condition: string;
}

/** What the lifecycle rules and the published choices allow, for the presets to keep to. */
export interface LeavingRules {
  /** The states the item may move to from its own. */
  next: readonly string[];
  /** The dispositions allowed in a state, for the item as it is. */
  dispositions: (state: string) => readonly string[];
  /** The reasons for a state that the server publishes. */
  reasons: readonly string[];
  /** 0.9.8: the conditions the server publishes, the item_condition list (P-245). */
  conditions?: readonly string[];
}

/** The condition a return to the manufacturer starts at, which the person may change. */
export const FAILED = "failed";

const PENDING_REMOVAL = "Pending-Removal";

/**
 * The fields a choice fills, which the person may change (P-218). The web offers; the
 * server decides: a state is filled only where the rules let the item move to it, a
 * reason and a disposition only where they are published and allowed.
 *
 * - To the spare pool: a new host name and FQDN and a place, typed by the person;
 *   disposition Spare, not expected online; the state as it is.
 * - To be returned to the manufacturer: Pending-Removal for the reason rma, not
 *   expected online, the disposition as it is.
 * - Excess: Pending-Removal for the reason retired, disposition Excess, not expected online.
 *
 * 0.9.8: To be returned to the manufacturer starts the condition at Failed, where the list
 * has it; the others leave it as it is (P-245). No condition follows from an end by a rule.
 */
export function leavingPreset(
  choice: Leaving,
  state: string | null | undefined,
  rules: LeavingRules,
): LeavingValues | null {
  if (choice === "nothing") return null;
  const blank: LeavingValues = {
    hostname: "",
    fqdn: "",
    location_hid: "",
    lifecycle_state: "",
    state_reason: "",
    disposition: "",
    online: "false",
    condition: "",
  };
  const reason = (wanted: string) => (rules.reasons.includes(wanted) ? wanted : "");
  if (choice === "pool") {
    const allowed = rules.dispositions(state ?? "");
    return { ...blank, disposition: allowed.includes("Spare") ? "Spare" : "" };
  }
  const moves = rules.next.includes(PENDING_REMOVAL);
  const to = moves ? PENDING_REMOVAL : "";
  if (choice === "returned") {
    return {
      ...blank,
      lifecycle_state: to,
      state_reason: moves ? reason("rma") : "",
      condition: (rules.conditions ?? []).includes(FAILED) ? FAILED : "",
    };
  }
  const allowed = rules.dispositions(to || (state ?? ""));
  return {
    ...blank,
    lifecycle_state: to,
    state_reason: moves ? reason("retired") : "",
    disposition: allowed.includes("Excess") ? "Excess" : "",
  };
}

/**
 * 0.9.8: the fields a choice fills, with what the person typed or set by hand since the
 * form opened in place of them: changing the choice loses nothing typed.
 */
export function withOwn(preset: LeavingValues, own: Partial<LeavingValues>): LeavingValues {
  return { ...preset, ...own };
}

/** What is sent as `item` with the end. */
export interface LeavingBody {
  hostname?: string;
  fqdn?: string;
  location_hid?: string;
  lifecycle_state?: string;
  state_reason?: string;
  disposition?: string;
  expected_online?: boolean;
  condition?: string;
}

/** What is sent as `item` with the end: the fields filled, those left blank left out. */
export function leavingBody(values: LeavingValues): LeavingBody {
  const online = onlineValue(values.online);
  const hostname = values.hostname.trim();
  const fqdn = values.fqdn.trim();
  return {
    ...(hostname ? { hostname } : {}),
    ...(fqdn ? { fqdn } : {}),
    ...(values.location_hid ? { location_hid: values.location_hid } : {}),
    ...(values.lifecycle_state ? { lifecycle_state: values.lifecycle_state } : {}),
    // A reason goes with a move, and with nothing else.
    ...(values.lifecycle_state && values.state_reason ? { state_reason: values.state_reason } : {}),
    ...(values.disposition ? { disposition: values.disposition } : {}),
    ...(online === undefined ? {} : { expected_online: online }),
    ...(values.condition ? { condition: values.condition } : {}),
  };
}

/** What the answer says the end did to the item: "moved to Pending-Removal and given ...". */
export function leavingText(
  body: LeavingBody,
  conditionLabel: (value: string) => string = (value) => value,
): string {
  return listed([
    ...(body.hostname ? [`named ${body.hostname}`] : []),
    ...(body.location_hid ? ["given its place"] : []),
    ...(body.lifecycle_state ? [`moved to ${body.lifecycle_state}`] : []),
    ...(body.disposition ? [`given the disposition ${body.disposition}`] : []),
    ...(body.expected_online === true ? ["expected online"] : []),
    ...(body.expected_online === false ? ["not expected online"] : []),
    ...(body.condition ? [`marked ${conditionLabel(body.condition)}`] : []),
  ]);
}

/** A part of what a page says: words, or a record as a link. */
export type SaidPart = string | { to: string; text: string };

/** What the answer to a replacement is to say, from what was sent and what was read. */
export interface Replaced {
  /** The item that left, and the item that took its place, each as a link. */
  old: { text: string; to: string };
  came: { text: string; to: string };
  /** The group the place was taken in, and the position, where there is one. */
  group?: string | null;
  position?: number | null;
  sent: { drop_identity?: boolean; disposition?: string | null; expected_online?: boolean | null };
  /** What the item that came had, read when it was chosen: what the box removed. */
  joining?: Joining | undefined;
  /** What was sent of the item that left. */
  leaving?: LeavingBody | null | undefined;
  conditionLabel?: (value: string) => string;
}

/** What of an item tells it from another of the same name. */
interface Alike {
  name?: string | null;
  hostname?: string | null;
  serial_number?: string | null;
  asset_tag?: string | null;
  catalog?: { pid: string } | null;
}

/**
 * 0.9.20: what the two items of a replacement are called: by their names, and where the one
 * that came has the name of the one that left, as a switch that keeps the host name has, by
 * the serial number as well, or the model where there is none. `renamed` is the host name
 * the form gave the one that left.
 */
export function toldApart(old: Alike, came: Alike, renamed?: string | null): [string, string] {
  const names: [string, string] = [renamed || itemName(old), itemName(came)];
  if (names[0] !== names[1]) return names;
  const more = (item: Alike, name: string) => {
    const mark = item.serial_number || item.catalog?.pid;
    return mark && mark !== name ? `${name} (${mark})` : name;
  };
  return [more(old, names[0]), more(came, names[1])];
}

/**
 * 0.9.8: the answer to Replace (P-242): both items as links, the place taken, what the
 * one that came took and lost, and what became of the one that left.
 */
export function replacedText(replaced: Replaced): SaidPart[] {
  const { old, came, group, position, sent, joining, leaving } = replaced;
  const where = group
    ? position === null || position === undefined
      ? ` in ${group}`
      : ` as member ${position} of ${group}`
    : "";
  const after: string[] = [];
  if (sent.drop_identity) {
    const drops = dropsOf(joining ?? {});
    after.push(
      drops.length > 0
        ? `It takes the stack's name and place: ${listed(drops)} removed.`
        : "It takes the stack's name and place.",
    );
  }
  const now = [
    ...(sent.disposition ? [sent.disposition] : []),
    ...(sent.expected_online === true ? ["expected online"] : []),
    ...(sent.expected_online === false ? ["not expected online"] : []),
  ];
  if (now.length > 0) after.push(`It is ${listed(now)} now.`);
  const left = leaving ? leavingText(leaving, replaced.conditionLabel) : "";
  const parts: SaidPart[] = [old, " was replaced by ", came, `${where}.`];
  if (after.length > 0) parts.push(` ${after.join(" ")}`);
  if (left) parts.push(` The item that left was ${left}.`);
  return parts;
}

/** The words of what a page says, its links as their text. */
export function saidWords(parts: readonly SaidPart[]): string {
  return parts.map((part) => (typeof part === "string" ? part : part.text)).join("");
}

/** What of a switch that stands alone goes to the stack made of it (P-243): its own alone. */
export interface StandsAlone {
  hostname?: string | null;
  fqdn?: string | null;
  addresses?: ReadonlyArray<unknown>;
  location?: { path: string } | null;
  planned_location?: { path: string } | null;
  owner?: { label: string } | null;
  operator?: { label: string } | null;
  /** 0.9.8: how many things run on it (P-252). */
  hosted_count?: number;
}

/**
 * What goes from the switch to the stack made of it, each only where the switch has it:
 * the host name, the FQDN, how many addresses, the place, the planned place, the owner
 * and the operator (P-243).
 */
export function makeStackGoes(item: StandsAlone): string[] {
  const count = item.addresses?.length ?? 0;
  return [
    ...(item.hostname ? [`the host name ${item.hostname}`] : []),
    ...(item.fqdn ? [`the FQDN ${item.fqdn}`] : []),
    ...(count > 0 ? [count === 1 ? "its address" : `its ${count} addresses`] : []),
    ...(item.location ? [`the location ${item.location.path}`] : []),
    ...(item.planned_location ? [`the planned location ${item.planned_location.path}`] : []),
    ...(item.owner ? [`the owner ${item.owner.label}`] : []),
    ...(item.operator ? [`the operator ${item.operator.label}`] : []),
    ...(item.hosted_count && item.hosted_count > 0
      ? [`the ${things(item.hosted_count)} that ${item.hosted_count === 1 ? "runs" : "run"} on it`]
      : []),
  ];
}

/**
 * Whether the switch itself is changed as a stack is made of it: it gives up what it has of its
 * own. Its addresses, and what runs on it, are other records (P-409).
 */
export function givesUp(item: StandsAlone): boolean {
  return makeStackGoes({ ...item, addresses: [], hosted_count: 0 }).length > 0;
}

/**
 * The systems a switch made into a stack is registered with, by their names (P-349): those
 * that know the node have the stack from then on, and those that know the hardware it.
 */
export interface Registrations {
  goes: readonly string[];
  stays: readonly string[];
}

/** The sentence of the form of Make it a stack: what goes to the stack, and what stays. */
export function makeStackText(
  name: string,
  item: StandsAlone,
  registered: Registrations = { goes: [], stays: [] },
): string {
  const goes = [
    ...makeStackGoes(item),
    ...(registered.goes.length > 0 ? [`the ${registrationsWith(registered.goes)}`] : []),
  ];
  const own = [
    "serial number",
    "model",
    "asset tag",
    "state",
    "tags",
    "coverage",
    "circuits",
    ...(registered.stays.length > 0 ? [registrationsWith(registered.stays)] : []),
  ];
  const stays = `Its ${listed(own)} stay its own.`;
  if (goes.length === 0) {
    return `${name} has no host name, FQDN, address, place, owner or operator of its own: the stack starts with none. ${stays}`;
  }
  return `To the stack from ${name}: ${listed(goes)}. ${name} gives them up and has them from the stack from then on. ${stays}`;
}

/**
 * What is said once the stack is made: by its own page as words (P-243), and by the page of the
 * switch with the stack as a link (P-409).
 */
export function madeStackParts(
  stack: { to: string; text: string },
  name: string,
  more: number,
): SaidPart[] {
  const others =
    more === 0 ? "" : more === 1 ? ", with 1 more member" : `, with ${more} more members`;
  return ["The stack ", stack, ` was made of ${name}, member 1${others}.`];
}
