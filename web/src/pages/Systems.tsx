import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { Created, useGoToMade } from "../components/Created";
import type { GridColumn } from "../components/grid/columns";
import { DataGrid } from "../components/grid/DataGrid";
import { Notice, Problem } from "../components/Problem";
import { CreateForm, EditForm } from "../components/RecordForm";
import { ChangeRegistration } from "../components/Registrations";
import { Retire } from "../components/Retire";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import { formatTime, plural } from "../lib/format";
import { queryParams } from "../lib/gridQuery";
import { removedElsewhere, toApiError, useLoad, useRemoved, useTitle } from "../lib/hooks";
import { useChoices, useVendorOptions, withCurrent } from "../lib/lists";
import {
  choiceFilterOptions,
  choiceLabel,
  choiceOptions,
  optionLabel,
  RECORD_STATUSES,
  SETTABLE_STATUSES,
} from "../lib/options";
import type { FieldSpec, FormValues, Option } from "../lib/patch";
import { allows } from "../lib/roles";
import {
  type ExternalSystem,
  GENERAL,
  IDENTIFIES,
  INTEGRATIONS,
  leftOutHint,
  linkHint,
  OWN_STATE,
  OWN_STATES,
  passText,
  REGISTERED,
  REGISTRATION_STATUSES,
  type Registration,
  registeredPath,
  registeredRecord,
  registrationStatus,
  SHOWS_ON,
  SYSTEM_KIND_LIST,
  showsOnHint,
  showsOnText,
  startingKind,
  systemPath,
  withRegisteredKinds,
} from "../lib/systems";
import { oneLink, page } from "../lib/valueLinks";
import { LOADING, SHOW_ARCHIVED, SHOW_DRAFTS, saved } from "../lib/words";

type Choice = Schemas["ChoiceOut"];

/**
 * The columns of the list of systems. 0.9.3: a kind is shown by its label in the list
 * `system_kind`, a value that is no longer offered among them, and filtered by any of its
 * values (P-170).
 */
const systemColumns = (choices: readonly Choice[] | undefined): GridColumn<ExternalSystem>[] => [
  {
    id: "name",
    header: "Name",
    kind: "text",
    value: (system) => system.name,
    link: true,
    width: 220,
  },
  {
    id: "kind",
    header: "Kind",
    kind: "choice",
    value: (system) => choiceLabel(choices, SYSTEM_KIND_LIST, system.kind),
    choices: choiceFilterOptions(choices, SYSTEM_KIND_LIST),
    width: 190,
  },
  {
    // 0.9.20: how far hirdir works with it (P-341).
    id: "integration",
    header: "Integration",
    kind: "choice",
    value: (system) => optionLabel(INTEGRATIONS, system.integration),
    choices: INTEGRATIONS,
    width: 130,
  },
  {
    // The vendor whose system it is, as a carrier's portal.
    id: "vendor.name",
    header: "Vendor",
    kind: "text",
    column: "vendor",
    value: (system) => system.vendor,
    links: (system) => oneLink(system.vendor, page("vendor", system.vendor_hid)),
    width: 180,
  },
  {
    // How many records are registered with it, those removed not counted.
    id: "registrations",
    header: "Registrations",
    kind: "integer",
    field: null,
    sortField: "registrations",
    column: null,
    value: (system) => String(system.registrations),
    numeric: true,
    width: 140,
  },
  { id: "url", header: "URL", kind: "text", value: (system) => system.url, width: 280 },
  { id: "notes", header: "Notes", kind: "text", value: (system) => system.notes, width: 320 },
  {
    id: "short_name",
    header: "Short name",
    kind: "text",
    value: (system) => system.short_name,
    hide: true,
    width: 160,
  },
  {
    // The kinds of record it shows on: sorted by the first of them.
    id: "shows_on",
    header: "Shows on",
    kind: "text",
    field: null,
    sortField: "shows_on",
    value: (system) => showsOnText(system.shows_on),
    hide: true,
    width: 220,
  },
  {
    id: "record_status",
    header: "Record status",
    kind: "choice",
    value: (system) => optionLabel(RECORD_STATUSES, system.record_status),
    choices: RECORD_STATUSES,
    hide: true,
  },
  {
    id: "updated_at",
    header: "Changed",
    kind: "timestamp",
    value: (system) => formatTime(system.updated_at),
    hide: true,
  },
  {
    id: "hid",
    header: "HID",
    kind: "reference",
    value: (system) => system.hid,
    mono: true,
    hide: true,
  },
];

