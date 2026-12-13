// What a page says of something it reads again and again, a job under way or the list that
// holds one, while the readings fail (0.9.23, P-360).

import type { ApiError } from "../api/client";
import { sentence } from "./problems";

/**
 * Why a reading failed, and that the page goes on trying; `what` is what was read, and
 * `shown` whether what was last read of it is on show. A busy server says itself when to
 * try again, and is left its own words (P-265).
 */
export function tryingText(what: string, error: ApiError, shown = true): string {
  const why = sentence(error.message);
  if (error.busy || error.status === 429) return why;
  // The words of a request with no answer ask the reader to try again: here the page does.
  return `The ${what} could not be read. ${error.status === 0 ? "The server could not be reached." : why} This page goes on trying${shown ? ", and shows it as last read" : ""}.`;
}

/**
 * How the job on the page is read again and again: how many answers have come, where the
 * last was good, or that it could not be read; null where none is followed.
 */
export type Following = number | "unread" | null;

/** The readings of the list of jobs that failed since the last that did not. */
export interface Failures {
  /** The list that was asked for: the failures of another are none of this one. */
  of: string;
  last: ApiError | null;
  /**
   * The list says it from this answer of the job on, and at once where none is followed.
   * Null where it says nothing: none failed, or the job's part says it.
   */
  from: number | null;
}

export const NO_FAILURES: Failures = { of: "", last: null, from: null };

/**
 * The failures once `error` is what the list `of` has: the same error is the same reading,
 * and none while it is read again (`reading`) says nothing yet.
 *
 * What fails while the job cannot be read either is the server's, and is said by the job's
 * part. So a failure waits for two good answers of the job: the first may have been asked
 * for before it, and the second was not.
 */
export function failuresNext(
  was: Failures,
  of: string,
  error: ApiError | null,
  reading: boolean,
  job: Following,
): Failures {
  const same = was.of === of;
  let { last, from } = same ? was : NO_FAILURES;
  if (error !== null && error !== last) {
    last = error;
    from ??= typeof job === "number" ? job + 2 : 0;
  } else if (error === null && !reading) {
    last = null;
    from = null;
  }
  if (job === "unread") from = null;
  return same && last === was.last && from === was.from ? was : { of, last, from };
}

/** What the list says of its failures: nothing that the job's part says. */
export function listSays({ last, from }: Failures, job: Following): ApiError | null {
  return from !== null && (typeof job !== "number" || job >= from) ? last : null;
}

/** Whether a failure is tried again by itself: beside a job, and wherever nothing was said of it. */
export function triesAgain({ last, from }: Failures, job: Following): boolean {
  return last !== null && (job !== null || from === null);
}
