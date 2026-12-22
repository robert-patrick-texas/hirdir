import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { ConfirmButton } from "../components/ConfirmButton";
import { Created, createdState, useCreated } from "../components/Created";
import type { GridColumn } from "../components/grid/columns";
import { DataGrid } from "../components/grid/DataGrid";
import { Links } from "../components/Links";
import { Notice, Problem } from "../components/Problem";
import { CreateForm, EditForm } from "../components/RecordForm";
import { References } from "../components/References";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import { effectiveText, inheritHint, isInherited, sourceHint, sourceLabel } from "../lib/effective";
import { itemsPath } from "../lib/filter";
import { formatTime } from "../lib/format";
import { queryBody } from "../lib/gridQuery";
import { useAction, useLoad, useReloadOn, useTitle } from "../lib/hooks";
import { useChoices, useTags, useVendorOptions, withCurrent } from "../lib/lists";
import { NOTICE } from "../lib/notice";
import {
  CATALOG_KINDS,
  choiceFilterOptions,
  choiceLabel,
  choiceOptions,
  optionLabel,
  RECORD_STATUSES,
  REVIEW_STATUSES,
  SETTABLE_STATUSES,
} from "../lib/options";
import type { FieldSpec, Option } from "../lib/patch";
import { PLATFORM_LIST, platformLabel } from "../lib/platform";
import { allows } from "../lib/roles";
import { oneLink, page } from "../lib/valueLinks";
import { LOADING, retireWhat, SHOW_DRAFTS, SHOW_RETIRED, saved } from "../lib/words";

type Entry = Schemas["CatalogEntryOut"];
type Choice = Schemas["ChoiceOut"];

