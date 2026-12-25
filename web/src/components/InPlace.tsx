// A value changed where it stands (P-401): a text, or a value from a list. It is saved on Enter
// and on leaving the box, with Undo, by the same change that the form of its record sends.
// Escape puts back what was there. Leaving never chooses for the person, and a refusal stays at
// the box with what was typed: the way to another page waits until the box is saved.

import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ApiError } from "../api/client";
import { plural } from "../lib/format";
import {
  type Action,
  hearChanges,
  neverSent,
  useAction,
  useAsked,
  useHeld,
  useLoad,
  useReloadOn,
} from "../lib/hooks";
import { matching, namedInFull, type Offer, offered } from "../lib/inPlace";
import { keyboardLost } from "../lib/keyboard";
import { stayHere } from "../lib/leaving";
import type { Option } from "../lib/patch";
import { afterPress } from "../lib/press";
import { fieldErrors } from "../lib/problems";
import { SEARCHING } from "../lib/words";
import { HintText } from "./Field";
import { PageWaits, useAskedFirst } from "./Leaving";
import type { Found } from "./PickField";
import { Problem } from "./Problem";

/** What a record has from a level above where it has no value of its own. */
interface Inherited {
  value: string;
  /** Where it comes from: "Site-2", "its model". */
  from: string;
}

interface InPlaceProps {
  /** What it is, and of what: "Notes of Site-2". */
  label: string;
  /** The field of the change, by which a refusal names it. */
  name: string;
  /** The record's own value, or blank where it has none. */
  value: string;
  inherited?: Inherited | undefined;
  record: { hid: string; row_version: number };
  /** Send the change: null clears the field. Answers the record as it then is. */
  save: (value: string | null, version: number) => Promise<{ row_version: number }>;
  /** Read the record again, once the value is saved and on Reload. */
  reload: () => void;
  /** What to know before it is changed, said in its box. */
  hint?: string;
  /**
   * How the value in force reads, with where it comes from, where it is more than a text: a
   * link to the record, which a press then follows. The button alone opens the box.
   */
  children?: ReactNode;
}

const LEAVES = "Escape puts it back.";
/** How far a press on the text moves before it selects a part of it, in pixels. */
const A_SELECTION = 4;
const NOT_CHOSEN = "Not saved: choose a value from the list, or press Escape.";

