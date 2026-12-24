// The one block of facts at the top of an item's page, in three columns (P-399): how it is
// doing, where it is and whom to call, and how it is reached, watched and covered. All facts,
// beneath, has the whole list, with the source of each.

import type { ReactNode } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { familyLabel, primaryAddresses } from "../lib/addresses";
import { contractPath, RENEWAL_PENDING_NOTE, renewalPending } from "../lib/contracts";
import { isFromAbove } from "../lib/descent";
import { effectiveLabel } from "../lib/effective";
import { today } from "../lib/format";
import { CONDITION_LIST } from "../lib/health";
import { type Loaded, useLoad } from "../lib/hooks";
import {
  coveredFrom,
  coveringToday,
  firstToCall,
  ON_CALL,
  otherSystems,
  SITE_CONTACT,
  vendorsDesk,
  type Watcher,
  watcherNote,
  watchers,
  withinSite,
  withNumbers,
} from "../lib/itemPage";
import { onlineText, standingOf } from "../lib/lifecycle";
import { EVERY } from "../lib/lists";
import { choiceLabel } from "../lib/options";
import { type PlaceEffective, placePath } from "../lib/places";
import { mailtoHref, telHref } from "../lib/product";
import { stackOf } from "../lib/stacks";
import { NOT_REPORTED, type RecordSystem, systemPath } from "../lib/systems";
import { HealthMark, ObservedText } from "./Health";
import { ReviewMark } from "./HostFacts";
import { ChangeLink } from "./ItemForms";
import { readEffective } from "./PlaceInForce";
import { Problem } from "./Problem";
import { Time } from "./Time";

type Item = Schemas["ItemOut"];

function Dash() {
  return <span className="muted">—</span>;
}

/** One fact: its label, and its value or a dash. `of` names it for a test. */
function Fact({ of, label, children }: { of: string; label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd data-fact={of}>{children || <Dash />}</dd>
    </>
  );
}

/** That a value is had from a record above: All facts names the record. */
function Inherited() {
  return <span className="muted"> · inherited</span>;
}

/** A contact as a link, then its number, which is a link that dials it, or else its address. */
function Contact(props: {
  contact: Pick<Schemas["ContactRef"], "hid" | "name" | "email" | "phone" | "phone2">;
}) {
  const { hid, name, email, phone, phone2 } = props.contact;
  const number = phone || phone2;
  const dial = number ? telHref(number) : null;
  return (
    <>
      <Link to={`/contacts/${encodeURIComponent(hid)}`}>{name}</Link>
      {number ? (
        <span className="nowrap"> · {dial === null ? number : <a href={dial}>{number}</a>}</span>
      ) : (
        email && (
          <span>
            {" · "}
            <a href={mailtoHref(email)}>{email}</a>
          </span>
        )
      )}
    </>
  );
}

/** The primary management addresses, one to a line, with what stands after the last. */
function PrimaryList(props: {
  primaries: ReadonlyArray<Schemas["AddressRef"]>;
  /** Of a stack: its networks are in All facts. */
  after?: ReactNode;
}) {
  const { primaries, after } = props;
  return (
    <ul className="plain-list">
      {primaries.map((primary, at) => (
        <li key={primary.hid}>
          <span className="mono">{primary.address}</span>
          <span className="visually-hidden"> {familyLabel(primary.family)}</span>
          {primary.network && !after && <span className="muted"> ({primary.network})</span>}
          {at === primaries.length - 1 && after}
        </li>
      ))}
    </ul>
  );
}

/** What a fact read apart says until it is read, and where it could not be. */
function late(of: Loaded<unknown>): ReactNode {
  return <span className="muted">{of.error ? "not read" : "…"}</span>;
}

/**
 * Whom to call, in the first of these roles that has a contact in force where the item is, and
 * the place that the contact comes from: its location, or the nearest place above that has one.
 */
function ToCall(props: { place: Loaded<PlaceEffective | null>; roles: readonly string[] }) {
  const { place, roles } = props;
  if (place.data === undefined) return late(place);
  const found = firstToCall(place.data, roles);
  if (!found) return <span className="muted">None on record</span>;
  const { contact, otherRole, from } = found;
  return (
    <>
      <Contact contact={{ ...contact, hid: contact.contact_hid }} />
      <span className="muted">
        {otherRole && ` · ${otherRole}`}
        {from && (
          <>
            {otherRole ? ", " : " · "}
            from the {from.level}{" "}
            <Link className="value-link" to={placePath(from.level, from.hid)}>
              {from.name}
            </Link>
          </>
        )}
      </span>
    </>
  );
}

/**
 * One system that watches the item: its name, the state that people set there where it is not
 * Active, and when the system last confirmed it, or why it has it not. When the item was seen
 * is said under Observed: the record does not hold which system saw it, or whether a person did.
 */