function entryColumns(choices: readonly Choice[] | undefined): GridColumn<Entry>[] {
  const day = (id: keyof Entry, header: string, hide = true): GridColumn<Entry> => ({
    id,
    header,
    kind: "date",
    value: (entry) => entry[id] as string | null,
    hide,
    width: 130,
  });
  const amount = (id: keyof Entry, header: string, hide = false): GridColumn<Entry> => ({
    id,
    header,
    kind: "number",
    value: (entry) => entry[id] as string | null,
    numeric: true,
    hide,
    width: 150,
  });
  return [
    {
      id: "vendor",
      header: "Vendor",
      kind: "text",
      value: (entry) => entry.vendor.name,
      links: (entry) => oneLink(entry.vendor.name, page("vendor", entry.vendor.hid)),
      width: 150,
    },
    { id: "pid", header: "PID", kind: "text", value: (entry) => entry.pid, link: true, width: 170 },
    {
      // 0.9.20: the other spellings of its PID, and the SNMP identifiers a device of the
      // model answers with (P-337): found by any one of them, and sorted by the first.
      id: "pid_aliases",
      header: "Also known as",
      kind: "text",
      value: (entry) => entry.pid_aliases.join(", "),
      hide: true,
      width: 200,
    },
    {
      id: "sys_object_ids",
      header: "SNMP identifiers",
      kind: "text",
      value: (entry) => entry.sys_object_ids.join(", "),
      mono: true,
      hide: true,
      width: 220,
    },
    {
      id: "model_name",
      header: "Model",
      kind: "text",
      value: (entry) => entry.model_name,
      width: 240,
    },
    {
      id: "kind",
      header: "Kind",
      kind: "choice",
      value: (entry) => optionLabel(CATALOG_KINDS, entry.kind),
      choices: CATALOG_KINDS,
      width: 130,
    },
    {
      id: "type",
      header: "Type",
      kind: "choice",
      value: (entry) => choiceLabel(choices, "catalog_type", entry.type),
      choices: choiceFilterOptions(choices, "catalog_type"),
      width: 140,
    },
    {
      id: "function",
      header: "Function",
      kind: "choice",
      value: (entry) => choiceLabel(choices, "catalog_function", entry.function),
      choices: choiceFilterOptions(choices, "catalog_function"),
      width: 140,
    },
    {
      // 0.9.30: the platform the model usually runs, from the list (P-393).
      id: "platform",
      header: "Platform",
      kind: "choice",
      value: (entry) => platformLabel(choices, entry.platform),
      choices: choiceFilterOptions(choices, PLATFORM_LIST),
      width: 170,
    },
    {
      id: "description",
      header: "Description",
      kind: "text",
      value: (entry) => entry.description,
      hide: true,
    },
    {
      // 0.9.4: how many items are of the model, counted as the item list counts them, a
      // link to them; sorted by the server, and not filtered by (P-180).
      id: "items",
      header: "Items",
      kind: "number",
      field: null,
      sortField: "items",
      column: null,
      value: (entry) => String(entry.items),
      linkTo: (entry) => itemsPath(`catalog_entry_hid:eq:${entry.hid}`),
      numeric: true,
      width: 100,
    },
    amount("est_value", "Estimated value"),
    amount("support_weight", "Support weight"),
    amount("annual_support_cost", "Annual support cost", true),
    {
      id: "stack_discount_pct",
      header: "Stack discount %",
      kind: "number",
      value: (entry) => effectiveText(entry.effective.stack_discount_pct),
      effective: (entry) => entry.effective.stack_discount_pct,
      numeric: true,
      width: 150,
    },
    day("end_of_sale", "End of sale"),
    day("end_of_sw_support", "End of software support"),
    day("end_of_hw_support", "End of hardware support"),
    day("ldos", "LDoS", false),
    {
      // Not to be renewed: every item of the model has it, unless it says otherwise.
      id: "do_not_renew",
      header: "Not to be renewed",
      kind: "boolean",
      value: (entry) => (entry.do_not_renew ? "Yes" : "No"),
      choices: [
        { value: "true", label: "Not to be renewed" },
        { value: "false", label: "Renewed as usual" },
      ],
      hide: true,
      width: 160,
    },
    {
      id: "review_status",
      header: "Review",
      kind: "choice",
      value: (entry) => optionLabel(REVIEW_STATUSES, entry.review_status),
      choices: REVIEW_STATUSES,
      hide: true,
    },
    { id: "tags", header: "Tags", kind: "tags", value: (entry) => entry.tags.join(", ") },
    {
      id: "record_status",
      header: "Record status",
      kind: "choice",
      value: (entry) => optionLabel(RECORD_STATUSES, entry.record_status),
      choices: RECORD_STATUSES,
      hide: true,
    },
    {
      id: "updated_at",
      header: "Changed",
      kind: "timestamp",
      value: (entry) => formatTime(entry.updated_at),
      hide: true,
    },
    {
      id: "vendor_hid",
      header: "Vendor HID",
      kind: "reference",
      // A file names a vendor by its name: no export has this column.
      column: null,
      value: (entry) => entry.vendor_hid,
      mono: true,
      hide: true,
    },
    {
      id: "hid",
      header: "HID",
      kind: "reference",
      value: (entry) => entry.hid,
      mono: true,
      hide: true,
    },
  ];
}