/** What both kinds of box share: the value as it is stored, its save, its Undo and its words. */
function useInPlace({ value, record, save, reload }: InPlaceProps) {
  // The value as a change made here left it, until the page has read that.
  const [took, setTook] = useState({ value, version: record.row_version });
  const ahead = took.version > record.row_version;
  const stored = ahead ? took.value : value;
  const version = ahead ? took.version : record.row_version;
  const [open, setOpen] = useState(false);
  // What was done, and the value that Undo puts back over the version the save was answered
  // with: a record that somebody else changed since is refused, whatever the page has read.
  const [said, setSaid] = useState<{ text: string; undo: Undo | null } | null>(null);
  const action = useAction(version, record.hid);
  const button = useRef<HTMLButtonElement>(null);
  // Set where Enter, Escape or Undo closes the box, or takes a button away: the value takes
  // the keyboard. Whoever leaves the box has it elsewhere.
  const [landed, setLanded] = useState({ count: 0 });
  // Who waits for the change that was under way: until it is refused, or the record read again.
  // Told once that change has ended, which is a moment after it is heard to be refused.
  const waiters = useRef<Array<() => void>>([]);
  function told() {
    const waiting = waiters.current.splice(0);
    window.setTimeout(() => {
      for (const tell of waiting) tell();
    });
  }
  const heard = useEffectEvent(told);
  useEffect(
    () =>
      hearChanges((what) => {
        if (what === "sent") setSaid(null);
        if (what === "refused") heard();
      }),
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: told at each newer version.
  useEffect(() => told, [version]);
  useEffect(() => {
    if (landed.count > 0 && keyboardLost()) button.current?.focus({ preventScroll: true });
  }, [landed]);

  function close(byKey: boolean) {
    setOpen(false);
    action.clear();
    stayHere();
    if (byKey) setLanded(({ count }) => ({ count: count + 1 }));
  }

  // Whether the last value was not sent, as another change was under way: it is sent again as
  // the box is left again, where one that was refused is not.
  const unsent = useRef(false);

  /** Send a value, at the version given. Answers whether it is stored. */
  async function sent(next: string, at: number, left: boolean, undoing: boolean) {
    const was = stored;
    const result = await action.run(() => save(next === "" ? null : next, at), {
      version: at,
      hid: record.hid,
    });
    unsent.current = !result.ok && neverSent(result.error);
    if (!result.ok) return false;
    const { row_version } = result.value;
    setTook({ value: next, version: row_version });
    setOpen(false);
    setSaid(
      undoing
        ? { text: "Put back.", undo: null }
        : { text: "Saved.", undo: { value: was, version: row_version } },
    );
    if (!left) setLanded(({ count }) => ({ count: count + 1 }));
    stayHere();
    reload();
    return true;
  }

  // The save that is out: a page that waits for the box waits for it.
  const out = useRef<Promise<boolean> | null>(null);
  function once(job: Promise<boolean>): Promise<boolean> {
    out.current = job;
    return job.finally(() => {
      out.current = null;
    });
  }
  const store = (next: string, left = false) => once(sent(next, version, left, false));
  const putBack = ({ value, version }: Undo) => once(sent(value, version, false, true));

  /** Wait for the change that kept this one from being sent. */
  const other = () => new Promise<void>((tell) => waiters.current.push(tell));

  return {
    stored,
    ahead,
    open,
    setOpen,
    said,
    action,
    button,
    close,
    store,
    putBack,
    out,
    unsent,
    other,
  };
}

/** What Undo sends: the value that was there, at the version that the save was answered with. */
interface Undo {
  value: string;
  version: number;
}

type InPlace = ReturnType<typeof useInPlace>;

/**
 * Save the box as its page goes. A value that was not sent, as another change was under way, is
 * sent once that is done: nobody has refused it.
 */
function useSettled(at: InPlace, save: () => Promise<boolean>): () => Promise<boolean> {
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  return async () => {
    for (;;) {
      at.unsent.current = false;
      if (await latest.current()) return true;
      if (!at.unsent.current) return false;
      await at.other();
    }
  };
}

/**
 * Hear that the box is left: not where the keyboard stays in it, or goes to a button that
 * belongs to it, as Reload, nor where another window is gone to. Left by a pointer, it is heard once the press is over: the box that closes moves
 * what is beneath it, and the press would be lost.
 */
function useLeft(leave: () => void): (event: FocusEvent<HTMLElement>) => void {
  const latest = useRef(leave);
  useEffect(() => {
    latest.current = leave;
  });
  return ({ currentTarget: box, relatedTarget }) => {
    if (box.contains(relatedTarget) || !document.hasFocus()) return;
    afterPress(() => {
      if (box.isConnected && !box.contains(document.activeElement)) latest.current();
    });
  };
}

/**
 * The value as it reads, with the button that opens its box. A press on the text opens it too,
 * and a part of the text is selected and copied as any text.
 */
function Closed({
  at,
  props,
  text,
}: {
  at: InPlace;
  props: InPlaceProps;
  /** The value as it is shown, or blank where there is none. */
  text: string;
}) {
  const { label, name, inherited } = props;
  // Until the page has read the value just saved, that is shown, and not what was there.
  const children = at.ahead ? undefined : props.children;
  const from = at.stored === "" && !children ? inherited : undefined;
  const shown = from ? from.value : text;
  const began = useRef({ x: 0, y: 0 });
  return (
    <span className={from ? "in-place inherited" : "in-place"} data-testid={`in-place-${name}`}>
      {children ? (
        children
      ) : shown ? (
        // The button beside it does the same for the keyboard and for a screen reader.
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer's shorter way.
        // biome-ignore lint/a11y/useKeyWithClickEvents: the button has the keys.
        <span
          className="in-place-text"
          onMouseDown={(event) => {
            began.current = { x: event.clientX, y: event.clientY };
          }}
          onClick={({ clientX, clientY, shiftKey }) => {
            // A press that moved, or one with Shift, selects a part of the text.
            const { x, y } = began.current;
            if (!shiftKey && Math.hypot(clientX - x, clientY - y) < A_SELECTION) at.setOpen(true);
          }}
        >
          {shown}
        </span>
      ) : (
        <span className="muted">
          <span aria-hidden="true">—</span>
          <span className="visually-hidden">Blank</span>
        </span>
      )}
      {from && <span className="muted"> (from {from.from})</span>}{" "}
      <button
        type="button"
        className="in-place-open"
        title="Change"
        ref={at.button}
        onClick={() => at.setOpen(true)}
      >
        <span aria-hidden="true">✎</span>
        <span className="visually-hidden">Change {label}</span>
      </button>
    </span>
  );
}

/** What stands around the value: a refusal, and what was done, with Undo. */
function Around({
  at,
  name,
  left,
  reload,
  children,
}: {
  at: InPlace;
  name: string;
  /** The keyboard has left the box, and Reload and the other buttons beside it. */
  left: (event: FocusEvent<HTMLElement>) => void;
  /** Reload was pressed: what was typed is dropped. */
  reload: () => void;
  children: ReactNode;
}) {
  const { said, action, putBack } = at;
  const undo = said?.undo;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears the box within it.
    <div onBlur={(event) => at.open && left(event)}>
      {children}
      <span className="in-place-said" role="status" aria-live="polite">
        {said && !at.open && (
          <>
            {said.text}
            {undo && (
              <>
                {" "}
                <button type="button" onClick={() => void putBack(undo)}>
                  Undo
                </button>
              </>
            )}
          </>
        )}
      </span>
      <Problem error={action.error} shown={at.open ? [name] : []} onReload={reload} />
      <PageWaits asked={asked(at)} />
    </div>
  );
}

