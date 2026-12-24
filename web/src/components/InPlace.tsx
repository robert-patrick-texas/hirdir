// A value changed where it stands (P-401): a text, or a value from a list. It is saved on Enter
// and on leaving the box, with Undo, by the same change that the form of its record sends.
// Escape puts back what was there. Leaving never chooses for the person, and a refusal stays at
// the box with what was typed.

import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { ApiError } from "../api/client";
import { type Action, hearChanges, useAction, useHeld } from "../lib/hooks";
import { matching, namedInFull } from "../lib/inPlace";
import { keyboardLost } from "../lib/keyboard";
import type { Option } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { HintText } from "./Field";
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
}

const LEAVES = "Escape puts it back.";
const NOT_CHOSEN = "Not saved: choose a value from the list, or press Escape.";

/** What both kinds of box share: the value as it is stored, its save, its Undo and its words. */
function useInPlace({ value, record, save, reload }: InPlaceProps) {
  // The value as a change made here left it, until the page has read that.
  const [took, setTook] = useState({ value, version: record.row_version });
  const ahead = took.version > record.row_version;
  const stored = ahead ? took.value : value;
  const version = ahead ? took.version : record.row_version;
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<{ text: string; was: string | null } | null>(null);
  const action = useAction(version, record.hid);
  const button = useRef<HTMLButtonElement>(null);
  // Set where Enter, Escape or Undo closes the box, or takes a button away: the value takes
  // the keyboard. Whoever leaves the box has it elsewhere.
  const [landed, setLanded] = useState({ count: 0 });
  useEffect(
    () =>
      hearChanges((what) => {
        if (what === "sent") setSaid(null);
      }),
    [],
  );
  useEffect(() => {
    if (landed.count > 0 && keyboardLost()) button.current?.focus({ preventScroll: true });
  }, [landed]);

  function close(byKey: boolean) {
    setOpen(false);
    action.clear();
    if (byKey) setLanded(({ count }) => ({ count: count + 1 }));
  }

  /** Send a value. Answers whether it is stored. */
  async function store(next: string, { left = false, undoing = false } = {}): Promise<boolean> {
    const was = stored;
    const result = await action.run(() => save(next === "" ? null : next, version));
    if (!result.ok) return false;
    setTook({ value: next, version: result.value.row_version });
    setOpen(false);
    setSaid({ text: undoing ? "Put back." : "Saved.", was: undoing ? null : was });
    if (!left) setLanded(({ count }) => ({ count: count + 1 }));
    reload();
    return true;
  }

  return { stored, open, setOpen, said, action, button, close, store };
}

type InPlace = ReturnType<typeof useInPlace>;

/** Leaving the box: not where the keyboard stays in it, nor where another window is gone to. */
function leaves(event: FocusEvent<HTMLElement>): boolean {
  return !event.currentTarget.contains(event.relatedTarget) && document.hasFocus();
}

/** The value as it reads, which is the button that opens its box, and what is said of it. */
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
  const { label, inherited } = props;
  const from = at.stored === "" ? inherited : undefined;
  return (
    <button
      type="button"
      className={from ? "in-place inherited" : "in-place"}
      ref={at.button}
      onClick={() => at.setOpen(true)}
    >
      {text || from ? (
        <span className="in-place-text">{from ? from.value : text}</span>
      ) : (
        <span className="muted">
          <span aria-hidden="true">—</span>
          <span className="visually-hidden">Blank</span>
        </span>
      )}
      {from && <span className="muted"> (from {from.from})</span>}
      <span className="visually-hidden">. Change {label}</span>
    </button>
  );
}

/** What stands around the value: a refusal, and what was done, with Undo. */
function Around({
  at,
  name,
  reload,
  children,
}: {
  at: InPlace;
  name: string;
  /** Reload was pressed: what was typed is dropped. */
  reload: () => void;
  children: ReactNode;
}) {
  const { said, action, store } = at;
  return (
    <>
      {children}
      <span className="in-place-said" role="status" aria-live="polite">
        {said && !at.open && (
          <>
            {said.text}
            {said.was !== null && (
              <>
                {" "}
                <button type="button" onClick={() => void store(said.was ?? "", { undoing: true })}>
                  Undo
                </button>
              </>
            )}
          </>
        )}
      </span>
      <Problem error={action.error} shown={at.open ? [name] : []} onReload={reload} />
    </>
  );
}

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
    else at.setSelectionRange(at.value.length, at.value.length);
  }, [open, box]);
}

/** The words under the box: what a refusal says of the field, or how the box is used. */
function Words({ id, bad, hint }: { id: string; bad: string; hint: string }) {
  return (
    <p className={bad ? "field-error" : "hint"} id={id} role={bad ? "alert" : undefined}>
      {bad || <HintText hint={hint} />}
    </p>
  );
}

function saidOf(error: ApiError | null, name: string): string {
  return fieldErrors(error, [name]).shown[name] ?? "";
}