/** The fields of a catalog entry, for the form that makes one and the form that changes one. */
function entrySpecs(lists: {
  vendors: readonly Option[];
  tags: readonly string[];
  choices: readonly Choice[] | undefined;
  entry: Entry | null;
}): FieldSpec[] {
  const { vendors, tags, choices, entry } = lists;
  const labels = [...new Set([...tags, ...(entry?.tags ?? [])])];
  return [
    {
      name: "vendor_hid",
      label: "Vendor",
      kind: "choice",
      required: true,
      options: withCurrent(vendors, entry && { value: entry.vendor.hid, label: entry.vendor.name }),
      ...(entry ? {} : { blank: "Choose a vendor" }),
    },
    {
      name: "pid",
      label: "PID",
      kind: "text",
      required: true,
      maxLength: 100,
      hint: "The product ID as the vendor writes it",
    },
    // 0.9.20: how a file or a tool that looks at a device finds the model (P-337).
    {
      name: "pid_aliases",
      label: "Also known as",
      kind: "lines",
      hint: "Other spellings of its PID, as a device or a file gives them, one to a line. Each finds this model.",
    },
    {
      name: "sys_object_ids",
      label: "SNMP identifiers",
      kind: "lines",
      hint: "The sysObjectID a device of this model answers with, one to a line. One that several models answer belongs on none of them.",
    },
    { name: "model_name", label: "Model name", kind: "text", maxLength: 200 },
    {
      name: "kind",
      label: "Kind",
      kind: "choice",
      options: CATALOG_KINDS,
      // 0.9.8: the three kinds that run on a host, and what may host them (P-246).
      hint: "A virtual machine, a virtual context or a container runs on a host. Its item's form names the host: hardware, a virtual machine, a stack or a cluster.",
    },
    {
      name: "type",
      label: "Type",
      kind: "choice",
      blank: "No type",
      options: choiceOptions(choices, "catalog_type", entry?.type ?? null),
    },
    {
      name: "function",
      label: "Function",
      kind: "choice",
      blank: "No function",
      options: choiceOptions(choices, "catalog_function", entry?.function ?? null),
    },
    {
      // 0.9.30: a blank where no one platform is usual (P-393).
      name: "platform",
      label: "Platform",
      kind: "choice",
      blank: "No platform",
      options: choiceOptions(choices, PLATFORM_LIST, entry?.platform ?? null),
      hint: "The operating system family the model usually runs. Each item has it, unless the item sets its own.",
    },
    { name: "description", label: "Description", kind: "longtext", maxLength: 10000 },
    {
      name: "est_value",
      label: "Estimated value",
      kind: "decimal",
      places: 2,
      hint: "A planning estimate for one unit",
      heading: "What every item of this model inherits",
    },
    {
      name: "support_weight",
      label: "Support weight",
      kind: "decimal",
      places: 2,
      hint: "The relative effort to support one unit",
    },
    {
      name: "annual_support_cost",
      label: "Annual support cost",
      kind: "decimal",
      places: 2,
      hint: "For one unit, for one year",
    },
    { name: "end_of_sale", label: "End of sale", kind: "date" },
    { name: "end_of_sw_support", label: "End of software support", kind: "date" },
    { name: "end_of_hw_support", label: "End of hardware support", kind: "date" },
    { name: "ldos", label: "Last day of support (LDoS)", kind: "date" },
    {
      name: "do_not_renew",
      label: "Not to be renewed",
      kind: "boolean",
      hint: "For a model whose support came with its purchase and is not bought again, such as a telephone of a low price with spares kept. Every item of the model has it, unless the item says otherwise. A renewal of a contract leaves such an item behind: its coverage ends with the present term. With no cover, it is no gap.",
    },
    {
      name: "stack_discount_pct",
      label: "Stack discount %",
      kind: "decimal",
      places: 2,
      hint: "0 to 100. Blank inherits the global setting.",
      heading: "Planning",
    },
    {
      name: "successor_hid",
      label: "Successor",
      // 0.9.6: searched for, not a list of every model (P-200).
      kind: "entry",
      blank: "No successor",
      hint: "The model that replaces this one",
      // A model does not replace itself: the server refuses it, and it is not offered.
      ...(entry ? { exclude: [entry.hid] } : {}),
    },
    { name: "review_status", label: "Review status", kind: "choice", options: REVIEW_STATUSES },
    { name: "record_status", label: "Record status", kind: "choice", options: SETTABLE_STATUSES },
    {
      name: "tags",
      label: "Tags",
      kind: "set",
      options: labels.map((label) => ({ value: label, label })),
    },
  ];
}

