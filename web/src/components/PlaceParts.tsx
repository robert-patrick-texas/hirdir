// One place of the Geography page: a region, a site or a location. Its path and its own
// fields, what it has in force with the level each thing came from, the contacts
// assigned to the place itself, and the ways to change it: edit, move, retire, and make
// a place within it.
//
// Nothing is resolved here. What a place has in force is the server's answer to
// `GET …/effective`, and a path is the one the server sent.

import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { byPriority } from "../lib/arrange";
import { plural } from "../lib/format";
import { useAction, useHeld, useLoad, useReloadOn, useRemoved, useTaken } from "../lib/hooks";
import {
  EVERY,
  useChoices,
  useContactOptions,
  useCountries,
  useRegions,
  useStates,
  useTags,
  whole,
} from "../lib/lists";
import { choiceLabel, choiceOptions, optionLabel, RECORD_STATUSES } from "../lib/options";
import { type Option, withNote } from "../lib/patch";
// 0.9.18: the fields of the forms of a place, moved to be tested as they are built.
import { type PlaceLists, placeSpecs } from "../lib/placeForm";
import {
  ASSIGNED_TO,
  type Assignment,
  addressLines,
  addressOf,
  CONTACT_ROLE_LIST,
  itemsWithin,
  type Level,
  LOCATION_KIND_LIST,
  type Location,
  levelLabel,
  locationsToMoveTo,
  mapLink,
  type Opening,
  type OwnRole,
  openedText,
  ownRoles,
  type Place,
  placeOption,
  placePath,
  type Region,
  regionsToMoveTo,
  type Site,
  shippingNoteField,
} from "../lib/places";
import { fieldErrors } from "../lib/problems";
import type { SortColumns } from "../lib/sort";
import { useSorting } from "../lib/useSorting";
import { LOADING, retireWhat, saved, WHOLE_NUMBER } from "../lib/words";
import { useArrange } from "./Arrange";
import { CircuitsHere } from "./CircuitConnections";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { CheckField, SelectField, TextField } from "./Field";
import { InOtherSystems } from "./InOtherSystems";
import { ListInPlace, TextInPlace } from "./InPlace";
import { Links } from "./Links";
import {
  InForce,
  InstructionsNote,
  PlaceOperatorNote,
  readEffective,
  ShippingNote,
  type To,
} from "./PlaceInForce";
import { MakeActive, PlannedHere, usePlanned } from "./PlacePlanned";
import { Notice, Problem } from "./Problem";
import { ChangedMeanwhile, CreateForm, EditForm } from "./RecordForm";
import { References } from "./References";
import { SortTh } from "./SortTh";
import { Time } from "./Time";
import { UnderWay } from "./UnderWay";
// 0.8.0: the support weight of a place (P-139, P-155).
import { PlaceWeightFacts } from "./Weight";

type Choice = Schemas["ChoiceOut"];
/** A change to a place: the version it was read at, and the fields to change. */
type PlacePatch = { row_version: number } & Record<string, unknown>;
type PlaceCreate = Record<string, unknown>;

function isLocation(place: Place): place is Location {
  return "site_hid" in place;
}

function isSite(place: Place): place is Site {
  return "region_hid" in place;
}

function isRegion(place: Place): place is Region {
  return "parent_region_hid" in place;
}

function readPlace(level: Level, hid: string, signal: AbortSignal): Promise<Place> {
  const options = { path: { hid }, signal };
  if (level === "region") return api.request("get", "/api/v1/regions/{hid}", options);
  if (level === "site") return api.request("get", "/api/v1/sites/{hid}", options);
  return api.request("get", "/api/v1/locations/{hid}", options);
}

function patchPlace(level: Level, hid: string, body: PlacePatch): Promise<Place> {
  const path = { hid };
  if (level === "region") {
    return api.request("patch", "/api/v1/regions/{hid}", {
      path,
      body: body as Schemas["RegionPatch"],
    });
  }
  if (level === "site") {
    return api.request("patch", "/api/v1/sites/{hid}", {
      path,
      body: body as Schemas["SitePatch"],
    });
  }
  return api.request("patch", "/api/v1/locations/{hid}", {
    path,
    body: body as Schemas["LocationPatch"],
  });
}

function retirePlace(level: Level, hid: string, rowVersion: number): Promise<Place> {
  const options = { path: { hid }, body: { row_version: rowVersion } };
  if (level === "region") return api.request("post", "/api/v1/regions/{hid}/retire", options);
  if (level === "site") return api.request("post", "/api/v1/sites/{hid}/retire", options);
  return api.request("post", "/api/v1/locations/{hid}/retire", options);
}

/** Make a place. The body names what it is in: a region, a site or a location. */
export function createPlace(level: Level, body: PlaceCreate): Promise<Place> {
  if (level === "region") {
    return api.request("post", "/api/v1/regions", { body: body as Schemas["RegionCreate"] });
  }
  if (level === "site") {
    return api.request("post", "/api/v1/sites", { body: body as Schemas["SiteCreate"] });
  }
  return api.request("post", "/api/v1/locations", { body: body as Schemas["LocationCreate"] });
}

