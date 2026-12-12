// 0.9.20: the hardware a tool saw, beside what the record says (P-336). On an item's page
// what was seen of it and, where the server says that it is not what is on record, the two
// ways on: what was seen is taken into the record by one press, or the item is replaced.
// It is recorded by hand too. On a stack's page what was seen at each member number, beside
// the member on record. A mark is a word: nothing of a record changes by what is seen.

import { type FormEvent, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import type { DeviceGroup } from "../lib/groups";
import { type Loaded, useAction } from "../lib/hooks";
import {
  differenceLabel,
  type MemberRow,
  memberRows,
  seenText,
  takeLabel,
  takenIn,
  takenText,
} from "../lib/observedHardware";
import { fieldErrors } from "../lib/problems";
import { useSorting } from "../lib/useSorting";
import { TextField } from "./Field";
import { ReviewMark } from "./HostFacts";
import { Problem } from "./Problem";
import { useOpenedIntoView } from "./RecordForm";
import { useOpeners } from "./RowForm";
import { SortTh } from "./SortTh";
import { Time } from "./Time";
import { ValueLink } from "./ValueLink";

type Item = Schemas["ItemOut"];
type ItemPatch = Omit<Schemas["ItemPatch"], "row_version">;

// What was seen is given together: one left out would clear the others.
const SEEN = ["observed_vendor", "observed_pid", "observed_serial_number"] as const;
const SENT = [...SEEN, "hardware_observed_at", "serial_number", "catalog_entry_hid"];
// What takes the focus back: the heading, where what was pressed is gone, and the buttons.
const HEADING = "heading";
const RECORD = "record";
const TAKE = "take";
const AGAIN = "again";
const CLEAR = "clear";

function Dash() {
  return <span className="muted">—</span>;
}

interface ObservedHardwareProps {
  item: Item;
  /** The item as the page reads it: the focus goes back once it has been read again. */
  read: Loaded<Item>;
  mayEdit: boolean;
  /** Open the form that replaces the item, the second way on. */
  onReplace: () => void;
  onChanged: (text: string) => void;
}

/** What was seen of the hardware of an item, and what is done where it is not the record's. */
export function ObservedHardware({
  item,
  read,
  mayEdit,
  onReplace,
  onChanged,
}: ObservedHardwareProps) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const openers = useOpeners(read, action.busy);
  const seen = item.hardware_observed_at !== null;
  const differs = item.hardware_differs === true;
  const taken = takenIn(item);
  const take = takeLabel(taken);

  /** Send a change by the button `from`, which a refusal gives the focus back to. */
  async function send(body: ItemPatch, done: string, from: string, then = from) {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/items/{hid}", {
        path: { hid: item.hid },
        body: { row_version: item.row_version, ...body },
      }),
    );
    if (!result.ok) {
      openers.closed(from);
      return;
    }
    setOpen(false);
    openers.closed(then, true);
    onChanged(done);
  }

  if (!seen && !mayEdit) return null;
  return (
    <section
      aria-labelledby="hardware-seen"
      data-testid="hardware-seen"
      data-differs={item.hardware_differs ?? undefined}
    >
      <h2 id="hardware-seen" ref={openers.opener(HEADING)} tabIndex={-1}>
        Hardware seen
      </h2>
      <p className="hint">
        What the device itself says it is, as a tool or a person saw it. The record stays as it is.
      </p>
      {!open && <Problem error={action.error} onReload={read.reload} />}
      {differs && (
        <p data-testid="hardware-differs">
          <ReviewMark /> What was seen is not what the record says.
        </p>
      )}
      {seen ? <SeenBesideRecord item={item} /> : <p className="muted">Nobody has looked.</p>}
      {differs && item.observed_pid && !item.observed_model && (
        <p className="hint" data-testid="model-unknown">
          The catalog does not know which model {seenText({ ...seenOf(item), serial_number: null })}{" "}
          is. Add it to <Link to="/catalog">the catalog</Link>, or choose the model of this item
          under Details.
        </p>
      )}
      {differs &&
        (mayEdit ? (
          <>
            <p className="hint">
              Where the record is wrong, take what was seen into it. Where another device stands
              there now, replace this item.
            </p>
            <p className="actions">
              {take && (
                <button
                  type="button"
                  className="primary"
                  ref={openers.opener(TAKE)}
                  disabled={action.busy}
                  onClick={() => send(taken, takenText(taken, item), TAKE, HEADING)}
                >
                  {take}
                </button>
              )}
              <button type="button" disabled={action.busy} onClick={onReplace}>
                Replace this item
              </button>
            </p>
          </>
        ) : (
          <p className="muted">
            The Inventory role takes what was seen into the record, or replaces the item.
          </p>
        ))}
      {mayEdit && !open && (
        <p className="actions hardware-by-hand">
          <button
            type="button"
            ref={openers.opener(RECORD)}
            disabled={action.busy}
            onClick={() => {
              action.clear();
              openers.forget();
              setOpen(true);
            }}
          >
            Record the hardware seen
          </button>
          {seen && (
            <>
              <button
                type="button"
                ref={openers.opener(AGAIN)}
                disabled={action.busy}
                // The moment is left to the server, whose clock is the one on record.
                onClick={() => send(stored(item), "The hardware was seen again, now.", AGAIN)}
              >
                Hardware seen now
              </button>
              <button
                type="button"
                ref={openers.opener(CLEAR)}
                disabled={action.busy}
                onClick={() =>
                  send(
                    { observed_vendor: null, observed_pid: null, observed_serial_number: null },
                    "What was seen of the hardware was cleared.",
                    CLEAR,
                    HEADING,
                  )
                }
              >
                Clear the hardware seen
              </button>
            </>
          )}
        </p>
      )}
      {mayEdit && open && (
        <RecordSeen
          item={item}
          action={action}
          onReload={read.reload}
          onSend={(body) => send(body, "The hardware that was seen was recorded.", RECORD)}
          onCancel={() => {
            action.clear();
            setOpen(false);
            openers.closed(RECORD);
          }}
        />
      )}
    </section>
  );
}

