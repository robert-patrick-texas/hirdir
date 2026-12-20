// The columns of the item grid, and which field of the server each one filters and
// sorts by. They are kept apart from the page so that those choices can be tested.

import type { Schemas } from "../../api/client";
import { addressList, managementText, networkLabels } from "../../lib/addresses";
import {
  CONTRACT_STATUSES,
  COUNTED_NOTE,
  countedUnder,
  coveringNumbers,
  coveringStatuses,
  RENEWAL_PENDING_NOTE,
  renewalPending,
} from "../../lib/contracts";
import { inheritedHint, knownAbove, locationHint, ownerSource } from "../../lib/descent";
import { effectiveLabel, effectiveText } from "../../lib/effective";
import type { FilterNode } from "../../lib/filter";
import { formatMac, formatTime, itemName } from "../../lib/format";
import { GROUP_TYPES, groupTypeLabel } from "../../lib/groups";
import {
  CONDITION_LIST,
  HEALTHS,
  healthLabel,
  OBSERVED,
  observedLabel,
  reasonsText,
} from "../../lib/health";
import { registrationStatusText } from "../../lib/hostFollows";
import { hostHint, hostPath, REVIEW_REASONS, reviewsText } from "../../lib/hosting";
import { DISPOSITIONS, WATCHES, watchLabel } from "../../lib/lifecycle";
import { markOf, operatorHint, operatorPath } from "../../lib/operators";
import {
  CATALOG_KINDS,
  choiceFilterOptions,
  choiceLabel,
  RECORD_STATUSES,
} from "../../lib/options";
import type { Option } from "../../lib/patch";
import { nameOf } from "../../lib/places";
import { PLATFORM_LIST, platformText } from "../../lib/platform";
import { MISMATCH_NOTE } from "../../lib/purchases";
import { memberText, stackOf } from "../../lib/stacks";
import {
  OWN_STATE,
  OWN_STATES,
  ownStatesText,
  REGISTRATION_STATUSES,
  registeredWith,
  withOwnState,
} from "../../lib/systems";
import { contractLinks, oneLink, page, systemLinks } from "../../lib/valueLinks";
import type { GridColumn } from "./columns";

type Item = Schemas["ItemOut"];
type Choice = Schemas["ChoiceOut"];

type FromCatalog =
  | "est_value"
  | "support_weight"
  | "annual_support_cost"
  | "end_of_sale"
  | "end_of_sw_support"
  | "end_of_hw_support"
  | "ldos";

const INHERITED: ReadonlyArray<[field: FromCatalog, header: string, shown: boolean]> = [
  // The money is in the management report. In the grid it is there for the asking.
  ["est_value", "Estimated value", false],
  ["support_weight", "Support weight", false],
  ["annual_support_cost", "Annual support cost", false],
  ["end_of_sale", "End of sale", false],
  ["end_of_sw_support", "End of software support", false],
  ["end_of_hw_support", "End of hardware support", false],
  ["ldos", "LDoS", true],
];
const AMOUNTS = ["est_value", "support_weight", "annual_support_cost"];
const DAYS: ReadonlyArray<[field: keyof Item, header: string]> = [
  ["procured_on", "Procured"],
  ["delivered_on", "Delivered"],
  ["in_service_on", "In service"],
  ["warranty_start", "Warranty start"],
  ["warranty_end", "Warranty end"],
];

const MAJOR_OR_MINOR: readonly Option[] = [
  { value: "true", label: "Major" },
  { value: "false", label: "Minor" },
];

/** Which groups an item has what a cell shows through, as a hint of it: none for none. */
function throughGroups(registrations: Item["group_registrations"]): string {
  const names = [...new Set(registrations.map((one) => one.group.name))];
  return names.length > 0 ? `Through ${names.join(", ")}, which it is a member of` : "";
}

/** The types of the groups an item is a current member of, each once. */
function groupTypes(item: Item): string {
  return [...new Set(item.groups.map((group) => groupTypeLabel(group.type)))].join(", ");
}

