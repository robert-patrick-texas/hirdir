// The head of a circuit's page (P-402): its name with its state, speed and type; one band with
// the A side, the carrier and the Z side, so that a person in an outage has the carrier's
// circuit ID and whom to call in one look; and a line of figures.

import type { ReactNode } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import {
  devicesAt,
  hasUnnamedPlace,
  retiredDesk,
  retiredSideContact,
  roomOf,
  sideContact,
  supportDesk,
} from "../lib/circuitPage";
import {
  CIRCUIT_TYPE_LIST,
  type Circuit,
  circuitGroupPath,
  dateInForce,
  devicePath,
  mbpsText,
  moneyText,
  ownerPath,
  type Side,
  sideLabel,
  sideOf,
  vendorPath,
} from "../lib/circuits";
import { contractPath } from "../lib/contracts";
import { effectiveText } from "../lib/effective";
import { useLoad } from "../lib/hooks";
import { useMoney } from "../lib/lists";
import { choiceLabel, optionLabel, RECORD_STATUSES } from "../lib/options";
import { openPart } from "../lib/parts";
import { nameOf, placePath } from "../lib/places";
import { useForms } from "./ItemForms";
import { type MoreChoice, MoreMenu } from "./MoreMenu";
import { readEffective } from "./PlaceInForce";
import { ContactReach, RoleAndPlace } from "./Reach";

type Choice = Schemas["ChoiceOut"];

function Dash() {
  return <span className="muted">—</span>;
}

/** The mark of a record that is not active: a draft, or one retired. */
function StatusMark({ status }: { status: string }) {
  return status === "active" ? null : (
    <span className="badge t-badge t-attention">{optionLabel(RECORD_STATUSES, status)}</span>
  );
}

interface CircuitHeadProps {
  circuit: Circuit;
  choices: readonly Choice[] | undefined;
  /** Whether Edit is offered: the person may change the circuit, and it is not retired. */
  mayEdit: boolean;
  more: readonly MoreChoice[];
}

/** Its name, and what can be done with it. */
export function CircuitHead({ circuit, choices, mayEdit, more }: CircuitHeadProps) {
  const { open } = useForms();
  const type = choiceLabel(choices, CIRCUIT_TYPE_LIST, circuit.circuit_type);
  return (
    <div className="item-head circuit-head">
      <h1>
        {circuit.name}
        {circuit.record_status !== "active" && (
          <span className="badge t-badge t-attention" data-testid="circuit-status">
            {optionLabel(RECORD_STATUSES, circuit.record_status)}
          </span>
        )}
      </h1>
      <p className="item-now" data-testid="circuit-now">
        <span className="badge t-badge">
          {circuit.in_service ? "In service" : "Not in service"}
        </span>
        {circuit.speed && <strong>{circuit.speed}</strong>}
        <span>{type || <span className="muted">No type</span>}</span>
      </p>
      <div className="actions item-actions">
        {mayEdit && (
          <button
            type="button"
            className="t-primary"
            data-opens="details"
            onClick={() => open("details")}
          >
            Edit
          </button>
        )}
        <MoreMenu choices={more} of={circuit.name} />
      </div>
    </div>
  );
}

/** One line of a box of the band: its label, and its value or a dash. `of` names it for a test. */
function Line({ of, label, children }: { of: string; label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd data-fact={of}>{children || <Dash />}</dd>
    </>
  );
}

const NONE_ON_RECORD = <span className="muted">None on record</span>;

/** How many devices of a side the band names: the part Devices has them all. */
const DEVICES_SHOWN = 2;

