// The two forms every record page has: one that changes a record and one that makes a
// new one. Both are driven by a list of fields, and both show the server's refusal where
// it belongs: a field's message beside its input, a stale version as a clear statement
// that someone else changed the record, with an offer to read it again.

import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { toApiError, useAction } from "../lib/hooks";
import { keyboardLost, useHeldInView } from "../lib/keyboard";
import {
  atFields,
  buildCreate,
  buildPatch,
  changedValues,
  type FieldSpec,
  type FormValue,
  type FormValues,
  formOf,
  holdsChange,
  sentNames,
} from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { useSaid } from "../lib/said";
import {
  carryTyped,
  changedMeanwhile,
  meanwhileNote,
  savedRecord,
  touched,
} from "../lib/typedAfterSave";
import { FormFields } from "./FormFields";
import { Problem, StaleCause } from "./Problem";

/**
 * Bring a refusal to the reader. A form can be longer than the window, with its button at
 * the bottom: the first input that was refused is given the focus, or the button marked
 * `data-refused` that stands for one, and a refusal that is about no input, such as a stale
 * version, is scrolled into view.
 *
 * 0.9.20: what had the focus is disabled while a change is sent, and so has lost it. Where
 * no input was refused, the button of the refusal, Reload, takes it, or else the form's,
 * which the refusal may have pushed out of the window (0.9.23, P-360).
 */
export function useShownRefusal(): [RefObject<HTMLFormElement | null>, () => void] {
  const form = useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    const refused = form.current;
    if (refusals === 0 || !refused) return;
    const input = refused.querySelector<HTMLElement>('[aria-invalid="true"], [data-refused]');
    if (input) {
      input.focus();
      return;
    }
    refused.querySelector(".field-error, .alert-error")?.scrollIntoView({ block: "nearest" });
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const button =
      refused.querySelector<HTMLElement>(".alert-error button") ??
      refused.querySelector<HTMLElement>('button[type="submit"]');
    button?.focus();
  }, [refusals]);
  return [form, () => setRefusals((count) => count + 1)];
}

interface EditFormProps<R, B> {
  specs: readonly FieldSpec[];
  /** The record as it was read. Its `row_version` goes with the change. */
  record: R;
  hints?: Readonly<Record<string, string>>;
  /** Something to read above a field, by its name: what applies before anything is typed. */
  notes?: Readonly<Record<string, ReactNode>>;
  /** Send the change: the version and the fields that differ, and nothing else. */
  save: (body: B) => Promise<unknown>;
  /** The change was taken. */
  onSaved: () => void;
  /** Read the record again, as when someone else has changed it. */
  onReload: () => void;
  submitLabel?: string;
  /** What the page calls a field the server may refuse and the form has no input for. */
  labels?: Readonly<Record<string, string>>;
  /**
   * 0.9.23: the form goes once it has saved, as one beneath a row does: what is typed while
   * a save is under way could not be kept, and its fields are disabled (P-360).
   */
  closes?: boolean;
}

/**
 * A form that changes a record. Only the fields that were changed are sent. A stale
 * version is never sent again by the form: the reader is told, and reloads.
 *
 * 0.9.6: what is typed after a save, while the page reads the record again, stays
 * (P-202). The form compares what it holds with the record as it last took it: after a
 * save that is the record as saved, with the version the server answered, so that the
 * next save is not refused as stale; once the page has read the record again, a field
 * the person has changed keeps what was typed and the others take what was read. A kept
 * field that someone else changed meanwhile says so beneath it, with what the record now
 * has: saving replaces that, and the person is told before, never after.
 *
 * 0.9.23: a page keys the form by the record alone, so that the form stays, with the
 * keyboard, the caret and a search half typed in it. Its fields stay open while a save is
 * under way, and what is typed then is kept as what is typed after it is. Save pressed
 * again meanwhile saves what the form holds then, once the first is answered (P-360).
 *
 * 0.9.24: no page makes the form anew for the record read again, so no form hands on what
 * it held. A record read again by the Reload of another form takes away what a stale save
 * said here. A save whose answer was lost may have been stored: a stale refusal after it
 * says so (P-366).
 */