function WatchedBy({ by, item }: { by: Watcher; item: Item }) {
  const note = [by.ownState, watcherNote(by.status)].filter(Boolean).join(", ");
  return (
    <li data-system={by.system.name}>
      <Link to={systemPath(by.system.hid)}>{by.system.name}</Link>
      {by.group && (
        <>
          {" through "}
          <Link to={groupPath(by.group.hid)}>{by.group.name}</Link>
        </>
      )}
      {note && `: ${note}`}
      {by.status === "registered" && by.confirmedAt && (
        <>
          , confirmed <Time at={by.confirmedAt} />
        </>
      )}
      {item.watch === "ping" && <span className="muted"> · ping only</span>}
      {by.status === NOT_REPORTED && (
        <>
          {" "}
          <ReviewMark />
        </>
      )}
    </li>
  );
}

/** Systems by their names, each a link, after the words that say what they are to the item. */
function Systems({ lead, systems }: { lead: string; systems: readonly Schemas["SystemRef"][] }) {
  if (systems.length === 0) return null;
  return (
    <>
      {lead}
      {systems.map((system, at) => (
        <span key={system.hid}>
          {at > 0 && ", "}
          <Link to={systemPath(system.hid)}>{system.name}</Link>
        </span>
      ))}
    </>
  );
}

function groupPath(hid: string): string {
  return `/groups/${encodeURIComponent(hid)}`;
}

interface ItemFactsProps {
  item: Item;
  /** The external systems that show on it, once they are read. */
  systems: readonly RecordSystem[] | undefined;
  choices: readonly Schemas["ChoiceOut"][] | undefined;
  /** Whether the person may change the item: Change stands beside a fact then. */
  mayChange: boolean;
}

