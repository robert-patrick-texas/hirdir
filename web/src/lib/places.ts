// Places: regions, the sites in them and the locations within a site, as words and as
// rows of a page. The server works out every path, every count and what a place has in
// force; nothing of that is worked out again here. This only lays the answers out.

import type { Schemas } from "../api/client";
import { all, any, type FilterNode, itemsAndCondition, itemsPath, sentFilter } from "./filter";
import { isWebAddress } from "./links";
import type { Option } from "./patch";

export type Region = Schemas["RegionOut"];
export type Site = Schemas["SiteOut"];
export type Location = Schemas["LocationOut"];
export type Place = Region | Site | Location;
export type TreeNode = Schemas["GeographyNode"];
export type Tree = Schemas["GeographyTree"];
export type PlaceCount = Schemas["PlaceCount"];
export type PlaceEffective = Schemas["PlaceEffective"];
export type RoleContacts = Schemas["RoleContacts"];
export type Assignment = Schemas["AssignmentOut"];
export type ShipAddress = Schemas["ShipAddress"];
type Choice = Schemas["ChoiceOut"];

export const LEVELS = ["region", "site", "location"] as const;
export type Level = (typeof LEVELS)[number];

/** What separates the names of a path. No name holds it. */
export const PATH_SEPARATOR = " > ";

/** The list of choices a contact's role is taken from, and the one a location's kind is. */
export const CONTACT_ROLE_LIST = "contact_role";
export const LOCATION_KIND_LIST = "location_kind";

const LABELS: Readonly<Record<Level, string>> = {
  region: "Region",
  site: "Site",
  location: "Location",
};

export function isLevel(value: string | undefined): value is Level {
  return (LEVELS as readonly string[]).includes(value ?? "");
}

export function levelLabel(level: string): string {
  return isLevel(level) ? LABELS[level] : level;
}

/** The field of an assignment that names its place, by the level of the place. */
export const ASSIGNED_TO: Readonly<Record<Level, "region_hid" | "site_hid" | "location_hid">> = {
  region: "region_hid",
  site: "site_hid",
  location: "location_hid",
};

/** The page of one place, as a path of the app. */
export function placePath(level: string, hid: string): string {
  return `/geography/${encodeURIComponent(level)}/${encodeURIComponent(hid)}`;
}

/** The grid of items at or beneath a place: the item list, filtered by the server. */
export function itemsWithin(hid: string): string {
  return itemsPath(`location:within:${hid}`);
}

/** The name of a place, from its path: what stands after the last separator. */
export function nameOf(path: string | null | undefined): string {
  if (!path) return "";
  return path.split(PATH_SEPARATOR).at(-1) ?? "";
}

// The longest word of a search that is sent, and how many words are.
const LONGEST = 200;
const MOST_WORDS = 8;

/** The words of a search for a place, as they are sent: a `>` separates them as a space does. */
function searchWords(typed: string): string[] {
  return typed
    .split(/[\s>]+/)
    .map((word) => word.slice(0, LONGEST))
    .filter((word) => word !== "")
    .slice(0, MOST_WORDS);
}

/**
 * The filter that finds sites by the words a location was searched for with, where no
 * location matched (P-184), and by what Find a place is given (P-188): each word is in the name of the site, in its code, or in the
 * name of its region, as the search for a location has it. Blank text is no search.
 */
export function siteSearch(typed: string): FilterNode | null {
  return all(
    ...searchWords(typed).map((value) =>
      any(
        { field: "name", op: "contains", value },
        { field: "code", op: "contains", value },
        { field: "region.name", op: "contains", value },
      ),
    ),
  );
}

/**
 * The filter that finds locations by what was typed, in a field and in Find a place
 * (P-188). The list of locations is filtered
 * by the name of a location, of the location it is in, of its site and of the region
 * the site is in, and by its code and its site's, so each word typed has to be in one of
 * those: `site-2 102` finds Room 102 of Site-2, and a path that is pasted, from the
 * region the site is in down, finds its location. The regions above that one are not
 * searched: the list has no filter on the whole path.
 * A `>` between words, as in a path, separates them as a space does. Blank text is no
 * search.
 */
