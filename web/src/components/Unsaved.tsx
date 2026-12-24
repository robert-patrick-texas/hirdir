// A form that a press opened, with the button that closes it (P-402). What the form still holds
// unsaved is told to that button, which then asks before it lets go of what was typed.

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { AskFirst } from "./AskFirst";

const Told = createContext<(unsaved: boolean) => void>(() => {});

/** Tell the button that closes the form, where the form has one, whether it holds a change. */
export function useUnsaved(unsaved: boolean): void {
  const tell = useContext(Told);
  useEffect(() => {
    tell(unsaved);
    return () => tell(false);
  }, [tell, unsaved]);
}

interface ClosableProps {
  /** What the form is called, as its heading has it. */
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** A form with Close beneath it: nothing typed in it is lost by Close without a question. */
export function Closable({ title, onClose, children }: ClosableProps) {
  const [unsaved, setUnsaved] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <Told.Provider value={setUnsaved}>
      {children}
      <p className="form-close">
        <button type="button" onClick={() => (unsaved ? setAsking(true) : onClose())}>
          Close
        </button>
      </p>
      {asking && (
        <AskFirst
          title="Close without saving?"
          confirmLabel="Close without saving"
          onConfirm={onClose}
          onCancel={() => setAsking(false)}
        >
          <p>What you changed under “{title}” is not saved. It goes when the form closes.</p>
        </AskFirst>
      )}
    </Told.Provider>
  );
}
