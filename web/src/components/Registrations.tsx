// The external systems of an item or a device group. 0.9.20: a box for each registered
// system that takes such a record, which is how a person registers it (P-341, P-349):
// ticked, the system is asked to take the record, and the registration is Pending until
// it has; cleared, the registration is Removed and stays on record, and ticked again it is
// the same one. Beneath the boxes, what it is registered with: each system's ID for it and
// when that system last agreed. A registration is on the record it was made for: that of a
// stack is on the stack, and is not listed on its members. Last, the linked systems, as
// InOtherSystems.tsx has them on the other kinds of record.

import { type FormEvent, Fragment, type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError, api, type Schemas } from "../api";
import { useAction, useHeld, useLoad, useRemoved } from "../lib/hooks";
import { EVERY, systemsOf, useChoices, useRefreshAfterChanges } from "../lib/lists";
import { choiceLabel, optionLabel } from "../lib/options";
import { withNote } from "../lib/patch";
import { fieldErrors, sentence } from "../lib/problems";
import { dateValue } from "../lib/sort";
import {
  asksBeforeClearing,
  boxed,
  type GroupRegistration,
  type Holder,
  holderFilter,
  linked,
  NOT_REPORTED,
  notReportedBy,
  notTaken,
  OWN_STATE,
  OWN_STATES,
  ownStateText,
  REGISTRATION_STATUSES,
  REMOVED,
  type RecordSystem,
  type Registration,
  registeredRecord,
  registrationStatus,
  SYSTEM_KIND_LIST,
  systemPath,
  systemsText,
  tickedOf,
  withOwnState,
} from "../lib/systems";
import { useSorting } from "../lib/useSorting";
import { removeFrom, saved } from "../lib/words";
import { AskFirst } from "./AskFirst";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { CheckGroupField, SelectField, TextField } from "./Field";
import { LinkedSystems, SystemLinks } from "./InOtherSystems";
import { Part, unreadText } from "./Part";
import { Problem } from "./Problem";
import { ChangedMeanwhile, useShownRefusal } from "./RecordForm";
import { FormRow, useOpeners } from "./RowForm";
import { SortTh } from "./SortTh";
import { Time } from "./Time";

interface RegistrationsProps {
  /** The record the registrations are of. */
  holder: Holder;
  /** What that record is called. */
  whose: string;
  /** What the record is, where the page has more to say of it than its name. */
  note?: string;
  /**
   * For an item: what a stack or a cluster it is a current member of is registered
   * with. It is shown beneath the item's own registrations, to be read only.
   */
  throughGroups?: readonly GroupRegistration[];
  /**
   * 0.9.8: of an item, the reasons it is to be looked at (P-249). A registration whose
   * system reports it no more, `not_reported`, is marked so, with the two ways on.
   */
  review?: readonly Schemas["ReviewReason"][];
  /** The section of its page where the item is retired, the second way on, by its id. */
  retireAt?: string;
  mayEdit: boolean;
  /** Something changed: the record is read again, for what it lists itself. */
  onChanged: (text: string) => void;
}

// What the heading of the section is known by among what takes the focus back: where the
// row or the box that had it is gone.
const HEADING = "heading";

/**
 * 0.9.27: the state that people set for a record in each system that gives one, beside what is
 * seen of it, as "Example Monitor: Maintenance"; for a member, also that of its stack or
 * cluster, with which one. It is a fact of the tool, in the colour of any other, and nothing is
 * shown where no system gives one (P-389).
 */
export function StatesInTools({
  registrations,
  throughGroups = [],
}: {
  registrations: readonly Schemas["RegistrationRef"][];
  throughGroups?: readonly GroupRegistration[];
}) {
  const own = withOwnState(registrations);
  const through = withOwnState(throughGroups);
  if (own.length === 0 && through.length === 0) return null;
  return (
    <>
      <dt>{OWN_STATE}</dt>
      <dd data-testid="states-in-tools">
        <ul className="plain-list">
          {own.map((one) => (
            <li key={one.hid}>{ownStateText(one)}</li>
          ))}
          {through.map((one) => (
            <li key={one.hid}>
              {ownStateText(one)}
              <span className="muted">
                {" "}
                · through{" "}
                <Link to={`/groups/${encodeURIComponent(one.group.hid)}`}>{one.group.name}</Link>
              </span>
            </li>
          ))}
        </ul>
      </dd>
    </>
  );
}

