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
import { CONDITION_LIST } from "../lib/health";
import { type Loaded, useLoad } from "../lib/hooks";
import {
  coveringToday,
  firstToCall,
  ON_CALL,
  SITE_CONTACT,
  vendorsDesk,
  type Watcher,
  watcherNote,
  watchers,
  withinSite,
  withNumbers,
} from "../lib/itemPage";
import { onlineText, standingOf } from "../lib/lifecycle";
import { choiceLabel } from "../lib/options";
import { type PlaceEffective, placePath } from "../lib/places";
import { mailtoHref, telHref } from "../lib/product";
import { stackOf } from "../lib/stacks";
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

/** What a fact read apart says until it is read, and where it could not be. */
function late(of: Loaded<unknown>): ReactNode {
  return <span className="muted">{of.error ? "not read" : "…"}</span>;
}

/** Whom to call at the site, in the first of these roles that has a contact in force. */
function OfSite(props: { site: Loaded<PlaceEffective | null>; roles: readonly string[] }) {
  const { site, roles } = props;
  if (site.data === undefined) return late(site);
  const found = firstToCall(site.data?.contacts, roles);
  if (!found) return <span className="muted">None on record</span>;
  return (
    <>
      <Contact contact={{ ...found.contact, hid: found.contact.contact_hid }} />
      {found.otherRole && <span className="muted"> · {found.otherRole}</span>}
    </>
  );
}

/** One system that watches the item: its name, when the item was seen, or why it is not. */
function WatchedBy({ by, item }: { by: Watcher; item: Item }) {
  const note = watcherNote(by.status);
  // What a person saw is not what a monitor reported.
  const seen = note === "" && item.observed_status !== null && item.observed_status !== "present";
  return (
    <li data-system={by.system.name}>
      <Link to={`/systems/${encodeURIComponent(by.system.hid)}`}>{by.system.name}</Link>
      {by.group && (
        <>
          {" through "}
          <Link to={`/groups/${encodeURIComponent(by.group.hid)}`}>{by.group.name}</Link>
        </>
      )}
      {seen && (
        <>
          , seen <Time at={item.observed_at} />
        </>
      )}
      {note && <>: {note}</>}
      {item.watch === "ping" && <span className="muted"> · ping only</span>}
      {by.status === "not_reported" && (
        <>
          {" "}
          <ReviewMark />
        </>
      )}
    </li>
  );
}

interface ItemFactsProps {
  item: Item;
  choices: readonly Schemas["ChoiceOut"][] | undefined;
  /** Whether the person may change the item: Change stands beside a fact then. */
  mayChange: boolean;
}

export function ItemFacts({ item, choices, mayChange }: ItemFactsProps) {
  const place = item.effective.location_hid;
  const planned = item.effective.planned_location_hid;
  const owner = item.effective.owner_hid;
  const standing = standingOf(item);
  const stack = stackOf(item.groups);
  const primaries = primaryAddresses(item.addresses);
  const watching = watchers(item);
  const covering = coveringToday(item);
  const first = covering[0]?.hid ?? "";
  const siteHid = place.site_hid ?? "";
  const site = useLoad(`site contacts ${siteHid}`, async (signal) =>
    siteHid === "" ? null : readEffective("site", siteHid, signal),
  );
  const contract = useLoad(`desk of the contract ${first}`, async (signal) =>
    first === ""
      ? null
      : api.request("get", "/api/v1/contracts/{hid}", { path: { hid: first }, signal }),
  );
  const desk = vendorsDesk(contract.data);
  // A member of a stack is reached by the stack's name and address, where it has none.
  const ofStack = stack && (
    <span className="muted">
      the stack&apos;s:{" "}
      <Link to={`/groups/${encodeURIComponent(stack.group_hid)}`}>{stack.name}</Link>
    </span>
  );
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
            {item.fqdn || ofStack}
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
            {siteHid && <OfSite site={site} roles={SITE_CONTACT} />}
          </Fact>
          <Fact of="on-call" label="On call">
            {siteHid && <OfSite site={site} roles={ON_CALL} />}
          </Fact>
        </dl>
        <dl className="facts">
          <Fact of="management" label="Management">
            {primaries.length > 0 ? (
              <ul className="plain-list">
                {primaries.map((primary) => (
                  <li key={primary.hid}>
                    <span className="mono">{primary.address}</span>
                    <span className="visually-hidden"> {familyLabel(primary.family)}</span>
                    {primary.network && <span className="muted"> ({primary.network})</span>}
                  </li>
                ))}
              </ul>
            ) : (
              ofStack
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
              <span className="muted">No monitor watches it</span>
            )}
          </Fact>
          <Fact of="covered-until" label="Covered until">
            {item.covered_until ??
              (renewalPending(item.coverage) ? (
                <span className="muted">Unknown</span>
              ) : (
                <span className="muted">
                  {item.covered ? "No end date" : "No contract covers it today"}
                </span>
              ))}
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
      <Problem error={site.error ?? contract.error} />
    </section>
  );
}
