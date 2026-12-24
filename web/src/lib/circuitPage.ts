// What the page of a circuit says first (P-402): whom to call at the carrier and at each side,
// what is there, and what each part holds while it is closed.

import type { Schemas } from "../api/client";
import {
  CARRIER_CONTACT_ROLES,
  type Circuit,
  type CircuitDates,
  CONTACT_ROLE_LIST,
  carrierRoleOne,
  contactSourcePath,
  countingSide,
  dateInForce,
  type NamedContact,
  type Side,
  sideLabel,
  sideOf,
  siteSourceText,
  vendorPath,
} from "./circuits";
import { plural } from "./format";
import {
  firstToCall,
  type InForceAt,
  ON_CALL,
  type Reach,
  SITE_CONTACT,
  withinSite,
} from "./itemPage";
import { choiceLabel } from "./options";
import { nameOf, PATH_SEPARATOR, type PlaceEffective } from "./places";

type Contact = Schemas["ContactRef"];
type Device = Schemas["CircuitDeviceOut"];
type Choice = Schemas["ChoiceOut"];

/** The place of a side within its site: "Building 1 > Room 102". */
export function roomOf(at: Pick<Schemas["CircuitSide"], "path" | "site_path">): string {
  const above = at.site_path.split(PATH_SEPARATOR);
  return withinSite(at.path, above.at(-1) ?? null, above.at(-2) ?? null);
}

function hasNumber(contact: Pick<Contact, "phone" | "phone2">): boolean {
  return Boolean(contact.phone || contact.phone2);
}

/** The first with a telephone number, or else the first: whom to call, or to write to. */
function firstToReach(contacts: readonly NamedContact[]): Contact | null {
  const live = contacts
    .map(({ contact }) => contact)
    .filter((one) => one.record_status !== "retired");
  return live.find(hasNumber) ?? live[0] ?? null;
}

/** Of contacts that are all retired, the first: the page says so, and offers no number. */
function onlyRetired(contacts: readonly NamedContact[]): Contact | null {
  const all = contacts.map(({ contact }) => contact);
  return all.every((one) => one.record_status === "retired") ? (all[0] ?? null) : null;
}

/** The support desk on record where every one of them is retired. */
export function retiredDesk(circuit: Pick<Circuit, "effective">): Contact | null {
  return onlyRetired(circuit.effective.support_contacts?.value ?? []);
}

/** The site contact on record of a side where every one of them is retired. */
export function retiredSideContact(
  circuit: Pick<Circuit, "effective">,
  side: Side,
): Contact | null {
  const entries = circuit.effective.site_contacts?.[side] ?? [];
  return onlyRetired(entries.flatMap(({ value }) => value));
}

/** The support desk of the carrier in force: whom to call when the circuit is down. */
export function supportDesk(circuit: Pick<Circuit, "effective">): Contact | null {
  return firstToReach(circuit.effective.support_contacts?.value ?? []);
}

/** Whom to call at a side: the contact, its role, and where it comes from. */
export interface SideReach {
  contact: Schemas["EffectiveContact"];
  role: string;
  /** The place it comes from, its name blank where the circuit does not say it; null for one
      that the circuit names itself. */
  from: Reach["from"];
}

type SidesOf = Pick<Circuit, "effective" | "a_side" | "a_note" | "z_side" | "z_note" | "z_group">;

/** The path of each place that a contact of a side may come from, as far as it is known. */
function pathsOf(
  at: Schemas["CircuitSide"] | null,
  place: PlaceEffective | null | undefined,
): ReadonlyMap<string, string> {
  const paths = new Map<string, string>();
  for (const { source_hid, source_path } of place?.contacts ?? []) {
    if (source_hid && source_path) paths.set(source_hid, source_path);
  }
  if (at) {
    paths.set(at.region_hid, at.site_path.split(PATH_SEPARATOR).slice(0, -1).join(PATH_SEPARATOR));
    paths.set(at.site_hid, at.site_path);
    paths.set(at.location_hid, at.path);
  }
  return paths;
}

/** Whether a contact of a side comes from a place that the circuit gives no name of. */
export function hasUnnamedPlace(circuit: SidesOf, side: Side): boolean {
  const paths = pathsOf(sideOf(circuit, side).at, null);
  return (circuit.effective.site_contacts?.[side] ?? []).some(
    ({ source, source_hid }) => source !== "own" && !paths.has(source_hid),
  );
}

/**
 * Whom to call at a side: of the nearest place that has a contact with a telephone number, the
 * contact in the role technical, operational or escalation, or else in the first other role as
 * the server lists them. The circuit itself is the nearest, then the location of the side, and
 * so on up to its regions. With no number at all, the nearest place that has a contact.
 *
 * The circuit says from which level a contact comes, by its HID. `place` is what the location of
 * the side has in force, where it was read, for a place further up than the region of the site.
 */
