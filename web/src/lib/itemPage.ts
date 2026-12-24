// What the page of an item says first (P-399): where the item is, whom to call about it, who
// watches it and how long it is covered, each worked out of what the server answers.

import type { Schemas } from "../api/client";
import {
  type Level,
  nameOf,
  PATH_SEPARATOR,
  type PlaceEffective,
  type RoleContacts,
} from "./places";
import { NOT_REPORTED, ownStateLabel, REMOVED, type RecordSystem } from "./systems";

type Item = Schemas["ItemOut"];
type EffectiveContact = Schemas["EffectiveContact"];
type Contract = Schemas["ContractOut"];
type SystemRef = Schemas["SystemRef"];

/** The kind of an external system that watches devices: a value of the list `system_kind`. */
export const MONITORING = "monitoring";

/** The path of a location within its site: "Building 1 > Room 102"; whole where that is not told. */
export function withinSite(
  path: string | null,
  site: string | null,
  region: string | null,
): string {
  const parts = (path ?? "").split(PATH_SEPARATOR);
  const at = parts.findIndex(
    (part, place) => place > 0 && part === site && parts[place - 1] === region,
  );
  return at > 0 && at < parts.length - 1 ? parts.slice(at + 1).join(PATH_SEPARATOR) : (path ?? "");
}

/** The roles that are asked for the contact of the place, and those for who is on call. */
export const SITE_CONTACT: readonly string[] = ["technical"];
export const ON_CALL: readonly string[] = ["operational", "escalation"];

/**
 * Whom to call, the role where it is not the first that was asked for, and the place that the
 * contact comes from: the location of the item itself, or the nearest above it that has one.
 */
export interface Reach {
  contact: EffectiveContact;
  otherRole: string;
  from: { level: Level; hid: string; name: string } | null;
}

/** The contacts in force at a place, as far as whom to call is found from them. */
export type InForceAt = Pick<PlaceEffective, "hid" | "level" | "path"> & {
  contacts: ReadonlyArray<
    Pick<RoleContacts, "role" | "label" | "contacts" | "source" | "source_hid" | "source_path">
  >;
};

/**
 * The first contact in force of the first of these roles that has one, by priority as the
 * server lists them. A retired contact is not one to call, nor is one that `wanted` passes over.
 */
export function firstToCall(
  effective: InForceAt | null | undefined,
  roles: readonly string[],
  wanted: (contact: EffectiveContact) => boolean = () => true,
): Reach | null {
  for (const [place, name] of roles.entries()) {
    const role = effective?.contacts.find((one) => one.role === name);
    const contact = role?.contacts.find((one) => one.record_status !== "retired" && wanted(one));
    if (effective && role && contact) {
      return {
        contact,
        otherRole: place === 0 ? "" : role.label,
        from: comesFrom(effective, role),
      };
    }
  }
  return null;
}

/** The place that a role's contacts come from. */
function comesFrom(effective: InForceAt, role: InForceAt["contacts"][number]): Reach["from"] {
  if (role.source === "own") {
    return { level: effective.level, hid: effective.hid, name: nameOf(effective.path) };
  }
  if (role.source === "none" || !role.source_hid) return null;
  return { level: role.source, hid: role.source_hid, name: nameOf(role.source_path) };
}

/** One system that watches an item, by its own registration or by that of its group. */
export interface Watcher {
  system: SystemRef;
  /** pending, registered or not_reported: one that is removed watches no more. */
  status: string;
  /** When the system last confirmed the registration: no other time of it is on record. */
  confirmedAt: string | null;
  /** The state that people set for it in the system, in words; "" where it is active, or none. */
  ownState: string;
  group: { hid: string; name: string } | null;
}

type Registered = Pick<Item, "registrations" | "group_registrations">;