/** One side: the site, the room, the devices with their interfaces, and whom to call there. */
function SideBox({
  circuit,
  side,
  choices,
}: {
  circuit: Circuit;
  side: Side;
  choices: readonly Choice[] | undefined;
}) {
  const { at, network, note } = sideOf(circuit, side);
  const devices = devicesAt(circuit, side);
  const shown = devices.slice(0, DEVICES_SHOWN);
  // The circuit gives the HID of the place that a contact comes from. One further up than the
  // region of the site is named by what the location has in force.
  const wanted = at && hasUnnamedPlace(circuit, side) ? at.location_hid : "";
  const place = useLoad(`contacts in force at ${wanted}`, async (signal) =>
    wanted === "" ? null : readEffective("location", wanted, signal),
  );
  const call = sideContact(circuit, side, choices, place.data);
  const retired = retiredSideContact(circuit, side);
  const id = `band-${side}`;
  return (
    <section aria-labelledby={id} data-testid={id}>
      <h2 id={id}>{sideLabel(side)}</h2>
      <dl className="facts">
        {at && (
          <>
            <Line of="site" label="Site">
              <Link to={placePath("site", at.site_hid)}>{nameOf(at.site_path)}</Link>
            </Line>
            <Line of="room" label="Room">
              <Link to={placePath("location", at.location_hid)}>{roomOf(at)}</Link>
              <StatusMark status={at.record_status} />
            </Line>
          </>
        )}
        {network && (
          <Line of="network" label="Network">
            <Link to={circuitGroupPath(network.hid)}>{network.name}</Link>
            <StatusMark status={network.record_status} />
          </Line>
        )}
        {(note || (!at && !network)) && (
          <Line of="note" label={at || network ? "Note" : "Ends at"}>
            {note || <span className="muted">No place on record</span>}
          </Line>
        )}
        <Line of="devices" label={devices.length > 1 ? "Devices" : "Device"}>
          {devices.length > 0 ? (
            <ul className="plain-list">
              {shown.map((device) => (
                <li key={device.hid}>
                  <Link to={devicePath(device)}>{device.name}</Link>
                  {device.interface && (
                    <>
                      {" · "}
                      <span className="mono">{device.interface}</span>
                    </>
                  )}
                  <StatusMark status={device.record_status} />
                </li>
              ))}
              {devices.length > shown.length && (
                <li>
                  <button
                    type="button"
                    className="change-link"
                    onClick={() => openPart("devices")?.focus()}
                  >
                    {devices.length - shown.length} more
                    <span className="visually-hidden"> at the {sideLabel(side)}</span>
                  </button>
                </li>
              )}
            </ul>
          ) : (
            NONE_ON_RECORD
          )}
        </Line>
        <Line of="contact" label="Contact">
          {call ? (
            <>
              <ContactReach contact={{ ...call.contact, hid: call.contact.contact_hid }} />
              <RoleAndPlace
                role={call.from ? call.role : `${call.role}, named here`}
                from={call.from}
              />
            </>
          ) : (
            <NobodyToCall retired={retired} />
          )}
        </Line>
      </dl>
    </section>
  );
}

/** Nobody is on record, or only who has retired: that is said, and no number is offered. */
function NobodyToCall({ retired }: { retired: Schemas["ContactRef"] | null }) {
  if (!retired) return NONE_ON_RECORD;
  return (
    <>
      <span className="muted">The one on record is retired: </span>
      <Link to={`/contacts/${encodeURIComponent(retired.hid)}`}>{retired.name}</Link>
    </>
  );
}

/** The carrier, its circuit ID and ours, and its support desk. */
function CarrierBox({ circuit }: { circuit: Circuit }) {
  const desk = supportDesk(circuit);
  return (
    <section aria-labelledby="band-carrier" data-testid="band-carrier">
      {/* On the line of the heading, so that the desk stands as high as it can. */}
      <div className="band-head">
        <h2 id="band-carrier">Carrier</h2>
        <span data-fact="carrier">
          {circuit.carrier ? (
            <Link to={vendorPath(circuit.carrier.hid)}>{circuit.carrier.name}</Link>
          ) : (
            <span className="muted">None on record</span>
          )}
        </span>
      </div>
      <dl className="facts">
        <Line of="carrier-id" label="Its circuit ID">
          {circuit.carrier_circuit_id && (
            <strong className="mono">{circuit.carrier_circuit_id}</strong>
          )}
        </Line>
        <Line of="our-id" label="Our circuit ID">
          {circuit.enterprise_circuit_id && (
            <span className="mono">{circuit.enterprise_circuit_id}</span>
          )}
        </Line>
        <Line of="desk" label="Support desk">
          {desk ? (
            <ContactReach contact={desk} mail />
          ) : (
            <NobodyToCall retired={retiredDesk(circuit)} />
          )}
        </Line>
      </dl>
    </section>
  );
}

