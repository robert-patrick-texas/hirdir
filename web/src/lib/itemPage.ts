// What the page of an item says first (P-399): where the item is, whom to call about it, who
// watches it and how long it is covered, each worked out of what the server answers.

import type { Schemas } from "../api/client";
import { PATH_SEPARATOR, type RoleContacts } from "./places";
import { NOT_REPORTED, REMOVED } from "./systems";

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

/** The roles that are asked for the contact of the site, and those for who is on call. */
export const SITE_CONTACT: readonly string[] = ["technical"];
export const ON_CALL: readonly string[] = ["operational", "escalation"];

/** Whom to call, and the role where it is not the first that was asked for. */
export interface Reach {
  contact: EffectiveContact;
  otherRole: string;
}

/**
 * The first contact in force of the first of these roles that has one, by priority as the
 * server lists them. A retired contact is not one to call.
 */
export function firstToCall(
  contacts: readonly RoleContacts[] | undefined,
  roles: readonly string[],
): Reach | null {
  for (const [place, wanted] of roles.entries()) {
    const role = contacts?.find((one) => one.role === wanted);
    const contact = role?.contacts.find((one) => one.record_status !== "retired");
    if (role && contact) return { contact, otherRole: place === 0 ? "" : role.label };
  }
  return null;
}

/** One system that watches an item, by its own registration or by that of its group. */
export interface Watcher {
  system: SystemRef;
  /** pending, registered or not_reported: one that is removed watches no more. */
  status: string;
  group: { hid: string; name: string } | null;
}

/** The monitoring systems an item is registered with, itself or through its stack or cluster. */
export function watchers(item: Pick<Item, "registrations" | "group_registrations">): Watcher[] {
  const live = (one: { status: string; system: SystemRef }) =>
    one.status !== REMOVED && one.system.kind === MONITORING;
  return [
    ...item.registrations
      .filter(live)
      .map(({ system, status }) => ({ system, status, group: null })),
    ...item.group_registrations
      .filter(live)
      .map(({ system, status, group }) => ({ system, status, group })),
  ];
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

/** How long an item is covered, as one short phrase. */
export function coveredText(item: Pick<Item, "covered" | "covered_until">): string {
  if (!item.covered) return "not covered today";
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
