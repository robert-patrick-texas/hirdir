// Forms and what they send. A form is filled from a record; a save sends only the fields
// that were changed, with the version the record was read at. A blank is sent as null,
// which clears a field and makes one that inherits do so again; a required field left
// blank is refused before anything is sent, as the server refuses null in it (P-373 (7)).
// An amount is sent as the text that was typed: it never passes through a JavaScript
// number. 0.9.25: the rules by which a form of details compares what is typed with the
// record read again are here too, and are those of a change: a value that would be sent
// the same is no change (P-374 (2)).

import { colourProblem } from "./colour";
import type { TextFormat } from "./formats";
import { WHOLE_NUMBER } from "./words";

export type FieldKind =
  /** One line of text. */
  | "text"
  /** Several lines of text. */
  | "longtext"
  /** A whole number. */
  | "integer"
  /** A date, as YYYY-MM-DD. */
  | "date"
  /** A decimal amount, kept as text. `places` is how many it may have after the point. */
  | "decimal"
  /** Yes or no. */
  | "boolean"
  /** Yes, no or blank. */
  | "tristate"
  /** One of a list of values, or blank. */
  | "choice"
  /** A list of text, one to a line. */
  | "lines"
  /** A set of labels, in no order. */
  | "set"
  /** A location, found by searching for it. What the form holds is its HID. */
  | "location"
  /** A location that is not in use yet, for a plan, found by searching among those. */
  | "planned_location"
  /** A contact, found by searching for it by name or email. What the form holds is its HID. */
  | "contact"
  /** An operator, found by its label or by the person behind it. What the form holds is its HID. */
  | "operator"
  /** 0.9.6: a catalog entry, found by its PID, model name or vendor (P-200). Its HID. */
  | "entry"
  /**
   * 0.9.8: what an item runs on, an item or a stack or a cluster, found by its name
   * (P-250). What the form holds is `item:<hid>` or `group:<hid>`.
   */
  | "host"
  /** 0.9.8: an item, found by its name, serial number or asset tag. Its HID. */
  | "item"
  /** 0.9.8: a moment, a day and a time of day where the person is. Sent with its zone. */
  | "moment"
  /**
   * 0.9.13: a colour, `#rrggbb`, chosen from the grid of 64, by the slider of 32 or typed
   * (P-285). Sent in lower case, as the server keeps it; blank is no colour.
   */
  | "colour";

export interface Option {
  value: string;
  label: string;
  /** A heading to group the option under. */
  group?: string;
  /**
   * What there is to say of the option once it is chosen, shown beneath the field: of an
   * owner outside the team, that it is one, and its reason.
   */
  note?: string;
}