export function EditForm<R extends { row_version: number }, B extends { row_version: number }>(
  props: EditFormProps<R, B>,
) {
  const { specs, record, hints, notes, save, onSaved, onReload, submitLabel = "Save" } = props;
  const { labels, closes = false } = props;
  const stored = record as R & Readonly<Record<string, unknown>>;
  const hid = typeof stored.hid === "string" ? stored.hid : null;
  // The record the form compares with, and the values it filled the form with from it.
  const [base, setBase] = useState<{ record: R; taken: FormValues }>(() => ({
    record,
    taken: formOf(specs, stored),
  }));
  const [values, setValues] = useState<FormValues>(base.taken);
  // The kept fields whose value someone else changed meanwhile (P-202).
  const [meanwhile, setMeanwhile] = useState<readonly string[]>([]);
  // The record as the page last gave it, to see when it has been read again.
  const [given, setGiven] = useState(`${hid} ${record.row_version}`);
  const [found, setFound] = useState<Record<string, string>>({});
  const action = useAction();
  // 0.9.23: while a save is under way, the record as it will be: Save and Undo changes are
  // for what is typed since (P-360).
  const [saving, setSaving] = useState<R | null>(null);
  const against = saving ?? base.record;
  const built = buildPatch<B>(specs, against as R & Readonly<Record<string, unknown>>, values);
  // 0.9.8: a field sent as other fields of the request shows their refusals (P-250).
  const sent = sentNames(specs);
  const refused = atFields(specs, fieldErrors(action.error, sent).shown);
  const [form, refusedNow] = useShownRefusal();
  useHeldInView(form);
  // 0.9.24: whether a save got no answer since the last one taken. The server may have
  // stored it, and then the version the form holds is old (P-366).
  const [unanswered, setUnanswered] = useState(false);
  const cause = useContext(StaleCause);

  // 0.9.24: a newer record, read again whatever asked for it, takes away what a stale save
  // said: there is nothing to reload (P-366). One that comes while a save is under way
  // comes before its answer, which may still be stale.
  const [version, setVersion] = useState(record.row_version);
  if (record.row_version !== version) {
    setVersion(record.row_version);
    if (action.error?.stale) action.clear();
  }

  // The page read the record again: what was typed since the form took it stays. 0.9.23:
  // one that comes while a save is under way waits for the answer, which says whether a
  // value in it is the person's own.
  const now = `${hid} ${record.row_version}`;
  if (now !== given && saving === null) {
    setGiven(now);
    if ((base.record as { hid?: unknown }).hid !== hid) {
      setBase({ record, taken: formOf(specs, stored) });
      setValues(formOf(specs, stored));
      setMeanwhile([]);
    } else if (record.row_version >= base.record.row_version) {
      // 0.9.23: at the version that a save was answered, it is as that save left it.
      const others = record.row_version > base.record.row_version;
      const changed = others ? changedMeanwhile(specs, base.taken, values, stored) : [];
      setBase({ record, taken: formOf(specs, stored) });
      setValues(carryTyped(specs, base.taken, values, stored));
      if (changed.length > 0) setMeanwhile((was) => [...new Set([...was, ...changed])]);
    }
  }
  // Said while the field still holds something other than what the record has.
  const replaces = touched(specs, base.taken, values).filter((name) => meanwhile.includes(name));
  const said: Record<string, string> = { ...hints };
  const told: string[] = [];
  for (const spec of specs) {
    if (!replaces.includes(spec.name)) continue;
    const note = meanwhileNote(spec, base.taken[spec.name]);
    said[spec.name] = [note, hints?.[spec.name] ?? spec.hint].filter(Boolean).join(" ");
    told.push(`${spec.label}: ${note}`);
  }

  // 0.9.23: what the form held when Save was pressed, until that is sent, and what had the
  // keyboard; and whether somebody has typed since (P-360).
  const wanted = useRef<{ values: FormValues; at: Element | null } | null>(null);
  const typed = useRef(false);

  function change(name: string, value: FormValue) {
    typed.current = true;
    setValues((was) => changedValues(specs, was, name, value));
    setFound((was) => {
      const { [name]: _, ...rest } = was;
      return rest;
    });
  }

  function undo() {
    setValues(base.taken);
    setFound({});
    setMeanwhile([]);
    setUnanswered(false);
    action.clear();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFound(built.errors);
    if (Object.keys(built.errors).length > 0) {
      action.clear();
      refusedNow();
      return;
    }
    // 0.9.23: Save is disabled once it is pressed: the keyboard that pressed it stays at the
    // foot (P-360). A pointer had no ring on it, and gets none there.
    if (document.activeElement?.matches(".form-foot :focus-visible")) {
      form.current?.querySelector<HTMLElement>(".form-foot")?.focus({ preventScroll: true });
    }
    typed.current = false;
    wanted.current = { values, at: document.activeElement };
    setSaving({ ...against, ...built.body });
    if (saving !== null) return;
    let after: R & Readonly<Record<string, unknown>> = base.record;
    while (wanted.current) {
      const { values: sent, at } = wanted.current;
      wanted.current = null;
      const { body, changed } = buildPatch<B>(specs, after, sent);
      if (changed.length === 0) break;
      const result = await action.run(() =>
        save(body).catch((thrown: unknown) => {
          if (toApiError(thrown).status === 0) setUnanswered(true);
          throw thrown;
        }),
      );
      if (result.ok) {
        setUnanswered(false);
        after = savedRecord(after, body, result.value);
        setBase({ record: after, taken: sent });
        setMeanwhile([]);
        onSaved();
        // The page hears that this one is done before it hears that the next is sent.
        await new Promise((heard) => window.setTimeout(heard));
      } else {
        wanted.current = null;
        // Whoever has gone on meanwhile keeps the keyboard.
        if (!typed.current && (keyboardLost() || document.activeElement === at)) {
          if (at instanceof HTMLElement) at.blur();
          refusedNow();
        }
      }
    }
    // At once, so that the next press of Save finds the form as it now is.
    flushSync(() => setSaving(null));
  }
  return (
    <form onSubmit={submit} className="stack" noValidate ref={form}>
      <StaleCause value={unanswered ? UNANSWERED : cause}>
        <Problem
          error={action.error}
          shown={sent}
          // 0.9.23: what was typed goes, as the page says. A form beneath a row is left to its
          // page, which makes it anew for the record read again, or keeps it as it is.
          onReload={() => {
            if (closes) action.clear();
            else undo();
            onReload();
          }}
          {...(labels ? { labels } : {})}
        />
      </StaleCause>
      {told.length > 0 && (
        <p role="status" className="visually-hidden" data-testid="changed-meanwhile">
          {told.join(" ")}
        </p>
      )}
      <FormFields
        specs={specs}
        values={values}
        onChange={change}
        errors={{ ...refused, ...found }}
        hints={said}
        {...(notes ? { notes } : {})}
        disabled={closes && saving !== null}
      />
      {/* 0.9.5: at the foot of the window while the form runs on below it (P-190). */}
      <p className="actions form-foot" tabIndex={-1}>
        <button type="submit" className="primary" disabled={!holdsChange(built)}>
          {submitLabel}
        </button>
        <button type="button" disabled={saving !== null || !holdsChange(built)} onClick={undo}>
          Undo changes
        </button>
        {saving !== null && <SavingSaid />}
      </p>
    </form>
  );
}