export function sideContact(
  circuit: SidesOf,
  side: Side,
  choices: readonly Choice[] | undefined,
  place?: PlaceEffective | null,
): SideReach | null {
  const { at } = sideOf(circuit, side);
  const paths = pathsOf(at, place);
  const entries = circuit.effective.site_contacts?.[side] ?? [];
  const first = [...SITE_CONTACT, ...ON_CALL];
  const roles = [
    ...first,
    ...entries.map(({ role }) => role).filter((one) => !first.includes(one)),
  ];
  // The longer its path, the nearer a place is. One whose path is not known yet stands after the
  // places of its level that are.
  const nearness = ({ source, source_hid }: (typeof entries)[number]) => {
    if (source === "own") return Number.POSITIVE_INFINITY;
    const path = paths.get(source_hid);
    if (path !== undefined) return path.split(PATH_SEPARATOR).length;
    return source === "location" && at ? at.site_path.split(PATH_SEPARATOR).length + 0.5 : 0;
  };
  const near = [...new Set(entries.map(nearness))].sort((one, other) => other - one);
  const inForce = near.map(
    (nearest): InForceAt => ({
      hid: at?.location_hid ?? "",
      level: "location",
      path: at?.path ?? "",
      contacts: entries
        .filter((entry) => nearness(entry) === nearest)
        .map(({ role, source, source_hid, value }) => ({
          role,
          label: contactRole(side, role, choices),
          // One that the circuit names itself comes from no place.
          source: source === "own" ? "none" : source,
          source_hid,
          source_path: paths.get(source_hid) ?? null,
          contacts: value.map(({ hid, contact, priority }) => ({
            ...contact,
            contact_hid: contact.hid,
            assignment_hid: hid,
            priority,
          })),
        })),
    }),
  );
  const of = (wanted: Parameters<typeof firstToCall>[2]) =>
    inForce.map((one) => firstToCall(one, roles, wanted)).find((one) => one !== null);
  const found = of(hasNumber) ?? of(() => true);
  if (!found) return null;
  const { contact, otherRole, from } = found;
  return { contact, role: otherRole || contactRole(side, roles[0] ?? "", choices), from };
}

/** The devices of a side, one that is retired after the others. */
export function devicesAt(circuit: Pick<Circuit, "devices">, side: Side): Device[] {
  const there = (circuit.devices ?? []).filter((device) => device.side === side);
  const gone = (device: Device) => device.record_status === "retired";
  return [...there.filter((device) => !gone(device)), ...there.filter(gone)];
}

// --- the one table of contacts ----------------------------------------------------------

/** One contact in force, for the carrier or for a side. */
export interface ContactRow {
  /** The side it is for, or null for the carrier's. */
  side: Side | null;
  role: string;
  /** What the role is called, as "support contact" or "Technical". */
  roleText: string;
  naming: NamedContact;
  /** own, vendor, location, site or region. */
  source: string;
  /** Where it came from in words, and the page of the carrier or the place it came from. */
  from: string;
  fromPath: string | null;
  /** The naming of the circuit itself, which can be changed here; null for an inherited one. */
  own: Schemas["CircuitContactOut"] | null;
}

/** The role of a contact in words: one of the carrier's two, or one of the contact_role list. */
export function contactRole(
  side: Side | null,
  role: string,
  choices: readonly Choice[] | undefined,
): string {
  return side === null ? carrierRoleOne(role) : choiceLabel(choices, CONTACT_ROLE_LIST, role);
}

/** Whom a contact is for, in a word or two. */
export function contactFor(side: Side | null): string {
  return side === null ? "Carrier" : sideLabel(side);
}

/**
 * Every contact of a circuit in force, the carrier's support desk first and its account team
 * after it, then those of the A side and of the Z side by role. One that the circuit names is
 * listed also where the server has it not in force, so that it can be removed here.
 */
