// Circuit groups (P-152): circuits that may land at different sites, looked at and costed
// together, such as those of Internet access or of a cloud on-ramp. A circuit may be in
// any number of groups. A group has a list, with how many circuits each has and what
// they cost, and a page each, with its circuits to add, several at once, and to take out.

import { type FormEvent, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { BeforeRefusal, type Stopped } from "../components/BeforeRefusal";
import { CircuitsGrid } from "../components/CircuitsGrid";
import { Unsaved } from "../components/Closing";
import { Created, useGoToMade } from "../components/Created";
import { CIRCUIT_GROUP_COLUMNS, howInColumn } from "../components/grid/circuitColumns";
import { DataGrid, type GridAction } from "../components/grid/DataGrid";
import { InOtherSystems } from "../components/InOtherSystems";
import { Notice, Problem } from "../components/Problem";
import { CreateForm, EditForm } from "../components/RecordForm";
import { Retire } from "../components/Retire";
import { findCircuits, type Offer, SearchPicker } from "../components/SearchPicker";
import { SortTh } from "../components/SortTh";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import {
  byZSide,
  type Circuit,
  type CircuitGroup,
  circuitGroupPath,
  circuitIsDimmed,
  circuitsInGroup,
  GROUP_KINDS,
  groupKindLabel,
  moneyText,
  ownerPath,
  takenOutText,
  vendorPath,
} from "../lib/circuits";
import { plural } from "../lib/format";
import { queryBody } from "../lib/gridQuery";
import { useAction, useLoad, useTitle } from "../lib/hooks";
import { keepKeyboardAt } from "../lib/keyboard";
import {
  EVERY,
  useOwnerOptions,
  useTags,
  useVendorOptions,
  whole,
  withCurrent,
} from "../lib/lists";
import { optionLabel, RECORD_STATUSES, SETTABLE_STATUSES } from "../lib/options";
import { ownerOption } from "../lib/owners";
import type { FieldSpec, Option } from "../lib/patch";
import { allows } from "../lib/roles";
import { missedText, nothingYet, sendEach } from "../lib/several";
import { useSorting } from "../lib/useSorting";
import {
  DRAFTS_LEFT_OUT,
  LOADING,
  SHOW_ARCHIVED,
  SHOW_DRAFTS,
  saved,
  TAG_HINT,
} from "../lib/words";
import { CircuitsNav } from "./Circuits";

function groupSpecs(
  owners: readonly Option[] | undefined,
  vendors: readonly Option[] | undefined,
  tags: readonly string[],
  record: CircuitGroup | null,
): FieldSpec[] {
  const owner = record?.owner ? ownerOption(record.owner) : null;
  const carrier = record?.carrier
    ? { value: record.carrier.hid, label: record.carrier.name }
    : null;
  return [
    { name: "name", label: "Name", kind: "text", required: true, maxLength: 200 },
    // 0.9.18: a network, which a Z side may name, with its carrier; or a collection, a
    // set looked at and costed together for the enterprise's own purpose (P-320 (5)).
    {
      name: "kind",
      label: "Kind",
      kind: "choice",
      options: GROUP_KINDS,
      hint: "Network: a carrier network, such as the carrier's private MPLS network, the internet, a Metro Ethernet region or a cloud on-ramp. The Z side of a circuit may name it. It is not an address range under Networks. A collection is a set of circuits of the enterprise's own choosing.",
    },
    {
      name: "carrier_hid",
      label: "Carrier",
      kind: "choice",
      blank: "No carrier",
      options: withCurrent(vendors, carrier),
      hint: "The carrier whose carrier network it is: a vendor.",
      when: (values) => values.kind === "network",
      clearedWhenNotAsked: true,
    },
    { name: "description", label: "Description", kind: "longtext", maxLength: 10000 },
    {
      name: "owner_hid",
      label: "Owner",
      kind: "choice",
      blank: "No owner",
      options: withCurrent(owners, owner),
    },
    {
      name: "record_status",
      label: "Record status",
      kind: "choice",
      options: SETTABLE_STATUSES,
      hint: DRAFTS_LEFT_OUT,
    },
    {
      name: "tags",
      label: "Tags",
      kind: "set",
      options: [...new Set([...tags, ...(record?.tags ?? [])])].map((label) => ({
        value: label,
        label,
      })),
      hint: TAG_HINT,
    },
    { name: "notes", label: "Notes", kind: "longtext", maxLength: 10000 },
  ];
}

function useGroupLists() {
  const owners = useOwnerOptions();
  const vendors = useVendorOptions();
  const tags = useTags();
  const labels = useMemo(() => (tags.data ?? []).map((tag) => tag.label), [tags.data]);
  return {
    owners: owners.data,
    vendors: vendors.data,
    tags: labels,
    error: owners.error ?? vendors.error ?? tags.error,
    ready: !owners.loading && !vendors.loading && !tags.loading,
  };
}

/** Circuit groups: the list, with how many circuits each has and what they cost, and a new one. */
export function CircuitGroups() {
  useTitle("Circuit groups");
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  const [adding, setAdding] = useState(false);
  const lists = useGroupLists();
  const specs = useMemo(
    () => groupSpecs(lists.owners, lists.vendors, lists.tags, null),
    [lists.owners, lists.vendors, lists.tags],
  );

  return (
    <>
      <CircuitsNav />
      <h1>Circuit groups</h1>
      <p>
        A circuit group holds circuits to look at and cost together, at one site or many: Internet
        access, or a cloud on-ramp. A circuit may be in any number of groups. A group's cost is what
        its circuits in service cost today, each counted once. A group of the kind Network is a
        carrier network: the Z side of a circuit may name it. Its circuits are those put into it and
        those whose Z side names it.
      </p>
      <Problem error={lists.error} />
      {adding && lists.ready && (
        <CreateForm<Schemas["CircuitGroupCreate"], CircuitGroup>
          title="New circuit group"
          specs={specs}
          start={{ record_status: "active", kind: "collection" }}
          create={(body) => api.request("post", "/api/v1/circuit-groups", { body })}
          onCreated={(group) => goToMade("Circuit group", group.name, circuitGroupPath(group.hid))}
          onCancel={() => setAdding(false)}
          submitLabel="Create group"
        />
      )}
      <DataGrid<CircuitGroup>
        key={startFilter ?? ""}
        id="circuit-groups"
        noun={["circuit group", "circuit groups"]}
        entity="circuit_groups"
        columns={CIRCUIT_GROUP_COLUMNS}
        load={(request, signal) =>
          api.request("post", "/api/v1/circuit-groups/query", { body: queryBody(request), signal })
        }
        rowId={(group) => group.hid}
        rowLink={(group) => circuitGroupPath(group.hid)}
        dimmed={circuitIsDimmed}
        shortFilter="name:contains:Internet annual_cost:gt:10000"
        quickFields={["name"]}
        startFilter={startFilter}
        switches={{ archived: SHOW_ARCHIVED, drafts: SHOW_DRAFTS }}
      >
        {allows(user.role, "inventory") && !adding && (
          <button type="button" className="t-primary" onClick={() => setAdding(true)}>
            New circuit group
          </button>
        )}
      </DataGrid>
    </>
  );
}

/** Circuit groups → one group: what it is, what its circuits cost, and its circuits. */
export function CircuitGroupDetail() {
  const { hid = "" } = useParams();
  const { user } = useAuth();
  const mayEdit = allows(user.role, "inventory");
  const group = useLoad(`circuit-group ${hid}`, (signal) =>
    api.request("get", "/api/v1/circuit-groups/{hid}", { path: { hid }, signal }),
  );
  const lists = useGroupLists();
  const [done, setDone] = useState("");
  const [turn, setTurn] = useState(0);
  const record = group.data;
  useTitle(record ? record.name : "Circuit group");

  function changed(text: string) {
    setDone(text);
    setTurn((count) => count + 1);
    group.reload();
  }

  const open = mayEdit && record !== undefined && record.record_status !== "retired";
  return (
    <>
      <CircuitsNav />
      <p className="crumbs">
        <Link to="/circuit-groups">Circuit groups</Link>
      </p>
      <h1>
        {record ? record.name : "Circuit group"}
        {record && record.record_status !== "active" && (
          <span className="badge t-badge t-attention">
            {optionLabel(RECORD_STATUSES, record.record_status)}
          </span>
        )}
      </h1>
      <Problem error={group.error} />
      <Problem error={lists.error} />
      <Notice text={done} />
      <Created />
      {group.loading && !record && <UnderWay words={LOADING} />}
      {record && (
        <>
          <dl className="totals" data-testid="group-totals">
            <div>
              <dt>Circuits</dt>
              <dd data-testid="group-circuits">{record.circuits}</dd>
            </div>
            <div>
              <dt>In service today</dt>
              <dd data-testid="group-in-service">{record.in_service}</dd>
            </div>
            <div>
              <dt>Monthly cost</dt>
              <dd data-testid="group-monthly-cost">{moneyText(record.monthly_cost)}</dd>
            </div>
            <div>
              <dt>Annual cost</dt>
              <dd data-testid="group-annual-cost">{moneyText(record.annual_cost)}</dd>
            </div>
          </dl>
          <p className="hint">
            What its circuits in service cost today, each counted once, however many groups it is
            in. For the year, see the report Circuit costs, by group.
          </p>
          <dl className="facts">
            <dt>Kind</dt>
            <dd data-testid="group-kind" data-kind={record.kind}>
              {groupKindLabel(record.kind)}
            </dd>
            {record.kind === "network" && (
              <>
                <dt>Carrier</dt>
                <dd data-testid="group-carrier">
                  {record.carrier ? (
                    <Link to={vendorPath(record.carrier.hid)}>{record.carrier.name}</Link>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </dd>
              </>
            )}
            <dt>Description</dt>
            <dd>{record.description || <span className="muted">—</span>}</dd>
            <dt>Owner</dt>
            <dd>
              {record.owner ? (
                <Link to={ownerPath(record.owner.hid)}>{record.owner.label}</Link>
              ) : (
                <span className="muted">—</span>
              )}
            </dd>
            <dt>Tags</dt>
            <dd>{record.tags.join(", ") || <span className="muted">—</span>}</dd>
            <dt>Notes</dt>
            <dd>{record.notes || <span className="muted">—</span>}</dd>
            <dt>Changed</dt>
            <dd>
              <Time at={record.updated_at} />
            </dd>
            <dt>HID</dt>
            <dd className="mono">{record.hid}</dd>
          </dl>
          <GroupCircuits group={record} mayEdit={open} turn={turn} onChanged={changed} />
          {/* 0.9.20: its links into external systems, and its ID in each (P-341). */}
          <InOtherSystems
            key={`systems ${record.hid}`}
            kind="circuit-groups"
            hid={record.hid}
            whose={record.name}
            mayEdit={open}
          />
          {open && lists.ready && (
            <section aria-labelledby="details">
              <h2 id="details">Details</h2>
              <EditForm<CircuitGroup, Schemas["CircuitGroupPatch"]>
                key={record.hid}
                specs={groupSpecs(lists.owners, lists.vendors, lists.tags, record)}
                record={record}
                save={(body) =>
                  api.request("patch", "/api/v1/circuit-groups/{hid}", {
                    path: { hid: record.hid },
                    body,
                  })
                }
                onSaved={() => changed(saved("Group"))}
                onReload={group.reload}
              />
            </section>
          )}
          {mayEdit && (
            <Retire
              key={`status ${record.hid}`}
              record={record}
              what="group"
              name={record.name}
              retired={record.record_status === "retired"}
              about={
                record.kind === "network"
                  ? "A retired group takes no new circuit. Its circuits stay in it, and it can be brought back. A carrier network is not retired while a circuit that is not retired names it on its Z side."
                  : "A retired group takes no new circuit. Its circuits stay in it, and it can be brought back."
              }
              retiredAbout="Group retired: its circuits stay listed in it, and it takes no new one."
              // 0.9.18: the circuits whose Z side reaches a carrier network keep it (P-320 (8)).
              dependsLead={(count) =>
                count === 1 ? "The circuit that reaches it:" : `The circuits that reach it:`
              }
              retire={() =>
                api.request("post", "/api/v1/circuit-groups/{hid}/retire", {
                  path: { hid: record.hid },
                  body: { row_version: record.row_version },
                })
              }
              bringBack={() =>
                api.request("patch", "/api/v1/circuit-groups/{hid}", {
                  path: { hid: record.hid },
                  body: { row_version: record.row_version, record_status: "active" },
                })
              }
              onChanged={changed}
              onReload={group.reload}
            />
          )}
        </>
      )}
    </>
  );
}

/**
 * Every membership of a group, by the HID of its circuit: what a circuit is taken out by.
 * 0.9.18: a circuit in a network by its Z side alone has none, and is not taken out
 * there (P-320 (7)).
 */
async function membershipsOf(groupHid: string): Promise<Map<string, string>> {
  const circuits = await whole(async (offset) => {
    const { items, total } = await api.request("get", "/api/v1/circuit-groups/{hid}/members", {
      path: { hid: groupHid },
      query: { limit: EVERY, offset },
    });
    return { items: items.map((one) => ({ hid: one.circuit_hid, member: one.hid })), total };
  });
  return new Map(circuits.flatMap(({ hid, member }) => (member ? [[hid, member]] : [])));
}

interface GroupCircuitsProps {
  group: CircuitGroup;
  mayEdit: boolean;
  /** Changed after every change made on the page, so that the grid is read again. */
  turn: number;
  onChanged: (text: string) => void;
}

/**
 * The circuits of a group, as the grid of circuits has them: sorted, filtered and
 * exported by the server, drafts and retired ones among them, greyed. Those chosen are
 * taken out of the group together; circuits are added several at a time.
 *
 * 0.9.33: where a refusal stops that half way, the page says how many were taken out before
 * it, and reads the circuits again with the rest selected, for the next press (P-397).
 */
function GroupCircuits({ group, mayEdit, turn, onChanged }: GroupCircuitsProps) {
  const taking = useAction();
  const [stopped, setStopped] = useState<Stopped>({ done: "", missed: "" });
  const [rest, setRest] = useState<{ reload: number; ids: readonly string[] }>();
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const network = group.kind === "network";
  const actions: GridAction<Circuit>[] = mayEdit
    ? [
        {
          label: "Remove from the group",
          rowsOnly: true,
          // 0.9.18: a circuit there by its Z side stays, and is left as it is; where
          // nothing ticked can leave, the button is not to be pressed (review of 0.9.18).
          ...(network
            ? {
                refuses: (rows: Circuit[]) =>
                  rows.every((circuit) => byZSide(circuit, group.hid))
                    ? "Those selected are in it by their Z side. To move one out, change its Z side."
                    : null,
              }
            : {}),
          run: async (_chosen, _view, rows) => {
            // 0.9.33: one that someone else took out meanwhile is named, and does not stop
            // the rest (P-386, P-397).
            const each = nothingYet<true>();
            const result = await taking.run(async () => {
              const members = await membershipsOf(group.hid);
              const leaving = rows.filter((circuit) => !byZSide(circuit, group.hid));
              for (const { hid } of leaving) if (!members.has(hid)) each.missed.set(hid, "removed");
              await sendEach(leaving, each, async (circuit) => {
                await api.request("delete", "/api/v1/circuit-groups/{hid}/members/{member_hid}", {
                  path: { hid: group.hid, member_hid: members.get(circuit.hid) ?? "" },
                });
                return true;
              });
            });
            const taken = each.answers.size;
            const nameOf = (hid: string) => rows.find((one) => one.hid === hid)?.name ?? hid;
            const missed = missedText(each, nameOf, true);
            if (result.ok) {
              const stay = rows.filter((circuit) => byZSide(circuit, group.hid));
              const names = stay.map((circuit) => circuit.name);
              onChanged(takenOutText(group.name, taken, names, missed));
              return;
            }
            const done =
              taken > 0 ? `${plural(taken, "circuit was", "circuits were")} removed` : "";
            setStopped({ done, missed });
            if (!done && !missed) return;
            const left = rows.filter(({ hid }) => !each.answers.has(hid) && !each.missed.has(hid));
            setRest({ reload: turn + 1, ids: left.map(({ hid }) => hid) });
            // The button is not to be pressed until the rest are read, and loses the keyboard.
            keepKeyboardAt(
              section.current?.querySelector(".grid-selected-actions"),
              heading.current,
            );
            onChanged("");
          },
        },
      ]
    : [];
  // 0.9.18: how each circuit is in a network, put into it or by its Z side (P-320 (7)).
  const more = useMemo(() => (network ? [howInColumn(group.hid)] : []), [network, group.hid]);
  return (
    <section aria-labelledby="group-circuits" data-testid="group-circuits-section" ref={section}>
      <h2 id="group-circuits" ref={heading} tabIndex={-1}>
        Its circuits
      </h2>
      {network && (
        <p className="hint" data-testid="network-circuits-hint">
          Those put into it here, and those whose Z side names it, each once. Those its Z side
          brings are marked By its Z side. They leave it by a change of the circuit&apos;s Z side,
          not here.
        </p>
      )}
      <Problem error={taking.error} />
      {taking.error && <BeforeRefusal {...stopped} />}
      <CircuitsGrid
        id="circuit-group-circuits"
        within={{
          filter: circuitsInGroup(group.hid),
          includeArchived: true,
          includeDrafts: true,
        }}
        shown={
          network ? ["in_group", "monthly_cost", "annual_cost"] : ["monthly_cost", "annual_cost"]
        }
        more={more}
        reloadKey={turn}
        {...(rest ? { tickAfter: rest } : {})}
        actions={actions}
      />
      {mayEdit && <AddCircuits group={group} onChanged={onChanged} />}
    </section>
  );
}

/** Choose circuits to put into a group, and put them in together. A retired circuit is not offered. */
function AddCircuits({
  group,
  onChanged,
}: {
  group: CircuitGroup;
  onChanged: (text: string) => void;
}) {
  const [pending, setPending] = useState<Offer[]>([]);
  const action = useAction();
  const sorting = useSorting(pending, {
    circuit: (offer) => offer.label,
    note: (offer) => offer.note,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.length === 0) return;
    const result = await action.run(() =>
      api.request("post", "/api/v1/circuit-groups/{hid}/members", {
        path: { hid: group.hid },
        body: { circuit_hids: pending.map((offer) => offer.hid) },
      }),
    );
    if (!result.ok) return;
    const count = pending.length;
    setPending([]);
    onChanged(`${plural(count, "circuit")} put into ${group.name}.`);
  }

  return (
    <section aria-labelledby="add-circuits" className="panel t-panel">
      <h3 id="add-circuits">Add circuits</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} />
        <div className="fields">
          <SearchPicker
            label="Add a circuit"
            hint="Type part of its name, its enterprise ID or its carrier circuit ID."
            noun={["circuit", "circuits"]}
            find={findCircuits}
            taken={pending.map((offer) => offer.hid)}
            disabled={action.busy}
            onPick={(offer) =>
              setPending((was) =>
                was.some((one) => one.hid === offer.hid) ? was : [...was, offer],
              )
            }
          />
        </div>
        {pending.length > 0 && (
          <div className="scroll">
            <table data-testid="circuits-to-add">
              <caption>The circuits to put into {group.name}</caption>
              <thead>
                <tr>
                  <SortTh sort={sorting} column="circuit">
                    Circuit
                  </SortTh>
                  <SortTh sort={sorting} column="note">
                    Speed
                  </SortTh>
                  <th scope="col">Leave out</th>
                </tr>
              </thead>
              <tbody>
                {sorting.rows.map((offer) => (
                  <tr key={offer.hid} data-circuit={offer.label}>
                    <th scope="row">{offer.label}</th>
                    <td>{offer.note || <span className="muted">—</span>}</td>
                    <td>
                      <button
                        type="button"
                        disabled={action.busy}
                        onClick={() =>
                          setPending((was) => was.filter((one) => one.hid !== offer.hid))
                        }
                      >
                        Leave out
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || pending.length === 0}
          >
            {pending.length === 0
              ? "Put the circuits in"
              : pending.length === 1
                ? "Put 1 circuit in"
                : `Put ${pending.length} circuits in`}
          </button>
          <Unsaved holds={pending.length > 0} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}