/** The external systems of one item or one device group, and what changes its registrations. */
export function Registrations(props: RegistrationsProps) {
  const {
    holder,
    whose,
    note,
    throughGroups = [],
    review = [],
    retireAt,
    mayEdit,
    onChanged,
  } = props;
  const [kind, hid, noun] =
    "item_hid" in holder
      ? (["items", holder.item_hid, "item"] as const)
      : (["device-groups", holder.group_hid, "group"] as const);
  const unreported = notReportedBy(review);
  const filter = holderFilter(holder);
  const [editing, setEditing] = useState<string | null>(null);
  // 0.9.3: a system's kind by its label in the list, which a site may have changed (P-170).
  const choices = useChoices();
  const kindOf = (value: string) => choiceLabel(choices.data, SYSTEM_KIND_LIST, value);
  // The systems that show on the record, and its registrations with the version each is
  // changed at, read as one: a box is of both.
  const found = useLoad(`registrations ${filter}`, async (signal) => {
    const [systems, registrations] = await Promise.all([
      systemsOf(kind, hid, signal),
      api.request("get", "/api/v1/registrations", { query: { filter, limit: EVERY }, signal }),
    ]);
    return { systems, registrations: registrations.items };
  });
  useRefreshAfterChanges(found.refresh);
  // 0.9.27: a registration, or an ID in a linked system, that someone else removed meanwhile is
  // said above the boxes and the tables, and they are read again, so that it goes, and the form
  // beneath it (P-386).
  const gone = useRemoved(found.reload);
  const systems = found.data?.systems ?? [];
  const rows = found.data?.registrations ?? [];
  const sorting = useSorting(rows, {
    system: (row) => row.system.name,
    kind: (row) => kindOf(row.system.kind),
    external_id: (row) => row.external_id,
    status: (row) => optionLabel(REGISTRATION_STATUSES, row.status),
    own_state: (row) => optionLabel(OWN_STATES, row.own_admin_state),
    confirmed: (row) => dateValue(row.confirmed_at),
  });
  // A registration is changed in a form beneath its row, and the keyboard goes back to
  // the button that opened it (P-171), or to the heading where its row is gone.
  const openers = useOpeners(found);
  const toHeading = () => openers.closed(HEADING, true);

  // With no system that shows on the record, nothing is said of them.
  const boxes = mayEdit && boxed(systems).length > 0;
  const links = linked(systems, mayEdit);
  const registers = systems.some((row) => row.box || row.no_box) || rows.length > 0;
  if (!found.error && !registers && links.length === 0 && throughGroups.length === 0) return null;

  const shownAs = new Map(systems.map((row) => [row.system.hid, row]));
  const anyLink = rows.some((row) => {
    const shown = shownAs.get(row.system_hid);
    return shown !== undefined && (shown.links.length > 0 || shown.no_link !== null);
  });
  // 0.9.27: a column of the states that people set in the systems, where any gives one (P-389).
  const anyState = withOwnState(rows).length > 0;
  const columns = 5 + (anyLink ? 1 : 0) + (anyState ? 1 : 0) + (mayEdit ? 1 : 0);

  function changed(text: string) {
    found.reload();
    onChanged(text);
  }

  return (
    <Part
      id="registrations"
      title="External systems"
      headingRef={openers.opener(HEADING)}
      unread={unreadText(found)}
      value={
        found.data && (
          <>
            {systemsText(rows, throughGroups, links.length)}
            {rows.some((row) => row.status === NOT_REPORTED && unreported.has(row.system_hid)) && (
              <>
                {" "}
                <span className="badge t-badge registration-review">To be looked at</span>
              </>
            )}
          </>
        )
      }
    >
      {note && (registers || throughGroups.length > 0) && <p className="hint">{note}</p>}
      <Problem error={found.error} />
      <Problem error={gone.error} />
      {boxes && (
        <Boxes
          holder={holder}
          whose={whose}
          systems={systems}
          registrations={rows}
          onChanged={changed}
          onGone={toHeading}
          onReload={found.reload}
          onRemoved={gone.heard}
        />
      )}
      {notTaken(systems).map(({ lead, group, after }) => (
        <p key={lead} className="hint" data-testid="not-taken">
          {lead}
          {group && <Link to={`/groups/${encodeURIComponent(group.hid)}`}>{group.name}</Link>}
          {after}
        </p>
      ))}
      {found.data && rows.length === 0 && (registers || throughGroups.length > 0) && (
        <p className="muted" data-testid="no-registrations">
          {throughGroups.length > 0
            ? `${whose} has no registration of its own.`
            : `${whose} is registered with no external system.`}
        </p>
      )}
      {rows.length > 0 && (
        <div className="scroll">
          <table data-testid="registrations">
            <caption className="visually-hidden">
              The external systems {whose} is registered with
            </caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="system">
                  System
                </SortTh>
                <SortTh sort={sorting} column="kind">
                  Kind
                </SortTh>
                {anyLink && <th scope="col">Link</th>}
                <SortTh sort={sorting} column="external_id">
                  Its ID there
                </SortTh>
                <SortTh sort={sorting} column="status">
                  Status
                </SortTh>
                {anyState && (
                  <SortTh sort={sorting} column="own_state">
                    {OWN_STATE}
                  </SortTh>
                )}
                <SortTh sort={sorting} column="confirmed">
                  Confirmed
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((row) => {
                const shown = shownAs.get(row.system_hid);
                const removed = row.status === REMOVED;
                const looked = row.status === NOT_REPORTED && unreported.has(row.system_hid);
                return (
                  <Fragment key={row.hid}>
                    <tr
                      data-system={row.system.name}
                      data-status={row.status}
                      data-review={looked ? "not_reported" : undefined}
                      className={removed ? "muted" : looked ? "to-look-at" : undefined}
                    >
                      <th scope="row">
                        <Link to={systemPath(row.system_hid)}>{row.system.name}</Link>
                      </th>
                      <td>{kindOf(row.system.kind)}</td>
                      {anyLink && (
                        <td>
                          <SystemLinks
                            links={shown?.links ?? []}
                            whose={whose}
                            system={row.system.name}
                            noLink={shown?.no_link ?? null}
                          />
                        </td>
                      )}
                      <td className="mono">
                        {row.external_id || <span className="muted">—</span>}
                      </td>
                      <td>
                        {registrationStatus(row.status, row.system.name, !shown?.no_box)}
                        {looked && (
                          <>
                            {" "}
                            <span className="badge t-badge registration-review">
                              To be looked at
                            </span>
                          </>
                        )}
                      </td>
                      {anyState && <OwnState of={row} />}
                      <td className="nowrap">
                        <Time at={row.confirmed_at} />
                      </td>
                      {mayEdit && (
                        <td className="row-actions">
                          <ChangeAtOnce
                            registration={row}
                            label="Confirmed now"
                            hiddenLabel={`${row.system.name} confirmed it now`}
                            offered={!removed}
                            change={() => ({
                              confirmed_at: new Date().toISOString(),
                              // What the system was asked to take, it has.
                              ...(row.status === "pending"
                                ? { status: "registered" as const }
                                : {}),
                            })}
                            onDone={() => changed(`${row.system.name} confirmed ${whose}, now.`)}
                            onReload={found.reload}
                            onRemoved={gone.heard}
                          >
                            <button
                              type="button"
                              ref={openers.opener(row.hid)}
                              aria-label={`Change the registration with ${row.system.name}`}
                              onClick={() => {
                                openers.forget();
                                setEditing((was) => (was === row.hid ? null : row.hid));
                              }}
                            >
                              Change
                            </button>
                          </ChangeAtOnce>
                        </td>
                      )}
                    </tr>
                    {mayEdit && editing === row.hid && (
                      <FormRow of={row.system.name} columns={columns}>
                        <ChangeRegistration
                          registration={row}
                          onSaved={() => {
                            setEditing(null);
                            openers.closed(row.hid, true);
                            changed(saved(`Registration with ${row.system.name}`));
                          }}
                          onRemoved={() => {
                            setEditing(null);
                            toHeading();
                            changed(
                              `Registration of ${whose} with ${row.system.name} removed. The audit trail keeps what it was.`,
                            );
                          }}
                          onReload={found.reload}
                          onGone={gone.heard}
                          onClose={() => {
                            setEditing(null);
                            openers.closed(row.hid);
                          }}
                        />
                      </FormRow>
                    )}
                    {looked && (
                      <tr className="registration-review-line" data-testid="not-reported-line">
                        <td colSpan={columns}>
                          {row.system.name} reports {whose} no more: find out what became of it.{" "}
                          {mayEdit ? (
                            <>
                              Where it is still there, set the registration back to Registered;
                              where it is gone,{" "}
                              {retireAt ? (
                                <a
                                  href={`${window.location.pathname}${window.location.search}#${retireAt}`}
                                >
                                  retire the {noun}
                                </a>
                              ) : (
                                `retire the ${noun}`
                              )}
                              .{" "}
                              <ChangeAtOnce
                                registration={row}
                                label="Set back to Registered"
                                change={() => ({ status: "registered" })}
                                onDone={() => {
                                  // This button goes with the line it stands in.
                                  openers.closed(row.hid, true);
                                  changed(`${whose} is registered with ${row.system.name} again.`);
                                }}
                                onReload={found.reload}
                                onRemoved={gone.heard}
                              />
                            </>
                          ) : (
                            `The Inventory role sets the registration back to Registered, or retires the ${noun}.`
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ThroughGroups registrations={throughGroups} whose={whose} kindOf={kindOf} />
      {links.length > 0 && (registers || throughGroups.length > 0) && (
        <h3>Links into other systems</h3>
      )}
      <LinkedSystems
        kind={kind}
        hid={hid}
        whose={whose}
        rows={links}
        found={found}
        mayEdit={mayEdit}
        onChanged={changed}
        onGone={toHeading}
        onReload={found.reload}
        onRemoved={gone.heard}
      />
    </Part>
  );
}

/** The cell of the state that people set in the system of a row: the row names the system. */
function OwnState({ of }: { of: Pick<Registration, "own_admin_state"> }) {
  return (
    <td data-testid="own-state">
      {optionLabel(OWN_STATES, of.own_admin_state) || <span className="muted">—</span>}
    </td>
  );
}

/**
 * A button that changes a registration at once, as Confirmed now does, then what comes after
 * it. The button pressed is not disabled meanwhile, which would take the keyboard off it: a
 * press then is not sent, and says so. 0.9.27: sent with the registration's version, so that
 * its stale refusal says so where it was pressed, with Reload, and goes once the registration
 * is read newer (P-386).
 */
function ChangeAtOnce(props: {
  registration: Registration;
  label: string;
  hiddenLabel?: string;
  offered?: boolean;
  change: () => Omit<Schemas["RegistrationPatch"], "row_version">;
  onDone: () => void;
  onReload: () => void;
  /** The registration was removed meanwhile: its table says so. */
  onRemoved: (error: ApiError) => void;
  children?: ReactNode;
}) {
  const { registration, label, hiddenLabel, offered = true, change, onDone, onReload } = props;
  const action = useAction(registration.row_version, registration.hid, props.onRemoved);

  async function press() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/registrations/{hid}", {
        path: { hid: registration.hid },
        body: { row_version: registration.row_version, ...change() },
      }),
    );
    if (result.ok) onDone();
  }

  return (
    <>
      {offered && (
        <button type="button" aria-label={hiddenLabel} onClick={press}>
          {label}
        </button>
      )}
      {props.children}
      <Problem error={action.error} onReload={onReload} />
    </>
  );
}

interface BoxesProps {
  holder: Holder;
  whose: string;
  /** The systems that show on the record, as they were last read. */
  systems: readonly RecordSystem[];
  /** The registrations the record has, each with the version it is changed at. */
  registrations: readonly Registration[];
  onChanged: (text: string) => void;
  /** A box that could only be cleared was, and goes: the keyboard is to go elsewhere. */
  onGone: () => void;
  onReload: () => void;
  /** The registration of a box was removed meanwhile: the section says so. */
  onRemoved: (error: ApiError) => void;
}

// What a refusal of a box names, which is said beneath the boxes.
const OF_A_BOX = ["system_hid", "item_hid", "group_hid", "status", "external_id"];

// What becomes of a registration whose box is cleared, said before and after.
const STAYS_REMOVED = "The registration stays on record, with the status Removed";

/**
 * The boxes: ticked, the system is asked to take the record. One is pressed at a time or
 * several at once, and each shows what was pressed until the page has read it again.
 * Clearing one asks first where the system has the record, and where it takes it no more.
 */
function Boxes(props: BoxesProps) {
  const { holder, whose, systems, registrations, onChanged, onGone, onReload } = props;
  const rows = boxed(systems);
  // 0.9.27: one action for the boxes, which takes the version of the registration of the
  // box pressed (P-386 (2)). Several are pressed at once.
  const action = useAction(
    (hid) => registrations.find((one) => one.hid === hid)?.row_version,
    undefined,
    props.onRemoved,
    true,
  );
  const [pressed, setPressed] = useState<Readonly<Record<string, { on: boolean; done: boolean }>>>(
    {},
  );
  const [asking, setAsking] = useState<RecordSystem | null>(null);
  // What is read again says what was done: a press still under way is kept.
  useEffect(() => {
    const read = new Set(systems.map((row) => row.system.hid));
    setPressed((was) => {
      const kept = Object.entries(was).filter(([hid, { done }]) => !done && read.has(hid));
      return kept.length === Object.keys(was).length ? was : Object.fromEntries(kept);
    });
  }, [systems]);
  const held = tickedOf(rows);
  const ticked = rows
    .map((row) => row.system.hid)
    .filter((hid) => pressed[hid]?.on ?? held.includes(hid));
  const refused = Object.values(fieldErrors(action.error, OF_A_BOX).shown);

  async function send(row: RecordSystem, on: boolean, known: Registration | undefined) {
    if (known) {
      return api.request("patch", "/api/v1/registrations/{hid}", {
        path: { hid: known.hid },
        body: { row_version: known.row_version, status: on ? "pending" : REMOVED },
      });
    }
    try {
      return await api.request("post", "/api/v1/registrations", {
        body: { ...holder, system_hid: row.system.hid, status: "pending" },
      });
    } catch (refusal) {
      // Somebody else has ticked it since: the section is read again, and shows what is so.
      if (refusal instanceof ApiError && refusal.status === 409) onReload();
      throw refusal;
    }
  }

  async function put(row: RecordSystem, on: boolean) {
    const { hid, name } = row.system;
    const known = registrations.find((one) => one.system_hid === hid);
    setPressed((was) => ({ ...was, [hid]: { on, done: false } }));
    const result = await action.run(
      () => send(row, on, known),
      known && { version: known.row_version, hid: known.hid },
    );
    setPressed(({ [hid]: _, ...rest }) =>
      result.ok ? { ...rest, [hid]: { on, done: true } } : rest,
    );
    if (!result.ok) return;
    if (!on && !row.box) onGone();
    onChanged(
      on
        ? `${name} is asked to take ${whose}: the registration is Pending until it has.`
        : `${whose} is no longer registered with ${name}. ${STAYS_REMOVED}.`,
    );
  }

  function press(next: readonly string[]) {
    const row = rows.find(
      ({ system }) => next.includes(system.hid) !== ticked.includes(system.hid),
    );
    if (!row) return;
    // Pressed again before the page has read what the press before did, it is not sent, and says
    // so (P-397).
    const before = pressed[row.system.hid];
    if (before) {
      const known = registrations.find((one) => one.system_hid === row.system.hid);
      action.holdBack(before.done, known?.hid);
      return;
    }
    const on = next.includes(row.system.hid);
    // One that the system takes no more cannot be ticked again: it asks first too.
    if (!on && (!row.box || asksBeforeClearing(row.registration))) setAsking(row);
    else put(row, on);
  }

  return (
    <div className="system-boxes">
      <Problem error={action.error} shown={OF_A_BOX} onReload={onReload} />
      <CheckGroupField
        label="Registered with"
        name="registered_with"
        options={rows.map(({ system }) => ({ value: system.hid, label: system.name }))}
        value={ticked}
        onChange={press}
        error={refused.length > 0 ? refused.map((one) => sentence(one)).join(" ") : undefined}
        hint={
          rows.some((row) => row.box)
            ? `Select a system to ask it to take ${whose}. It does so at its next exchange.`
            : `Clear a box to remove ${whose} from the system.`
        }
      />
      {asking && (
        <AskFirst
          title={removeFrom(whose, asking.system.name)}
          confirmLabel="Remove"
          onConfirm={() => {
            setAsking(null);
            put(asking, false);
          }}
          onCancel={() => setAsking(null)}
        >
          <p>
            {asking.system.name} drops it at its next exchange, and keeps its history.{" "}
            {STAYS_REMOVED}
            {asking.box
              ? ": select the box to ask for it again."
              : ". The system takes no new ones, so it is not asked for again here."}
          </p>
        </AskFirst>
      )}
    </div>
  );
}

interface ChangeRegistrationProps {
  registration: Registration;
  onSaved: () => void;
  /** The registration was removed outright, as a mistake. */
  onRemoved: () => void;
  /** 0.9.27: someone else removed it meanwhile: its table says so (P-386). */
  onGone: (error: ApiError) => void;
  onReload: () => void;
  onClose: () => void;
}

/**
 * Change the ID and the status of one registration, or remove one that was a mistake.
 * Its system and its record stay.
 */
export function ChangeRegistration(props: ChangeRegistrationProps) {
  const { registration, onSaved, onRemoved, onGone, onReload, onClose } = props;
  // Read again while the form is open, as Confirmed now in its row or its box has changed
  // it: what was typed stays, and what was not takes what is so now. 0.9.27: by the one rule
  // of a value held, which says so where somebody else changed a value typed (P-386).
  const [externalId, setExternalId, undoId, idMeanwhile] = useHeld(
    registration.external_id ?? "",
    registration.external_id ?? "",
  );
  const [status, setStatus, undoStatus, statusMeanwhile] = useHeld<string>(
    registration.status,
    optionLabel(REGISTRATION_STATUSES, registration.status),
  );
  const action = useAction(registration.row_version, registration.hid, onGone);
  const record = registeredRecord(registration);
  const known = ["external_id", "status"];
  const refused = fieldErrors(action.error, known).shown;
  const [form, refusedNow] = useShownRefusal();
  const id = externalId.trim();
  const sameId = id === (registration.external_id ?? "");
  const unchanged = sameId && status === registration.status;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      api.request("patch", "/api/v1/registrations/{hid}", {
        path: { hid: registration.hid },
        body: {
          row_version: registration.row_version,
          ...(sameId ? {} : { external_id: id || null }),
          ...(status === registration.status ? {} : { status: status as Registration["status"] }),
        },
      }),
    );
    if (result.ok) onSaved();
    else refusedNow();
  }

  async function remove() {
    const result = await action.run(() =>
      api.request("delete", "/api/v1/registrations/{hid}", { path: { hid: registration.hid } }),
    );
    if (result.ok) onRemoved();
  }

  return (
    <section
      className="panel t-panel"
      aria-labelledby="change-registration"
      data-testid="change-registration"
    >
      {/* Above a list of many on the page of a system, where nothing else says whose it is. */}
      <h3 id="change-registration">
        The registration {record && `of ${record.name} `}with {registration.system.name}
      </h3>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem
          error={action.error}
          shown={known}
          // Begun again where the system takes no such record, or is not registered with.
          labels={{ system_hid: "", item_hid: "", group_hid: "" }}
          onReload={() => {
            undoId();
            undoStatus();
            onReload();
          }}
        />
        <ChangedMeanwhile
          told={[
            ["Its ID there", idMeanwhile],
            ["Status", statusMeanwhile],
          ]}
        />
        <div className="fields">
          <TextField
            label="Its ID there"
            name="external_id"
            value={externalId}
            onChange={setExternalId}
            disabled={action.busy}
            maxLength={200}
            autoComplete="off"
            error={refused.external_id}
            hint={idMeanwhile}
          />
          <SelectField
            label="Status"
            name="status"
            value={status}
            onChange={setStatus}
            disabled={action.busy}
            error={refused.status}
            hint={withNote(
              statusMeanwhile,
              "A registration that ends gets the status Removed, and stays on record.",
            )}
          >
            {REGISTRATION_STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </div>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || unchanged}>
            Save
          </button>
          <button type="button" onClick={onClose} disabled={action.busy}>
            Cancel
          </button>
          <ConfirmButton
            label="Remove as a mistake"
            title={`Remove the registration with ${registration.system.name}?`}
            confirmLabel="Remove the registration"
            onConfirm={remove}
            disabled={action.busy}
          >
            <p>
              Remove only a registration made by mistake, such as with the wrong system. It is gone,
              and the audit trail keeps what it was. A true registration that has ended gets the
              status Removed instead, and stays on record.
              <Unsaved holds={!unchanged} saving={action.busy} />
            </p>
          </ConfirmButton>
        </p>
      </form>
    </section>
  );
}

interface ThroughGroupsProps {
  /** What a stack or a cluster the item is a current member of is registered with. */
  registrations: readonly GroupRegistration[];
  whose: string;
  /** A kind of system by its label. */
  kindOf: (kind: string) => string;
}

/**
 * What the stack or the cluster an item is a member of is registered with: to be read
 * here, so that nobody takes a member for a device no tool knows, and changed on the
 * page of the group. Nothing is shown for an item that is in no such group.
 */
export function ThroughGroups({ registrations, whose, kindOf }: ThroughGroupsProps) {
  const sorting = useSorting(registrations, {
    group: (row) => row.group.name,
    system: (row) => row.system.name,
    kind: (row) => kindOf(row.system.kind),
    external_id: (row) => row.external_id,
    status: (row) => optionLabel(REGISTRATION_STATUSES, row.status),
    own_state: (row) => optionLabel(OWN_STATES, row.own_admin_state),
    confirmed: (row) => dateValue(row.confirmed_at),
  });
  if (registrations.length === 0) return null;
  const anyState = withOwnState(registrations).length > 0;
  return (
    <section aria-labelledby="group-registrations">
      <h3 id="group-registrations">Through its stack or cluster</h3>
      <p className="hint">
        What a group that {whose} is a member of is registered with, as one device. Change these on
        the group's page.
      </p>
      <div className="scroll">
        <table data-testid="group-registrations">
          <caption className="visually-hidden">
            What the groups {whose} is a member of are registered with
          </caption>
          <thead>
            <tr>
              <SortTh sort={sorting} column="group">
                Group
              </SortTh>
              <SortTh sort={sorting} column="system">
                System
              </SortTh>
              <SortTh sort={sorting} column="kind">
                Kind
              </SortTh>
              <SortTh sort={sorting} column="external_id">
                Its ID there
              </SortTh>
              <SortTh sort={sorting} column="status">
                Status
              </SortTh>
              {anyState && (
                <SortTh sort={sorting} column="own_state">
                  {OWN_STATE}
                </SortTh>
              )}
              <SortTh sort={sorting} column="confirmed">
                Confirmed
              </SortTh>
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map((row) => (
              <tr
                key={row.hid}
                data-system={row.system.name}
                data-group={row.group.name}
                data-status={row.status}
                className={row.status === REMOVED ? "muted" : undefined}
              >
                <th scope="row">
                  <Link to={`/groups/${encodeURIComponent(row.group.hid)}`}>{row.group.name}</Link>
                </th>
                <td>
                  <Link className="value-link" to={systemPath(row.system_hid)}>
                    {row.system.name}
                  </Link>
                </td>
                <td>{kindOf(row.system.kind)}</td>
                <td className="mono">{row.external_id || <span className="muted">—</span>}</td>
                <td>{registrationStatus(row.status, row.system.name)}</td>
                {anyState && <OwnState of={row} />}
                <td className="nowrap">
                  <Time at={row.confirmed_at} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
