import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError } from "../api/client";
import { NOTICE } from "./notice";
import { meanwhileSaid } from "./patch";
import { fieldErrors, saidAtBoxes } from "./problems";
import { titleOf, useSite } from "./product";

/** Whatever was thrown, as an ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError({
    status: 0,
    title: "Something went wrong",
    detail: error instanceof Error ? error.message : String(error),
  });
}

export interface Loaded<T> {
  data: T | undefined;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  /**
   * Read again in the background (P-183): `loading` stays as it is and what is on show
   * stays on show until the new answer comes, and a read that fails leaves it so.
   */
  refresh: () => void;
}

interface LoadState<T> {
  key: string;
  data: T | undefined;
  error: ApiError | null;
  loading: boolean;
}

/** What asks for something to be read again: how, and the refusal whose Reload asked for it. */
interface Turn {
  count: number;
  quiet: boolean;
  under: ApiError | null;
}

/** Whether two answers of the server hold the same values, whatever objects hold them. */
export function sameAnswer(one: unknown, other: unknown): boolean {
  if (Object.is(one, other)) return true;
  if (typeof one !== "object" || typeof other !== "object" || one === null || other === null) {
    return false;
  }
  if (Array.isArray(one) || Array.isArray(other)) {
    if (!Array.isArray(one) || !Array.isArray(other) || one.length !== other.length) return false;
    return one.every((value, index) => sameAnswer(value, other[index]));
  }
  const left = one as Record<string, unknown>;
  const right = other as Record<string, unknown>;
  const names = Object.keys(left);
  if (names.length !== Object.keys(right).length) return false;
  return names.every((name) => Object.hasOwn(right, name) && sameAnswer(left[name], right[name]));
}

/** Whether what is on show is whole and is what was read again. */
function keptAsIs<T>(was: LoadState<T>, key: string, data: T): boolean {
  return was.key === key && !was.loading && was.error === null && sameAnswer(was.data, data);
}

// 0.9.10: asking again for what a busy server did not answer (P-265). A server past its
// ceiling answers a read at once that it is busy, and to try again in a few seconds.
// Nothing asks again by itself. The page offers Try again under the refusal of a read,
// and pressing it asks again for every read on the page that was so refused, since one
// busy moment refuses several: the rows of a list and the lists of choices beside it.

const askers = new Set<() => void>();
// The refusals of reads, which are the ones that can be asked again from here: a refused
// change is sent again by the form that sent it.
const reads = new WeakSet<ApiError>();

/** Hear when the person asks again. Returns the means to stop hearing. */
export function hearAskAgain(asker: () => void): () => void {
  askers.add(asker);
  return () => {
    askers.delete(asker);
  };
}

/** Ask again for every read on the page that a busy server did not answer. */
export function askAgain(): void {
  for (const asker of [...askers]) asker();
}

/** Note the failure of a read, where it is a busy server's, as one to offer Try again under. */
export function noteRead(error: ApiError): void {
  if (error.busy) reads.add(error);
}

/** Whether a failure is that of a read a busy server did not answer, which `askAgain` asks again. */
export function canAskAgain(error: ApiError | null | undefined): boolean {
  return !!error && error.busy !== null && reads.has(error);
}

/**
 * Read something from the server, and again whenever `key` changes or `reload` is called.
 * What was read stays on show while the same key is being read again.
 */