/** Catalog: the entries by vendor, and the form for a new one. */
export function Catalog() {
  useTitle("Catalog");
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  const [adding, setAdding] = useState(false);
  const choices = useChoices();
  const columns = useMemo(() => entryColumns(choices.data), [choices.data]);

  return (
    <>
      <h1>Catalog</h1>
      <Problem error={choices.error} />
      {adding && (
        <NewEntry
          choices={choices.data}
          onCancel={() => setAdding(false)}
          onCreated={(entry) => {
            const to = `/catalog/${encodeURIComponent(entry.hid)}`;
            // 0.9.6: its page says it was created (P-204).
            const name = `${entry.vendor.name} ${entry.pid}`;
            navigate(to, { state: createdState({ kind: "Catalog entry", name, to }) });
          }}
        />
      )}
      {choices.loading && <UnderWay words={LOADING} />}
      {!choices.loading && (
        <DataGrid<Entry>
          key={startFilter ?? ""}
          id="catalog"
          noun={["catalog entry", "catalog entries"]}
          entity="catalog_entries"
          columns={columns}
          load={(request, signal) =>
            api.request("post", "/api/v1/catalog-entries/query", {
              body: queryBody(request),
              signal,
            })
          }
          rowId={(entry) => entry.hid}
          rowLink={(entry) => `/catalog/${encodeURIComponent(entry.hid)}`}
          dimmed={(entry) => entry.record_status !== "active"}
          shortFilter="vendor:eq:Cisco pid:glob:C93*"
          quickFields={["pid", "pid_aliases", "model_name"]}
          startFilter={startFilter}
          switches={{ archived: SHOW_RETIRED, drafts: SHOW_DRAFTS }}
        >
          {allows(user.role, "inventory") && !adding && (
            <button type="button" className="t-primary" onClick={() => setAdding(true)}>
              New catalog entry
            </button>
          )}
        </DataGrid>
      )}
    </>
  );
}

interface NewEntryProps {
  choices: readonly Choice[] | undefined;
  onCancel: () => void;
  onCreated: (entry: Entry) => void;
}

function NewEntry({ choices, onCancel, onCreated }: NewEntryProps) {
  const vendors = useVendorOptions();
  const tags = useTags();
  const specs = useMemo(
    () =>
      entrySpecs({
        vendors: vendors.data ?? [],
        tags: (tags.data ?? []).map((tag) => tag.label),
        choices,
        entry: null,
      }),
    [vendors.data, tags.data, choices],
  );
  return (
    <CreateForm<Schemas["CatalogEntryCreate"], Entry>
      title="New catalog entry"
      specs={specs}
      start={{ kind: "hardware", review_status: "reviewed", record_status: "active" }}
      create={(body) => api.request("post", "/api/v1/catalog-entries", { body })}
      onCreated={onCreated}
      onCancel={onCancel}
      submitLabel="Create catalog entry"
    >
      <Problem error={vendors.error ?? tags.error} />
      {vendors.data?.length === 0 && (
        <p className={NOTICE.info}>
          No vendor yet. <Link to="/vendors">Create a vendor</Link> first.
        </p>
      )}
    </CreateForm>
  );
}

/** Catalog → one entry: what is true of every item of the model. */
export function CatalogEntryDetail() {
  const { hid = "" } = useParams();
  const { user } = useAuth();
  const mayEdit = allows(user.role, "inventory");
  const entry = useLoad(`catalog-entry ${hid}`, (signal) =>
    api.request("get", "/api/v1/catalog-entries/{hid}", { path: { hid }, signal }),
  );
  const choices = useChoices();
  const [done, setDone] = useState("");
  const created = useCreated();
  const record = entry.data;
  useTitle(record ? `${record.vendor.name} ${record.pid}` : "Catalog entry");

  function changed(text: string) {
    setDone(text);
    entry.reload();
  }

  return (
    <>
      <p className="crumbs">
        <Link to="/catalog">Catalog</Link>
      </p>
      <h1>
        {record ? `${record.vendor.name} ${record.pid}` : "Catalog entry"}
        {record && record.record_status !== "active" && (
          <span className="badge t-badge t-attention">
            {optionLabel(RECORD_STATUSES, record.record_status)}
          </span>
        )}
      </h1>
      <Problem error={entry.error} />
      <Problem error={choices.error} />
      <Notice text={done} />
      <Created made={created} />
      {entry.loading && !record && <UnderWay words={LOADING} />}
      {record && (
        <>
          <EntryFacts entry={record} choices={choices.data} />
          {/* 0.9.0: the documents of the model, after its links of 0.7.0 (P-162, P-163). */}
          <References holder={{ kind: "catalog_entry", hid: record.hid }} mayEdit={mayEdit}>
            {/* The links of the model, which every item of it shows (D-189). */}
            <Links
              key={`links ${record.hid}`}
              links={record.links}
              record={record}
              what="catalog entry"
              level={3}
              mayEdit={mayEdit && record.record_status !== "retired"}
              save={(links) =>
                api.request("patch", "/api/v1/catalog-entries/{hid}", {
                  path: { hid: record.hid },
                  body: { row_version: record.row_version, links },
                })
              }
              onSaved={() => changed(saved("Links"))}
              onReload={entry.reload}
            />
          </References>
          {mayEdit && record.record_status !== "retired" && (
            <EntryDetails
              key={`details ${record.hid}`}
              entry={record}
              choices={choices.data}
              onSaved={() => changed(saved("Catalog entry"))}
              onReload={entry.reload}
            />
          )}
          {mayEdit && (
            <EntryStatus
              key={`status ${record.hid}`}
              entry={record}
              onChanged={changed}
              onReload={entry.reload}
            />
          )}
        </>
      )}
    </>
  );
}

