// The control of a list that people put in order (P-400): a handle to drag, Up, Down and Move
// to place on each row. On the handle Space lifts the row, the arrows move it, Space or Enter
// puts it down and Escape puts it back. A move is saved at once, the whole list in one request,
// with Undo. It is off while a header sorts the table.

import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type Arranged,
  landing,
  movedTo,
  newest,
  placeTyped,
  placeWords,
  type SentRow,
  sentRows,
} from "../lib/arrange";
import { hearChanges, useAction } from "../lib/hooks";
import { keyboardLost } from "../lib/keyboard";
import { NOTICE } from "../lib/notice";
import { TextField } from "./Field";
import { Problem } from "./Problem";

/** One list by itself, as the contacts of one role: a row never leaves it. */
export interface OrderedList<T> {
  key: string;
  rows: readonly T[];
}

interface ArrangeOptions<T extends Arranged> {
  /** The lists of the table, each in its order, as the page has read them. */
  lists: readonly OrderedList<T>[];
  /** What a row is called where it is moved: "Ada Example as technical". */
  name: (row: T) => string;
  /** The number that gives a row its place, for Undo. */
  number: (row: T) => number;
  /** Send the whole of one list in its new order. Answers the list as it then is. */
  send: (key: string, rows: SentRow[]) => Promise<T[]>;
  /** Read the page again, after a move and on Reload. */
  reload: () => void;
}

/** What a table needs to let its rows be arranged. */
export interface Arrangement<T> {
  /** Every row, list after list, as it is to be shown. */
  rows: T[];
  /** What is said above the table: a refusal, a move with Undo, and the way back from a sort. */
  notice: (sorting: { state: unknown; reset: () => void }) => ReactNode;
  /** The control of a row, for its first cell. */
  control: (row: T, sorted: boolean) => ReactNode;
  /** The class of a row, as it is lifted or is where another is to go. */
  className: (row: T) => string;
}

/** What Undo sends: the rows as they stood, with the numbers they had. */
interface Undo {
  key: string;
  hid: string;
  order: readonly string[];
  numbers: readonly number[];
}

interface Lift {
  key: string;
  hid: string;
  to: number;
}

interface Drag {
  key: string;
  hid: string;
  over: { hid: string; above: boolean } | null;
}

const HOW = "Space lifts it, then the arrows move it.";

