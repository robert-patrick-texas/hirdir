import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { type ApiError, api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { Addresses, ManagementAddresses } from "../components/Addresses";
import { BringBackElsewhere, refusedForItsPlace } from "../components/BringBack";
import { ConnectedCircuits } from "../components/CircuitConnections";
import { Unsaved } from "../components/Closing";
import { ConfirmButton } from "../components/ConfirmButton";
import { Created, useGoToMade } from "../components/Created";
import {
  FromAbove,
  InheritedFrom,
  MembersOfTheirOwn,
  OwnerNote,
  PlaceNote,
} from "../components/Descent";
import { CheckField, SelectField, TextField } from "../components/Field";
import { FormFields } from "../components/FormFields";
import type { GridColumn } from "../components/grid/columns";
import { DataGrid, type GridAction } from "../components/grid/DataGrid";
import { HealthWithReasons, Observation, ObservedText } from "../components/Health";
import { WhatRunsOnIt } from "../components/Hosted";
import { LEAVING_FIELDS, WhatBecomesOfIt } from "../components/LeaveStack";
import { MemberPicker } from "../components/MemberPicker";
import { MembersSeen } from "../components/ObservedHardware";
import { Operator, OperatorNote } from "../components/Operator";
import { Pager } from "../components/Pager";
import { Notice, Problem } from "../components/Problem";
import { ChangedMeanwhile, EditForm, useOpenedIntoView } from "../components/RecordForm";
import { RegisterGroups, tooManyGroups } from "../components/RegisterGroups";
import { Registrations, StatesInTools } from "../components/Registrations";
import {
  DeleteRecord,
  useDeletedNote,
  useHostedQuestion,
  useTickedRemoval,
} from "../components/Removal";
import { ReplaceMember } from "../components/ReplaceItem";
import { FormRow } from "../components/RowForm";
import { SortTh } from "../components/SortTh";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import { ValueLink } from "../components/ValueLink";
import { WhyEachValue } from "../components/WhyEachValue";
import { addressList, managementText, networkLabels } from "../lib/addresses";
import {
  aboveGroup,
  descentHint,
  inheritedHint,
  isFromAbove,
  locationHint,
  type Named,
  ownerSource,
} from "../lib/descent";
import { effectiveLabel } from "../lib/effective";
import { itemsPath } from "../lib/filter";
import { formatTime, itemName, plural, today } from "../lib/format";
import { queryBody } from "../lib/gridQuery";
import {
  buildMembers,
  type DeviceGroup,
  defaultRole,
  GROUP_TYPES,
  GROUP_WORDS,
  groupTypeLabel,
  MANAGED_AS,
  MASTER,
  type Member,
  type MemberAdd,
  managedAsText,
  memberSpecs,
  ownerDisputed,
  type PendingMember,
  roleLabel,
  rolesOf,
  serialSourceText,
  stackProblem,
  takesTheMark,
} from "../lib/groups";
import { CONDITION_LIST, healthLabel, OBSERVED, observedLabel, reasonsText } from "../lib/health";
import {
  type Action,
  useAction,
  useHeld,
  useLoad,
  useReloadOn,
  useRemoved,
  useTaken,
  useTitle,
} from "../lib/hooks";
import { registrationStatusText } from "../lib/hostFollows";
import { GROUP_REVIEW_REASONS, reviewsText } from "../lib/hosting";
import { keepKeyboardAt } from "../lib/keyboard";
import {
  useChoices,
  useGroupOptions,
  useOwnerOptions,
  useRules,
  useTags,
  withCurrent,
} from "../lib/lists";
import { seenAtMember } from "../lib/observedHardware";
import { markOf, operatorHint, operatorOptionLabel, operatorPath } from "../lib/operators";
import { choiceLabel, optionLabel, RECORD_STATUSES, SETTABLE_STATUSES } from "../lib/options";
import { ownerOption } from "../lib/owners";
import {
  buildCreate,
  type FieldSpec,
  type FormValue,
  type FormValues,
  formOf,
  type Option,
  touched,
} from "../lib/patch";
import { pickLabel } from "../lib/pick";
import { nameOf, placePath } from "../lib/places";
import { fieldErrors } from "../lib/problems";
import { allows } from "../lib/roles";
import { useSaid } from "../lib/said";
import {
  joinedText,
  type LeavingBody,
  leavingText,
  MEMBER_FIELDS,
  refusedRows,
  type SaidPart,
  saidWords,
} from "../lib/stacks";
import {
  OWN_STATE,
  OWN_STATES,
  ownStatesText,
  REGISTRATION_STATUSES,
  registeredWith,
} from "../lib/systems";
import { MEMBERS_SORT } from "../lib/tableSorts";
import { useServerSort } from "../lib/useServerSort";
import { oneLink, page, systemLinks } from "../lib/valueLinks";
import {
  DRAFTS_LEFT_OUT,
  LOADING,
  retireWhat,
  SHOW_DRAFTS,
  SHOW_RETIRED,
  saved,
} from "../lib/words";

const MEMBERS_PAGE = 100;

/** What the page says of a change, with the record it names as a link (P-218). */
/** What a page that made this group said, as it was reached (P-243). */
function madeNote(state: unknown): string {
  if (typeof state !== "object" || state === null || !("made" in state)) return "";
  const { made } = state as { made: unknown };
  return typeof made === "string" ? made : "";
}

interface Said {
  text: string;
  link?: { to: string; text: string };
  /** 0.9.8: the words in parts, records among them as links (P-242). */
  parts?: SaidPart[];
}

function groupPath(hid: string): string {
  return `/groups/${encodeURIComponent(hid)}`;
}

function itemPath(hid: string): string {
  return `/items/${encodeURIComponent(hid)}`;
}

function Dash() {
  return <span className="muted">—</span>;
}

/**
 * The columns of the grid of device groups. The serial number, the two masters, the
 * number of members and the health are read from the members as the list is asked for,
 * and the server does not sort by them. A stack answers to the serial number of any of
 * its current members, so that is what the Serial number column filters by. The health
 * of a group is shown and not yet filtered by.
 */
const COLUMNS: GridColumn<DeviceGroup>[] = [
  {
    id: "name",
    header: "Name",
    kind: "text",
    value: (group) => group.name,
    link: true,
    width: 220,
  },
  {
    id: "type",
    header: "Type",
    kind: "choice",
    value: (group) => groupTypeLabel(group.type),
    choices: GROUP_TYPES,
    width: 160,
  },
  {
    id: "hostname",
    header: "Hostname",
    kind: "text",
    value: (group) => group.hostname,
    width: 180,
  },
  { id: "fqdn", header: "FQDN", kind: "text", value: (group) => group.fqdn, hide: true },
  {
    // For a stack: the serial number of the master that is seen, or else of the one
    // intended. The filter finds a stack by the serial number of any current member.
    id: "serial_number",
    header: "Serial number",
    kind: "text",
    field: "member.serial_number",
    sortField: "serial_number",
    value: (group) => group.serial_number,
    hint: (group) =>
      group.serial_source ? `The serial number is ${serialSourceText(group.serial_source)}` : "",
    mono: true,
    width: 150,
  },
  {
    id: "health",
    header: "Health",
    kind: "choice",
    field: null,
    sortField: "health",
    value: (group) => healthLabel(group.health?.value),
    mark: (group) => group.health?.value,
    hint: (group) => reasonsText(group.health),
    width: 130,
  },
  {
    id: "master",
    header: "Intended master",
    kind: "text",
    field: null,
    sortField: "master.name",
    column: null,
    value: (group) => (group.master ? itemName(group.master) : ""),
    links: (group) =>
      oneLink(group.master ? itemName(group.master) : "", page("item", group.master?.hid)),
    hide: true,
    width: 180,
  },
  {
    id: "observed_master",
    header: "Master seen",
    kind: "text",
    field: null,
    sortField: "observed_master.name",
    column: null,
    value: (group) => (group.observed_master ? itemName(group.observed_master) : ""),
    links: (group) =>
      oneLink(
        group.observed_master ? itemName(group.observed_master) : "",
        page("item", group.observed_master?.hid),
      ),
    hint: (group) =>
      group.master_as_intended === false ? "Not the intended master, which is no fault" : "",
    hide: true,
    width: 180,
  },
  {
    id: "member_count",
    header: "Members",
    kind: "integer",
    field: null,
    sortField: "member_count",
    column: "members",
    value: (group) => String(group.member_count),
    numeric: true,
    width: 110,
  },
  {
    id: "expected_members",
    header: "Expected members",
    kind: "integer",
    value: (group) => (group.expected_members === null ? "" : String(group.expected_members)),
    numeric: true,
    hide: true,
    width: 160,
  },
  {
    // 0.9.20: the members that were seen of a stack are not those on record (P-336).
    id: "members_differ",
    header: "Other members seen",
    kind: "boolean",
    column: null,
    value: (group) =>
      group.members_differ === null ? "" : group.members_differ.length > 0 ? "Yes" : "No",
    hide: true,
    width: 190,
  },
  {
    id: "observed_status",
    header: "Observed status",
    kind: "choice",
    value: (group) => observedLabel(group.observed_status),
    choices: OBSERVED,
    hide: true,
    width: 150,
  },
  {
    id: "observed_at",
    header: "Observed at",
    kind: "timestamp",
    value: (group) => formatTime(group.observed_at),
    hide: true,
  },
  {
    // A cluster only: what it is on the network, and so how many managed nodes.
    id: "managed_as",
    header: "Managed as",
    kind: "choice",
    value: (group) => managedAsText(group.managed_as),
    choices: MANAGED_AS.map((way) => ({ value: way.value, label: way.nodes })),
    hide: true,
    width: 220,
  },
  {
    id: "parent.name",
    header: "In group",
    kind: "text",
    value: (group) => group.parent?.name,
    links: (group) => oneLink(group.parent?.name, page("device_group", group.parent?.hid)),
    width: 170,
  },
  {
    // The location in force of a group that is in one place, by its name: its own, or
    // that of the group it is nested in, which shows lighter. It is what the list
    // filters and sorts by. The whole path is the hint of the cell, with where it came
    // from, and an export writes the path.
    id: "location.name",
    header: "Location",
    kind: "text",
    column: "location",
    value: (group) => nameOf(group.effective.location_hid.label),
    links: (group) =>
      oneLink(
        nameOf(group.effective.location_hid.label),
        page("location", group.effective.location_hid.value),
      ),
    effective: (group) => group.effective.location_hid,
    hint: (group) => locationHint(group.effective.location_hid),
    hide: true,
    width: 200,
  },
  {
    id: "site",
    header: "Site",
    kind: "text",
    column: null,
    value: (group) => group.effective.location_hid.site,
    links: (group) =>
      oneLink(
        group.effective.location_hid.site,
        page("site", group.effective.location_hid.site_hid),
      ),
    effective: (group) => group.effective.location_hid,
    hide: true,
    width: 150,
  },
  {
    // The region the site is in, by its name. A file of groups has no such column.
    id: "region",
    header: "Region",
    kind: "text",
    column: null,
    value: (group) => group.effective.location_hid.region,
    links: (group) =>
      oneLink(
        group.effective.location_hid.region,
        page("region", group.effective.location_hid.region_hid),
      ),
    effective: (group) => group.effective.location_hid,
    hide: true,
    width: 150,
  },
  {
    // Where the group is going: a place that is not in use yet, by its own plan or by
    // that of the group it is nested in. The list filters and sorts by the name of the
    // place, `planned_location.name`; what is planned for a place and all within it is
    // found with `planned_location:within:<place>` in the filter box.
    id: "planned_location",
    header: "Planned location",
    kind: "text",
    field: "planned_location.name",
    sortField: "planned_location.name",
    value: (group) => nameOf(group.effective.planned_location_hid.label),
    links: (group) =>
      oneLink(
        nameOf(group.effective.planned_location_hid.label),
        page("location", group.effective.planned_location_hid.value),
      ),
    effective: (group) => group.effective.planned_location_hid,
    hint: (group) => locationHint(group.effective.planned_location_hid),
    hide: true,
    width: 200,
  },
  {
    // 0.9.20: the reasons it is to be looked at, in words, as the item list has them
    // (P-350): `review:empty:false` for every group with one.
    id: "review",
    header: "To be looked at",
    kind: "choice",
    value: (group) => reviewsText(group.review),
    choices: GROUP_REVIEW_REASONS,
    hide: true,
    width: 200,
  },
  {
    // The operator in force of the group, by its label: its own, or the one it has from
    // the group it is nested in, which shows lighter. It is what the list of groups
    // filters and sorts by, so that the cell, the filter and the sort agree. The cell is
    // the mark of that operator; the person and where it came from are the hint.
    id: "operator.label",
    header: "Operator",
    kind: "text",
    column: "operator",
    value: (group) => effectiveLabel(group.effective.operator_hid),
    effective: (group) => group.effective.operator_hid,
    hint: (group) => operatorHint(group.effective.operator_hid),
    chip: (group) => {
      const mark = markOf(group.effective.operator_hid);
      return (
        mark && {
          colour: mark.colour,
          path: operatorPath(mark.hid),
          ...(mark.open ? { note: "open" } : {}),
        }
      );
    },
    hide: true,
    width: 180,
  },
  {
    // The owner in force: the group's own, or that of the group it is nested in, which
    // shows lighter. It is what the list filters and sorts by.
    id: "owner.label",
    header: "Owner",
    kind: "text",
    value: (group) => effectiveLabel(group.effective.owner_hid),
    links: (group) =>
      oneLink(
        effectiveLabel(group.effective.owner_hid),
        page("owner", group.effective.owner_hid.value),
      ),
    effective: (group) => group.effective.owner_hid,
    hint: (group) => inheritedHint(ownerSource(group.effective.owner_hid, groupAbove(group))),
    width: 170,
  },
  {
    // True for a group whose owner is outside the operations team. A file of groups
    // has no such column.
    id: "owner_exception",
    header: "Outside the team",
    kind: "boolean",
    column: null,
    value: (group) => (group.owner_exception ? "Yes" : "No"),
    hide: true,
    width: 160,
  },
  { id: "tags", header: "Tags", kind: "tags", value: (group) => group.tags.join(", "), width: 160 },
  {
    // The primary one of each family. An export writes a column for each.
    id: "mgmt_address",
    header: "Management address",
    kind: "address",
    field: null,
    sortField: "mgmt_address",
    column: ["mgmt_ipv4", "mgmt_ipv6"],
    value: (group) => managementText(group.addresses),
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
    value: (group) => addressList(group.addresses),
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
    value: (group) => networkLabels(group.addresses).join(", "),
    hide: true,
    width: 140,
  },
  {
    // The external systems the group is registered with, as one device, by their names:
    // found by any of them, a registration that is removed not counting.
    id: "registration.system",
    header: "Registered with",
    kind: "text",
    column: null,
    value: (group) => registeredWith(group.registrations),
    links: (group) => systemLinks(group.registrations),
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
    value: (group) => registrationStatusText(group.registrations),
    choices: REGISTRATION_STATUSES,
    hide: true,
    width: 240,
  },
  {
    // 0.9.27: the state that people set in each of those systems, where it gives one (P-389).
    id: "registration.own_admin_state",
    header: OWN_STATE,
    kind: "choice",
    column: null,
    value: (group) => ownStatesText(group.registrations),
    choices: OWN_STATES,
    hide: true,
    width: 220,
  },
  {
    id: "record_status",
    header: "Record status",
    kind: "choice",
    value: (group) => optionLabel(RECORD_STATUSES, group.record_status),
    choices: RECORD_STATUSES,
    hide: true,
  },
  {
    id: "updated_at",
    header: "Changed",
    kind: "timestamp",
    value: (group) => formatTime(group.updated_at),
    hide: true,
  },
  {
    id: "hid",
    header: "HID",
    kind: "reference",
    value: (group) => group.hid,
    mono: true,
    hide: true,
  },
];

/** Groups: stacks, clusters, controller domains and other sets of items, in the grid. */
export function DeviceGroups() {
  useTitle("Groups");
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  // 0.9.23: a link may ask for the retired and the drafts too, as that to what a system
  // does not report (P-359).
  const withArchived = params.get("archived") === "1";
  const withDrafts = params.get("drafts") === "1";
  const [adding, setAdding] = useState(false);
  // 0.9.7: the rows ticked retired, and deleted by an Admin (P-227, P-228).
  const removal = useTickedRemoval<DeviceGroup>("device_group");
  // What a deletion on a group's page said, as it came back to the list.
  const deletedNote = useDeletedNote();
  // 0.9.20: the rows ticked to be registered with external systems, or taken from them.
  // The panel acts on the rows as they are ticked while it is open.
  const [registering, setRegistering] = useState(false);
  const [ticked, setTicked] = useState<DeviceGroup[]>([]);
  const [reloads, setReloads] = useState(0);
  const reloadKey = reloads + removal.turn;
  // Its panel closed, the keyboard is put on the heading of the page, above the list.
  const heading = useRef<HTMLHeadingElement>(null);
  const mayEdit = allows(user.role, "inventory");
  const register: GridAction<DeviceGroup> = {
    label: "External systems",
    rowsOnly: true,
    tooMany: tooManyGroups,
    run: () => setRegistering(true),
  };

  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        Groups
      </h1>
      <Notice text={deletedNote} />
      {removal.shown}
      {registering && (
        <RegisterGroups
          rows={ticked}
          onDone={() => {
            setRegistering(false);
            setReloads((count) => count + 1);
            heading.current?.focus();
          }}
        />
      )}
      {adding && (
        <NewGroup
          onCancel={() => setAdding(false)}
          onCreated={(group) => goToMade("Group", group.name, groupPath(group.hid))}
        />
      )}
      <DataGrid<DeviceGroup>
        key={`${startFilter ?? ""} ${withArchived} ${withDrafts}`}
        id="device-groups"
        noun={["group", "groups"]}
        entity="device_groups"
        reloadKey={reloadKey}
        tickAfter={{ reload: reloadKey, ids: removal.keep }}
        actions={[...(mayEdit ? [register] : []), ...removal.actions]}
        onTicked={setTicked}
        columns={COLUMNS}
        load={(request, signal) =>
          api.request("post", "/api/v1/device-groups/query", { body: queryBody(request), signal })
        }
        rowId={(group) => group.hid}
        rowLink={(group) => groupPath(group.hid)}
        dimmed={(group) => group.record_status !== "active"}
        shortFilter="type:eq:stack name:prefix:site2-"
        quickFields={GROUP_WORDS}
        startFilter={startFilter}
        startSwitches={
          withArchived || withDrafts
            ? {
                ...(withArchived ? { archived: true } : {}),
                ...(withDrafts ? { drafts: true } : {}),
              }
            : null
        }
        switches={{ archived: SHOW_RETIRED, drafts: SHOW_DRAFTS }}
      >
        {mayEdit && !adding && (
          <button type="button" className="t-primary" onClick={() => setAdding(true)}>
            New group
          </button>
        )}
      </DataGrid>
    </>
  );
}

