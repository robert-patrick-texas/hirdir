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
} from "react";
import { AskFirst } from "./AskFirst";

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
 * it only on that answer.
 */
export function Closable({ title, within, onClose, children }: ClosableProps) {
  const unsaved = useRef(false);
  const [asking, setAsking] = useState(false);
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
        if (unsaved.current || holdsWords(within.current)) setAsking(true);
        else close.current();
      },
    }),
    [within],
  );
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
    form.addEventListener("keydown", onKey);
    return () => form.removeEventListener("keydown", onKey);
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
    </>
  );
}
