// External systems and the registrations of items and of device groups with them. A
// registration is on the record it was made for: that of a stack is on the stack. One
// that ends is given the status `removed`, and is never deleted.

import type { Schemas } from "../api/client";
import { all, filterText } from "./filter";
import { countText, itemName, listed } from "./format";
import { optionLabel } from "./options";
import type { Option } from "./patch";

export type ExternalSystem = Schemas["ExternalSystemOut"];
export type Registration = Schemas["RegistrationOut"];
export type RegistrationRef = Schemas["RegistrationRef"];
type Choice = Schemas["ChoiceOut"];

/**
 * 0.9.3: the kinds of external system are the editable list `system_kind` of Admin ›
 * Choices, which a site names, renames, adds to and retires (P-170). A form offers its
 * active values with their labels, and a system that holds a value no longer offered
 * keeps it and shows its label.
 */
export const SYSTEM_KIND_LIST = "system_kind";

/** The kind a system made with none is given, while the list offers it. */
export const KIND_LEFT_OUT = "other";

/**
 * What the form of a new system starts with: the kind that a system with none is given,
 * while the list offers it, and otherwise no kind, which the server refuses, saying so
 * of the field.
 */
export function startingKind(choices: readonly Choice[] | undefined): string {
  const offered = (choices ?? []).some(
    (choice) => choice.list === SYSTEM_KIND_LIST && choice.value === KIND_LEFT_OUT && choice.active,
  );
  return offered ? KIND_LEFT_OUT : "";
}

/** What the form of a new system says of a kind left out, by the label of `other`. */
export function leftOutHint(choices: readonly Choice[] | undefined): string {
  const other = (choices ?? []).find(
    (choice) => choice.list === SYSTEM_KIND_LIST && choice.value === KIND_LEFT_OUT,
  );
  return other?.active
    ? `Left out, it is ${other.label}.`
    : "Choose a kind. The list leaves out other, which a system made with none gets.";
}

export const REGISTRATION_STATUSES: readonly Option[] = [
  { value: "registered", label: "Registered" },
  { value: "pending", label: "Pending" },
  { value: "removed", label: "Removed" },
  // 0.9.8: given by an import that is everything its system reports, to what it does not
  // name (P-248). A person sets it back to Registered or to Removed.
  { value: "not_reported", label: "Not reported" },
];

export const REMOVED = "removed";

export const NOT_REPORTED = "not_reported";

/**
 * 0.9.8: the systems that report an item no more, by their HIDs, as the reasons it is to
 * be looked at say (P-249): its registration with each is marked so on its page.
 */
export function notReportedBy(
  review: readonly { reason: string; about: { hid: string; record_type: string } | null }[],
): Set<string> {
  return new Set(
    review
      .filter((one) => one.reason === NOT_REPORTED && one.about?.record_type === "external_system")
      .map((one) => one.about?.hid ?? ""),
  );
}

export function systemPath(hid: string): string {
  return `/systems/${encodeURIComponent(hid)}`;
}

/** The record a registration is of: an item or a device group. */
export type Holder = { item_hid: string } | { group_hid: string };

/** The filter of the list of registrations for those of one record. */
export function holderFilter(holder: Holder): string {
  return "item_hid" in holder
    ? `item_hid:eq:${holder.item_hid}`
    : `group_hid:eq:${holder.group_hid}`;
}

/** What a registration is of, by the name it is shown by, with the page of that record. */
export function registeredRecord(
  registration: Pick<Registration, "item" | "item_hid" | "group" | "group_hid">,
): { name: string; path: string; kind: "Item" | "Device group" } | null {
  if (registration.group && registration.group_hid) {
    return {
      name: registration.group.name,
      path: `/groups/${encodeURIComponent(registration.group_hid)}`,
      kind: "Device group",
    };
  }
  if (registration.item && registration.item_hid) {
    return {
      name: itemName(registration.item),
      path: `/items/${encodeURIComponent(registration.item_hid)}`,
      kind: "Item",
    };
  }
  return null;
}