export interface FieldSpec {
  name: string;
  label: string;
  kind: FieldKind;
  /** For a decimal: the most digits after the point. */
  places?: number;
  hint?: string;
  required?: boolean;
  maxLength?: number;
  /**
   * For a choice or a set: what may be chosen. For a location: the ones the form already
   * knows what to call, such as the one the record has, each by its HID with its path.
   */
  options?: readonly Option[];
  /**
   * For a choice, or for yes or no: the text of the blank option. Left out, there is
   * none. For a location: what to say while none is chosen.
   */
  blank?: string;
  /** For a catalog entry: the HIDs a search does not offer, as an entry as its own successor. */
  exclude?: readonly string[];
  /** A heading to put above this field, which starts a new group of fields. */
  heading?: string;
  /**
   * Whether the form asks for this field, given what it holds now: the reason for an
   * exception is asked for only while the owner chosen is outside the team. A field that
   * is not asked for is not shown, and nothing of it is sent.
   */
  when?: (values: FormValues) => boolean;
  /**
   * For a field with `when`: while the form does not ask for it, a value the record
   * holds is cleared with the change, in the same request. So a shipping address is
   * cleared as "deliveries go to the street address" is ticked, which the server would
   * refuse beside one.
   */
  clearedWhenNotAsked?: boolean;
  /**
   * 0.9.8: the fields of the request this one is sent as, where they are not its name:
   * a refusal of any of them is shown beside it (P-250).
   */
  aliases?: readonly string[];
  /**
   * 0.9.8: what else the form fills when this field is changed, which the person may
   * change after: the moment an item was seen, filled with now as the item is chosen.
   * 0.9.18: given what the form held before the change too, as the state of an address
   * follows its country (P-321).
   */
  fills?: (value: FormValue, before: FormValues) => FormValues;
  /** 0.9.8: what more is said beneath the field, given what the form holds now. */
  hintFrom?: (values: FormValues) => string | undefined;
  /**
   * 0.9.8: where it gives text, given what the form holds now, the field is shown as that
   * text, to be read, and nothing of it is sent: the serial number of a virtual context
   * that has a host is its host's (P-251).
   */
  shownAs?: (values: FormValues) => string | undefined;
  /**
   * 0.9.13: for a colour, the label shown beside its chip, as the lists will show it,
   * from what the form holds now: the label being typed (P-285).
   */
  sample?: (values: FormValues) => string;
  /** 0.9.13: for a colour, whether the sample is shown as an operator (the default) or a tag. */
  sampleAs?: "operator" | "tag";
  /**
   * 0.9.18: for a line of text, the format that writes what is typed or pasted again as
   * the person leaves the box or pastes into it (P-322 (7)): a telephone number, an email
   * address, or a person's name.
   */
  format?: TextFormat;
  // --- 0.9.18: options that follow another field, and a blank shown as what it stands
  // for: the country and the state of an address (P-321). ---
  /**
   * The options, given what the form holds now, in place of `options`: the states of the
   * country chosen in the same form. A field of text is a list of them where it gives
   * some, with `blank` for none chosen, and a box of text where it gives none. 0.9.27: a
   * field of yes or no offers those of `true` and `false` it gives, with `blank` where it
   * has one: the intents that the disposition chosen allows (P-384).
   */
  optionsFrom?: (values: FormValues) => readonly Option[] | undefined;
  /**
   * The option a blank stands for, shown chosen while the field is blank: the United
   * States, for a country (P-321 (8)). It is sent only beside a value in one of `with`,
   * the other fields of the same address, and in a change only where the record held
   * none of them, so that the default gives a record nothing it did not have and changes
   * nothing it holds. Chosen while none of `with` holds a value, it is sent as a blank.
   */
  blankAs?: { value: string; with: readonly string[] };
  // --- end of 0.9.18 ---
}

export type FormValue = string | boolean | string[];
export type FormValues = Record<string, FormValue>;

/**
 * What is said beneath a field: the hint the record gives it, or else its own, and after
 * that what the option that is chosen has to say of itself, as an owner outside the team
 * says that it is one. Nothing at all is undefined.
 */
export function hintOf(
  spec: FieldSpec,
  value: FormValue | undefined,
  given?: string,
): string | undefined {
  const chosen =
    spec.kind === "choice" && typeof value === "string" && value !== ""
      ? spec.options?.find((option) => option.value === value)?.note
      : undefined;
  return [given ?? spec.hint, chosen].filter(Boolean).join(" ") || undefined;
}

/** Whether a form asks for a field, given what the form holds now. */
export function asked(spec: FieldSpec, values: FormValues): boolean {
  if (spec.shownAs?.(values) !== undefined) return false;
  return spec.when === undefined || spec.when(values);
}