export function locationSearch(typed: string): FilterNode | null {
  const words = searchWords(typed);
  return all(
    ...words.map((value) =>
      any(
        { field: "name", op: "contains", value },
        { field: "parent.name", op: "contains", value },
        { field: "site.name", op: "contains", value },
        { field: "code", op: "contains", value },
        { field: "site.code", op: "contains", value },
        { field: "region.name", op: "contains", value },
      ),
    ),
  );
}

/** What the reader asked the tree for: a view of the items, as the item list has it. */
export interface TreeView {
  /** The item filter, in the short form. Blank is every item. */
  filter: string;
  includeArchived: boolean;
  includeDrafts: boolean;
}

/**
 * The query of `GET /geography/tree` for a view. The regions and sites are asked for
 * with `locations` false, and the inside of one site with that site as `root`. What is
 * blank or off is left out.
 */
export function treeQuery(
  view: TreeView,
  part: { root?: string; locations?: boolean } = {},
): {
  filter?: string;
  root?: string;
  locations?: boolean;
  include_archived?: boolean;
  include_drafts?: boolean;
} {
  // Words are sent as the tree of them (P-187).
  const filter = sentFilter(view.filter);
  return {
    ...(filter === "" ? {} : { filter }),
    ...(part.root === undefined ? {} : { root: part.root }),
    ...(part.locations === false ? { locations: false } : {}),
    ...(view.includeArchived ? { include_archived: true } : {}),
    ...(view.includeDrafts ? { include_drafts: true } : {}),
  };
}

/**
 * The grid of the items that are nowhere, of the view that the tree counts: with its filter
 * and its switches, as the number beside the link is of those too (P-397). Null where nothing
 * can be added to the filter.
 */
export function itemsNowhere(view: TreeView): string | null {
  const path = itemsAndCondition(view.filter, "location:empty:true");
  if (path === null) return null;
  return `${path}${view.includeArchived ? "&archived=1" : ""}${view.includeDrafts ? "&drafts=1" : ""}`;
}

/** One row of the tree as a page shows it: a place, and how far in it stands. */
export interface TreeRow {
  node: TreeNode;
  depth: number;
  /** Whether what is in it is on show. A site is opened by the page, which fetches it. */
  open: boolean;
  /** Whether it has anything the tree was given to show beneath it. */
  hasChildren: boolean;
}

/**
 * The rows of a tree, top down, each place before what is in it. What is in a place
 * named in `closed` is left out. Sites are given with nothing in them when the tree was
 * asked for without locations: the page shows the inside of a site when it is opened.
 */
export function treeRows(
  nodes: readonly TreeNode[],
  closed: ReadonlySet<string> = new Set(),
  depth = 0,
): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const node of nodes) {
    const open = !closed.has(node.hid);
    rows.push({ node, depth, open, hasChildren: node.children.length > 0 });
    if (open) rows.push(...treeRows(node.children, closed, depth + 1));
  }
  return rows;
}

/** The deepest a row is drawn indented. Beyond it rows stand at the same depth. */
export const DEEPEST_DRAWN = 16;

export function drawnDepth(depth: number): number {
  return Math.max(0, Math.min(depth, DEEPEST_DRAWN));
}

/** A row beneath the tree: items that are in none of its places, and the whole view. */
export interface CountRow {
  key: "unplaced" | "hidden" | "totals";
  label: string;
  count: PlaceCount;
}

/**
 * The rows that make the numbers add up: the items that are nowhere, the items in
 * places the view leaves out when there are any, and the whole view. The roots of the
 * tree and the first two come to the last.
 */
export function countRows(tree: Pick<Tree, "unplaced" | "hidden" | "totals">): CountRow[] {
  const rows: CountRow[] = [
    { key: "unplaced", label: "Nowhere: items with no location", count: tree.unplaced },
  ];
  if (tree.hidden.items > 0 || tree.hidden.component_count > 0) {
    rows.push({
      key: "hidden",
      label: "In places this view leaves out",
      count: tree.hidden,
    });
  }
  rows.push({ key: "totals", label: "All items in view", count: tree.totals });
  return rows;
}

