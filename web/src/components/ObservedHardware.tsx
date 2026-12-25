// 0.9.20: the hardware a tool saw, beside what the record says (P-336). On an item's page
// what was seen of it and, where the server says that it is not what is on record, the two
// ways on: what was seen is taken into the record by one press, or the item is replaced.
// It is recorded by hand too. On a stack's page what was seen at each member number, beside
// the member on record. A mark is a word: nothing of a record changes by what is seen.

import { type FormEvent, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import type { DeviceGroup } from "../lib/groups";
import { type Loaded, useAction, useHeld } from "../lib/hooks";
import { keepKeyboardAt } from "../lib/keyboard";
import {
  differenceText,
  type MemberRow,
  memberAdvice,
  memberRows,
  modelUnknown,
  onRecordText,
  seenText,
  takeLabel,
  takenIn,
  takenText,
  tookItsPlace,
} from "../lib/observedHardware";
import { withNote } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { useSorting } from "../lib/useSorting";
import { Unsaved } from "./Closing";
import { TextField } from "./Field";
import { ReviewMark } from "./HostFacts";
import { Part } from "./Part";
import { Problem } from "./Problem";
import { ChangedMeanwhile, useOpenedIntoView } from "./RecordForm";
import { useOpeners } from "./RowForm";
import { SortTh } from "./SortTh";
import { Time } from "./Time";
import { ValueLink } from "./ValueLink";

type Item = Schemas["ItemOut"];
type ItemPatch = Omit<Schemas["ItemPatch"], "row_version">;

// What was seen is given together: one left out would clear the others.
const SEEN = ["observed_vendor", "observed_pid", "observed_serial_number"] as const;
const SENT = [...SEEN, "hardware_observed_at"];
// What a person calls the fields that a press takes in, where a refusal names one.
const TAKEN_LABELS = { serial_number: "Serial number", catalog_entry_hid: "Model" };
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
  const action = useAction(item.row_version, item.hid);
  // The form has an action of its own: what is pressed beside it leaves it as it is.
  const recording = useAction(item.row_version, item.hid);
  const busy = action.busy || recording.busy;
  const openers = useOpeners(read, busy);
  const seen = item.hardware_observed_at !== null;
  const differs = item.hardware_differs === true;
  const taken = takenIn(item);
  const take = takeLabel(taken);
  const came = tookItsPlace(item);
  const patch = (body: ItemPatch) =>
    api.request("patch", "/api/v1/items/{hid}", {
      path: { hid: item.hid },
      body: { row_version: item.row_version, ...body },
    });

  /** Send a change by the button `from`, which a refusal gives the focus back to. */
  async function send(body: ItemPatch, done: string, from: string, then = from) {
    const result = await action.run(() => patch(body));
    openers.closed(result.ok ? then : from, result.ok);
    if (result.ok) onChanged(done);
  }

  async function record(body: ItemPatch) {
    const result = await recording.run(() => patch(body));
    if (!result.ok) return;
    setOpen(false);
    openers.closed(RECORD, true);
    onChanged("Hardware seen recorded.");
  }

  if (!seen && !mayEdit) return null;
  return (
    <Part
      id="hardware-seen"
      title="Hardware seen"
      headingRef={openers.opener(HEADING)}
      value={
        differs ? (
          <>
            differs from the record <ReviewMark />
          </>
        ) : seen ? (
          item.hardware_differs === false ? (
            "matches the record"
          ) : (
            "seen"
          )
        ) : (
          "nobody has looked"
        )
      }
      data-testid="hardware-seen"
      data-differs={item.hardware_differs ?? undefined}
    >
      <p className="hint">
        What the device itself says it is, as a tool or a person saw it. The record stays as it is.
      </p>
      <Problem error={action.error} labels={TAKEN_LABELS} onReload={read.reload} />
      {differs && (
        <p data-testid="hardware-differs">
          <ReviewMark /> What was seen differs from the record.
        </p>
      )}
      {seen ? <SeenBesideRecord item={item} /> : <p className="muted">Nobody has looked.</p>}
      {came && (
        <p data-testid="took-its-place">
          What was seen is the item that took its place,{" "}
          <Link to={itemPath(came.hid)}>{came.name}</Link>.
        </p>
      )}
      {differs && modelUnknown(item) && (
        <p className="hint" data-testid="model-unknown">
          The catalog does not know the model {seenText({ ...seenOf(item), serial_number: null })}.{" "}
          {item.catalog && (
            <>
              Where that is another spelling of{" "}
              <Link to={`/catalog/${encodeURIComponent(item.catalog.hid)}`}>
                {item.catalog.pid}
              </Link>
              , add it there under Also known as.{" "}
            </>
          )}
          Where it is another model, add it to <Link to="/catalog">the catalog</Link>.
        </p>
      )}
      {differs &&
        (mayEdit ? (
          <>
            <p className="hint">
              {take && "Where the record is wrong, take what was seen into it. "}
              Where another device stands there now, replace this item.
            </p>
            <p className="actions">
              {take && (
                <button
                  type="button"
                  className="t-primary"
                  ref={openers.opener(TAKE)}
                  disabled={busy}
                  onClick={() => send(taken, takenText(taken, item), TAKE, HEADING)}
                >
                  {take}
                </button>
              )}
              <button type="button" disabled={busy} onClick={onReplace}>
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
            disabled={busy}
            onClick={() => {
              recording.clear();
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
                disabled={busy}
                // The moment is left to the server, whose clock is the one on record.
                onClick={() => send(stored(item), "The hardware was seen again, now.", AGAIN)}
              >
                Hardware seen now
              </button>
              <button
                type="button"
                ref={openers.opener(CLEAR)}
                disabled={busy}
                onClick={() =>
                  send(
                    { observed_vendor: null, observed_pid: null, observed_serial_number: null },
                    "Hardware seen cleared.",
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
          action={recording}
          onReload={read.reload}
          onSend={record}
          onCancel={() => {
            recording.clear();
            setOpen(false);
            openers.closed(RECORD);
          }}
        />
      )}
    </Part>
  );
}

function itemPath(hid: string): string {
  return `/items/${encodeURIComponent(hid)}`;
}

function groupPath(hid: string): string {
  return `/groups/${encodeURIComponent(hid)}`;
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

/**
 * Say by hand what was seen of the hardware: its vendor, its PID and its serial number.
 * 0.9.27: each follows the item read again until it is changed here, says so where it is
 * kept over another's change, and Reload drops it, as in a form of details (P-384).
 */
function RecordSeen({ item, action, onSend, onCancel, onReload }: RecordSeenProps) {
  const seen = seenOf(item);
  const [vendor, setVendor, undoVendor, vendorNote] = useHeld(seen.vendor ?? "", seen.vendor ?? "");
  const [pid, setPid, undoPid, pidNote] = useHeld(seen.pid ?? "", seen.pid ?? "");
  const [serial, setSerial, undoSerial, serialNote] = useHeld(
    seen.serial_number ?? "",
    seen.serial_number ?? "",
  );
  const refused = fieldErrors(action.error, SENT).shown;
  const section = useRef<HTMLElement>(null);
  const foot = useRef<HTMLParagraphElement>(null);
  useOpenedIntoView(section);
  const blank = [vendor, pid, serial].every((text) => text.trim() === "");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (blank) return;
    // 0.9.27: Record is disabled while it is under way: the keyboard that pressed it stays at
    // the foot of the form, as with Record what is seen (P-384).
    keepKeyboardAt(foot.current);
    onSend({
      observed_vendor: vendor.trim() || null,
      observed_pid: pid.trim() || null,
      observed_serial_number: serial.trim() || null,
    });
  }

  return (
    <section className="panel t-panel" aria-labelledby="record-hardware" ref={section}>
      <h3 id="record-hardware">Record the hardware seen</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem
          error={action.error}
          shown={SENT}
          onReload={() => {
            undoVendor();
            undoPid();
            undoSerial();
            onReload();
          }}
        />
        <ChangedMeanwhile
          told={[
            ["Vendor seen", vendorNote],
            ["PID seen", pidNote],
            ["Serial number seen", serialNote],
          ]}
        />
        <div className="fields">
          <TextField
            label="Vendor seen"
            name="observed_vendor"
            value={vendor}
            onChange={setVendor}
            disabled={action.busy}
            maxLength={200}
            error={refused.observed_vendor}
            hint={withNote(
              vendorNote,
              "Its name, another name it is known by, or its enterprise number",
            )}
          />
          <TextField
            label="PID seen"
            name="observed_pid"
            value={pid}
            onChange={setPid}
            disabled={action.busy}
            maxLength={100}
            error={refused.observed_pid}
            hint={withNote(pidNote, "As the device gives it")}
          />
          <TextField
            label="Serial number seen"
            name="observed_serial_number"
            value={serial}
            onChange={setSerial}
            disabled={action.busy}
            maxLength={100}
            error={refused.observed_serial_number ?? refused.hardware_observed_at}
            hint={serialNote}
          />
        </div>
        <p className="hint">
          They are recorded together, as seen now. Leave blank what was not seen.
        </p>
        <p className="actions" ref={foot} tabIndex={-1}>
          <button type="submit" className="t-primary" disabled={action.busy || blank}>
            Record
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={[
              [vendor, seen.vendor],
              [pid, seen.pid],
              [serial, seen.serial_number],
            ].some(([now, was]) => now !== (was ?? ""))}
            saving={action.busy}
          />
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
  // 0.9.27: with the stack's version and HID, as every form of a record's page (P-384).
  const action = useAction(group.row_version, group.hid);
  const rows = memberRows(group);
  const sorting = useSorting(rows, {
    position: (row) => row.position,
    record: (row) => row.difference?.member?.name,
    seen: (row) => (row.seen ? seenText(row.seen) : ""),
    difference: (row) => differenceText(row, rows),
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
    onChanged("Members seen cleared.");
  }

  return (
    <section
      className="panel t-panel"
      aria-labelledby="members-seen"
      data-testid="members-seen"
      data-differs={compared ? differs : undefined}
    >
      <h3 id="members-seen">Members seen</h3>
      <Problem error={action.error} onReload={onReload} />
      {differs && (
        <p data-testid="members-differ">
          <ReviewMark /> The members seen differ from those on record.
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
              {compared && (
                <SortTh sort={sorting} column="record">
                  On record
                </SortTh>
              )}
              <SortTh sort={sorting} column="seen">
                Seen
              </SortTh>
              {compared && (
                <SortTh sort={sorting} column="difference">
                  Difference
                </SortTh>
              )}
            </tr>
          </thead>
          <tbody>
            {sorting.rows.map((row) => (
              <tr key={row.key} data-reason={row.difference?.reason}>
                <td>{row.position ?? <Dash />}</td>
                {compared && (
                  <td>
                    <OnRecord row={row} />
                  </td>
                )}
                <td>
                  {row.seen ? seenText(row.seen) || "Seen, with no detail" : <Dash />}
                  {row.seen?.role && <span className="muted"> · {row.seen.role}</span>}
                  <SeenAsItem row={row} />
                </td>
                {compared && <td>{differenceText(row, rows)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Seen <Time at={group.members_observed_at} />
      </p>
      {differs &&
        (mayEdit ? (
          <ul className="hint" data-testid="member-advice">
            {memberAdvice(rows).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">The Inventory role puts the members right.</p>
        ))}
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

/** The member on record at a number. */
function OnRecord({ row }: { row: MemberRow }) {
  if (!row.difference) return <span className="muted">The same</span>;
  const { member } = row.difference;
  if (!member) return <Dash />;
  return (
    <>
      <Link to={itemPath(member.hid)}>{member.name}</Link>
      <span className="muted"> · {onRecordText(member)}</span>
    </>
  );
}

/** The item by itself that has the serial number seen at a number, as a link, and the other
 * stack that it is in. */
function SeenAsItem({ row }: { row: MemberRow }) {
  const item = row.difference?.item;
  if (!item || item.member) return null;
  return (
    <span className="muted">
      {" "}
      · on record as <Link to={itemPath(item.hid)}>{item.name}</Link>
      {item.stack && (
        <>
          {" "}
          in the stack <Link to={groupPath(item.stack.hid)}>{item.stack.name}</Link>
        </>
      )}
    </span>
  );
}