/**
 * The fields of a group that a form sets. `current` is the group being changed, if any,
 * and `type` the type the form holds: only a cluster says how it is managed.
 */
function groupSpecs(
  lists: { owners: readonly Option[]; groups: readonly Option[]; tags: readonly string[] },
  current: DeviceGroup | null,
  type: string,
): FieldSpec[] {
  const { owner, parent, location } = current ?? {};
  const above = current ? aboveGroup(current) : "";
  const managed: FieldSpec[] =
    type === "cluster"
      ? [
          {
            name: "managed_as",
            label: "Managed as",
            kind: "choice",
            options: MANAGED_AS,
            ...(current ? {} : { blank: "Not said: one managed node" }),
            hint: "What the cluster is on the network. The text above the form explains the three ways.",
          },
        ]
      : [];
  return [
    { name: "name", label: "Name", kind: "text", required: true, maxLength: 200 },
    {
      name: "type",
      label: "Type",
      kind: "choice",
      required: true,
      options: GROUP_TYPES,
      hint: "Not changed once the group has had a member",
    },
    {
      name: "hostname",
      label: "Hostname",
      kind: "text",
      maxLength: 255,
      hint: "A stack or a cluster answers to one name; its members usually have none",
    },
    { name: "fqdn", label: "FQDN", kind: "text", maxLength: 255 },
    ...managed,
    {
      name: "expected_members",
      label: "Expected members",
      kind: "integer",
      hint:
        type === "stack"
          ? "How many members it should have. With fewer, it shows as degraded, also after a failed switch is taken out. Left blank, a stack of one switch is degraded: type 1 for a stack meant to be one."
          : type === "cluster"
            ? "How many members it should have. With fewer, it shows as degraded."
            : "How many members it should have. Optional.",
    },
    {
      name: "parent_group_hid",
      label: "In group",
      kind: "choice",
      blank: "In no group",
      options: withCurrent(
        lists.groups.filter((option) => option.value !== current?.hid),
        parent ? { value: parent.hid, label: parent.name } : null,
      ),
      hint: "A cluster of controllers is nested in its controller domain. A domain may hold several.",
    },
    {
      name: "owner_hid",
      label: "Owner",
      kind: "choice",
      blank: above ? "None of its own" : "No owner",
      hint: "Its members with no owner of their own have this owner.",
      options: withCurrent(
        lists.owners,
        owner
          ? ownerOption({ ...owner, exception_reason: current?.owner_exception_reason ?? null })
          : null,
      ),
    },
    {
      name: "operator_hid",
      label: "Operator",
      kind: "operator",
      blank: "None of its own",
      options: current?.operator
        ? [{ value: current.operator.hid, label: operatorOptionLabel(current.operator) }]
        : [],
      hint: "Who in the team looks after it. Its members have this operator unless they have their own.",
    },
    {
      name: "location_hid",
      label: "Location",
      kind: "location",
      blank: above ? "None of its own" : "No location",
      options: location ? [{ value: location.hid, label: location.path }] : [],
      hint: "For a group that is in one place. Its members with no location of their own are where it is.",
    },
    {
      name: "planned_location_hid",
      label: "Planned location",
      kind: "planned_location",
      blank: above ? "None of its own" : "No plan",
      options: current?.planned_location
        ? [{ value: current.planned_location.hid, label: current.planned_location.path }]
        : [],
      hint: "Where the group goes, when that place is not in use yet. It moves there when the place becomes active. Its members with no plan of their own go with it.",
    },
    {
      name: "record_status",
      label: "Record status",
      kind: "choice",
      options: SETTABLE_STATUSES,
      hint:
        type === "stack" || type === "cluster"
          ? `A draft ${type} is not yet one managed node: its members count as the items they are`
          : DRAFTS_LEFT_OUT,
    },
    {
      name: "tags",
      label: "Tags",
      kind: "set",
      options: [...new Set([...lists.tags, ...(current?.tags ?? [])])].map((label) => ({
        value: label,
        label,
      })),
    },
  ];
}