type PlaceSource = RoleContacts["source"];

/**
 * How one thing a place has in force stands: there is none; it is inherited from a level
 * above; it is the place's own and no level above has one; or it is the place's own where
 * a level above has one too, which makes it an override.
 */
export type Standing = "none" | "inherited" | "own" | "override";

export function standingOf(value: {
  source: PlaceSource;
  overrides_hid?: string | null;
}): Standing {
  if (value.source === "none") return "none";
  if (value.source !== "own") return "inherited";
  return value.overrides_hid ? "override" : "own";
}

/**
 * The level of the place that a value of a place's own overrides, from the two paths.
 * The answer names that place by its HID and its path and not by its level. Above a
 * region or a site there are only regions. Above a location there are the locations it
 * is in, whose paths begin with the path of its site; then the site; then regions.
 */
export function overriddenLevel(
  level: Level,
  sitePath: string | null | undefined,
  overridesPath: string,
): Level {
  if (level !== "location" || !sitePath) return "region";
  if (overridesPath === sitePath) return "site";
  return overridesPath.startsWith(sitePath + PATH_SEPARATOR) ? "location" : "region";
}

const SHIP_ADDRESS_FIELDS = [
  "ship_address1",
  "ship_address2",
  "ship_city",
  "ship_state",
  "ship_postal_code",
  "ship_country",
] as const;

/**
 * The change that gives up a place's own shipping address, so that the one of the level
 * above is in force again: the six fields cleared, and for a site and a location the
 * word that deliveries go to the street address taken back. A region has no such word.
 */
export function clearedShipAddress(level: Level): Record<string, null | false> {
  const cleared: Record<string, null | false> = {};
  for (const field of SHIP_ADDRESS_FIELDS) cleared[field] = null;
  if (level !== "region") cleared.ship_same_as_address = false;
  return cleared;
}

/** The field of a form that the note on the shipping address stands above. */
export function shippingNoteField(level: Level): string {
  return level === "region" ? "ship_address1" : "ship_same_as_address";
}

/**
 * What to say of a role nobody is in. A level that said "none here, and do not look
 * further up" is named: the place itself, or the one above it that said so.
 */
export function noContactText(
  role: Pick<RoleContacts, "source" | "source_path" | "stopped">,
): string {
  if (!role.stopped) return "Nobody";
  if (role.source === "own") return "None here, and nothing further up is looked at";
  const where = role.source_path ? ` ${role.source_path}` : "";
  return `None: the ${role.source}${where} says so, and nothing further up is looked at`;
}

/**
 * 0.9.7: the map of a place, from `map_url`, which the server makes of the setting
 * `map_link` and the place's coordinates (P-229): null where there is none, and where it
 * is not an address on the web, which is then not followed.
 */
export function mapLink(url: string | null | undefined): string | null {
  return url && isWebAddress(url) ? url : null;
}

/**
 * An address as lines to read: the street, then the city with its state and code, then
 * the country. 0.9.18: the state and the country by their names, `state_name` and
 * `country_name`, which the server reads from the lists, a blank country beside another
 * field being the United States; the value as it is held where no name comes (P-321).
 */
export function addressLines(address: Partial<ShipAddress> | null | undefined): string[] {
  if (!address) return [];
  const city = [address.city, address.state_name || address.state].filter(Boolean).join(", ");
  return [
    address.address1,
    address.address2,
    [city, address.postal_code].filter(Boolean).join(" "),
    address.country_name || address.country,
  ].filter((line): line is string => Boolean(line));
}

const ADDRESS_FIELDS = ["address1", "address2", "city", "state", "postal_code", "country"] as const;