/** What a stack or a cluster an item is a member of is registered with: read only. */
export type GroupRegistration = Schemas["GroupRegistrationRef"];

/**
 * The names of the systems that know a record, each once, as a cell of a grid shows
 * them: those it is registered with itself, and for an item those a stack or a cluster
 * it is a member of is registered with, which is what the filter of the item list finds
 * it by. A registration that is removed does not count.
 */
export function registeredWith(
  registrations: readonly Pick<RegistrationRef, "status" | "system">[],
  throughGroups: readonly Pick<GroupRegistration, "status" | "system">[] = [],
): string {
  const names: string[] = [];
  for (const one of [...registrations, ...throughGroups]) {
    if (one.status !== REMOVED && !names.includes(one.system.name)) names.push(one.system.name);
  }
  return names.join(", ");
}

/**
 * How many external systems a record is registered with, and how many it has a link into, as
 * the line of that part says it (P-399). A registration that is removed does not count.
 */
export function systemsText(
  registrations: readonly { status: string }[],
  throughGroups: readonly { status: string }[],
  links: number,
): string {
  const live = (rows: readonly { status: string }[]) =>
    rows.filter((row) => row.status !== REMOVED).length;
  const said = [
    ...(live(registrations) > 0 ? [`${countText(live(registrations))} registered`] : []),
    ...(live(throughGroups) > 0
      ? [`${countText(live(throughGroups))} through its stack or cluster`]
      : []),
    ...(links > 0 ? [`${countText(links)} linked`] : []),
  ];
  return said.join(", ") || "none";
}

/**
 * 0.9.27: the state that people set in a system for what is registered with it, in the words
 * of that tool (P-389). It is a fact of the tool: nothing here is worked out from it.
 */
export const OWN_STATES: readonly Option[] = [
  { value: "enabled", label: "Active" },
  { value: "maintenance", label: "Maintenance" },
  { value: "ping", label: "Ping" },
  { value: "disabled", label: "Disabled" },
  { value: "retired", label: "Retired" },
];

/** What that state is called wherever it is shown. */
export const OWN_STATE = "State in the tool";

/** Registrations whose system gave a state, in the order a list sorts by the state. */
export function withOwnState<R extends Pick<RegistrationRef, "own_admin_state" | "system">>(
  registrations: readonly R[],
): R[] {
  const key = (one: R) => `${one.own_admin_state} ${one.system.name}`;
  return registrations
    .filter((one) => one.own_admin_state)
    .sort((one, other) => (key(one) < key(other) ? -1 : 1));
}

/** That state in the words of the tool; "" where the system gives none. */
export function ownStateLabel(state: RegistrationRef["own_admin_state"]): string {
  return optionLabel(OWN_STATES, state);
}

/** The state of one registration, named with its system: "Example Monitor: Maintenance". */
export function ownStateText(one: Pick<RegistrationRef, "own_admin_state" | "system">): string {
  return `${one.system.name}: ${ownStateLabel(one.own_admin_state)}`;
}

/** The states of a record in every system that gave one, each once, as a cell shows them. */
export function ownStatesText(
  registrations: readonly Pick<RegistrationRef, "own_admin_state" | "system">[],
): string {
  return [...new Set(withOwnState(registrations).map(ownStateText))].join("; ");
}

/** The items, or the device groups, registered with a system, in their grid. */
export function registeredPath(list: "items" | "groups", systemName: string): string {
  const filter = filterText({ field: "registration.system", op: "eq", value: systemName });
  return `/${list}?filter=${encodeURIComponent(filter)}${list === "items" ? "&minor=1" : ""}`;
}

/**
 * 0.9.23: the items, or the device groups, that a system does not report now, in their
 * grid (P-359): everything that an import can mark, so with the minor items, the drafts and
 * what is archived, as the command line asks for it.
 */