/** What a form holds of a field of text. */
const held = (values: FormValues, name: string): string => {
  const value = values[name];
  return typeof value === "string" ? value : "";
};
const kindsTicked = (values: FormValues): string[] =>
  Array.isArray(values.shows_on) ? values.shows_on : [];
/** Whether the form is of a system that shows on records: a general one shows on none. */
const shows = (values: FormValues) =>
  held(values, "integration") !== "" && held(values, "integration") !== GENERAL;

/**
 * The fields of a system. The kinds offered are the active values of the list, with
 * their labels; a system that holds one no longer offered is offered it too, marked as
 * inactive, so that a change of anything else keeps it. A new system may be given none.
 *
 * 0.9.20: how far hirdir works with it, and for a system that is more than general what it
 * shows on, whose it is and the address of its links; for a registered one what it knows
 * a thing by, which an Admin alone changes from what its kind gives (P-341, P-349).
 */
function systemSpecs(
  choices: readonly Choice[] | undefined,
  vendors: readonly Option[] | undefined,
  record: ExternalSystem | null,
  admin: boolean,
  /** How many items and device groups have an ID in it while it is linked. */
  idsHeld = 0,
): FieldSpec[] {
  const kind: FieldSpec = record
    ? {
        name: "kind",
        label: "Kind",
        kind: "choice",
        options: choiceOptions(choices, SYSTEM_KIND_LIST, record.kind),
      }
    : {
        name: "kind",
        label: "Kind",
        kind: "choice",
        blank: "None given",
        options: choiceOptions(choices, SYSTEM_KIND_LIST),
        hint: leftOutHint(choices),
      };
  const identifies: FieldSpec = {
    name: "identifies",
    label: "It knows an item by",
    kind: "choice",
    options: IDENTIFIES,
    when: (values) => held(values, "integration") === REGISTERED,
    ...(record
      ? {}
      : {
          blank: "As its kind has it",
          hint: "Left blank: its hardware for a cloud service or an SDN controller, its name and address for any other.",
        }),
  };
  // What another role may not change is shown to be read, and nothing of it is sent.
  if (!admin) {
    identifies.hint = undefined;
    identifies.shownAs = (values) =>
      held(values, "integration") === REGISTERED
        ? `${record ? optionLabel(IDENTIFIES, record.identifies) : "As its kind has it"}. An Admin changes it.`
        : undefined;
  }
  return [
    {
      name: "name",
      label: "Name",
      kind: "text",
      required: true,
      maxLength: 200,
      hint: "Its name in this inventory. Find its records with registration.system:eq:<name>",
    },
    {
      name: "short_name",
      label: "Short name",
      kind: "text",
      maxLength: 40,
      hint: record
        ? "Its name in a file written for it: lower-case letters, digits and hyphens. A registered system has one."
        : "Its name in a file written for it: lower-case letters, digits and hyphens. Left blank, the server makes it from the name.",
    },
    kind,
    {
      name: "url",
      label: "URL",
      kind: "text",
      maxLength: 2000,
      hint: "Where the system is reached.",
    },
    {
      name: "integration",
      label: "Integration",
      kind: "choice",
      options: INTEGRATIONS,
      hintFrom: (values) =>
        held(values, "integration") === REGISTERED ? passText(idsHeld) : undefined,
      fills: (value, before) => ({
        shows_on: withRegisteredKinds(String(value), kindsTicked(before)),
      }),
    },
    {
      name: "shows_on",
      label: "Shows on",
      kind: "set",
      options: SHOWS_ON,
      when: shows,
      hint: "The pages it shows on.",
      hintFrom: (values) =>
        showsOnHint(held(values, "integration"), held(values, "vendor_hid"), kindsTicked(values)),
    },
    {
      name: "vendor_hid",
      label: "Vendor",
      kind: "choice",
      blank: "No vendor's",
      options: withCurrent(
        vendors,
        record?.vendor_hid ? { value: record.vendor_hid, label: record.vendor ?? "" } : null,
      ),
      when: shows,
      hint: "Whose system it is, such as a carrier's portal. It then shows only on that vendor's records.",
    },
    {
      name: "link_template",
      label: "Link to a record",
      kind: "text",
      maxLength: 2000,
      when: shows,
      hint: "The address of a record's page there, as https://monitor.example.com/devices?hid={hid}. Left blank, each link leads to the URL.",
      hintFrom: (values) => linkHint(kindsTicked(values)),
    },
    identifies,
    { name: "notes", label: "Notes", kind: "longtext", maxLength: 10000 },
    { name: "record_status", label: "Record status", kind: "choice", options: SETTABLE_STATUSES },
  ];
}

