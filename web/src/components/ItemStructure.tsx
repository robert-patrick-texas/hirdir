// The parts of an item's page that say where it stands among other records: the item it
// is in and the minor items in it, the groups it is a member of with its controllers,
// and the item it replaced or was replaced by.

import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { effectiveLabel, effectiveText, isInherited, sourceHint } from "../lib/effective";
import { itemsPath } from "../lib/filter";
import { countText, itemName, plural } from "../lib/format";
import { groupTypeLabel, membershipText } from "../lib/groups";
import { useAction, useHeld, useLoad } from "../lib/hooks";
import { takeKeyboard } from "../lib/keyboard";
import { choiceLabel } from "../lib/options";
import { withNote } from "../lib/patch";
import { pickLabel } from "../lib/pick";
import { nameOf } from "../lib/places";
import { fieldErrors } from "../lib/problems";
import { dateValue, type SortColumns } from "../lib/sort";
import { type SaidPart, saidWords } from "../lib/stacks";
import { CHILDREN_SORT } from "../lib/tableSorts";
import { useServerSort } from "../lib/useServerSort";
import { useSorting } from "../lib/useSorting";
import { LOADING, saved } from "../lib/words";
import { Unsaved } from "./Closing";
import { TextField } from "./Field";
import { ItemPicker } from "./ItemPicker";
import { NewItem } from "./NewItem";
import { Pager } from "./Pager";
import { Part, unreadText } from "./Part";
import { Problem } from "./Problem";
import { ChangedMeanwhile, useOpenedIntoView } from "./RecordForm";
import { ReplaceItem } from "./ReplaceItem";
import { SortTh } from "./SortTh";
import { UnderWay } from "./UnderWay";
import { ValueLink } from "./ValueLink";

type Item = Schemas["ItemOut"];
type Choice = Schemas["ChoiceOut"];

const CHILDREN_PAGE = 100;

function itemPath(hid: string): string {
  return `/items/${encodeURIComponent(hid)}`;
}

function Dash() {
  return <span className="muted">—</span>;
}

