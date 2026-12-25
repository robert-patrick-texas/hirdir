// The way out of a form (P-399, P-401, P-402, P-406). Every form that a person types a record in
// says what it holds that is not saved (`Unsaved`): the way to another page then asks first. A
// form that a press opened stands in a `Closable` too, which gives it Close beside its own
// buttons, where Save is in reach.

import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { holdsWithin, keptNames, leaveNow, stayHere, waiting } from "../lib/leaving";
import { AskFirst } from "./AskFirst";
import { PageWaits, useAskedFirst } from "./Leaving";

/** Close the form, which asks first where something is not saved. */
const LeaveForm = createContext<(() => void) | null>(null);

/** Close, for the row of buttons of a form. Nothing where the form was not opened by a press. */
export function CloseButton() {
  const leave = useContext(LeaveForm);
  if (!leave) return null;
  return (
    <button type="button" onClick={leave}>
      Close
    </button>
  );
}

/** Whether a search box of the form has words in it: something is looked for, and not chosen. */
function holdsWords(form: HTMLElement | null): boolean {
  const boxes = form?.querySelectorAll<HTMLInputElement>('input[type="search"]') ?? [];
  return [...boxes].some((box) => box.value.trim() !== "");
}

/** Whether what has the keyboard is a link of the form, as one is that has just been pressed. */
function followsLinkOf(form: HTMLElement | null): boolean {
  const at = document.activeElement;
  return at instanceof HTMLAnchorElement && form?.contains(at) === true;
}

// The fields that had the keyboard, of the forms of the page, the last one last.
let fields: HTMLElement[] = [];

/** The form that something stands in, or the row of a table that is changed where it stands. */
function formOf(part: HTMLElement | null): HTMLElement | null {
  return part?.closest<HTMLElement>("form, tr") ?? null;
}

/** What the part that a form stands in is called, as its heading has it. */
function nameOf(form: HTMLElement | null): string {
  const part = form?.closest("[aria-labelledby], [aria-label]");
  const heading = document.getElementById(part?.getAttribute("aria-labelledby") ?? "");
  return heading?.textContent || part?.getAttribute("aria-label") || "the form";
}

interface UnsavedProps {
  /** Whether the form holds something that a person typed or chose and that is not saved. */
  holds: boolean;
  /** Whether its save is out, which may yet be refused. */
  saving: boolean;
  /**
   * For a form that goes on to what it made: whether it was made. The form still holds its
   * text as the next page opens, and that is saved.
   */
  done?: boolean;
}

/**
 * Among the buttons of a form: what it holds that is not saved. Close then asks, and so does the
 * way to another page, which waits for the answer to a save that is out. A form does not save by
 * itself, as a box does.
 */
export function Unsaved({ holds, saving, done = false }: UnsavedProps) {
  const at = useRef<HTMLSpanElement>(null);
  const now = useRef({ holds, saving, done });
  useEffect(() => {
    now.current = { holds, saving, done };
  });
  // Who waits for the answer to a save that is out.
  const waiters = useRef<Array<() => void>>([]);
  useEffect(() => {
    if (!saving) return;
    // Once the form has said all that changed with the answer, or has gone.
    const told = waiters.current;
    return () => {
      window.setTimeout(() => {
        for (const tell of told.splice(0)) tell();
      });
    };
  }, [saving]);
  const form = () => formOf(at.current);
  // The words of a search are done with where the person follows a link that the search found.
  const loses = () =>
    !now.current.done && (now.current.holds || (holdsWords(form()) && !followsLinkOf(form())));
  useAskedFirst(
    true,
    {
      name: () => nameOf(form()),
      form,
      settle: async () => {
        if (now.current.saving) await new Promise<void>((tell) => waiters.current.push(tell));
        return !loses();
      },
      unsaved: () =>
        now.current.saving || (!now.current.done && (now.current.holds || holdsWords(form()))),
    },
    () => {},
  );
  useEffect(() => {
    const within = formOf(at.current);
    const onFocus = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement) || target.closest("dialog, button")) return;
      fields = [...fields.filter((one) => one !== target && one.isConnected), target];
    };
    within?.addEventListener("focusin", onFocus);
    return () => within?.removeEventListener("focusin", onFocus);
  }, []);
  const way = useSyncExternalStore(waiting.subscribe, waiting.get, waiting.get);
  const waits = saving && way !== null && !way.stayed;
  return (
    <span ref={at} hidden={!waits}>
      {waits && <PageWaits asked />}
    </span>
  );
}

/**
 * The question of the page, asked where a form that is not saved holds the way to another page.
 * The answer is for the page, so there is one question, which names all that would be lost.
 */
export function LeaveQuestion() {
  const way = useSyncExternalStore(waiting.subscribe, waiting.get, waiting.get);
  // The field that had the keyboard last has it again where the person stays on the page. One of
  // a form that has closed, as that of a stack that was made, is passed over (P-409).
  const [stayed, setStayed] = useState(0);
  useEffect(() => {
    if (stayed === 0) return;
    const last = fields.findLast((one) => one.isConnected);
    last?.focus({ preventScroll: true });
    last?.scrollIntoView({ block: "center" });
  }, [stayed]);
  if (!way?.stayed || !way.kept.some((box) => box.form)) return null;
  return (
    <AskFirst
      title="Leave the page without saving?"
      confirmLabel="Leave without saving"
      onConfirm={leaveNow}
      onCancel={() => {
        stayHere();
        setStayed((count) => count + 1);
      }}
    >
      <p>What is typed or chosen in {keptNames(way)}, and not saved, is dropped.</p>
    </AskFirst>
  );
}

interface ClosableProps {
  /** What the form is called, as its heading has it. */
  title: string;
  /** What the form stands in: Escape pressed within it does as Close does. */
  within: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A form that a press opened. The form draws Close among its own buttons (`CloseButton`); Escape
 * in it does the same. Either asks first where something is not saved (`Unsaved`), and drops
 * it only on that answer.
 */
export function Closable({ title, within, onClose, children }: ClosableProps) {
  const [asking, setAsking] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const leave = useCallback(() => {
    if (holdsWithin(within.current)) setAsking(true);
    else close.current();
  }, [within]);
  useEffect(() => {
    const form = within.current;
    if (!form) return;
    const onKey = (event: KeyboardEvent) => {
      const at = event.target;
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // The question itself, and a search box with words in it, take Escape first.
      if (!(at instanceof HTMLElement) || at.closest("dialog")) return;
      if (at instanceof HTMLInputElement && at.type === "search" && at.value !== "") return;
      // Or the same press would close the question that it opens.
      event.preventDefault();
      leave();
    };
    form.addEventListener("keydown", onKey);
    return () => form.removeEventListener("keydown", onKey);
  }, [within, leave]);
  return (
    <>
      <LeaveForm.Provider value={leave}>{children}</LeaveForm.Provider>
      {asking && (
        <AskFirst
          title="Close the form without saving?"
          confirmLabel="Close without saving"
          onConfirm={() => {
            setAsking(false);
            onClose();
          }}
          onCancel={() => setAsking(false)}
        >
          <p>What is typed or chosen in {title}, and not saved, is dropped.</p>
        </AskFirst>
      )}
    </>
  );
}