/** Why a save is refused as stale after one whose answer was lost (P-366). */
const UNANSWERED =
  "Your save before this one got no answer, but the server may have stored it, so this one was not saved.";

/**
 * 0.9.24: Saving…, in a live region that comes onto the page empty and is given its words a
 * moment later, as `said.ts` has it: so it is heard, and a quick save shows nothing (P-366).
 * The Try of the capacity report says it so too.
 */
export function SavingSaid() {
  const said = useSaid("Saving…", true);
  return (
    <span role="status" className="muted">
      {said}
    </span>
  );
}

// How long after a press of a button a form that opens is taken to be opened by it, in
// milliseconds: a form may wait for the lists it offers, which a busy server sends late.
const OPENED_WAIT = 10_000;

/**
 * The last press of a button, to tell a form opened by a press from one a page shows open
 * as it loads, which begins at its top (P-167). Any click, of a link as well, takes the
 * place of the one before; a press on another page is not this page's.
 */
let pressed: { at: number; path: string; button: Element } | null = null;

if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      pressed = button ? { at: performance.now(), path: window.location.pathname, button } : null;
    },
    true,
  );
}

/**
 * Whether a form that has just opened was opened by the press of a button outside it, a
 * moment before, on this page. The press is used up: it opens one form.
 */
function openedByPress(form: Element): boolean {
  const press = pressed;
  if (!press) return false;
  if (performance.now() - press.at > OPENED_WAIT) return false;
  if (press.path !== window.location.pathname || form.contains(press.button)) return false;
  pressed = null;
  return true;
}

