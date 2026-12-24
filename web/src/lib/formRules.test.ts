// Pins the answer of 0.9.25 (P-370): the rules of a form. 0.9.25 puts the rules of
// comparison of a form into one module, and has useAction().run answer { ok, error }
// (P-374 (2)). One table holds the two comparisons of a change, what a PATCH sends
// (buildPatch) and what the form counts as typed since it took the record (touched), over
// the same cases. Nine rows answered apart in 0.9.24, where touched() counted as typed what
// would send nothing: since round 2 each answers as buildPatch does. A blank is sent as
// null, which the server reads alike for every record since round 2: a clear for an
// optional field, a 422 for a required one; and No is a value, never a blank (P-373 (7)).

import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { Problem } from "../components/Problem";
import {
  type Action,
  alreadyRemoved,
  type Heard,
  hearChanges,
  noteReload,
  noticeClass,
  offersReload,
  outOfView,
  type Removed,
  removedMeanwhile,
  sendFor,
  staleAfterLost,
  useAction,
  useHeld,
  useLoad,
  useRemoved,
} from "./hooks";
import { NOTICE } from "./notice";
import {
  buildCreate,
  buildPatch,
  carryTyped,
  changedMeanwhile,
  type FieldSpec,
  type FormValue,
  type FormValues,
  formOf,
  holdsChange,
  localMoment,
  meanwhileNote,
  savedRecord,
  touched,
} from "./patch";