export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [state, setState] = useState<LoadState<T>>({
    key,
    data: undefined,
    error: null,
    loading: true,
  });
  const [turn, setTurn] = useState<Turn>({ count: 0, quiet: false, under: null });
  const wanted = useMemo(() => ({ key, turn }), [key, turn]);
  const run = useEffectEvent(load);
  // What is on show, for a refresh to know whether there is anything to keep on show.
  const read = useRef<LoadState<T>>(state);
  useEffect(() => {
    read.current = state;
  }, [state]);

  useEffect(() => {
    const controller = new AbortController();
    const { key, turn } = wanted;
    const was = read.current;
    const quiet = turn.quiet && was.key === key && was.data !== undefined && !was.loading;
    if (!quiet) {
      setState((was) => ({
        key,
        data: was.key === key ? was.data : undefined,
        error: null,
        loading: true,
      }));
    }
    run(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        // Read again in the background and the same: what the page has is kept as it is,
        // so nothing that is made from it is made again (P-264).
        setState((was) =>
          quiet && keptAsIs(was, key, data) ? was : { key, data, error: null, loading: false },
        );
        if (turn.under && was.key === key) tellIfGone(turn.under, was.data, data);
      },
      (error: unknown) => {
        if (controller.signal.aborted || quiet) return;
        const failure = toApiError(error);
        noteRead(failure);
        setState((was) => ({ ...was, key, error: failure, loading: false }));
      },
    );
    return () => controller.abort();
  }, [wanted]);

  const reload = useCallback(() => {
    const under = pressedUnder;
    setTurn(({ count }) => ({ count: count + 1, quiet: false, under }));
  }, []);
  // 0.9.10: what a busy server did not answer is asked for again when the person says so,
  // with Try again under any such refusal on the page (P-265).
  useEffect(
    () =>
      hearAskAgain(() => {
        if (read.current.error?.busy) reload();
      }),
    [reload],
  );
  const refresh = useCallback(
    () => setTurn(({ count }) => ({ count: count + 1, quiet: true, under: null })),
    [],
  );
  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : null,
    loading: current ? state.loading : true,
    reload,
    refresh,
  };
}

/** What a page shows of a view that a person asked for: its answer, and what was refused. */
export interface Shown<T, V> {
  data: T | undefined;
  /** The view that the answer is of: where links under it lead by. */
  view: V;
  /** What the server said of each box, by its name. */
  atBox: Readonly<Record<string, string>>;
  /** What went wrong, where no box says it. */
  error: ApiError | null;
  loading: boolean;
}

/**
 * What a page shows of the view it reads. Where the server refuses what one of `boxes`
 * holds, as a filter, that box says so, and the answer before it stays on show, with the
 * view it is of. It is not of the view that was refused, so nothing says that it is (P-396).
 */
export function useShown<T, V>(loaded: Loaded<T>, view: V, boxes: readonly string[]): Shown<T, V> {
  const { data, error, loading } = loaded;
  const [last, setLast] = useState<{ data: T; view: V } | null>(null);
  // Remembered during the render that brought it, as a sorted table is (`useServerSort`).
  if (data !== undefined && data !== last?.data) setLast({ data, view });
  const said = saidAtBoxes(error, boxes);
  if (said === null) {
    return { data, view, atBox: fieldErrors(error, boxes).shown, error, loading };
  }
  const kept = data === undefined ? last : null;
  return {
    data: kept?.data ?? data,
    view: kept?.view ?? view,
    atBox: said,
    error: null,
    loading,
  };
}

/**
 * Read again when the person comes back to the tab, while `active` (P-183): a search on
 * show, a list a page read whole when it opened, the alert of renewals, or the version the
 * server runs. Nothing is asked while the tab is hidden, nor of what is not on show. 0.9.25:
 * the one way a page does it (P-374 (3)).
 */
export function useReloadOnReturn(reload: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    const back = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [active, reload]);
}

/**
 * Read something again whenever `changed` is another value than it was. What was read
 * stays on show meanwhile, so that a page does not go blank after every change made on it.
 */
export function useReloadOn(changed: string | number, reload: () => void): void {
  const seen = useRef(changed);
  useEffect(() => {
    if (seen.current === changed) return;
    seen.current = changed;
    reload();
  }, [changed, reload]);
}

/** What a field that finds a record by what is typed has asked the server for. */
export interface Asked {
  /** The text asked for, as typed. */
  asked: string;
  /** How many times the same text was asked for again: a reason to read it again. */
  again: number;
  /** Ask now, as Enter does, for what is typed. */
  askNow: () => void;
  /** Ask for nothing, as when a record was chosen and the box emptied. */
  forget: () => void;
}

/**
 * What a search field asks for once `text` is asked for: other text is a new search, the
 * same text is the same search asked again, and blank is no search, asked again or not.
 */