/**
 * The columns shown from the start, in the order they stand in (P-193): what an item is,
 * how it is and where it is, within a window 1280 pixels wide; then who has it and the
 * rest, to the right. The owner chose this order on 2026-11-17. Every other column
 * follows in the order of the list, hidden until it is asked for in the column chooser,
 * where each person turns any column on and off and the layout is kept.
 */
export const FIRST_IN_VIEW: readonly string[] = [
  "name",
  // 0.9.6: a member of a stack, which has no name of its own, by its stack (P-220).
  "stack",
  "catalog.pid",
  "serial_number",
  "lifecycle_state",
  "health",
  // 0.9.8: like columns in one sequence on every list, the place from the smallest
  // outward and then the people, Operator and Owner (P-253).
  "location.name",
  "site",
  "operator.label",
  "owner.label",
  "catalog.vendor",
  "disposition",
];

// Where an item is, with the two columns beside it, stands before who has it; the
// operator before the owner; the vendor and the disposition after them.
// 0.9.8: what it runs on and what is to be looked at, turned on, stand after the location,
// so that the columns the owner asked to see at 1280 pixels stay in view (P-193, P-250); the
// places stand from the smallest outward, Location, Site, Region, Planned location (P-253).
const PLACE: readonly string[] = [
  "location.name",
  "site",
  "region",
  "planned_location",
  "host.name",
  "review",
];
const AFTER_THE_OWNER: readonly string[] = ["catalog.vendor", "disposition"];

/**
 * The list in the order of FIRST_IN_VIEW for the columns shown from the start. A column
 * that is hidden until asked for keeps its neighbours, so that one turned on stands
 * where it is looked for: the host name beside the name, the item above beside the
 * serial number.
 */
function firstInView(columns: GridColumn<Item>[]): GridColumn<Item>[] {
  const moved = new Set([...PLACE, "operator.label", ...AFTER_THE_OWNER]);
  const named = (ids: readonly string[]) =>
    ids.flatMap((id) => columns.filter((column) => column.id === id));
  const ordered: GridColumn<Item>[] = [];
  for (const column of columns) {
    if (moved.has(column.id)) continue;
    if (column.id === "owner.label") ordered.push(...named([...PLACE, "operator.label"]));
    ordered.push(column);
    if (column.id === "owner_exception_reason") ordered.push(...named(AFTER_THE_OWNER));
  }
  return ordered;
}

/**
 * The columns of the item grid. Most are there to be shown when wanted.
 *
 * The state, the disposition, the intent and the owner are the ones in force: a minor
 * item with none of its own shows those of the item it is in, in the lighter style of an
 * inherited value, and each of these columns filters and sorts by the value in force
 * too, so that a filter keeps the rows whose cell shows what was asked for. The item's
 * own state is `lifecycle_state` in the filter box.
 *
 * Health is shown from the start, as a mark in its colour with its word, and filters and
 * sorts by the health the server works out. The condition and what is observed, the two
 * facts a person sets, are columns to be asked for.
 *
 * The location, the site and the region are those of the location in force: an item
 * with no location of its own is where the item it is in is, or its group, and shows
 * that lighter. The Location column shows the name of the location, which is what the server
 * filters and sorts by, with the whole path as the hint of the cell and in an export;
 * the Region column shows the name of the region the site is in. All three are hidden
 * until asked for, as every column that arrived after the first ones is.
 *
 * An item may be in several groups and have several addresses. The columns that show
 * them are filtered by any of them, and the server does not sort by them.
 */
