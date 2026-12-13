import { useState } from "react";
import type { ApiError } from "../api/client";
import { askAgain, canAskAgain } from "../lib/hooks";
import { tryingText } from "../lib/readAgain";
import { useSaid } from "../lib/said";

/**
 * 0.9.23: that something the page reads again and again could not be read, and that the
 * page goes on trying (P-360): a job that is followed, or the list that holds one. `error`
 * is the last reading's, until one is answered. What is heard is apart from what is on
 * show, as in `ApplyPreview`: the words of the first reading that failed, once, however
 * many fail after it.
 */
export function GoesOnTrying({ what, error }: { what: string; error: ApiError | null }) {
  const [first, setFirst] = useState("");
  const words = error ? first || tryingText(what, error) : "";
  if (words !== first) setFirst(words);
  const said = useSaid(words, false);
  return (
    <>
      <p className="visually-hidden" role="status" aria-live="polite" data-testid="trying-said">
        {said}
      </p>
      {error && (
        <div className="alert alert-warn" data-testid="trying" data-status={error.status}>
          <p>{tryingText(what, error)}</p>
          {/* A read that a busy server did not answer may be asked again at once (P-265). */}
          {canAskAgain(error) && (
            <p>
              <button type="button" onClick={askAgain}>
                Try again
              </button>
            </p>
          )}
        </div>
      )}
    </>
  );
}