const stage = vi.hoisted(() => {
  // As much of a browser as React needs to run a hook in a part that draws nothing.
  const doc = {
    activeElement: null,
    body: null,
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  for (const [name, value] of Object.entries({
    window: globalThis,
    document: doc,
    HTMLIFrameElement: class {},
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: doc,
    textContent: "",
    firstChild: null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { container };
});

/** No change of the field is sent: it is left out of the body. */
const NOTHING = "(nothing sent)";

/** What a form with the one field sends for it, or what it says is wrong with it. */
function sends(built: { body: unknown; errors: Record<string, string> }, name = "field"): unknown {
  const error = built.errors[name];
  if (error !== undefined) return { error };
  const body = built.body as Record<string, unknown>;
  return name in body ? body[name] : NOTHING;
}

type Spec = Omit<FieldSpec, "name" | "label">;

interface Change {
  case: string;
  spec: Spec;
  /** What the record holds. */
  stored: unknown;
  /** What the form holds at Save. */
  typed: FormValue;
  /** What buildPatch sends for the field. */
  sends: unknown;
  /** Whether touched() counts the field as changed since the form took the record. */
  touched: boolean;
}

const BLANK = { error: "Required." };
const WHOLE = { error: "A whole number." };
const AMOUNT = { error: "A number that is not negative, with at most 2 digits after the point." };
const DATE = { error: "A date, as YYYY-MM-DD." };
const MOMENT = { error: "A day and a time of day." };
const COLOUR = {
  error: "In the form #1f6feb: a # and six of the digits 0 to 9 and the letters a to f.",
};
const SEEN = "2026-03-02T17:30:45Z";
const CHOICES = {
  options: [
    { value: "s", label: "Small" },
    { value: "l", label: "Large" },
  ],
};

const CHANGES: Change[] = [
  {
    case: "text left as it was",
    spec: { kind: "text" },
    stored: "Rack 4",
    typed: "Rack 4",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "text changed",
    spec: { kind: "text" },
    stored: "Rack 4",
    typed: "Rack 5",
    sends: "Rack 5",
    touched: true,
  },
  {
    case: "text with spaces around it",
    spec: { kind: "text" },
    stored: "Rack 4",
    typed: " Rack 4  ",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "text changed, with spaces around it",
    spec: { kind: "text" },
    stored: "Rack 4",
    typed: " Rack 5 ",
    sends: "Rack 5",
    touched: true,
  },
  {
    case: "text emptied",
    spec: { kind: "text" },
    stored: "Rack 4",
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "text of spaces only",
    spec: { kind: "text" },
    stored: "Rack 4",
    typed: "   ",
    sends: null,
    touched: true,
  },
  {
    case: "text: none held, none typed",
    spec: { kind: "text" },
    stored: null,
    typed: "",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "text: an empty string held, none typed",
    spec: { kind: "text" },
    stored: "",
    typed: "",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "required text emptied",
    spec: { kind: "text", required: true },
    stored: "Rack 4",
    typed: "",
    sends: BLANK,
    touched: true,
  },
  {
    case: "required text: none held, none typed",
    spec: { kind: "text", required: true },
    stored: null,
    typed: "",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "text longer than it may be",
    spec: { kind: "text", maxLength: 5 },
    stored: "Rack",
    typed: "Rack 12",
    sends: { error: "At most 5 characters: this has 7." },
    touched: true,
  },
  {
    case: "text held longer than it may be, left as it was",
    spec: { kind: "text", maxLength: 5 },
    stored: "Rack 12",
    typed: "Rack 12",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "text counted by characters, not by halves of one",
    spec: { kind: "text", maxLength: 3 },
    stored: null,
    typed: "😀😀😀",
    sends: "😀😀😀",
    touched: true,
  },
  {
    case: "several lines of text changed",
    spec: { kind: "longtext" },
    stored: "One",
    typed: "One\nTwo",
    sends: "One\nTwo",
    touched: true,
  },
  {
    case: "a whole number left as it was",
    spec: { kind: "integer" },
    stored: 12,
    typed: "12",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a whole number written with a zero before it",
    spec: { kind: "integer" },
    stored: 12,
    typed: "012",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a whole number changed",
    spec: { kind: "integer" },
    stored: 12,
    typed: "13",
    sends: 13,
    touched: true,
  },
  {
    case: "a whole number emptied",
    spec: { kind: "integer" },
    stored: 12,
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "a whole number with a point",
    spec: { kind: "integer" },
    stored: 12,
    typed: "1.5",
    sends: WHOLE,
    touched: true,
  },
  {
    case: "a whole number below zero",
    spec: { kind: "integer" },
    stored: 12,
    typed: "-3",
    sends: WHOLE,
    touched: true,
  },
  {
    case: "a whole number of 16 digits",
    spec: { kind: "integer" },
    stored: null,
    typed: "1234567890123456",
    sends: WHOLE,
    touched: true,
  },
  {
    case: "an amount left as it was",
    spec: { kind: "decimal" },
    stored: "18000.00",
    typed: "18000.00",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "an amount written without its zeros",
    spec: { kind: "decimal" },
    stored: "18000.00",
    typed: "18000",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "an amount written with other zeros",
    spec: { kind: "decimal" },
    stored: "18000.00",
    typed: "018000.0",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "an amount changed, sent as typed",
    spec: { kind: "decimal" },
    stored: "18000.00",
    typed: "18000.50",
    sends: "18000.50",
    touched: true,
  },
  {
    case: "an amount with three places where two may be",
    spec: { kind: "decimal" },
    stored: "1.00",
    typed: "1.234",
    sends: AMOUNT,
    touched: true,
  },
  {
    case: "an amount with three places where three may be",
    spec: { kind: "decimal", places: 3 },
    stored: null,
    typed: "1.234",
    sends: "1.234",
    touched: true,
  },
  {
    case: "an amount below zero",
    spec: { kind: "decimal" },
    stored: "1.00",
    typed: "-1",
    sends: AMOUNT,
    touched: true,
  },
  {
    case: "an amount with a comma",
    spec: { kind: "decimal" },
    stored: "1.00",
    typed: "1,5",
    sends: AMOUNT,
    touched: true,
  },
  {
    case: "an amount emptied",
    spec: { kind: "decimal" },
    stored: "1.00",
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "a date left as it was",
    spec: { kind: "date" },
    stored: "2026-03-02",
    typed: "2026-03-02",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a date changed",
    spec: { kind: "date" },
    stored: "2026-03-02",
    typed: "2026-04-01",
    sends: "2026-04-01",
    touched: true,
  },
  {
    case: "a date not as YYYY-MM-DD",
    spec: { kind: "date" },
    stored: "2026-03-02",
    typed: "2026-3-2",
    sends: DATE,
    touched: true,
  },
  {
    case: "a date emptied",
    spec: { kind: "date" },
    stored: "2026-03-02",
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "yes made no",
    spec: { kind: "boolean" },
    stored: true,
    typed: false,
    sends: false,
    touched: true,
  },
  {
    case: "no made yes",
    spec: { kind: "boolean" },
    stored: false,
    typed: true,
    sends: true,
    touched: true,
  },
  {
    case: "nothing held, left no",
    spec: { kind: "boolean" },
    stored: null,
    typed: false,
    sends: NOTHING,
    touched: false,
  },
  {
    case: "nothing held, made yes",
    spec: { kind: "boolean" },
    stored: null,
    typed: true,
    sends: true,
    touched: true,
  },
  {
    case: "a required yes made no",
    spec: { kind: "boolean", required: true },
    stored: true,
    typed: false,
    sends: false,
    touched: true,
  },
  {
    case: "yes, no or blank: blank left blank",
    spec: { kind: "tristate" },
    stored: null,
    typed: "",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "yes, no or blank: blank made yes",
    spec: { kind: "tristate" },
    stored: null,
    typed: "true",
    sends: true,
    touched: true,
  },
  {
    case: "yes, no or blank: yes made no",
    spec: { kind: "tristate" },
    stored: true,
    typed: "false",
    sends: false,
    touched: true,
  },
  {
    case: "yes, no or blank: no made blank",
    spec: { kind: "tristate" },
    stored: false,
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "a choice changed",
    spec: { kind: "choice", ...CHOICES },
    stored: "s",
    typed: "l",
    sends: "l",
    touched: true,
  },
  {
    case: "a choice emptied",
    spec: { kind: "choice", ...CHOICES },
    stored: "s",
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "lines left as they were",
    spec: { kind: "lines" },
    stored: ["a", "b"],
    typed: "a\nb",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "lines with spaces and empty lines",
    spec: { kind: "lines" },
    stored: ["a", "b"],
    typed: " a \n\n b \n",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "lines in another order",
    spec: { kind: "lines" },
    stored: ["a", "b"],
    typed: "b\na",
    sends: ["b", "a"],
    touched: true,
  },
  {
    case: "lines emptied",
    spec: { kind: "lines" },
    stored: ["a", "b"],
    typed: "",
    sends: [],
    touched: true,
  },
  {
    case: "lines: none held, none typed",
    spec: { kind: "lines" },
    stored: null,
    typed: "",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "required lines emptied",
    spec: { kind: "lines", required: true },
    stored: ["a"],
    typed: "",
    sends: BLANK,
    touched: true,
  },
  {
    case: "a set left as it was",
    spec: { kind: "set", ...CHOICES },
    stored: ["s", "l"],
    typed: ["s", "l"],
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a set in another order",
    spec: { kind: "set", ...CHOICES },
    stored: ["s", "l"],
    typed: ["l", "s"],
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a set with one taken out",
    spec: { kind: "set", ...CHOICES },
    stored: ["s", "l"],
    typed: ["s"],
    sends: ["s"],
    touched: true,
  },
  {
    case: "a set emptied",
    spec: { kind: "set", ...CHOICES },
    stored: ["s"],
    typed: [],
    sends: [],
    touched: true,
  },
  {
    case: "a required set emptied",
    spec: { kind: "set", required: true, ...CHOICES },
    stored: ["s"],
    typed: [],
    sends: BLANK,
    touched: true,
  },
  {
    case: "a colour in capitals",
    spec: { kind: "colour" },
    stored: "#1f6feb",
    typed: "#1F6FEB",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a colour given, sent in lower case",
    spec: { kind: "colour" },
    stored: null,
    typed: "#1F6FEB",
    sends: "#1f6feb",
    touched: true,
  },
  {
    case: "a colour by its name",
    spec: { kind: "colour" },
    stored: "#1f6feb",
    typed: "blue",
    sends: COLOUR,
    touched: true,
  },
  {
    case: "a colour emptied",
    spec: { kind: "colour" },
    stored: "#1f6feb",
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "a location changed",
    spec: { kind: "location" },
    stored: "LOC-000001",
    typed: "LOC-000002",
    sends: "LOC-000002",
    touched: true,
  },
  {
    case: "a location emptied",
    spec: { kind: "location" },
    stored: "LOC-000001",
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "a planned location changed",
    spec: { kind: "planned_location" },
    stored: null,
    typed: "LOC-000002",
    sends: "LOC-000002",
    touched: true,
  },
  {
    case: "a contact changed",
    spec: { kind: "contact" },
    stored: "CON-000001",
    typed: "CON-000002",
    sends: "CON-000002",
    touched: true,
  },
  {
    case: "an operator changed",
    spec: { kind: "operator" },
    stored: "OPR-000001",
    typed: "OPR-000002",
    sends: "OPR-000002",
    touched: true,
  },
  {
    case: "a catalog entry changed",
    spec: { kind: "entry" },
    stored: "CAT-000001",
    typed: "CAT-000002",
    sends: "CAT-000002",
    touched: true,
  },
  {
    case: "an item changed",
    spec: { kind: "item" },
    stored: "ITM-000001",
    typed: "ITM-000002",
    sends: "ITM-000002",
    touched: true,
  },
  {
    case: "a host changed",
    spec: { kind: "host" },
    stored: "item:ITM-000001",
    typed: "group:GRP-000001",
    sends: "group:GRP-000001",
    touched: true,
  },
  {
    case: "a moment left as the box shows it",
    spec: { kind: "moment" },
    stored: SEEN,
    typed: localMoment(SEEN),
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a moment changed, sent with its zone",
    spec: { kind: "moment" },
    stored: SEEN,
    typed: "2026-03-02T09:15",
    sends: new Date("2026-03-02T09:15").toISOString(),
    touched: true,
  },
  {
    case: "a moment with no time of day",
    spec: { kind: "moment" },
    stored: SEEN,
    typed: "2026-03-02",
    sends: MOMENT,
    touched: true,
  },
  {
    case: "a moment emptied",
    spec: { kind: "moment" },
    stored: SEEN,
    typed: "",
    sends: null,
    touched: true,
  },
  {
    case: "a field the form does not ask for",
    spec: { kind: "text", when: () => false },
    stored: "Rack 4",
    typed: "Rack 5",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a field not asked for, cleared with the change",
    spec: { kind: "text", when: () => false, clearedWhenNotAsked: true },
    stored: "Rack 4",
    typed: "Rack 4",
    sends: null,
    touched: false,
  },
  {
    case: "a field not asked for, cleared with the change, holding nothing",
    spec: { kind: "text", when: () => false, clearedWhenNotAsked: true },
    stored: null,
    typed: "",
    sends: NOTHING,
    touched: false,
  },
  {
    case: "a field shown as text to be read",
    spec: { kind: "text", shownAs: () => "As its host's" },
    stored: "SN-1",
    typed: "SN-2",
    sends: NOTHING,
    touched: false,
  },
];

// Pins today's answer for 0.9.25 (P-370).
describe("the two comparisons of a change: what a PATCH sends (buildPatch), and what is typed (touched)", () => {
  it.each(CHANGES)("$case", (row) => {
    const spec: FieldSpec = { name: "field", label: "Field", ...row.spec };
    const record = { row_version: 7, field: row.stored };
    const built = buildPatch([spec], record, { field: row.typed });
    expect(sends(built)).toEqual(row.sends);
    expect((built.body as { row_version: number }).row_version).toBe(7);
    expect(built.changed).toEqual(built.body && "field" in (built.body as object) ? ["field"] : []);
    const typed = touched([spec], formOf([spec], record), { field: row.typed });
    expect(typed.includes("field")).toBe(row.touched);
    // 0.9.25: the two are one rule: what sends nothing is not typed (P-374 (2)).
    expect(row.sends === NOTHING && row.touched).toBe(false);
  });
});

interface Made {
  case: string;
  spec: Spec;
  typed: FormValue;
  /** What buildCreate sends for the field. */
  sends: unknown;
}

const MADE: Made[] = [
  { case: "text given", spec: { kind: "text" }, typed: " Rack 4 ", sends: "Rack 4" },
  { case: "text left blank", spec: { kind: "text" }, typed: "", sends: NOTHING },
  { case: "text of spaces only", spec: { kind: "text" }, typed: "  ", sends: NOTHING },
  {
    case: "required text left blank",
    spec: { kind: "text", required: true },
    typed: "",
    sends: BLANK,
  },
  {
    case: "text longer than it may be",
    spec: { kind: "text", maxLength: 3 },
    typed: "Rack",
    sends: { error: "At most 3 characters: this has 4." },
  },
  { case: "a whole number", spec: { kind: "integer" }, typed: "042", sends: 42 },
  { case: "a whole number not in digits", spec: { kind: "integer" }, typed: "4e2", sends: WHOLE },
  {
    case: "an amount, sent as typed",
    spec: { kind: "decimal" },
    typed: "018000.50",
    sends: "018000.50",
  },
  {
    case: "an amount with too many places",
    spec: { kind: "decimal" },
    typed: "1.005",
    sends: AMOUNT,
  },
  { case: "a date", spec: { kind: "date" }, typed: "2026-03-02", sends: "2026-03-02" },
  { case: "a date not as YYYY-MM-DD", spec: { kind: "date" }, typed: "02/03/2026", sends: DATE },
  { case: "yes", spec: { kind: "boolean" }, typed: true, sends: true },
  // 0.9.25: No is a value, never a blank (P-373 (7)).
  { case: "no", spec: { kind: "boolean" }, typed: false, sends: false },
  { case: "a required no", spec: { kind: "boolean", required: true }, typed: false, sends: false },
  { case: "yes, no or blank: no", spec: { kind: "tristate" }, typed: "false", sends: false },
  { case: "yes, no or blank: yes", spec: { kind: "tristate" }, typed: "true", sends: true },
  { case: "yes, no or blank: blank", spec: { kind: "tristate" }, typed: "", sends: NOTHING },
  { case: "lines", spec: { kind: "lines" }, typed: " a \n\nb", sends: ["a", "b"] },
  { case: "no lines", spec: { kind: "lines" }, typed: "", sends: NOTHING },
  {
    case: "required, no lines",
    spec: { kind: "lines", required: true },
    typed: "\n \n",
    sends: BLANK,
  },
  { case: "a set", spec: { kind: "set", ...CHOICES }, typed: ["l", "s"], sends: ["l", "s"] },
  { case: "an empty set", spec: { kind: "set", ...CHOICES }, typed: [], sends: NOTHING },
  { case: "a colour", spec: { kind: "colour" }, typed: "#ABCDEF", sends: "#abcdef" },
  {
    case: "a moment",
    spec: { kind: "moment" },
    typed: "2026-03-02T09:15",
    sends: new Date("2026-03-02T09:15").toISOString(),
  },
  {
    case: "a field the form does not ask for",
    spec: { kind: "text", required: true, when: () => false },
    typed: "Rack 4",
    sends: NOTHING,
  },
  {
    case: "a field shown as text to be read",
    spec: { kind: "text", shownAs: () => "As its host's" },
    typed: "SN-1",
    sends: NOTHING,
  },
];

// Pins today's answer for 0.9.25 (P-370).
describe("what a new record sends (buildCreate): a blank and none are left out", () => {
  it.each(MADE)("$case", (row) => {
    const spec: FieldSpec = { name: "field", label: "Field", ...row.spec };
    const built = buildCreate([spec], { field: row.typed });
    expect(sends(built)).toEqual(row.sends);
    expect(built.changed).toEqual("field" in (built.body as object) ? ["field"] : []);
  });
});

// The country of an address: a blank stands for the United States beside another field of it.
const ADDRESS: FieldSpec[] = [
  {
    name: "country",
    label: "Country",
    kind: "text",
    blankAs: { value: "US", with: ["state", "city"] },
  },
  { name: "state", label: "State", kind: "text" },
  { name: "city", label: "City", kind: "text" },
];

interface Address {
  case: string;
  /** What the record holds; null for a new record. */
  record: { country: string | null; state: string | null; city: string | null } | null;
  typed: { country: string; state: string; city: string };
  body: Record<string, unknown>;
}

const ADDRESSES: Address[] = [
  {
    case: "new: a city alone takes the country a blank stands for",
    record: null,
    typed: { country: "", state: "", city: "Austin" },
    body: { country: "US", city: "Austin" },
  },
  {
    case: "new: nothing given sends nothing",
    record: null,
    typed: { country: "", state: "", city: "" },
    body: {},
  },
  {
    case: "new: the country a blank stands for, alone, sends nothing",
    record: null,
    typed: { country: "US", state: "", city: "" },
    body: {},
  },
  {
    case: "new: another country alone",
    record: null,
    typed: { country: "CA", state: "", city: "" },
    body: { country: "CA" },
  },
  {
    case: "change: a city given where none was takes the country too",
    record: { country: null, state: null, city: null },
    typed: { country: "", state: "", city: "Austin" },
    body: { country: "US", city: "Austin" },
  },
  {
    case: "change: a country emptied beside a city held sends nothing for it",
    record: { country: "CA", state: null, city: "Toronto" },
    typed: { country: "", state: "", city: "Toronto" },
    body: {},
  },
  {
    case: "change: the country a blank stands for, held alone, left so",
    record: { country: "US", state: null, city: null },
    typed: { country: "US", state: "", city: "" },
    body: {},
  },
  {
    case: "change: the city emptied beside it clears the country",
    record: { country: "US", state: null, city: "Austin" },
    typed: { country: "US", state: "", city: "" },
    body: { country: null, city: null },
  },
  {
    case: "change: another country",
    record: { country: "US", state: "TX", city: "Austin" },
    typed: { country: "CA", state: "", city: "Toronto" },
    body: { country: "CA", state: null, city: "Toronto" },
  },
];

// Pins today's answer for 0.9.25 (P-370).
describe("what an address sends for a blank country, new and changed (P-321 (8))", () => {
  it.each(ADDRESSES)("$case", (row) => {
    const built = row.record
      ? buildPatch(ADDRESS, { row_version: 2, ...row.record }, row.typed)
      : buildCreate(ADDRESS, row.typed);
    const { row_version: _, ...body } = built.body as Record<string, unknown>;
    expect(body).toEqual(row.body);
    expect(built.errors).toEqual({});
  });
});

// Pins today's answer for 0.9.25 (P-370).
describe("whether a form holds something to save or to undo (holdsChange)", () => {
  it.each([
    ["nothing changed", [], {}, false],
    ["a field changed", ["name"], {}, true],
    ["a field that cannot be sent as typed", [], { size: "A whole number." }, true],
  ] as const)("%s: %s", (_, changed, errors, holds) => {
    expect(holdsChange({ changed: [...changed], errors })).toBe(holds);
  });
});

// --- what is typed when the record is read again after a save --------------------------------

const FORM: FieldSpec[] = [
  { name: "name", label: "Name", kind: "text" },
  { name: "size", label: "Size", kind: "choice", ...CHOICES },
  { name: "spare", label: "Spare", kind: "boolean" },
  { name: "sizes", label: "Sizes", kind: "set", ...CHOICES },
];

const BEFORE = { row_version: 3, name: "Rack 4", size: "s", spare: false, sizes: ["s", "l"] };

interface Reread {
  case: string;
  /** What the person typed over the form as it took BEFORE. */
  typed: Partial<FormValues>;
  /** The record read again. */
  after: Record<string, unknown>;
  /** The form once it takes the record read again (carryTyped). */
  carried: FormValues;
  /** The fields that keep what was typed over what someone else saved (changedMeanwhile). */
  meanwhile: string[];
}

const TAKEN = formOf(FORM, BEFORE);

const REREADS: Reread[] = [
  {
    case: "nothing typed: every field takes the record",
    typed: {},
    after: { ...BEFORE, name: "Rack 9", spare: true },
    carried: { name: "Rack 9", size: "s", spare: true, sizes: ["s", "l"] },
    meanwhile: [],
  },
  {
    case: "typed, and the record changed elsewhere: the field keeps what was typed",
    typed: { name: "Rack 5" },
    after: { ...BEFORE, size: "l" },
    carried: { name: "Rack 5", size: "l", spare: false, sizes: ["s", "l"] },
    meanwhile: [],
  },
  {
    case: "typed, and someone else changed the same field",
    typed: { name: "Rack 5" },
    after: { ...BEFORE, name: "Rack 9" },
    carried: { name: "Rack 5", size: "s", spare: false, sizes: ["s", "l"] },
    meanwhile: ["name"],
  },
  {
    case: "typed, and someone else saved the same",
    typed: { name: "Rack 5" },
    after: { ...BEFORE, name: "Rack 5" },
    carried: { name: "Rack 5", size: "s", spare: false, sizes: ["s", "l"] },
    meanwhile: [],
  },
  {
    case: "typed back to what was taken: the field takes the record",
    typed: { name: "Rack 4" },
    after: { ...BEFORE, name: "Rack 9" },
    carried: { name: "Rack 9", size: "s", spare: false, sizes: ["s", "l"] },
    meanwhile: [],
  },
  {
    case: "a yes typed, and someone else emptied the choice",
    typed: { spare: true },
    after: { ...BEFORE, size: null },
    carried: { name: "Rack 4", size: "", spare: true, sizes: ["s", "l"] },
    meanwhile: [],
  },
  {
    // 0.9.25: the same set, which would send nothing, is no change (P-374 (2)).
    case: "a set in another order is no change: the field takes the record",
    typed: { sizes: ["l", "s"] },
    after: { ...BEFORE, sizes: ["s"] },
    carried: { name: "Rack 4", size: "s", spare: false, sizes: ["s"] },
    meanwhile: [],
  },
  {
    case: "a set emptied, and someone else emptied it too",
    typed: { sizes: [] },
    after: { ...BEFORE, sizes: [] },
    carried: { name: "Rack 4", size: "s", spare: false, sizes: [] },
    meanwhile: [],
  },
];

// Pins today's answer for 0.9.25 (P-370).
describe("a form of details that takes the record read again (carryTyped, changedMeanwhile)", () => {
  it.each(REREADS)("$case", (row) => {
    const values = { ...TAKEN, ...row.typed } as FormValues;
    expect(carryTyped(FORM, TAKEN, values, row.after)).toEqual(row.carried);
    expect(changedMeanwhile(FORM, TAKEN, values, row.after)).toEqual(row.meanwhile);
  });
});

// Pins today's answer for 0.9.25 (P-370).
describe("what is said under a field someone else changed meanwhile (meanwhileNote)", () => {
  const changed = (now: string) => `Changed, now “${now}”. Save replaces it.`;
  const emptied = "Changed, now blank. Save replaces it.";
  it.each([
    ["text", { kind: "text" }, "Rack 9", changed("Rack 9")],
    ["text emptied", { kind: "text" }, "", emptied],
    ["text that is not there", { kind: "text" }, undefined, emptied],
    ["a choice, by its label", { kind: "choice", ...CHOICES }, "l", changed("Large")],
    ["a choice with no label", { kind: "choice", ...CHOICES }, "m", changed("m")],
    ["yes", { kind: "boolean" }, true, changed("Yes")],
    ["no", { kind: "boolean" }, false, changed("No")],
    ["yes, no or blank: yes", { kind: "tristate" }, "true", changed("Yes")],
    ["yes, no or blank: no", { kind: "tristate" }, "false", changed("No")],
    ["yes, no or blank: blank", { kind: "tristate" }, "", emptied],
    ["a set, by its labels", { kind: "set", ...CHOICES }, ["l", "s"], changed("Large, Small")],
    ["an empty set", { kind: "set", ...CHOICES }, [], emptied],
  ] as [string, Spec, FormValue | undefined, string][])("%s", (_, spec, value, note) => {
    expect(meanwhileNote({ name: "field", label: "Field", ...spec }, value)).toBe(note);
  });
});

// Pins today's answer for 0.9.25 (P-370).
describe("the record as a save left it, before it is read again (savedRecord)", () => {
  const record = { row_version: 3, name: "Rack 4", size: "s" };
  const body = { row_version: 3, name: "Rack 5" };
  it.each([
    [
      "an answer with its version",
      { row_version: 4, name: "ignored" },
      { row_version: 4, name: "Rack 5", size: "s" },
    ],
    ["an answer with no version", { name: "Rack 5" }, record],
    ["an answer whose version is not a number", { row_version: "4" }, record],
    ["no answer", null, record],
    ["an answer that is not a record", 4, record],
  ] as const)("%s", (_, answer, saved) => {
    expect(savedRecord(record, body, answer)).toEqual(saved);
  });
});

// --- useAction ---------------------------------------------------------------------------------

/** A part that draws nothing and holds useAction, at a version of the record. */
function Part({ at, hid, seen }: { at: number; hid: string | undefined; seen: { now: Action } }) {
  const given = useAction(at, hid);
  useEffect(() => {
    seen.now = given;
  });
  return null;
}

/** useAction in a part that draws nothing, with what it gives after each change. */
async function action(version = 1, hid?: string) {
  const seen: { now: Action } = { now: undefined as unknown as Action };
  const root = createRoot(stage.container as unknown as Element);
  await act(async () => root.render(createElement(Part, { at: version, hid, seen })));
  return {
    get now() {
      return seen.now;
    },
    async version(at: number) {
      await act(async () => root.render(createElement(Part, { at, hid, seen })));
    },
    async run<T>(change: () => Promise<T>) {
      let answer: { ok: boolean; value?: T; error?: ApiError } | undefined;
      await act(async () => {
        answer = await seen.now.run(change);
        // "done" is told after the sender has gone on from its answer.
        await new Promise((done) => setTimeout(done, 0));
      });
      return answer;
    },
    leave: () => act(async () => root.unmount()),
  };
}

const refused = (status: number, title: string, detail = "") =>
  new ApiError({ status, title, detail });

// Pins today's answer for 0.9.25 (P-370).
describe("a change sent through useAction: run, busy and error", () => {
  it("answers ok with the value of a change that is done, and tells it sent and done", async () => {
    const heard: Heard[] = [];
    const stop = hearChanges((one) => heard.push(one));
    const part = await action();
    expect(await part.run(async () => ({ hid: "ITM-000001" }))).toMatchObject({
      ok: true,
      value: { hid: "ITM-000001" },
    });
    expect(part.now.error).toBeNull();
    expect(part.now.busy).toBe(false);
    expect(heard).toEqual(["sent", "done"]);
    stop();
    await part.leave();
  });

  it("answers not ok for a change that is refused, keeps the refusal, and tells it sent and refused", async () => {
    const heard: Heard[] = [];
    const stop = hearChanges((one) => heard.push(one));
    const part = await action();
    const refusal = refused(422, "Not valid", "name: required");
    const answer = await part.run(() => Promise.reject(refusal));
    expect(answer?.ok).toBe(false);
    expect(part.now.error).toBe(refusal);
    expect(part.now.busy).toBe(false);
    expect(heard).toEqual(["sent", "refused"]);
    stop();
    await part.leave();
  });

  it("takes anything else that is thrown for a failure with no answer", async () => {
    const part = await action();
    await part.run(() => Promise.reject(new Error("The file can no longer be read.")));
    const error = part.now.error;
    expect([error?.status, error?.title, error?.message]).toEqual([
      0,
      "Something went wrong",
      "The file can no longer be read.",
    ]);
    await part.leave();
  });

  it("is busy while the change is out, and takes the last refusal away as the next is sent", async () => {
    const part = await action();
    await part.run(() => Promise.reject(refused(422, "Not valid", "first")));
    let finish: (value: string) => void = () => {};
    let answer: Promise<unknown> = Promise.resolve();
    await act(async () => {
      answer = part.now.run(() => new Promise<string>((done) => (finish = done)));
    });
    expect(part.now.busy).toBe(true);
    expect(part.now.error).toBeNull();
    await act(async () => {
      finish("saved");
      await answer;
    });
    expect(part.now.busy).toBe(false);
    await part.leave();
  });

  it("takes a stale refusal away when a newer version of the record comes, and no other", async () => {
    const part = await action(3);
    await part.run(() => Promise.reject(refused(409, "Stale version", "changed since read")));
    expect(part.now.error?.stale).toBe(true);
    await part.version(3);
    expect(part.now.error?.stale).toBe(true);
    await part.version(4);
    expect(part.now.error).toBeNull();
    await part.run(() => Promise.reject(refused(422, "Not valid", "name: required")));
    await part.version(5);
    expect(part.now.error?.status).toBe(422);
    await act(async () => part.now.clear());
    expect(part.now.error).toBeNull();
    await part.leave();
  });
});

// 0.9.25: run answers the refusal, a newer version takes away a save that got no answer, and
// a stale refusal after a save of the same record whose answer was lost says so, in any form
// of the record (P-374 (1), (2), P-377 (5)).
describe("a change sent through useAction: the refusal in run's answer, and a save whose answer was lost", () => {
  const noAnswer = () =>
    new ApiError({ status: 0, title: "No answer", detail: "The server could not be reached." });
  const stale = () => refused(409, "Stale version", "changed since read");

  it("answers the refusal with ok false", async () => {
    const part = await action();
    const refusal = refused(422, "Not valid", "name: required");
    expect(await part.run(() => Promise.reject(refusal))).toEqual({ ok: false, error: refusal });
    await part.leave();
  });

  it("takes away a save that got no answer when a newer version of the record comes", async () => {
    const part = await action(3);
    await part.run(() => Promise.reject(noAnswer()));
    expect(part.now.error?.status).toBe(0);
    await part.version(3);
    expect(part.now.error?.status).toBe(0);
    await part.version(4);
    expect(part.now.error).toBeNull();
    await part.leave();
  });

  it("marks a stale refusal of another form of the record after a lost answer, until a newer version", async () => {
    const lost = await action(3, "ITM-000101");
    await lost.run(() => Promise.reject(noAnswer()));
    await lost.leave();
    const other = await action(3, "ITM-000101");
    await other.run(() => Promise.reject(stale()));
    expect(staleAfterLost(other.now.error)).toBe(true);
    await other.version(4);
    await other.run(() => Promise.reject(stale()));
    expect(staleAfterLost(other.now.error)).toBe(false);
    await other.leave();
    const elsewhere = await action(3, "ITM-000102");
    await elsewhere.run(() => Promise.reject(stale()));
    expect(staleAfterLost(elsewhere.now.error)).toBe(false);
    await elsewhere.leave();
  });

  // 0.9.27: a press made after Reload, before the newer record has come, would send the
  // version the server refused already (P-384).
  it("sends nothing after Reload under a stale refusal until a newer version comes, and says so until the next press", async () => {
    const part = await action(3, "ITM-000103");
    const first = stale();
    await part.run(() => Promise.reject(first));
    noteReload(first);
    const send = vi.fn(() => Promise.resolve({ row_version: 4 }));
    const answer = await part.run(send);
    expect(send).not.toHaveBeenCalled();
    expect(answer?.ok).toBe(false);
    expect([part.now.error?.title, part.now.error?.message, part.now.error?.stale]).toEqual([
      "Not sent: record still loading",
      "Check it, then try again.",
      false,
    ]);
    // The record read again may not come: Reload is offered, as under a stale refusal.
    expect(part.now.error && offersReload(part.now.error)).toBe(true);
    // 0.9.27: said as a warning, in orange (P-387 (2)).
    expect(part.now.error && noticeClass(part.now.error)).toBe(NOTICE.warn);
    expect(offersReload(refused(409, "Conflict", "taken"))).toBe(false);
    // The newer record does not take the words away: the change was not sent.
    await part.version(4);
    expect(part.now.error?.title).toBe("Not sent: record still loading");
    expect(await part.run(send)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(part.now.error).toBeNull();
    await part.leave();
  });

  it("sends again after a stale refusal that Reload was not pressed under", async () => {
    const part = await action(3, "ITM-000104");
    await part.run(() => Promise.reject(stale()));
    const send = vi.fn(() => Promise.reject(stale()));
    await part.run(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(part.now.error?.stale).toBe(true);
    await part.leave();
  });
});

// 0.9.27: a change taken gives the version of the record it answers. A second change made before
// the page has read that version was refused by the server as someone else's, which it is not:
// it is not sent at the version before (P-386).
describe("a second change of a record before the page has read the first", () => {
  it("is not sent at the version the page holds, and says so, until the page reads the version answered", async () => {
    const part = await action(3, "ITM-000111");
    const saved = { hid: "ITM-000111", row_version: 4 };
    expect(await part.run(() => Promise.resolve(saved))).toMatchObject({ ok: true });
    const send = vi.fn(() => Promise.resolve({ hid: "ITM-000111", row_version: 5 }));
    expect(await part.run(send)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    expect([part.now.error?.title, part.now.error?.message, part.now.error?.stale]).toEqual([
      "Not sent: record still loading",
      "Check it, then try again.",
      false,
    ]);
    expect(part.now.error && offersReload(part.now.error)).toBe(true);
    // The page reads the record as the change left it: the next is sent.
    await part.version(4);
    expect(await part.run(send)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(part.now.error).toBeNull();
    await part.leave();
  });

  it("is not sent by another form of the same record either, and is by a form of another record", async () => {
    const one = await action(3, "ITM-000112");
    await one.run(() => Promise.resolve({ hid: "ITM-000112", row_version: 4 }));
    await one.leave();
    const send = vi.fn(() => Promise.resolve({}));
    const same = await action(3, "ITM-000112");
    expect(await same.run(send)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    await same.leave();
    const other = await action(3, "ITM-000113");
    expect(await other.run(send)).toMatchObject({ ok: true });
    await other.leave();
  });

  it("is sent by a form that holds the version answered", async () => {
    const part = await action(3, "ITM-000114");
    const at = (version: number) => ({ hid: "ITM-000114", row_version: version });
    await part.run(() => Promise.resolve(at(4)));
    const send = vi.fn(() => Promise.resolve(at(5)));
    let answer: { ok: boolean } | undefined;
    await act(async () => {
      answer = await part.now.run(send, { version: 4, hid: "ITM-000114" });
    });
    expect(answer?.ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    await part.leave();
  });

  it("takes an answer that names no record, as a setting's, for the record the change was sent for", async () => {
    const part = await action(3, "time_zone");
    await part.run(() => Promise.resolve({ key: "time_zone", row_version: 4 }));
    const send = vi.fn(() => Promise.resolve({}));
    expect(await part.run(send)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    await part.leave();
  });

  it("is sent where the answer gives no version, or the change before was refused", async () => {
    const part = await action(3, "ITM-000115");
    await part.run(() => Promise.resolve(null));
    await part.run(() => Promise.reject(refused(422, "Not valid", "name")));
    const send = vi.fn(() => Promise.resolve({}));
    expect(await part.run(send)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    await part.leave();
  });

  // Replace answers the item that left and the one that came, and Bring back the account.
  it("is not sent where the change before answered the record as a part of what it made", async () => {
    const part = await action(3, "ITM-000116");
    const made = {
      hid: "RPL-000001",
      row_version: 1,
      old_item: { hid: "ITM-000116", row_version: 4 },
    };
    expect(await part.run(() => Promise.resolve(made))).toMatchObject({ ok: true });
    const send = vi.fn(() => Promise.resolve({}));
    expect(await part.run(send)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    expect(part.now.error?.title).toBe("Not sent: record still loading");
    await part.leave();
  });

  // Two forms of one record: the server takes the first, and would refuse the second as stale.
  it("is not sent while another form's change of the record is under way, and says so", async () => {
    const [one, other] = [{}, {}] as [{ now: Action }, { now: Action }];
    const root = createRoot(stage.container as unknown as Element);
    const page = (at: number) =>
      act(async () =>
        root.render(
          [one, other].map((seen, key) =>
            createElement(Part, { key, at, hid: "ITM-000117", seen }),
          ),
        ),
      );
    await page(3);
    let end: (taken: unknown) => void = () => {};
    let first: Promise<unknown> = Promise.resolve();
    await act(async () => {
      first = one.now.run(() => new Promise<unknown>((done) => (end = done)));
    });
    const send = vi.fn(() => Promise.resolve({ hid: "ITM-000117", row_version: 5 }));
    await act(async () => {
      await other.now.run(send);
    });
    expect(send).not.toHaveBeenCalled();
    expect(one.now.error).toBeNull();
    expect(other.now.error?.title).toBe("Not sent: another change is under way");
    await act(async () => {
      end({ hid: "ITM-000117", row_version: 4 });
      await first;
    });
    // The page reads the record as the first left it: the words stay until the next press.
    await page(4);
    expect(other.now.error?.title).toBe("Not sent: another change is under way");
    await act(async () => {
      await other.now.run(send);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(other.now.error).toBeNull();
    await act(async () => root.unmount());
  });

  // Up and Down send each value whose place number changes, and not always the one pressed.
  it("is not sent where any record it sends is one that the change before made newer", async () => {
    const pressed = { version: 1, hid: "ROW-000071" };
    const moved = { version: 1, hid: "ROW-000072" };
    const part = await rowAction({ "ROW-000071": 1, "ROW-000072": 1 });
    const send = vi.fn(() => Promise.resolve({ hid: "ROW-000072", row_version: 2 }));
    const press = () =>
      act(async () => {
        await part.now.run(() => sendFor(moved, send), pressed, [moved]);
      });
    await press();
    expect(send).toHaveBeenCalledTimes(1);
    await press();
    expect(send).toHaveBeenCalledTimes(1);
    expect(part.now.refusal("ROW-000071")?.title).toBe("Not sent: record still loading");
    await part.leave();
  });
});

/** A part that draws nothing and holds one useAction for the rows of a table. */
function Rows({
  versions,
  removed,
  several = false,
  seen,
}: {
  versions: Record<string, number>;
  removed?: (error: ApiError) => void;
  several?: boolean;
  seen: { now: Action };
}) {
  const given = useAction((hid) => versions[hid], undefined, removed, several);
  useEffect(() => {
    seen.now = given;
  });
  return null;
}

/**
 * One useAction for the rows of a table, at the versions the page has of them, told of a row
 * removed meanwhile where `removed` is given, and of boxes pressed `several` at once.
 */
async function rowAction(
  versions: Record<string, number>,
  removed?: (error: ApiError) => void,
  several = false,
) {
  const seen: { now: Action } = { now: undefined as unknown as Action };
  const root = createRoot(stage.container as unknown as Element);
  await act(async () => root.render(createElement(Rows, { versions, removed, several, seen })));
  return {
    get now() {
      return seen.now;
    },
    async read(next: Record<string, number>) {
      await act(async () =>
        root.render(createElement(Rows, { versions: next, removed, several, seen })),
      );
    },
    async run<T>(change: () => Promise<T>, row: { version: number; hid: string }) {
      let answer: { ok: boolean; value?: T; error?: ApiError } | undefined;
      await act(async () => {
        answer = await seen.now.run(change, row);
        await new Promise((done) => setTimeout(done, 0));
      });
      return answer;
    },
    leave: () => act(async () => root.unmount()),
  };
}

// 0.9.27: one action that the rows of a table share takes the version and the HID of the row
// pressed, at the press, so that it meets the rule of a form of one record (P-386 (2)).
describe("one useAction for the rows of a table: the row pressed, at its version", () => {
  const noAnswer = () =>
    new ApiError({ status: 0, title: "No answer", detail: "The server could not be reached." });
  const stale = () => refused(409, "Stale version", "changed since read");

  it("names the row of its refusal, and takes a stale refusal away once that row is read newer, not another", async () => {
    const part = await rowAction({ "ROW-000001": 3, "ROW-000002": 5 });
    expect(part.now.refusal("ROW-000001")).toBeNull();
    await part.run(() => Promise.reject(stale()), { version: 3, hid: "ROW-000001" });
    expect(part.now.refusal("ROW-000001")?.stale).toBe(true);
    expect([part.now.refusal("ROW-000002"), part.now.refusal(null)]).toEqual([null, null]);
    await part.read({ "ROW-000001": 3, "ROW-000002": 6 });
    expect(part.now.error?.stale).toBe(true);
    await part.read({ "ROW-000001": 4, "ROW-000002": 6 });
    expect(part.now.error).toBeNull();
    // A refusal that is not stale stays, as for a form of one record.
    await part.run(() => Promise.reject(refused(422, "Not valid", "sort")), {
      version: 6,
      hid: "ROW-000002",
    });
    await part.read({ "ROW-000001": 4, "ROW-000002": 7 });
    expect(part.now.refusal("ROW-000002")?.status).toBe(422);
    await part.leave();
  });

  it("says so where a stale refusal of a row came after a save of that row whose answer was lost, and of no other row", async () => {
    const part = await rowAction({ "ROW-000011": 3, "ROW-000012": 3 });
    await part.run(() => Promise.reject(noAnswer()), { version: 3, hid: "ROW-000011" });
    expect(part.now.refusal("ROW-000011")?.status).toBe(0);
    await part.run(() => Promise.reject(stale()), { version: 3, hid: "ROW-000011" });
    expect(staleAfterLost(part.now.error)).toBe(true);
    await part.run(() => Promise.reject(stale()), { version: 3, hid: "ROW-000012" });
    expect(staleAfterLost(part.now.error)).toBe(false);
    await part.leave();
  });

  it("sends nothing for a row after Reload under its stale refusal until that row is read newer, and sends for another row", async () => {
    // The other row at the same version: the HID tells them apart.
    const part = await rowAction({ "ROW-000021": 3, "ROW-000022": 3 });
    const first = stale();
    await part.run(() => Promise.reject(first), { version: 3, hid: "ROW-000021" });
    noteReload(first);
    const send = vi.fn(() => Promise.resolve({}));
    expect(await part.run(send, { version: 3, hid: "ROW-000021" })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    expect(part.now.refusal("ROW-000021")?.title).toBe("Not sent: record still loading");
    expect(await part.run(send, { version: 3, hid: "ROW-000022" })).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await part.run(send, { version: 3, hid: "ROW-000021" })).toMatchObject({ ok: false });
    expect(send).toHaveBeenCalledTimes(1);
    await part.read({ "ROW-000021": 4, "ROW-000022": 3 });
    expect(await part.run(send, { version: 4, hid: "ROW-000021" })).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(2);
    await part.leave();
  });

  // 0.9.27: Up and Down send each value whose place number changes. The value moved is not
  // among them where its number stays, so the refusal is of another value, whose version
  // Reload makes newer (review of round 3, pages-1).
  it("keeps a stale refusal of a change that sends several rows for the row refused: a press after Reload is sent once that row is read newer", async () => {
    const part = await rowAction({ "ROW-000031": 1, "ROW-000032": 1 });
    const first = stale();
    const other = { version: 1, hid: "ROW-000032" };
    const pressed = { version: 1, hid: "ROW-000031" };
    await part.run(() => sendFor(other, () => Promise.reject(first)), pressed);
    expect(part.now.refusal("ROW-000031")?.stale).toBe(true);
    noteReload(first);
    const send = vi.fn(() => Promise.resolve({}));
    // Before the rows read again have come, the press would send the version refused.
    expect(await part.run(() => sendFor(other, send), pressed)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    expect(part.now.error?.title).toBe("Not sent: record still loading");
    // The rows read again: the other row is newer, and the row pressed keeps its version.
    await part.read({ "ROW-000031": 1, "ROW-000032": 2 });
    const newer = { version: 2, hid: "ROW-000032" };
    expect(await part.run(() => sendFor(newer, send), pressed)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    await part.leave();
  });
});

// 0.9.27, the owner's answer of 2026-12-18: a press made while another change of the table is
// under way is not sent, and the row pressed says so (P-386).
describe("a press made while another change of the action is under way", () => {
  const first = { version: 1, hid: "ROW-000061" };
  const second = { version: 1, hid: "ROW-000062" };
  const versions = { "ROW-000061": 1, "ROW-000062": 1 };

  /** A change that is under way until `end` is called with what becomes of it. */
  function underWay() {
    let end: (change: Promise<unknown>) => void = () => {};
    const change = () => new Promise<unknown>((done) => (end = done));
    return { change, end: (answer: Promise<unknown>) => end(answer) };
  }

  it("is not sent, and the row pressed says so in orange, with no Reload, until the next press", async () => {
    const part = await rowAction(versions);
    const heard: Heard[] = [];
    const stop = hearChanges((one) => heard.push(one));
    const one = underWay();
    let answer: Promise<unknown> = Promise.resolve();
    await act(async () => {
      answer = part.now.run(one.change, first);
    });
    const send = vi.fn(() => Promise.resolve({}));
    expect(await part.run(send, second)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    const told = part.now.refusal("ROW-000062");
    expect([told?.title, told?.message]).toEqual([
      "Not sent: another change is under way",
      "Try again.",
    ]);
    expect(told && noticeClass(told)).toBe(NOTICE.warn);
    expect(told && offersReload(told)).toBe(false);
    expect([part.now.refusal("ROW-000061"), part.now.refusal(null)]).toEqual([null, null]);
    expect(part.now.busy).toBe(true);
    // The change under way is done, and the press is still to be made again.
    await act(async () => {
      one.end(Promise.resolve({}));
      await answer;
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(part.now.busy).toBe(false);
    expect(part.now.refusal("ROW-000062")).toBe(told);
    // The page is told of the one change that was sent.
    expect(heard).toEqual(["sent", "done"]);
    expect(await part.run(send, second)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(part.now.refusal("ROW-000062")).toBeNull();
    stop();
    await part.leave();
  });

  it("leaves the refusal of the change under way to its own row", async () => {
    const part = await rowAction(versions);
    const one = underWay();
    let answer: Promise<unknown> = Promise.resolve();
    await act(async () => {
      answer = part.now.run(one.change, first);
    });
    await part.run(() => Promise.resolve({}), second);
    const taken = refused(422, "Not valid", "taken");
    await act(async () => {
      one.end(Promise.reject(taken));
      await answer;
    });
    expect(part.now.refusal("ROW-000061")).toBe(taken);
    expect(part.now.refusal("ROW-000062")?.title).toBe("Not sent: another change is under way");
    await act(async () => part.now.clear());
    expect([part.now.refusal("ROW-000061"), part.now.refusal("ROW-000062")]).toEqual([null, null]);
    await part.leave();
  });

  it("says so of the record whose change is under way until that is answered, then what became of it", async () => {
    const part = await action(3, "ITM-000105");
    const one = underWay();
    let answer: Promise<unknown> = Promise.resolve();
    await act(async () => {
      answer = part.now.run(one.change);
    });
    const send = vi.fn(() => Promise.resolve({}));
    await part.run(send);
    expect(send).not.toHaveBeenCalled();
    expect(part.now.error?.title).toBe("Not sent: another change is under way");
    const taken = refused(422, "Not valid", "taken");
    await act(async () => {
      one.end(Promise.reject(taken));
      await answer;
    });
    expect(part.now.error).toBe(taken);
    await part.leave();
  });

  it("is sent by an action whose boxes are pressed several at once", async () => {
    const part = await rowAction(versions, undefined, true);
    const one = underWay();
    let answer: Promise<unknown> = Promise.resolve();
    await act(async () => {
      answer = part.now.run(one.change, first);
    });
    const send = vi.fn(() => Promise.resolve({}));
    expect(await part.run(send, second)).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => {
      one.end(Promise.resolve({}));
      await answer;
    });
    await part.leave();
  });
});

// 0.9.27, the owner's answer of 2026-12-18: a row button pressed on a record that someone else
// removed meanwhile says so above its table, and the table reads its rows again (P-386).
describe("a change of a row whose record someone else removed meanwhile", () => {
  const notFound = () => refused(404, "Not found", "there is no choice CHO-000041");

  it("is told to its table, where the action is given the means, and kept in no row", async () => {
    const told: ApiError[] = [];
    const part = await rowAction({ "ROW-000041": 2 }, (error) => told.push(error));
    const gone = notFound();
    const answer = await part.run(() => Promise.reject(gone), { version: 2, hid: "ROW-000041" });
    expect(answer).toEqual({ ok: false, error: gone });
    expect(told).toEqual([gone]);
    expect(part.now.error).toBeNull();
    expect(removedMeanwhile(gone)).toBe(true);
    // Said as a warning, in orange, in the owner's words, with no Reload: the table reads its
    // rows again by itself.
    expect(noticeClass(gone)).toBe(NOTICE.warn);
    expect(offersReload(gone)).toBe(false);
    const said = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(Problem, { error: gone, onReload: () => {} }),
      ),
    );
    expect(said.replace(/<[^>]+>/g, "")).toBe("Not saved: someone else removed it.");
    // Any other refusal stays in the row.
    const other = refused(422, "Not valid", "sort");
    await part.run(() => Promise.reject(other), { version: 2, hid: "ROW-000041" });
    expect([told.length, part.now.error]).toEqual([1, other]);
    await part.leave();
  });

  it("is told as done where the change was the removal of it, in green", async () => {
    const told: ApiError[] = [];
    const part = await rowAction({ "ROW-000043": 2 }, (error) => told.push(error));
    const gone = new ApiError({ status: 404, title: "Not found", detail: "gone", removal: true });
    await part.run(() => Promise.reject(gone), { version: 2, hid: "ROW-000043" });
    expect(told).toEqual([gone]);
    expect(part.now.error).toBeNull();
    expect([alreadyRemoved(gone), removedMeanwhile(gone)]).toEqual([true, false]);
    expect(noticeClass(gone)).toBe(NOTICE.ok);
    const said = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(Problem, { error: gone })),
    );
    expect(said.replace(/<[^>]+>/g, "")).toBe("Already removed.");
    await part.leave();
  });

  it("is an error of its own, where the action is not given the means", async () => {
    const part = await rowAction({ "ROW-000042": 2 });
    const gone = notFound();
    await part.run(() => Promise.reject(gone), { version: 2, hid: "ROW-000042" });
    expect(part.now.error).toBe(gone);
    expect(removedMeanwhile(gone)).toBe(false);
    expect(noticeClass(gone)).toBe(NOTICE.error);
    await part.leave();
  });
});

/** A part that draws nothing and holds useRemoved of a table, and an action of its rows. */
function Table({
  reload,
  seen,
}: {
  reload: () => void;
  seen: { removed: Removed; action: Action };
}) {
  const removed = useRemoved(reload);
  const action = useAction(3, "ROW-000051", removed.heard);
  useEffect(() => {
    seen.removed = removed;
    seen.action = action;
  });
  return null;
}

describe("what a table says of a row removed meanwhile (useRemoved)", () => {
  it("holds the refusal and reads the rows again, until the next change is sent", async () => {
    const reload = vi.fn();
    const seen = {} as { removed: Removed; action: Action };
    const root = createRoot(stage.container as unknown as Element);
    await act(async () => root.render(createElement(Table, { reload, seen })));
    expect(seen.removed.error).toBeNull();
    const gone = refused(404, "Not found", "there is no member MEM-000051");
    await act(async () => {
      await seen.action.run(() => Promise.reject(gone));
    });
    expect(seen.removed.error).toBe(gone);
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => {
      await seen.action.run(() => Promise.resolve({}));
    });
    expect(seen.removed.error).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});

// 0.9.33: a box of a registration says itself why a press of it is not sent (P-397).
describe("a press that a part holds back itself (holdBack)", () => {
  it("says that another change is under way until that is answered", async () => {
    const part = await rowAction({ "ROW-000081": 1 }, undefined, true);
    let end: (value: unknown) => void = () => {};
    let answer: Promise<unknown> = Promise.resolve();
    await act(async () => {
      const change = () => new Promise<unknown>((done) => (end = done));
      answer = part.now.run(change, { version: 1, hid: "ROW-000081" });
    });
    await act(async () => part.now.holdBack(false, "ROW-000081"));
    expect(part.now.error?.title).toBe("Not sent: another change is under way");
    expect(part.now.error && offersReload(part.now.error)).toBe(false);
    await act(async () => {
      end({ hid: "ROW-000081", row_version: 2 });
      await answer;
      // "done" is told after the sender has gone on, and is not to be heard by the next test.
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(part.now.error).toBeNull();
    await part.leave();
  });

  it("says that the record is still loading once the change before is taken, with Reload", async () => {
    const part = await rowAction({}, undefined, true);
    const heard: Heard[] = [];
    const stop = hearChanges((one) => heard.push(one));
    await act(async () => part.now.holdBack(true));
    expect(part.now.error?.title).toBe("Not sent: record still loading");
    expect(part.now.error && offersReload(part.now.error)).toBe(true);
    // The page does not say done and not sent at once.
    expect(heard).toEqual(["sent", "refused"]);
    stop();
    await part.leave();
  });
});

// 0.9.33: Make primary of an address takes the mark from the one before it, which the server does
// not name in its answer: a form of that one was refused as someone else's change (P-397).
describe("a record that the server changes beside the one asked for", () => {
  it("is not sent at the version the page holds, until the page has read it again", async () => {
    const part = await rowAction({ "ROW-000091": 1, "ROW-000092": 4 });
    await act(async () => {
      await part.now.run(
        () => Promise.resolve({ hid: "ROW-000091", row_version: 2 }),
        { version: 1, hid: "ROW-000091" },
        [{ version: 4, hid: "ROW-000092" }],
      );
    });
    const send = vi.fn(() => Promise.resolve({ hid: "ROW-000092", row_version: 6 }));
    const form = await action(4, "ROW-000092");
    expect(await form.run(send)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    expect(form.now.error?.title).toBe("Not sent: record still loading");
    await form.version(5);
    expect(await form.run(send)).toMatchObject({ ok: true });
    await form.leave();
    await part.leave();
  });

  it("is sent as before where the change is refused", async () => {
    const part = await rowAction({ "ROW-000093": 1 });
    await act(async () => {
      await part.now.run(
        () => Promise.reject(refused(422, "Not valid", "taken")),
        { version: 1, hid: "ROW-000093" },
        [{ version: 4, hid: "ROW-000094" }],
      );
    });
    const form = await action(4, "ROW-000094");
    expect(await form.run(() => Promise.resolve({}))).toMatchObject({ ok: true });
    await form.leave();
    await part.leave();
  });
});

interface Answer {
  items: Array<{ hid: string; row_version: number }>;
  total: number;
}

/** A part that draws nothing: a list that is read, and an action of a form of one of its rows. */
function List(props: {
  read: () => Answer;
  whole: boolean;
  seen: { list: Answer | undefined; reload: () => void; removed: Removed; action: Action };
}) {
  const list = useLoad("rows", async () => props.read());
  const removed = useRemoved(list.reload, props.whole);
  const action = useAction(1, "ROW-000095", removed.heard);
  useEffect(() => {
    Object.assign(props.seen, { list: list.data, reload: list.reload, removed, action });
  });
  return null;
}

// 0.9.33: a record refused as changed, and then removed, went away on Reload without a word (P-397).
// 0.9.34: an order sends every row of its list, and its answer names each at the version it then
// has, the same where nothing of the row changed (P-400).
describe("an order, which sends every row of a list and is answered with all of them", () => {
  const first = { version: 1, hid: "ROW-000181" };
  const second = { version: 1, hid: "ROW-000182" };
  const stale = () => new ApiError({ status: 409, title: "Stale version" });

  it("leaves a row whose version stays free to be sent again at once", async () => {
    const part = await rowAction({ "ROW-000181": 1, "ROW-000182": 1 });
    const answer = [
      { hid: "ROW-000182", row_version: 2 },
      { hid: "ROW-000181", row_version: 1 },
    ];
    const send = vi.fn(() => Promise.resolve(answer));
    const order = (rows: { version: number; hid: string }[]) =>
      act(async () => {
        await part.now.run(send, undefined, rows);
      });
    await order([second, first]);
    expect(send).toHaveBeenCalledTimes(1);
    // At the versions before the answer, the row that changed holds the order back.
    await order([first, second]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(part.now.error?.title).toBe("Not sent: record still loading");
    await order([first, { ...second, version: 2 }]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(part.now.error).toBeNull();
    await part.leave();
  });

  it("says of a stale refusal after a lost answer that the last save may be stored", async () => {
    const part = await rowAction({ "ROW-000191": 1, "ROW-000192": 1 });
    const rows = ["ROW-000191", "ROW-000192"].map((hid) => ({ version: 1, hid }));
    const order = (failure: ApiError, sent = rows) =>
      act(async () => {
        await part.now.run(() => Promise.reject(failure), undefined, sent);
      });
    await order(new ApiError({ status: 0, title: "No answer" }));
    await order(stale());
    expect(staleAfterLost(part.now.error)).toBe(true);
    // Read since at newer versions: a refusal then is someone else's change.
    await order(
      stale(),
      rows.map((row) => ({ ...row, version: 2 })),
    );
    expect(staleAfterLost(part.now.error)).toBe(false);
    await part.leave();
  });
});

describe("a row refused as changed that is gone once Reload has read its list again", () => {
  const row = { hid: "ROW-000095", row_version: 1 };
  const other = { hid: "ROW-000096", row_version: 1 };

  /** Refuse the row as changed, press Reload, and answer what the table is told. */
  async function reloaded(after: Answer, whole = true, pressed = true): Promise<ApiError | null> {
    let now: Answer = { items: [row, other], total: 2 };
    const seen = {} as Parameters<typeof List>[0]["seen"];
    const root = createRoot(stage.container as unknown as Element);
    await act(async () => root.render(createElement(List, { read: () => now, whole, seen })));
    expect(seen.list?.items).toHaveLength(2);
    const stale = refused(409, "Stale version", "changed since read");
    await act(async () => {
      await seen.action.run(() => Promise.reject(stale));
    });
    now = after;
    await act(async () => (pressed ? noteReload(stale, seen.reload) : seen.reload()));
    expect(seen.list).toBe(after);
    const told = seen.removed.error;
    await act(async () => root.unmount());
    return told;
  }

  it("is said by its table to be removed by someone else", async () => {
    const told = await reloaded({ items: [other], total: 1 });
    expect(removedMeanwhile(told)).toBe(true);
    expect(outOfView(told)).toBe(false);
    expect(told && noticeClass(told)).toBe(NOTICE.warn);
  });

  it("is not where it is still there, or may be on another page or left out by a filter", async () => {
    expect(await reloaded({ items: [{ ...row, row_version: 2 }, other], total: 2 })).toBeNull();
    // The table is told that it went, for the keyboard, and says nothing.
    expect(outOfView(await reloaded({ items: [other], total: 51 }))).toBe(true);
    expect(outOfView(await reloaded({ items: [other], total: 1 }, false))).toBe(true);
  });

  it("is said of a table of a part of the records where a change of the row finds it gone", async () => {
    const seen = {} as Parameters<typeof List>[0]["seen"];
    const root = createRoot(stage.container as unknown as Element);
    const read = () => ({ items: [row], total: 1 });
    await act(async () => root.render(createElement(List, { read, whole: false, seen })));
    await act(async () => {
      await seen.action.run(() => Promise.reject(refused(404, "Not found")));
    });
    expect(removedMeanwhile(seen.removed.error)).toBe(true);
    expect(outOfView(seen.removed.error)).toBe(false);
    await act(async () => root.unmount());
  });

  it("is not where the list was read again for another reason", async () => {
    expect(await reloaded({ items: [other], total: 1 }, true, false)).toBeNull();
  });
});

/** A part that draws nothing and holds useHeld of what the record has. */
function Held({
  stored,
  shown,
  seen,
}: {
  stored: string;
  shown?: string;
  seen: { now: ReturnType<typeof useHeld<string>> };
}) {
  const held = useHeld(stored, shown);
  useEffect(() => {
    seen.now = held;
  });
  return null;
}

// 0.9.25: a value a form written by hand holds of its record (P-374 (1)).
describe("a value a form written by hand holds of its record (useHeld)", () => {
  it("follows the record read again until it is changed, then keeps what was chosen, and undo takes the record's", async () => {
    const seen = { now: undefined as unknown as ReturnType<typeof useHeld<string>> };
    const root = createRoot(stage.container as unknown as Element);
    const record = (stored: string) =>
      act(async () => root.render(createElement(Held, { stored, seen })));
    await record("LOC-000001");
    expect(seen.now[0]).toBe("LOC-000001");
    await record("LOC-000002");
    expect(seen.now[0]).toBe("LOC-000002");
    await act(async () => seen.now[1]("LOC-000009"));
    await record("LOC-000003");
    expect(seen.now[0]).toBe("LOC-000009");
    await act(async () => seen.now[2]());
    expect(seen.now[0]).toBe("LOC-000003");
    await act(async () => root.unmount());
  });

  // 0.9.27: the form gives the record as its own change was answered, before it is read (P-386).
  it("holds what its own change was answered, and keeps what was typed since it was sent", async () => {
    const seen = { now: undefined as unknown as ReturnType<typeof useHeld<string>> };
    const root = createRoot(stage.container as unknown as Element);
    const record = (stored: string) =>
      root.render(createElement(Held, { stored, shown: stored, seen }));
    await act(async () => record("1"));
    await act(async () => seen.now[1]("02"));
    await act(async () => {
      seen.now[4]("02", "2");
      record("2");
    });
    expect([seen.now[0], seen.now[3]]).toEqual(["2", ""]);
    // The 3 is sent, and the 4 typed before its answer: the 4 stays, and nobody else changed it.
    await act(async () => seen.now[1]("3"));
    await act(async () => seen.now[1]("4"));
    await act(async () => {
      seen.now[4]("3", "3");
      record("3");
    });
    expect([seen.now[0], seen.now[3]]).toEqual(["4", ""]);
    await act(async () => root.unmount());
  });

  // 0.9.27: a value kept over another's change says so, as a form of details does (P-384).
  it("says what the record has now where it took another value than the one kept, until the value is the record's", async () => {
    const seen = { now: undefined as unknown as ReturnType<typeof useHeld<string>> };
    const root = createRoot(stage.container as unknown as Element);
    const record = (stored: string, shown: string) =>
      act(async () => root.render(createElement(Held, { stored, shown, seen })));
    await record("LOC-000001", "Room 1");
    // Followed, not kept: nothing to say.
    await record("LOC-000002", "Room 2");
    expect(seen.now[3]).toBe("");
    await act(async () => seen.now[1]("LOC-000009"));
    expect(seen.now[3]).toBe("");
    await record("LOC-000003", "Room 3");
    expect(seen.now[0]).toBe("LOC-000009");
    expect(seen.now[3]).toBe("Changed, now “Room 3”. Save replaces it.");
    await record("", "");
    expect(seen.now[3]).toBe("Changed, now blank. Save replaces it.");
    // The value chosen as the record has it: nothing is replaced, and the note goes.
    await act(async () => seen.now[1](""));
    expect(seen.now[3]).toBe("");
    await act(async () => seen.now[1]("LOC-000009"));
    expect(seen.now[3]).toBe("Changed, now blank. Save replaces it.");
    // The record takes the value kept, as after its save: the note goes for good.
    await record("LOC-000009", "Room 9");
    expect(seen.now[3]).toBe("");
    await act(async () => seen.now[1]("LOC-000004"));
    expect(seen.now[3]).toBe("");
    // Undo takes the record's value, and the note goes with it.
    await record("LOC-000005", "Room 5");
    expect(seen.now[3]).toBe("Changed, now “Room 5”. Save replaces it.");
    await act(async () => seen.now[2]());
    expect(seen.now[0]).toBe("LOC-000005");
    expect(seen.now[3]).toBe("");
    await act(async () => seen.now[1]("LOC-000004"));
    expect(seen.now[3]).toBe("");
    await act(async () => root.unmount());
  });
});