export function askedNext(
  was: { asked: string; again: number },
  text: string,
): { asked: string; again: number } {
  if (text.trim() === "" && was.asked.trim() === "") return was;
  // Text that differs, if only by a space at its end, is not the same text asked again:
  // the key of the search says whether it is another search.
  if (was.asked !== text) return { asked: text, again: was.again };
  return { asked: text, again: was.again + 1 };
}

/**
 * The text a search field asks for: what is typed, once the typing pauses for `pause`
 * milliseconds or Enter is pressed. Asking for the same text again, by Enter or by typing
 * it again, counts in `again`, which the field reads again on (P-183): the key of what
 * it reads is the same, so it would not be asked for otherwise.
 */
export function useAsked(typed: string, pause = 300): Asked {
  const [state, setState] = useState({ asked: "", again: 0 });
  const timer = useRef<number | undefined>(undefined);

  const ask = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setState((was) => askedNext(was, text));
  }, []);

  useEffect(() => {
    timer.current = window.setTimeout(() => ask(typed), pause);
    return () => window.clearTimeout(timer.current);
  }, [typed, pause, ask]);

  const askNow = useCallback(() => ask(typed), [ask, typed]);
  const forget = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setState((was) => ({ asked: "", again: was.again }));
  }, []);
  return {
    asked: state.asked,
    again: state.again,
    askNow,
    forget,
  };
}

/** What is heard of a change sent to the server through `useAction`. */
export type Heard = "sent" | "done" | "refused";

const hearers = new Set<(heard: Heard) => void>();

/**
 * Hear of every change sent from the page on show (P-182): that it was sent, and that it
 * was done or refused. "done" is told once the code that sent the change has had its
 * answer and said what it says of it, so that a hearer then finds that said. Returns
 * the means to stop hearing.
 */
export function hearChanges(hearer: (heard: Heard) => void): () => void {
  hearers.add(hearer);
  return () => {
    hearers.delete(hearer);
  };
}

function tell(heard: Heard): void {
  for (const hearer of [...hearers]) hearer(heard);
}

/** The record a change of one row of a table is sent with: its version and its HID. */
export interface Row {
  version: number;
  hid: string;
}

/** The version a page has of each row of a table, by its HID: none for a row not on show. */
export type Versions = (hid: string) => number | undefined;

export interface Action {
  busy: boolean;
  /** Whether the last change was taken, until the next is sent, or `clear`. */
  done: boolean;
  error: ApiError | null;
  /**
   * 0.9.27: of `error`, what stands in one row of a table, by its HID: the refusal of the row
   * the last change was sent for, or that a press of the row was not sent as another change
   * was under way. By null, what was said of a change sent for no row.
   */
  refusal: (row: string | null) => ApiError | null;
  /**
   * Run a change. Answers its value, or the refusal, which `error` holds too. `row` is the
   * record of a row of a table that the change is sent with, as the page had it at the press.
   * `others` are the other records that the change sends, each with `sendFor`. 0.9.33: and those
   * that the server changes with it and does not name in its answer, as the address that was
   * the primary one before (P-397).
   */
  run: <T>(
    change: () => Promise<T>,
    row?: Row,
    others?: readonly Row[],
  ) => Promise<{ ok: true; value: T } | { ok: false; error: ApiError }>;
  /**
   * 0.9.33: answer a press that is not sent, by a part that knows it first, as of a box whose
   * change before is out, or is `taken` and not read yet (P-397). `row` is its record, by its HID.
   */
  holdBack: (taken: boolean, row?: string) => void;
  clear: () => void;
}

// 0.9.24: a save whose answer was lost may have been stored, and then the version the page
// holds is old (P-366). 0.9.25: noted for the record, by its HID, with the version the page
// held, so that a stale refusal of any form of that record says so, until the page reads a
// newer version (P-377 (5)).
const lost = new Map<string, number>();
const afterLost = new WeakSet<ApiError>();

/** Whether a stale refusal came after a save of the same record whose answer was lost. */
export function staleAfterLost(error: ApiError | null): boolean {
  return error !== null && afterLost.has(error);
}

/** Whether a change got no answer: the server could not be reached. */
function unanswered(error: ApiError): boolean {
  return error.status === 0 && !error.aborted;
}

