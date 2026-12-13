import { describe, expect, it } from "vitest";
import { ApiError, type BusyServer } from "../api/client";
import {
  type Failures,
  type Following,
  failuresNext,
  listSays,
  NO_FAILURES,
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
    let error: ApiError | null = null;
    return {
      /** How the job is read now; the list itself has nothing new. */
      job(following: Following) {
        failures = failuresNext(failures, error, false, following);
        return listSays(failures, following);
      },
      /** Read the list again: its error goes as it begins, and what is said is given as it ends. */
      read(failure: ApiError | null, following: Following) {
        const before = listSays(failures, following);
        error = null;
        failures = failuresNext(failures, error, true, following);
        expect(listSays(failures, following), "said of as it is read again").toBe(before);
        error = failure;
        failures = failuresNext(failures, error, false, following);
        return listSays(failures, following);
      },
    };
  }

  it("is the failure at once where no job is followed, until a reading is answered", () => {
    const past = list();
    const first = unreached();
    expect(past.read(first, null)).toBe(first);
    const second = unreached();
    expect(past.read(second, null)).toBe(second);
    expect(past.read(null, null)).toBeNull();
  });

  it("is nothing while the job's part says it, whichever of the two fails first", () => {
    const past = list();
    // The list failed first: it waits for the job's next reading.
    expect(past.read(unreached(), "read")).toBeNull();
    expect(past.job("unread")).toBeNull();
    expect(past.read(unreached(), "unread")).toBeNull();
    expect(past.read(unreached(), "unread")).toBeNull();
    // The job is read again before the list is: nor does the old failure come out then.
    expect(past.job("read")).toBeNull();
    expect(past.read(null, "read")).toBeNull();
    expect(past.read(unreached(), "unread")).toBeNull();
    expect(past.job(null), "the job ended at its first good answer").toBeNull();
  });

  it("is its own failure where the job can be read", () => {
    const past = list();
    expect(past.read(unreached(), "read")).toBeNull();
    expect(past.job("read")).toBeNull();
    const second = unreached();
    expect(past.read(second, "read")).toBe(second);
    expect(past.read(null, "read")).toBeNull();
  });
});