/**
 * External systems: the monitoring tools, SDN controllers, cloud services, portals and the
 * like that the team uses, each with how far hirdir works with it and how many records
 * are registered with it.
 */
export function Systems() {
  useTitle("External systems");
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  const [adding, setAdding] = useState(false);
  const choices = useChoices();
  const vendors = useVendorOptions();
  const columns = useMemo(() => systemColumns(choices.data), [choices.data]);

  return (
    <>
      <h1>External systems</h1>
      <p>
        The other systems the team uses: a monitoring tool, an SDN controller, a carrier's portal. A
        general system is only named here. A linked one shows a link on the records it relates to. A
        registered one also takes items and device groups, each by a box on the record's page.
      </p>
      <Problem error={choices.error ?? vendors.error} />
      {adding && choices.data && vendors.data && (
        <CreateForm<Schemas["ExternalSystemCreate"], ExternalSystem>
          title="New external system"
          specs={systemSpecs(choices.data, vendors.data, null, allows(user.role, "admin"))}
          start={{
            kind: startingKind(choices.data),
            integration: GENERAL,
            record_status: "active",
          }}
          create={(body) => api.request("post", "/api/v1/external-systems", { body })}
          onCreated={(system) => goToMade("External system", system.name, systemPath(system.hid))}
          onCancel={() => setAdding(false)}
          submitLabel="Create system"
        />
      )}
      {choices.loading && <UnderWay words={LOADING} />}
      {!choices.loading && (
        <DataGrid<ExternalSystem>
          key={startFilter ?? ""}
          id="external-systems"
          noun={["system", "systems"]}
          entity="external_systems"
          columns={columns}
          load={(request, signal) =>
            api.request("get", "/api/v1/external-systems", { query: queryParams(request), signal })
          }
          rowId={(system) => system.hid}
          rowLink={(system) => systemPath(system.hid)}
          dimmed={(system) => system.record_status !== "active"}
          shortFilter="kind:eq:monitoring"
          quickFields={["name"]}
          startFilter={startFilter}
          switches={{ archived: SHOW_ARCHIVED, drafts: SHOW_DRAFTS }}
        >
          {allows(user.role, "inventory") && !adding && (
            <button type="button" className="t-primary" onClick={() => setAdding(true)}>
              New system
            </button>
          )}
        </DataGrid>
      )}
    </>
  );
}