// 0.9.27: the version that the last change of each record sent from this page gave it, by its
// HID. The page holds an older one until it has read the record again (P-386).
const answered = new Map<string, number>();

/**
 * Note the version of each record that a change taken was answered with: the record itself, and
 * one that is a part of the answer, as the item that left is of a replacement. An answer that
 * names no record, as a setting's, is of the record the change was sent for.
 */
function noteAnswer(answer: unknown, sentFor: string | undefined): void {
  if (typeof answer !== "object" || answer === null) return;
  for (const part of [{ hid: sentFor, ...answer }, ...Object.values(answer)]) {
    const { hid, row_version: version } = (part ?? {}) as Record<string, unknown>;
    if (typeof hid === "string" && typeof version === "number") answered.set(hid, version);
  }
}

/** Whether a change of a record sent from this page was taken since the version given. */
function changedSince({ version, hid }: Partial<Row>): boolean {
  return version !== undefined && hid !== undefined && version < (answered.get(hid) ?? version);
}

// 0.9.27: the records that the changes under way are sent for, by their HIDs. Another form's
// change of one of them would be refused as someone else's (P-386).
const underWay = new Set<string>();

// 0.9.27: the stale refusals that Reload was pressed under (P-384).
const reloads = new WeakSet<ApiError>();

// 0.9.33: of a stale refusal of a row, its record, and how its table is told that it is gone.
const refusedRow = new WeakMap<ApiError, { hid: string; tell: (gone: ApiError) => void }>();

// The refusal whose Reload is being pressed: what is read again meanwhile is read for it.
let pressedUnder: ApiError | null = null;

/** Reload was pressed under a stale refusal: `read` asks for the record again. */
export function noteReload(error: ApiError, read: () => void = () => {}): void {
  reloads.add(error);
  pressedUnder = error;
  try {
    read();
  } finally {
    pressedUnder = null;
  }
}

/** Whether an answer of the server holds a record, itself or in a list within it. */
function holdsRecord(answer: unknown, hid: string): boolean {
  if (typeof answer !== "object" || answer === null) return false;
  if ((answer as { hid?: unknown }).hid === hid) return true;
  return Object.values(answer).some((part) => holdsRecord(part, hid));
}

/** Whether an answer is one page of a longer list. */
function isPart(answer: unknown): boolean {
  const { items, total } = (answer ?? {}) as { items?: unknown; total?: unknown };
  return Array.isArray(items) && typeof total === "number" && items.length < total;
}

// What a table is told of a row that Reload no longer finds, and what of it is not said, as the
// row may only be out of view.
const notFound = new WeakSet<ApiError>();
const unseen = new WeakSet<ApiError>();

/**
 * 0.9.33: a row that was refused as changed, and is gone once Reload has read its list again, was
 * removed by someone else. Its table says so, as it does of a row that a change finds gone:
 * the row went, and the form beneath it, without a word (P-397).
 */
function tellIfGone(error: ApiError, before: unknown, after: unknown): void {
  const refused = refusedRow.get(error);
  if (!refused || !holdsRecord(before, refused.hid) || holdsRecord(after, refused.hid)) return;
  refusedRow.delete(error);
  const gone = removedElsewhere();
  notFound.add(gone);
  if (isPart(after)) unseen.add(gone);
  refused.tell(gone);
}

/**
 * 0.9.33: whether a table is told of a row that went as Reload read its list again, and that may
 * only be out of view: the list is one page of many, or a part of the records. Nothing is said
 * of it, and the heading takes the keyboard that the row had (P-397).
 */
export function outOfView(error: ApiError | null): boolean {
  return error !== null && unseen.has(error);
}

// The answers of presses that were not sent, which offer Reload as a stale refusal does.
const unsent = new WeakSet<ApiError>();

/**
 * What a press made after Reload, before the newer record has come, is answered: the version
 * the page holds was refused as stale already, so nothing is sent. So is a press made before
 * the page has read the person's own last change of the record: it would be refused as someone
 * else's (P-386). The words stay once the newer record has come, as the change was not made.
 */
function notSent(): ApiError {
  const failure = new ApiError({
    status: 409,
    title: "Not sent: record still loading",
    detail: "Check it, then try again.",
  });
  unsent.add(failure);
  return failure;
}