/** The monitoring systems an item is registered with, itself or through its stack or cluster. */
export function watchers(item: Registered): Watcher[] {
  const watcher = (one: Item["registrations"][number], group: Watcher["group"]): Watcher => ({
    system: one.system,
    status: one.status,
    confirmedAt: one.confirmed_at,
    ownState: one.own_admin_state === "enabled" ? "" : ownStateLabel(one.own_admin_state),
    group,
  });
  const live = (one: Item["registrations"][number]) =>
    one.status !== REMOVED && one.system.kind === MONITORING;
  return [
    ...item.registrations.filter(live).map((one) => watcher(one, null)),
    ...item.group_registrations.filter(live).map((one) => watcher(one, one.group)),
  ];
}

/**
 * Of an item that no monitoring system is registered to watch, the other systems that it is
 * registered with, and the monitoring systems it only has a link into: each may be what
 * watches it, and only its kind, or its registration, does not say so.
 */
export function otherSystems(
  item: Registered,
  shown: readonly Pick<RecordSystem, "system" | "links">[] | undefined,
): { registered: SystemRef[]; linked: SystemRef[] } {
  const once = (all: readonly SystemRef[]) =>
    all.filter((one, at) => all.findIndex((other) => other.hid === one.hid) === at);
  return {
    registered: once(
      [...item.registrations, ...item.group_registrations]
        .filter((one) => one.status !== REMOVED && one.system.kind !== MONITORING)
        .map((one) => one.system),
    ),
    linked: once(
      (shown ?? [])
        .filter((one) => one.system.kind === MONITORING && one.links.length > 0)
        .map((one) => one.system),
    ),
  };
}

/** What is said after the name of a system that has a device not, or not now. */
export function watcherNote(status: string): string {
  if (status === "pending") return "asked, has not taken it";
  if (status === NOT_REPORTED) return "reports it no more";
  return "";
}

/** The contracts that cover an item today, each once. */
export function coveringToday(item: Pick<Item, "coverage">): Schemas["ContractRef"][] {
  const found = item.coverage.filter((one) => one.in_force).map((one) => one.contract);
  return found.filter((one, at) => found.findIndex((other) => other.hid === one.hid) === at);
}

/** The day that cover begins which is still to come: the first after `today`; "" for none. */
export function coveredFrom(
  coverage: readonly Pick<Schemas["CoverageOut"], "in_force" | "effective_starts_on">[],
  today: string,
): string {
  return (
    coverage
      .filter((one) => !one.in_force)
      .map((one) => one.effective_starts_on ?? "")
      .filter((day) => day > today)
      .sort()[0] ?? ""
  );
}

/** How long an item is covered, as one short phrase; `from` is when cover begins that is to come. */
export function coveredText(item: Pick<Item, "covered" | "covered_until">, from = ""): string {
  if (!item.covered) return from ? `not covered today, covered from ${from}` : "not covered today";
  return item.covered_until ? `until ${item.covered_until}` : "covered, with no end date";
}

// A telephone number within free text: one with its country, or ten digits in the usual groups.
const NUMBER = /(\+\d[\d ().-]{5,}\d|\(\d{3}\) ?\d{3}[ .-]\d{4}|\b\d{3}[ .-]\d{3}[ .-]\d{4}\b)/;

/** Free text in pieces, each a telephone number, to be a link that dials it, or other words. */
export function withNumbers(text: string): Array<{ text: string; number: boolean }> {
  return text
    .split(NUMBER)
    .map((piece, at) => ({ text: piece, number: at % 2 === 1 }))
    .filter((piece) => piece.text !== "");
}

/** Whom to call at the vendor of a contract: a contact on record, or else its own text. */
export function vendorsDesk(contract: Pick<Contract, "effective"> | null | undefined): {
  contact: Schemas["ContactRef"] | null;
  text: string;
} {
  if (!contract) return { contact: null, text: "" };
  const contact =
    contract.effective.support_contacts.value
      .map((naming) => naming.contact)
      .find((one) => one.record_status !== "retired") ?? null;
  const text = contract.effective.support_contact.value;
  return { contact, text: contact || typeof text !== "string" ? "" : text };
}
