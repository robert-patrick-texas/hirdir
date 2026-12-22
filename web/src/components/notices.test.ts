// 0.9.27: the notices of an edit clash in the owner's words (P-387 (1)), and the kind of each
// notice by its class (P-387 (2)): a warning, in orange, is something to act on where nothing
// typed is wrong; an error, in red, is a value refused, the server out of reach or a fault
// of the server.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { meanwhileSaid, withNote } from "../lib/patch";
import { SavedList } from "./CapacityTry";
import { TextField } from "./Field";
import { GoesOnTrying } from "./GoesOnTrying";
import { Problem, StaleCause } from "./Problem";

// The Capacity Try's page sends through the API, which a test of its words does not need.
vi.mock("../api", () => ({ api: {} }));

const STALE = new ApiError({ status: 409, title: "Stale version", detail: "row_version is 3" });
const REFUSED = new ApiError({
  status: 422,
  title: "Invalid input",
  detail: "the circuit is retired: bring it back first",
});
const UNREACHED = new ApiError({ status: 0, title: "Network error" });
const FAULT = new ApiError({ status: 500, title: "Internal Server Error" });
const TOO_MANY = new ApiError({ status: 429, title: "Too Many Requests", retryAfter: 2 });
// The 503 of a change that waited for another to be stored, which the server does not flag
// as busy.
const WAITED = new ApiError({
  status: 503,
  title: "Busy",
  detail: "not saved: another change was being stored. Try again in a moment",
});
// A 503 of something in front of the server, with no problem of the server's.
const PROXY = new ApiError({ status: 503, title: "The server answered 503" });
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

/** The kind of the first notice in some markup, before the classes of the shared style. */
function classOf(markup: string): string | undefined {
  return /class="(alert alert-\w+)[^"]*"/.exec(markup)?.[1];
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

  // 0.9.27, the owner's answer of 2026-12-18: nothing typed is wrong, and the person waits.
  it("is a warning for a change refused because another was being stored", () => {
    expect(classOf(problem(WAITED))).toBe("alert alert-warn");
    expect(text(problem(WAITED))).toBe(
      "Busy. Not saved: another change was being stored. Try again in a moment.",
    );
  });

  it("is an error for a value refused, the server out of reach and a fault of the server", () => {
    expect(classOf(problem(REFUSED))).toBe("alert alert-error");
    expect(classOf(problem(UNREACHED))).toBe("alert alert-error");
    expect(classOf(problem(FAULT))).toBe("alert alert-error");
    expect(classOf(problem(PROXY))).toBe("alert alert-error");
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

// Review of round 3, pages-7: a Save of the Capacity Try that meets a setting changed after
// the Try and a value refused says each in its own kind, and "Not saved:" once in each.
describe("the settings a Save of the Capacity Try did not save", () => {
  const stale = {
    key: "default_site_weight" as const,
    value: "6",
    ok: false,
    message: "Not saved: settings changed after this Try. Try again.",
    stale: true,
  };
  const refused = {
    key: "stack_discount_pct" as const,
    value: "0",
    ok: false,
    message: "Must be greater than 0.",
  };
  const notices = (markup: string) =>
    [...markup.matchAll(/<div class="(alert alert-\w+)[^>]*>(.*?)<\/div>/g)].map(
      ([, kind, inner]) => [kind, text(inner ?? "")],
    );

  it("are a warning where each was changed after the Try, and an error where any was refused", () => {
    const markup = (saved: (typeof stale | typeof refused)[]) =>
      renderToStaticMarkup(createElement(SavedList, { saved }));
    expect(notices(markup([stale]))).toEqual([
      [
        "alert alert-warn",
        "default_site_weight: Not saved: settings changed after this Try. Try again.",
      ],
    ]);
    expect(notices(markup([stale, refused]))).toEqual([
      [
        "alert alert-warn",
        "default_site_weight: Not saved: settings changed after this Try. Try again.",
      ],
      ["alert alert-error", "Not saved:stack_discount_pct: Must be greater than 0."],
    ]);
  });
});