/**
 * Whether a refusal offers Reload: a stale one, and a press not sent while the record was
 * being read again, as that reading may not come.
 */
export function offersReload(error: ApiError): boolean {
  return error.stale || unsent.has(error);
}

// 0.9.27: the answers of presses made while another change of their action or record was under way.
const tooSoon = new WeakSet<ApiError>();

/**
 * What a press made while another change of its action, or of its record, is under way is
 * answered (P-386).
 */
function waitsForAnother(): ApiError {
  const failure = new ApiError({
    status: 409,
    title: "Not sent: another change is under way",
    detail: "Try again.",
  });
  tooSoon.add(failure);
  return failure;
}

/** Whether a change was not sent at all: nobody has refused what is in it (P-386, P-401). */
export function neverSent(error: ApiError): boolean {
  return unsent.has(error) || tooSoon.has(error);
}

// What an action of a table has seen after a change sent for no row.
const NO_ROW = { row: null, version: undefined };

// 0.9.27: the record a change that sends several was refused for (review of round 3, pages-1).
const refusedFor = new WeakMap<ApiError, Row>();

/**
 * Send one request of a change that sends several records, as Up and Down send each value
 * whose place number changes, and name the record it sends. A stale refusal is then kept for
 * that record, not for the row pressed, which may not be among them.
 */
export async function sendFor<T>(record: Row, request: () => Promise<T>): Promise<T> {
  try {
    const value = await request();
    noteAnswer(value, record.hid);
    return value;
  } catch (thrown) {
    const failure = toApiError(thrown);
    refusedFor.set(failure, record);
    throw failure;
  }
}

// 0.9.27: the refusals told to a table, of a row whose record someone else removed meanwhile.
const removals = new WeakSet<ApiError>();

/** 0.9.33: what a table is told of a row that is found gone when it is read again (P-397). */
export function removedElsewhere(): ApiError {
  const failure = new ApiError({ status: 404, title: "Not found" });
  removals.add(failure);
  return failure;
}

/**
 * 0.9.27: whether a refusal is of a row of a table whose record someone else removed
 * meanwhile: a change of the row answered not found, by an action given the means to tell
 * its table. The table says so above its rows, as a warning (P-386).
 */
export function removedMeanwhile(error: ApiError | null): boolean {
  return error !== null && removals.has(error) && !error.removal;
}

/**
 * 0.9.27: whether it is of a removal, where the row was removed already: what was asked for is
 * so, and the table says it as done, in green (P-386).
 */
export function alreadyRemoved(error: ApiError | null): boolean {
  return error !== null && removals.has(error) && error.removal;
}

/** What a table says of a row that someone else removed meanwhile. */
export interface Removed {
  /** The refusal of the change of that row, said above the table: null for none. */
  error: ApiError | null;
  /** Given to each `useAction` of the table's rows, which tells it of such a refusal. */
  heard: (error: ApiError) => void;
}

/**
 * 0.9.27, the owner's answers of 2026-12-18: a change of a row whose record someone else
 * removed meanwhile, by a button of the row, a form beneath it or a box in it, says "Not
 * saved: someone else removed it." above its table, in orange, and a removal of one that is
 * gone "Already removed.", in green. The table reads its rows again, so that the row goes,
 * and a form beneath it (P-386). The next change sent from the page takes the words away, as
 * it does the words of a change done.
 *
 * 0.9.33: `whole` is false for a table of a part of the records, as one that a filter narrows
 * or that leaves out those that ended. A row that is not in it once Reload has read it again
 * may still be there, and nothing says that someone else removed it (P-397).
 */
export function useRemoved(reload: () => void, whole = true): Removed {
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(
    () =>
      hearChanges((heard) => {
        if (heard === "sent") setError(null);
      }),
    [],
  );
  const heard = useCallback(
    (failure: ApiError) => {
      if (!whole && notFound.has(failure)) unseen.add(failure);
      setError(failure);
      if (!unseen.has(failure)) reload();
    },
    [reload, whole],
  );
  return { error, heard };
}