/** Whether the way to another page waits for the box: it is open, or its change is out. */
const asked = (at: InPlace) => at.open || at.action.busy;

interface Typed {
  typed: string;
  setTyped: (next: string) => void;
  undo: () => void;
  meanwhile: string;
  /** The text that was last refused: leaving the box does not send it again. */
  refused: RefObject<string | null>;
}

/** What is typed in the box, from `start`, which follows the record until it is changed. */
function useTyped(start: string): Typed {
  const [typed, setTyped, undo, meanwhile] = useHeld(start, start);
  const refused = useRef<string | null>(null);
  return { typed, setTyped, undo, meanwhile, refused };
}

/**
 * Put the keyboard in the box as it opens, with what is there selected. A text of several
 * lines is not selected: a key pressed by mistake would replace it all.
 */
function useOpened(open: boolean, box: RefObject<HTMLInputElement | HTMLTextAreaElement | null>) {
  useEffect(() => {
    const at = box.current;
    if (!open || !at) return;
    at.focus();
    if (at instanceof HTMLInputElement) at.select();
    else {
      at.setSelectionRange(at.value.length, at.value.length);
      at.scrollTop = at.scrollHeight;
    }
  }, [open, box]);
}

/** The rows that a box of several lines has at least, and at most: more is scrolled to. */
const ROWS = { least: 3, most: 16 };

/** Make a box of several lines as tall as its text, up to a limit, with the cursor in view. */
function useFitted(typed: string, open: boolean, box: RefObject<HTMLTextAreaElement | null>) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as it is typed in.
  useLayoutEffect(() => {
    const at = box.current;
    if (!open || !(at instanceof HTMLTextAreaElement)) return;
    at.rows = ROWS.least;
    while (at.rows < ROWS.most && at.scrollHeight > at.clientHeight) at.rows += 1;
    if (at.selectionStart === at.value.length) at.scrollTop = at.scrollHeight;
  }, [typed, open, box]);
}

/** Bring what the page stays for into the window, with the keyboard in it. */
function intoView(at: HTMLElement | null) {
  at?.focus({ preventScroll: true });
  at?.scrollIntoView({ block: "center" });
}

/** The words under the box: what a refusal says of the field, or how the box is used. */
function Words({ id, bad, hint }: { id: string; bad: string; hint: string }) {
  return (
    <p className={bad ? "field-error" : "hint"} id={id} role={bad ? "alert" : undefined}>
      {bad || <HintText hint={hint} />}
    </p>
  );
}

/** The sentences that there are, one after another. */
function said(...sentences: ReadonlyArray<string | false | undefined>): string {
  return sentences.filter(Boolean).join(" ");
}

/** What a box that opens empty says of the value that the record has from above. */
function inherits(stored: string, inherited: Inherited | undefined): string {
  return stored === "" && inherited ? `Inherits “${inherited.value}” from ${inherited.from}.` : "";
}

function saidOf(error: ApiError | null, name: string): string {
  return fieldErrors(error, [name]).shown[name] ?? "";
}

