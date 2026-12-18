// 0.9.27: the notices of an edit clash in the owner's words (P-387 (1)), and the kind of each
// notice by its class (P-387 (2)): a warning, in orange, is something to act on where nothing
// typed is wrong; an error, in red, is a value refused, the server out of reach or a fault
// of the server.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { meanwhileSaid, withNote } from "../lib/patch";
import { TextField } from "./Field";
import { GoesOnTrying } from "./GoesOnTrying";
import { Problem, StaleCause } from "./Problem";

const STALE = new ApiError({ status: 409, title: "Stale version", detail: "row_version is 3" });
const REFUSED = new ApiError({
  status: 422,
  title: "Invalid input",
  detail: "the circuit is retired: bring it back first",
});
const UNREACHED = new ApiError({ status: 0, title: "Network error" });
const FAULT = new ApiError({ status: 500, title: "Internal Server Error" });
const TOO_MANY = new ApiError({ status: 429, title: "Too Many Requests", retryAfter: 2 });
const BUSY = new ApiError({
  status: 503,
  title: "Service Unavailable",
  busy: { health: "busy", because: [], refusing: "reads", retry_after: 5 },
});

/** The page's markup of a Problem, in a page that names a cause of a stale refusal or none. */
function problem(error: ApiError, cause = ""): string {
  const shown = createElement(Problem, { error, onReload: () => {} });
  return renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(StaleCause, { value: () => cause }, shown)),
  );
}

/** The text a person reads in some markup. */
function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

/** The classes of the first notice in some markup. */
function classOf(markup: string): string | undefined {
  return /class="(alert [^"]*)"/.exec(markup)?.[1];
}

describe("the words of a stale save (P-387 (1))", () => {
  it("are the owner's, whole, with Reload", () => {
    expect(text(problem(STALE))).toBe(
      "Record changed. Not saved: someone else changed it first. Reload, then try again.Reload",
    );
  });

  it("name a term that has begun where the page gives that cause", () => {
    const cause = "Not saved: someone else changed it, or its next term began 2027-01-01.";
    expect(text(problem(STALE, cause))).toBe(
      "Record changed. Not saved: someone else changed it, or its next term began 2027-01-01. Reload, then try again.Reload",
    );
  });
});

describe("the kind of a notice, by its class (P-387 (2))", () => {
  it("is a warning for a stale save, a busy server and too many requests", () => {
    expect(classOf(problem(STALE))).toBe("alert alert-warn");
    expect(classOf(problem(BUSY))).toBe("alert alert-warn");
    expect(classOf(problem(TOO_MANY))).toBe("alert alert-warn");
  });

  it("is an error for a value refused, the server out of reach and a fault of the server", () => {
    expect(classOf(problem(REFUSED))).toBe("alert alert-error");
    expect(classOf(problem(UNREACHED))).toBe("alert alert-error");
    expect(classOf(problem(FAULT))).toBe("alert alert-error");
  });

  it("is the same where a page goes on trying: out of reach an error, busy a warning", () => {
    const trying = (error: ApiError) =>
      renderToStaticMarkup(createElement(GoesOnTrying, { what: "import", every: 1000, error }));
    expect(classOf(trying(UNREACHED))).toBe("alert alert-error");
    expect(classOf(trying(BUSY))).toBe("alert alert-warn");
  });
});

describe("the note beneath a field someone else changed meanwhile (P-387)", () => {
  it("is in the colour of a warning, and its hint after it is not", () => {
    const markup = renderToStaticMarkup(
      createElement(TextField, {
        label: "Position",
        name: "position",
        value: "Slot 4",
        onChange: () => {},
        hint: withNote(meanwhileSaid("Slot 3"), "Where in the item it is."),
      }),
    );
    expect(markup).toContain(
      '<span class="warn-words">Changed, now “Slot 3”. Save replaces it.</span> Where in the item it is.',
    );
  });
});