/** The street address of a site or a location, or its shipping address, as an address. */
export function addressOf(
  place: Readonly<Record<string, unknown>>,
  prefix: "" | "ship_" = "",
): ShipAddress {
  const read = (
    field: (typeof ADDRESS_FIELDS)[number] | "country_name" | "state_name",
  ): string | null => {
    const value = place[`${prefix}${field}`];
    return typeof value === "string" && value !== "" ? value : null;
  };
  return {
    address1: read("address1"),
    address2: read("address2"),
    city: read("city"),
    state: read("state"),
    postal_code: read("postal_code"),
    country: read("country"),
    country_name: read("country_name"),
    state_name: read("state_name"),
  };
}

/** What one place itself says of one role: the contacts it assigns, or that it has none. */
export interface OwnRole {
  role: string;
  label: string;
  /** Its assignments with a contact, by priority. */
  assigned: Assignment[];
  /** The assignment that says "none here, and do not look further up", if there is one. */
  stop: Assignment | null;
}

/**
 * The assignments of one place, by role, in the order of the list of roles. Every active
 * role is there, also with nothing assigned, and so is a role that is no longer active
 * while something is still assigned in it.
 */
export function ownRoles(
  assignments: readonly Assignment[],
  choices: readonly Choice[] | undefined,
): OwnRole[] {
  const roles = new Map<string, OwnRole>();
  for (const choice of choices ?? []) {
    if (choice.list !== CONTACT_ROLE_LIST || !choice.active) continue;
    roles.set(choice.value, { role: choice.value, label: choice.label, assigned: [], stop: null });
  }
  for (const assignment of assignments) {
    let entry = roles.get(assignment.role);
    if (!entry) {
      const known = (choices ?? []).find(
        (choice) => choice.list === CONTACT_ROLE_LIST && choice.value === assignment.role,
      );
      entry = {
        role: assignment.role,
        label: known?.label ?? assignment.role,
        assigned: [],
        stop: null,
      };
      roles.set(assignment.role, entry);
    }
    if (assignment.stop_inheritance && assignment.contact === null) entry.stop = assignment;
    else entry.assigned.push(assignment);
  }
  for (const entry of roles.values()) {
    entry.assigned.sort(
      (one, other) =>
        one.priority - other.priority ||
        (one.contact?.name ?? "").localeCompare(other.contact?.name ?? ""),
    );
  }
  return [...roles.values()];
}

type Offered = Pick<Region, "hid" | "path" | "record_status">;

/** A place a form offers to move into, by its path, and marked where it is a draft (P-208). */
export function placeOption(place: Offered): Option {
  return {
    value: place.hid,
    label: place.record_status === "draft" ? `${place.path} (draft)` : place.path,
  };
}

/**
 * The regions a region may be moved into: every one but itself and the ones within it.
 * The server refuses a region beneath itself all the same.
 */
export function regionsToMoveTo(
  regions: ReadonlyArray<Offered>,
  moving: Pick<Region, "hid" | "path">,
): Option[] {
  return regions
    .filter(
      (region) =>
        region.hid !== moving.hid && !region.path.startsWith(moving.path + PATH_SEPARATOR),
    )
    .map(placeOption);
}

/**
 * The locations of a site that a location may be moved into: every one but itself and
 * the ones within it.
 */
export function locationsToMoveTo(
  locations: ReadonlyArray<Offered>,
  moving: Pick<Location, "hid" | "path">,
): Option[] {
  return locations
    .filter(
      (location) =>
        location.hid !== moving.hid && !location.path.startsWith(moving.path + PATH_SEPARATOR),
    )
    .map(placeOption);
}

/** A contact as one line: the name, then the organization, the address and the number. */
export function contactLine(contact: {
  name: string;
  organization?: string | null;
  email?: string | null;
  phone?: string | null;
}): string {
  return [contact.name, contact.organization, contact.email, contact.phone]
    .filter(Boolean)
    .join(" · ");
}

/** The condition that keeps the locations that are not in use: a draft, or within one. */
export const NOT_IN_USE: FilterNode = { field: "in_use", op: "eq", value: false };