/** Whom to call: the A side, the carrier and the Z side, side by side where there is room. */
export function CircuitBand(props: { circuit: Circuit; choices: readonly Choice[] | undefined }) {
  const { circuit, choices } = props;
  return (
    <div className="circuit-band" data-testid="circuit-band">
      <SideBox circuit={circuit} side="a" choices={choices} />
      <CarrierBox circuit={circuit} />
      <SideBox circuit={circuit} side="z" choices={choices} />
    </div>
  );
}

function Figure({ of, label, children }: { of: string; label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-fact={of}>{children || <Dash />}</dd>
    </div>
  );
}

/** A rate in force, short: "200 Mbps". */
function rate(value: Schemas["EffectiveValue"]): string {
  const text = effectiveText(value);
  return text ? `${mbpsText(text)} Mbps` : "";
}

/**
 * The contract that bills it. The circuit holds its number as text: where the carrier has one
 * contract of just that number on record, it is a link, with the day that contract ends.
 */
function BillingContract({ circuit }: { circuit: Circuit }) {
  const number = circuit.billing_contract ?? "";
  const vendor = circuit.carrier_hid ?? "";
  const found = useLoad(`contract ${number} of ${vendor}`, async (signal) => {
    if (number === "" || vendor === "") return null;
    const page = await api.request("get", "/api/v1/contracts", {
      query: {
        filter: JSON.stringify({
          and: [
            { field: "number", op: "eq", value: number },
            { field: "vendor_hid", op: "eq", value: vendor },
          ],
        }),
        limit: 1,
        include_archived: true,
        include_drafts: true,
      },
      signal,
    });
    return page.items[0] ?? null;
  });
  if (number === "") return <Dash />;
  const contract = found.data;
  if (!contract) return number;
  const ends = effectiveText(contract.effective.ends_on);
  return (
    <>
      <Link to={contractPath(contract.hid)}>{contract.number}</Link>
      <span className="muted">{ends ? `, until ${ends}` : ", no end date"}</span>
      <StatusMark status={contract.record_status} />
    </>
  );
}

/** What it gives, whether it runs, and what it costs, in one line. */
export function CircuitFigures({ circuit }: { circuit: Circuit }) {
  const money = useMoney();
  const { down_mbps: down, up_mbps: up } = circuit.effective;
  const side: Side = circuit.cost_side === "z" ? "z" : "a";
  const since = dateInForce(circuit, side, "activated_on").value;
  return (
    <dl className="circuit-figures" data-testid="circuit-figures">
      <Figure of="speed" label="Speed">
        {circuit.speed && `down ${rate(down)}, up ${rate(up)}`}
      </Figure>
      <Figure of="in-service" label="In service">
        {circuit.in_service ? (since ? `Yes, since ${since}` : "Yes") : "No"}
      </Figure>
      <Figure of="production" label="Production">
        {circuit.production ? "Yes" : "No"}
      </Figure>
      <Figure of="monthly-cost" label={`Monthly cost${money}`}>
        {moneyText(circuit.monthly_cost)}
      </Figure>
      <Figure of="owner" label="Owner">
        {circuit.owner && (
          <>
            <Link to={ownerPath(circuit.owner.hid)}>{circuit.owner.label}</Link>
            {circuit.owner_exception && (
              <span className="badge t-badge t-attention">Outside the operations team</span>
            )}
          </>
        )}
      </Figure>
      <Figure of="contract" label="Contract">
        <BillingContract circuit={circuit} />
      </Figure>
    </dl>
  );
}