/** What was seen of an item, as it was seen. */
function seenOf(item: Item) {
  return {
    vendor: item.observed_vendor,
    pid: item.observed_pid,
    serial_number: item.observed_serial_number,
  };
}

/** The same, as a change sends it. */
function stored(item: Item): ItemPatch {
  return Object.fromEntries(SEEN.map((name) => [name, item[name]]));
}

/** The model and the serial number, on record and as they were seen. */
function SeenBesideRecord({ item }: { item: Item }) {
  const model = seenText({ ...seenOf(item), serial_number: null });
  return (
    <>
      <div className="scroll">
        <table className="hardware-beside" data-testid="hardware-beside">
          <caption className="visually-hidden">
            The hardware on record, and the hardware that was seen
          </caption>
          <thead>
            <tr>
              <td />
              <th scope="col">On record</th>
              <th scope="col">Seen</th>
            </tr>
          </thead>
          <tbody>
            <tr data-field="model">
              <th scope="row">Model</th>
              <td>
                {item.catalog ? (
                  <ValueLink kind="catalog_entry" hid={item.catalog_entry_hid}>
                    {item.catalog.vendor} {item.catalog.pid}
                  </ValueLink>
                ) : (
                  <Dash />
                )}
              </td>
              <td>
                {model === "" ? (
                  <Dash />
                ) : (
                  // The words as they were seen, a link where the catalog has the model.
                  <ValueLink kind="catalog_entry" hid={item.observed_model?.hid}>
                    {model}
                  </ValueLink>
                )}
              </td>
            </tr>
            <tr data-field="serial_number">
              <th scope="row">Serial number</th>
              <td className="mono">{item.serial_number || <Dash />}</td>
              <td className="mono">{item.observed_serial_number || <Dash />}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted" data-testid="hardware-seen-at">
        Seen <Time at={item.hardware_observed_at} />
      </p>
    </>
  );
}

interface RecordSeenProps {
  item: Item;
  action: ReturnType<typeof useAction>;
  onSend: (body: ItemPatch) => void;
  onCancel: () => void;
  onReload: () => void;
}

/** Say by hand what was seen of the hardware: its vendor, its PID and its serial number. */
function RecordSeen({ item, action, onSend, onCancel, onReload }: RecordSeenProps) {
  const [vendor, setVendor] = useState(item.observed_vendor ?? "");
  const [pid, setPid] = useState(item.observed_pid ?? "");
  const [serial, setSerial] = useState(item.observed_serial_number ?? "");
  const refused = fieldErrors(action.error, SENT).shown;
  const section = useRef<HTMLElement>(null);
  useOpenedIntoView(section);
  const blank = [vendor, pid, serial].every((text) => text.trim() === "");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (blank) return;
    onSend({
      observed_vendor: vendor.trim() || null,
      observed_pid: pid.trim() || null,
      observed_serial_number: serial.trim() || null,
    });
  }

  return (
    <section className="panel" aria-labelledby="record-hardware" ref={section}>
      <h3 id="record-hardware">Record the hardware seen</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={SENT} onReload={onReload} />
        <div className="fields">
          <TextField
            label="Vendor seen"
            name="observed_vendor"
            value={vendor}
            onChange={setVendor}
            disabled={action.busy}
            maxLength={200}
            error={refused.observed_vendor}
            hint="Its name, another name it is known by, or its enterprise number"
          />
          <TextField
            label="PID seen"
            name="observed_pid"
            value={pid}
            onChange={setPid}
            disabled={action.busy}
            maxLength={100}
            error={refused.observed_pid}
            hint="As the device gives it"
          />
          <TextField
            label="Serial number seen"
            name="observed_serial_number"
            value={serial}
            onChange={setSerial}
            disabled={action.busy}
            maxLength={100}
            error={refused.observed_serial_number ?? refused.hardware_observed_at}
          />
        </div>
        <p className="hint">
          They are recorded together, as seen now. Leave blank what was not seen.
        </p>
        <p className="actions">
          <button type="submit" className="primary" disabled={action.busy || blank}>
            Record
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
        </p>
      </form>
    </section>
  );
}