/** The three ways a cluster is managed, each explained: shown with the form of a cluster. */
function ManagedAsHelp() {
  return (
    <div data-testid="managed-as-help">
      <p className="hint">
        A cluster says how it is managed: what it is on the network, and so how many managed nodes
        it counts as. The component count and the support weight do not depend on it.
      </p>
      <dl className="facts">
        {MANAGED_AS.map((way) => (
          <Fragment key={way.value}>
            <dt>{way.label}</dt>
            <dd>{way.explained}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

function useGroupLists(version = 0) {
  const owners = useOwnerOptions();
  const groups = useGroupOptions();
  const tags = useTags();
  // 0.9.23: quietly, as the record has changed: an owner made meanwhile is offered.
  useReloadOn(version, () => {
    owners.refresh();
    groups.refresh();
    tags.refresh();
  });
  const lists = useMemo(
    () => ({
      owners: owners.data ?? [],
      groups: groups.data ?? [],
      tags: (tags.data ?? []).map((tag) => tag.label),
    }),
    [owners.data, groups.data, tags.data],
  );
  return {
    lists,
    error: owners.error ?? groups.error ?? tags.error,
    ready: !owners.loading && !groups.loading && !tags.loading,
  };
}

interface NewGroupProps {
  onCancel: () => void;
  onCreated: (group: DeviceGroup) => void;
}

/** The form for a new group: its fields, and its first members, sent as one request. */
function NewGroup({ onCancel, onCreated }: NewGroupProps) {
  const { lists, error } = useGroupLists();
  const [values, setValues] = useState<FormValues>(() => ({
    ...formOf(groupSpecs(lists, null, "cluster")),
    type: "stack",
    record_status: "active",
  }));
  const [first] = useState(values);
  const type = typeof values.type === "string" ? values.type : "stack";
  const specs = useMemo(() => groupSpecs(lists, null, type), [lists, type]);
  const [pending, setPending] = useState<PendingMember[]>([]);
  const [found, setFound] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // 0.9.8: the first members of a stack have the box of a member that joins (P-244); the
  // members last sent, to put what the server refused of each beside its row.
  const rules = useRules();
  const [sent, setSent] = useState<readonly MemberAdd[]>([]);
  const action = useAction();
  const names = specs.map((spec) => spec.name);
  const rowFields = sent.flatMap((_, index) =>
    MEMBER_FIELDS.map((field) => `members.${index}.${field}`),
  );
  const refusedAll = fieldErrors(action.error, [...names, ...rowFields]).shown;
  const refused = fieldErrors(action.error, names).shown;
  const answered = refusedRows(sent, refusedAll, action.error?.existing ?? null);
  const problem = stackProblem(
    type,
    pending.map((row) => row.role),
  );
  // Opened by New group, it comes into the window with the keyboard in it (P-190).
  const section = useRef<HTMLElement>(null);
  useOpenedIntoView(section);

  function change(name: string, value: FormValue) {
    setValues((was) => ({ ...was, [name]: value }));
    setFound((was) => {
      const { [name]: _, ...rest } = was;
      return rest;
    });
    if (name === "type" && typeof value === "string") {
      // The roles belong to the type: a role the new type does not have becomes its usual one.
      const allowed = rolesOf(value);
      setPending((rows) =>
        rows.map((row) =>
          allowed.includes(row.role) ? row : { ...row, role: defaultRole(value) },
        ),
      );
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = buildCreate<Schemas["DeviceGroupCreate"]>(specs, values);
    const members = buildMembers(type, pending);
    setFound(built.errors);
    setRowErrors(members.errors);
    if (Object.keys(built.errors).length > 0 || Object.keys(members.errors).length > 0) {
      action.clear();
      return;
    }
    setSent(members.members);
    const body: Schemas["DeviceGroupCreate"] = {
      ...built.body,
      ...(members.members.length > 0 ? { members: members.members } : {}),
    };
    const result = await action.run(() => api.request("post", "/api/v1/device-groups", { body }));
    if (result.ok) onCreated(result.value);
  }

  return (
    <section className="panel t-panel" aria-labelledby="new-group" ref={section}>
      <h2 id="new-group">New group</h2>
      <Problem error={error} />
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={[...names, ...rowFields]} />
        {type === "cluster" && <ManagedAsHelp />}
        <FormFields
          specs={specs}
          values={values}
          onChange={change}
          errors={{ ...refused, ...found }}
          disabled={action.busy}
        />
        <fieldset className="plain">
          <legend>Its first members</legend>
          <p className="hint">
            They are added with the group, in one request. A group can also start with none and get
            its members later.
            {type === "stack" &&
              " A stack may be one switch alone. The role Intended master marks the member given the priority. It is optional, and at most one member has it. Record the master seen on the page of the stack."}
          </p>
          <MemberPicker
            type={type}
            pending={pending}
            onChange={setPending}
            errors={{ ...answered.errors, ...rowErrors }}
            holders={answered.holders}
            // Each item chosen keeps what the box needs, so that a type changed to a stack
            // afterwards offers it too; the box is shown for a stack alone.
            joins
            rules={rules.data ?? []}
            disabled={action.busy}
          />
          {problem && (
            <p className="warning t-message t-warning" role="status" data-testid="stack-problem">
              {problem}
            </p>
          )}
        </fieldset>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy}>
            Create group
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={touched(specs, first, values).length > 0 || pending.length > 0}
            saving={action.busy}
            done={action.done}
          />
        </p>
      </form>
    </section>
  );
}

/** Groups → one group: what it is, who is in it and was, what is nested in it, its addresses. */
export function DeviceGroupDetail() {
  const { hid = "" } = useParams();
  // Nothing said of one group is on show for another.
  return <OneGroup key={hid} hid={hid} />;
}

function OneGroup({ hid }: { hid: string }) {
  const { user } = useAuth();
  const mayEdit = allows(user.role, "inventory");
  const group = useLoad(`device-group ${hid}`, (signal) =>
    api.request("get", "/api/v1/device-groups/{hid}", { path: { hid }, signal }),
  );
  // 0.9.8: reached from Make it a stack, the page says what was made (P-243), once: the
  // entry of the history is left without it, so that the page loaded again, or come back
  // to, does not say it again.
  const location = useLocation();
  const navigate = useNavigate();
  // 0.9.36: said a moment after the page comes, so that it is heard (P-411).
  const [made] = useState(() => madeNote(location.state));
  const madeSaid = useSaid(made, true);
  const [done, setDone] = useState<Said | null>(null);
  useEffect(() => {
    if (madeNote(location.state) === "") return;
    const { pathname, search, hash } = location;
    navigate({ pathname, search, hash }, { replace: true, state: null });
  }, [location, navigate]);
  const record = group.data;
  useTitle(record ? record.name : "Group");

  function changed(text: string, link?: Said["link"], parts?: SaidPart[]) {
    setDone({ text, ...(link ? { link } : {}), ...(parts ? { parts } : {}) });
    group.reload();
  }

  const open = mayEdit && record?.record_status !== "retired";
  return (
    <>
      <p className="crumbs">
        <Link to="/groups">Groups</Link>
      </p>
      <h1>
        {record ? record.name : "Group"}
        {record && <span className="badge t-badge">{groupTypeLabel(record.type)}</span>}
        {record && record.record_status !== "active" && (
          <span className="badge t-badge t-attention">
            {optionLabel(RECORD_STATUSES, record.record_status)}
          </span>
        )}
      </h1>
      <Problem error={group.error} />
      <Notice {...(done ?? { text: madeSaid })} />
      <Created />
      {group.loading && !record && <UnderWay words={LOADING} />}
      {record && (
        <>
          <GroupFacts group={record} />
          {/* 0.9.4: the walk of each value the group may have from above (P-176). */}
          <section aria-labelledby="group-values">
            <h2 id="group-values">Values in force</h2>
            <WhyEachValue
              of="group"
              hid={record.hid}
              version={`${record.row_version} ${JSON.stringify(record.effective)}`}
            >
              <p className="hint">
                Why the group has its location, planned location, operator and owner. Its own value
                comes first, then the group it is in, then each group above. The first value found
                decides.
              </p>
            </WhyEachValue>
          </section>
          {record.health && (
            <GroupHealth
              key={`health ${record.hid}`}
              group={record}
              health={record.health}
              mayEdit={open}
              onChanged={changed}
              onReload={group.reload}
            />
          )}
          <Members group={record} mayEdit={open} onChanged={changed} onReload={group.reload} />
          {/* 0.9.8: what runs on a stack or a cluster, and on those (P-250). */}
          <WhatRunsOnIt
            of="group"
            hid={record.hid}
            count={record.hosted_count}
            version={String(record.row_version)}
          />
          <Nested group={record} />
          {/* 0.8.0: the circuits it is connected to, each with its side (P-147). */}
          <ConnectedCircuits circuits={record.circuits} whose={record.name} />
          <Addresses
            key={`addresses ${record.hid}`}
            holder={{ group_hid: record.hid }}
            whose={record.name}
            mayEdit={open}
            onChanged={group.reload}
          />
          <Registrations
            key={`registrations ${record.hid}`}
            holder={{ group_hid: record.hid }}
            whose={record.name}
            note={
              record.type === "stack"
                ? "Register here a stack that a system knows as one device. The registration is on the stack, not on its members."
                : "The registrations of the group itself, as one device. Those of its members are on their own pages."
            }
            // 0.9.20: one that its system reports no more is marked, with the two ways on.
            review={record.review.flatMap(({ reason, about }) =>
              reason === "not_reported" ? [{ reason, about }] : [],
            )}
            retireAt="retire"
            mayEdit={open}
            onChanged={changed}
          />
          {open && (
            <GroupDetails
              key={`details ${record.hid}`}
              group={record}
              onSaved={() => changed(saved("Group"))}
              onReload={group.reload}
            />
          )}
          {mayEdit && (
            <GroupStatus
              key={`status ${record.hid}`}
              group={record}
              onChanged={changed}
              onReload={group.reload}
            />
          )}
          {/* 0.9.7: an Admin deletes a group that was a mistake (P-227). */}
          {allows(user.role, "admin") && (
            <DeleteRecord kind="device_group" hid={record.hid} name={record.name} />
          )}
        </>
      )}
    </>
  );
}

/** The group a group is nested in, which the group itself names. */
function groupAbove(group: DeviceGroup): Named[] {
  return group.parent ? [{ hid: group.parent.hid, name: group.parent.name }] : [];
}

function GroupFacts({ group }: { group: DeviceGroup }) {
  const { parent, master, observed_master: seen } = group;
  // The owner in force: the group's own, or that of the group it is nested in. Whether
  // it is an exception, and the reason, go by that owner.
  const owning = group.effective.owner_hid;
  // Where the group is and where it is going: its own, or that of the group it is in.
  const where = group.effective.location_hid;
  const going = group.effective.planned_location_hid;
  const disputed = ownerDisputed(group);
  const members = itemsPath(`group.hid:eq:${group.hid}`);
  const source = serialSourceText(group.serial_source);
  return (
    <section aria-labelledby="group-facts">
      <h2 id="group-facts">The group</h2>
      <dl className="facts">
        <dt>Type</dt>
        <dd>{groupTypeLabel(group.type)}</dd>
        <dt>Hostname</dt>
        <dd>{group.hostname || <Dash />}</dd>
        <dt>FQDN</dt>
        <dd>{group.fqdn || <Dash />}</dd>
        {group.type === "stack" && (
          <>
            <dt>Serial number</dt>
            <dd>
              {group.serial_number ? (
                <span className="mono" data-testid="group-serial">
                  {group.serial_number}
                </span>
              ) : (
                <Dash />
              )}
              <span
                className="muted"
                data-testid="serial-source"
                data-source={group.serial_source ?? ""}
              >
                {source ? ` · ${source}, and stored nowhere` : " · no master to read it from"}
              </span>
            </dd>
            <dt>Intended master</dt>
            <dd data-testid="group-master">
              {master ? (
                <Link to={itemPath(master.hid)}>{pickLabel(master)}</Link>
              ) : (
                <span className="muted">None marked</span>
              )}
            </dd>
            <dt>Master seen</dt>
            <dd data-testid="group-observed-master">
              {seen ? (
                <>
                  <Link to={itemPath(seen.hid)}>{pickLabel(seen)}</Link>
                  <span className="muted"> · seen </span>
                  <Time at={group.master_observed_at} />
                </>
              ) : (
                <span className="muted">Nobody has recorded one</span>
              )}
            </dd>
          </>
        )}
        {group.type === "cluster" && (
          <>
            <dt>Managed as</dt>
            <dd data-testid="managed-as" data-managed-as={group.managed_as ?? ""}>
              {managedAsText(group.managed_as) || <Dash />}
            </dd>
          </>
        )}
        <dt>Management address</dt>
        <dd>
          <ManagementAddresses addresses={group.addresses} />
        </dd>
        <dt>Members</dt>
        <dd>
          <span data-testid="member-count">{plural(group.member_count, "current member")}</span>
          {group.member_count > 0 && (
            <>
              {" · "}
              <Link to={members}>in the grid of items</Link>
            </>
          )}
          {group.expected_members !== null && (
            <span className="muted" data-testid="expected-members">
              {" "}
              · {group.expected_members} expected
            </span>
          )}
        </dd>
        {!group.health && group.observed_status && (
          <>
            <dt>Observed</dt>
            <dd>
              <ObservedText status={group.observed_status} at={group.observed_at} />
            </dd>
          </>
        )}
        {!group.health && <StatesInTools registrations={group.registrations} />}
        <dt>Owner</dt>
        <dd
          data-testid="group-owner"
          data-disputed={disputed ? "true" : "false"}
          data-source={owning.source}
        >
          {typeof owning.value === "string" ? (
            <Link
              to={`/owners/${encodeURIComponent(owning.value)}`}
              {...(isFromAbove(owning) ? { className: "link-inherited" } : {})}
            >
              {effectiveLabel(owning)}
            </Link>
          ) : (
            <Dash />
          )}
          {isFromAbove(owning) && <InheritedFrom from={ownerSource(owning, groupAbove(group))} />}
          {group.owner_exception && (
            <span className="badge t-badge t-attention" data-testid="group-owner-exception">
              Outside the operations team
            </span>
          )}
          {disputed && <span className="badge t-badge t-attention">Members disagree</span>}
        </dd>
        {group.owner_exception && typeof owning.value === "string" && (
          <>
            <dt>Reason for the exception</dt>
            <dd>
              <span data-testid="group-owner-exception-reason">
                {group.owner_exception_reason || <Dash />}
              </span>
              <span className="muted">
                {" "}
                · the owner&apos;s own reason, changed on{" "}
                <Link to={`/owners/${encodeURIComponent(owning.value)}`}>
                  the page of the owner
                </Link>
              </span>
            </dd>
          </>
        )}
        <dt>Operator</dt>
        <dd>
          <Operator effective={group.effective.operator_hid} testId="group-operator" />
          {typeof group.effective.operator_hid.value === "string" && (
            <span className="muted" data-testid="group-operator-members">
              {" "}
              · its members have this operator unless they have their own
            </span>
          )}
        </dd>
        <dt>Location</dt>
        <dd>
          <span data-testid="group-location" data-source={where.source}>
            {typeof where.value === "string" ? (
              <>
                <Link
                  to={placePath("location", where.value)}
                  {...(isFromAbove(where) ? { className: "link-inherited" } : {})}
                >
                  {where.label ?? where.value}
                </Link>
                {where.site && where.site_hid && where.region && where.region_hid && (
                  <span className="muted">
                    {" "}
                    · site <Link to={placePath("site", where.site_hid)}>{where.site}</Link>
                    {" · region "}
                    <Link to={placePath("region", where.region_hid)}>{where.region}</Link>
                  </span>
                )}
              </>
            ) : (
              <Dash />
            )}
          </span>
          <FromAbove effective={where} />
          {typeof where.value === "string" && group.member_count > 0 && (
            <>
              <span className="muted" data-testid="group-location-members">
                {" "}
                · its members with no location of their own are where it is
              </span>
              <MembersOfTheirOwn groupHid={group.hid} kind="location" turn={group.row_version} />
            </>
          )}
        </dd>
        {typeof going.value === "string" && (
          <>
            <dt>Planned location</dt>
            <dd>
              <span data-testid="group-planned-location" data-source={going.source}>
                Planned for{" "}
                <Link
                  to={placePath("location", going.value)}
                  {...(isFromAbove(going) ? { className: "link-inherited" } : {})}
                >
                  {going.label ?? going.value}
                </Link>
                , when that place is made active
              </span>
              <FromAbove effective={going} />
              {group.member_count > 0 && (
                <>
                  <span className="muted" data-testid="group-planned-members">
                    {" "}
                    · its members with no plan of their own go with it
                  </span>
                  <MembersOfTheirOwn groupHid={group.hid} kind="planned" turn={group.row_version} />
                </>
              )}
            </dd>
          </>
        )}
        <dt>In group</dt>
        <dd>{parent ? <Link to={groupPath(parent.hid)}>{parent.name}</Link> : <Dash />}</dd>
        <dt>Tags</dt>
        <dd>{group.tags.join(", ") || <Dash />}</dd>
        <dt>Changed</dt>
        <dd>
          <Time at={group.updated_at} />
        </dd>
        <dt>HID</dt>
        <dd className="mono">{group.hid}</dd>
      </dl>
      {group.master_as_intended === false && (
        <p className="note t-message" data-testid="master-differs">
          The master seen is not the intended one. A stack chooses its master as it boots, and the
          choice may move between members. This is no fault. The stack's serial number is that of
          the master seen.
        </p>
      )}
      {disputed && (
        <p className="warning t-message t-warning" data-testid="owner-disputed">
          The owner above is the group&apos;s, its own or that of the group it is in. At least one
          current member has another owner, of its own or from the item it is in. See the Owner
          column of its members in the grid of items.
        </p>
      )}
    </section>
  );
}

interface GroupHealthProps {
  group: DeviceGroup;
  health: NonNullable<DeviceGroup["health"]>;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/**
 * How a stack or a cluster is doing: its health with the reasons, worked out by the
 * server from its current members, and what is seen of the group as one device.
 */
function GroupHealth({ group, health, mayEdit, onChanged, onReload }: GroupHealthProps) {
  const seeing = useAction(group.row_version, group.hid);
  const what = groupTypeLabel(group.type).toLowerCase();
  return (
    <section aria-labelledby="group-doing">
      <h2 id="group-doing">Health</h2>
      <dl className="facts">
        <dt>Health</dt>
        <dd>
          <HealthWithReasons health={health} testId="health" />
        </dd>
        <dt>Observed</dt>
        <dd data-testid="observed" data-observed={group.observed_status ?? ""}>
          <ObservedText status={group.observed_status} at={group.observed_at} />
        </dd>
        <StatesInTools registrations={group.registrations} />
        <dt>Expected members</dt>
        <dd>
          {group.expected_members === null ? (
            <span className="muted">No number set</span>
          ) : (
            String(group.expected_members)
          )}
          <span className="muted"> · it has {plural(group.member_count, "current member")}</span>
        </dd>
      </dl>
      <p className="hint">
        The server works out the health of a {what} each time it is read. It reads each member's
        health, and any member in Down or Pending-Removal. It also reads whether the {what} has the
        members it should, and what is observed of the {what} as one device.
        {group.type === "stack" &&
          " A stack that names no number of expected members is degraded when it is one switch alone."}{" "}
        Set the number of expected members under Details.
      </p>
      {mayEdit && (
        <section aria-labelledby="set-observed" className="panel t-panel">
          <h3 id="set-observed">Record what is seen of the {what}</h3>
          <Observation
            whose={group.name}
            status={group.observed_status}
            busy={seeing.busy}
            error={seeing.error}
            onReload={onReload}
            onChange={async (patch, done) => {
              const result = await seeing.run(() =>
                api.request("patch", "/api/v1/device-groups/{hid}", {
                  path: { hid: group.hid },
                  body: { row_version: group.row_version, ...patch },
                }),
              );
              if (result.ok) onChanged(done);
              return result.ok;
            }}
          />
        </section>
      )}
    </section>
  );
}

interface MembersProps {
  group: DeviceGroup;
  mayEdit: boolean;
  onChanged: (text: string, link?: Said["link"], parts?: SaidPart[]) => void;
  onReload: () => void;
}

/** What a form under a member's row does. */
type MemberForm = "change" | "end" | "replace";

/**
 * Who is in the group, by position, and who was. Members are added several at a time,
 * and a membership is ended with a date and never removed. In a stack one member may be
 * marked as the intended master, which takes the mark from the one that had it, and the
 * master that is seen is recorded apart.
 */
function Members({ group, mayEdit, onChanged, onReload }: MembersProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [past, setPast] = useState(false);
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<{ hid: string; what: MemberForm } | null>(null);
  const [adding, setAdding] = useState(false);
  // 0.9.6: the memberships ended on this page, which stay in view, marked ended, until the
  // page is left (P-218).
  const [endedHere, setEndedHere] = useState<readonly Member[]>([]);
  // What a condition given with an end is called (P-245).
  const choices = useChoices();
  // The server sorts the members, over all of them: another order starts at its first page.
  const sort = useServerSort<Member>({ fields: MEMBERS_SORT, onChange: () => setOffset(0) });
  const members = sort.held(
    useLoad(`members ${group.hid} ${past} ${offset} ${sort.param ?? ""}`, (signal) =>
      api.request("get", "/api/v1/device-groups/{hid}/members", {
        path: { hid: group.hid },
        query: {
          include_past: past,
          limit: MEMBERS_PAGE,
          offset,
          // The contract has the sort as a list: this is a list of the one.
          ...sort.query,
        },
        signal,
      }),
    ),
  );
  // 0.9.27: a member that someone else removed meanwhile is said above the table, and the
  // members are read again, so that its row goes (P-386). 0.9.33: one whose membership someone
  // else ended is only out of view, while past memberships are not shown (P-397).
  const removed = useRemoved(members.reload, past);
  const read = members.data?.items ?? [];
  // One action for the rows, as Mark as intended master of one takes the mark from another: it
  // takes the version of the member pressed, and the refusal stands in the row (P-386 (2)).
  const marking = useAction(
    (hid) => read.find((one) => one.hid === hid)?.row_version,
    undefined,
    removed.heard,
  );
  const current = read.filter((member) => member.left_on === null);
  const masters = current.filter((member) => member.role === MASTER);
  const rows = [
    ...read,
    ...endedHere.filter((ended) => !read.some((member) => member.hid === ended.hid)),
  ];
  // Every current member is on show: what a stack would be with more can be said early.
  const whole = offset === 0 && current.length === group.member_count;
  const holdsAll = members.data !== undefined && members.data.total <= read.length;

  function changed(text: string, link?: Said["link"], parts?: SaidPart[]) {
    setEditing(null);
    setAdding(false);
    // 0.9.27: with the rows on show, so that whoever is on a button of one stays there (P-386).
    members.reload();
    onChanged(text, link, parts);
  }

  /** 0.9.33: Reload under a form reads the group too: how many members it has is above (P-397). */
  function readAgain() {
    members.reload();
    onReload();
  }

  /** 0.9.33: a change made beside the forms leaves them open, with what was typed (P-397). */
  function changedBeside(text: string) {
    members.reload();
    onChanged(text);
  }

  // 0.9.3: the form of a row opens under it, across the table (P-171).
  const columns = 7 + (group.type === "stack" ? 1 : 0) + (mayEdit ? 1 : 0);

  function formOf(member: Member) {
    if (!mayEdit || editing?.hid !== member.hid) return null;
    if (editing.what === "change") {
      return (
        <ChangeMember
          key={member.hid}
          group={group}
          member={member}
          onSaved={() => changed(saved(`Membership of ${itemName(member.item)}`))}
          // 0.9.27: with the rows on show, so that the form stays through Reload (P-386 (4)).
          onReload={readAgain}
          onRemoved={removed.heard}
          onClose={() => setEditing(null)}
        />
      );
    }
    if (editing.what === "replace") {
      // 0.9.8: Replace on the row of a current member, one request (P-242).
      return (
        <ReplaceMember
          itemHid={member.item_hid}
          // 0.9.20: the new item starts with what was seen at its number (P-336).
          seen={seenAtMember(group, member.item_hid)}
          onReplaced={(parts) => changed(saidWords(parts), undefined, parts)}
          onCancel={() => setEditing(null)}
        />
      );
    }
    return (
      <EndMembership
        key={member.hid}
        group={group}
        member={member}
        onEnded={(ended, item) => {
          setEndedHere((was) => [...was.filter((one) => one.hid !== ended.hid), ended]);
          // 0.9.6: the answer names the item as a link, and says what became of it (P-218).
          const what = item
            ? leavingText(
                item,
                (value) => choiceLabel(choices.data, CONDITION_LIST, value) || value,
              )
            : "";
          const name = item?.hostname ?? itemName(member.item);
          changed(
            `The membership of ${itemName(member.item)} ended on ${ended.left_on ?? ""}${what ? `; it was ${what}` : ""}. The item:`,
            { to: itemPath(ended.item_hid), text: name },
          );
        }}
        onReload={readAgain}
        onRemoved={removed.heard}
        onClose={() => setEditing(null)}
      />
    );
  }

  return (
    <section aria-labelledby="members">
      <h2 id="members" ref={heading} tabIndex={-1}>
        Members
      </h2>
      {/* 0.9.20: what a tool saw at each member number, beside the members on record (P-336). */}
      {group.type === "stack" && (
        <MembersSeen
          group={group}
          mayEdit={mayEdit}
          onChanged={onChanged}
          onReload={onReload}
          onCleared={() => heading.current?.focus()}
        />
      )}
      <div className="inline">
        <CheckField
          label="Show past memberships"
          name="include_past"
          checked={past}
          onChange={(on) => {
            setPast(on);
            setOffset(0);
          }}
        />
      </div>
      <Problem error={members.error} />
      <Problem error={removed.error} />
      {members.loading && !members.data && <UnderWay words={LOADING} />}
      {members.data?.total === 0 && rows.length === 0 && (
        <p className="muted">
          {group.name} has no {past ? "" : "current "}member.
        </p>
      )}
      {rows.length > 0 && (
        <div className="scroll">
          <table data-testid="members">
            <caption className="visually-hidden">
              The members of {group.name}, by position, the current ones first, until a header is
              pressed
            </caption>
            <thead>
              <tr>
                <SortTh sort={sort.header("position", holdsAll)} column="position">
                  Position
                </SortTh>
                <SortTh sort={sort.header("item", holdsAll)} column="item">
                  Item
                </SortTh>
                <SortTh sort={sort.header("pid", holdsAll)} column="pid">
                  PID
                </SortTh>
                <SortTh sort={sort.header("serial_number", holdsAll)} column="serial_number">
                  Serial number
                </SortTh>
                <SortTh sort={sort.header("role", holdsAll)} column="role">
                  Role
                </SortTh>
                {group.type === "stack" && (
                  <SortTh sort={sort.header("seen", holdsAll)} column="seen">
                    Seen as master
                  </SortTh>
                )}
                <SortTh sort={sort.header("joined_on", holdsAll)} column="joined_on">
                  Joined
                </SortTh>
                <SortTh sort={sort.header("left_on", holdsAll)} column="left_on">
                  Left
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sort.arrange(rows, holdsAll).map((member) => {
                const name = itemName(member.item);
                const ended = member.left_on !== null;
                const seen = !ended && group.observed_master_hid === member.item_hid;
                const form = formOf(member);
                return (
                  <Fragment key={member.hid}>
                    <tr
                      data-item={member.item_hid}
                      data-role={member.role}
                      data-seen-master={seen ? "true" : "false"}
                      data-current={ended ? "false" : "true"}
                      className={ended ? "muted" : undefined}
                    >
                      <td>{member.position ?? <Dash />}</td>
                      <th scope="row">
                        <Link to={itemPath(member.item_hid)}>{name}</Link>
                        {ended && <span className="badge t-badge">Ended</span>}
                      </th>
                      <td>
                        {member.item.pid ? (
                          <ValueLink kind="catalog_entry" hid={member.item.catalog_entry_hid}>
                            {member.item.pid}
                          </ValueLink>
                        ) : (
                          <Dash />
                        )}
                      </td>
                      <td className="mono">{member.item.serial_number || <Dash />}</td>
                      <td>{roleLabel(member.role)}</td>
                      {group.type === "stack" && <td>{seen ? "Seen as master" : ""}</td>}
                      <td className="nowrap">{member.joined_on}</td>
                      <td className="nowrap">{member.left_on ?? <Dash />}</td>
                      {mayEdit && (
                        <td className="row-actions">
                          <MarkMaster
                            group={group}
                            member={member}
                            offered={!ended && group.type === "stack" && member.role !== MASTER}
                            action={marking}
                            masters={masters}
                            onChanged={changedBeside}
                            onReload={readAgain}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setAdding(false);
                                setEditing({ hid: member.hid, what: "change" });
                              }}
                              aria-label={
                                ended
                                  ? `Correct the dates of ${name}`
                                  : `Change the membership of ${name}`
                              }
                            >
                              {ended ? "Correct dates" : "Change"}
                            </button>
                            {!ended && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdding(false);
                                  setEditing({ hid: member.hid, what: "end" });
                                }}
                                aria-label={`End the membership of ${name}`}
                              >
                                End
                              </button>
                            )}
                            {!ended && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdding(false);
                                  setEditing({ hid: member.hid, what: "replace" });
                                }}
                                aria-label={`Replace ${name}`}
                              >
                                Replace
                              </button>
                            )}
                          </MarkMaster>
                        </td>
                      )}
                    </tr>
                    {form && (
                      <FormRow of={member.hid} columns={columns}>
                        {form}
                      </FormRow>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {/* 0.9.33: also past the end, as the last of a later page has ended: the members before
          it could not be reached (P-397). */}
      {members.data && (members.data.total > MEMBERS_PAGE || offset > 0) && (
        <Pager
          total={members.data.total}
          limit={MEMBERS_PAGE}
          offset={offset}
          noun="memberships"
          onChange={setOffset}
        />
      )}
      {mayEdit && !adding && (
        <p className="actions">
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setAdding(true);
            }}
          >
            Add members
          </button>
        </p>
      )}
      {/* 0.9.27: by the group's own count, so that the form stays, with the keyboard in it,
          while the members are read again after a change (P-386). */}
      {mayEdit &&
        group.type === "stack" &&
        (group.member_count > 0 || group.observed_master_hid) && (
          <ObservedMaster
            key={`seen ${group.hid}`}
            group={group}
            current={current}
            onChanged={changedBeside}
            onReload={onReload}
          />
        )}
      {mayEdit && adding && (
        <AddMembers
          group={group}
          current={whole ? current : null}
          taken={current.map((member) => member.item_hid)}
          onCancel={() => setAdding(false)}
          onAdded={changed}
        />
      )}
    </section>
  );
}

/**
 * Mark as intended master, on a member's row, where it is offered, then the buttons after
 * it in the row. 0.9.27: sent with the membership's version, so that its stale refusal says
 * so in the row, with Reload, and goes once the members are read newer (P-386). The button
 * is not disabled while a change of the table is under way, which would take the keyboard off
 * it: a press then is not sent, and says so.
 */
function MarkMaster(props: {
  group: DeviceGroup;
  member: Member;
  offered: boolean;
  /** The action of the table, which sends one change at a time. */
  action: Action;
  /** 0.9.33: the member marked now, which the server changes with this one (P-397). */
  masters: readonly Member[];
  onChanged: (text: string) => void;
  onReload: () => void;
  children: ReactNode;
}) {
  const { group, member, offered, action, masters, onChanged, onReload, children } = props;
  const name = itemName(member.item);

  async function mark() {
    const result = await action.run(
      () =>
        api.request("patch", "/api/v1/device-groups/{hid}/members/{member_hid}", {
          path: { hid: group.hid, member_hid: member.hid },
          body: { row_version: member.row_version, role: MASTER },
        }),
      { version: member.row_version, hid: member.hid },
      masters.map((one) => ({ version: one.row_version, hid: one.hid })),
    );
    if (result.ok) onChanged(`${name} is now the intended master of ${group.name}.`);
  }

  return (
    <>
      {offered && (
        <button type="button" onClick={mark} aria-label={`Mark ${name} as the intended master`}>
          Mark as intended master
        </button>
      )}
      {children}
      <Problem error={action.refusal(member.hid)} onReload={onReload} />
    </>
  );
}

interface ObservedMasterProps {
  group: DeviceGroup;
  /** The current members on show: any of them may be the master that is seen. */
  current: readonly Member[];
  onChanged: (text: string) => void;
  onReload: () => void;
}

/**
 * The master that is seen: which member the stack made master, recorded with the moment.
 * It is set to any current member, stated again with the present moment, or cleared.
 */
function ObservedMaster({ group, current, onChanged, onReload }: ObservedMasterProps) {
  const seen = group.observed_master;
  // Each current member, and before them the master that is seen where it is no member now.
  const offered = [
    ...(seen && !current.some((member) => member.item_hid === seen.hid)
      ? [{ value: seen.hid, label: pickLabel(seen) }]
      : []),
    ...current.map((member) => ({
      value: member.item_hid,
      label: `${member.position === null ? "" : `${member.position}: `}${member.item.name}`,
    })),
  ];
  const stored = group.observed_master_hid ?? "";
  // 0.9.25: follows the group read again until it is changed here (P-374 (1)). 0.9.27: kept
  // over another's change, it says so (P-384).
  const [chosen, setChosen, undoChosen, meanwhile] = useHeld(
    stored,
    offered.find((offer) => offer.value === stored)?.label ?? "",
  );
  const [taken, take] = useTaken(stored);
  const action = useAction(group.row_version, group.hid);
  const known = ["observed_master_hid", "master_observed_at"];
  const refused = fieldErrors(action.error, known).shown;
  const picked = current.find((member) => member.item_hid === chosen);
  const foot = useRef<HTMLParagraphElement>(null);

  /**
   * Send a change. Once it is taken, the member held is the one sent, which the group now
   * has, as with what is seen (P-384). 0.9.27: pressed by the keyboard, it stays at the foot
   * of the buttons, which are disabled meanwhile, as with what is seen (P-386).
   */
  async function send(body: Omit<Schemas["DeviceGroupPatch"], "row_version">, done: string) {
    keepKeyboardAt(foot.current);
    const result = await action.run(() =>
      api.request("patch", "/api/v1/device-groups/{hid}", {
        path: { hid: group.hid },
        body: { row_version: group.row_version, ...body },
      }),
    );
    if (!result.ok) return;
    const now = body.observed_master_hid ?? "";
    setChosen(now);
    take(now);
    onChanged(done);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!picked) return;
    send(
      { observed_master_hid: picked.item_hid },
      `${picked.item.name} recorded as the master seen of ${group.name}.`,
    );
  }

  return (
    <section className="panel t-panel" aria-labelledby="observed-master">
      <h3 id="observed-master">Master seen</h3>
      <p className="hint">
        A stack chooses its master as it boots, and the choice may move between members over time.
        So this is what was seen, with the time it was seen. It need not be the intended master.
        Only the serial number the stack shows depends on it.
      </p>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem
          error={action.error}
          shown={known}
          onReload={() => {
            undoChosen();
            onReload();
          }}
        />
        <ChangedMeanwhile told={[["Member seen as master", meanwhile]]} />
        <div className="inline">
          <SelectField
            label="Member seen as master"
            name="observed_master_hid"
            value={chosen}
            onChange={setChosen}
            disabled={action.busy}
            error={refused.observed_master_hid ?? refused.master_observed_at}
            hint={meanwhile}
          >
            <option value="">Choose a member</option>
            {offered.map((offer) => (
              <option key={offer.value} value={offer.value}>
                {offer.label}
              </option>
            ))}
          </SelectField>
        </div>
        <p className="actions" ref={foot} tabIndex={-1}>
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || !picked || chosen === group.observed_master_hid}
          >
            Record master seen
          </button>
          {seen && (
            <button
              type="button"
              disabled={action.busy}
              onClick={() =>
                send(
                  { observed_master_hid: seen.hid, master_observed_at: new Date().toISOString() },
                  `${seen.name} was seen as the master again, now.`,
                )
              }
            >
              Seen now
            </button>
          )}
          {seen && (
            <button
              type="button"
              disabled={action.busy}
              onClick={() => send({ observed_master_hid: null }, "Master seen cleared.")}
            >
              Clear master seen
            </button>
          )}
          <Unsaved holds={chosen !== taken} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

interface AddMembersProps {
  group: DeviceGroup;
  /** Every current member, when they are all known; otherwise null. */
  current: readonly Member[] | null;
  taken: readonly string[];
  onCancel: () => void;
  /** What was done, in words: who joined, and for a stack what each took and lost (P-217). */
  onAdded: (text: string) => void;
}

/** Add several members by one request, so that the group is checked once they are all in. */
function AddMembers({ group, current, taken, onCancel, onAdded }: AddMembersProps) {
  const rules = useRules();
  const [pending, setPending] = useState<PendingMember[]>([]);
  const [joined, setJoined] = useState("");
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // The members last sent, to put what the server refused of each beside its row.
  const [sent, setSent] = useState<readonly MemberAdd[]>([]);
  const action = useAction();
  const rowFields = sent.flatMap((_, index) =>
    MEMBER_FIELDS.map((field) => `members.${index}.${field}`),
  );
  const known = ["joined_on", ...rowFields];
  const refused = fieldErrors(action.error, known).shown;
  const answered = refusedRows(sent, refused, action.error?.existing ?? null);
  const adding = pending.map((row) => row.role);
  const problem = stackProblem(group.type, adding);
  const takes =
    current !== null &&
    takesTheMark(
      group.type,
      current.map((member) => member.role),
      adding,
    );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = buildMembers(group.type, pending, joined);
    setRowErrors(built.errors);
    if (Object.keys(built.errors).length > 0) {
      action.clear();
      return;
    }
    setSent(built.members);
    const result = await action.run(() =>
      api.request("post", "/api/v1/device-groups/{hid}/members", {
        path: { hid: group.hid },
        body: { members: built.members },
      }),
    );
    if (!result.ok) return;
    if (group.type !== "stack") {
      onAdded(`${plural(built.members.length, "member")} added to ${group.name}.`);
      return;
    }
    // 0.9.6: each member as the server made it, with what it took and lost (P-217).
    onAdded(
      result.value
        .map((made) => {
          const row = pending.find((one) => one.item_hid === made.item_hid);
          const sentOne = built.members.find((one) => one.item_hid === made.item_hid) ?? {};
          return joinedText(
            group.name,
            row?.name ?? itemName(made.item),
            made.position,
            sentOne,
            row?.joining,
          );
        })
        .join(" "),
    );
  }

  return (
    <section className="panel t-panel" aria-labelledby="add-members">
      <h3 id="add-members">Add members</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={known} />
        <MemberPicker
          type={group.type}
          pending={pending}
          onChange={setPending}
          taken={taken}
          positions={(current ?? []).map((member) => member.position)}
          // 0.9.6: the lowest free position, as the server says (P-219).
          next={group.next_position}
          errors={{ ...answered.errors, ...rowErrors }}
          holders={answered.holders}
          joins={group.type === "stack"}
          rules={rules.data ?? []}
          disabled={action.busy}
        />
        <div className="fields">
          <TextField
            label="Joined on"
            name="joined_on"
            type="date"
            value={joined}
            onChange={setJoined}
            error={refused.joined_on}
            hint={`Today or before. Left blank, today: ${today()}`}
          />
        </div>
        {problem && (
          <p className="warning t-message t-warning" role="status" data-testid="stack-problem">
            {problem}
          </p>
        )}
        {!problem && takes && (
          <p className="note t-message" role="status" data-testid="takes-the-mark">
            The member added as the intended master takes the mark from the member that has it now.
          </p>
        )}
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || pending.length === 0}
          >
            {pending.length > 1 ? `Add ${pending.length} members` : "Add member"}
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved holds={pending.length > 0 || joined !== ""} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

interface OneMemberProps {
  group: DeviceGroup;
  member: Member;
  onReload: () => void;
  /** The membership was removed meanwhile, with its item: its table says so. */
  onRemoved: (error: ApiError) => void;
  onClose: () => void;
}

/** Change a membership: its role, its position or its dates. One that has ended keeps only its dates to correct. */
function ChangeMember({
  group,
  member,
  onSaved,
  onReload,
  onRemoved,
  onClose,
}: OneMemberProps & { onSaved: () => void }) {
  const ended = member.left_on !== null;
  const specs = useMemo(() => memberSpecs(group.type, ended), [group.type, ended]);
  return (
    <section className="panel t-panel" aria-labelledby="change-member">
      <h3 id="change-member">The membership of {itemName(member.item)}</h3>
      {ended && (
        <p className="hint">
          This membership has ended: only its dates can change. An item that comes back is added
          again, as a new membership.
        </p>
      )}
      <EditForm<Member, Schemas["MemberPatch"]>
        closes
        specs={specs}
        record={member}
        save={(body) =>
          api.request("patch", "/api/v1/device-groups/{hid}/members/{member_hid}", {
            path: { hid: group.hid, member_hid: member.hid },
            body,
          })
        }
        onSaved={onSaved}
        onReload={onReload}
        onRemoved={onRemoved}
        submitLabel="Save membership"
      />
      <p className="actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </p>
    </section>
  );
}

/**
 * End a membership on a day. It is kept, with its dates; nothing is removed. 0.9.6: a
 * member of a stack is given what becomes of it in the same change (P-218).
 */
function EndMembership({
  group,
  member,
  onEnded,
  onReload,
  onRemoved,
  onClose,
}: OneMemberProps & { onEnded: (ended: Member, item: LeavingBody | null) => void }) {
  const [day, setDay] = useState(() => today());
  // What is sent as the item's, or null for nothing.
  const [item, setItem] = useState<LeavingBody | null>(null);
  // 0.9.27: the record of the change is the membership (P-384).
  const action = useAction(member.row_version, member.hid, onRemoved);
  const stack = group.type === "stack";
  const known = ["left_on", ...(stack ? LEAVING_FIELDS : [])];
  const refused = fieldErrors(action.error, known).shown;
  const name = itemName(member.item);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const sent = item && Object.keys(item).length > 0 ? item : null;
    const result = await action.run(() =>
      api.request("patch", "/api/v1/device-groups/{hid}/members/{member_hid}", {
        path: { hid: group.hid, member_hid: member.hid },
        body: { row_version: member.row_version, left_on: day, ...(sent ? { item: sent } : {}) },
      }),
    );
    if (result.ok) onEnded(result.value, sent);
  }

  return (
    <section className="panel t-panel" aria-labelledby="end-member">
      <h3 id="end-member">End the membership of {name}</h3>
      <p className="hint">
        The membership stays, with the day it ended, and {name} can join again.
        {group.type === "stack" &&
          " Any member may leave, the master too. The stack then has no intended master, or no master seen, until one is recorded again."}
      </p>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={known} onReload={onReload} />
        <div className="fields">
          <TextField
            label="Left on"
            name="left_on"
            type="date"
            value={day}
            onChange={setDay}
            required
            error={refused.left_on}
            hint={`Today or before, and not before the day it joined, ${member.joined_on}`}
          />
        </div>
        {stack && (
          <WhatBecomesOfIt
            itemHid={member.item_hid}
            errors={refused}
            // 0.9.8: the condition is given with the end (P-245).
            condition
            onChange={setItem}
            disabled={action.busy}
          />
        )}
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || day === ""}>
            End membership
          </button>
          <button type="button" onClick={onClose} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved holds={day !== today() || item !== null} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

/** The groups nested directly in this one, as the cluster of controllers in its domain. */
function Nested({ group }: { group: DeviceGroup }) {
  return (
    <section aria-labelledby="nested">
      <h2 id="nested">Groups in this group</h2>
      {group.groups.length === 0 ? (
        <p className="muted">No group in {group.name}.</p>
      ) : (
        <ul data-testid="nested-groups">
          {group.groups.map((inner) => (
            <li key={inner.hid}>
              <Link to={groupPath(inner.hid)}>{inner.name}</Link>
              <span className="muted"> · {groupTypeLabel(inner.type)}</span>
            </li>
          ))}
        </ul>
      )}
      {group.type === "controller_domain" && (
        <p className="hint">
          An endpoint's controllers in this domain are its members with the role Controller, and the
          current members of each cluster in it, at any depth. A domain may hold several clusters.
          An endpoint that fails over between them is a member of the domain alone. Its page lists
          each controller with its cluster.
        </p>
      )}
    </section>
  );
}

interface GroupDetailsProps {
  group: DeviceGroup;
  onSaved: () => void;
  onReload: () => void;
}

function GroupDetails({ group, onSaved, onReload }: GroupDetailsProps) {
  const { lists, error, ready } = useGroupLists(group.row_version);
  const specs = useMemo(() => groupSpecs(lists, group, group.type), [lists, group]);
  // A group nested in another has the location and the plan of that group unless it has
  // its own: the form says which it is, and how to have the one from above again.
  const where = group.effective.location_hid;
  const going = group.effective.planned_location_hid;
  const owning = group.effective.owner_hid;
  const above = aboveGroup(group);
  const hints: Record<string, string> = {};
  for (const [field, kind, own, inForce] of [
    ["owner_hid", "owner", group.owner_hid, owning],
    ["location_hid", "location", group.location_hid, where],
    ["planned_location_hid", "planned", group.planned_location_hid, going],
  ] as const) {
    const said = descentHint(kind, "group", own, inForce, above);
    const usual = specs.find((spec) => spec.name === field)?.hint ?? "";
    if (said) hints[field] = [usual, said].filter(Boolean).join(" ");
  }
  return (
    <section aria-labelledby="details">
      <h2 id="details">Details</h2>
      <Problem error={error} />
      {!ready && <UnderWay words={LOADING} />}
      {ready && group.type === "cluster" && <ManagedAsHelp />}
      {ready && (
        <EditForm<DeviceGroup, Schemas["DeviceGroupPatch"]>
          specs={specs}
          record={group}
          hints={hints}
          notes={{
            ...(group.operator_hid
              ? {}
              : {
                  operator_hid: (
                    <OperatorNote effective={group.effective.operator_hid} what="group" />
                  ),
                }),
            ...(isFromAbove(owning)
              ? {
                  owner_hid: (
                    <OwnerNote
                      effective={owning}
                      from={ownerSource(owning, groupAbove(group))}
                      what="group"
                    />
                  ),
                }
              : {}),
            ...(isFromAbove(where)
              ? { location_hid: <PlaceNote kind="location" effective={where} what="group" /> }
              : {}),
            ...(isFromAbove(going)
              ? {
                  planned_location_hid: <PlaceNote kind="planned" effective={going} what="group" />,
                }
              : {}),
          }}
          save={(body) =>
            api.request("patch", "/api/v1/device-groups/{hid}", { path: { hid: group.hid }, body })
          }
          onSaved={onSaved}
          onReload={onReload}
        />
      )}
    </section>
  );
}

interface GroupStatusProps {
  group: DeviceGroup;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/** Retire a group, or bring a retired one back. Nothing is ever deleted. */
function GroupStatus({ group, onChanged, onReload }: GroupStatusProps) {
  const action = useAction(group.row_version, group.hid);
  // 0.9.8: a stack or a cluster that something runs on is not retired: the question names
  // what does, and the server refuses it as well, naming the same (P-247).
  const hosted = useHostedQuestion("device_group", group.hid, group.hosted_count);

  async function retire() {
    const result = await action.run(() =>
      api.request("post", "/api/v1/device-groups/{hid}/retire", {
        path: { hid: group.hid },
        body: { row_version: group.row_version },
      }),
    );
    if (result.ok) onChanged("Group retired. Its memberships ended today.");
  }

  /** Bring the group back: as it was, or with another location, or none, in the same change. */
  async function bringBack(location?: string | null) {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/device-groups/{hid}", {
        path: { hid: group.hid },
        body: {
          row_version: group.row_version,
          record_status: "active",
          ...(location === undefined ? {} : { location_hid: location }),
        },
      }),
    );
    if (result.ok) onChanged("Group brought back.");
  }

  return (
    <section aria-labelledby="retire">
      <h2 id="retire">{group.record_status === "retired" ? "Retired" : "Retire"}</h2>
      <Problem error={action.error} onReload={onReload} labels={{ record_status: "" }} />
      {group.record_status === "retired" ? (
        <>
          <p>
            This group is retired. Its record and past memberships stay. Brought back, it has no
            member until members are added again.
          </p>
          <p className="actions">
            <button type="button" onClick={() => bringBack()} disabled={action.busy}>
              Bring back as active
            </button>
          </p>
          {refusedForItsPlace(action.error) && (
            <BringBackElsewhere
              what="group"
              blank="No location"
              busy={action.busy}
              onBringBack={bringBack}
            />
          )}
        </>
      ) : (
        <>
          <p>
            Retiring a group ends its memberships today, so its items can join another. The record
            and the memberships stay, and the group can be brought back.
          </p>
          <p className="actions">
            <ConfirmButton
              label="Retire group"
              title={retireWhat(group.name)}
              confirmLabel="Retire group"
              onConfirm={retire}
              disabled={action.busy}
              onOpen={hosted.onOpen}
              confirmDisabled={!hosted.ready || hosted.count > 0}
            >
              {hosted.shown}
              {/* Where something runs on it, it is not retired: only why is said (review). */}
              {!(group.hosted_count > 0 && (!hosted.ready || hosted.count > 0)) && (
                <p>
                  {group.member_count > 0
                    ? `The ${plural(group.member_count, "current membership")} of ${group.name} will end today.`
                    : "The group has no current member."}
                </p>
              )}
            </ConfirmButton>
          </p>
        </>
      )}
    </section>
  );
}
