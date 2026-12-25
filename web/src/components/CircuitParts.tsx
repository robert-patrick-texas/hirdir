// The parts of a circuit's page (P-145 to P-150), each a line that opens (P-402): the devices it
// connects, the segments of its path, its cost lines with the totals, its groups, its two sides
// with their dates, where its cost counts, and all that it is. Each part is changed by its own
// route, and each change says what it did; a value the server refuses is shown under its field,
// with the server's reason.

import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { costText, countsText, datesText, devicesText, segmentsText } from "../lib/circuitPage";
import {
  CARRIER_ROLE_LIST,
  CIRCUIT_TYPE_LIST,
  type Circuit,
  circuitGroupPath,
  connectedHids,
  countingSide,
  dateInForce,
  devicePath,
  devicesBody,
  groupKindLabel,
  lineCarrier,
  lineCarriers,
  mbpsText,
  moneyText,
  notInServiceText,
  otherSide,
  ownerPath,
  type PendingDevice,
  rateText,
  readMoney,
  type Segment,
  SIDE_DATES,
  SIDES,
  type Side,
  type SideDate,
  segmentName,
  segmentSpecs,
  sideLabel,
  sideOf,
  switchServiceText,
  vendorPath,
  weightHint,
} from "../lib/circuits";
import { effectiveText } from "../lib/effective";
import { itemName, today } from "../lib/format";
import { type Loaded, type Removed, useAction, useHeld, useRemoved } from "../lib/hooks";
import { keepKeyboardAt } from "../lib/keyboard";
import { useVendorOptions, withCurrent } from "../lib/lists";
import { NOTICE } from "../lib/notice";
import { choiceLabel, optionLabel, RECORD_STATUSES } from "../lib/options";
import { canonicalDecimal, type FieldSpec, withNote } from "../lib/patch";
import { placePath } from "../lib/places";
import { fieldErrors } from "../lib/problems";
import { dateValue, decimalValue } from "../lib/sort";
import { useSorting } from "../lib/useSorting";
import { saved } from "../lib/words";
import { Closable, CloseButton, Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { SelectField, TextAreaField, TextField } from "./Field";
import { TextInPlace } from "./InPlace";
import { OpenedForm, OpensForms } from "./ItemForms";
import { ItemPicker } from "./ItemPicker";
import { Part } from "./Part";
import { Problem } from "./Problem";
import { ChangedMeanwhile, CreateForm, EditForm, useShownRefusal } from "./RecordForm";
import { FormRow, useOpeners } from "./RowForm";
import { findGroups, SearchPicker } from "./SearchPicker";
import { SortTh } from "./SortTh";
import { Time } from "./Time";

type Choice = Schemas["ChoiceOut"];
type CostLine = Schemas["CircuitCostOut"];
type Device = Schemas["CircuitDeviceOut"];

export function Dash() {
  return <span className="muted">—</span>;
}

function Fact({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd {...(testId ? { "data-testid": testId } : {})}>{children || <Dash />}</dd>
    </>
  );
}

/**
 * A form that a button of a table opens, beneath its row or beneath the table: its heading, and
 * the Close that the form draws, which asks first where something is not saved (P-402).
 */
function FormOfRow(props: { id: string; title: string; onClose: () => void; children: ReactNode }) {
  const { id, title, onClose, children } = props;
  const section = useRef<HTMLElement>(null);
  return (
    <section aria-labelledby={id} className="panel t-panel" ref={section}>
      <h3 id={id}>{title}</h3>
      <Closable title={title} within={section} onClose={onClose}>
        {children}
      </Closable>
    </section>
  );
}

function yes(value: boolean): string {
  return value ? "Yes" : "No";
}

// --- what it is -----------------------------------------------------------------------

interface CircuitFactsProps {
  circuit: Circuit;
  choices: readonly Choice[] | undefined;
  /** Whether the person may change it: its description and its notes, where they stand (P-401). */
  mayEdit: boolean;
  /** Read the circuit again. */
  onReload: () => void;
}

/** The description or the notes of a circuit, changed where they stand (P-401). */
function CircuitText(props: {
  circuit: Circuit;
  field: "description" | "notes";
  label: string;
  onReload: () => void;
}) {
  const { circuit, field, label, onReload } = props;
  return (
    <TextInPlace
      label={`${label} of ${circuit.name}`}
      name={field}
      value={circuit[field] ?? ""}
      record={circuit}
      save={(value, version) =>
        api.request("patch", "/api/v1/circuits/{hid}", {
          path: { hid: circuit.hid },
          body: { row_version: version, [field]: value },
        })
      }
      reload={onReload}
      maxLength={10000}
      lines
    />
  );
}

/** What a circuit is: its fields, and what the server works out when it is read. */
export function CircuitFacts({ circuit, choices, mayEdit, onReload }: CircuitFactsProps) {
  const text = (field: "description" | "notes", label: string) =>
    mayEdit ? (
      <CircuitText circuit={circuit} field={field} label={label} onReload={onReload} />
    ) : (
      circuit[field] && <span className="in-place-text">{circuit[field]}</span>
    );
  const weight = circuit.effective.support_weight;
  // How many facts the list has, the blank ones with them, as its line says.
  const list = useRef<HTMLDListElement>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(list.current?.querySelectorAll(":scope > dt").length ?? 0);
  });
  return (
    <Part id="circuit" title="All facts" value={`${count}, with the blank ones`}>
      <dl className="facts" ref={list}>
        <Fact label="Name">{circuit.name}</Fact>
        <Fact label="Enterprise circuit ID" testId="enterprise-id">
          {circuit.enterprise_circuit_id && (
            <span className="mono">{circuit.enterprise_circuit_id}</span>
          )}
        </Fact>
        <Fact label="Type">{choiceLabel(choices, CIRCUIT_TYPE_LIST, circuit.circuit_type)}</Fact>
        <Fact label="Speed" testId="speed">
          {circuit.speed && (
            <>
              <strong>{circuit.speed}</strong>
              <span className="muted">
                {" "}
                · port {mbpsText(circuit.port_mbps)} Mbps · down{" "}
                <span
                  data-testid="rate-down"
                  data-source={circuit.effective.down_mbps.source}
                  className={
                    circuit.effective.down_mbps.source === "port" ? "inherited" : undefined
                  }
                >
                  {rateText(circuit.effective.down_mbps)}
                </span>{" "}
                · up{" "}
                <span
                  data-testid="rate-up"
                  data-source={circuit.effective.up_mbps.source}
                  className={circuit.effective.up_mbps.source === "port" ? "inherited" : undefined}
                >
                  {rateText(circuit.effective.up_mbps)}
                </span>
                . Down is what each end receives, up what it sends.
              </span>
            </>
          )}
        </Fact>
        <Fact label="Description">{text("description", "Description")}</Fact>
        <Fact label="In service today" testId="in-service">
          {yes(circuit.in_service)}
        </Fact>
        <Fact label="Carries production">{yes(circuit.production)}</Fact>
        <Fact label="Primary carrier" testId="primary-carrier">
          {circuit.carrier && (
            <Link to={vendorPath(circuit.carrier.hid)}>{circuit.carrier.name}</Link>
          )}
        </Fact>
        <Fact label="Carrier circuit ID" testId="carrier-circuit-id">
          {circuit.carrier_circuit_id && <span className="mono">{circuit.carrier_circuit_id}</span>}
        </Fact>
        <Fact label="Billing account">{circuit.billing_account}</Fact>
        <Fact label="Billing contract">{circuit.billing_contract}</Fact>
        <Fact label="Owner" testId="owner">
          {circuit.owner && (
            <>
              <Link to={ownerPath(circuit.owner.hid)}>{circuit.owner.label}</Link>
              {circuit.owner_exception && (
                <span className="badge t-badge t-attention" data-testid="owner-exception">
                  Outside the operations team
                </span>
              )}
            </>
          )}
        </Fact>
        {circuit.owner_exception && (
          <Fact label="Reason for the exception">
            {circuit.owner_exception_reason}
            <span className="muted"> · the owner&apos;s own reason</span>
          </Fact>
        )}
        <Fact label="Support weight" testId="support-weight">
          {weight.value !== null && (
            <span
              data-source={weight.source}
              className={weight.source === "own" ? undefined : "inherited"}
            >
              {effectiveText(weight)}
              <span className="muted"> · {weightHint(weight)}</span>
            </span>
          )}
        </Fact>
        <Fact label="Tags">{circuit.tags.join(", ")}</Fact>
        <Fact label="Notes">{text("notes", "Notes")}</Fact>
        <Fact label="Changed">
          <Time at={circuit.updated_at} />
        </Fact>
        <Fact label="HID">
          <span className="mono">{circuit.hid}</span>
        </Fact>
      </dl>
    </Part>
  );
}

