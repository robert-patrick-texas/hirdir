// Circuits (P-145 to P-154): the grid of circuits, the form for a new one, and the page of
// each, which says whom to call first (P-402).

import { useMemo, useState } from "react";
import { Link, NavLink, useParams, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { CircuitContacts } from "../components/CircuitContacts";
import {
  CircuitCosts,
  CircuitDevices,
  CircuitFacts,
  CircuitGroupsOf,
  CircuitSegments,
  CircuitSides,
  WhereItCounts,
} from "../components/CircuitParts";
import { CircuitsGrid } from "../components/CircuitsGrid";
import { CircuitBand, CircuitFigures, CircuitHead } from "../components/CircuitTop";
import { Created, useGoToMade } from "../components/Created";
import { History } from "../components/History";
import { InOtherSystems } from "../components/InOtherSystems";
import {
  CIRCUIT_FORM_AT,
  ItemForms,
  OpenedForm,
  useAddressed,
  useForms,
} from "../components/ItemForms";
import type { MoreChoice } from "../components/MoreMenu";
import { PartLines } from "../components/Part";
import { Notice, Problem } from "../components/Problem";
import { CreateForm, EditForm } from "../components/RecordForm";
import { References } from "../components/References";
import { Retire } from "../components/Retire";
import { UnderWay } from "../components/UnderWay";
import {
  CIRCUIT_TYPE_LIST,
  CIRCUIT_WORDS,
  type Circuit,
  circuitPath,
  letsGoOf,
  mbpsText,
  networkOption,
  networksOnly,
  retiredText,
  SIDE_DATES,
  SIDES,
  type Side,
  type SideDate,
  sideLabel,
  switchesOf,
  zDateHint,
} from "../lib/circuits";
import { type Loaded, useLoad, useReloadOn, useTitle } from "../lib/hooks";
import {
  EVERY,
  useChoices,
  useOwnerOptions,
  useSettings,
  useTags,
  useVendorOptions,
  whole,
  withCurrent,
} from "../lib/lists";
import { choiceOptions, SETTABLE_STATUSES } from "../lib/options";
import { ownerOption } from "../lib/owners";
import { goToButton } from "../lib/parts";
import type { FieldSpec, FormValues, Option } from "../lib/patch";
import { allows } from "../lib/roles";
import { LOADING, saved, TAG_HINT } from "../lib/words";

type Choice = Schemas["ChoiceOut"];

/** The second row of navigation on the pages of circuits and of circuit groups. */
export function CircuitsNav() {
  return (
    <nav className="sub" aria-label="Circuits">
      <ul>
        <li>
          <NavLink to="/circuits">Circuits</NavLink>
        </li>
        <li>
          <NavLink to="/circuit-groups">Circuit groups</NavLink>
        </li>
      </ul>
    </nav>
  );
}

/**
 * 0.9.18: the networks a Z side may name, the circuit groups of the kind Network that are
 * not retired, by name with their carrier (P-320 (6)).
 */
function useNetworkOptions() {
  return useLoad("network-options", async (signal) => {
    const items = await whole((offset) =>
      api.request("post", "/api/v1/circuit-groups/query", {
        body: {
          filter: networksOnly() as unknown as Record<string, unknown>,
          sort: ["name"],
          limit: EVERY,
          offset,
          include_archived: false,
          include_drafts: true,
        },
        signal,
      }),
    );
    return items.map(networkOption);
  });
}

/** The lists the form of a circuit offers, read once for the page. */
function useCircuitLists(version = 0) {
  const choices = useChoices();
  const vendors = useVendorOptions();
  const owners = useOwnerOptions();
  const tags = useTags();
  const networks = useNetworkOptions();
  // 0.9.23: quietly, as the record has changed: an owner made meanwhile is offered.
  useReloadOn(version, () => {
    for (const list of [choices, vendors, owners, tags, networks]) list.refresh();
  });
  // The same object while what was read stays the same, so that the fields are made once.
  const lists = useMemo(
    () => ({
      choices: choices.data,
      vendors: vendors.data,
      owners: owners.data,
      tags: (tags.data ?? []).map((tag) => tag.label),
      networks: networks.data,
    }),
    [choices.data, vendors.data, owners.data, tags.data, networks.data],
  );
  return {
    lists,
    error: choices.error ?? vendors.error ?? owners.error ?? tags.error ?? networks.error,
    ready:
      !choices.loading && !vendors.loading && !owners.loading && !tags.loading && !networks.loading,
  };
}

interface Lists {
  choices: readonly Choice[] | undefined;
  vendors: readonly Option[] | undefined;
  owners: readonly Option[] | undefined;
  tags: readonly string[];
  networks: readonly Option[] | undefined;
}

// 0.9.20: which way is down (P-330). 0.9.27: a rate has no side (P-388).
const DOWN = "The download rate: what each end receives.";
const UP = "The upload rate: what each end sends.";

const NOTE_HINT =
  "Where it ends: carrier network, cloud on-ramp, demarc in the basement. Needed where the side has no location.";
// 0.9.18: a Z side names a location, a carrier network, or neither (P-320 (6)).
const Z_NOTE_HINT =
  "Where it ends: a hand-off at the carrier, a cloud on-ramp, demarc in the basement. Needed where the Z side names neither a location nor a carrier network.";

/**
 * 0.9.18: what is said beneath a date of a side, by whether that side's dates decide
 * whether the circuit is in service and the months its cost counts, as `cost_side` says
 * (P-320 (4)).
 */
function dateHint(name: SideDate, deciding: boolean): string | undefined {
  if (name === "activated_on") {
    return deciding
      ? "The carrier bills it from this day: the dates of this side say whether it is in service."
      : "The day this side was activated. The other side's dates say whether it is in service and when it is billed.";
  }
  if (name === "disconnected_on") {
    return deciding
      ? "The last day it was in service."
      : "The last day this side was in service. The other side's dates say whether the circuit is.";
  }
  return undefined;
}

/**
 * 0.9.18: the three dates of a side, beneath its location (P-317, P-320). A blank date of
 * the Z side says what it is read as: the A side's, as the form holds it now. What a
 * date means follows the side whose dates decide, as the form holds it now.
 */
function dateSpecs(side: Side, deciding: (values: FormValues) => Side): FieldSpec[] {
  return SIDE_DATES.map(({ name, label }) => ({
    name: `${side}_${name}`,
    label: `${sideLabel(side)}: ${label.toLowerCase()}`,
    kind: "date",
    hintFrom: (values: FormValues) => {
      const said = [
        dateHint(name, deciding(values) === side),
        side === "z"
          ? zDateHint(String(values[`z_${name}`] ?? ""), String(values[`a_${name}`] ?? ""))
          : undefined,
      ].filter(Boolean);
      return said.length > 0 ? said.join(" ") : undefined;
    },
  }));
}

/**
 * The fields of a circuit, for the form that makes one and for the one that changes it.
 * The speed is entered as the port, and the rates down and up, which are left blank for
 * the full rate of the port. A side is a location, chosen as a location is chosen
 * elsewhere, or none and a note of where it ends. The side its cost counts at is chosen
 * when it is made, and switched on its page.
 */
function circuitSpecs(lists: Lists, record: Circuit | null, settingSide: string): FieldSpec[] {
  const making = record === null;
  // 0.9.18: the carrier network a Z side reaches, offered beside its location; choosing
  // one lets go of the other, which comes back as the choice is undone, a Z side naming a
  // location, a carrier network or neither (P-320 (6)).
  const network = record?.z_group ? networkOption(record.z_group) : null;
  const networkSpec: FieldSpec = {
    name: "z_group_hid",
    label: "Z side: carrier network",
    kind: "choice",
    blank: "No carrier network",
    options: withCurrent(lists.networks, network),
    hint: "The carrier's network it reaches, in place of a location: a circuit group of the kind Network, under its carrier.",
    fills: letsGoOf("z_location_hid"),
  };
  // The side whose dates decide, as the form holds it now: the one chosen for a new
  // circuit, or the setting's; the record's for one there is.
  const deciding = (values: FormValues): Side => {
    if (record) return record.cost_side === "z" ? "z" : "a";
    const chosen =
      values.cost_side === "" || values.cost_side === undefined ? settingSide : values.cost_side;
    return chosen === "z" ? "z" : "a";
  };
  const sideFields = SIDES.flatMap(({ value: side, label }): FieldSpec[] => {
    const at = record ? (side === "a" ? record.a_side : record.z_side) : null;
    return [
      {
        name: `${side}_location_hid`,
        label: `${label}: location`,
        kind: "location",
        blank:
          side === "z"
            ? "No location: it ends outside the network, or at a carrier network below"
            : "No location: it ends outside the network",
        options: at ? [{ value: at.location_hid, label: at.path }] : [],
        heading: label,
        ...(side === "z" ? { fills: letsGoOf("z_group_hid") } : {}),
      },
      ...(side === "z" ? [networkSpec] : []),
      {
        name: `${side}_note`,
        label: `${label}: note`,
        kind: "text",
        maxLength: 200,
        hint: side === "z" ? Z_NOTE_HINT : NOTE_HINT,
      },
      ...dateSpecs(side, deciding),
    ];
  });
  const owner = record?.owner
    ? ownerOption({ ...record.owner, exception_reason: record.owner_exception_reason })
    : null;
  return [
    {
      name: "name",
      label: "Name",
      kind: "text",
      required: true,
      maxLength: 200,
      heading: "Circuit",
    },
    {
      name: "enterprise_circuit_id",
      label: "Enterprise circuit ID",
      kind: "text",
      maxLength: 100,
      hint: "The enterprise's own ID, assigned locally. No two circuits have the same one.",
    },
    {
      name: "circuit_type",
      label: "Type",
      kind: "choice",
      blank: "No type",
      options: choiceOptions(lists.choices, CIRCUIT_TYPE_LIST, record?.circuit_type ?? null),
    },
    { name: "description", label: "Description", kind: "longtext", maxLength: 10000 },
    {
      name: "port_mbps",
      label: "Port speed (Mbps)",
      kind: "decimal",
      places: 2,
      hint: "The speed of the physical interface: 1000 for 1G.",
      heading: "Speed",
    },
    {
      name: "down_mbps",
      label: "Rate down (Mbps)",
      kind: "decimal",
      places: 2,
      hint: `${DOWN} Blank: the full rate of the port.`,
    },
    {
      name: "up_mbps",
      label: "Rate up (Mbps)",
      kind: "decimal",
      places: 2,
      hint: `${UP} Blank: the full rate of the port.`,
    },
    ...sideFields,
    ...(making
      ? [
          {
            name: "cost_side",
            label: "Its cost counts at",
            kind: "choice",
            blank: `As the setting says: the ${sideLabel(settingSide === "z" ? "z" : "a")}`,
            options: SIDES,
            hint: "The side whose site its cost and support weight count at. Switch it on the circuit's page.",
            heading: "Where it counts",
          } satisfies FieldSpec,
        ]
      : []),
    {
      name: "carrier_hid",
      label: "Carrier",
      kind: "choice",
      blank: "No carrier",
      options: withCurrent(
        lists.vendors,
        record?.carrier ? { value: record.carrier.hid, label: record.carrier.name } : null,
      ),
      hint: "The primary carrier, or another vendor that provides it. The circuit's page holds the segments of its path, each with its carrier.",
      heading: "Carrier and billing",
    },
    {
      name: "carrier_circuit_id",
      label: "Carrier circuit ID",
      kind: "text",
      maxLength: 100,
      hint: "The ID the primary carrier gives it, where it gives one.",
    },
    { name: "billing_account", label: "Billing account", kind: "text", maxLength: 200 },
    { name: "billing_contract", label: "Billing contract", kind: "text", maxLength: 200 },
    making
      ? {
          name: "production",
          label: "Carries production",
          kind: "choice",
          options: [
            { value: "true", label: "Yes" },
            { value: "false", label: "No" },
          ],
          hint: "Whether it carries the enterprise's production work. It changes nothing of what it costs.",
          heading: "Its standing",
        }
      : {
          name: "production",
          label: "Carries production",
          kind: "boolean",
          hint: "Whether it carries the enterprise's production work. It changes nothing of what it costs.",
          heading: "Its standing",
        },
    {
      name: "support_weight",
      label: "Support weight",
      kind: "decimal",
      places: 2,
      hint: "The work it adds. Blank: the default of circuits, where an Admin has set one.",
    },
    {
      name: "owner_hid",
      label: "Owner",
      kind: "choice",
      blank: "No owner",
      options: withCurrent(lists.owners, owner),
      hint: "The person or team responsible for it, its main stakeholder. A tag or the notes say who pays for it.",
    },
    {
      name: "record_status",
      label: "Record status",
      kind: "choice",
      options: SETTABLE_STATUSES,
      hint: "Counts and default views leave out drafts.",
    },
    {
      name: "tags",
      label: "Tags",
      kind: "set",
      options: [...new Set([...lists.tags, ...(record?.tags ?? [])])].map((label) => ({
        value: label,
        label,
      })),
      hint: TAG_HINT,
    },
    { name: "notes", label: "Notes", kind: "longtext", maxLength: 10000 },
  ];
}

/** What the form of a new circuit sends: whether it carries production comes as text. */
type NewCircuitBody = Omit<Schemas["CircuitCreate"], "production"> & { production?: string };

function NewCircuit({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (circuit: Circuit) => void;
}) {
  const { lists, error, ready } = useCircuitLists();
  const settings = useSettings();
  const settingSide = String(
    settings.data?.find((setting) => setting.key === "circuit_cost_side")?.value ?? "a",
  );
  const specs = useMemo(() => circuitSpecs(lists, null, settingSide), [lists, settingSide]);
  if (!ready || settings.loading) {
    return <UnderWay words={LOADING} />;
  }
  return (
    <>
      <Problem error={error ?? settings.error} />
      <CreateForm<NewCircuitBody, Circuit>
        title="New circuit"
        specs={specs}
        start={{ production: "true", record_status: "active" }}
        create={({ production, ...body }) =>
          api.request("post", "/api/v1/circuits", {
            body: { ...body, production: production !== "false" },
          })
        }
        onCreated={onCreated}
        onCancel={onCancel}
        submitLabel="Create circuit"
      />
    </>
  );
}

/**
 * Circuits: the grid of circuits, filtered, sorted and exported by the server as the
 * item grid is, and the form for a new one. A link may bring a filter in its address,
 * as a row of the report of what circuits cost does, and ask for drafts and retired ones.
 */
export function Circuits() {
  useTitle("Circuits");
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  // As the item grid takes them, `archived=1` and `drafts=1`, or by the names of the
  // list's own parameters, as a row of the report of what circuits cost hands them on.
  const { archived: withArchived, drafts: withDrafts } = switchesOf(params);
  const [adding, setAdding] = useState(false);
  const mayChange = allows(user.role, "inventory");

  return (
    <>
      <CircuitsNav />
      <h1>Circuits</h1>
      <p>
        Telecommunication circuits beside the inventory. Each side is a location, or none where it
        ends outside the network; its carriers are vendors; its devices are items and device groups.
      </p>
      {adding && (
        <NewCircuit
          onCancel={() => setAdding(false)}
          onCreated={(circuit) => goToMade("Circuit", circuit.name, circuitPath(circuit.hid))}
        />
      )}
      <CircuitsGrid
        key={`${startFilter ?? ""} ${withArchived} ${withDrafts}`}
        id="circuits"
        shortFilter="circuit_type:eq:internet effective.down_mbps:lt:100"
        quickFields={CIRCUIT_WORDS}
        startFilter={startFilter}
        startSwitches={
          withArchived || withDrafts
            ? {
                ...(withArchived ? { archived: true } : {}),
                ...(withDrafts ? { drafts: true } : {}),
              }
            : null
        }
        switches
      >
        {mayChange && !adding && (
          <button type="button" className="t-primary" onClick={() => setAdding(true)}>
            New circuit
          </button>
        )}
      </CircuitsGrid>
    </>
  );
}

/** Circuits → one circuit: whom to call first, and one line for each other part (P-402). */
export function CircuitDetail() {
  const { hid = "" } = useParams();
  // Another circuit begins with its own parts closed, its own forms, and nothing said of this one.
  return <OneCircuit key={hid} hid={hid} />;
}

function OneCircuit({ hid }: { hid: string }) {
  const circuit = useLoad(`circuit ${hid}`, (signal) =>
    api.request("get", "/api/v1/circuits/{hid}", { path: { hid }, signal }),
  );
  const choices = useChoices();
  const [done, setDone] = useState("");
  const record = circuit.data;
  useTitle(record ? record.name : "Circuit");

  function changed(text: string) {
    setDone(text);
    circuit.reload();
  }

  const said = (
    <>
      <Problem error={circuit.error} />
      <Problem error={choices.error} />
      <Notice text={done} />
      <Created />
    </>
  );
  return (
    <>
      <CircuitsNav />
      <p className="crumbs">
        <Link to="/circuits">Circuits</Link>
      </p>
      <ItemForms>
        {record ? <CircuitHeading circuit={record} choices={choices.data} /> : <h1>Circuit</h1>}
        {/* In one place before the circuit is read and after it: a live region is there once,
            and is heard (P-411). */}
        {said}
        {record ? (
          <CircuitPage circuit={record} read={circuit} choices={choices.data} onChanged={changed} />
        ) : (
          circuit.loading && <UnderWay words={LOADING} />
        )}
      </ItemForms>
    </>
  );
}

interface CircuitPageProps {
  circuit: Circuit;
  /** The circuit as the page reads it. */
  read: Loaded<Circuit>;
  choices: readonly Choice[] | undefined;
  onChanged: (text: string) => void;
}

/** The head of the page, with what can be done with the circuit. */
function CircuitHeading({ circuit, choices }: Pick<CircuitPageProps, "circuit" | "choices">) {
  const { user } = useAuth();
  const { open } = useForms();
  const inventory = allows(user.role, "inventory");
  const retired = circuit.record_status === "retired";
  const mayEdit = inventory && !retired;
  const more: MoreChoice[] = [
    ...(mayEdit
      ? [
          { label: "Add a cost line", act: () => open("cost") },
          { label: "Connect devices", act: () => open("connect") },
          { label: "Name a contact", act: () => open("contact") },
          { label: "Retire", act: () => goToButton("retire") },
        ]
      : []),
    ...(inventory && retired ? [{ label: "Bring back", act: () => goToButton("retire") }] : []),
  ];

  return <CircuitHead circuit={circuit} choices={choices} mayEdit={mayEdit} more={more} />;
}

/** What stands under the head of the page and what the page says. */
function CircuitPage({ circuit, read, choices, onChanged }: CircuitPageProps) {
  const { user } = useAuth();
  const { asked } = useForms();
  const inventory = allows(user.role, "inventory");
  const retired = circuit.record_status === "retired";
  const mayEdit = inventory && !retired;
  const parts = { circuit, mayEdit, onChanged, read };

  useAddressed(CIRCUIT_FORM_AT, mayEdit);

  return (
    <>
      <CircuitBand circuit={circuit} choices={choices} />
      <CircuitFigures circuit={circuit} />
      {mayEdit && asked.details && (
        <CircuitDetails
          circuit={circuit}
          onSaved={() => onChanged(saved("Circuit"))}
          onReload={read.reload}
        />
      )}
      <CircuitContacts
        circuit={circuit}
        choices={choices}
        mayEdit={mayEdit}
        onChanged={onChanged}
        onReload={read.reload}
      />
      <PartLines>
        <CircuitDevices {...parts} />
        <CircuitSegments {...parts} choices={choices} />
        <CircuitCosts {...parts} />
        <CircuitGroupsOf circuit={circuit} />
        {/* 0.9.0: its own references, as a letter of authorization (P-158). */}
        <References holder={{ kind: "circuit", hid: circuit.hid }} mayEdit={inventory} />
        {/* 0.9.20: its links into external systems, as a carrier's portal (P-341). */}
        <InOtherSystems kind="circuits" hid={circuit.hid} whose={circuit.name} mayEdit={mayEdit} />
        <CircuitSides circuit={circuit} />
        <WhereItCounts
          circuit={circuit}
          mayEdit={mayEdit}
          onChanged={onChanged}
          onReload={read.reload}
        />
        {inventory && (
          <Retire
            record={circuit}
            what="circuit"
            name={circuit.name}
            retired={retired}
            about="Lists and circuit costs leave out a retired circuit, unless asked to show it. Its segments, cost lines, devices and contacts stay on record, and its groups still list it."
            // 0.9.18: by the dates of the side its cost counts at (P-320 (4)).
            retiredAbout={retiredText(circuit)}
            // A refusal to bring it back, of a place or a carrier network that is
            // retired, is of the record as a whole.
            labels={{ record_status: "" }}
            retire={() =>
              api.request("post", "/api/v1/circuits/{hid}/retire", {
                path: { hid: circuit.hid },
                body: { row_version: circuit.row_version },
              })
            }
            bringBack={() =>
              api.request("patch", "/api/v1/circuits/{hid}", {
                path: { hid: circuit.hid },
                body: { row_version: circuit.row_version, record_status: "active" },
              })
            }
            onChanged={onChanged}
            onReload={read.reload}
          />
        )}
        <CircuitFacts
          circuit={circuit}
          choices={choices}
          mayEdit={mayEdit}
          onReload={read.reload}
        />
        {/* Last, as it grows with each change, and would push what stands beneath it. */}
        <History of="circuit" hid={circuit.hid} version={circuit.row_version}>
          <p className="hint">
            The changes of the circuit itself. Its segments, cost lines, devices and contacts are
            records of their own, whose changes are in <Link to="/audit">Audit</Link>.
          </p>
        </History>
      </PartLines>
    </>
  );
}

interface CircuitDetailsProps {
  circuit: Circuit;
  onSaved: () => void;
  onReload: () => void;
}

/** The form for everything about a circuit but the side it counts at. Only what was changed is sent. */
function CircuitDetails({ circuit, onSaved, onReload }: CircuitDetailsProps) {
  const { lists, error, ready } = useCircuitLists(circuit.row_version);
  const specs = useMemo(() => circuitSpecs(lists, circuit, circuit.cost_side), [lists, circuit]);
  const port = circuit.port_mbps ? `${mbpsText(circuit.port_mbps)} Mbps` : "";
  const hints = port
    ? {
        down_mbps: circuit.down_mbps
          ? `${DOWN} Set here. Blank: the full rate of the port.`
          : `${DOWN} Blank: the full rate of the port, ${port}.`,
        up_mbps: circuit.up_mbps
          ? `${UP} Set here. Blank: the full rate of the port.`
          : `${UP} Blank: the full rate of the port, ${port}.`,
      }
    : undefined;
  return (
    <OpenedForm name="details" id="details" title="Details" level={2} ready={ready}>
      <Problem error={error} />
      {!ready && <UnderWay words={LOADING} />}
      {ready && (
        <EditForm<Circuit, Schemas["CircuitPatch"]>
          specs={specs}
          record={circuit}
          {...(hints ? { hints } : {})}
          save={(body) =>
            api.request("patch", "/api/v1/circuits/{hid}", { path: { hid: circuit.hid }, body })
          }
          onSaved={onSaved}
          onReload={onReload}
        />
      )}
    </OpenedForm>
  );
}