export function ItemFacts({ item, systems, choices, mayChange }: ItemFactsProps) {
  const place = item.effective.location_hid;
  const planned = item.effective.planned_location_hid;
  const owner = item.effective.owner_hid;
  const standing = standingOf(item);
  const stack = stackOf(item.groups);
  const primaries = primaryAddresses(item.addresses);
  const watching = watchers(item);
  const covering = coveringToday(item);
  const first = covering[0]?.hid ?? "";
  const others = otherSystems(item, systems);
  const placeHid = typeof place.value === "string" ? place.value : "";
  const toCall = useLoad(`contacts in force at ${placeHid}`, async (signal) =>
    placeHid === "" ? null : readEffective("location", placeHid, signal),
  );
  const contract = useLoad(`desk of the contract ${first}`, async (signal) =>
    first === ""
      ? null
      : api.request("get", "/api/v1/contracts/{hid}", { path: { hid: first }, signal }),
  );
  const desk = vendorsDesk(contract.data);
  // Not covered today, but under a contract at some time: it may be covered from a day to come.
  const mayCome = !item.covered && item.coverage.length > 0;
  const coverage = useLoad(
    `cover to come of ${mayCome ? `${item.hid} ${item.row_version}` : ""}`,
    async (signal) =>
      mayCome
        ? api.request("get", "/api/v1/contract-coverage", {
            query: { filter: `item_hid:eq:${item.hid}`, limit: EVERY },
            signal,
          })
        : null,
  );
  const from = coveredFrom(coverage.data?.items ?? [], today());
  // A member of a stack is reached by the stack's name and address, where it has none.
  const stackHid = stack && (primaries.length === 0 || !item.fqdn) ? stack.group_hid : "";
  const ofIt = useLoad(`reached by the stack ${stackHid}`, async (signal) =>
    stackHid === ""
      ? null
      : api.request("get", "/api/v1/device-groups/{hid}", { path: { hid: stackHid }, signal }),
  );
  // The line under the name says which stack, with a link to it.
  const ofStack = stack && <span className="muted"> · the stack&apos;s</span>;
  const stacks = primaryAddresses(ofIt.data?.addresses);
  return (
    <section aria-label="Facts" className="item-facts" data-testid="item-facts">
      <div className="fact-columns">
        <dl className="facts">
          <Fact of="lifecycle" label="Lifecycle">
            {standing.state && (
              <span className={standing.inherited ? "inherited" : undefined}>
                {[standing.state, standing.disposition, onlineText(standing.online)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
            {!standing.state && <Dash />}
            {mayChange && <ChangeLink field="to" label="Lifecycle state" form="move" />}
          </Fact>
          <Fact of="health" label="Health">
            <HealthMark value={item.health.value} />
            {item.health.value !== "good" && item.health.reasons.length > 0 && (
              <span className="muted"> · {item.health.reasons.join("; ")}</span>
            )}
          </Fact>
          <Fact of="condition" label="Condition">
            {choiceLabel(choices, CONDITION_LIST, item.condition) || (
              <span className="muted">Nobody has said</span>
            )}
            {mayChange && <ChangeLink field="condition" label="Condition" form="condition" />}
          </Fact>
          <Fact of="observed" label="Observed">
            <ObservedText status={item.observed_status} at={item.observed_at} />
          </Fact>
          <Fact of="fqdn" label="FQDN">
            {item.fqdn ||
              (stack && (
                <>
                  {ofIt.data ? ofIt.data.fqdn || <Dash /> : late(ofIt)}
                  {ofStack}
                </>
              ))}
          </Fact>
        </dl>
        <dl className="facts">
          <Fact of="location" label="Location">
            {typeof place.value === "string" ? (
              <>
                <Link to={placePath("location", place.value)}>
                  {withinSite(place.label, place.site, place.region)}
                </Link>
                {isFromAbove(place) && <Inherited />}
              </>
            ) : typeof planned.value === "string" ? (
              <>
                Planned for{" "}
                <Link to={placePath("location", planned.value)}>{effectiveLabel(planned)}</Link>
              </>
            ) : (
              <Dash />
            )}
            {mayChange && <ChangeLink field="location_hid" label="Location" />}
          </Fact>
          <Fact of="region-and-site" label="Region and site">
            {place.region && place.region_hid && (
              <Link to={placePath("region", place.region_hid)}>{place.region}</Link>
            )}
            {place.region && place.site && ", "}
            {place.site && place.site_hid && (
              <Link to={placePath("site", place.site_hid)}>{place.site}</Link>
            )}
            {!place.region && !place.site && <Dash />}
          </Fact>
          <Fact of="owner" label="Owner">
            {typeof owner.value === "string" ? (
              <>
                <Link to={`/owners/${encodeURIComponent(owner.value)}`}>
                  {effectiveLabel(owner)}
                </Link>
                {isFromAbove(owner) && <Inherited />}
                {item.owner_exception && (
                  <span className="badge t-badge t-attention">Outside the operations team</span>
                )}
              </>
            ) : (
              <Dash />
            )}
            {mayChange && <ChangeLink field="owner_hid" label="Owner" />}
          </Fact>
          <Fact of="site-contact" label="Site contact">
            {placeHid && <ToCall place={toCall} roles={SITE_CONTACT} />}
          </Fact>
          <Fact of="on-call" label="On call">
            {placeHid && <ToCall place={toCall} roles={ON_CALL} />}
          </Fact>
        </dl>
        <dl className="facts">
          <Fact of="management" label="Management">
            {primaries.length > 0 ? (
              <PrimaryList primaries={primaries} />
            ) : (
              stack && (
                <>
                  {ofIt.data === undefined ? (
                    late(ofIt)
                  ) : stacks.length > 0 ? (
                    <PrimaryList primaries={stacks} after={ofStack} />
                  ) : (
                    <Dash />
                  )}
                  {stacks.length === 0 && ofStack}
                </>
              )
            )}
          </Fact>
          <Fact of="watched-by" label="Watched by">
            {watching.length > 0 ? (
              <ul className="plain-list">
                {watching.map((by) => (
                  <WatchedBy key={`${by.system.hid} ${by.group?.hid ?? ""}`} by={by} item={item} />
                ))}
              </ul>
            ) : (
              <span className="muted">
                Registered with no monitoring system
                <Systems lead="; registered with " systems={others.registered} />
                <Systems lead="; linked to " systems={others.linked} />
              </span>
            )}
          </Fact>
          <Fact of="covered-until" label="Covered until">
            {item.covered ? (
              (item.covered_until ?? (
                <span className="muted">
                  {renewalPending(item.coverage) ? "Unknown" : "No end date"}
                </span>
              ))
            ) : (
              <span className="muted">
                {from
                  ? `Not covered today; covered from ${from}`
                  : coverage.data === undefined
                    ? "Not covered today"
                    : "No contract covers it today"}
              </span>
            )}
            {renewalPending(item.coverage) && (
              <span className="badge t-badge t-attention">{RENEWAL_PENDING_NOTE}</span>
            )}
          </Fact>
          <Fact of="contract" label="Contract">
            {covering.length > 0 && (
              <ul className="plain-list">
                {covering.map((one) => (
                  <li key={one.hid}>
                    <Link to={contractPath(one.hid)}>{one.number}</Link>
                    <span className="muted"> · {one.vendor}</span>
                  </li>
                ))}
              </ul>
            )}
          </Fact>
          <Fact of="vendors-desk" label="Vendor's desk">
            {first === "" ? null : contract.data === undefined ? (
              late(contract)
            ) : desk.contact ? (
              <Contact contact={desk.contact} />
            ) : desk.text ? (
              <span className="lines">
                {withNumbers(desk.text).map((piece) => {
                  const dial = piece.number ? telHref(piece.text) : null;
                  return dial === null ? (
                    piece.text
                  ) : (
                    <a key={piece.text} className="nowrap" href={dial}>
                      {piece.text}
                    </a>
                  );
                })}
              </span>
            ) : (
              <span className="muted">None on record</span>
            )}
          </Fact>
        </dl>
      </div>
      <Problem error={toCall.error ?? contract.error ?? coverage.error ?? ofIt.error} />
    </section>
  );
}