/**
 * Drop what was typed, and read the record again, as Reload does in every form. The keyboard
 * goes back to the box, as Reload goes.
 */
function dropped(
  action: Action,
  text: Typed,
  reload: () => void,
  box: RefObject<HTMLElement | null>,
) {
  text.undo();
  text.refused.current = null;
  action.clear();
  reload();
  box.current?.focus({ preventScroll: true });
}

interface TextInPlaceProps extends InPlaceProps {
  maxLength?: number;
  /** A text of several lines, as notes: Shift and Enter begin a line. */
  lines?: boolean;
}

/** A free text, changed where it stands. */
export function TextInPlace(props: TextInPlaceProps) {
  const { label, name, inherited, maxLength, lines = false, reload } = props;
  const at = useInPlace(props);
  const { stored, action, close, store } = at;
  const text = useTyped(stored);
  const { typed, setTyped, meanwhile, refused } = text;
  const id = useId();
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useFitted(typed, at.open, box);
  useOpened(at.open, box);

  /** Save what is typed. Answers whether nothing of it would be lost with the box. */
  async function send(left: boolean): Promise<boolean> {
    // While the change is out, its answer is waited for.
    if (at.out.current) return at.out.current;
    const next = typed.trim();
    if (next === stored) {
      text.undo();
      close(!left);
      return true;
    }
    if (left && refused.current === typed) return false;
    refused.current = typed;
    if (!(await store(next, left))) {
      if (at.unsent.current) refused.current = null;
      return false;
    }
    refused.current = null;
    text.undo();
    return true;
  }
  const left = useLeft(() => void send(true));
  const settle = useSettled(at, () => send(true));
  useAskedFirst(
    asked(at),
    {
      name: () => label,
      settle,
      unsaved: () => at.open && typed.trim() !== stored,
    },
    () => intoView(box.current ?? at.button.current),
  );

  function keyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      text.undo();
      refused.current = null;
      close(true);
    } else if (event.key === "Enter" && !(lines && event.shiftKey)) {
      event.preventDefault();
      void send(false);
    }
  }

  const bad = saidOf(action.error, name);
  const how = lines ? "Enter saves. Shift and Enter begin a line." : "Enter saves.";
  const given = {
    id: `${id}-box`,
    name,
    value: typed,
    maxLength,
    readOnly: action.busy,
    autoComplete: "off",
    "aria-label": label,
    "aria-invalid": bad ? true : undefined,
    "aria-describedby": `${id}-words`,
    placeholder: inherited && stored === "" ? `Inherits ${inherited.value}` : undefined,
    onKeyDown: keyDown,
    ref: box,
  };
  return (
    <Around at={at} name={name} left={left} reload={() => dropped(action, text, reload, box)}>
      {at.open ? (
        <div className="in-place-box">
          {lines ? (
            <textarea
              {...given}
              rows={ROWS.least}
              onChange={(event) => setTyped(event.target.value)}
            />
          ) : (
            <input {...given} type="text" onChange={(event) => setTyped(event.target.value)} />
          )}
          <Words
            id={`${id}-words`}
            bad={bad}
            hint={said(meanwhile, inherits(stored, inherited), props.hint, how, LEAVES)}
          />
        </div>
      ) : (
        <Closed at={at} props={props} text={stored} />
      )}
    </Around>
  );
}

/** How the values of a list too long to read whole are looked for, as they are typed. */
export interface Search {
  /** One and many of them: "location", "locations". */
  noun: readonly [one: string, many: string];
  /** What to type, as a sentence: "Type a part of its name.". */
  how: string;
  /** Ask the server for what matches. Null where the text is no search. */
  find: (typed: string, signal: AbortSignal) => Promise<Found | null>;
  /** The record's own value, as the search calls it. */
  present: Offer | null;
}

interface ListInPlaceProps extends InPlaceProps {
  /**
   * The values to choose from, or with a `search` those that it does not find. One with a blank
   * value clears the field, as "Not said".
   */
  options: readonly Option[];
  search?: Search;
}

const NOTHING: Found = { options: [], total: 0 };