function Dash() {
  return <span className="muted">—</span>;
}

/**
 * The kinds a location may be, every tag, and the countries and the states an address
 * takes its own from (P-321), for the forms of a place.
 */
export function usePlaceLists(currentKind: string | null = null) {
  const choices = useChoices();
  const tags = useTags();
  const countries = useCountries();
  const states = useStates();
  const lists = useMemo<PlaceLists>(
    () => ({
      kinds: choiceOptions(choices.data, LOCATION_KIND_LIST, currentKind),
      tags: (tags.data ?? []).map((tag) => tag.label),
      countries: countries.data ?? [],
      states: states.data ?? [],
    }),
    [choices.data, tags.data, countries.data, states.data, currentKind],
  );
  return {
    lists,
    choices: choices.data,
    error: choices.error ?? tags.error ?? countries.error ?? states.error,
    ready: !choices.loading && !tags.loading && !countries.loading && !states.loading,
  };
}

interface PlaceDetailProps {
  level: Level;
  hid: string;
  /** The view of the tree, as the query of the page: kept in every link to a place. */
  search: string;
  mayEdit: boolean;
  /** Something changed that the tree shows: a name, a move, a status, a new place. */
  onTreeChanged: () => void;
  /** The site the place is, or is in: the tree shows the inside of it. */
  onSite: (siteHid: string) => void;
  /** A place was made within this one: go to it. */
  onCreated: (level: Level, place: Place) => void;
}

