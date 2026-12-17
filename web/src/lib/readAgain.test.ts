import { describe, expect, it } from "vitest";
import { ApiError, type BusyServer } from "../api/client";
import { againText, listFailure, tryingText } from "./readAgain";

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
  });

  it("0.9.25: says of a proxy's 429 that the page tries again, and when (P-377)", () => {
    expect(
      tryingText("import", new ApiError({ status: 429, title: "Too many", retryAfter: 6 })),
    ).toBe("The import could not be read. This page tries again in 6 seconds.");
    expect(tryingText("list", new ApiError({ status: 429, title: "Too Many Requests" }))).toBe(
      "The list could not be read. This page tries again shortly.",
    );
  });
});

describe("0.9.26: why About's measures were not read, and when it tries again (P-381 (3))", () => {
  it("says of a proxy's 429 when the page tries again, and not to try again", () => {
    const error = new ApiError({ status: 429, title: "Too Many Requests", retryAfter: 37 });
    expect(againText(error, 37)).toBe("This page tries again in 37 seconds.");
  });

  it("keeps of a busy server's words that it is busy, and says when the page tries again", () => {
    const busy: BusyServer = { health: "busy", because: [], refusing: "reads", retry_after: 5 };
    const error = new ApiError({ status: 503, title: "Busy", retryAfter: 5, busy });
    expect(againText(error, 5)).toBe("The server is busy. This page tries again in 5 seconds.");
  });

  it("says a wait of more than 90 seconds in minutes", () => {
    const error = new ApiError({ status: 429, title: "Too Many Requests", retryAfter: 3600 });
    expect(againText(error, 3600)).toBe("This page tries again in 60 minutes.");
    expect(againText(error, 90)).toBe("This page tries again in 90 seconds.");
  });

  it("says why any other reading failed, and that the page goes on trying", () => {
    expect(againText(unreached(), 5)).toBe(
      "The server could not be reached. This page goes on trying.",
    );
    const error = new ApiError({ status: 502, title: "The server answered 502" });
    expect(againText(error, 5)).toBe("The server answered 502. This page goes on trying.");
  });
});

describe("0.9.25: who speaks of a failure of the past imports, in one rule (P-374)", () => {
  const failure = unreached();
  // Whether a job is followed on the page, whether the list holds one under way, and what
  // the list does: says its failure as going on trying, or as a refusal, and reads again.
  const cases: Array<[followed: boolean, underWay: boolean, said: string, again: boolean]> = [
    [false, false, "refused", false],
    [false, true, "trying", true],
    // Beside a followed job the list says nothing, and is read again until it is answered.
    [true, false, "nothing", true],
    [true, true, "nothing", true],
  ];
  it.each(cases)(
    "a job followed %s, one of the list under way %s: %s, read again %s",
    (followed, underWay, said, again) => {
      const what = listFailure(failure, followed, underWay);
      const saying = what.trying ? "trying" : what.refused ? "refused" : "nothing";
      expect({ said: saying, again: what.again }).toEqual({ said, again });
      expect(what.trying ?? what.refused ?? failure).toBe(failure);
    },
  );

  it("says nothing where nothing failed, and reads again only what is under way", () => {
    for (const followed of [false, true]) {
      for (const underWay of [false, true]) {
        expect(listFailure(null, followed, underWay)).toEqual({
          trying: null,
          refused: null,
          again: underWay,
        });
      }
    }
  });
});