const REGISTRATION_COLUMNS: GridColumn<Registration>[] = [
  {
    // What is registered, an item or a group, by the name it is shown by.
    id: "holder",
    header: "Record",
    kind: "text",
    column: ["item", "group"],
    value: (registration) => registeredRecord(registration)?.name,
    hint: (registration) => registeredRecord(registration)?.kind,
    link: true,
    width: 240,
  },
  {
    // Filled for a registration of a device group, as that of a stack: blank for an item.
    id: "group.name",
    header: "Device group",
    kind: "text",
    column: "group",
    value: (registration) => registration.group?.name,
    links: (registration) =>
      oneLink(registration.group?.name, page("device_group", registration.group?.hid)),
    width: 200,
  },
  {
    id: "item.serial_number",
    header: "Serial number",
    kind: "text",
    column: null,
    value: (registration) => registration.item?.serial_number,
    mono: true,
    width: 150,
  },
  {
    id: "external_id",
    header: "Its ID there",
    kind: "text",
    value: (registration) => registration.external_id,
    mono: true,
    width: 180,
  },
  {
    id: "status",
    header: "Status",
    kind: "choice",
    value: (registration) => optionLabel(REGISTRATION_STATUSES, registration.status),
    hint: (registration) => registrationStatus(registration.status, registration.system.name),
    choices: REGISTRATION_STATUSES,
    width: 130,
  },
  {
    // 0.9.27: what people set in the system for it, where the system gives it (P-389).
    id: "own_admin_state",
    header: OWN_STATE,
    kind: "choice",
    value: (registration) => optionLabel(OWN_STATES, registration.own_admin_state),
    choices: OWN_STATES,
    hide: true,
    width: 160,
  },
  {
    id: "confirmed_at",
    header: "Confirmed",
    kind: "timestamp",
    value: (registration) => formatTime(registration.confirmed_at),
    width: 190,
  },
  {
    id: "updated_at",
    header: "Changed",
    kind: "timestamp",
    column: null,
    value: (registration) => formatTime(registration.updated_at),
    hide: true,
  },
  {
    id: "hid",
    header: "HID",
    kind: "reference",
    value: (registration) => registration.hid,
    mono: true,
    hide: true,
  },
];