/**
 * A form opened by a press comes into the window and its first field takes the keyboard
 * (P-190): the whole form where it fits in the window, and from its heading where not.
 */
function bringIntoView(section: HTMLElement): void {
  const heading = section.querySelector<HTMLElement>("h2, h3");
  if (section.getBoundingClientRect().height <= window.innerHeight) {
    section.scrollIntoView({ block: "nearest" });
  } else {
    (heading ?? section).scrollIntoView({ block: "start" });
  }
  firstField(section)?.focus({ preventScroll: true });
}

/**
 * A form, its section, opened by a press comes into the window with the keyboard in its
 * first field (P-190): for every form opened by a button New, those built here and those
 * written by hand, as New group's.
 */
export function useOpenedIntoView(section: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (section.current && openedByPress(section.current)) bringIntoView(section.current);
  }, [section]);
}

// The boxes in which Enter sends the form they stand in.
const SENDS_ON_ENTER = new Set(["text", "search", "email", "tel", "url", "number", "password"]);

/**
 * Once a record has been made by the second button, Enter in a box of the form sends it
 * as that button (P-192): a run of items, a scanner's Enter after each serial number, is
 * not ended by the first button, which leaves the form. A box that takes Enter for itself,
 * as a picker that searches, has said so first, and is left to it.
 */
function enterAsAnother(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const box = event.target;
  if (!(box instanceof HTMLInputElement) || !SENDS_ON_ENTER.has(box.type)) return;
  const button = event.currentTarget.querySelector<HTMLButtonElement>("button[data-another]");
  if (!button || button.disabled) return;
  event.preventDefault();
  event.currentTarget.requestSubmit(button);
}

/** The first field of a form that takes the keyboard. */
function firstField(within: HTMLElement): HTMLElement | null {
  const fields = within.querySelectorAll<HTMLElement>(
    "form input:not([type=hidden]):not(:disabled), form select:not(:disabled), form textarea:not(:disabled)",
  );
  return [...fields].find((field) => field.getClientRects().length > 0) ?? null;
}

interface CreateFormProps<B, R> {
  /** The heading of the form. */
  title: string;
  specs: readonly FieldSpec[];
  /** Values to start with. */
  start?: FormValues;
  create: (body: B) => Promise<R>;
  onCreated: (record: R) => void;
  onCancel: () => void;
  submitLabel: string;
  /** What to call a field of the request that the form has no input for, in a refusal. */
  labels?: Readonly<Record<string, string>>;
  /** Something to read above a field, by its name: what applies before anything is typed. */
  notes?: Readonly<Record<string, ReactNode>>;
  /** A second button, which makes the record and keeps the form open for the next. */
  another?: Another<R>;
  children?: ReactNode;
}

