import { describe, expect, it } from "vitest";
import { ApiError, type BusyServer } from "../api/client";
import {
  type Failures,
  type Following,
  failuresNext,
  listSays,
  NO_FAILURES,
  triesAgain,
  tryingText,
} from "./readAgain";

const unreached = () =>
  new ApiError({
    status: 0,
    title: "No answer",
    detail: "The server could not be reached. Check the connection and try again.",
  });

describe("why a reading failed, where the page goes on trying (P-360)", () => {
  it("says that the server is out of reach, and not to try again: the page does", () => {
    expect(tryingText("import", unreached())).toBe(
      "The import could not be read. The server could not be reached. This page goes on trying, and shows it as last read.",
    );
  });

  it("says nothing of what was last read where nothing was", () => {
    expect(tryingText("list", unreached(), false)).toBe(
      "The list could not be read. The server could not be reached. This page goes on trying.",
    );
  });

  it("says what else it was, as a proxy's answer while the server starts", () => {
    const error = new ApiError({ status: 502, title: "The server answered 502" });
    expect(tryingText("list", error)).toBe(
      "The list could not be read. The server answered 502. This page goes on trying, and shows it as last read.",
    );
  });

  it("leaves a busy server its own words, which say when to try again (P-265)", () => {
    const busy: BusyServer = { health: "busy", because: [], refusing: "reads", retry_after: 5 };
    expect(
      tryingText("import", new ApiError({ status: 503, title: "Busy", retryAfter: 5, busy })),
    ).toBe("The server is busy and did not answer this. Try again in 5 seconds.");
    expect(
      tryingText("import", new ApiError({ status: 429, title: "Too many", retryAfter: 9 })),
    ).toBe("Too many attempts. Try again in 9 seconds.");
  });
});

describe("what the past imports say of their own readings that fail (P-360)", () => {
  /** A list that is read again and again beside a job that may be followed. */
  function list() {
    let failures: Failures = NO_FAILURES;
    let of = "files";
    let error: ApiError | null = null;
    const next = (reading: boolean, following: Following) => {
      failures = failuresNext(failures, of, error, reading, following);
      return listSays(failures, following);
    };
    return {
      /** How the job is read now; the list itself has nothing new. */
      job: (following: Following) => next(false, following),
      /** Read the list again: its error goes as it begins, and what is said is given as it ends. */
      read(failure: ApiError | null, following: Following) {
        const before = listSays(failures, following);
        error = null;
        expect(next(true, following), "said of as it is read again").toBe(before);
        error = failure;
        return next(false, following);
      },
      /** Ask for another list. */
      ask(another: string, following: Following) {
        of = another;
        error = null;
        return next(true, following);
      },
      tries: (following: Following) => triesAgain(failures, following),
    };
  }

  it("is the failure at once where no job is followed, until a reading is answered", () => {
    const past = list();
    const first = unreached();
    expect(past.read(first, null)).toBe(first);
    expect(past.tries(null), "it is not tried again by itself").toBe(false);
    const second = unreached();
    expect(past.read(second, null)).toBe(second);
    expect(past.read(null, null)).toBeNull();
  });

  it("is nothing while the job's part says it, whichever of the two fails first", () => {
    const past = list();
    // The list failed first, and again: no answer of the job has come since, slow as it is.
    expect(past.read(unreached(), 5)).toBeNull();
    expect(past.read(unreached(), 5)).toBeNull();
    // One has, which may have been asked for before.
    expect(past.job(6)).toBeNull();
    expect(past.job("unread")).toBeNull();
    expect(past.read(unreached(), "unread")).toBeNull();
    // The job is read again before the list is: nor does the old failure come out then.
    for (const answers of [8, 9, 10]) expect(past.job(answers)).toBeNull();
    expect(past.read(null, 11)).toBeNull();
    expect(past.read(unreached(), "unread")).toBeNull();
    expect(past.job(null), "the job ended at its first good answer").toBeNull();
  });

  it("is its own failure where the job can be read after it", () => {
    const past = list();
    const first = unreached();
    expect(past.read(first, 5)).toBeNull();
    expect(past.tries(5)).toBe(true);
    expect(past.job(6)).toBeNull();
    expect(past.job(7)).toBe(first);
    const second = unreached();
    expect(past.read(second, 8)).toBe(second);
    expect(past.read(null, 9)).toBeNull();
    expect(past.tries(9)).toBe(false);
  });

  it("is not that of the list that was asked for before", () => {
    const past = list();
    expect(past.read(unreached(), null)).not.toBeNull();
    expect(past.ask("bulk edits", null)).toBeNull();
    const own = unreached();
    expect(past.read(own, null)).toBe(own);
  });

  it("is tried again where the job's part said it, and said where that part has gone", () => {
    const past = list();
    expect(past.read(unreached(), "unread")).toBeNull();
    expect(past.tries("unread")).toBe(true);
    // The job was left meanwhile: nothing says it now, so the list is read once more.
    expect(past.job(null)).toBeNull();
    expect(past.tries(null)).toBe(true);
    const again = unreached();
    expect(past.read(again, null)).toBe(again);
    expect(past.tries(null)).toBe(false);
  });
});