/**
 * The filter that finds a location to plan for, by what was typed, among those that are
 * not in use. Blank text is no search.
 */
export function planSearch(typed: string): FilterNode | null {
  const words = locationSearch(typed);
  return words === null ? null : all(words, NOT_IN_USE);
}

/**
 * The grid of the items planned for a place or for a place beneath it, the drafts too, which
 * the number that leads there counts (P-397).
 */
export function plannedWithin(hid: string): string {
  return `${itemsPath(`planned_location:within:${hid}`)}&drafts=1`;
}

/** The grid of the device groups planned for a place or for a place beneath it, as the items. */
export function plannedGroupsWithin(hid: string): string {
  return `/groups?filter=${encodeURIComponent(`planned_location:within:${hid}`)}&drafts=1`;
}

/** How many items and device groups are planned for a place or beneath it. */
export interface PlannedCount {
  items: number;
  groups: number;
}

/** What is planned, in words: `2 items and 1 device group`. Blank for nothing. */
export function plannedText(planned: PlannedCount): string {
  const parts = [
    planned.items > 0 ? `${planned.items} ${planned.items === 1 ? "item" : "items"}` : "",
    planned.groups > 0
      ? `${planned.groups} ${planned.groups === 1 ? "device group" : "device groups"}`
      : "",
  ].filter(Boolean);
  return parts.join(" and ");
}

/** What making a place active would bring about, as the server answers it. */
export type Opening = Schemas["OpeningOut"];

type OpeningFacts = Pick<
  Opening,
  "moves_now" | "waits_for" | "items" | "device_groups" | "records_changed"
>;

/**
 * What making a draft place active brings about, as the sentences of the question that
 * is asked first, from the server's answer: how many items and how many device groups
 * move in, the two said apart, and how many records are written to. While a place above
 * is not active nothing moves, and it says which place that is.
 *
 * `within` is what is planned for the place and for every place beneath it. Where it is
 * something and nothing moves now, it is planned for a draft place within, and stays: it
 * says nothing is planned only where that is so (P-396). Null is not known.
 */
export function openingText(
  name: string,
  opening: OpeningFacts,
  within: PlannedCount | null,
): string {
  const what = plannedText({ items: opening.items, groups: opening.device_groups });
  const one = opening.items + opening.device_groups === 1;
  const above = opening.waits_for?.path ?? "what it is in";
  if (what === "") {
    const once = `is in use once ${above} is active too.`;
    if (within === null) {
      return opening.moves_now ? `Making ${name} active moves nothing.` : `${name} ${once}`;
    }
    const inside = plannedText(within);
    if (inside === "") {
      return opening.moves_now
        ? `Nothing is planned for ${name}: making it active moves nothing.`
        : `Nothing is planned for ${name}. It ${once}`;
    }
    const [is, stays, itIs] =
      within.items + within.groups === 1 ? ["is", "stays", "it is"] : ["are", "stay", "they are"];
    const planned = `${inside} ${is} planned for a draft place within ${name}, and ${stays} where ${itIs}`;
    return opening.moves_now
      ? `${planned}: making ${name} active moves nothing.`
      : `${planned}. ${name} ${once}`;
  }
  if (!opening.moves_now) {
    return `${what} ${one ? "is" : "are"} planned for ${name}. ${one ? "It moves" : "They move"} in once ${above} is active too: making ${name} active now moves nothing.`;
  }
  const changed =
    opening.records_changed === 1
      ? "1 record is changed, with the move in its history"
      : `${opening.records_changed} records are changed, each with the move in its history`;
  return `Making ${name} active moves ${what} that ${one ? "is" : "are"} planned for it into it. ${changed}; what has no location of its own goes with its group and is not written to.`;
}

/** What is said once a place was made active: what is there now, if anything moved. */
export function openedText(name: string, opening: OpeningFacts): string {
  const what = plannedText({ items: opening.items, groups: opening.device_groups });
  return opening.moves_now && what !== ""
    ? `${name} is active. What was planned for it is there now: ${what}.`
    : `${name} is active.`;
}