function EntryFacts({ entry, choices }: { entry: Entry; choices: readonly Choice[] | undefined }) {
  const discount = entry.effective.stack_discount_pct;
  const inherited = isInherited(discount);
  const facts: Array<[label: string, value: string | null]> = [
    ["Model name", entry.model_name],
    ["Kind", optionLabel(CATALOG_KINDS, entry.kind)],
    ["Type", choiceLabel(choices, "catalog_type", entry.type)],
    ["Function", choiceLabel(choices, "catalog_function", entry.function)],
    ["Platform", platformLabel(choices, entry.platform)],
    ["Description", entry.description],
    ["Estimated value", entry.est_value],
    ["Support weight", entry.support_weight],
    ["Annual support cost", entry.annual_support_cost],
    ["End of sale", entry.end_of_sale],
    ["End of software support", entry.end_of_sw_support],
    ["End of hardware support", entry.end_of_hw_support],
    ["Last day of support (LDoS)", entry.ldos],
    ["Review status", optionLabel(REVIEW_STATUSES, entry.review_status)],
    ["Tags", entry.tags.join(", ")],
  ];
  return (
    <section aria-labelledby="entry">
      <h2 id="entry">Catalog entry</h2>
      <p>
        <Link to={itemsPath(`catalog_entry_hid:eq:${entry.hid}`)}>Items of this entry</Link>
      </p>
      <dl className="facts">
        <dt>Vendor</dt>
        <dd>
          <Link to={`/vendors/${encodeURIComponent(entry.vendor.hid)}`}>{entry.vendor.name}</Link>
        </dd>
        <dt>PID</dt>
        <dd>{entry.pid}</dd>
        <FactRow label="Also known as" value={entry.pid_aliases.join(", ")} />
        <dt>SNMP identifiers</dt>
        <dd className="identifiers">
          {entry.sys_object_ids.join("\n") || <span className="muted">—</span>}
        </dd>
        {facts.map(([label, value]) => (
          <FactRow key={label} label={label} value={value} />
        ))}
        <dt>Not to be renewed</dt>
        <dd data-testid="entry-do-not-renew" data-value={entry.do_not_renew ? "true" : "false"}>
          {entry.do_not_renew ? (
            <>
              Yes
              <span className="muted">
                {" "}
                · every item of the model has it, unless it says otherwise:{" "}
                <Link
                  to={itemsPath(`catalog_entry_hid:eq:${entry.hid} effective.do_not_renew:eq:true`)}
                >
                  those that have it
                </Link>
              </span>
            </>
          ) : (
            "No"
          )}
        </dd>
        <dt>Stack discount %</dt>
        <dd data-testid="stack-discount" data-source={discount.source}>
          <span
            className={inherited ? "inherited" : undefined}
            title={sourceHint(discount) || undefined}
          >
            {effectiveText(discount) || "—"}
          </span>
          <span className="muted"> · {sourceLabel(discount)}</span>
        </dd>
        {entry.successor_hid && (
          <>
            <dt>Successor</dt>
            <dd>
              <Link to={`/catalog/${encodeURIComponent(entry.successor_hid)}`}>
                The model that replaces this one
              </Link>
            </dd>
          </>
        )}
        <dt>Changed</dt>
        <dd>
          <Time at={entry.updated_at} />
        </dd>
        <dt>HID</dt>
        <dd className="mono">{entry.hid}</dd>
      </dl>
    </section>
  );
}

