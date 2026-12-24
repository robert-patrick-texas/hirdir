// What a form is given by what opened it and can close it (P-399): it says whether it holds
// something that is not saved, and draws Close beside its own buttons, where Save is in reach.
// A form that stands on its page from the start is given none of this, and has no Close.

import { createContext, useContext, useEffect } from "react";

export interface Closing {
  /** Whether the form holds something that a person typed or chose and that is not saved. */
  hold: (unsaved: boolean) => void;
  /** Close the form, which asks first where something is not saved. */
  leave: () => void;
}

export const ClosingForm = createContext<Closing | null>(null);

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
