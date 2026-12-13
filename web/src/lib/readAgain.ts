// What a page says of something it reads again and again, a job under way or the list that
// holds one, while the readings fail (0.9.23, P-360).

import type { ApiError } from "../api/client";
import { sentence } from "./problems";

/**
 * Why a reading failed, and that the page goes on trying; `what` is what was read. A
 * busy server says itself when to try again, and is left its own words (P-265).
 */
export function tryingText(what: string, error: ApiError): string {
  const why = sentence(error.message);
  if (error.busy || error.status === 429) return why;
  // The words of a request with no answer ask the reader to try again: here the page does.
  return `The ${what} could not be read. ${error.status === 0 ? "The server could not be reached." : why} This page goes on trying, and shows it as last read.`;
}

/** How the job on the page is being read again and again; null where none is. */
export type Following = "read" | "unread" | null;

/** The readings of the list of jobs that have failed in a row, apart from the job's own. */
export interface Failures {
  last: ApiError | null;
  count: number;
}

export const NO_FAILURES: Failures = { last: null, count: 0 };

/**
 * The failures once `error` is what the list has: the same error is the same reading, and
 * none while it is read again (`reading`) says nothing yet. While the job cannot be read
 * either, a failure is the server's and not the list's own, and is not counted.
 */
export function failuresNext(
  was: Failures,
  error: ApiError | null,
  reading: boolean,
  job: Following,
): Failures {
  if (job === "unread")
    return was.count === 0 && was.last === error ? was : { last: error, count: 0 };
  if (error === null) return reading || was === NO_FAILURES ? was : NO_FAILURES;
  return was.last === error ? was : { last: error, count: was.count + 1 };
}

/**
 * What the list says of its failures: nothing that the job's part says. The job is read
 * twice as often, so where one is followed the first failure waits for the second: by then
 * the job has been read, or its part says that the server is out of reach.
 */
export function listSays({ last, count }: Failures, job: Following): ApiError | null {
  return count >= (job === null ? 1 : 2) ? last : null;
}