function FactRow({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value || <span className="muted">—</span>}</dd>
    </>
  );
}

interface EntryDetailsProps {
  entry: Entry;
  choices: readonly Choice[] | undefined;
  onSaved: () => void;
  onReload: () => void;
}

function EntryDetails({ entry, choices, onSaved, onReload }: EntryDetailsProps) {
  const vendors = useVendorOptions();
  const tags = useTags();
  // 0.9.23: quietly, as the record has changed: a vendor made meanwhile is offered.
  useReloadOn(entry.row_version, () => {
    vendors.refresh();
    tags.refresh();
  });
  const specs = useMemo(
    () =>
      entrySpecs({
        vendors: vendors.data ?? [],
        tags: (tags.data ?? []).map((tag) => tag.label),
        choices,
        entry,
      }),
    [vendors.data, tags.data, choices, entry],
  );
  const discount = entry.effective.stack_discount_pct;
  const hints = {
    stack_discount_pct: `0 to 100. ${inheritHint(
      entry.stack_discount_pct,
      discount.source === "own" ? null : discount,
    )}`,
  };
  const ready = !vendors.loading && !tags.loading;

  return (
    <section aria-labelledby="details">
      <h2 id="details">Details</h2>
      <p className="hint">
        A change to a date or an amount here shows at once on every item of this model that has not
        set its own.
      </p>
      <Problem error={vendors.error ?? tags.error} />
      {!ready && <UnderWay words={LOADING} />}
      {ready && (
        <EditForm<Entry, Schemas["CatalogEntryPatch"]>
          specs={specs}
          record={entry}
          hints={hints}
          save={(body) =>
            api.request("patch", "/api/v1/catalog-entries/{hid}", {
              path: { hid: entry.hid },
              body,
            })
          }
          onSaved={onSaved}
          onReload={onReload}
        />
      )}
    </section>
  );
}

interface EntryStatusProps {
  entry: Entry;
  onChanged: (text: string) => void;
  onReload: () => void;
}

function EntryStatus({ entry, onChanged, onReload }: EntryStatusProps) {
  const action = useAction(entry.row_version, entry.hid);

  async function retire() {
    const result = await action.run(() =>
      api.request("post", "/api/v1/catalog-entries/{hid}/retire", {
        path: { hid: entry.hid },
        body: { row_version: entry.row_version },
      }),
    );
    if (result.ok) onChanged("Catalog entry retired.");
  }

  async function bringBack() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/catalog-entries/{hid}", {
        path: { hid: entry.hid },
        body: { row_version: entry.row_version, record_status: "active" },
      }),
    );
    if (result.ok) onChanged("Catalog entry brought back.");
  }

  return (
    <section aria-labelledby="retire">
      <h2 id="retire">{entry.record_status === "retired" ? "Retired" : "Retire"}</h2>
      <Problem error={action.error} onReload={onReload} />
      {entry.record_status === "retired" ? (
        <>
          <p>This catalog entry is retired. Items of the model keep it.</p>
          <p className="actions">
            <button type="button" onClick={bringBack} disabled={action.busy}>
              Bring back as active
            </button>
          </p>
        </>
      ) : (
        <>
          <p>
            The form of a new item does not offer a retired catalog entry. Items of the model keep
            it, and what they inherit from it.
          </p>
          <p className="actions">
            <ConfirmButton
              label="Retire catalog entry"
              title={retireWhat(`${entry.vendor.name} ${entry.pid}`)}
              confirmLabel="Retire catalog entry"
              onConfirm={retire}
              disabled={action.busy}
            >
              <p>Items of this model keep it. The entry can be brought back.</p>
            </ConfirmButton>
          </p>
        </>
      )}
    </section>
  );
}
