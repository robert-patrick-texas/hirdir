// What a form is given by what opened it and can close it (P-399, P-402): it says whether it holds
// something that is not saved, and draws Close beside its own buttons, where Save is in reach.
// A form that stands on its page from the start is given none of this, and has no Close.

import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { leaveNow, stayHere, waiting } from "../lib/leaving";
import { AskFirst } from "./AskFirst";
import { useAskedFirst } from "./Leaving";

interface Closing {
  /** Whether the form holds something that a person typed or chose and that is not saved. */
  hold: (unsaved: boolean) => void;
  /** Close the form, which asks first where something is not saved. */
  leave: () => void;
}

const ClosingForm = createContext<Closing | null>(null);

/** Say to what opened the form whether it holds something that is not saved. */
export function useUnsaved(unsaved: boolean): void {
  const hold = useContext(ClosingForm)?.hold;
  useEffect(() => {
    hold?.(unsaved);
    return () => hold?.(false);
  }, [hold, unsaved]);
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
  const [asking, setAsking] = useState<"close" | "page" | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const closing = useMemo(
    () => ({
      hold: (holds: boolean) => {
        unsaved.current = holds;
      },
      leave: () => {
        if (unsaved.current || holdsWords(within.current)) setAsking("close");
        else close.current();
      },
    }),
    [within],
  );
  const holds = () => unsaved.current || holdsWords(within.current);
  // A form does not save by itself: where it holds something, the page stays, and asks. The words
  // of a search are done with where the person follows a link that the search found.
  const loses = () => unsaved.current || (holds() && !followsLinkOf(within.current));
  useAskedFirst(true, { settle: async () => !loses(), unsaved: holds }, () =>
    setAsking(loses() ? "page" : null),
  );
  // One answer is for the page: where two forms ask, the question of the other goes with it.
  const waits = useSyncExternalStore(waiting.subscribe, waiting.get, waiting.get)?.stayed === true;
  // The field that had the keyboard last has it again where the person stays on the page.
  const last = useRef<HTMLElement | null>(null);
  const [stayed, setStayed] = useState(0);
  useEffect(() => {
    if (stayed === 0) return;
    last.current?.focus({ preventScroll: true });
    last.current?.scrollIntoView({ block: "center" });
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
      if (target instanceof HTMLElement && !target.closest("dialog, button")) last.current = target;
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
      {asking === "close" && (
        <AskFirst
          title="Close the form without saving?"
          confirmLabel="Close without saving"
          onConfirm={() => {
            setAsking(null);
            onClose();
          }}
          onCancel={() => setAsking(null)}
        >
          <p>What is typed or chosen in {title}, and not saved, is dropped.</p>
        </AskFirst>
      )}
      {asking === "page" && waits && (
        <AskFirst
          title="Leave the page without saving?"
          confirmLabel="Leave without saving"
          onConfirm={() => {
            setAsking(null);
            leaveNow();
          }}
          onCancel={() => {
            setAsking(null);
            stayHere();
            setStayed((count) => count + 1);
          }}
        >
          <p>What is typed or chosen in {title}, and not saved, is dropped.</p>
        </AskFirst>
      )}
    </>
  );
}