/**
 * 0.9.27: whether a failure is said as a warning, in orange, and not as an error, in red
 * (P-387 (2)). A warning is something to act on where nothing typed is wrong: a stale
 * refusal, a press not sent, a busy server, a change that waited for another to be stored
 * or a proxy's 429, which ask to wait, and a row that someone else removed meanwhile (P-386).
 * A press made while another change was under way is one not sent.
 * A value refused, the server out of reach and a fault of the server are errors.
 */
export function warns(error: ApiError): boolean {
  return (
    offersReload(error) ||
    tooSoon.has(error) ||
    error.busy !== null ||
    error.waited ||
    error.status === 429 ||
    removedMeanwhile(error)
  );
}

/**
 * The classes of the notice of a failure: a warning or an error (P-387 (2)). A removal of what
 * was removed already is no failure: it is done.
 */
export function noticeClass(error: ApiError): string {
  if (alreadyRemoved(error)) return NOTICE.ok;
  return warns(error) ? NOTICE.warn : NOTICE.error;
}

/**
 * Track one change being sent to the server: whether it is under way, and how it failed.
 *
 * 0.9.24: `version` is that of the record the change is sent with, as the page has it. A
 * newer one, read again whatever asked for it, takes away a stale refusal: there is nothing
 * to reload (P-366). One that comes while a change is under way comes before its answer,
 * which may still be stale. 0.9.25: it takes away "could not be reached" too, and `hid`
 * names the record, so that a stale refusal after a save of it whose answer was lost says
 * so in every form of it (P-374 (1), P-377 (5)).
 *
 * 0.9.27: once Reload is pressed under a stale refusal, a change is not sent at the version
 * that was refused until a newer one comes: the page says so instead (P-384).
 *
 * 0.9.27: one action that the rows of a table share is given `versions` in place of one
 * version, and each change the row it is sent with, `run(change, { version, hid })`. Every
 * rule above then holds for the row of the last change, whose refusal `refusal` gives the
 * row (P-386 (2)).
 *
 * 0.9.27: a change that sends several records names each with `sendFor`. Its stale refusal
 * is kept for the record refused, so that a press of the same row after Reload is not sent
 * until the page holds that record newer, and then is (review of round 3, pages-1).
 *
 * 0.9.27: a change taken gives the version of the record it answers. Until the page has read
 * that version, or a newer one, the next change of that record from any form of the page is
 * sent only at the version answered, by a form that holds it, as a form of details and the
 * priority box do. Any other is not sent, and the page says so: the server would refuse it as
 * someone else's change, which it is not (P-386).
 *
 * 0.9.27: an action of the rows of a table is given `removed`, from `useRemoved` of its
 * table. A change it sends that the server answers not found is told there, and kept in no
 * row: someone else removed the record meanwhile (P-386).
 *
 * 0.9.27, the owner's answer of 2026-12-18: one change at a time. A press made while another
 * change of the action is under way is not sent, and the row pressed says so: "Not sent:
 * another change is under way. Try again." The words stay until the next press. Where the
 * change under way was of that very record, they go with its answer, which the row then
 * shows. An action of boxes that are pressed several at once is given `several` (P-386). The
 * same words answer a press of any form of the page while a change of the same record is under
 * way from another: the version it holds is about to be old by the person's own change.
 */