export function notReportedPath(list: "items" | "groups", systemName: string): string {
  const filter = all(
    { field: "registration.system", op: "eq", value: systemName },
    { field: "registration.status", op: "eq", value: NOT_REPORTED },
  );
  const query = new URLSearchParams({
    filter: filterText(filter),
    ...(list === "items" ? { minor: "1" } : {}),
    archived: "1",
    drafts: "1",
  });
  return `/${list}?${query.toString()}`;
}

// --- 0.9.20: how far hirdir works with a system, and the box (P-341, P-349) ---

/** How far hirdir works with a system, each with what that does. */
export const INTEGRATIONS: readonly Option[] = [
  { value: "general", label: "General", note: "It is named here, and shows on no other page." },
  {
    value: "linked",
    label: "Linked",
    note: "Each record it relates to shows a link to it, and may have an ID there.",
  },
  {
    value: "registered",
    label: "Registered",
    note: "The page of each item and device group has a box that asks it to take them, and shows links.",
  },
];
export const GENERAL = "general";
export const REGISTERED = "registered";

/** The kinds of record a system may show on. */
export const SHOWS_ON: readonly Option[] = [
  { value: "items", label: "Items" },
  { value: "device_groups", label: "Device groups" },
  { value: "regions", label: "Regions" },
  { value: "sites", label: "Sites" },
  { value: "locations", label: "Locations" },
  { value: "circuits", label: "Circuits" },
  { value: "circuit_groups", label: "Circuit groups" },
  { value: "vendors", label: "Vendors" },
];

/** What a system knows a thing by, each with what a replacement does (P-332). */
export const IDENTIFIES: readonly Option[] = [
  {
    value: "node",
    label: "Its name and address",
    note: "The item that replaces another takes over its registration.",
  },
  {
    value: "hardware",
    label: "Its hardware",
    note: "A registration stays with the item, also when another replaces it.",
  },
];

