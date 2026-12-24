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
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  type Arranged,
  edgeScroll,
  landing,
  movedTo,
  newest,
  pastTies,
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
  /**
   * Whether rows share a number on purpose, as contacts do. A row then goes past those that
   * share one in one step, so that they go on sharing it.
   */
  shares?: boolean;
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

/**
 * What Undo sends: the rows as they stood, with the numbers they had, at the versions that the
 * move was answered with. A list that somebody else changed since is refused, whatever the
 * page has read meanwhile.
 */
interface Undo {
  key: string;
  hid: string;
  rows: SentRow[];
}

/** A move that is sent, or that waits for the one before it. */
interface Move<T> {
  key: string;
  /** The row that was moved. */
  hid: string;
  order: readonly T[];
  /** The list as it stood, for Undo. */
  was: readonly T[];
  /** What an Undo sends as it is. */
  undo?: Undo;
}

interface Lift {
  key: string;
  hid: string;
  to: number;
}

/** A row that is dragged, and the place it would land at: null before it has moved. */
interface Drag {
  key: string;
  hid: string;
  to: number | null;
}

/** How far a pointer moves before its press is a drag, in pixels. */
const A_DRAG = 3;
const HOW = "Space lifts it, then the arrows move it.";

export function useArrange<T extends Arranged>(options: ArrangeOptions<T>): Arrangement<T> {
  const { lists, name, number, shares = false, send, reload } = options;
  const action = useAction();
  const [answers, setAnswers] = useState<Readonly<Record<string, readonly T[]>>>({});
  // The new orders while they are sent or wait: on show at once, and gone with a refusal.
  const [wanted, setWanted] = useState<Readonly<Record<string, readonly T[]>>>({});
  // The moves that wait for the one that is out. Those of one list go as one.
  const queue = useRef<Move<T>[]>([]);
  const working = useRef(false);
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
  // Of the last move refused, the rows as the page had them, or null for an Undo, which goes at
  // versions of its own.
  const refusedOn = useRef<string | null>(null);
  const latest = useRef(readNow);
  useEffect(() => {
    latest.current = readNow;
  });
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
  // Where the pointer of the drag began and is, and whether it has gone far enough to be one.
  const pointer = useRef({ start: 0, y: 0, moved: false });
  const scrolled = useEffectEvent(() => {
    if (!drag || !pointer.current.moved) return;
    const boxes = shown(drag.key).flatMap((row) => boxOf(row) ?? []);
    const by = edgeScroll(pointer.current.y, window.innerHeight);
    // No further than the end of the list that the row is in.
    const more =
      by < 0 ? (boxes[0]?.top ?? 0) < 0 : (boxes.at(-1)?.bottom ?? 0) > window.innerHeight;
    if (by === 0 || !more) return;
    window.scrollBy({ top: by, behavior: "instant" });
    setDrag({ ...drag, to: aimed(drag) });
  });
  useEffect(() => {
    if (!dragging) return;
    const stop = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setDrag(null);
    };
    let frame = requestAnimationFrame(function step() {
      scrolled();
      frame = requestAnimationFrame(step);
    });
    window.addEventListener("keydown", stop);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", stop);
    };
  }, [dragging]);

  /** A list as it is stored, as far as the page knows. */
  const stored = (key: string): T[] =>
    newest(lists.find((list) => list.key === key)?.rows ?? [], answers[key]);

  /** A list as it is to be: with the moves that are sent or wait. */
  const settled = (key: string): T[] => [...(wanted[key] ?? stored(key))];

  /** A list as it is shown: with a row that is lifted in its place too. */
  function shown(key: string): T[] {
    const rows = settled(key);
    const from = lift?.key === key ? rows.findIndex((row) => row.hid === lift.hid) : -1;
    return lift && from >= 0 ? movedTo(rows, from, lift.to) : rows;
  }

  const placed = lists.map((list) => ({ key: list.key, rows: shown(list.key) }));
  const listOf = (row: T) => placed.find((list) => list.rows.some((one) => one.hid === row.hid));

  /** Where a row goes that is put at `to` of the rows given: past those that share a number. */
  function goes(key: string, rows: readonly T[], from: number, to: number): number {
    if (!shares) return to;
    // Two share one as the server has it: next to each other, and standing as they stood.
    const stood = new Map(stored(key).map((row, place) => [row.hid, place]));
    const tied = (above: T, below: T) =>
      number(above) === number(below) && (stood.get(above.hid) ?? 0) < (stood.get(below.hid) ?? 0);
    return pastTies(rows, from, to, tied);
  }

  /** Send the moves, one after another, and say where the last row moved now stands. */
  async function work() {
    working.current = true;
    const stood = new Map<string, readonly T[]>();
    const versions = new Map<string, number>();
    for (let move = queue.current.shift(); move; move = queue.current.shift()) {
      const { key, hid, order, was, undo } = move;
      if (!stood.has(key)) stood.set(key, was);
      // The versions that the move before was answered with, where it was of the same rows.
      const rows =
        undo?.rows ??
        sentRows(
          order.map((row) => ({ ...row, row_version: versions.get(row.hid) ?? row.row_version })),
        );
      const result = await action.run(
        () => send(key, rows),
        undefined,
        rows.map((row) => ({ hid: row.hid, version: row.row_version })),
      );
      if (!result.ok) {
        refusedOn.current = undo ? null : latest.current;
        queue.current = [];
        break;
      }
      const answer = result.value;
      for (const row of answer) versions.set(row.hid, row.row_version);
      setAnswers((held) => ({ ...held, [key]: answer }));
      if (queue.current.length > 0) continue;
      const row = answer.find((one) => one.hid === hid);
      const where = row ? placeWords(name(row), answer.indexOf(row), answer.length) : "";
      const before = stood.get(key) ?? [];
      const back = before.map((one) => ({
        hid: one.hid,
        row_version: versions.get(one.hid) ?? one.row_version,
      }));
      setSaid(
        undo
          ? { text: `${where} Put back.`, undo: null }
          : {
              text: `${where} Saved.`,
              undo: { key, hid, rows: sentRows(back, before.map(number)) },
            },
      );
      reload();
    }
    working.current = false;
    setWanted({});
    setLanded((at) => at && { ...at });
  }

  /** Show a move at once, and send it, or let it wait for the one that is out. */
  function ask(move: Move<T>) {
    // The page is reading the list that a move was refused for: this one would be refused too.
    if (!working.current && reloading !== null && reloading === readNow) {
      action.holdBack(true);
      return;
    }
    setWanted((orders) => ({ ...orders, [move.key]: move.order }));
    // A move of the same list that waits is a part of this one: they are one order.
    const waits = queue.current.find((one) => one.key === move.key);
    if (waits) Object.assign(waits, { hid: move.hid, order: move.order });
    else queue.current.push(move);
    if (!working.current) void work();
  }

  /** Put a row at a place of its list, counted from 0. Where it stands, nothing is sent. */
  function put(key: string, row: T, to: number) {
    const rows = settled(key);
    const from = rows.findIndex((one) => one.hid === row.hid);
    setLift(null);
    setDrag(null);
    setAsking(null);
    setLanded({ hid: row.hid });
    if (from < 0) return;
    const at = goes(key, rows, from, to);
    if (at === from) {
      setHeard(`${placeWords(name(row), from, rows.length)} Not moved.`);
      return;
    }
    setHeard("");
    ask({ key, hid: row.hid, order: movedTo(rows, from, at), was: stored(key) });
  }

  function putBack(undo: Undo) {
    const { key, hid, rows } = undo;
    const held = new Map(stored(key).map((row) => [row.hid, row]));
    setLanded({ hid });
    ask({ key, hid, order: rows.flatMap((row) => held.get(row.hid) ?? []), was: [], undo });
  }

  function pressed(event: KeyboardEvent, key: string, row: T, of: number) {
    if (lift?.hid !== row.hid) return;
    if (event.key === "Escape") {
      event.preventDefault();
      const from = settled(key).findIndex((one) => one.hid === row.hid);
      setLift(null);
      setHeard(`${placeWords(name(row), from, of)} Put back.`);
      return;
    }
    const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (by === 0) return;
    event.preventDefault();
    const to = goes(key, shown(key), lift.to, Math.max(0, Math.min(of - 1, lift.to + by)));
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

  /** Where a row stands in the window. */
  function boxOf(row: T): DOMRect | undefined {
    return handles.current.get(row.hid)?.closest("tr")?.getBoundingClientRect();
  }

  /** The place where the row that is dragged lands, from where the pointer is now. */
  function aimed({ key, hid }: Drag): number {
    const rows = settled(key);
    const from = rows.findIndex((row) => row.hid === hid);
    const middles = rows
      .filter((row) => row.hid !== hid)
      .flatMap((row) => {
        const box = boxOf(row);
        return box ? [box.top + box.height / 2] : [];
      });
    return goes(key, rows, from, landing(middles, pointer.current.y));
  }

  /** The pointer of a drag is somewhere else. Answers whether it is a drag, and no press. */
  function pointed(event: PointerEvent): boolean {
    const at = pointer.current;
    at.y = event.clientY;
    at.moved ||= Math.abs(at.y - at.start) >= A_DRAG;
    return at.moved;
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
            pointer.current = { start: event.clientY, y: event.clientY, moved: false };
            setAsking(null);
            setDrag({ key, hid: row.hid, to: null });
          }}
          onPointerMove={(event) => {
            if (drag?.hid === row.hid && pointed(event)) setDrag({ ...drag, to: aimed(drag) });
          }}
          // The place of the release, and not the one last drawn: a quick drag is ahead of it.
          onPointerUp={(event) => {
            if (drag?.hid !== row.hid) return;
            if (pointed(event)) put(key, row, aimed(drag));
            else setDrag(null);
          }}
          onPointerCancel={() => setDrag(null)}
          onLostPointerCapture={() => setDrag(null)}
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
    // The line where the row that is dragged goes: over the row that is there, or under it.
    if (drag && drag.to !== null) {
      const rows = settled(drag.key);
      const from = rows.findIndex((one) => one.hid === drag.hid);
      if (drag.to !== from && rows[drag.to]?.hid === row.hid) {
        names.push(drag.to < from ? "arrange-above" : "arrange-below");
      }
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
            setReloading(refusedOn.current);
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
                  <button type="button" onClick={() => putBack(last)}>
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