export function useAction(
  version?: number | Versions,
  hid?: string,
  removed?: (error: ApiError) => void,
  several = false,
): Action {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const own = typeof version === "function" ? undefined : version;
  // The version last seen of the record, and of a table the row it is of, which a press of
  // that row gives with the version it was pressed at.
  const [seen, setSeen] = useState<{ row: string | null; version: number | undefined }>({
    row: null,
    version: own,
  });
  const { row } = seen;
  const now = typeof version === "function" ? (row === null ? undefined : version(row)) : own;
  if (now !== seen.version) {
    setSeen({ row, version: now });
    if (error?.stale || (error && unanswered(error))) setError(null);
  }
  // The record as the page has it, for a change sent from it.
  const record = useRef<{ version: number | undefined; hid: string | undefined }>({
    version: own,
    hid,
  });
  // The versions the page has of the rows of a table, as it has them now, and what the table
  // is told of a row removed meanwhile.
  const rows = useRef(typeof version === "function" ? version : undefined);
  const gone = useRef(removed);
  useEffect(() => {
    record.current = { version: own, hid };
    rows.current = typeof version === "function" ? version : undefined;
    gone.current = removed;
  });
  // The last stale refusal, the version it refused, the record of that version, and the
  // record whose press sent it.
  const refused = useRef<{
    error: ApiError;
    at: number;
    whose: string | undefined;
    pressed: string | undefined;
  } | null>(null);
  const send = useCallback<Action["run"]>(async (change, of, others = []) => {
    const { version: at, hid: whose } = of ?? record.current;
    setSeen((was) => (of ? { row: of.hid, version: of.version } : was.row === null ? was : NO_ROW));
    const was = refused.current;
    // The version the page holds of the record refused, where this press sends it again: the
    // record pressed, or another that a press of the same row sent and was refused for.
    const holds = !was
      ? undefined
      : was.whose === whose
        ? at
        : was.pressed === whose && was.whose !== undefined
          ? rows.current?.(was.whose)
          : undefined;
    const reloading = was && holds === was.at && reloads.has(was.error);
    if (reloading || [{ version: at, hid: whose }, ...others].some(changedSince)) {
      const failure = notSent();
      setError(failure);
      // As for a change refused: the page does not say done and refused at once (P-182).
      tell("sent");
      tell("refused");
      return { ok: false, error: failure };
    }
    setBusy(true);
    setDone(false);
    setError(null);
    tell("sent");
    try {
      const value = await change();
      noteAnswer(value, whose);
      // Each of the others is newer now too, by one version at the least. 0.9.34: but for one
      // that the answer names, as the rows of an order do: its version is the one answered,
      // which stays where nothing of the row changed (P-400).
      for (const one of others) {
        if (!changedSince(one) && !holdsRecord(value, one.hid)) {
          answered.set(one.hid, one.version + 1);
        }
      }
      // After the sender has gone on from its answer, and set what the page says of it.
      window.setTimeout(() => tell("done"), 0);
      setDone(true);
      return { ok: true, value };
    } catch (thrown) {
      const failure = toApiError(thrown);
      // 0.9.27: the record of a row that someone else removed meanwhile is said by its table,
      // which reads its rows again, and not in the row, which goes (P-386).
      if (failure.status === 404 && gone.current) {
        removals.add(failure);
        gone.current(failure);
        tell("refused");
        return { ok: false, error: failure };
      }
      // A change that sends several records names the one refused (sendFor).
      const named = refusedFor.get(failure);
      const stale = named ? { at: named.version, whose: named.hid } : { at, whose };
      if (failure.stale && stale.at !== undefined) {
        refused.current = { error: failure, at: stale.at, whose: stale.whose, pressed: whose };
        if (gone.current && whose !== undefined && stale.whose === whose) {
          refusedRow.set(failure, { hid: whose, tell: gone.current });
        }
      }
      // 0.9.34: the others are lost, or late, with it: an order names every row so (P-400).
      for (const { hid, version } of [{ version: at, hid: whose }, ...others]) {
        if (hid === undefined || version === undefined) continue;
        const was = lost.get(hid);
        if (unanswered(failure)) lost.set(hid, Math.max(version, was ?? version));
        else if (failure.stale && was !== undefined && was >= version) afterLost.add(failure);
      }
      setError(failure);
      tell("refused");
      return { ok: false, error: failure };
    } finally {
      setBusy(false);
    }
  }, []);
  // Whether a change is under way, and the press that was not sent for it, with its record.
  const out = useRef(false);
  const [early, setEarly] = useState<{ of: string | null; error: ApiError } | null>(null);
  const run = useCallback<Action["run"]>(
    async (change, of, others = []) => {
      const whose = (of ?? record.current).hid ?? null;
      const sent = [whose, ...others.map((one) => one.hid)].filter((one) => one !== null);
      if ((out.current && !several) || sent.some((one) => underWay.has(one))) {
        const failure = waitsForAnother();
        setEarly({ of: whose, error: failure });
        return { ok: false, error: failure };
      }
      out.current = true;
      for (const one of sent) underWay.add(one);
      setEarly(null);
      try {
        return await send(change, of, others);
      } finally {
        out.current = false;
        for (const one of sent) underWay.delete(one);
        setEarly((was) => (was?.of === whose ? null : was));
      }
    },
    [send, several],
  );
  const clear = useCallback(() => {
    setDone(false);
    setError(null);
    setEarly(null);
  }, []);
  const holdBack = useCallback((taken: boolean, row?: string) => {
    setEarly({ of: row ?? null, error: taken ? notSent() : waitsForAnother() });
    if (!taken) return;
    tell("sent");
    tell("refused");
  }, []);
  const refusal = (hid: string | null) =>
    early?.of === hid ? early.error : row === hid ? error : null;
  return { busy, done, error: early?.error ?? error, refusal, run, holdBack, clear };
}

