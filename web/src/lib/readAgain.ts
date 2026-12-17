// What a page says of something it reads again and again, a job under way or the list that
// holds one, while the readings fail (0.9.23, P-360).

import { type ApiError, againIn } from "../api/client";
import { sentence } from "./problems";
import { waitAsTold } from "./watch";

/**
 * Why a reading failed, and when the page reads it again; `what` is what was read, `every`
 * how long the page waits after an answer before it reads again, in milliseconds, and
 * `shown` whether what was last read of it is on show. 0.9.25: a proxy's 429 is said as what
 * could not be read, and when the page tries again, which it does by itself (P-377).
 * 0.9.26: a busy server too, as About says both, where it was left its own words, which
 * asked the reader to try again (P-381 (3)).
 */
export function tryingText(what: string, error: ApiError, every: number, shown = true): string {
  const meanwhile = shown ? ", and shows it as last read" : "";
  return `The ${what} could not be read. ${againText(error, every, meanwhile)}`;
}

/**
 * Why a reading failed, for a page that reads it again by itself. The words of a request
 * with no answer ask the reader to try again: here the page does, and they are left out.
 */
function whyNotRead(error: ApiError): string {
  return error.status === 0 ? "The server could not be reached." : sentence(error.message);
}

/**
 * 0.9.26: why a reading failed, and when the page reads it again, for a page that does so by
 * itself, said once (P-381 (3)): About, and the Import page through `tryingText`. A busy
 * server and a proxy's 429 name a wait, which the page keeps: it says when it tries again,
 * in place of their words that ask the reader to. That is the wait the page keeps, `every`
 * milliseconds after the failure or as long as the answer names. Any other failure says
 * why, and that the page goes on trying, and what it does `meanwhile`.
 */
export function againText(error: ApiError, every: number, meanwhile = ""): string {
  const when = `This page tries again ${againIn(waitAsTold(every, error) / 1000)}.`;
  if (error.busy) return `The server is busy. ${when}`;
  if (error.status === 429) return when;
  return `${whyNotRead(error)} This page goes on trying${meanwhile}.`;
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