/** External systems → one system: what it is, and the records registered with it. */
export function SystemDetail() {
  const { hid = "" } = useParams();
  const { user } = useAuth();
  const mayEdit = allows(user.role, "inventory");
  const system = useLoad(`system ${hid}`, (signal) =>
    api.request("get", "/api/v1/external-systems/{hid}", { path: { hid }, signal }),
  );
  const choices = useChoices();
  const vendors = useVendorOptions();
  const [done, setDone] = useState("");
  const record = system.data;
  // 0.9.20: the IDs that pass to registrations if this linked system is made registered.
  const passing = mayEdit && record?.integration === "linked";
  const idsHeld = useLoad(`ids held ${hid} ${passing}`, async (signal) => {
    if (!passing) return 0;
    const filter = `system_hid:eq:${hid} record_type:in:item,device_group`;
    const query = { filter, limit: 1 };
    return (await api.request("get", "/api/v1/external-ids", { query, signal })).total;
  });
  useTitle(record ? record.name : "External system");
  // Records are registered with a registered system alone (P-349).
  const registers = record?.integration === REGISTERED;
  // 0.9.3: the kind by its label in the list, which a site may have changed (P-170).
  const kind = record ? choiceLabel(choices.data, SYSTEM_KIND_LIST, record.kind) : "";

  function changed(text: string) {
    setDone(text);
    system.reload();
  }

  return (
    <>
      <p className="crumbs">
        <Link to="/systems">External systems</Link>
      </p>
      <h1>
        {record ? record.name : "External system"}
        {record && (
          <span className="badge t-badge" data-testid="system-kind">
            {kind}
          </span>
        )}
        {record && record.record_status !== "active" && (
          <span className="badge t-badge t-attention">
            {optionLabel(RECORD_STATUSES, record.record_status)}
          </span>
        )}
      </h1>
      <Problem error={system.error ?? choices.error ?? vendors.error ?? idsHeld.error} />
      <Notice text={done} />
      <Created />
      {system.loading && !record && <UnderWay words={LOADING} />}
      {record && (
        <>
          <dl className="facts" data-testid="system-facts">
            <dt>Name</dt>
            <dd>{record.name}</dd>
            <dt>Short name</dt>
            <dd>{record.short_name || <span className="muted">—</span>}</dd>
            <dt>Kind</dt>
            <dd data-testid="system-kind-fact">{kind}</dd>
            <dt>URL</dt>
            <dd>
              {record.url && /^https?:\/\//i.test(record.url) ? (
                <a href={record.url} target="_blank" rel="noopener noreferrer">
                  {record.url}
                </a>
              ) : (
                record.url || <span className="muted">—</span>
              )}
            </dd>
            <dt>Integration</dt>
            <dd data-testid="system-integration">
              {optionLabel(INTEGRATIONS, record.integration)}
              <span className="muted">
                {" · "}
                {INTEGRATIONS.find((one) => one.value === record.integration)?.note}
              </span>
            </dd>
            {record.integration !== GENERAL && <ShownFacts system={record} />}
            {registers && (
              <>
                <dt>It knows an item by</dt>
                <dd data-testid="system-identifies">
                  {optionLabel(IDENTIFIES, record.identifies)}
                  <span className="muted">
                    {" · "}
                    {IDENTIFIES.find((one) => one.value === record.identifies)?.note}
                  </span>
                </dd>
                <dt>Registered with it</dt>
                <dd data-testid="system-registrations">
                  {plural(record.registrations, "record")}
                  <span className="muted"> · removed registrations not counted: </span>
                  <Link to={registeredPath("items", record.name)}>the items</Link>
                  <span className="muted"> and </span>
                  <Link to={registeredPath("groups", record.name)}>the device groups</Link>
                  <span className="muted"> in their grids</span>
                </dd>
              </>
            )}
            <dt>Notes</dt>
            <dd>{record.notes || <span className="muted">—</span>}</dd>
            <dt>Record status</dt>
            <dd>{optionLabel(RECORD_STATUSES, record.record_status)}</dd>
            <dt>Changed</dt>
            <dd>
              <Time at={record.updated_at} />
            </dd>
            <dt>HID</dt>
            <dd className="mono">{record.hid}</dd>
          </dl>
          {registers && (
            <SystemRegistrations system={record} mayEdit={mayEdit} onChanged={changed} />
          )}
          {mayEdit && record.record_status !== "retired" && choices.data && vendors.data && (
            <section aria-labelledby="details">
              <h2 id="details">Details</h2>
              <EditForm<ExternalSystem, Schemas["ExternalSystemPatch"]>
                key={record.hid}
                specs={systemSpecs(
                  choices.data,
                  vendors.data,
                  record,
                  allows(user.role, "admin"),
                  idsHeld.data,
                )}
                record={record}
                save={(body) =>
                  api.request("patch", "/api/v1/external-systems/{hid}", {
                    path: { hid: record.hid },
                    body,
                  })
                }
                onSaved={() => changed(saved("System"))}
                onReload={system.reload}
              />
            </section>
          )}
          {mayEdit && (
            <Retire
              key={`status ${record.hid}`}
              record={record}
              what="system"
              name={record.name}
              retired={record.record_status === "retired"}
              about="A retired system takes no new registration. Its registrations stay on record."
              retiredAbout="System retired: it takes no new registration. Its registrations stay on record."
              retire={() =>
                api.request("post", "/api/v1/external-systems/{hid}/retire", {
                  path: { hid: record.hid },
                  body: { row_version: record.row_version },
                })
              }
              bringBack={() =>
                api.request("patch", "/api/v1/external-systems/{hid}", {
                  path: { hid: record.hid },
                  body: { row_version: record.row_version, record_status: "active" },
                })
              }
              onChanged={changed}
              onReload={system.reload}
            />
          )}
        </>
      )}
    </>
  );
}

/** Of a system that shows on records: on which, whose it is, and what its links lead to. */
function ShownFacts({ system }: { system: ExternalSystem }) {
  return (
    <>
      <dt>Shows on</dt>
      <dd data-testid="system-shows-on">
        {showsOnText(system.shows_on) || <span className="muted">Nothing yet</span>}
      </dd>
      <dt>Vendor</dt>
      <dd>
        {system.vendor_hid ? (
          <Link to={`/vendors/${encodeURIComponent(system.vendor_hid)}`}>{system.vendor}</Link>
        ) : (
          <span className="muted">—</span>
        )}
      </dd>
      <dt>Link to a record</dt>
      <dd className={system.link_template ? "mono" : undefined} data-testid="system-link">
        {system.link_template ||
          (system.url ? (
            <span className="muted">The URL</span>
          ) : (
            "None: no link until it has a URL or a record's page address"
          ))}
      </dd>
    </>
  );
}

