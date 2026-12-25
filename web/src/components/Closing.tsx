// What a form is given by what opened it and can close it (P-399, P-402): it says whether it holds
// something that is not saved, and draws Close beside its own buttons, where Save is in reach.
// A form that stands on its page from the start is given none of this, and has no Close.

import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { keptNames, leaveNow, stayHere, waiting } from "../lib/leaving";
import { AskFirst } from "./AskFirst";
import { PageWaits, useAskedFirst } from "./Leaving";

interface Closing {
  /**
   * Whether the form holds something that a person typed or chose and that is not saved, and
   * whether its save is out, which may yet be refused.
   */
  hold: (unsaved: boolean, saving: boolean) => void;
  /** Close the form, which asks first where something is not saved. */
  leave: () => void;
}

const ClosingForm = createContext<Closing | null>(null);

/**
 * Say to what opened the form whether it holds something that is not saved, and whether its save
 * is out: Close then asks, and the way to another page waits for the answer.
 */
export function useUnsaved(unsaved: boolean, saving: boolean): void {
  const hold = useContext(ClosingForm)?.hold;
  useEffect(() => {
    hold?.(unsaved, saving);
    return () => hold?.(false, false);
  }, [hold, unsaved, saving]);
}

/** Close, for the row of buttons of a form. Nothing where the form was not opened by a press. */
export function CloseButton() {
  const closing = useContext(ClosingForm);
  if (!closing) return null;
  return (
    <button type="button" onClick={closing.leave}>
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

// The field that had the keyboard last, of the forms of the page.
let last: HTMLElement | null = null;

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
 * in it does the same. Either asks first where something is not saved (`useUnsaved`), and drops
 * it only on that answer. So does the way to another page, which waits for that answer (P-401).
 */
export function Closable({ title, within, onClose, children }: ClosableProps) {
  const unsaved = useRef(false);
  const saving = useRef(false);
  // Who waits for the answer to a save that is out.
  const waiters = useRef<Array<() => void>>([]);
  const [asking, setAsking] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const closing = useMemo(
    () => ({
      hold: (holds: boolean, saves: boolean) => {
        unsaved.current = holds;
        saving.current = saves;
        if (saves || waiters.current.length === 0) return;
        // Once the form has said all that changed with the answer.
        window.setTimeout(() => {
          if (saving.current) return;
          for (const tell of waiters.current.splice(0)) tell();
        });
      },
      leave: () => {
        if (saving.current || unsaved.current || holdsWords(within.current)) setAsking(true);
        else close.current();
      },
    }),
    [within],
  );
  // A form does not save by itself: where it holds something, the page stays, and asks. The words
  // of a search are done with where the person follows a link that the search found.
  const loses = () =>
    unsaved.current || (holdsWords(within.current) && !followsLinkOf(within.current));
  /** Wait for a save that is out. Answers whether nothing of the form would be lost. */
  async function settle(): Promise<boolean> {
    if (saving.current) await new Promise<void>((done) => waiters.current.push(done));
    return !loses();
  }
  const form = useId();
  useAskedFirst(
    true,
    {
      name: title,
      form,
      settle,
      unsaved: () => saving.current || unsaved.current || holdsWords(within.current),
    },
    () => {},
  );
  // The answer is for the page, so there is one question: the first form that is not saved asks
  // it, and names all that would be lost.
  const way = useSyncExternalStore(waiting.subscribe, waiting.get, waiting.get);
  const asksForPage = way?.stayed && way.kept.find((box) => box.form)?.form === form;
  // The field that had the keyboard last has it again where the person stays on the page.
  const [stayed, setStayed] = useState(0);
  useEffect(() => {
    if (stayed === 0) return;
    last?.focus({ preventScroll: true });
    last?.scrollIntoView({ block: "center" });
  }, [stayed]);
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
      closing.leave();
    };
    const onFocus = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && !target.closest("dialog, button")) last = target;
    };
    form.addEventListener("keydown", onKey);
    form.addEventListener("focusin", onFocus);
    return () => {
      form.removeEventListener("keydown", onKey);
      form.removeEventListener("focusin", onFocus);
    };
  }, [within, closing]);
  return (
    <>
      <ClosingForm.Provider value={closing}>{children}</ClosingForm.Provider>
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
      {/* While its save is out, and the way to another page waits for that. */}
      {way && !way.stayed && saving.current && <PageWaits asked />}
      {asksForPage && (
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
      )}
    </>
  );
}