/** Geography → one place. */
export function PlaceDetail(props: PlaceDetailProps) {
  const { level, hid, search, mayEdit, onTreeChanged, onCreated } = props;
  const place = useLoad(`place ${level} ${hid}`, (signal) => readPlace(level, hid, signal));
  const record = place.data;
  const kind = record && isLocation(record) ? record.kind : null;
  const { lists, choices, error: listsError, ready } = usePlaceLists(kind);
  const [done, setDone] = useState("");
  // Counts the readings of the place, after a change made here and on Reload, so that the
  // parts below that read for themselves, the contacts given here and the circuits here,
  // read again with it.
  const [turn, setTurn] = useState(0);
  const [adding, setAdding] = useState<Level | null>(null);
  // A draft place is made active by the action of its own, which asks first: its form
  // does not offer the status.
  const specs = useMemo(
    () =>
      placeSpecs(level, lists, record ?? null).filter(
        (spec) => !(record?.record_status === "draft" && spec.name === "record_status"),
      ),
    [level, lists, record],
  );
  const to: To = (toLevel, toHid) => ({ pathname: placePath(toLevel, toHid), search });
  // What the place has in force: shown on the page, and said in the form above the
  // inputs it bears on. Read again with the place, after every change made here and on
  // Reload.
  const effective = useLoad(`effective ${level} ${hid}`, (signal) =>
    readEffective(level, hid, signal),
  );
  const again = useAction(record?.row_version, record?.hid);
  // What is planned for the place, and the change that puts a draft place in use.
  const planned = usePlanned(record);
  const activating = useAction(record?.row_version, record?.hid);

  const showSite = useEffectEvent(props.onSite);
  const siteHid = record
    ? isLocation(record)
      ? record.site_hid
      : isSite(record)
        ? record.hid
        : ""
    : "";
  useEffect(() => {
    if (siteHid) showSite(siteHid);
  }, [siteHid]);

  /**
   * 0.9.24: Reload reads what is in force here again too, which the forms say (P-366).
   * 0.9.25: the one way the page reads the place again, after a change made here as on
   * Reload, with the parts below that read for themselves (P-374 (1)).
   */
  function reload() {
    place.reload();
    effective.reload();
    setTurn((count) => count + 1);
  }

  function changed(text: string, tree = true) {
    setDone(text);
    reload();
    if (tree) onTreeChanged();
  }

  /** Give up something of the place's own, so that what the level above has is in force again. */
  async function inheritAgain(body: Record<string, unknown>, text: string) {
    if (!record) return;
    const result = await again.run(() =>
      patchPlace(level, record.hid, { row_version: record.row_version, ...body }),
    );
    if (result.ok) changed(text);
  }

  /**
   * Make a draft place active, after the question that showed what it brings about:
   * what is planned for it is moved in by that same change, by the server.
   */
  async function makeActive(opening: Opening) {
    if (!record) return;
    const result = await activating.run(() =>
      patchPlace(level, record.hid, { row_version: record.row_version, record_status: "active" }),
    );
    if (result.ok) changed(openedText(record.name, opening));
  }

  const editable = mayEdit && record !== undefined && record.record_status !== "retired";
  const sitePath = record && isLocation(record) ? record.site.path : null;
  const inForce = effective.data;
  const notes = inForce
    ? {
        [shippingNoteField(level)]: (
          <ShippingNote
            address={inForce.ship_address}
            of={level}
            level={level}
            sitePath={sitePath}
            to={to}
          />
        ),
        operator_hid: (
          <PlaceOperatorNote
            operator={inForce.operator}
            level={level}
            sitePath={sitePath}
            to={to}
          />
        ),
        ship_instructions: (
          <InstructionsNote
            instructions={inForce.ship_instructions}
            level={level}
            sitePath={sitePath}
            to={to}
          />
        ),
      }
    : undefined;
  const within: Level[] = level === "region" ? ["region", "site"] : ["location"];

  return (
    <>
      {record && adding && (
        <NewPlace
          level={adding}
          within={{ level, place: record }}
          search={search}
          onCancel={() => setAdding(null)}
          onCreated={(made) => {
            // Said here too, for a person who stays for what is typed in another form.
            setAdding(null);
            setDone(`${levelLabel(adding)} ${made.name} created.`);
            onTreeChanged();
            onCreated(adding, made);
          }}
        />
      )}
      <section
        aria-labelledby="place"
        className="place-detail"
        data-testid="place"
        data-level={level}
        data-hid={hid}
      >
        <h2 id="place">
          {record ? record.name : levelLabel(level)}
          <span className="badge t-badge">{levelLabel(level)}</span>
          {record && record.record_status !== "active" && (
            <span className="badge t-badge t-attention">
              {optionLabel(RECORD_STATUSES, record.record_status)}
            </span>
          )}
        </h2>
        <Problem error={place.error} />
        <Problem error={listsError} />
        <Notice text={done} />
        {place.loading && !record && <UnderWay words={LOADING} />}
        {record && (
          <>
            <p className="place-path" data-testid="place-path">
              {record.path}
            </p>
            <p className="actions">
              <Link to={itemsWithin(record.hid)}>Items within it, in the grid of items</Link>
              {editable &&
                !adding &&
                within.map((child) => (
                  <button type="button" key={child} onClick={() => setAdding(child)}>
                    New {levelLabel(child).toLowerCase()} in it
                  </button>
                ))}
            </p>
            <PlaceFacts
              level={level}
              place={record}
              choices={choices}
              kinds={lists.kinds}
              mayEdit={editable}
              to={to}
              reload={() => changed("", false)}
              onTreeChanged={onTreeChanged}
            />
            {/*
              0.9.5: what is in force here, its contacts first, before its files and links,
              so that whom to call stands above them, not under the files and their form
              (P-194). It is not in the first window: the menu bar, the view, Find a place
              and the facts of the place come before it.
            */}
            <InForce
              level={level}
              place={record}
              effective={effective}
              mayEdit={editable}
              to={to}
              onInheritAgain={inheritAgain}
              action={again}
              onReload={reload}
            />
            {/*
              0.9.0: its references and those of the places above it, each under the place
              it is on, after its own links of 0.7.0 (P-162, P-163). A retired place keeps
              its references and takes more (P-158).
            */}
            <References
              key={`references ${record.hid}`}
              holder={{ kind: level, hid: record.hid }}
              mayEdit={mayEdit}
              level={3}
            >
              {/* The place's own links: it has none from the places above it (D-189). */}
              <Links
                key={`links ${record.hid}`}
                links={record.links}
                record={record}
                what={level}
                level={4}
                mayEdit={editable}
                save={(links) =>
                  patchPlace(level, record.hid, { row_version: record.row_version, links })
                }
                onSaved={() => changed(saved("Links"), false)}
                onReload={reload}
              />
            </References>
            {/* 0.9.20: its links into external systems, and its ID in each (P-341). */}
            <InOtherSystems
              key={`systems ${record.hid}`}
              kind={`${level}s`}
              hid={record.hid}
              whose={record.name}
              mayEdit={editable}
              level={3}
            />
            <AssignedHere
              level={level}
              place={record}
              choices={choices}
              mayEdit={editable}
              turn={turn}
              onChanged={(text) => changed(text, false)}
            />
            <PlannedHere level={level} place={record} planned={planned} />
            {/* 0.8.0: the circuits that have a side here, or within (P-147). */}
            <CircuitsHere key={`circuits ${record.hid} ${turn}`} place={record} />
            {editable && record.record_status === "draft" && (
              <MakeActive
                level={level}
                place={record}
                activate={makeActive}
                action={activating}
                onReload={reload}
              />
            )}
            {editable && ready && (
              <section aria-labelledby="place-details">
                <h3 id="place-details">Details</h3>
                <EditForm<Place, PlacePatch>
                  key={record.hid}
                  specs={specs}
                  record={record}
                  {...(notes ? { notes } : {})}
                  save={(body) => patchPlace(level, record.hid, body)}
                  onSaved={() => changed(saved(levelLabel(level)))}
                  onReload={reload}
                />
              </section>
            )}
            {mayEdit && ready && record.record_status === "retired" && (
              <section aria-labelledby="place-rename">
                <h3 id="place-rename">Rename</h3>
                <p className="hint">
                  A retired {level} keeps its name, and two places in one place cannot share a name.
                  Rename it to free its name for another place. Nothing else of a retired place
                  changes here.
                </p>
                <EditForm<Place, PlacePatch>
                  key={`rename ${record.hid}`}
                  specs={specs.filter((spec) => spec.name === "name")}
                  record={record}
                  save={(body) => patchPlace(level, record.hid, body)}
                  onSaved={() => changed(`${levelLabel(level)} renamed.`)}
                  onReload={reload}
                  submitLabel="Rename"
                />
              </section>
            )}
            {editable && (
              <Move
                key={`move ${record.hid}`}
                level={level}
                place={record}
                onMoved={changed}
                onReload={reload}
              />
            )}
            {mayEdit && (
              <PlaceStatus
                key={`status ${record.hid}`}
                level={level}
                place={record}
                onChanged={changed}
                onReload={reload}
              />
            )}
          </>
        )}
      </section>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children || <Dash />}</dd>
    </>
  );
}