interface SystemRegistrationsProps {
  system: ExternalSystem;
  mayEdit: boolean;
  onChanged: (text: string) => void;
}

/**
 * The registrations of one system, as a grid: sorted, filtered and paged by the server.
 * A record is registered from its own page; here the registration of a row selected is
 * changed, and one that ends is given the status Removed.
 */
function SystemRegistrations({ system, mayEdit, onChanged }: SystemRegistrationsProps) {
  const [reloads, setReloads] = useState(0);
  // The registration being changed, as the grid had it, or as it was read again since.
  const [editing, setEditing] = useState<Registration | null>(null);

  /**
   * 0.9.27: Reload reads the registration again, and the grid: the form stays, and takes
   * the registration as it is now (P-386). One that cannot be read is left as it was, and
   * a change sent from it is refused again, with Reload. 0.9.33: one that someone else removed
   * is said above the grid, and the form closes (P-397).
   */
  async function readAgain(hid: string) {
    setReloads((count) => count + 1);
    try {
      const now = await api.request("get", "/api/v1/registrations/{hid}", { path: { hid } });
      setEditing((was) => (was?.hid === now.hid ? now : was));
    } catch (thrown) {
      if (toApiError(thrown).status === 404) removed.heard(removedElsewhere());
    }
  }

  // 0.9.27: a registration that someone else removed meanwhile is said above the grid, and the
  // grid is read again. The form holds a copy of it, and closes (P-386).
  const removed = useRemoved(() => {
    setEditing(null);
    setReloads((count) => count + 1);
  });

  const within = useMemo(
    () => ({ filter: { field: "system_hid", op: "eq" as const, value: system.hid } }),
    [system.hid],
  );
  return (
    <section aria-labelledby="system-registrations">
      <h2 id="system-registrations">Registrations</h2>
      <p>
        The items and device groups registered with {system.name}, removed ones too. To register a
        record, select the system's box under External systems on the record's page.
      </p>
      <Problem error={removed.error} />
      {mayEdit && editing && (
        <ChangeRegistration
          key={editing.hid}
          registration={editing}
          onSaved={() => {
            const name = registeredRecord(editing)?.name ?? "the record";
            setEditing(null);
            setReloads((count) => count + 1);
            onChanged(saved(`Registration of ${name}`));
          }}
          onRemoved={() => {
            const name = registeredRecord(editing)?.name ?? "the record";
            setEditing(null);
            setReloads((count) => count + 1);
            onChanged(
              `Registration of ${name} with ${system.name} removed. The audit trail keeps what it was.`,
            );
          }}
          onGone={removed.heard}
          onReload={() => void readAgain(editing.hid)}
          onClose={() => setEditing(null)}
        />
      )}
      <DataGrid<Registration>
        id="system-registrations"
        noun={["registration", "registrations"]}
        entity="registrations"
        columns={REGISTRATION_COLUMNS}
        within={within}
        reloadKey={reloads}
        load={(request, signal) =>
          api.request("get", "/api/v1/registrations", { query: queryParams(request), signal })
        }
        rowId={(registration) => registration.hid}
        rowLink={(registration) => registeredRecord(registration)?.path ?? systemPath(system.hid)}
        dimmed={(registration) => registration.status === "removed"}
        {...(mayEdit
          ? {
              actions: [
                {
                  label: "Change registration",
                  rowsOnly: true,
                  run: (_chosen, _view, rows) =>
                    setEditing(rows.length === 1 ? (rows[0] ?? null) : null),
                },
              ],
            }
          : {})}
      />
      {mayEdit && (
        <p className="hint">
          Change registration takes one row: select it, then press the button. A registration that
          ends is given the status Removed and stays on record; one that was a mistake is removed
          there.
        </p>
      )}
    </section>
  );
}
