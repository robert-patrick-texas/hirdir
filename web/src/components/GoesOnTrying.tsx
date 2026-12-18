import { useLayoutEffect, useRef, useState } from "react";
import type { ApiError } from "../api/client";
import { askAgain, canAskAgain, noticeClass } from "../lib/hooks";
import { keyboardLost } from "../lib/keyboard";
import { tryingText } from "../lib/readAgain";
import { useSaid } from "../lib/said";

interface GoesOnTryingProps {
  what: string;
  /** How long the page waits after an answer before it reads again, in milliseconds. */
  every: number;
  /** The last reading's, until one is answered. */
  error: ApiError | null;
  /** Whether what was last read is on show. */
  shown?: boolean;
}

/**
 * 0.9.23: that something the page reads again and again could not be read, and that the
 * page goes on trying (P-360): a job that is followed, or the list that holds one. What is
 * heard is apart from what is on show, as in `ApplyPreview`: the words of the first reading
 * that failed, once, however many fail after it; and once more where a busy server, which
 * says when to try again, is then out of reach.
 */
export function GoesOnTrying({ what, every, error, shown = true }: GoesOnTryingProps) {
  const [heard, setHeard] = useState({ words: "", busy: false });
  const busy = !!error?.busy;
  const keeps = heard.words !== "" && (busy || !heard.busy);
  const words = !error ? "" : keeps ? heard.words : tryingText(what, error, every, shown);
  if (words !== heard.words) setHeard({ words, busy });
  const said = useSaid(words, false);
  return (
    <>
      <p className="visually-hidden" role="status" aria-live="polite" data-testid="trying-said">
        {said}
      </p>
      {error && (
        <div className={noticeClass(error)} data-testid="trying" data-status={error.status}>
          <p>{tryingText(what, error, every, shown)}</p>
          {canAskAgain(error) && <TryAgain />}
        </div>
      )}
    </>
  );
}

/**
 * A read that a busy server did not answer, asked again at once (P-265). Where the keyboard
 * is on the button as it goes, it is put on the heading of the part, the element marked
 * `data-job-home`, or on the first button of a part that has none.
 */
function TryAgain() {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    // Run as the button goes, while it is still on the page.
    return () => {
      if (!button || document.activeElement !== button) return;
      const part = button.closest("section, .bulk-preview");
      requestAnimationFrame(() => {
        if (!keyboardLost()) return;
        part
          ?.querySelector<HTMLElement>("[data-job-home], button:not(:disabled)")
          ?.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <p>
      <button type="button" ref={ref} onClick={askAgain}>
        Try again
      </button>
    </p>
  );
}