// --- its two sides --------------------------------------------------------------------

/**
 * A date of a side as its page shows it (P-320 (2)): the A side's own; the Z side's own,
 * or, where it is blank, the A side's in force, in the lighter style of a value from
 * elsewhere, saying so.
 */
function SideDateShown({ circuit, side, name }: { circuit: Circuit; side: Side; name: SideDate }) {
  const date = dateInForce(circuit, side, name);
  // A blank date is shown as every blank fact is (review of 0.9.18).
  if (date.value === null) return <Dash />;
  if (date.source !== "a_side") return <span data-source={date.source}>{date.value}</span>;
  return (
    <span data-source="a_side" className="inherited">
      {date.value}
      <span className="muted"> · the A side&apos;s, read where the Z side has none</span>
    </span>
  );
}

/**
 * Each side: its location's path and site, or, for the Z side, the network it reaches,
 * or neither, with its note; and beneath it its three dates (P-317, P-320).
 */
export function CircuitSides({ circuit }: { circuit: Circuit }) {
  const counting = countingSide(circuit);
  const deciding = circuit.cost_side === "z" ? "z" : "a";
  return (
    <Part id="sides" title="Dates of both sides" value={datesText(circuit, today())}>
      <p className="hint">
        The A side is the source and the Z side the destination. A side at a location has that
        location&apos;s site, region, address and site contacts. A side with no location ends
        outside the network, and its note says where. A Z side may name the carrier&apos;s network
        it reaches instead. Each side has its dates. A blank date of the Z side is read as the A
        side&apos;s. The dates of the side its cost counts at say whether it is in service.
      </p>
      {SIDES.map(({ value: side, label }) => {
        const { at, network, note } = sideOf(circuit, side);
        return (
          <div key={side} className="circuit-side" data-testid={`side-${side}-of`}>
            <h3>{label}</h3>
            <dl className="facts">
              <Fact label="Ends at" testId={`side-${side}`}>
                <span data-location={at?.location_hid ?? ""} data-network={network?.hid ?? ""}>
                  {at ? (
                    <>
                      <Link to={placePath("location", at.location_hid)}>{at.path}</Link>
                      {at.record_status !== "active" && (
                        <span className="badge t-badge t-attention">
                          {optionLabel(RECORD_STATUSES, at.record_status)}
                        </span>
                      )}
                      <span className="muted">
                        {" "}
                        · site <Link to={placePath("site", at.site_hid)}>{at.site_path}</Link>
                      </span>
                    </>
                  ) : network ? (
                    <>
                      <span className="muted">The carrier network </span>
                      <Link to={circuitGroupPath(network.hid)} data-testid="z-network">
                        {network.name}
                      </Link>
                      {network.record_status !== "active" && (
                        <span className="badge t-badge t-attention">
                          {optionLabel(RECORD_STATUSES, network.record_status)}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="muted">No location</span>
                  )}
                  {note && (
                    <span data-testid={`note-${side}`}>
                      {" "}
                      · <em>{note}</em>
                    </span>
                  )}
                  {counting === side && (
                    <>
                      {" "}
                      <span className="badge t-badge mark" data-testid={`counts-${side}`}>
                        {counting === circuit.cost_side
                          ? "Its cost counts here"
                          : "Its cost and weight count at this site"}
                      </span>
                    </>
                  )}
                </span>
              </Fact>
              {SIDE_DATES.map(({ name, label: dateLabel }) => (
                <Fact key={name} label={dateLabel} testId={`${side}-${name}`}>
                  <SideDateShown circuit={circuit} side={side} name={name} />
                </Fact>
              ))}
            </dl>
            {/* 0.9.18: the side cost_side names, whose dates decide in service, and the
                site its cost counts at are said apart (review of 0.9.18, finding 5). */}
            {deciding === side && (
              <p className="hint" data-testid={`dates-decide-${side}`}>
                {counting === side
                  ? `Its cost counts at the ${sideLabel(side)}: these dates say whether it is in service, and the months its cost counts.`
                  : `Its cost is set to count at the ${sideLabel(side)}: these dates say whether it is in service, and the months its cost counts. The ${sideLabel(side)} has no location, so its cost and its weight count at the site of the ${sideLabel(counting)}.`}
              </p>
            )}
          </div>
        );
      })}
    </Part>
  );
}

// --- where it counts ------------------------------------------------------------------

interface ChangeProps {
  circuit: Circuit;
  mayEdit: boolean;
  onChanged: (text: string) => void;
}

/**
 * The side whose site the cost and the support weight of the circuit count at, and the
 * control that switches it to the other side. A circuit counts at its A side unless it
 * is switched, one circuit at a time (P-150).
 */
export function WhereItCounts(props: ChangeProps & { onReload: () => void }) {
  const { circuit, mayEdit, onChanged, onReload } = props;
  const action = useAction(circuit.row_version, circuit.hid);
  const named = circuit.cost_side;
  const counting = countingSide(circuit);
  const other = otherSide(named);
  const otherAt = sideOf(circuit, other).at;
  // 0.9.18: the dates of the side named decide whether it is in service, the months its
  // cost counts and its weight, wherever its cost counts (P-320 (4), review finding 4).
  // The server says what the other side's dates would give (P-374 (5)).
  const service = switchServiceText(circuit);
  const changesToday = circuit.at_other_side.in_service !== circuit.in_service;
  const switchLabel = `Count it at the ${sideLabel(other)}`;
  const foot = useRef<HTMLDivElement>(null);

  async function switchSide() {
    // 0.9.26: the button is disabled while the change is sent; pressed by the keyboard, it
    // leaves the keyboard at the foot of the part, where it is after a refusal (P-380).
    keepKeyboardAt(foot.current);
    const result = await action.run(() =>
      api.request("patch", "/api/v1/circuits/{hid}", {
        path: { hid: circuit.hid },
        body: { row_version: circuit.row_version, cost_side: other },
      }),
    );
    if (result.ok) onChanged(`The cost of ${circuit.name} now counts at its ${sideLabel(other)}.`);
  }

  const where = otherAt
    ? `Its cost and its weight then count at ${otherAt.site_path}.`
    : `The ${sideLabel(other)} has no location: its cost and its weight would still count at the site of the ${sideLabel(named)}.`;
  return (
    <Part id="counts" title="Where it counts" value={countsText(circuit)}>
      <Problem error={action.error} shown={[]} onReload={onReload} />
      <p data-testid="counts-at" data-side={named} data-counting={counting}>
        Its cost and its support weight count at its <strong>{sideLabel(named)}</strong>
        {counting !== named && (
          <>, which has no location: they count at the site of the {sideLabel(counting)}</>
        )}
        {circuit.cost_site_path ? (
          <>
            , at the site{" "}
            <Link to={placePath("site", circuit.cost_site_hid ?? "")} data-testid="cost-site">
              {circuit.cost_site_path}
            </Link>
            .
          </>
        ) : (
          "."
        )}{" "}
        The dates of the {sideLabel(named)} say whether it is in service, and the months its cost
        counts.
      </p>
      {mayEdit && (
        <div className="actions" data-testid="switch-side" ref={foot} tabIndex={-1}>
          {changesToday ? (
            <ConfirmButton
              label={switchLabel}
              title={`${switchLabel}?`}
              confirmLabel={switchLabel}
              onConfirm={switchSide}
              disabled={action.busy}
            >
              <p>{service}</p>
              <p>{where}</p>
            </ConfirmButton>
          ) : (
            <button type="button" disabled={action.busy} onClick={switchSide}>
              {switchLabel}
            </button>
          )}
          <p className="hint" data-testid="switch-side-words">
            {[where, service].filter(Boolean).join(" ")}
          </p>
        </div>
      )}
    </Part>
  );
}

// --- its segments ---------------------------------------------------------------------

type SegmentsProps = ChangeProps & {
  choices: readonly Choice[] | undefined;
  /** The circuit as the page reads it: the focus goes back once it has been read again. */
  read: Loaded<Circuit>;
};

// What the button that adds a segment is known by, among those that open a form; and the
// heading of a part, which takes the focus once a row of it is gone.
const ADD = "add";
const HEADING = "heading";

/**
 * The segments of a circuit's path (P-347), each with its carrier, its role, its side and
 * its ID, added, changed and removed here. The form of one opens beneath its row (P-171).
 * The primary carrier is the circuit's own, among its facts.
 */
export function CircuitSegments({ circuit, choices, mayEdit, onChanged, read }: SegmentsProps) {
  // 0.9.27: a segment that someone else removed meanwhile is said above the table, and the
  // circuit is read again, so that its row goes, and its form (P-386).
  const removed = useRemoved(read.reload);
  const removing = useAction(undefined, undefined, removed.heard);
  const [open, setOpen] = useState<string | null>(null);
  const openers = useOpeners(read, removing.busy);
  const segments = circuit.carriers ?? [];
  const sorting = useSorting(segments, {
    vendor: (segment) => segment.vendor,
    role: (segment) => choiceLabel(choices, CARRIER_ROLE_LIST, segment.role),
    side: (segment) => segment.side,
    circuitId: (segment) => segment.carrier_circuit_id,
    priority: (segment) => segment.priority,
    notes: (segment) => segment.notes,
  });

  function show(key: string) {
    openers.forget();
    setOpen(key);
  }

  function close(key: string, reading = false) {
    setOpen(null);
    openers.closed(key, reading);
  }

  async function remove(segment: Segment) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/circuits/{hid}/carriers/{link_hid}", {
        path: { hid: circuit.hid, link_hid: segment.hid },
      }),
    );
    if (!result.ok) return;
    openers.closed(HEADING, true);
    onChanged(`Segment ${segmentName(segment, choices)} removed.`);
  }

  return (
    <Part
      id="segments"
      title="Segments"
      value={segmentsText(circuit)}
      headingRef={openers.opener(HEADING)}
      data-testid="segments"
    >
      <p className="hint">
        The parts of its path from the A side to the Z side, such as a last mile, a transit
        provider&apos;s part or a cross-connect. Each part has its carrier and the ID that carrier
        gives it. Record those worth recording.
      </p>
      {/* The sentence says why it is not removed: the field it names is none of this page. */}
      <Problem error={removing.error} shown={["vendor_hid"]} />
      <Problem error={removed.error} />
      {segments.length === 0 ? (
        <p className="muted" data-testid="no-segment">
          No segment
          {circuit.carrier && `: ${circuit.carrier.name} carries it from end to end`}.
        </p>
      ) : (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">The segments of {circuit.name}</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="vendor">
                  Carrier
                </SortTh>
                <SortTh sort={sorting} column="role">
                  Role
                </SortTh>
                <SortTh sort={sorting} column="side">
                  Side
                </SortTh>
                <SortTh sort={sorting} column="circuitId">
                  Carrier circuit ID
                </SortTh>
                <SortTh sort={sorting} column="priority" className="number">
                  Priority
                </SortTh>
                <SortTh sort={sorting} column="notes">
                  Notes
                </SortTh>
                {mayEdit && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((segment) => {
                const name = segmentName(segment, choices);
                return (
                  <Fragment key={segment.hid}>
                    <tr data-segment={name}>
                      <th scope="row">
                        <Link to={vendorPath(segment.vendor_hid)}>{segment.vendor}</Link>
                      </th>
                      <td>{choiceLabel(choices, CARRIER_ROLE_LIST, segment.role)}</td>
                      <td>{segment.side ? sideLabel(segment.side) : <Dash />}</td>
                      <td className="mono">{segment.carrier_circuit_id || <Dash />}</td>
                      <td className="number">{segment.priority}</td>
                      <td>{segment.notes || <Dash />}</td>
                      {mayEdit && (
                        <td className="row-actions">
                          <button
                            type="button"
                            ref={openers.opener(segment.hid)}
                            onClick={() => show(segment.hid)}
                            disabled={removing.busy}
                            aria-label={`Change the segment ${name}`}
                            aria-expanded={open === segment.hid}
                          >
                            Change
                          </button>
                          <ConfirmButton
                            label="Remove"
                            hiddenLabel={`the segment ${name}`}
                            title={`Remove the segment ${name}?`}
                            confirmLabel="Remove the segment"
                            onConfirm={() => remove(segment)}
                            disabled={removing.busy}
                          >
                            <p>
                              For a segment recorded by mistake. The vendor stays, and the audit
                              trail keeps what the segment was. If a cost line names a carrier that
                              only this segment has, give the line another carrier first.
                            </p>
                          </ConfirmButton>
                        </td>
                      )}
                    </tr>
                    {mayEdit && open === segment.hid && (
                      <FormRow of={segment.hid} columns={7}>
                        <ChangeSegment
                          circuit={circuit}
                          choices={choices}
                          segment={segment}
                          onSaved={() => {
                            close(segment.hid, true);
                            onChanged(saved("Segment"));
                          }}
                          onClose={() => close(segment.hid)}
                          onReload={read.reload}
                          onRemoved={removed.heard}
                        />
                      </FormRow>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && open !== ADD && (
        <p className="actions">
          <button type="button" ref={openers.opener(ADD)} onClick={() => show(ADD)}>
            Add a segment
          </button>
        </p>
      )}
      {mayEdit && open === ADD && (
        <AddSegment
          circuit={circuit}
          choices={choices}
          onAdded={(segment) => {
            close(ADD, true);
            onChanged(`Segment ${segmentName(segment, choices)} added.`);
          }}
          onClose={() => close(ADD)}
        />
      )}
    </Part>
  );
}

interface SegmentProps {
  circuit: Circuit;
  choices: readonly Choice[] | undefined;
}

/**
 * Add a segment to a circuit. Its carrier is the circuit's primary one unless another is
 * chosen. A twin that no ID tells apart is refused by the server, under Carrier circuit ID.
 */
function AddSegment({
  circuit,
  choices,
  onAdded,
  onClose,
}: SegmentProps & { onAdded: (segment: Segment) => void; onClose: () => void }) {
  const vendors = useVendorOptions();
  const form = useRef<HTMLDivElement>(null);
  return (
    <div ref={form}>
      <Closable title="Add a segment" within={form} onClose={onClose}>
        <CreateForm<Schemas["CircuitCarrierAdd"], Segment>
          title="Add a segment"
          specs={segmentSpecs(circuit, { vendors: vendors.data ?? [], choices }, null)}
          start={{ vendor_hid: circuit.carrier_hid ?? "" }}
          create={(body) =>
            api.request("post", "/api/v1/circuits/{hid}/carriers", {
              path: { hid: circuit.hid },
              body,
            })
          }
          onCreated={onAdded}
          submitLabel="Add the segment"
        >
          <Problem error={vendors.error} />
        </CreateForm>
      </Closable>
    </div>
  );
}

interface ChangeSegmentProps extends SegmentProps {
  segment: Segment;
  onSaved: () => void;
  onClose: () => void;
  onReload: () => void;
  onRemoved: Removed["heard"];
}

/** Change a segment: its carrier, role, side, ID, priority or notes. */
function ChangeSegment(props: ChangeSegmentProps) {
  const { circuit, choices, segment, onSaved, onClose, onReload, onRemoved } = props;
  const vendors = useVendorOptions();
  const offered = withCurrent(vendors.data, { value: segment.vendor_hid, label: segment.vendor });
  return (
    <FormOfRow
      id="change-segment"
      title={`Change the segment ${segmentName(segment, choices)}`}
      onClose={onClose}
    >
      <Problem error={vendors.error} />
      {/* 0.9.27: keyed by its row alone, so that what is typed stays while the circuit is
            read again (P-386). */}
      <EditForm<Segment, Schemas["CircuitCarrierPatch"]>
        closes
        specs={segmentSpecs(circuit, { vendors: offered, choices }, segment)}
        record={segment}
        save={(body) =>
          api.request("patch", "/api/v1/circuits/{hid}/carriers/{link_hid}", {
            path: { hid: circuit.hid, link_hid: segment.hid },
            body,
          })
        }
        onSaved={onSaved}
        onReload={onReload}
        onRemoved={onRemoved}
      />
    </FormOfRow>
  );
}

// --- its cost lines -------------------------------------------------------------------

/**
 * The cost of a circuit: the lines the carrier bills each month, each with its dates,
 * and the monthly cost, the sum of the lines billed today, beside the annual cost,
 * twelve times that. A new rate is a line that ends and one that begins; a line entered
 * by mistake is removed (P-150). 0.9.27: the form that changes or ends a line gives the
 * keyboard back to the button that opened it as it closes, as a form beneath a row does
 * (P-386 (5)).
 */
export function CircuitCosts(props: ChangeProps & { read: Loaded<Circuit> }) {
  const { circuit, mayEdit, onChanged, read } = props;
  // 0.9.27: a line that someone else removed meanwhile is said above the table, and the circuit
  // is read again, so that its row goes, and its form (P-386).
  const removed = useRemoved(read.reload);
  const removing = useAction(undefined, undefined, removed.heard);
  const [editing, setEditing] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const openers = useOpeners(read, removing.busy);
  const lines = circuit.costs ?? [];
  const primary = circuit.carrier?.name ?? null;
  const sorting = useSorting(lines, {
    description: (line) => line.description,
    monthly: (line) => decimalValue(line.monthly_cost),
    carrier: (line) => lineCarrier(line, primary),
    starts: (line) => dateValue(line.starts_on),
    ends: (line) => dateValue(line.ends_on),
    billed: (line) => (line.in_date ? "Yes" : "No"),
    notes: (line) => line.notes,
  });
  const chosen = lines.find((line) => line.hid === editing) ?? null;
  const toEnd = lines.find((line) => line.hid === ending) ?? null;

  function close(opener: string, reading = false) {
    setEditing(null);
    setEnding(null);
    openers.closed(opener, reading);
  }

  async function remove(line: CostLine) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/circuits/{hid}/costs/{line_hid}", {
        path: { hid: circuit.hid, line_hid: line.hid },
      }),
    );
    if (result.ok) onChanged(`Line ${line.description} removed from ${circuit.name}.`);
  }

  return (
    <Part
      id="costs"
      title="Cost"
      value={costText(moneyText(circuit.monthly_cost), lines.length)}
      data-testid="costs"
    >
      <dl className="totals" data-testid="cost-totals">
        <div>
          <dt>Monthly cost</dt>
          <dd data-testid="monthly-cost">{moneyText(circuit.monthly_cost)}</dd>
        </div>
        <div>
          <dt>Annual cost</dt>
          <dd data-testid="annual-cost">{moneyText(circuit.annual_cost)}</dd>
        </div>
      </dl>
      <p className="hint">
        The monthly cost is the sum of the lines billed today, while the circuit is in service; the
        annual cost is twelve times that. A credit is a line below zero. A line billed for a time is
        given an end; one entered by mistake is removed.
      </p>
      {!circuit.in_service && (
        <p className={NOTICE.info} data-testid="not-in-service">
          {notInServiceText(circuit, today())}
        </p>
      )}
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {lines.length === 0 ? (
        <p className="muted">No cost line.</p>
      ) : (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">The cost lines of {circuit.name}</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="description">
                  Line
                </SortTh>
                <SortTh sort={sorting} column="monthly" className="number">
                  Monthly cost
                </SortTh>
                <SortTh sort={sorting} column="carrier">
                  Billed by
                </SortTh>
                <SortTh sort={sorting} column="starts">
                  Starts
                </SortTh>
                <SortTh sort={sorting} column="ends">
                  Ends
                </SortTh>
                <SortTh sort={sorting} column="billed">
                  Billed today
                </SortTh>
                <SortTh sort={sorting} column="notes">
                  Notes
                </SortTh>
                {mayEdit && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((line) => (
                <tr
                  key={line.hid}
                  data-line={line.description}
                  className={line.in_date ? undefined : "row-dim"}
                >
                  <th scope="row">{line.description}</th>
                  <td className="number" data-testid="line-cost">
                    {moneyText(line.monthly_cost)}
                  </td>
                  <td className={line.vendor_hid ? undefined : "inherited"}>
                    {lineCarrier(line, primary)}
                  </td>
                  <td>{line.starts_on || <Dash />}</td>
                  <td data-testid="line-ends">{line.ends_on || <Dash />}</td>
                  <td data-testid="line-billed">{yes(line.in_date)}</td>
                  <td>{line.notes || <Dash />}</td>
                  {mayEdit && (
                    <td className="row-actions">
                      <button
                        type="button"
                        ref={openers.opener(line.hid)}
                        onClick={() => {
                          openers.forget();
                          setEnding(null);
                          setEditing(line.hid);
                        }}
                        disabled={removing.busy}
                      >
                        Change
                      </button>
                      <button
                        type="button"
                        ref={openers.opener(enderOf(line))}
                        onClick={() => {
                          openers.forget();
                          setEditing(null);
                          setEnding(line.hid);
                        }}
                        disabled={removing.busy}
                      >
                        End
                      </button>
                      <ConfirmButton
                        label="Remove"
                        title={`Remove the line ${line.description}?`}
                        confirmLabel="Remove the line"
                        onConfirm={() => remove(line)}
                        disabled={removing.busy}
                      >
                        <p>
                          For a line entered by mistake: it leaves every figure, also of the years
                          it was billed. For a line that was billed for a time, give it an end
                          instead. The audit trail keeps what the line was.
                        </p>
                      </ConfirmButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* 0.9.27: each form is keyed by its line alone, and stays while the circuit is read
          again (P-386). */}
      {mayEdit && toEnd && (
        <FormOfRow
          key={`end ${toEnd.hid}`}
          id={`end-line-${toEnd.hid}`}
          title={`End the line ${toEnd.description}`}
          onClose={() => close(enderOf(toEnd))}
        >
          <EndLine
            circuit={circuit}
            line={toEnd}
            onDone={(text) => {
              close(enderOf(toEnd), true);
              onChanged(text);
            }}
            onReload={read.reload}
            onRemoved={removed.heard}
          />
        </FormOfRow>
      )}
      {mayEdit && chosen && (
        <FormOfRow
          key={chosen.hid}
          id={`cost-form-${chosen.hid}`}
          title={`Change the line ${chosen.description}`}
          onClose={() => close(chosen.hid)}
        >
          <CostForm
            circuit={circuit}
            line={chosen}
            onDone={(text) => {
              close(chosen.hid, true);
              onChanged(text);
            }}
            onReload={read.reload}
            onRemoved={removed.heard}
          />
        </FormOfRow>
      )}
      {mayEdit && (
        <>
          <OpensForms of={[["cost", "Add a cost line"]]} />
          <OpenedForm name="cost" id="cost-form" title="Add a cost line">
            <CostForm circuit={circuit} line={null} onDone={onChanged} />
          </OpenedForm>
        </>
      )}
    </Part>
  );
}

/** What the button that ends a line is known by. */
function enderOf(line: CostLine): string {
  return `end ${line.hid}`;
}

interface CostFormProps {
  circuit: Circuit;
  /** The line to change, or null to add one. */
  line: CostLine | null;
  onDone: (text: string) => void;
  /** Read the circuit again, as when someone else has changed the line. */
  onReload?: () => void;
  /** The line was removed meanwhile: its table says so. */
  onRemoved?: Removed["heard"];
}

/**
 * Add a cost line, or change one: what it is, what it costs a month, who bills it, its dates.
 *
 * 0.9.27: each value of a line follows the line read again until it is typed in; one typed
 * over another's change says so. Reload drops what was typed, as every form does (P-386).
 */
function CostForm({ circuit, line, onDone, onReload, onRemoved }: CostFormProps) {
  const carriers = lineCarriers(circuit);
  const [description, setDescription, undoDescription, descriptionMeanwhile] = useHeld(
    line?.description ?? "",
    line?.description ?? "",
  );
  const [cost, setCost, undoCost, costMeanwhile] = useHeld(
    line?.monthly_cost ?? "",
    line?.monthly_cost ?? "",
  );
  const [vendor, setVendor, undoVendor, vendorMeanwhile] = useHeld(
    line?.vendor_hid ?? "",
    optionLabel(carriers, line?.vendor_hid ?? ""),
  );
  const [starts, setStarts, undoStarts, startsMeanwhile] = useHeld(
    line?.starts_on ?? "",
    line?.starts_on ?? "",
  );
  const [ends, setEnds, undoEnds, endsMeanwhile] = useHeld(
    line?.ends_on ?? "",
    line?.ends_on ?? "",
  );
  const [notes, setNotes, undoNotes, notesMeanwhile] = useHeld(
    line?.notes ?? "",
    line?.notes ?? "",
  );
  const action = useAction(line?.row_version, line?.hid, onRemoved);
  const known = ["description", "monthly_cost", "vendor_hid", "starts_on", "ends_on", "notes"];
  const refused = fieldErrors(action.error, known).shown;
  const [form, refusedNow] = useShownRefusal();
  const amount = readMoney(cost);
  const badAmount = "error" in amount ? amount.error : undefined;
  const ready = description.trim() !== "" && "value" in amount && amount.value !== null;
  // The carrier of the line that was added last stays for the next one: it is nothing to save.
  const [kept, setKept] = useState("");
  const typed: Array<[now: string, was: string | null | undefined]> = [
    [description, line?.description],
    [cost, line?.monthly_cost],
    [starts, line?.starts_on],
    [ends, line?.ends_on],
    [notes, line?.notes],
    [vendor, line ? line.vendor_hid : kept],
  ];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !("value" in amount) || amount.value === null) return;
    const text = (value: string) => (value.trim() === "" ? null : value.trim());
    if (line === null) {
      const body: Schemas["CircuitCostAdd"] = {
        description: description.trim(),
        monthly_cost: amount.value,
        vendor_hid: text(vendor),
        starts_on: text(starts),
        ends_on: text(ends),
        notes: text(notes),
      };
      const result = await action.run(() =>
        api.request("post", "/api/v1/circuits/{hid}/costs", { path: { hid: circuit.hid }, body }),
      );
      if (!result.ok) {
        refusedNow();
        return;
      }
      onDone(`Line ${result.value.description} added to ${circuit.name}.`);
      setKept(vendor);
      setDescription("");
      setCost("");
      setStarts("");
      setEnds("");
      setNotes("");
      return;
    }
    const body: Schemas["CircuitCostPatch"] = { row_version: line.row_version };
    if (description.trim() !== line.description) body.description = description.trim();
    if (canonicalDecimal(amount.value) !== canonicalDecimal(line.monthly_cost)) {
      body.monthly_cost = amount.value;
    }
    if (text(vendor) !== line.vendor_hid) body.vendor_hid = text(vendor);
    if (text(starts) !== line.starts_on) body.starts_on = text(starts);
    if (text(ends) !== line.ends_on) body.ends_on = text(ends);
    if (text(notes) !== line.notes) body.notes = text(notes);
    const result = await action.run(() =>
      api.request("patch", "/api/v1/circuits/{hid}/costs/{line_hid}", {
        path: { hid: circuit.hid, line_hid: line.hid },
        body,
      }),
    );
    if (result.ok) onDone(saved(`Line ${result.value.description}`));
    else refusedNow();
  }

  return (
    <form onSubmit={submit} className="stack" noValidate ref={form}>
      <Problem
        error={action.error}
        shown={known}
        {...(onReload
          ? {
              onReload: () => {
                undoDescription();
                undoCost();
                undoVendor();
                undoStarts();
                undoEnds();
                undoNotes();
                onReload();
              },
            }
          : {})}
      />
      <ChangedMeanwhile
        told={[
          ["Line", descriptionMeanwhile],
          ["Monthly cost", costMeanwhile],
          ["Billed by", vendorMeanwhile],
          ["Billed from", startsMeanwhile],
          ["Billed until", endsMeanwhile],
          ["Notes", notesMeanwhile],
        ]}
      />
      <div className="fields">
        <TextField
          label="Line"
          name="description"
          value={description}
          onChange={setDescription}
          required
          maxLength={200}
          autoComplete="off"
          disabled={action.busy}
          error={refused.description}
          hint={withNote(
            descriptionMeanwhile,
            "As the carrier bills it: Port, Local loop, Access, Promotional credit. No two lines of a circuit have the same.",
          )}
        />
        <TextField
          label="Monthly cost"
          name="monthly_cost"
          value={cost}
          onChange={setCost}
          required
          inputMode="decimal"
          maxLength={20}
          autoComplete="off"
          disabled={action.busy}
          error={refused.monthly_cost ?? badAmount}
          hint={withNote(costMeanwhile, "Below zero for a credit.")}
        />
        <SelectField
          label="Billed by"
          name="vendor_hid"
          value={vendor}
          onChange={setVendor}
          disabled={action.busy}
          error={refused.vendor_hid}
          hint={withNote(
            vendorMeanwhile,
            "The primary carrier, or the carrier of a segment above.",
          )}
        >
          {carriers.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Billed from"
          name="starts_on"
          type="date"
          value={starts}
          onChange={setStarts}
          disabled={action.busy}
          error={refused.starts_on}
          hint={withNote(startsMeanwhile, "Blank: from the start.")}
        />
        <TextField
          label="Billed until"
          name="ends_on"
          type="date"
          value={ends}
          onChange={setEnds}
          disabled={action.busy}
          error={refused.ends_on}
          hint={withNote(endsMeanwhile, "Blank: with no end.")}
        />
        <TextAreaField
          label="Notes"
          name="notes"
          value={notes}
          onChange={setNotes}
          maxLength={10000}
          disabled={action.busy}
          error={refused.notes}
          hint={notesMeanwhile}
        />
      </div>
      <p className="actions">
        <button type="submit" className="t-primary" disabled={action.busy || !ready}>
          {line ? "Save the line" : "Add the line"}
        </button>
        <CloseButton />
        <Unsaved holds={typed.some(([now, was]) => now !== (was ?? ""))} saving={action.busy} />
      </p>
    </form>
  );
}

/**
 * Give a cost line an end: the last day it is billed. A new rate is a line that begins after it.
 * 0.9.27: an end typed over another's change says so, and Reload drops it (P-386).
 */
function EndLine(props: {
  circuit: Circuit;
  line: CostLine;
  onDone: (text: string) => void;
  /** Read the circuit again, as when someone else has changed the line. */
  onReload: () => void;
  /** The line was removed meanwhile: its table says so. */
  onRemoved: Removed["heard"];
}) {
  const { circuit, line, onDone, onReload, onRemoved } = props;
  const [day, setDay, undoDay, meanwhile] = useHeld(line.ends_on ?? today(), line.ends_on ?? "");
  const action = useAction(line.row_version, line.hid, onRemoved);
  const refused = fieldErrors(action.error, ["ends_on"]).shown;
  const [form, refusedNow] = useShownRefusal();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (day.trim() === "") return;
    const result = await action.run(() =>
      api.request("patch", "/api/v1/circuits/{hid}/costs/{line_hid}", {
        path: { hid: circuit.hid, line_hid: line.hid },
        body: { row_version: line.row_version, ends_on: day.trim() },
      }),
    );
    if (result.ok) onDone(`The line ${line.description} is billed until ${day.trim()}.`);
    else refusedNow();
  }

  return (
    <form onSubmit={submit} className="stack" noValidate ref={form}>
      <Problem
        error={action.error}
        shown={["ends_on"]}
        onReload={() => {
          undoDay();
          onReload();
        }}
      />
      <ChangedMeanwhile told={[["Last day billed", meanwhile]]} />
      <div className="fields">
        <TextField
          label="Last day billed"
          name="ends_on"
          type="date"
          value={day}
          onChange={setDay}
          required
          disabled={action.busy}
          error={refused.ends_on}
          hint={meanwhile}
        />
      </div>
      <p className="actions">
        <button type="submit" className="t-primary" disabled={action.busy || day.trim() === ""}>
          End the line
        </button>
        <CloseButton />
        <Unsaved holds={day !== (line.ends_on ?? today())} saving={action.busy} />
      </p>
    </form>
  );
}

// --- its devices ----------------------------------------------------------------------

/**
 * The devices a circuit connects, each on its side and at the interface the circuit lands
 * on: the router at each end, or the pair of routers in a group that share it. Chosen from
 * the inventory several at a time, and sent together. One connected by mistake, or whose
 * device was taken out, is removed (P-147). The interface and the notes of one are changed
 * in a form beneath its row (P-330, P-351).
 */
export function CircuitDevices(props: ChangeProps & { read: Loaded<Circuit> }) {
  const { circuit, mayEdit, onChanged, read } = props;
  // 0.9.27: a connection that someone else removed meanwhile is said above the table, and the
  // circuit is read again, so that its row goes, and its form (P-386).
  const removed = useRemoved(read.reload);
  const removing = useAction(undefined, undefined, removed.heard);
  const [open, setOpen] = useState<string | null>(null);
  const busy = removing.busy;
  const openers = useOpeners(read, busy);
  const devices = circuit.devices ?? [];
  const sorting = useSorting(devices, {
    side: (device) => device.side,
    device: (device) => device.name,
    interface: (device) => device.interface,
    kind: (device) => (device.item_hid ? "Item" : "Device group"),
    status: (device) => device.record_status,
    notes: (device) => device.notes,
  });

  async function remove(device: Device) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/circuits/{hid}/devices/{link_hid}", {
        path: { hid: circuit.hid, link_hid: device.hid },
      }),
    );
    if (!result.ok) return;
    openers.closed(HEADING, true);
    onChanged(`${device.name} is no longer connected to ${circuit.name}.`);
  }

  function close(device: Device, reading = false) {
    setOpen(null);
    openers.closed(device.hid, reading);
  }

  return (
    <Part
      id="devices"
      title="Devices"
      value={devicesText(devices)}
      headingRef={openers.opener(HEADING)}
      data-testid="devices"
    >
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {devices.length === 0 ? (
        <p className="muted">No device connected.</p>
      ) : (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">The devices {circuit.name} connects</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="side">
                  Side
                </SortTh>
                <SortTh sort={sorting} column="device">
                  Device
                </SortTh>
                <SortTh sort={sorting} column="interface">
                  Interface
                </SortTh>
                <SortTh sort={sorting} column="kind">
                  Kind
                </SortTh>
                <SortTh sort={sorting} column="status">
                  Status
                </SortTh>
                <SortTh sort={sorting} column="notes">
                  Notes
                </SortTh>
                {mayEdit && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((device) => (
                <Fragment key={device.hid}>
                  <tr
                    data-device={device.name}
                    data-side={device.side}
                    className={device.record_status === "retired" ? "row-dim" : undefined}
                  >
                    <td>{sideLabel(device.side)}</td>
                    <th scope="row">
                      <Link to={devicePath(device)}>{device.name}</Link>
                    </th>
                    <td className="mono" data-testid="device-interface">
                      {device.interface || <Dash />}
                    </td>
                    <td>{device.item_hid ? "Item" : "Device group"}</td>
                    <td>
                      {device.record_status === "active" ? (
                        "Active"
                      ) : (
                        <span className="badge t-badge t-attention">
                          {optionLabel(RECORD_STATUSES, device.record_status)}
                        </span>
                      )}
                    </td>
                    <td>{device.notes || <Dash />}</td>
                    {mayEdit && (
                      <td className="row-actions">
                        <button
                          type="button"
                          ref={openers.opener(device.hid)}
                          onClick={() => {
                            openers.forget();
                            setOpen(device.hid);
                          }}
                          disabled={busy}
                          aria-label={`Change the connection of ${device.name}`}
                          aria-expanded={open === device.hid}
                        >
                          Change
                        </button>
                        <MoveDevice
                          circuit={circuit}
                          device={device}
                          disabled={busy}
                          opener={openers.opener(moverOf(device))}
                          onMoved={(ok) => openers.closed(moverOf(device), ok)}
                          onChanged={onChanged}
                          onReload={read.reload}
                          onRemoved={removed.heard}
                        >
                          <ConfirmButton
                            label="Disconnect"
                            title={`Disconnect ${device.name} from ${circuit.name}?`}
                            confirmLabel="Disconnect"
                            onConfirm={() => remove(device)}
                            disabled={removing.busy}
                          >
                            <p>
                              For a device connected by mistake, or one taken out. The device stays,
                              and the audit trail keeps what the connection was.
                            </p>
                          </ConfirmButton>
                        </MoveDevice>
                      </td>
                    )}
                  </tr>
                  {mayEdit && open === device.hid && (
                    <FormRow of={device.hid} columns={7}>
                      <ChangeDevice
                        circuit={circuit}
                        device={device}
                        onSaved={() => {
                          close(device, true);
                          onChanged(saved(`Connection of ${device.name}`));
                        }}
                        onClose={() => close(device)}
                        onReload={read.reload}
                        onRemoved={removed.heard}
                      />
                    </FormRow>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && (
        <>
          <OpensForms of={[["connect", "Connect devices"]]} />
          <OpenedForm name="connect" id="connect-devices" title="Connect devices">
            <ConnectDevices
              circuit={circuit}
              onChanged={(text) => {
                openers.closed(HEADING, true);
                onChanged(text);
              }}
            />
          </OpenedForm>
        </>
      )}
    </Part>
  );
}

/** What the button that moves a device to the other side is known by. */
function moverOf(device: Device): string {
  return `move ${device.hid}`;
}

/**
 * The button that moves a device to the other side, and the buttons after it in its row.
 * 0.9.27: sent with the version of the device's connection, so that its stale refusal says
 * so in the row, with Reload, and goes once the circuit is read with a newer one (P-386).
 */
function MoveDevice(props: {
  circuit: Circuit;
  device: Device;
  disabled: boolean;
  opener: (button: HTMLElement | null) => (() => void) | undefined;
  /** The move was answered: whether it was taken. */
  onMoved: (ok: boolean) => void;
  onChanged: (text: string) => void;
  onReload: () => void;
  /** The connection was removed meanwhile: its table says so. */
  onRemoved: Removed["heard"];
  children: ReactNode;
}) {
  const { circuit, device, disabled, opener, onMoved, onChanged, onReload, children } = props;
  const action = useAction(device.row_version, device.hid, props.onRemoved);
  const side = otherSide(device.side);

  async function move() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/circuits/{hid}/devices/{link_hid}", {
        path: { hid: circuit.hid, link_hid: device.hid },
        body: { row_version: device.row_version, side },
      }),
    );
    onMoved(result.ok);
    if (result.ok) onChanged(`${device.name} is now on the ${sideLabel(side)} of ${circuit.name}.`);
  }

  return (
    <>
      <button type="button" ref={opener} onClick={move} disabled={disabled || action.busy}>
        To the {sideLabel(side)}
      </button>
      {children}
      <Problem error={action.error} onReload={onReload} />
    </>
  );
}

const INTERFACE_HINT =
  "The interface the circuit lands on, as the device names it: Gi0/0/1, or a subinterface, Gi0/0/1.100.";

const DEVICE_SPECS: FieldSpec[] = [
  { name: "interface", label: "Interface", kind: "text", maxLength: 100, hint: INTERFACE_HINT },
  { name: "notes", label: "Notes", kind: "longtext", maxLength: 10000 },
];

interface ChangeDeviceProps {
  circuit: Circuit;
  device: Device;
  onSaved: () => void;
  onClose: () => void;
  onReload: () => void;
  onRemoved: Removed["heard"];
}

/** Change the interface a circuit lands on at a device, or the notes of the connection. */
function ChangeDevice(props: ChangeDeviceProps) {
  const { circuit, device, onSaved, onClose, onReload, onRemoved } = props;
  return (
    <FormOfRow id="change-device" title={`The connection of ${device.name}`} onClose={onClose}>
      <EditForm<Device, Schemas["CircuitDevicePatch"]>
        closes
        specs={DEVICE_SPECS}
        record={device}
        save={(body) =>
          api.request("patch", "/api/v1/circuits/{hid}/devices/{link_hid}", {
            path: { hid: circuit.hid, link_hid: device.hid },
            body,
          })
        }
        onSaved={onSaved}
        onReload={onReload}
        onRemoved={onRemoved}
      />
    </FormOfRow>
  );
}

/** Choose items and device groups to connect, each on its side, and connect them together. */
function ConnectDevices({
  circuit,
  onChanged,
}: {
  circuit: Circuit;
  onChanged: (text: string) => void;
}) {
  const [side, setSide] = useState<Side>("a");
  const [pending, setPending] = useState<PendingDevice[]>([]);
  const action = useAction();
  const taken = [...connectedHids(circuit.devices ?? []), ...pending.map((device) => device.hid)];
  const rows = useSorting(pending, {
    device: (device) => device.name,
    kind: (device) => device.kind,
    side: (device) => device.side,
    interface: (device) => device.interface,
  });

  function add(device: PendingDevice) {
    setPending((was) => (was.some((one) => one.hid === device.hid) ? was : [...was, device]));
  }

  function change(hid: string, next: Partial<Pick<PendingDevice, "side" | "interface">>) {
    setPending((was) => was.map((one) => (one.hid === hid ? { ...one, ...next } : one)));
  }

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (pending.length === 0) return;
    const result = await action.run(() =>
      api.request("post", "/api/v1/circuits/{hid}/devices", {
        path: { hid: circuit.hid },
        body: devicesBody(pending),
      }),
    );
    if (!result.ok) return;
    const count = pending.length;
    setPending([]);
    onChanged(
      count === 1
        ? `${pending[0]?.name ?? "The device"} is now connected to ${circuit.name}.`
        : `${count} devices are now connected to ${circuit.name}.`,
    );
  }

  return (
    <>
      <p className="hint">
        Choose the items and device groups of the inventory it connects, as many as there are. Give
        each its side, and the interface the circuit lands on if you know it. Then connect them
        together. A device is connected to a circuit once; a retired one is not offered.
      </p>
      <form onSubmit={connect} className="stack" noValidate>
        <Problem error={action.error} />
        <div className="fields">
          <SelectField
            label="Side of what is chosen next"
            name="side"
            value={side}
            onChange={(next) => setSide(next === "z" ? "z" : "a")}
            disabled={action.busy}
          >
            {SIDES.map((one) => (
              <option key={one.value} value={one.value}>
                {one.label}
              </option>
            ))}
          </SelectField>
          <ItemPicker
            label="Add an item"
            taken={taken}
            disabled={action.busy}
            onPick={(item) =>
              add({
                kind: "item",
                hid: item.hid,
                name: itemName(item),
                side,
                interface: "",
              })
            }
          />
          <SearchPicker
            label="Add a device group"
            hint="Type a part of its name: a pair of routers that share the circuit, a stack, a cluster."
            noun={["device group", "device groups"]}
            find={findGroups}
            taken={taken}
            disabled={action.busy}
            onPick={(offer) =>
              add({ kind: "group", hid: offer.hid, name: offer.label, side, interface: "" })
            }
          />
        </div>
        {pending.length > 0 && (
          <div className="scroll">
            <table data-testid="devices-to-connect">
              <caption>The devices to connect</caption>
              <thead>
                <tr>
                  <SortTh sort={rows} column="device">
                    Device
                  </SortTh>
                  <SortTh sort={rows} column="kind">
                    Kind
                  </SortTh>
                  <SortTh sort={rows} column="side">
                    Side
                  </SortTh>
                  <SortTh sort={rows} column="interface">
                    Interface
                  </SortTh>
                  <th scope="col">Leave out</th>
                </tr>
              </thead>
              <tbody>
                {rows.rows.map((device) => (
                  <tr key={device.hid} data-device={device.name}>
                    <th scope="row">{device.name}</th>
                    <td>{device.kind === "item" ? "Item" : "Device group"}</td>
                    <td>
                      <SelectField
                        label={`Side of ${device.name}`}
                        name={`side-${device.hid}`}
                        value={device.side}
                        onChange={(next) => change(device.hid, { side: next === "z" ? "z" : "a" })}
                        disabled={action.busy}
                      >
                        {SIDES.map((one) => (
                          <option key={one.value} value={one.value}>
                            {one.label}
                          </option>
                        ))}
                      </SelectField>
                    </td>
                    <td className="interface-box">
                      <TextField
                        label={`Interface of ${device.name}`}
                        name={`interface-${device.hid}`}
                        value={device.interface}
                        onChange={(next) => change(device.hid, { interface: next })}
                        maxLength={100}
                        autoComplete="off"
                        disabled={action.busy}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={action.busy}
                        onClick={() =>
                          setPending((was) => was.filter((one) => one.hid !== device.hid))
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
              ? "Connect the devices"
              : pending.length === 1
                ? "Connect 1 device"
                : `Connect ${pending.length} devices`}
          </button>
          <CloseButton />
          <Unsaved holds={pending.length > 0} saving={action.busy} />
        </p>
      </form>
    </>
  );
}

// --- its groups -----------------------------------------------------------------------

/**
 * The groups a circuit is in, each leading to its page. Circuits are put into a group
 * there. 0.9.18: the network its Z side names is among them, marked so: it leaves that
 * one by a change of its Z side (P-320 (7)).
 */
export function CircuitGroupsOf({ circuit }: { circuit: Circuit }) {
  const groups = circuit.groups ?? [];
  const sorting = useSorting(groups, {
    name: (group) => group.name,
    kind: (group) => groupKindLabel(group.kind),
    how: (group) => (group.z_side ? "By its Z side" : "Put in it"),
    status: (group) => group.record_status,
  });
  return (
    <Part
      id="circuit-groups"
      title="Groups"
      value={groups.length === 0 ? "none" : `${groups.length}`}
      data-testid="groups-of-circuit"
    >
      <p className="hint">
        A circuit can be in any number of groups. Add it to a group, or remove it, on the page of
        the group, under <Link to="/circuit-groups">Circuit groups</Link>. It is in the carrier
        network that its Z side names, for as long as its Z side names it.
      </p>
      {groups.length === 0 ? (
        <p className="muted">In no group.</p>
      ) : (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">The groups {circuit.name} is in</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="name">
                  Group
                </SortTh>
                <SortTh sort={sorting} column="kind">
                  Kind
                </SortTh>
                <SortTh sort={sorting} column="how">
                  In it
                </SortTh>
                <SortTh sort={sorting} column="status">
                  Status
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((group) => (
                <tr key={group.hid} data-group={group.name} data-z-side={group.z_side}>
                  <th scope="row">
                    <Link to={circuitGroupPath(group.hid)}>{group.name}</Link>
                  </th>
                  <td>{groupKindLabel(group.kind)}</td>
                  <td>{group.z_side ? "By its Z side" : "Put in it"}</td>
                  <td>{optionLabel(RECORD_STATUSES, group.record_status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Part>
  );
}