export function useArrange<T extends Arranged>(options: ArrangeOptions<T>): Arrangement<T> {
  const { lists, name, number, send, reload } = options;
  const action = useAction();
  const [answers, setAnswers] = useState<Readonly<Record<string, readonly T[]>>>({});
  // The new order while it is sent: on show at once, and gone with a refusal.
  const [sending, setSending] = useState<OrderedList<T> | null>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; undo: Undo | null } | null>(null);
  const [heard, setHeard] = useState("");
  // The row whose handle takes the keyboard, where what had it was disabled or has gone.
  const [landed, setLanded] = useState<{ hid: string } | null>(null);
  const handles = useRef(new Map<string, HTMLButtonElement>());
  // The rows as the page has read them. Those that were refused as stale are not sent again
  // after Reload until the page has read others.
  const read = lists.flatMap((list) => list.rows.map((row) => `${row.hid} ${row.row_version}`));
  const readNow = read.join();
  const [readLast, setReadLast] = useState(readNow);
  const [reloading, setReloading] = useState<string | null>(null);
  if (readNow !== readLast) {
    setReadLast(readNow);
    setReloading(null);
    // A refusal goes once the page has read the list newer, whatever asked for it.
    if (action.error?.stale || action.error?.status === 0) action.clear();
  }

  useEffect(
    () =>
      hearChanges((what) => {
        if (what === "sent") setSaid(null);
      }),
    [],
  );
  useEffect(() => {
    if (!landed) return;
    const at = document.activeElement;
    if (keyboardLost() || (at instanceof HTMLButtonElement && at.disabled)) {
      handles.current.get(landed.hid)?.focus({ preventScroll: true });
    }
  }, [landed]);
  useEffect(() => {
    if (lift) handles.current.get(lift.hid)?.scrollIntoView({ block: "nearest" });
  }, [lift]);
  // A drag is put back by Escape wherever the keyboard is: not every browser gives it to a
  // button that a pointer presses.
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const stop = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setDrag(null);
    };
    window.addEventListener("keydown", stop);
    return () => window.removeEventListener("keydown", stop);
  }, [dragging]);

  /** A list as it is stored, as far as the page knows. */
  const stored = (key: string): T[] =>
    newest(lists.find((list) => list.key === key)?.rows ?? [], answers[key]);

  /** A list as it is shown: with a row that is lifted, or a move that is sent, in its place. */
  function shown(key: string): T[] {
    if (sending?.key === key) return [...sending.rows];
    const rows = stored(key);
    const from = lift?.key === key ? rows.findIndex((row) => row.hid === lift.hid) : -1;
    return lift && from >= 0 ? movedTo(rows, from, lift.to) : rows;
  }

  const placed = lists.map((list) => ({ key: list.key, rows: shown(list.key) }));
  const listOf = (row: T) => placed.find((list) => list.rows.some((one) => one.hid === row.hid));

  /** Whether a move is not sent now, which is then said: one is out, or the list is being read. */
  function heldBack(): boolean {
    if (!action.busy && reloading !== readNow) return false;
    action.holdBack(!action.busy);
    return true;
  }

  /** Send one list in a new order, whole, and say where the row moved now stands. */
  async function save(key: string, order: readonly T[], hid: string, undoing?: Undo) {
    const row = order.find((one) => one.hid === hid);
    const was = stored(key);
    setHeard("");
    setSending({ key, rows: order });
    setLanded({ hid });
    const result = await action.run(
      () => send(key, sentRows(order, undoing?.numbers)),
      undefined,
      order.map((one) => ({ hid: one.hid, version: one.row_version })),
    );
    setSending(null);
    setLanded({ hid });
    if (!result.ok) return;
    setAnswers((held) => ({ ...held, [key]: result.value }));
    const place = result.value.findIndex((one) => one.hid === hid);
    const where = row ? placeWords(name(row), place, order.length) : "";
    const undo = { key, hid, order: was.map((one) => one.hid), numbers: was.map(number) };
    setSaid({ text: `${where} ${undoing ? "Put back." : "Saved."}`, undo: undoing ? null : undo });
    reload();
  }

  /** Put a row at a place of its list, counted from 0. Where it stands, nothing is sent. */
  function put(key: string, row: T, to: number) {
    const rows = stored(key);
    const from = rows.findIndex((one) => one.hid === row.hid);
    setLift(null);
    setDrag(null);
    setAsking(null);
    if (heldBack()) {
      setLanded({ hid: row.hid });
      return;
    }
    if (from < 0 || from === to) {
      setHeard(from < 0 ? "" : `${placeWords(name(row), from, rows.length)} Not moved.`);
      setLanded({ hid: row.hid });
      return;
    }
    void save(key, movedTo(rows, from, to), row.hid);
  }

  function undo(last: Undo) {
    if (heldBack()) return;
    const held = new Map(stored(last.key).map((row) => [row.hid, row]));
    // A row that has gone since is left out, and the server then says that the list changed.
    const order = last.order.flatMap((hid) => held.get(hid) ?? []);
    void save(last.key, order, last.hid, last);
  }

  function pressed(event: KeyboardEvent, key: string, row: T, of: number) {
    if (lift?.hid !== row.hid) return;
    if (event.key === "Escape") {
      event.preventDefault();
      const from = stored(key).findIndex((one) => one.hid === row.hid);
      setLift(null);
      setHeard(`${placeWords(name(row), from, of)} Put back.`);
      return;
    }
    const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (by === 0) return;
    event.preventDefault();
    const to = Math.max(0, Math.min(of - 1, lift.to + by));
    setLift({ ...lift, to });
    setHeard(placeWords(name(row), to, of));
  }

  /** Space, Enter and a screen reader press the handle, which lifts the row or puts it down. */
  function lifted(key: string, row: T, place: number, of: number) {
    if (lift?.hid === row.hid) {
      put(key, row, lift.to);
      return;
    }
    setAsking(null);
    setLift({ key, hid: row.hid, to: place });
    setHeard(
      `${placeWords(name(row), place, of)} Lifted. The arrows move it, Space puts it down, Escape puts it back.`,
    );
  }

  /** What a row dragged is over, of its own list: the row, and which half of it. */
  function over(event: PointerEvent<HTMLElement>, rows: readonly T[]): Drag["over"] {
    for (const row of rows) {
      const box = handles.current.get(row.hid)?.closest("tr")?.getBoundingClientRect();
      if (!box || event.clientY < box.top || event.clientY >= box.bottom) continue;
      return { hid: row.hid, above: event.clientY < box.top + box.height / 2 };
    }
    return null;
  }

  function dropped(key: string, row: T, rows: readonly T[]) {
    const at = drag?.over;
    setDrag(null);
    if (!at) return;
    const from = rows.findIndex((one) => one.hid === row.hid);
    const target = rows.findIndex((one) => one.hid === at.hid);
    const to = landing(from, target, at.above);
    if (to !== from) put(key, row, to);
  }

  function control(row: T, sorted: boolean): ReactNode {
    const list = listOf(row);
    const of = list?.rows.length ?? 0;
    if (!list || of < 2) return null;
    const { key, rows } = list;
    const place = rows.findIndex((one) => one.hid === row.hid);
    const who = name(row);
    if (asking === row.hid && !sorted) {
      return (
        <MoveToPlace
          who={who}
          of={of}
          onMove={(to) => put(key, row, to)}
          onClose={() => {
            setAsking(null);
            setLanded({ hid: row.hid });
          }}
        />
      );
    }
    const up = lift?.hid === row.hid;
    return (
      <span className="arrange">
        <button
          type="button"
          className="arrange-handle"
          disabled={sorted}
          aria-pressed={up}
          aria-label={`Move ${placeWords(who, place, of)} ${HOW}`}
          title="Drag to move"
          ref={(node) => {
            if (node) handles.current.set(row.hid, node);
            else handles.current.delete(row.hid);
          }}
          // A pointer's press begins a drag, and its click does nothing.
          onClick={(event) => {
            if (event.detail === 0) lifted(key, row, place, of);
          }}
          onKeyDown={(event) => pressed(event, key, row, of)}
          onBlur={() => {
            // Going to another window is not leaving the handle.
            if (lift && up && document.hasFocus()) put(key, row, lift.to);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || up) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setAsking(null);
            setDrag({ key, hid: row.hid, over: null });
          }}
          onPointerMove={(event) => {
            if (drag?.hid === row.hid) setDrag({ ...drag, over: over(event, rows) });
          }}
          onPointerUp={() => {
            if (drag?.hid === row.hid) dropped(key, row, rows);
          }}
          onPointerCancel={() => setDrag(null)}
        >
          <span aria-hidden="true">⠿</span>
        </button>
        <button
          type="button"
          disabled={sorted || place === 0}
          aria-label={`Move ${who} up`}
          title="Up"
          onClick={() => put(key, row, place - 1)}
        >
          <span aria-hidden="true">▲</span>
        </button>
        <button
          type="button"
          disabled={sorted || place === of - 1}
          aria-label={`Move ${who} down`}
          title="Down"
          onClick={() => put(key, row, place + 1)}
        >
          <span aria-hidden="true">▼</span>
        </button>
        <button
          type="button"
          disabled={sorted}
          aria-label={`Move ${who} to a place`}
          title="Move to place"
          onClick={() => {
            setLift(null);
            setAsking(row.hid);
          }}
        >
          <span aria-hidden="true">…</span>
        </button>
      </span>
    );
  }

  function className(row: T): string {
    const names = [];
    if (lift?.hid === row.hid || drag?.hid === row.hid) names.push("arrange-lifted t-selected");
    if (drag?.over?.hid === row.hid && drag.hid !== row.hid) {
      names.push(drag.over.above ? "arrange-above" : "arrange-below");
    }
    return names.join(" ");
  }

  const last = said?.undo;
  return {
    rows: placed.flatMap((list) => list.rows),
    control,
    className,
    notice: (sorting) => (
      <div data-testid="arrange-notice">
        <Problem
          error={action.error}
          onReload={() => {
            setReloading(readNow);
            reload();
          }}
        />
        <div className="live" role="status" aria-live="polite">
          {said && (
            <p className={NOTICE.ok} data-testid="arranged">
              {said.text}
              {last && (
                <>
                  {" "}
                  <button type="button" onClick={() => undo(last)}>
                    Undo
                  </button>
                </>
              )}
            </p>
          )}
        </div>
        <p className="visually-hidden" role="status" aria-live="polite" data-testid="arrange-heard">
          {heard}
        </p>
        {sorting.state !== null && placed.some((list) => list.rows.length > 1) && (
          <p className="actions">
            <button type="button" onClick={sorting.reset}>
              Back to its own order
            </button>
          </p>
        )}
      </div>
    ),
  };
}

/** The box for the number of a place, in the row's own cell. */
function MoveToPlace(props: {
  who: string;
  of: number;
  onMove: (to: number) => void;
  onClose: () => void;
}) {
  const { who, of, onMove, onClose } = props;
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState("");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const to = placeTyped(typed, of);
    if (to !== null) {
      onMove(to);
      return;
    }
    setWrong(`A place from 1 to ${of}.`);
    box.current?.focus();
  }

  return (
    <form
      className="arrange-place"
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <TextField
        label={`Place of ${who}, from 1 to ${of}`}
        name="place"
        value={typed}
        onChange={(next) => {
          setTyped(next);
          setWrong("");
        }}
        inputMode="numeric"
        maxLength={4}
        autoComplete="off"
        placeholder={`1 to ${of}`}
        inputRef={box}
        error={wrong || undefined}
      />
      <button type="submit">Move</button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
    </form>
  );
}