/**
 * What the place itself holds: what it is in, its own fields and its tags. 0.9.34: its notes
 * and the kind of a location are changed where they stand (P-401).
 */
function PlaceFacts(props: {
  level: Level;
  place: Place;
  choices: readonly Choice[] | undefined;
  /** The kinds a location may be, as its form offers them. */
  kinds: readonly Option[];
  mayEdit: boolean;
  to: To;
  /** Read the place again. */
  reload: () => void;
  /** The tree shows the kind of a location too. */
  onTreeChanged: () => void;
}) {
  const { level, place, choices, kinds, mayEdit, to, reload, onTreeChanged } = props;
  const change = (field: string) => (value: string | null, version: number) =>
    patchPlace(level, place.hid, { row_version: version, [field]: value });
  const street = isRegion(place) ? [] : addressLines(addressOf(place));
  const coordinates = !isRegion(place) && place.latitude && place.longitude;
  return (
    <dl className="facts" data-testid="place-facts">
      {isRegion(place) && (
        <Fact label="In region">
          {place.parent ? (
            <Link to={to("region", place.parent.hid)}>{place.parent.path}</Link>
          ) : (
            <span className="muted">None: a region at the top</span>
          )}
        </Fact>
      )}
      {isSite(place) && (
        <Fact label="In region">
          <Link to={to("region", place.region.hid)}>{place.region.path}</Link>
        </Fact>
      )}
      {isLocation(place) && (
        <>
          <Fact label="In site">
            <Link to={to("site", place.site.hid)}>{place.site.path}</Link>
          </Fact>
          <Fact label="In location">
            {place.parent ? (
              <Link to={to("location", place.parent.hid)}>{place.parent.name}</Link>
            ) : (
              <span className="muted">None: directly in the site</span>
            )}
          </Fact>
          <Fact label="Kind">
            {mayEdit ? (
              <ListInPlace
                key={place.hid}
                label={`Kind of ${place.name}`}
                name="kind"
                value={place.kind ?? ""}
                options={[{ value: "", label: "Not said" }, ...kinds]}
                record={place}
                save={change("kind")}
                reload={() => {
                  reload();
                  onTreeChanged();
                }}
              />
            ) : (
              choiceLabel(choices, LOCATION_KIND_LIST, place.kind)
            )}
          </Fact>
        </>
      )}
      <Fact label="Code">{place.code}</Fact>
      {!isRegion(place) && (
        <>
          <Fact label="Street address">{street.join(", ")}</Fact>
          <Fact label="Coordinates">
            {/* 0.9.7: a link to the map the setting names, in a new tab (P-229). */}
            {coordinates && mapLink(place.map_url) ? (
              <a
                href={mapLink(place.map_url) ?? ""}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="place-map"
              >
                {place.latitude}, {place.longitude}
              </a>
            ) : coordinates ? (
              `${place.latitude}, ${place.longitude}`
            ) : (
              ""
            )}
          </Fact>
          <Fact label="Time zone">
            <ZoneInForce place={place} to={to} />
          </Fact>
        </>
      )}
      <Fact label="Holds">
        <span data-testid="place-holds">
          {isRegion(place) &&
            `${plural(place.regions, "region")} and ${plural(place.sites, "site")} directly in it`}
          {isSite(place) && plural(place.locations, "location")}
          {/* P-184: an item is put at a location, never at a site. */}
          {isSite(place) && place.locations === 0 && (
            <span className="muted" data-testid="site-no-location">
              {" "}
              · Items are put at a location in a site, not at the site: make one with New location
              in it.
            </span>
          )}
          {isLocation(place) &&
            `${plural(place.locations, "location")} directly in it, and ${plural(place.items, "item")} placed here itself`}
        </span>
      </Fact>
      {/* 0.8.0: the support weight of a place, and a site's in force (P-139, P-155). */}
      <PlaceWeightFacts place={place} />
      {!isRegion(place) && (
        <Fact label="Deliveries">
          {place.ship_same_as_address && (
            <span data-testid="ship-same-as-address">Go to the street address</span>
          )}
        </Fact>
      )}
      <Fact label="Notes">
        {mayEdit ? (
          <TextInPlace
            key={place.hid}
            label={`Notes of ${place.name}`}
            name="notes"
            value={place.notes ?? ""}
            record={place}
            save={change("notes")}
            reload={reload}
            maxLength={10000}
            lines
          />
        ) : (
          place.notes && <span className="in-place-text">{place.notes}</span>
        )}
      </Fact>
      <Fact label="Tags">
        <span data-testid="place-tags">{place.tags.join(", ")}</span>
      </Fact>
      <Fact label="Changed">
        <Time at={place.updated_at} />
      </Fact>
      <Fact label="HID">
        <span className="mono">{place.hid}</span>
      </Fact>
    </dl>
  );
}