/** Look for the values that a text finds, once the typing pauses. Null looks for nothing. */
function useSearch(search: Search | undefined, wanted: string | null) {
  const { asked, again, askNow } = useAsked(wanted ?? "");
  const text = search && wanted !== null ? asked.trim() : null;
  const found = useLoad(`${search?.noun[0]} in place ${text}`, async (signal) =>
    search && text !== null ? search.find(text, signal) : null,
  );
  useReloadOn(again, found.reload);
  // What was found for another text is not offered for this one.
  const out = text !== null && (text !== wanted || (found.loading && !found.data));
  const { options, total } = (!out && found.data) || NOTHING;
  return {
    out,
    error: out ? null : found.error,
    none: search !== undefined && found.data === null,
    options,
    total,
    askNow,
  };
}

/** A value from a list, changed where it stands: the text typed narrows the list. */
export function ListInPlace(props: ListInPlaceProps) {
  const { label, name, inherited, options, search, reload } = props;
  const at = useInPlace(props);
  const { stored, action, close, store } = at;
  // The values of a search that the box has had, for what they are called.
  const [had, setHad] = useState<readonly Offer[]>([]);
  const named: readonly Offer[] = [
    ...options,
    ...(search?.present ? [search.present] : []),
    ...had,
  ];
  const labelled = stored === "" ? "" : (labelOf(named, stored) ?? stored);
  const text = useTyped(labelled);
  const { typed, setTyped, meanwhile, refused } = text;
  // The value marked in the list by the arrows, or null while the arrows were not used.
  const [marked, setMarked] = useState<number | null>(null);
  // Why nothing was sent, once the box was left or Enter pressed with no value named.
  const [uncertain, setUncertain] = useState(false);
  const [listed, setListed] = useState(true);
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useOpened(at.open, box);

  const touched = typed !== labelled;
  // One that was chosen here is known, and is not looked for.
  const known = had.find((option) => option.label === typed);
  const looking = at.open && !action.busy && !(touched && known);
  const looked = useSearch(search, looking ? (touched ? typed.trim() : "") : null);
  const typedNow = useRef(typed);
  useEffect(() => {
    typedNow.current = typed;
  });
  const found: Offer[] = [
    ...(touched ? matching(options, typed) : options),
    ...(touched && known && search ? [known] : looked.options),
  ];
  const present = found.findIndex((option) => option.value === stored);
  const mark = Math.min(marked ?? (touched ? offered(found) : present), found.length - 1);
  useEffect(() => {
    if (!at.open || mark < 0) return;
    list.current?.children[mark]?.scrollIntoView({ block: "nearest" });
  }, [at.open, mark]);

  function reset() {
    text.undo();
    refused.current = null;
    setMarked(null);
    setUncertain(false);
    setListed(true);
  }

  /** Save a value. Answers whether it is the one that the record then has. */
  async function choose(option: Option, left: boolean): Promise<boolean> {
    if (at.out.current) return at.out.current;
    if (option.value === stored) {
      reset();
      close(!left);
      return true;
    }
    if (left && refused.current === option.label) return false;
    refused.current = option.label;
    if (search) setHad([...(search.present ? [search.present] : []), ...had, option]);
    setTyped(option.label);
    setMarked(null);
    setUncertain(false);
    if (!(await store(option.value, left))) {
      if (at.unsent.current) refused.current = null;
      // The list would cover the refusal, and what is offered with it.
      setListed(false);
      return false;
    }
    reset();
    return true;
  }

  /** The values that the text finds, once a search that is out has answered. */
  async function offers(): Promise<readonly Offer[]> {
    if (!search || !looked.out) return search ? found : options;
    try {
      const answer = await search.find(typed.trim(), new AbortController().signal);
      return [...options, ...(answer?.options ?? [])];
    } catch {
      return options;
    }
  }

  /** What is certain is saved: the whole name of one value. Anything else stays, and says so. */
  async function leave(): Promise<boolean> {
    if (at.out.current) return at.out.current;
    if (!touched && marked === null) {
      reset();
      close(false);
      return true;
    }
    const option = marked === null ? namedInFull(await offers(), typed) : null;
    // Typed in again while the search was out: it is no longer what was left.
    if (typedNow.current !== typed) return false;
    if (option) return choose(option, true);
    setUncertain(true);
    setListed(false);
    return false;
  }
  // Left by a press on a link, it is asked twice: one search and one save serve both.
  const leaving = useRef<Promise<boolean> | null>(null);
  function leaveOnce(): Promise<boolean> {
    leaving.current ??= leave().finally(() => {
      leaving.current = null;
    });
    return leaving.current;
  }
  const left = useLeft(() => void leaveOnce());
  const settle = useSettled(at, leaveOnce);
  useAskedFirst(
    asked(at),
    {
      name: () => label,
      settle,
      unsaved: () => at.open && (touched || marked !== null),
    },
    () => {
      intoView(box.current ?? at.button.current);
      setListed(false);
    },
  );

  function enter() {
    if (!touched && marked === null) {
      reset();
      close(true);
      return;
    }
    // What the search finds is not on show yet: it is asked for at once, and nothing of it is
    // taken. The value that clears the field is known without it.
    if (looked.out || looked.error) {
      const sure = marked === null ? namedInFull(options, typed) : found[mark];
      if (sure) void choose(sure, false);
      else looked.askNow();
      return;
    }
    // The value marked by the arrows, else the one named in full, else the one that is offered.
    const marking = marked === null ? undefined : found[mark];
    const first = typed.trim() === "" ? undefined : found[mark];
    const option = marking ?? namedInFull(search ? found : options, typed) ?? first;
    if (option) void choose(option, false);
    else setUncertain(true);
  }

  function keyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      reset();
      close(true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      enter();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && found.length > 0) {
      event.preventDefault();
      setListed(true);
      setUncertain(false);
      const by = event.key === "ArrowDown" ? 1 : -1;
      setMarked(Math.max(0, Math.min(found.length - 1, mark + by)));
    }
  }

  const bad = uncertain ? NOT_CHOSEN : saidOf(action.error, name);
  const more = looked.total - looked.options.length;
  // What there is to say of the list while it is asked for.
  const ofList = looked.out
    ? SEARCHING
    : found.length === 0 && !looked.none && !looked.error
      ? `No ${search?.noun[0] ?? "value"} matches.`
      : more > 0 &&
        `${plural(more, `more ${search?.noun[0]}`, `more ${search?.noun[1]}`)} ${more === 1 ? "matches" : "match"}.`;
  return (
    <Around
      at={at}
      name={name}
      left={left}
      reload={() => {
        reset();
        dropped(action, text, reload, box);
        setListed(false);
      }}
    >
      {at.open ? (
        <div className="in-place-box">
          <input
            type="text"
            role="combobox"
            name={name}
            value={typed}
            readOnly={action.busy}
            autoComplete="off"
            spellCheck={false}
            aria-label={label}
            aria-autocomplete="list"
            aria-expanded={listed}
            aria-controls={`${id}-list`}
            aria-activedescendant={listed && mark >= 0 ? `${id}-${mark}` : undefined}
            aria-invalid={bad ? true : undefined}
            aria-describedby={`${id}-words`}
            placeholder={inherited && stored === "" ? `Inherits ${inherited.value}` : undefined}
            onChange={(event) => {
              setTyped(event.target.value);
              setMarked(null);
              setUncertain(false);
              setListed(true);
            }}
            onFocus={() => setListed(true)}
            onKeyDown={keyDown}
            ref={box}
          />
          <Words
            id={`${id}-words`}
            bad={bad}
            hint={said(
              meanwhile,
              listed && ofList,
              inherits(stored, inherited),
              props.hint,
              search?.how ?? "Type to match.",
              "Enter saves.",
              LEAVES,
            )}
          />
          <Problem error={looked.error} />
          {/* Beneath the words, which it would cover. */}
          <div
            role="listbox"
            className="in-place-list t-popup"
            id={`${id}-list`}
            aria-label={label}
            // A list that scrolls would be a stop of the Tab key: leaving the box passes it.
            tabIndex={-1}
            hidden={!listed || found.length === 0}
            // The keyboard stays in the box, where a value is pressed and where the list is
            // scrolled by its bar, so that neither is leaving it.
            onMouseDown={(event) => event.preventDefault()}
            ref={list}
          >
            {found.map((option, place) => (
              <div
                role="option"
                key={option.value}
                id={`${id}-${place}`}
                aria-selected={place === mark}
                tabIndex={-1}
                onClick={() => void choose(option, false)}
                onKeyDown={keyDown}
              >
                {option.label}
                {option.group && <span className="muted"> · {option.group}</span>}
                {option.draft && <span className="badge t-badge t-attention">Draft</span>}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <Closed at={at} props={props} text={labelled} />
      )}
    </Around>
  );
}

function labelOf(options: readonly Option[], value: string): string | undefined {
  return options.find((option) => option.value === value)?.label;
}