/** Drop what was typed, and read the record again, as Reload does in every form. */
function dropped(action: Action, text: Typed, reload: () => void) {
  text.undo();
  text.refused.current = null;
  action.clear();
  reload();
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
  useOpened(at.open, box);

  async function send(left: boolean) {
    // A press while the change is out waits for its answer.
    if (action.busy) return;
    const next = typed.trim();
    if (next === stored) {
      text.undo();
      close(!left);
      return;
    }
    if (left && refused.current === typed) return;
    refused.current = typed;
    if (!(await store(next, { left }))) return;
    refused.current = null;
    text.undo();
  }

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
  const from = stored === "" && inherited ? `Inherits “${inherited.value}”. ` : "";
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
    <Around at={at} name={name} reload={() => dropped(action, text, reload)}>
      {at.open ? (
        // The box and its words: the keyboard leaves them together.
        // biome-ignore lint/a11y/noStaticElementInteractions: it hears the box within it.
        <div className="in-place-box" onBlur={(event) => leaves(event) && void send(true)}>
          {lines ? (
            <textarea {...given} rows={3} onChange={(event) => setTyped(event.target.value)} />
          ) : (
            <input {...given} type="text" onChange={(event) => setTyped(event.target.value)} />
          )}
          <Words
            id={`${id}-words`}
            bad={bad}
            hint={[meanwhile, `${from}${how} ${LEAVES}`].filter(Boolean).join(" ")}
          />
        </div>
      ) : (
        <Closed at={at} props={props} text={stored} />
      )}
    </Around>
  );
}

interface ListInPlaceProps extends InPlaceProps {
  /** The values to choose from. One with a blank value clears the field, as "Not said". */
  options: readonly Option[];
}

/** A value from a list, changed where it stands: the text typed narrows the list. */
export function ListInPlace(props: ListInPlaceProps) {
  const { label, name, inherited, options, reload } = props;
  const at = useInPlace(props);
  const { stored, action, close, store } = at;
  const labelled = stored === "" ? "" : (labelOf(options, stored) ?? stored);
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
  const found = touched ? matching(options, typed) : [...options];
  const present = found.findIndex((option) => option.value === stored);
  const mark = Math.min(marked ?? (touched ? 0 : present), found.length - 1);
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

  async function choose(option: Option, left: boolean) {
    if (action.busy) return;
    if (option.value === stored) {
      reset();
      close(!left);
      return;
    }
    if (left && refused.current === option.label) return;
    refused.current = option.label;
    setTyped(option.label);
    setMarked(null);
    setUncertain(false);
    if (await store(option.value, { left })) reset();
  }

  /** What is certain is saved: the whole name of one value. Anything else stays, and says so. */
  function leave() {
    if (action.busy) return;
    if (!touched && marked === null) {
      reset();
      close(false);
      return;
    }
    const option = marked === null ? namedInFull(options, typed) : null;
    if (option) {
      void choose(option, true);
      return;
    }
    setUncertain(true);
    setListed(false);
  }

  function enter() {
    // The value marked by the arrows, else the one named in full, else the first that matches.
    const marking = marked === null ? undefined : found[mark];
    const first = typed.trim() === "" ? undefined : found[mark];
    const option = marking ?? namedInFull(options, typed) ?? first;
    if (option) void choose(option, false);
    else if (!touched) close(true);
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
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setListed(true);
      setUncertain(false);
      const by = event.key === "ArrowDown" ? 1 : -1;
      setMarked(Math.max(0, Math.min(found.length - 1, mark + by)));
    }
  }

  const bad = uncertain ? NOT_CHOSEN : saidOf(action.error, name);
  const from = stored === "" && inherited ? `Inherits “${inherited.value}”. ` : "";
  return (
    <Around
      at={at}
      name={name}
      reload={() => {
        reset();
        dropped(action, text, reload);
      }}
    >
      {at.open ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: it hears the box within it.
        <div className="in-place-box" onBlur={(event) => leaves(event) && leave()}>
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
          <div
            role="listbox"
            className="in-place-list t-popup"
            id={`${id}-list`}
            aria-label={label}
            // A list that scrolls would be a stop of the Tab key: leaving the box passes it.
            tabIndex={-1}
            hidden={!listed}
            ref={list}
          >
            {found.map((option, place) => (
              <div
                role="option"
                key={option.value}
                id={`${id}-${place}`}
                aria-selected={place === mark}
                tabIndex={-1}
                // The keyboard stays in the box, so that a press is not leaving it.
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void choose(option, false)}
                onKeyDown={keyDown}
              >
                {option.label}
              </div>
            ))}
          </div>
          {listed && found.length === 0 && <p className="hint">No value matches.</p>}
          <Words
            id={`${id}-words`}
            bad={bad}
            hint={[meanwhile, `${from}Type to match. Enter saves. ${LEAVES}`]
              .filter(Boolean)
              .join(" ")}
          />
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