type Stored = Readonly<Record<string, unknown>>;

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : String(value);
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => String(entry)) : [];
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** A moment as a box for a day and a time takes it, where the person is: to the minute. */
export function localMoment(at: string | Date | null | undefined): string {
  if (at === null || at === undefined || at === "") return "";
  const moment = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(moment.getTime())) return "";
  const day = `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`;
  return `${day}T${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
}

/** What a form holds once a field is changed: the field, and what it fills. */
export function changedValues(
  specs: readonly FieldSpec[],
  values: FormValues,
  name: string,
  value: FormValue,
): FormValues {
  const fills = specs.find((spec) => spec.name === name)?.fills;
  return { ...values, [name]: value, ...(fills ? fills(value, values) : {}) };
}

/** The names of the request a form's fields are sent as: their own, and their aliases. */
export function sentNames(specs: readonly FieldSpec[]): string[] {
  return specs.flatMap((spec) => [spec.name, ...(spec.aliases ?? [])]);
}

/** A refusal by the names of the request, put at the fields that are sent as them. */
export function atFields(
  specs: readonly FieldSpec[],
  shown: Readonly<Record<string, string>>,
): Record<string, string> {
  const at: Record<string, string> = {};
  for (const [name, message] of Object.entries(shown)) {
    const spec = specs.find((one) => one.name === name || one.aliases?.includes(name));
    const field = spec?.name ?? name;
    at[field] = at[field] === undefined ? message : `${at[field]}; ${message}`;
  }
  return at;
}

/** The value a form field starts with, for a record or for nothing. */
function initial(spec: FieldSpec, stored: unknown): FormValue {
  switch (spec.kind) {
    case "moment":
      return typeof stored === "string" ? localMoment(stored) : "";
    case "boolean":
      return stored === true;
    case "tristate":
      return stored === true ? "true" : stored === false ? "false" : "";
    case "lines":
      return list(stored).join("\n");
    case "set":
      return list(stored);
    default:
      return text(stored);
  }
}

/** Fill a form from a record. With no record, every field starts blank. */
export function formOf(specs: readonly FieldSpec[], record: Stored | null = null): FormValues {
  const values: FormValues = {};
  for (const spec of specs) values[spec.name] = initial(spec, record?.[spec.name]);
  return values;
}

/** A decimal without the zeros that say nothing: `18000.00` and `018000` are `18000`. */
export function canonicalDecimal(value: string): string {
  const [whole = "", fraction = ""] = value.trim().split(".");
  const digits = whole.replace(/^0+(?=\d)/, "");
  const rest = fraction.replace(/0+$/, "");
  return rest === "" ? digits : `${digits}.${rest}`;
}

function lines(value: FormValue): string[] {
  return text(value)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function sameSet(one: readonly string[], other: readonly string[]): boolean {
  if (one.length !== other.length) return false;
  const have = new Set(one);
  return other.every((entry) => have.has(entry));
}

export type Read = { value: unknown } | { error: string };

/** What a required field says when it is left blank, in a new record and in a change. */
const BLANK = "Required.";

/**
 * Whether a value read from a field is one: not blank and not an empty list. 0.9.25: No is
 * a value, never a blank (P-373 (7)).
 */
function given(value: unknown): boolean {
  return value !== null && !(Array.isArray(value) && value.length === 0);
}

/**
 * What a form field holds, in the form the server takes it, or what is wrong with it. A
 * blank is null, and is refused where the field is required.
 */
export function read(spec: FieldSpec, value: FormValue | undefined): Read {
  const result = readValue(spec, value);
  return spec.required && "value" in result && !given(result.value) ? { error: BLANK } : result;
}

function readValue(spec: FieldSpec, value: FormValue | undefined): Read {
  switch (spec.kind) {
    case "boolean":
      return { value: value === true };
    case "tristate":
      return { value: value === "true" ? true : value === "false" ? false : null };
    case "lines":
      return { value: lines(value ?? "") };
    case "set":
      return { value: Array.isArray(value) ? [...value] : [] };
    default:
  }
  const typed = text(value).trim();
  if (typed === "") return { value: null };
  // 0.9.18: a paste is taken whole, past the most the field takes, which is said here
  // before anything is sent (P-293).
  const length = [...typed].length;
  if (spec.maxLength !== undefined && length > spec.maxLength) {
    return { error: `At most ${spec.maxLength} characters: this has ${length}.` };
  }
  if (spec.kind === "integer") {
    if (!/^\d{1,15}$/.test(typed)) return { error: WHOLE_NUMBER };
    return { value: Number.parseInt(typed, 10) };
  }
  if (spec.kind === "decimal") {
    const places = spec.places ?? 2;
    if (!new RegExp(`^\\d+(\\.\\d{1,${places}})?$`).test(typed)) {
      return {
        error: `A number that is not negative, with at most ${places} digits after the point.`,
      };
    }
    return { value: typed };
  }
  if (spec.kind === "colour") {
    const problem = colourProblem(typed);
    return problem === null ? { value: typed.toLowerCase() } : { error: problem };
  }
  if (spec.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(typed)) {
    return { error: "A date, as YYYY-MM-DD." };
  }
  if (spec.kind === "moment") {
    const shaped = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(typed);
    const moment = shaped ? new Date(typed) : null;
    if (moment === null || Number.isNaN(moment.getTime())) {
      return { error: "A day and a time of day." };
    }
    return { value: moment.toISOString() };
  }
  return { value: typed };
}

function unchanged(spec: FieldSpec, stored: unknown, wanted: unknown): boolean {
  switch (spec.kind) {
    case "boolean":
      return (stored === true) === wanted;
    case "lines":
      return JSON.stringify(list(stored)) === JSON.stringify(wanted);
    case "set":
      return sameSet(list(stored), wanted as string[]);
    case "decimal":
      if (typeof stored === "string" && typeof wanted === "string") {
        return canonicalDecimal(stored) === canonicalDecimal(wanted);
      }
      break;
    case "moment":
      // To the minute, as the box shows it.
      if (typeof stored === "string" && typeof wanted === "string") {
        return localMoment(stored) === localMoment(wanted);
      }
      break;
    default:
  }
  const was = stored === undefined || stored === "" ? null : stored;
  return was === wanted;
}

// --- 0.9.18: a blank shown as what it stands for (P-321 (8)) ---

/** Whether any of the named fields that the form asks for holds a value. */
function anyFilled(specs: readonly FieldSpec[], names: readonly string[], values: FormValues) {
  return names.some((name) => {
    const spec = specs.find((one) => one.name === name);
    if (!spec || !asked(spec, values)) return false;
    const result = read(spec, values[name]);
    return "value" in result && given(result.value);
  });
}

/** Whether a record holds none of the named fields. */
function heldNone(record: Stored, names: readonly string[]): boolean {
  return names.every((name) => text(record[name]).trim() === "");
}

/**
 * What a field with `blankAs` sends: nothing (`none`), a value (`sent`), or what any field
 * sends (`other`). A blank, or the value it stands for chosen in a field that held none,
 * is the default, shown chosen: it is sent beside another field of its address, in a
 * change only where the record held none of them. The value it stands for chosen with no
 * other field filled is no address, and is sent as a blank where the record held another.
 * `record` is null for a record being made.
 */
type Defaulted = { as: "other" } | { as: "none" } | { as: "sent"; value: string | null };

function defaulted(
  specs: readonly FieldSpec[],
  spec: FieldSpec,
  values: FormValues,
  record: Stored | null,
): Defaulted {
  const standsFor = spec.blankAs;
  if (!standsFor) return { as: "other" };
  const typed = text(values[spec.name]).trim();
  const held = record === null ? "" : text(record[spec.name]).trim();
  const beside = anyFilled(specs, standsFor.with, values);
  if (typed === "" || (held === "" && typed === standsFor.value)) {
    if (!beside || (record !== null && !heldNone(record, standsFor.with))) return { as: "none" };
    return { as: "sent", value: standsFor.value };
  }
  if (typed === standsFor.value && !beside) {
    // Held so with nothing beside it, and left as it was: no change.
    if (record !== null && held === standsFor.value && heldNone(record, standsFor.with)) {
      return { as: "none" };
    }
    return { as: "sent", value: null };
  }
  return { as: "other" };
}

// --- end of 0.9.18 ---

export interface Built<T> {
  body: T;
  /** The names of the fields the body changes or sets. */
  changed: string[];
  /** What is wrong with a field, found before anything was sent. */
  errors: Record<string, string>;
}

/**
 * 0.9.20: whether a form holds anything the person changed, to save or to undo: a field
 * that cannot be sent as it was typed too, so that a press of Save says what is wrong
 * with it, where a button that cannot be pressed says nothing.
 */
export function holdsChange(built: Pick<Built<unknown>, "changed" | "errors">): boolean {
  return built.changed.length > 0 || Object.keys(built.errors).length > 0;
}

/**
 * The body of a `PATCH`: the version the record was read at and the fields that differ
 * from it, and nothing else. A field left as it was is left out, so that it is left alone.
 */
export function buildPatch<T extends { row_version: number }>(
  specs: readonly FieldSpec[],
  record: Stored & { row_version: number },
  values: FormValues,
): Built<T> {
  const body: Record<string, unknown> = { row_version: record.row_version };
  const changed: string[] = [];
  const errors: Record<string, string> = {};
  for (const spec of specs) {
    if (!asked(spec, values)) {
      const held = record[spec.name];
      if (spec.clearedWhenNotAsked && held !== null && held !== undefined && held !== "") {
        body[spec.name] = null;
        changed.push(spec.name);
      }
      continue;
    }
    // 0.9.18: a blank shown as what it stands for (P-321 (8)).
    const fallback = defaulted(specs, spec, values, record);
    if (fallback.as === "none") continue;
    if (fallback.as === "sent") {
      if (!unchanged(spec, record[spec.name], fallback.value)) {
        body[spec.name] = fallback.value;
        changed.push(spec.name);
      }
      continue;
    }
    const result = read(spec, values[spec.name]);
    if ("error" in result) {
      // What was typed cannot be sent. If it is what the form started with, it is no change.
      if (text(values[spec.name]).trim() !== text(record[spec.name])) {
        errors[spec.name] = result.error;
      }
      continue;
    }
    if (unchanged(spec, record[spec.name], result.value)) continue;
    body[spec.name] = result.value;
    changed.push(spec.name);
  }
  return { body: body as T, changed, errors };
}

/**
 * The body of a `POST` that creates: the fields that were given a value. A blank is left
 * out, so that the server's own default stands.
 */
export function buildCreate<T>(specs: readonly FieldSpec[], values: FormValues): Built<T> {
  const body: Record<string, unknown> = {};
  const changed: string[] = [];
  const errors: Record<string, string> = {};
  for (const spec of specs) {
    if (!asked(spec, values)) continue;
    // 0.9.18: a blank shown as what it stands for, sent beside another field (P-321 (8)).
    const fallback = defaulted(specs, spec, values, null);
    if (fallback.as === "none") continue;
    if (fallback.as === "sent") {
      if (fallback.value !== null) {
        body[spec.name] = fallback.value;
        changed.push(spec.name);
      }
      continue;
    }
    const result = read(spec, values[spec.name]);
    if ("error" in result) {
      errors[spec.name] = result.error;
      continue;
    }
    const { value } = result;
    if (!given(value)) continue;
    body[spec.name] = value;
    changed.push(spec.name);
  }
  return { body: body as T, changed, errors };
}

// --- what is typed when the record is read again: the rules of a form of details ---
// 0.9.6: what is typed into a form after its Save, while the page reads the record again,
// is kept (P-202). A field the person has changed since the form last took the record
// keeps what was typed; every other field takes what the record now has. The next save
// goes with the version of the record as it was read, so that it is not refused as stale.
// 0.9.25: a field is changed where it would send another value, as `buildPatch` compares
// it: text with spaces around it, or a set in another order, is the same (P-374 (2)).

/**
 * Whether two values of a field are the same change: what each would send, compared as a
 * change is. What cannot be sent is compared as it was typed.
 */
function alike(spec: FieldSpec, one: FormValue | undefined, other: FormValue | undefined) {
  const first = read(spec, one);
  const second = read(spec, other);
  if ("error" in first || "error" in second) {
    return JSON.stringify(one ?? "") === JSON.stringify(other ?? "");
  }
  return unchanged(spec, first.value, second.value);
}

/**
 * The fields that hold something other than what the form took the record as: those that
 * the form asks for and would send another value for.
 */
export function touched(
  specs: readonly FieldSpec[],
  taken: FormValues,
  values: FormValues,
): string[] {
  return specs
    .filter((spec) => asked(spec, values) && !alike(spec, taken[spec.name], values[spec.name]))
    .map((spec) => spec.name);
}

/**
 * The values of a form once the record has been read again: what the person changed since
 * `taken` stays, and every other field is filled from the record as it now is.
 */
export function carryTyped(
  specs: readonly FieldSpec[],
  taken: FormValues,
  values: FormValues,
  record: Stored,
): FormValues {
  const fresh = formOf(specs, record);
  for (const name of touched(specs, taken, values)) {
    const typed = values[name];
    if (typed !== undefined) fresh[name] = typed;
  }
  return fresh;
}

/**
 * The fields whose typed value is kept over a value someone else saved meanwhile: changed
 * by the person since `taken`, changed in the record read again since `taken` too, and to
 * something other than what was typed. Saving replaces what the record now has, and the
 * person is told so under each of them.
 */
export function changedMeanwhile(
  specs: readonly FieldSpec[],
  taken: FormValues,
  values: FormValues,
  record: Stored,
): string[] {
  const fresh = formOf(specs, record);
  return touched(specs, taken, values).filter((name) => {
    const spec = specs.find((one) => one.name === name) as FieldSpec;
    return !alike(spec, fresh[name], taken[name]) && !alike(spec, fresh[name], values[name]);
  });
}

/** What a field holds, in the words the form shows it in: a choice by its label. */
function shown(spec: FieldSpec, value: FormValue | undefined): string {
  const label = (one: string) => spec.options?.find((option) => option.value === one)?.label ?? one;
  if (value === undefined || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(label).join(", ");
  if (spec.kind === "tristate") return value === "true" ? "Yes" : value === "false" ? "No" : value;
  return label(value);
}

/**
 * What is said under a kept value that someone else changed meanwhile, given what the
 * record has now in the words the page shows it in. 0.9.27: a form written by hand says it
 * too, of the value it holds (P-384), in the owner's words (P-387 (1)).
 */
export function meanwhileSaid(now: string): string {
  return `Changed, now ${now === "" ? "blank" : `“${now}”`}. Save replaces it.`;
}

// The words of meanwhileSaid, where withNote puts them: first in a field's hint.
const NOTE = /^(Changed, now (?:blank|“.*?”)\. Save replaces it\.)(?: |$)/s;

/**
 * A field's hint, parted into the note of a value someone else changed meanwhile, blank
 * where it has none, and the rest. 0.9.27: the page shows the note as a warning (P-387 (2)).
 */
export function hintParts(hint: string): [note: string, rest: string] {
  const found = NOTE.exec(hint);
  return found?.[1] ? [found[1], hint.slice(found[0].length)] : ["", hint];
}

/** What is said under a kept field whose value someone else changed meanwhile. */
export function meanwhileNote(spec: FieldSpec, value: FormValue | undefined): string {
  return meanwhileSaid(shown(spec, value));
}

/** What is said beneath a field: that note first, where there is one, then its hint. */
export function withNote(note: string, hint: string | undefined): string {
  return [note, hint].filter(Boolean).join(" ");
}

/**
 * The record as a save left it, before the page has read it again: what was sent, over
 * the record as it was, with the version the server answered. Without a version in the
 * answer there is nothing to go on, and the record stays as it was.
 */
export function savedRecord<R extends { row_version: number }>(
  record: R,
  body: Readonly<Record<string, unknown>>,
  answer: unknown,
): R {
  const version =
    answer !== null && typeof answer === "object" && "row_version" in answer
      ? (answer as { row_version: unknown }).row_version
      : undefined;
  if (typeof version !== "number") return record;
  return { ...record, ...body, row_version: version };
}