interface MembersSeenProps {
  group: DeviceGroup;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
  /** What was seen was cleared, and this goes with it: the focus goes elsewhere. */
  onCleared: () => void;
}

/**
 * What was seen at each member number of a stack, beside the member on record: a row for
 * each number, and one for each member that was not seen. Nothing where none was seen. The
 * members are put right on their own rows; what was seen is cleared here.
 */
export function MembersSeen({ group, mayEdit, onChanged, onReload, onCleared }: MembersSeenProps) {
  const action = useAction();
  const sorting = useSorting(memberRows(group), {
    position: (row) => row.position,
    seen: (row) => (row.seen ? seenText(row.seen) : ""),
    record: (row) => row.difference?.member?.name,
    difference: (row) => (row.difference ? differenceLabel(row.difference.reason) : ""),
  });
  if (group.members_observed_at === null) return null;
  const differs = (group.members_differ ?? []).length > 0;
  // A stack that is retired is compared with nothing.
  const compared = group.members_differ !== null;

  async function clear() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/device-groups/{hid}", {
        path: { hid: group.hid },
        body: { row_version: group.row_version, observed_members: null },
      }),
    );
    if (!result.ok) return;
    onCleared();
    onChanged("What was seen of the members was cleared.");
  }

  return (
    <section
      className="panel"
      aria-labelledby="members-seen"
      data-testid="members-seen"
      data-differs={compared ? differs : undefined}
    >
      <h3 id="members-seen">Members seen</h3>
      <Problem error={action.error} onReload={onReload} />
      {differs && (
        <p data-testid="members-differ">
          <ReviewMark /> The members that were seen are not those on record.
        </p>
      )}
      <div className="scroll">
        <table data-testid="members-seen-rows">
          <caption className="visually-hidden">
            What was seen at each member number of {group.name}, beside the member on record
          </caption>
          <thead>
            <tr>
              <SortTh sort={sorting} column="position">
                Position
              </SortTh>
              <SortTh sort={sorting} column="seen">
                Seen
              </SortTh>
              {compared && (
                <>
                  <SortTh sort={sorting} column="record">
                    On record
                  </SortTh>
                  <SortTh sort={sorting} column="difference">
                    Difference
                  </SortTh>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map((row) => (
              <tr key={row.key} data-reason={row.difference?.reason}>
                <td>{row.position ?? <Dash />}</td>
                <td>
                  {row.seen ? seenText(row.seen) || "Seen, with no detail" : <Dash />}
                  {row.seen?.role && <span className="muted"> · {row.seen.role}</span>}
                </td>
                {compared && <OnRecord row={row} />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Seen <Time at={group.members_observed_at} />
      </p>
      {differs && (
        <p className="hint">
          {mayEdit
            ? "Where another device stands at a number now, press Replace on the row of its member. Where a member has left, press End. One that is not on record is added with Add members. Where a serial number on record is wrong, correct it on the page of the item."
            : "The Inventory role puts the members right."}
        </p>
      )}
      {mayEdit && (
        <p className="actions">
          <button type="button" disabled={action.busy} onClick={clear}>
            Clear the members seen
          </button>
        </p>
      )}
    </section>
  );
}

/** The member on record at a number, and which of the three differences it is. */
function OnRecord({ row }: { row: MemberRow }) {
  if (!row.difference) {
    return (
      <>
        <td className="muted">The same</td>
        <td />
      </>
    );
  }
  const { member, reason } = row.difference;
  return (
    <>
      <td>
        {member ? (
          <>
            <Link to={`/items/${encodeURIComponent(member.hid)}`}>
              {member.name || member.serial_number || "The member"}
            </Link>
            <span className="muted"> · {seenText(member) || "no model and no serial number"}</span>
          </>
        ) : (
          <Dash />
        )}
      </td>
      <td>{differenceLabel(reason)}</td>
    </>
  );
}