/**
 * Make another like it (P-192): the record is made, and the form stays open with what the
 * next one shares, the rest blank and the keyboard in the field named first.
 */
export interface Another<R> {
  label: string;
  /** The fields the next record shares, which keep what was typed. */
  keep: readonly string[];
  /** The field that takes the keyboard for the next one. */
  focus: string;
  /** The record was made, and the form is open for the next. */
  onCreated: (record: R) => void;
}

/** A form that makes a new record. A field left blank is not sent. */
export function CreateForm<B, R>(props: CreateFormProps<B, R>) {
  const { title, specs, start, create, onCreated, onCancel, submitLabel, labels, children } = props;
  const { another } = props;
  const [values, setValues] = useState<FormValues>(() => ({ ...formOf(specs), ...start }));
  // How many were made by the second button: each puts the keyboard in its field.
  const [again, setAgain] = useState(0);
  const [found, setFound] = useState<Record<string, string>>({});
  const action = useAction();
  const sent = sentNames(specs);
  const refused = atFields(specs, fieldErrors(action.error, sent).shown);
  const [form, refusedNow] = useShownRefusal();
  const headingId = `new-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const section = useRef<HTMLElement>(null);

  // Opened by a press, the form comes into the window with the keyboard in it (P-190).
  useOpenedIntoView(section);

  const focus = another?.focus;
  useEffect(() => {
    if (again > 0 && focus) form.current?.querySelector<HTMLElement>(`[name="${focus}"]`)?.focus();
  }, [again, focus, form]);

  function change(name: string, value: FormValue) {
    setValues((was) => changedValues(specs, was, name, value));
    setFound((was) => {
      const { [name]: _, ...rest } = was;
      return rest;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    // Which button sent it: Enter in a field is the first, which makes the record alone,
    // until one was made by the second, and then the second (`enterAsAnother`).
    const sender = (event.nativeEvent as SubmitEvent).submitter;
    const next = another && sender?.hasAttribute("data-another") ? another : null;
    const built = buildCreate<B>(specs, values);
    setFound(built.errors);
    if (Object.keys(built.errors).length > 0) {
      action.clear();
      refusedNow();
      return;
    }
    const result = await action.run(() => create(built.body));
    if (!result.ok) refusedNow();
    else if (!next) onCreated(result.value);
    else {
      // What the next one shares is kept; what is each one's own starts again.
      const kept = Object.fromEntries(
        next.keep.filter((name) => name in values).map((name) => [name, values[name]]),
      ) as FormValues;
      setValues({ ...formOf(specs), ...start, ...kept });
      setAgain((count) => count + 1);
      next.onCreated(result.value);
    }
  }

  return (
    <section className="panel" aria-labelledby={headingId} ref={section}>
      <h2 id={headingId}>{title}</h2>
      {children}
      <form
        onSubmit={submit}
        className="stack"
        noValidate
        ref={form}
        {...(another && again > 0 ? { onKeyDown: enterAsAnother } : {})}
      >
        <Problem error={action.error} shown={sent} {...(labels ? { labels } : {})} />
        <FormFields
          specs={specs}
          values={values}
          onChange={change}
          errors={{ ...refused, ...found }}
          {...(props.notes ? { notes: props.notes } : {})}
          disabled={action.busy}
        />
        <p className="actions">
          <button type="submit" className="primary" disabled={action.busy}>
            {submitLabel}
          </button>
          {another && (
            <button type="submit" data-another="" disabled={action.busy}>
              {another.label}
            </button>
          )}
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
        </p>
        {another && again > 0 && (
          <p className="hint" data-testid="enter-as-another">
            Enter in a field now makes the next one as {another.label} does.
          </p>
        )}
      </form>
    </section>
  );
}