/**
 * 0.9.25: a value that a form written by hand holds of its record, as a form of details
 * holds each of its fields (P-374 (1)). It starts as the record has it, and follows the
 * record each time the page reads it again, until the person changes it: what they chose
 * then stays. `undo` takes the record's value again.
 *
 * 0.9.27: where the record read again has another value than the one kept, the fourth part
 * says so beneath the field, as a form of details does: "Changed, now “…”. Save replaces
 * it.", while the value kept is not the record's. `shown` is what the record has
 * now, as the page shows it: a label, never an HID (P-384).
 *
 * 0.9.27: `took`, the fifth part, is for a form that gives the record as its own change was
 * answered, before the page has read it: the value sent is now the record's, and what was
 * typed since it was sent stays (P-386).
 */
export function useHeld<T>(
  stored: T,
  shown = "",
): [T, (value: T) => void, () => void, string, (sent: T, taken: T) => void] {
  const [held, setHeld] = useState({ taken: stored, value: stored, meanwhile: false });
  let now = held;
  if (!Object.is(held.taken, stored)) {
    const kept = !Object.is(held.value, held.taken);
    const value = kept ? held.value : stored;
    now = { taken: stored, value, meanwhile: kept && !Object.is(value, stored) };
    setHeld(now);
  }
  const hold = useCallback((value: T) => setHeld((was) => ({ ...was, value })), []);
  const undo = useCallback(
    () => setHeld((was) => ({ ...was, value: was.taken, meanwhile: false })),
    [],
  );
  const took = useCallback(
    (sent: T, taken: T) =>
      setHeld(({ value }) => ({
        taken,
        value: Object.is(value, sent) ? taken : value,
        meanwhile: false,
      })),
    [],
  );
  const replaces = now.meanwhile && !Object.is(now.value, now.taken);
  return [now.value, hold, undo, replaces ? meanwhileSaid(shown) : "", took];
}

/**
 * 0.9.35: a value of the record as the server has it: the one it took last from a form that
 * stays open, until the page has read the record again (P-406). What was saved is not asked
 * about meanwhile.
 */
export function useTaken<T>(stored: T): [T, (taken: T) => void] {
  const [now, setNow] = useState({ stored, value: stored });
  if (!Object.is(now.stored, stored)) setNow({ stored, value: stored });
  const take = useCallback((value: T) => setNow((was) => ({ ...was, value })), []);
  return [now.value, take];
}

/** Name the page in the browser's title bar, with the name the site gives the product. */
export function useTitle(title: string): void {
  const { productName } = useSite();
  useEffect(() => {
    document.title = titleOf(title, productName);
  }, [title, productName]);
}

/**
 * 0.9.5: what a picker found is brought into the window when it arrives for the box being
 * typed in, so that the buttons that stay at the foot of the window do not cover it
 * (P-190): only as far as it needs, and the padding of the page keeps it above them.
 * `found` is the answer, a new one each time one arrives.
 */
export function useFoundInView(
  list: RefObject<HTMLElement | null>,
  box: RefObject<HTMLElement | null>,
  found: unknown,
): void {
  useEffect(() => {
    if (found === undefined || found === null) return;
    if (!list.current || !box.current || document.activeElement !== box.current) return;
    list.current.scrollIntoView({ block: "nearest" });
  }, [list, box, found]);
}