export function contactRows(
  circuit: Pick<
    Circuit,
    "effective" | "contacts" | "carrier" | "a_side" | "a_note" | "z_side" | "z_note" | "z_group"
  >,
  choices: readonly Choice[] | undefined,
): ContactRow[] {
  const namings = circuit.contacts ?? [];
  // An own contact in force is the naming itself, by its HID.
  const ownOf = (naming: NamedContact) => namings.find((one) => one.hid === naming.hid) ?? null;
  // Its own are in the order that `contacts` has them, as a move leaves them at once (P-400).
  const placeOf = (naming: NamedContact) => namings.findIndex((one) => one.hid === naming.hid);
  const inOrder = (value: readonly NamedContact[], source: string) =>
    source === "own" ? [...value].sort((one, other) => placeOf(one) - placeOf(other)) : value;
  const lists = {
    support_contact: circuit.effective.support_contacts,
    account_manager: circuit.effective.account_managers,
  };
  const { carrier } = circuit;
  const here = { from: "Named here", fromPath: null };
  const ofCarrier = [...CARRIER_CONTACT_ROLES].reverse().flatMap(({ value: role }) =>
    inOrder(lists[role]?.value ?? [], lists[role]?.source ?? "none").map((naming): ContactRow => {
      const source = lists[role]?.source ?? "none";
      const own = source === "own" ? ownOf(naming) : null;
      return {
        side: null,
        role,
        roleText: contactRole(null, role, choices),
        naming: own ?? naming,
        source,
        ...(source === "own" || !carrier
          ? here
          : { from: `From the carrier ${carrier.name}`, fromPath: vendorPath(carrier.hid) }),
        own,
      };
    }),
  );
  const sides = (["a", "z"] as const).flatMap((side) =>
    (circuit.effective.site_contacts?.[side] ?? []).flatMap((entry) =>
      inOrder(entry.value, entry.source).map((naming): ContactRow => {
        const own = entry.source === "own" ? ownOf(naming) : null;
        return {
          side,
          role: entry.role,
          roleText: contactRole(side, entry.role, choices),
          naming: own ?? naming,
          source: entry.source,
          ...(entry.source === "own"
            ? here
            : {
                from: siteSourceText(entry, sideOf(circuit, side).at),
                fromPath: contactSourcePath(entry),
              }),
          own,
        };
      }),
    ),
  );
  const rows = [...ofCarrier, ...sides];
  const listed = new Set(rows.map(({ own }) => own?.hid));
  const others = namings
    .filter((one) => !listed.has(one.hid))
    .map(
      (own): ContactRow => ({
        side: own.side,
        role: own.role,
        roleText: contactRole(own.side, own.role, choices),
        naming: own,
        source: "own",
        ...here,
        own,
      }),
    );
  return [...rows, ...others];
}

// --- what a part says while it is closed --------------------------------------------------

/** "2 at the A side", or "3: 1 at the A side, 2 at the Z side". */
export function devicesText(devices: readonly Pick<Device, "side">[]): string {
  if (devices.length === 0) return "none";
  const at = (side: Side) => devices.filter((device) => device.side === side).length;
  const sides = (["a", "z"] as const)
    .filter((side) => at(side) > 0)
    .map((side) => `${at(side)} at the ${sideLabel(side)}`);
  return sides.length === 1 ? `${sides[0]}` : `${devices.length}: ${sides.join(", ")}`;
}

/** How many segments, and whose; or that the primary carrier has it from end to end. */
export function segmentsText(circuit: Pick<Circuit, "carriers" | "carrier">): string {
  const segments = circuit.carriers ?? [];
  if (segments.length === 0)
    return circuit.carrier ? `none: ${circuit.carrier.name} carries it from end to end` : "none";
  return `${segments.length}: ${[...new Set(segments.map(({ vendor }) => vendor))].join(", ")}`;
}

/**
 * "activated 2025-08-18", for each side where they differ, or that neither side has a date. A day
 * still to come is said so: "to be disconnected 2027-06-30". The day a side is disconnected is
 * the last that it is in service. `day` is today.
 */
export function datesText(circuit: CircuitDates, day: string): string {
  const said = (side: Side) => {
    const gone = dateInForce(circuit, side, "disconnected_on").value;
    const active = dateInForce(circuit, side, "activated_on").value;
    const installed = dateInForce(circuit, side, "installed_on").value;
    if (gone) return `${gone < day ? "" : "to be "}disconnected ${gone}`;
    if (active) return `${active > day ? "to be " : ""}activated ${active}`;
    if (!installed) return "";
    return `${installed > day ? "to be " : ""}installed ${installed}`;
  };
  const [a, z] = [said("a"), said("z")];
  if (!a && !z) return "no date";
  if (a === z) return a;
  return [a && `A side ${a}`, z && `Z side ${z}`].filter(Boolean).join(", ");
}

/** The side and the site that the cost and the support weight count at. */
export function countsText(
  circuit: Pick<Circuit, "cost_side" | "a_side" | "z_side" | "a_note" | "z_note" | "z_group">,
): string {
  const side = countingSide(circuit);
  const { at } = sideOf(circuit, side);
  return at ? `${sideLabel(side)}, ${nameOf(at.site_path)}` : `${sideLabel(side)}, at no site`;
}

/** "1,250.00 a month, 2 lines". */
export function costText(monthly: string, lines: number): string {
  return lines === 0 ? "no cost line" : `${monthly} a month, ${plural(lines, "line")}`;
}