interface ChangeProps {
  item: Item;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/** What the line of Where it is says: major, or minor with its position and the item it is in. */
function whereText(item: Item): string {
  if (item.is_major) return "major item";
  if (!item.parent) return "minor item, in no item";
  return `minor item, ${item.position ? `${item.position} in` : "in"} ${item.parent.name}`;
}

/**
 * The item this one is in, with its position there, and the way to put it in another
 * item or to take it out. Out of every item it is a major item, with what is its own:
 * what it inherited stays with the item it left.
 */
export function Place({ item, mayEdit, onChanged, onReload }: ChangeProps) {
  const { parent } = item;
  const [moving, setMoving] = useState(false);
  const [chosen, setChosen] = useState<Item | null>(null);
  // 0.9.25: follows the item read again until it is changed here (P-374 (1)). 0.9.27: kept
  // over another's change, it says so (P-384).
  const [position, setPosition, undoPosition, meanwhile] = useHeld(
    item.position ?? "",
    item.position ?? "",
  );
  const action = useAction(item.row_version, item.hid);
  const known = ["parent_item_hid", "position"];
  const refused = fieldErrors(action.error, known).shown;
  const name = itemName(item);
  const typed = position.trim();
  const positionChanged = typed !== (item.position ?? "");

  async function save(event: FormEvent) {
    event.preventDefault();
    const body: Schemas["ItemPatch"] = { row_version: item.row_version };
    if (chosen) body.parent_item_hid = chosen.hid;
    if (positionChanged || chosen) body.position = typed === "" ? null : typed;
    const result = await action.run(() =>
      api.request("patch", "/api/v1/items/{hid}", { path: { hid: item.hid }, body }),
    );
    if (!result.ok) return;
    // 0.9.25: the part stays as the item is read again, with the form put away (P-374 (1)).
    // 0.9.27: the position follows the item again, as saved: one typed with spaces around
    // it is no change that someone else made meanwhile (P-384).
    setMoving(false);
    drop();
    onChanged(chosen ? `${name} is now in ${itemName(chosen)}.` : saved(`Position of ${name}`));
  }

  /** Drop what was chosen and typed, as Cancel and Reload do. */
  function drop() {
    setChosen(null);
    undoPosition();
  }

  async function takeOut() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/items/{hid}", {
        path: { hid: item.hid },
        body: { row_version: item.row_version, parent_item_hid: null, position: null },
      }),
    );
    if (result.ok) onChanged(`${name} removed from ${parent ? parent.name : "its item"}.`);
  }

  return (
    <Part id="place" title="Where it is" value={whereText(item)}>
      <dl className="facts" data-testid="place">
        <dt>Major or minor</dt>
        <dd data-testid="major-or-minor">{item.is_major ? "Major item" : "Minor item"}</dd>
        <dt>In</dt>
        <dd data-testid="parent">
          {parent ? <Link to={itemPath(parent.hid)}>{pickLabel(parent)}</Link> : <Dash />}
        </dd>
        <dt>Position</dt>
        <dd data-testid="position">{item.position || <Dash />}</dd>
        {!item.is_major && (
          <>
            <dt>Depth</dt>
            <dd>{String(item.depth)}</dd>
          </>
        )}
      </dl>
      <p className="hint">
        {item.is_major
          ? "A major item is counted and carries support weight. Put in another item, it becomes a minor item, which is not counted and carries no support weight."
          : "A minor item is not counted on its own. Left blank, its owner, location and standing follow the item it is in."}
      </p>
      <Problem
        error={action.error}
        shown={moving ? known : []}
        onReload={() => {
          drop();
          onReload();
        }}
      />
      {mayEdit && !moving && (
        <p className="actions">
          <button type="button" onClick={() => setMoving(true)}>
            {parent ? "Put in another item, or change the position" : "Put in another item"}
          </button>
          {parent && (
            <button type="button" onClick={takeOut} disabled={action.busy}>
              Remove from {parent.name}
            </button>
          )}
        </p>
      )}
      {mayEdit && moving && (
        <section className="panel t-panel" aria-labelledby="move-item">
          <h3 id="move-item">{parent ? "Another item, or another position" : "Put in an item"}</h3>
          <form onSubmit={save} className="stack" noValidate>
            {chosen ? (
              <p data-testid="chosen-parent">
                To be put in <strong>{pickLabel(chosen)}</strong>.{" "}
                <button
                  type="button"
                  ref={takeKeyboard}
                  onClick={() => setChosen(null)}
                  disabled={action.busy}
                >
                  Choose another
                </button>
              </p>
            ) : (
              <ItemPicker
                label={parent ? "Another item to put it in" : "The item to put it in"}
                taken={[item.hid, ...(parent ? [parent.hid] : [])]}
                onPick={setChosen}
                disabled={action.busy}
              />
            )}
            {refused.parent_item_hid && <p className="field-error">{refused.parent_item_hid}</p>}
            <ChangedMeanwhile told={[["Position", meanwhile]]} />
            <div className="fields">
              <TextField
                label="Position"
                name="position"
                value={position}
                onChange={setPosition}
                maxLength={100}
                autoComplete="off"
                disabled={action.busy || (!parent && !chosen)}
                error={refused.position}
                hint={withNote(meanwhile, "Where in the item it is: PS-A, Slot 3, Bay 7")}
              />
            </div>
            <p className="actions">
              <button
                type="submit"
                className="t-primary"
                disabled={action.busy || (!chosen && !(parent && positionChanged))}
              >
                {chosen ? "Put it there" : "Save position"}
              </button>
              <button
                type="button"
                disabled={action.busy}
                onClick={() => {
                  setMoving(false);
                  drop();
                  action.clear();
                }}
              >
                Cancel
              </button>
              <Unsaved holds={chosen !== null || positionChanged} saving={action.busy} />
            </p>
          </form>
        </section>
      )}
    </Part>
  );
}

interface MinorItemsProps {
  item: Item;
  states: readonly string[];
  mayEdit: boolean;
  onChanged: (text: string) => void;
}

/** A value in force in a table: lighter, with its source on hover, when it is inherited. */
function InForce({ text, effective }: { text: string; effective: Schemas["EffectiveValue"] }) {
  const inherited = isInherited(effective);
  return (
    <td
      className={inherited ? "inherited" : undefined}
      title={sourceHint(effective) || undefined}
      data-source={effective.source}
    >
      {text || <Dash />}
    </td>
  );
}