/**
 * 0.9.20: the time zone in force of a site or a location, as the server answers it
 * (P-339): the site's own; a location's, its site's; or the application's. What comes from
 * elsewhere is in the lighter style of an inherited value, and says from where.
 */
function ZoneInForce({ place, to }: { place: Site | Location; to: To }) {
  const zone = place.effective.time_zone;
  return (
    <span
      data-testid="place-time-zone"
      data-source={zone.source}
      className={zone.source === "own" ? undefined : "inherited"}
    >
      {zone.value}
      {zone.source === "setting" && <span className="muted"> · the application&apos;s</span>}
      {zone.source === "site" && isLocation(place) && (
        <span className="muted">
          {" "}
          · that of its site, <Link to={to("site", place.site.hid)}>{place.site.name}</Link>
        </span>
      )}
    </span>
  );
}

interface AssignedHereProps {
  level: Level;
  place: Place;
  choices: readonly Choice[] | undefined;
  mayEdit: boolean;
  turn: number;
  onChanged: (text: string) => void;
}

/**
 * One row of the table of a place's own contacts: a contact assigned in a role, or the
 * word of the place that it has nobody in the role and that nothing further up is looked
 * at. Each row carries its own assignment, so that what its buttons change is that one,
 * whatever order the table is in.
 */
interface OwnRow {
  role: OwnRole;
  assignment: Assignment;
  stop: boolean;
}

/** The rows by role, those of a role in the order they are arranged in. */
function ownRows(roles: readonly OwnRole[], arranged: readonly Assignment[]): OwnRow[] {
  return roles.flatMap((role) => [
    ...arranged
      .filter((assignment) => assignment.role === role.role)
      .map((assignment) => ({ role, assignment, stop: false })),
    ...(role.stop ? [{ role, assignment: role.stop, stop: true }] : []),
  ]);
}

function roleName(roles: readonly OwnRole[], role: string): string {
  return roles.find((one) => one.role === role)?.label ?? role;
}

// A role with nobody in it has no contact and no priority to sort by: it comes last.
const OWN_COLUMNS: SortColumns<OwnRow> = {
  role: (row) => row.role.label,
  contact: (row) => (row.stop ? null : row.assignment.contact?.name),
  priority: (row) => (row.stop ? null : row.assignment.priority),
};

/**
 * The contacts assigned to the place itself, by role: add one, put them in order (P-400),
 * remove one, or say that the place has nobody in a role and that nothing further up is
 * to be looked at.
 */