/** A value of one of these lists as it is shown. */
function labelOf(options: readonly Option[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** The kinds of record a system shows on, in words: "Items, Sites". */
export function showsOnText(kinds: readonly string[]): string {
  return kinds.map((kind) => labelOf(SHOWS_ON, kind)).join(", ");
}

/**
 * The kinds ticked once the integration is chosen: items and device groups are always among
 * those of a registered system, as the server has it.
 */
export function withRegisteredKinds(integration: string, kinds: readonly string[]): string[] {
  return integration === REGISTERED
    ? [...new Set(["items", "device_groups", ...kinds])]
    : [...kinds];
}

const PLACES = ["regions", "sites", "locations"];

/** What the form says beneath the kinds ticked, where a tick does nothing or is kept. */
export function showsOnHint(
  integration: string,
  vendorHid: string,
  kinds: readonly string[],
): string | undefined {
  const said = [
    ...(integration === REGISTERED
      ? ["A registered system always shows on items and device groups."]
      : []),
    ...(vendorHid !== "" && kinds.some((kind) => PLACES.includes(kind))
      ? ["A vendor's system shows on no region, site or location."]
      : []),
  ];
  return said.join(" ") || undefined;
}

// What the address of a link may take from a record of the kinds it stands beside.
const PLACEHOLDERS: ReadonlyArray<readonly [name: string, kinds: readonly string[] | null]> = [
  ["hid", null],
  ["name", null],
  ["external_id", null],
  ["hostname", ["items", "device_groups"]],
  ["fqdn", ["items", "device_groups"]],
  ["serial_number", ["items"]],
  ["asset_tag", ["items"]],
  ["pid", ["items"]],
  ["code", PLACES],
  ["enterprise_circuit_id", ["circuits"]],
  ["carrier_circuit_id", ["circuits"]],
];

/** What the form says of the address of a link: what it may take from the kinds ticked. */
export function linkHint(kinds: readonly string[]): string {
  const names = PLACEHOLDERS.filter(
    ([, of]) => of === null || of.some((kind) => kinds.includes(kind)),
  ).map(([name]) => `{${name}}`);
  const device = kinds.some((kind) => kind === "items" || kind === "device_groups");
  return [
    `The address may hold ${names.slice(0, -1).join(", ")} or ${names.at(-1)}. Each record puts its own value there, and one without it shows no link.`,
    // A device with a web page of its own: its site is of the record, and of nothing else.
    ...(device
      ? [
          "The site may be the device's own: https://{fqdn}/ or https://{hostname}.mgmt.example.net:8443/.",
        ]
      : []),
  ].join(" ");
}

/** One external system as it shows on a record, as the server answers it. */
export type RecordSystem = Schemas["RecordSystemOut"];

/** The kinds of record that list the external systems that show on them. */
export type SystemsOf =
  | "items"
  | "device-groups"
  | "regions"
  | "sites"
  | "locations"
  | "circuits"
  | "circuit-groups"
  | "vendors";

/** What an ID of each of those records names it as. */
export const RECORD_TYPE: Readonly<Record<SystemsOf, Schemas["ExternalIdCreate"]["record_type"]>> =
  {
    items: "item",
    "device-groups": "device_group",
    regions: "region",
    sites: "site",
    locations: "location",
    circuits: "circuit",
    "circuit-groups": "circuit_group",
    vendors: "vendor",
  };

/** Whether a record has a registration with a system that has not ended. */
function stands(row: RecordSystem): boolean {
  return row.registration !== null && row.registration.status !== REMOVED;
}

/**
 * The systems that have a box on a record: those the server says take it, and those that
 * take it no more while its registration with them stands, as a switch that has joined a
 * stack. The box of such a one can only be cleared.
 */
export function boxed(rows: readonly RecordSystem[]): RecordSystem[] {
  return rows.filter((row) => row.box || (row.no_box !== null && stands(row)));
}

/** The systems whose box is ticked: the record has a registration that has not ended. */
export function tickedOf(rows: readonly RecordSystem[]): string[] {
  return rows.filter(stands).map((row) => row.system.hid);
}

/** Whether clearing a box asks first: the system has the record, or had it. */
export function asksBeforeClearing(
  registration: Pick<RegistrationRef, "status" | "confirmed_at"> | null,
): boolean {
  return (
    registration !== null &&
    (registration.status === REGISTERED || registration.confirmed_at !== null)
  );
}

/**
 * The status of a registration as its row shows it: a pending one says what it waits for,
 * unless the system takes the record no more.
 */
export function registrationStatus(status: string, system: string, taken = true): string {
  const label = labelOf(REGISTRATION_STATUSES, status);
  return status === "pending" && taken ? `${label}: waits for ${system} to take it` : label;
}

/** A line that says why some systems take a record not, and the group they take instead. */
export interface NotTaken {
  lead: string;
  group: NonNullable<NonNullable<RecordSystem["no_box"]>["group"]> | null;
  after: string;
}

/**
 * Why the systems that do not take a record do not, in the words of the server: once for
 * all that have the same reason, those that its registration still stands with apart. The
 * stack or the cluster that is taken in place of a member is told apart, so that the page
 * leads to it.
 */
export function notTaken(rows: readonly RecordSystem[]): NotTaken[] {
  const reasons = new Map<
    string,
    { why: NonNullable<RecordSystem["no_box"]>; names: string[]; standing: boolean }
  >();
  for (const row of rows) {
    const why = row.no_box;
    if (!why) continue;
    const standing = stands(row);
    const key = `${standing} ${why.message}`;
    const said = reasons.get(key) ?? { why, names: [], standing };
    said.names.push(row.system.name);
    reasons.set(key, said);
  }
  return [...reasons.values()].map(({ why, names, standing }) => {
    const one = names.length === 1;
    const takes = standing
      ? `no longer ${one ? "takes" : "take"} it`
      : `${one ? "does" : "do"} not take it`;
    const kept = one
      ? "Its registration stays until a person clears the box."
      : "Its registrations stay until a person clears the boxes.";
    const says = `${listed(names)} ${takes}: ${why.message}.${standing ? ` ${kept}` : ""}`;
    const at = why.group ? says.lastIndexOf(why.group.name) : -1;
    if (!why.group || at < 0) return { lead: says, group: null, after: "" };
    return {
      lead: says.slice(0, at),
      group: why.group,
      after: says.slice(at + why.group.name.length),
    };
  });
}

/**
 * The systems a record shows a link into, or has an ID in. One with neither shows to who
 * may give the record what the link needs. A system that takes such records shows its box
 * in place of this.
 */
export function linked(rows: readonly RecordSystem[], mayEdit: boolean): RecordSystem[] {
  return rows.filter(
    (row) =>
      !row.box &&
      row.no_box === null &&
      (row.links.length > 0 ||
        row.external_id !== null ||
        (mayEdit && (row.takes_external_id || row.no_link !== null))),
  );
}

type Named = RecordSystem["system"];

/**
 * The systems whose registration of an item goes on with the node, to the item that
 * replaces it or the stack it is made into, and those whose registration stays with its
 * hardware (P-332). What has ended, and what is with a retired system, does neither.
 */
export function goingOn(rows: readonly RecordSystem[] | undefined): {
  goes: Named[];
  stays: Named[];
} {
  const live = (rows ?? []).filter(
    (row) =>
      row.registration && row.registration.status !== REMOVED && row.no_box?.reason !== "retired",
  );
  return {
    goes: live.filter((row) => row.system.identifies === "node").map((row) => row.system),
    stays: live.filter((row) => row.system.identifies === "hardware").map((row) => row.system),
  };
}

/** "Its registration with NetWatch", "Its registrations with NetWatch and Config Vault". */
export function registrationsWith(names: readonly string[]): string {
  return `${names.length === 1 ? "registration" : "registrations"} with ${listed(names)}`;
}

/** The box of Replace for the registrations that follow the node (P-332). */
export function goLabel(count: number): string {
  return count === 1
    ? "Its registration goes to the new one"
    : `Its ${count.toLocaleString("en-US")} registrations go to the new one`;
}

/** The line of Replace for the registrations that stay with the hardware. */
export function stayText(names: readonly string[]): string {
  return names.length === 1
    ? `Its ${registrationsWith(names)} stays with this one: that system knows the hardware.`
    : `Its ${registrationsWith(names)} stay with this one: those systems know the hardware.`;
}

/** What the answer to Replace adds of the registrations: where they went, or that they stayed. */
export function wentText(names: readonly string[], went: boolean, came: string): string {
  if (names.length === 0) return "";
  if (went) return ` Its ${registrationsWith(names)} went to ${came}.`;
  return ` Its ${registrationsWith(names)} ${names.length === 1 ? "stays" : "stay"} on it.`;
}

/**
 * What the form of a linked system says as it is made registered: how many items and device
 * groups have an ID there that a person entered, and what becomes of each (P-349).
 */
export function passText(held: number): string | undefined {
  if (held === 0) return undefined;
  return held === 1
    ? "1 item or device group has an ID there. It passes to its registration when its box is selected, and is not shown until then."
    : `${countText(held)} items and device groups have an ID there. Each passes to its registration when its box is selected, and is not shown until then.`;
}

/**
 * The registered systems that many records together may be asked into, and out of: those in
 * use are asked to take one; one that is retired or a draft may still be left.
 */
export function takers(
  systems:
    | readonly Pick<ExternalSystem, "hid" | "name" | "integration" | "record_status">[]
    | undefined,
): { register: Option[]; leave: Option[] } {
  const registered = (systems ?? []).filter((system) => system.integration === REGISTERED);
  return {
    register: registered
      .filter((system) => system.record_status === "active")
      .map((system) => ({ value: system.hid, label: system.name })),
    leave: registered.map((system) => ({
      value: system.hid,
      label:
        system.record_status === "active"
          ? system.name
          : `${system.name} (${system.record_status})`,
    })),
  };
}

// --- end of 0.9.20 ---
