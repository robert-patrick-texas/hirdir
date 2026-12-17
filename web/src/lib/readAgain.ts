// What a page says of something it reads again and again, a job under way or the list that
// holds one, while the readings fail (0.9.23, P-360).

import { type ApiError, againIn, BUSY_WORDS } from "../api/client";
import { sentence } from "./problems";

/**
 * Why a reading failed, and that the page goes on trying; `what` is what was read, and
 * `shown` whether what was last read of it is on show. A busy server says itself when to
 * try again, and is left its own words (P-265). 0.9.25: a proxy's 429 is said as what could
 * not be read, and when the page tries again, which it does by itself (P-377).
 */
export function tryingText(what: string, error: ApiError, shown = true): string {
  if (error.busy) return sentence(error.message);
  if (error.status === 429) {
    return `The ${what} could not be read. This page tries again ${againIn(error.retryAfter)}.`;
  }
  return `The ${what} could not be read. ${whyNotRead(error)} This page goes on trying${shown ? ", and shows it as last read" : ""}.`;
}

/**
 * Why a reading failed, for a page that reads it again by itself. The words of a request
 * with no answer ask the reader to try again: here the page does, and they are left out.
 */
export function whyNotRead(error: ApiError): string {
  return error.status === 0 ? "The server could not be reached." : sentence(error.message);
}

/**
 * 0.9.26: why About's measures were not read, and when the page reads them again, said once
 * (P-381 (3)). A busy server and a proxy's 429 name a wait, which the page keeps by itself:
 * it says when it tries again, `seconds` after the failure, in place of their words that ask
 * the reader to. Any other failure says why, and that the page goes on trying.
 */
export function againText(error: ApiError, seconds: number): string {
  const when = `This page tries again ${againIn(seconds)}.`;
  if (error.busy) return `${BUSY_WORDS} ${when}`;
  if (error.status === 429) return when;
  return `${whyNotRead(error)} This page goes on trying.`;
}

/** What the past imports do with the failure of their last reading. */
export interface ListFailure {
  /** Said as a failure that the page goes on trying. */
  trying: ApiError | null;
  /** Said as a refusal, which is not tried again by itself. */
  refused: ApiError | null;
  /** Whether the list is read again by the clock. */
  again: boolean;
}

/**
 * 0.9.25: who speaks of a failure on the Import page, in one rule (P-374): the job's part,
 * while a job is followed above the past imports, and the past imports only where none is.
 * Beside a followed job the list says nothing of its own failure, and is read again until
 * a reading is answered. Where none is followed, a list that holds a job under way says its
 * failure and goes on trying, and one that holds none says it as a refusal, and is not read
 * again by itself. A list that holds a job under way is read again whatever it says.
 */
export function listFailure(
  failure: ApiError | null,
  followed: boolean,
  underWay: boolean,
): ListFailure {
  const said = followed ? null : failure;
  return {
    trying: underWay ? said : null,
    refused: underWay ? null : said,
    again: underWay || (followed && failure !== null),
  };
}