/** The minor items directly in this one, by position, and the form that adds one. */
export function MinorItems({ item, states, mayEdit, onChanged }: MinorItemsProps) {
  const [offset, setOffset] = useState(0);
  const [turn, setTurn] = useState(0);
  const [adding, setAdding] = useState(false);
  // The server pages the minor items and sorts them, over all of them: another order
  // starts at its first page.
  const sort = useServerSort<Item>({ fields: CHILDREN_SORT, onChange: () => setOffset(0) });
  // The version is in the key: moving this item changes what its minor items show.
  const children = sort.held(
    useLoad(
      `children ${item.hid} ${item.row_version} ${offset} ${turn} ${sort.param ?? ""}`,
      (signal) =>
        api.request("get", "/api/v1/items/{hid}/children", {
          path: { hid: item.hid },
          query: {
            limit: CHILDREN_PAGE,
            offset,
            // The contract has the sort as a list: this is a list of the one.
            ...sort.query,
          },
          signal,
        }),
    ),
  );
  const rows = children.data?.items ?? [];
  const holdsAll = children.data !== undefined && children.data.total <= rows.length;
  const name = itemName(item);
  const inGrid = itemsPath(`parent_item_hid:eq:${item.hid}`);

  return (
    <Part
      id="minor-items"
      title="Minor items"
      unread={unreadText(children)}
      value={children.data && (children.data.total === 0 ? "none" : countText(children.data.total))}
    >
      <Problem error={children.error} />
      {children.loading && !children.data && <UnderWay words={LOADING} />}
      {children.data?.total === 0 && <p className="muted">No minor item in {name}.</p>}
      {rows.length > 0 && (
        <>
          <div className="scroll">
            <table data-testid="minor-items">
              <caption className="visually-hidden">
                The minor items in {name}, by position until a header is pressed, with the standing,
                the owner and the location in force
              </caption>
              <thead>
                <tr>
                  <SortTh sort={sort.header("position", holdsAll)} column="position">
                    Position
                  </SortTh>
                  <SortTh sort={sort.header("name", holdsAll)} column="name">
                    Name
                  </SortTh>
                  <SortTh sort={sort.header("pid", holdsAll)} column="pid">
                    PID
                  </SortTh>
                  <SortTh sort={sort.header("serial", holdsAll)} column="serial">
                    Serial number
                  </SortTh>
                  <SortTh sort={sort.header("state", holdsAll)} column="state">
                    State
                  </SortTh>
                  <SortTh sort={sort.header("owner", holdsAll)} column="owner">
                    Owner
                  </SortTh>
                  <SortTh sort={sort.header("location", holdsAll)} column="location">
                    Location
                  </SortTh>
                  <SortTh sort={sort.header("minor", holdsAll)} column="minor">
                    Minor items
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {sort.arrange(rows, holdsAll).map((child) => (
                  <tr
                    key={child.hid}
                    data-item={child.hid}
                    className={child.record_status === "active" ? undefined : "muted"}
                  >
                    <td>{child.position || <Dash />}</td>
                    <th scope="row">
                      <Link to={itemPath(child.hid)}>{itemName(child)}</Link>
                      {child.record_status !== "active" && (
                        <span className="badge t-badge t-attention">{child.record_status}</span>
                      )}
                    </th>
                    <td>
                      {child.catalog?.pid ? (
                        <ValueLink kind="catalog_entry" hid={child.catalog.hid}>
                          {child.catalog.pid}
                        </ValueLink>
                      ) : (
                        <Dash />
                      )}
                    </td>
                    <td className="mono">{child.serial_number || <Dash />}</td>
                    <InForce
                      text={effectiveText(child.effective.lifecycle_state)}
                      effective={child.effective.lifecycle_state}
                    />
                    <InForce
                      text={effectiveLabel(child.effective.owner_hid)}
                      effective={child.effective.owner_hid}
                    />
                    <InForce
                      text={nameOf(child.effective.location_hid.label)}
                      effective={child.effective.location_hid}
                    />
                    <td>{child.minor_items > 0 ? String(child.minor_items) : <Dash />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <Link to={inGrid}>{plural(children.data?.total ?? rows.length, "minor item")}</Link> in
            the grid of items
          </p>
        </>
      )}
      {/* 0.9.33: also past the end, where someone took the last of a later page out (P-397). */}
      {children.data && (children.data.total > CHILDREN_PAGE || offset > 0) && (
        <Pager
          total={children.data.total}
          limit={CHILDREN_PAGE}
          offset={offset}
          noun="minor items"
          onChange={setOffset}
        />
      )}
      {mayEdit && !adding && (
        <p className="actions">
          <button type="button" onClick={() => setAdding(true)}>
            Add a minor item
          </button>
        </p>
      )}
      {mayEdit && adding && (
        <NewItem
          states={states}
          within={{ hid: item.hid, name }}
          onCancel={() => setAdding(false)}
          onCreated={(made) => {
            setAdding(false);
            setTurn((count) => count + 1);
            onChanged(`${itemName(made)} added to ${name}.`);
          }}
        />
      )}
    </Part>
  );
}

// What the table of an item's groups is sorted by, each column by what its cell shows.
const MEMBERSHIP_COLUMNS: SortColumns<Item["groups"][number]> = {
  group: (member) => member.name,
  type: (member) => groupTypeLabel(member.type),
  as: membershipText,
  since: (member) => dateValue(member.joined_on),
};

/**
 * The groups an item is a current member of, and for an endpoint its controllers, each
 * with the cluster it is in: a domain may hold several clusters, and an endpoint that
 * fails over between them is a member of the domain alone.
 */
export function Memberships({ item }: { item: Item }) {
  const sorting = useSorting(item.groups, MEMBERSHIP_COLUMNS);
  return (
    <section aria-labelledby="groups">
      <h2 id="groups">Groups</h2>
      {item.groups.length === 0 ? (
        <p className="muted">{itemName(item)} is in no group.</p>
      ) : (
        <div className="scroll">
          <table className="narrow" data-testid="memberships">
            <caption className="visually-hidden">The groups this item is in now</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="group">
                  Group
                </SortTh>
                <SortTh sort={sorting} column="type">
                  Type
                </SortTh>
                <SortTh sort={sorting} column="as">
                  As
                </SortTh>
                <SortTh sort={sorting} column="since">
                  Since
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((member) => (
                <tr key={member.hid}>
                  <th scope="row">
                    <Link to={`/groups/${encodeURIComponent(member.group_hid)}`}>
                      {member.name}
                    </Link>
                  </th>
                  <td>{groupTypeLabel(member.type)}</td>
                  <td>{membershipText(member)}</td>
                  <td className="nowrap">{member.joined_on}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {item.controllers.length > 0 && (
        <>
          <h3 id="controllers">Controllers</h3>
          <ul aria-labelledby="controllers" data-testid="controllers">
            {item.controllers.map((controller) => (
              <li key={controller.hid} data-cluster={controller.cluster ?? ""}>
                <Link to={itemPath(controller.hid)}>{pickLabel(controller)}</Link>
                {controller.cluster_hid ? (
                  <span className="muted">
                    {" · in the cluster "}
                    <Link to={`/groups/${encodeURIComponent(controller.cluster_hid)}`}>
                      {controller.cluster ?? "(no name)"}
                    </Link>
                  </span>
                ) : (
                  <span className="muted"> · a controller of the domain itself</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

type Entry = Schemas["ReplacementEntry"];

/** What one line says the other item was to this one: "Replaced by", "Took the place of". */
function partLabel(entry: Pick<Entry, "part">): string {
  return entry.part === "left" ? "Replaced by" : "Took the place of";
}

/** What the line of Replacement says: the latest, and how many more there are. */
function replacedText(entries: readonly Entry[]): string {
  const [latest, ...rest] = entries;
  if (!latest) return "none";
  const said = `${partLabel(latest).toLowerCase()} ${latest.item.name} on ${latest.replaced_on}`;
  return rest.length === 0 ? said : `${said}, and ${countText(rest.length)} more`;
}

interface ReplacementLineProps {
  item: Item;
  entry: Entry;
  choices: readonly Choice[] | undefined;
  /** An Admin removes a replacement that was a mistake (P-238). */
  mayRemove: boolean;
  onRemoved: (text: string) => void;
}

/**
 * One replacement the item is part of: whether it left or came, the other item as a
 * link, the reason, the reference and the day; for an Admin, Remove, which asks first
 * and takes a reason that must be typed.
 */
function ReplacementLine({ item, entry, choices, mayRemove, onRemoved }: ReplacementLineProps) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const action = useAction();
  const refused = fieldErrors(action.error, ["reason"]).shown;
  const other = pickLabel(entry.item);
  const name = itemName(item);
  const otherName = entry.item.name;
  const what =
    entry.part === "left"
      ? `the replacement of ${name} by ${otherName} on ${entry.replaced_on}`
      : `the replacement of ${otherName} by ${name} on ${entry.replaced_on}`;

  async function remove(event: FormEvent) {
    event.preventDefault();
    const typed = reason.trim();
    if (typed === "") return;
    const result = await action.run(() =>
      api.request("post", "/api/v1/item-replacements/{hid}/remove", {
        path: { hid: entry.hid },
        body: { reason: typed },
      }),
    );
    if (result.ok) onRemoved(`${what[0]?.toUpperCase() ?? ""}${what.slice(1)} removed.`);
  }

  return (
    <li data-testid={entry.part === "left" ? "replaced-by" : "replaces"} data-part={entry.part}>
      <span className="replacement-part">{partLabel(entry)}</span>{" "}
      <Link to={itemPath(entry.item.hid)}>{other}</Link> on {entry.replaced_on}, for{" "}
      {choiceLabel(choices, "replacement_reason", entry.reason)}
      {entry.reference && <span className="muted"> · {entry.reference}</span>}
      {mayRemove && !asking && (
        <>
          {" "}
          <button
            type="button"
            className="t-danger"
            aria-label={`Remove ${what}`}
            onClick={() => setAsking(true)}
          >
            Remove
          </button>
        </>
      )}
      {mayRemove && asking && (
        <form
          onSubmit={remove}
          className="panel t-panel stack remove-replacement"
          aria-label={`Remove ${what}`}
          noValidate
        >
          <p>
            Remove {what}? Do this only for a replacement that never happened, made by a wrong file
            or a wrong press. The audit trail keeps the replacement as it was. What it handed over
            stays: fix a membership on its group's page, and a circuit's connection on its circuit's
            page.
          </p>
          <Problem error={action.error} shown={["reason"]} />
          <div className="fields">
            <TextField
              label="Reason"
              name={`remove-reason-${entry.hid}`}
              value={reason}
              onChange={setReason}
              required
              maxLength={500}
              autoComplete="off"
              error={refused.reason}
              hint="Why it was a mistake, kept with the removal"
            />
          </div>
          <p className="actions">
            <button
              type="submit"
              className="t-danger"
              disabled={action.busy || reason.trim() === ""}
            >
              Remove replacement
            </button>
            <button
              type="button"
              onClick={() => {
                setAsking(false);
                action.clear();
              }}
              disabled={action.busy}
            >
              Cancel
            </button>
            <Unsaved holds={reason.trim() !== ""} saving={action.busy} />
          </p>
        </form>
      )}
    </li>
  );
}

interface ReplacementProps extends Omit<ChangeProps, "onChanged"> {
  choices: readonly Choice[] | undefined;
  /** An Admin removes a replacement that was a mistake (P-238). */
  mayRemove: boolean;
  /** 0.9.20: whether the form is open, which what was seen of the hardware opens too (P-336). */
  open: boolean;
  onOpen: (open: boolean) => void;
  /** What was done, and the same in parts with both items as links (P-242). */
  onChanged: (text: string, parts?: SaidPart[]) => void;
}

/**
 * 0.9.20: a form opened by a press, from its own section or from another part of the page:
 * it comes into the window with the keyboard in it (P-190).
 */
function IntoView({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useOpenedIntoView(box);
  return <div ref={box}>{children}</div>;
}

/**
 * Every replacement the item is part of, the latest first, and the Replace action
 * (P-241). A replacement links the two records and hands over the old item's place in
 * every group it is a current member of; each item changes only as the request names.
 */
export function Replacement(props: ReplacementProps) {
  const { item, choices, mayEdit, mayRemove, open, onOpen, onChanged, onReload } = props;
  const entries = item.replacements;
  return (
    <Part id="replacement" title="Replacement" value={replacedText(entries)}>
      {entries.length > 0 ? (
        <ul className="plain-list replacements" data-testid="replacements">
          {entries.map((entry) => (
            <ReplacementLine
              key={entry.hid}
              item={item}
              entry={entry}
              choices={choices}
              mayRemove={mayRemove}
              onRemoved={(text) => onChanged(text)}
            />
          ))}
        </ul>
      ) : (
        <p className="muted">{itemName(item)} replaced no item, and was not replaced.</p>
      )}
      {/* 0.9.8: an item is replaced as often as that happens (P-241). */}
      {mayEdit && !open && (
        <p className="actions">
          <button type="button" onClick={() => onOpen(true)}>
            Replace this item
          </button>
        </p>
      )}
      {mayEdit && open && (
        <IntoView>
          <ReplaceItem
            item={item}
            onCancel={() => onOpen(false)}
            onReplaced={(parts) => {
              onOpen(false);
              onChanged(saidWords(parts), parts);
            }}
            onReload={onReload}
          />
        </IntoView>
      )}
    </Part>
  );
}