export function itemColumns(
  choices: readonly Choice[] | undefined,
  states: readonly string[],
): GridColumn<Item>[] {
  const named = (list: readonly string[]): Option[] =>
    list.map((value) => ({ value, label: value }));
  const columns: GridColumn<Item>[] = [
    {
      id: "name",
      header: "Name",
      kind: "text",
      value: itemName,
      link: true,
      width: 190,
      // 0.9.6: it shows the name, or the host name where there is none: an export holds
      // both, so that a file of the list as it first stands has the host name (P-204).
      column: ["name", "hostname"],
    },
    {
      id: "hostname",
      header: "Hostname",
      kind: "text",
      value: (item) => item.hostname,
      hide: true,
    },
    {
      // 0.9.6: the stack it is a member of and its position, "cw07-idf03-acc1 #2", from
      // the groups every row carries (P-220). It is filtered and sorted by the names of
      // its groups, as the Groups column is.
      id: "stack",
      header: "Stack",
      kind: "text",
      field: "group.name",
      sortField: "group.name",
      column: null,
      value: (item) => memberText(item.groups),
      links: (item) =>
        oneLink(memberText(item.groups), page("device_group", stackOf(item.groups)?.group_hid)),
      width: 200,
    },
    {
      // 0.9.8: what it runs on, an item or a stack or a cluster, as a link (P-250). The list
      // finds the items of a host by `host.name`, the name of either; an export writes
      // the item in `host` and the group in `host_group`.
      id: "host.name",
      header: "Runs on",
      kind: "text",
      column: ["host", "host_group"],
      value: (item) => item.host?.name,
      links: (item) => oneLink(item.host?.name, item.host ? hostPath(item.host) : null),
      hint: (item) => (item.host ? hostHint(item.host) : ""),
      hide: true,
      width: 190,
    },
    {
      // 0.9.8: the reasons it is to be looked at, in words (P-249): `review:eq:no_host`,
      // and `review:empty:false` for every item with one.
      id: "review",
      header: "To be looked at",
      kind: "choice",
      value: (item) => reviewsText(item.review),
      choices: REVIEW_REASONS,
      hide: true,
      width: 200,
    },
    {
      id: "catalog.vendor",
      header: "Vendor",
      kind: "text",
      value: (item) => item.catalog?.vendor,
      links: (item) => oneLink(item.catalog?.vendor, page("vendor", item.catalog?.vendor_hid)),
      width: 130,
    },
    {
      id: "catalog.pid",
      header: "PID",
      kind: "text",
      value: (item) => item.catalog?.pid,
      links: (item) => oneLink(item.catalog?.pid, page("catalog_entry", item.catalog?.hid)),
      width: 130,
    },
    {
      id: "catalog.model_name",
      header: "Model",
      kind: "text",
      value: (item) => item.catalog?.model_name,
      links: (item) => oneLink(item.catalog?.model_name, page("catalog_entry", item.catalog?.hid)),
      hide: true,
    },
    {
      id: "serial_number",
      header: "Serial number",
      kind: "text",
      value: (item) => item.serial_number,
      mono: true,
      width: 140,
    },
    {
      id: "asset_tag",
      header: "Asset tag",
      kind: "text",
      value: (item) => item.asset_tag,
      hide: true,
    },
    {
      id: "is_major",
      header: "Major or minor",
      kind: "boolean",
      value: (item) => (item.is_major ? "Major" : "Minor"),
      choices: MAJOR_OR_MINOR,
      hide: true,
      width: 140,
    },
    {
      id: "parent",
      header: "In item",
      kind: "text",
      // The list is filtered by the HID of the item above, not by its name: see the
      // link from an item's page to its minor items. It is sorted by that name.
      field: null,
      sortField: "parent.name",
      value: (item) => (item.parent ? itemName(item.parent) : ""),
      links: (item) =>
        oneLink(item.parent ? itemName(item.parent) : "", page("item", item.parent?.hid)),
      hide: true,
      width: 200,
    },
    {
      id: "position",
      header: "Position",
      kind: "text",
      value: (item) => item.position,
      hide: true,
      width: 110,
    },
    {
      id: "depth",
      header: "Depth",
      kind: "integer",
      value: (item) => String(item.depth),
      numeric: true,
      hide: true,
      width: 90,
    },
    {
      id: "lifecycle_state",
      header: "State",
      kind: "choice",
      field: "effective.lifecycle_state",
      value: (item) => effectiveText(item.effective.lifecycle_state),
      effective: (item) => item.effective.lifecycle_state,
      choices: named(states),
      width: 140,
    },
    {
      id: "disposition",
      header: "Disposition",
      kind: "choice",
      field: "effective.disposition",
      value: (item) => effectiveText(item.effective.disposition),
      effective: (item) => item.effective.disposition,
      choices: named(DISPOSITIONS),
      width: 130,
    },
    {
      id: "expected_online",
      header: "Expected online",
      kind: "boolean",
      field: "effective.expected_online",
      value: (item) => effectiveText(item.effective.expected_online),
      effective: (item) => item.effective.expected_online,
      // In the column chooser: where each item is says more in a list of them (P-193).
      hide: true,
      width: 140,
    },
    {
      // 0.9.27: how a monitor watches it while it is expected online: its own, never of the
      // item it is in (P-389).
      id: "watch",
      header: "Watch",
      kind: "choice",
      value: (item) => watchLabel(item.watch),
      choices: WATCHES,
      hide: true,
      width: 110,
    },
    {
      // Worked out by the server from the condition, what is observed and the intent.
      id: "health",
      header: "Health",
      kind: "choice",
      value: (item) => healthLabel(item.health.value),
      mark: (item) => item.health.value,
      hint: (item) => reasonsText(item.health),
      choices: HEALTHS,
      width: 120,
    },
    {
      id: "condition",
      header: "Condition",
      kind: "choice",
      value: (item) => choiceLabel(choices, CONDITION_LIST, item.condition),
      choices: choiceFilterOptions(choices, CONDITION_LIST),
      hide: true,
      width: 130,
    },
    {
      id: "observed_status",
      header: "Observed status",
      kind: "choice",
      value: (item) => observedLabel(item.observed_status),
      choices: OBSERVED,
      hide: true,
      width: 150,
    },
    {
      id: "observed_at",
      header: "Observed at",
      kind: "timestamp",
      value: (item) => formatTime(item.observed_at),
      hide: true,
    },
    {
      // 0.9.20: the hardware a tool saw, beside what the record says (P-336): whether it
      // is another, as the server works it out, and each as it was seen.
      id: "hardware_differs",
      header: "Other hardware seen",
      kind: "boolean",
      value: (item) => (item.hardware_differs === null ? "" : item.hardware_differs ? "Yes" : "No"),
      hide: true,
      width: 190,
    },
    {
      id: "observed_vendor",
      header: "Vendor seen",
      kind: "text",
      value: (item) => item.observed_vendor,
      hide: true,
    },
    {
      id: "observed_pid",
      header: "PID seen",
      kind: "text",
      value: (item) => item.observed_pid,
      links: (item) => oneLink(item.observed_pid, page("catalog_entry", item.observed_model?.hid)),
      hide: true,
    },
    {
      id: "observed_serial_number",
      header: "Serial number seen",
      kind: "text",
      value: (item) => item.observed_serial_number,
      mono: true,
      hide: true,
    },
    {
      id: "hardware_observed_at",
      header: "Hardware seen at",
      kind: "timestamp",
      value: (item) => formatTime(item.hardware_observed_at),
      hide: true,
    },
    {
      id: "state_reason",
      header: "State reason",
      kind: "choice",
      value: (item) => choiceLabel(choices, "state_reason", item.state_reason),
      choices: choiceFilterOptions(choices, "state_reason"),
      hide: true,
    },
    {
      id: "state_changed_at",
      header: "State changed",
      kind: "timestamp",
      value: (item) => formatTime(item.state_changed_at),
      hide: true,
    },
    {
      // `owner.label` is the label of the owner in force, which is what the cell shows:
      // the item's own, or that of the item it is in or of its group, which shows
      // lighter, with the record it came from in the hint.
      id: "owner.label",
      header: "Owner",
      kind: "text",
      value: (item) => effectiveLabel(item.effective.owner_hid),
      links: (item) =>
        oneLink(
          effectiveLabel(item.effective.owner_hid),
          page("owner", item.effective.owner_hid.value),
        ),
      effective: (item) => item.effective.owner_hid,
      hint: (item) => inheritedHint(ownerSource(item.effective.owner_hid, knownAbove(item))),
      width: 170,
    },
    {
      // The operator in force: the label of who of the team looks after the item, its
      // own or the one it has from the item it is in, from its group or from where it
      // is. `operator.label` is what the list filters and sorts by. The cell is the mark
      // of that operator: the label, a dot in its colour, and "open" when nobody is
      // behind it; the person and where it came from are the hint.
      // It is shown from the start, after the owner.
      id: "operator.label",
      header: "Operator",
      kind: "text",
      column: "operator",
      value: (item) => effectiveLabel(item.effective.operator_hid),
      effective: (item) => item.effective.operator_hid,
      hint: (item) => operatorHint(item.effective.operator_hid),
      chip: (item) => {
        const mark = markOf(item.effective.operator_hid);
        return (
          mark && {
            colour: mark.colour,
            path: operatorPath(mark.hid),
            ...(mark.open ? { note: "open" } : {}),
          }
        );
      },
      width: 180,
    },
    {
      // True for an item whose owner in force is outside the operations team.
      id: "owner_exception",
      header: "Outside the team",
      kind: "boolean",
      value: (item) => (item.owner_exception ? "Yes" : "No"),
      hide: true,
      width: 190,
    },
    {
      // The reason of that owner, which is the owner's own: an item holds none.
      id: "owner_exception_reason",
      header: "Reason for the exception",
      kind: "text",
      value: (item) => item.owner_exception_reason,
      hide: true,
      width: 240,
    },
    {
      // The location in force, by its name: `location.name` is what the list filters and
      // sorts by. An export writes the whole path, in the column `location`.
      id: "location.name",
      header: "Location",
      kind: "text",
      column: "location",
      value: (item) => nameOf(item.effective.location_hid.label),
      links: (item) =>
        oneLink(
          nameOf(item.effective.location_hid.label),
          page("location", item.effective.location_hid.value),
        ),
      effective: (item) => item.effective.location_hid,
      hint: (item) => locationHint(item.effective.location_hid),
      // Shown from the start, with the site: a list of items says where each is (P-193).
      width: 170,
    },
    {
      // Where the item is going: a place that is not in use yet, by its own plan or by
      // that of the item or the group it is in, which shows lighter. The cell shows the
      // name of that location, with its path and where it came from as the hint. The
      // list filters and sorts by that name, `planned_location.name`; what is planned
      // for a place and all within it is found with `planned_location:within:<place>` in
      // the filter box.
      id: "planned_location",
      header: "Planned location",
      kind: "text",
      field: "planned_location.name",
      sortField: "planned_location.name",
      value: (item) => nameOf(item.effective.planned_location_hid.label),
      links: (item) =>
        oneLink(
          nameOf(item.effective.planned_location_hid.label),
          page("location", item.effective.planned_location_hid.value),
        ),
      effective: (item) => item.effective.planned_location_hid,
      hint: (item) => locationHint(item.effective.planned_location_hid),
      hide: true,
      width: 200,
    },
    {
      // The site of the location in force.
      id: "site",
      header: "Site",
      kind: "text",
      value: (item) => item.effective.location_hid.site,
      links: (item) =>
        oneLink(
          item.effective.location_hid.site,
          page("site", item.effective.location_hid.site_hid),
        ),
      effective: (item) => item.effective.location_hid,
      width: 120,
    },
    {
      // The region that site is in, by its name: what `region` filters, sorts and exports.
      id: "region",
      header: "Region",
      kind: "text",
      value: (item) => item.effective.location_hid.region,
      links: (item) =>
        oneLink(
          item.effective.location_hid.region,
          page("region", item.effective.location_hid.region_hid),
        ),
      effective: (item) => item.effective.location_hid,
      hide: true,
      width: 150,
    },
    {
      id: "group.name",
      header: "Groups",
      kind: "text",
      sortField: "group.name",
      column: null,
      value: (item) => item.groups.map((group) => group.name).join(", "),
      links: (item) =>
        item.groups.map((group) => ({
          text: group.name,
          path: page("device_group", group.group_hid),
        })),
      hide: true,
      width: 200,
    },
    {
      id: "group.type",
      header: "Group types",
      kind: "choice",
      sortField: "group.type",
      column: null,
      value: groupTypes,
      choices: GROUP_TYPES,
      hide: true,
      width: 150,
    },
    {
      // The primary one of each family, IPv4 then IPv6. They are found through the
      // Addresses column, which filters by every address an item has: a filter here
      // would keep rows that show another. An export writes one column for each family.
      id: "mgmt_address",
      header: "Management address",
      kind: "address",
      field: null,
      sortField: "mgmt_address",
      column: ["mgmt_ipv4", "mgmt_ipv6"],
      value: (item) => managementText(item.addresses),
      mono: true,
      hide: true,
      width: 240,
    },
    {
      id: "address",
      header: "Addresses",
      kind: "address",
      sortField: "address",
      column: null,
      value: (item) => addressList(item.addresses),
      mono: true,
      hide: true,
      width: 240,
    },
    {
      id: "network.label",
      header: "Networks",
      kind: "text",
      sortField: "network.label",
      column: null,
      value: (item) => networkLabels(item.addresses).join(", "),
      hide: true,
      width: 140,
    },
    { id: "tags", header: "Tags", kind: "tags", value: (item) => item.tags.join(", "), width: 160 },
    ...INHERITED.map(
      ([field, header, shown]): GridColumn<Item> => ({
        id: `effective.${field}`,
        header,
        kind: AMOUNTS.includes(field) ? "number" : "date",
        value: (item) => effectiveText(item.effective[field]),
        effective: (item) => item.effective[field],
        numeric: AMOUNTS.includes(field),
        hide: !shown,
        width: 150,
      }),
    ),
    {
      // Not to be renewed: its own word, or its model's, shown lighter (D-182). A renewal
      // leaves such an item behind, and with no cover it is no gap.
      id: "effective.do_not_renew",
      header: "Not to be renewed",
      kind: "boolean",
      column: "do_not_renew",
      value: (item) => effectiveText(item.effective.do_not_renew),
      effective: (item) => item.effective.do_not_renew,
      choices: [
        { value: "true", label: "Not to be renewed" },
        { value: "false", label: "Renewed as usual" },
      ],
      hide: true,
      width: 160,
    },
    {
      // A contract covers it today. Worked out by the server when the item is read.
      id: "covered",
      header: "Covered",
      kind: "boolean",
      value: (item) => (item.covered ? "Yes" : "No"),
      // Under a contract whose renewal is late, support goes through the account manager.
      hint: (item) => (renewalPending(item.coverage) ? RENEWAL_PENDING_NOTE : ""),
      choices: [
        { value: "true", label: "Covered: a contract covers it today" },
        { value: "false", label: "Not covered" },
      ],
      hide: true,
      width: 120,
    },
    {
      // The last day its cover runs to. Blank when a coverage names no end, and when
      // there is none.
      id: "covered_until",
      header: "Covered until",
      kind: "date",
      value: (item) => item.covered_until,
      hide: true,
      width: 150,
    },
    {
      // The contracts that cover it today, by their numbers: found by any of them, and
      // sorted by the first. An export writes them in the column `contracts`.
      id: "contract.number",
      header: "Contracts",
      kind: "text",
      value: (item) => coveringNumbers(item.coverage),
      links: (item) =>
        contractLinks(item.coverage.filter((one) => one.in_force).map((one) => one.contract)),
      hide: true,
      width: 180,
    },
    {
      // For an item that is out of service, the contracts that still count it, by their
      // numbers: those that cover it past today, and those whose coverage of it was
      // ended because it left while their term still runs. The list to send the vendor.
      // Found by any of them and sorted by the first, as Contracts is; an export writes
      // them in the column `out_of_service_contracts`.
      id: "out_of_service_contract.number",
      header: "Still counted under",
      kind: "text",
      value: countedUnder,
      links: (item) => contractLinks(item.out_of_service_contracts),
      hint: (item) => (item.out_of_service_contracts.length > 0 ? COUNTED_NOTE : ""),
      hide: true,
      width: 190,
    },
    {
      // How many contracts cover it today. More than one is worth a look before a
      // renewal: two contracts for one device are usually one too many.
      id: "contract_count",
      header: "Contracts covering it",
      kind: "integer",
      value: (item) => String(item.contract_count),
      numeric: true,
      hide: true,
      width: 170,
    },
    {
      // The status of a contract that covers it today: Renewal pending where the term
      // has ended and the renewal is in procurement. Found by any of them.
      id: "contract.status",
      header: "Contract status",
      kind: "choice",
      column: null,
      value: (item) => coveringStatuses(item.coverage),
      hint: (item) => (renewalPending(item.coverage) ? RENEWAL_PENDING_NOTE : ""),
      choices: CONTRACT_STATUSES,
      hide: true,
      width: 160,
    },
    {
      // The external systems that know it, by their names: those it is registered with
      // itself, and those a stack or a cluster it is a member of is registered with.
      // Found by any of them, a registration that is removed not counting. No export
      // has the column.
      id: "registration.system",
      header: "Registered with",
      kind: "text",
      column: null,
      value: (item) => registeredWith(item.registrations, item.group_registrations),
      links: (item) => systemLinks([...item.registrations, ...item.group_registrations]),
      hint: (item) =>
        item.group_registrations.some((one) => one.status !== "removed")
          ? throughGroups(item.group_registrations)
          : "",
      hide: true,
      width: 180,
    },
    {
      // 0.9.20: how far each of those systems has it: Pending until it takes it (P-341). A
      // filter of both columns is about one registration (P-350).
      id: "registration.status",
      header: "Registration status",
      kind: "choice",
      column: null,
      value: (item) => registrationStatusText([...item.registrations, ...item.group_registrations]),
      choices: REGISTRATION_STATUSES,
      hide: true,
      width: 240,
    },
    {
      // 0.9.27: the state that people set in each of those systems, where it gives one. A
      // filter of it and of Registered with is about one registration too (P-389).
      id: "registration.own_admin_state",
      header: OWN_STATE,
      kind: "choice",
      column: null,
      value: (item) => ownStatesText([...item.registrations, ...item.group_registrations]),
      hint: (item) => throughGroups(withOwnState(item.group_registrations)),
      choices: OWN_STATES,
      hide: true,
      width: 220,
    },
    {
      // The line of a purchase request it arrived on, shown by the name of the line,
      // as an export writes it. The list knows the line by its HID: that is what the
      // column is filtered and sorted by.
      id: "purchase_line_hid",
      header: "Purchase line",
      kind: "reference",
      value: (item) => item.purchase_line?.name,
      links: (item) =>
        oneLink(
          item.purchase_line?.name,
          page("purchase_request", item.purchase_line?.request_hid),
        ),
      hint: (item) => (item.purchase_line ? `The line with the HID ${item.purchase_line.hid}` : ""),
      hide: true,
      width: 160,
    },
    {
      // On a line of another model than its own, which 0.6.0 let in: to be put right,
      // by giving it the line's model or by naming the line it arrived on.
      id: "purchase_line_mismatch",
      header: "Of another model than its line",
      kind: "boolean",
      value: (item) => (item.purchase_line_mismatch ? "Yes" : ""),
      hint: (item) => (item.purchase_line_mismatch ? MISMATCH_NOTE : ""),
      choices: [
        { value: "true", label: "On a line of another model: to be put right" },
        { value: "false", label: "Not so" },
      ],
      hide: true,
      width: 230,
    },
    {
      id: "catalog.kind",
      header: "Kind",
      kind: "choice",
      value: (item) => CATALOG_KINDS.find((kind) => kind.value === item.catalog?.kind)?.label,
      choices: CATALOG_KINDS,
      hide: true,
    },
    {
      id: "catalog.type",
      header: "Type",
      kind: "choice",
      value: (item) => choiceLabel(choices, "catalog_type", item.catalog?.type),
      choices: choiceFilterOptions(choices, "catalog_type"),
      hide: true,
    },
    {
      id: "catalog.function",
      header: "Function",
      kind: "choice",
      value: (item) => choiceLabel(choices, "catalog_function", item.catalog?.function),
      choices: choiceFilterOptions(choices, "catalog_function"),
      hide: true,
    },
    {
      // 0.9.30: the platform in force, its own or its model's, shown lighter where it is
      // its model's; filtered and sorted as it is in force (P-393).
      id: "effective.platform",
      header: "Platform",
      kind: "choice",
      column: "platform",
      value: (item) => platformText(choices, item.effective.platform),
      effective: (item) => item.effective.platform,
      choices: choiceFilterOptions(choices, PLATFORM_LIST),
      hide: true,
      width: 170,
    },
    {
      id: "mac_address",
      header: "MAC address",
      kind: "mac",
      value: (item) => formatMac(item.mac_address),
      mono: true,
      hide: true,
    },
    { id: "fqdn", header: "FQDN", kind: "text", value: (item) => item.fqdn, hide: true },
    {
      id: "quantity",
      header: "Quantity",
      kind: "integer",
      value: (item) => String(item.quantity),
      numeric: true,
      hide: true,
    },
    ...DAYS.map(
      ([field, header]): GridColumn<Item> => ({
        id: field,
        header,
        kind: "date",
        value: (item) => item[field] as string | null,
        hide: true,
      }),
    ),
    {
      id: "description",
      header: "Description",
      kind: "text",
      value: (item) => item.description,
      hide: true,
    },
    {
      id: "comments",
      header: "Comments",
      kind: "text",
      value: (item) => item.comments,
      hide: true,
    },
    {
      id: "record_status",
      header: "Record status",
      kind: "choice",
      value: (item) => RECORD_STATUSES.find((status) => status.value === item.record_status)?.label,
      choices: RECORD_STATUSES,
      hide: true,
    },
    {
      id: "updated_at",
      header: "Changed",
      kind: "timestamp",
      value: (item) => formatTime(item.updated_at),
      hide: true,
    },
    {
      id: "created_at",
      header: "Created",
      kind: "timestamp",
      value: (item) => formatTime(item.created_at),
      hide: true,
    },
    {
      id: "hid",
      header: "HID",
      kind: "reference",
      value: (item) => item.hid,
      mono: true,
      hide: true,
    },
  ];
  return firstInView(columns);
}

/**
 * What leaves minor items out of the item grid. The team mostly works with lists of
 * major items, so this is part of every filter the grid sends until Show minor items
 * is turned on.
 */
export const MAJOR_ITEMS: FilterNode = { field: "is_major", op: "eq", value: true };

/**
 * An item that a list shows greyed: a draft, a retired record, or one in Archived. The
 * state is the one in force: a module of an archived chassis is archived with it.
 */
export function itemIsDimmed(item: Item): boolean {
  return item.record_status !== "active" || item.effective.lifecycle_state.value === "Archived";
}