function AssignedHere(props: AssignedHereProps) {
  const { level, place, choices, mayEdit, turn, onChanged } = props;
  const field = ASSIGNED_TO[level];
  const assignments = useLoad(`assignments ${level} ${place.hid}`, (signal) =>
    api.request("get", "/api/v1/contact-assignments", {
      query: { filter: `${field}:eq:${place.hid}`, limit: EVERY },
      signal,
    }),
  );
  useReloadOn(turn, assignments.reload);
  // 0.9.27: a contact that someone else removed from it meanwhile is said above the table, and
  // the contacts are read again, so that the row goes (P-386).
  const removed = useRemoved(assignments.reload);
  const removing = useAction(undefined, undefined, removed.heard);
  const roles = ownRoles(assignments.data?.items ?? [], choices);
  const any = roles.some((role) => role.assigned.length > 0 || role.stop !== null);
  const arrange = useArrange<Assignment>({
    lists: roles.map((role) => ({ key: role.role, rows: role.assigned })),
    name: (assignment) =>
      `${assignment.contact?.name ?? "The contact"} as ${roleName(roles, assignment.role)}`,
    number: (assignment) => assignment.priority,
    shares: true,
    send: (role, rows) =>
      api.request("post", "/api/v1/contact-assignments/order", {
        body: { [field]: place.hid, role, rows: rows.map(byPriority) },
      }),
    // The place is read again too, with what it has in force. What the page said of a change
    // before goes, as the move is said above the table.
    reload: () => onChanged(""),
  });
  // By role and priority at first, as they come, until a header is pressed.
  const sorting = useSorting(ownRows(roles, arrange.rows), OWN_COLUMNS);
  const sorted = sorting.state !== null;

  async function remove(assignment: Assignment, done: string) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/contact-assignments/{hid}", { path: { hid: assignment.hid } }),
    );
    if (result.ok) onChanged(done);
  }

  return (
    <section aria-labelledby="assigned-here">
      <h3 id="assigned-here">Contacts assigned here</h3>
      <p className="hint">
        The contacts of this {level} itself. A role with none here takes those of the nearest level
        above that has any. Say there is none here to stop that.
      </p>
      <Problem error={assignments.error} />
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {mayEdit && arrange.notice(sorting)}
      {assignments.loading && !assignments.data && <UnderWay words={LOADING} />}
      {assignments.data && !any && <p className="muted">No contact assigned here.</p>}
      {any && (
        <div className="scroll">
          <table data-testid="own-contacts">
            <caption className="visually-hidden">
              The contacts assigned to {place.path} itself, by role and priority
            </caption>
            <thead>
              <tr>
                {mayEdit && (
                  <th scope="col" className="arrange-head">
                    Order
                  </th>
                )}
                <SortTh sort={sorting} column="role">
                  Role
                </SortTh>
                <SortTh sort={sorting} column="contact">
                  Contact
                </SortTh>
                <SortTh sort={sorting} column="priority">
                  Priority
                </SortTh>
                {mayEdit && <th scope="col">Change</th>}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map(({ role, assignment, stop }) => {
                if (stop) {
                  return (
                    <tr key={assignment.hid} data-role={role.role} data-stop="true">
                      {mayEdit && <td />}
                      <th scope="row">{role.label}</th>
                      <td colSpan={2}>None here, and nothing further up is looked at</td>
                      {mayEdit && (
                        <td className="row-actions">
                          <button
                            type="button"
                            disabled={removing.busy}
                            onClick={() =>
                              remove(
                                assignment,
                                `${place.name} takes its ${role.label} contacts from above again.`,
                              )
                            }
                          >
                            Look further up again
                            <span className="visually-hidden"> for {role.label}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                }
                const name = assignment.contact?.name ?? "the contact";
                return (
                  <tr
                    key={assignment.hid}
                    data-role={role.role}
                    data-assignment={assignment.hid}
                    className={arrange.className(assignment)}
                  >
                    {mayEdit && <td>{arrange.control(assignment, sorted)}</td>}
                    <th scope="row">{role.label}</th>
                    <td>
                      {assignment.contact ? (
                        <>
                          <Link
                            className="value-link"
                            to={`/contacts/${encodeURIComponent(assignment.contact.hid)}`}
                          >
                            {assignment.contact.name}
                          </Link>
                          {assignment.contact.record_status !== "active" && (
                            <span className="badge t-badge t-attention">
                              {optionLabel(RECORD_STATUSES, assignment.contact.record_status)}
                            </span>
                          )}
                        </>
                      ) : (
                        <Dash />
                      )}
                    </td>
                    <td data-testid="priority">{assignment.priority}</td>
                    {mayEdit && (
                      <td className="row-actions">
                        <ConfirmButton
                          label="Remove"
                          title={`Remove ${name} as ${role.label} contact of ${place.name}?`}
                          confirmLabel="Remove contact"
                          onConfirm={() =>
                            remove(
                              assignment,
                              `${name} is no longer a ${role.label} contact of ${place.name}.`,
                            )
                          }
                          disabled={removing.busy}
                        >
                          <p>
                            The contact itself stays. What {place.name} then has in this role is
                            what is left here, or what the nearest level above it has.
                          </p>
                        </ConfirmButton>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && <Assign level={level} place={place} choices={choices} onChanged={onChanged} />}
    </section>
  );
}

/** The form that assigns a contact to the place in a role, or says the place has none. */
function Assign(props: {
  level: Level;
  place: Place;
  choices: readonly Choice[] | undefined;
  onChanged: (text: string) => void;
}) {
  const { level, place, choices, onChanged } = props;
  const contacts = useContactOptions();
  const [role, setRole] = useState("");
  const [none, setNone] = useState(false);
  const [contact, setContact] = useState("");
  const [priority, setPriority] = useState("");
  const action = useAction();
  const roles = choiceOptions(choices, CONTACT_ROLE_LIST);
  const known = ["role", "contact_hid", "priority", "stop_inheritance"];
  const refused = fieldErrors(action.error, known).shown;
  const typed = priority.trim();
  const order = /^\d{1,4}$/.test(typed) ? Number.parseInt(typed, 10) : null;
  const ready = role !== "" && (none || contact !== "") && (typed === "" || order !== null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const body: Schemas["AssignmentCreate"] = {
      [ASSIGNED_TO[level]]: place.hid,
      role,
      ...(none
        ? { stop_inheritance: true }
        : { contact_hid: contact, ...(order === null ? {} : { priority: order }) }),
    };
    const result = await action.run(() =>
      api.request("post", "/api/v1/contact-assignments", { body }),
    );
    if (!result.ok) return;
    const label = optionLabel(roles, role);
    const name = result.value.contact?.name ?? "The contact";
    onChanged(
      none
        ? `${place.name} now has no ${label} contact, and nothing further up is looked at.`
        : `${name} is now a ${label} contact of ${place.name}.`,
    );
    setContact("");
    setPriority("");
    setNone(false);
  }

  return (
    <section aria-labelledby="assign-contact" className="panel t-panel">
      <h4 id="assign-contact">Assign a contact</h4>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={contacts.error} />
        <Problem error={action.error} shown={known} />
        <div className="fields">
          <SelectField
            label="Role"
            name="role"
            value={role}
            onChange={setRole}
            required
            disabled={action.busy}
            error={refused.role}
          >
            <option value="">Choose a role</option>
            {roles.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Contact"
            name="contact_hid"
            value={none ? "" : contact}
            onChange={setContact}
            disabled={action.busy || none}
            error={refused.contact_hid}
            hint="A contact is made under Contacts, then assigned here"
          >
            <option value="">Choose a contact</option>
            {(contacts.data ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Priority"
            name="priority"
            value={none ? "" : priority}
            onChange={setPriority}
            inputMode="numeric"
            maxLength={4}
            autoComplete="off"
            disabled={action.busy || none}
            error={refused.priority ?? (typed !== "" && order === null ? WHOLE_NUMBER : undefined)}
            hint="1 is asked first. Left blank, after the last one of the role."
          />
        </div>
        <CheckField
          label="None here, and do not look further up"
          name="stop_inheritance"
          checked={none}
          onChange={setNone}
          disabled={action.busy}
          error={refused.stop_inheritance}
          hint={`Says that this ${level} has nobody in the role, in place of a contact. It stands alone for the role.`}
        />
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || !ready}>
            {none ? "Say there is none" : "Assign contact"}
          </button>
          <Unsaved holds={contact !== "" || typed !== "" || none} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

interface MoveProps {
  level: Level;
  place: Place;
  onMoved: (text: string) => void;
  onReload: () => void;
}

/**
 * Move a place: a region to another parent or to the top, a site to another region, a
 * location to another place within its site. It is one change of one record: the paths
 * and the totals follow, and nothing in the place is written to.
 */
function Move({ level, place, onMoved, onReload }: MoveProps) {
  const regions = useRegions();
  const site = isLocation(place) ? place.site_hid : "";
  const locations = useLoad(`locations-of ${site}`, async (signal) => {
    if (site === "") return [];
    // 0.9.33: read to its end: a site may have more locations than one answer holds (P-397).
    const items = await whole((offset) =>
      api.request("get", "/api/v1/locations", {
        query: { filter: `site_hid:eq:${site}`, limit: EVERY, offset, include_drafts: true },
        signal,
      }),
    );
    return items.sort((one, other) => one.path.localeCompare(other.path));
  });
  const action = useAction(place.row_version, place.hid);
  const field =
    level === "region"
      ? "parent_region_hid"
      : level === "site"
        ? "region_hid"
        : "parent_location_hid";
  const now = isLocation(place)
    ? (place.parent_location_hid ?? "")
    : isSite(place)
      ? place.region_hid
      : isRegion(place)
        ? (place.parent_region_hid ?? "")
        : "";
  const refused = fieldErrors(action.error, [field]).shown;

  let options: Option[] = [];
  let top = "";
  let label = "Region";
  let hint = "";
  if (isLocation(place)) {
    options = locationsToMoveTo(locations.data ?? [], place);
    top = "Directly in the site";
    label = "In location";
    hint = "Another location of the same site. A location stays in the site it was made in.";
  } else if (isSite(place)) {
    options = (regions.data ?? []).map(placeOption);
    hint =
      "The site moves with everything in it: its locations keep their items, and take the new path.";
  } else if (isRegion(place)) {
    options = regionsToMoveTo(regions.data ?? [], place);
    top = "At the top: in no region";
    label = "In region";
    hint = "The region moves with every region, site and location in it.";
  }
  // The place it is in now is offered also when the list did not bring it.
  if (now !== "" && !options.some((option) => option.value === now)) {
    const parent = isSite(place) ? place.region : place.parent;
    if (parent) options = [{ value: parent.hid, label: parent.path }, ...options];
  }
  // 0.9.25: follows the place read again until it is changed here (P-374 (1)). 0.9.27: kept
  // over another's change, it says so, by the words the list shows it in (P-384).
  const [wanted, setWanted, undoWanted, meanwhile] = useHeld(
    now,
    now === "" ? top : (options.find((option) => option.value === now)?.label ?? ""),
  );
  const [taken, take] = useTaken(now);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      patchPlace(level, place.hid, {
        row_version: place.row_version,
        [field]: wanted === "" ? null : wanted,
      }),
    );
    if (!result.ok) return;
    take(wanted);
    onMoved(`${place.name} moved: now ${result.value.path}.`);
  }

  return (
    <section aria-labelledby="move-place">
      <h3 id="move-place">Move</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={regions.error ?? locations.error} />
        <Problem
          error={action.error}
          shown={[field]}
          onReload={() => {
            undoWanted();
            onReload();
          }}
        />
        <ChangedMeanwhile told={[[label, meanwhile]]} />
        <div className="fields">
          <SelectField
            label={label}
            name={field}
            value={wanted}
            onChange={setWanted}
            disabled={action.busy}
            error={refused[field]}
            hint={withNote(meanwhile, hint)}
          >
            {top !== "" && <option value="">{top}</option>}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </div>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || wanted === now}>
            Move {levelLabel(level).toLowerCase()}
          </button>
          <Unsaved holds={wanted !== taken} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

interface PlaceStatusProps {
  level: Level;
  place: Place;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/** Retire a place that holds nothing, or bring a retired one back. Nothing is deleted. */
function PlaceStatus({ level, place, onChanged, onReload }: PlaceStatusProps) {
  const action = useAction(place.row_version, place.hid);
  const what = levelLabel(level).toLowerCase();

  async function retire() {
    const result = await action.run(() => retirePlace(level, place.hid, place.row_version));
    if (result.ok) onChanged(`${levelLabel(level)} retired.`);
  }

  async function bringBack() {
    const result = await action.run(() =>
      patchPlace(level, place.hid, { row_version: place.row_version, record_status: "active" }),
    );
    if (result.ok) onChanged(`${levelLabel(level)} brought back.`);
  }

  return (
    <section aria-labelledby="retire-place">
      <h3 id="retire-place">{place.record_status === "retired" ? "Retired" : "Retire"}</h3>
      {/* A place is not brought back while what it is in is retired: the server says which
          to bring back first, as a sentence of its own. */}
      <Problem error={action.error} onReload={onReload} labels={{ record_status: "" }} />
      {place.record_status === "retired" ? (
        <>
          <p>This {what} is retired. Its record is kept, and it can be brought back.</p>
          <p className="actions">
            <button type="button" onClick={bringBack} disabled={action.busy}>
              Bring back as active
            </button>
          </p>
        </>
      ) : (
        <>
          <p>
            Before you retire a {what}, move or retire what is in it:{" "}
            {level === "region"
              ? "its regions and sites"
              : level === "site"
                ? "its locations"
                : "its locations, items and device groups"}
            . The tree leaves out a retired {what}, and nothing new can go in it.
          </p>
          <p className="actions">
            <ConfirmButton
              label={`Retire ${what}`}
              title={retireWhat(place.name)}
              confirmLabel={`Retire ${what}`}
              onConfirm={retire}
              disabled={action.busy}
            >
              <p>
                The {what} stays on record and can be brought back. Retire is refused while
                something is still in it.
              </p>
            </ConfirmButton>
          </p>
        </>
      )}
    </section>
  );
}

// What a refusal calls the place a new one is made in: the form has no input for it.
const WITHIN_LABELS = {
  parent_region_hid: "The region it is in",
  region_hid: "The region it is in",
  site_hid: "The site it is in",
  parent_location_hid: "The location it is in",
} as const;

interface NewPlaceProps {
  level: Level;
  /** What the new place is in. Left out, a region at the top. */
  within?: { level: Level; place: Place };
  /** The view of the tree, as the query of the page: kept in the links of the form. */
  search?: string;
  onCancel: () => void;
  onCreated: (place: Place) => void;
}

/** The form for a new region, site or location, within the place it is made in. */
export function NewPlace({ level, within, search = "", onCancel, onCreated }: NewPlaceProps) {
  const { lists, error } = usePlaceLists();
  const specs = useMemo(() => placeSpecs(level, lists), [level, lists]);
  // What the place it is made in has in force is what the new one would inherit.
  const above = useLoad(
    `above ${within?.level ?? ""} ${within?.place.hid ?? ""}`,
    async (signal) => (within ? readEffective(within.level, within.place.hid, signal) : null),
  );
  const to: To = (toLevel, toHid) => ({ pathname: placePath(toLevel, toHid), search });
  const what = levelLabel(level).toLowerCase();
  const parent: PlaceCreate = !within
    ? {}
    : level === "region"
      ? { parent_region_hid: within.place.hid }
      : level === "site"
        ? { region_hid: within.place.hid }
        : within.level === "site"
          ? { site_hid: within.place.hid }
          : { parent_location_hid: within.place.hid };
  return (
    <CreateForm<PlaceCreate, Place>
      title={`New ${what}`}
      specs={specs}
      start={{ record_status: "active" }}
      create={(body) => createPlace(level, { ...body, ...parent })}
      onCreated={onCreated}
      onCancel={onCancel}
      submitLabel={`Create ${what}`}
      labels={WITHIN_LABELS}
      {...(within && above.data
        ? {
            notes: {
              [shippingNoteField(level)]: (
                <ShippingNote
                  address={above.data.ship_address}
                  of={within.level}
                  level={level}
                  sitePath={null}
                  to={to}
                  beforeItExists
                />
              ),
            },
          }
        : {})}
    >
      <Problem error={error} />
      <Problem error={above.error} />
      <p className="hint" data-testid="new-place-within">
        {within ? `In ${within.place.path}.` : "A region at the top, in no other region."} Its path
        comes from where it is, and changes when anything above it moves or is renamed.
      </p>
    </CreateForm>
  );
}
