// A stored preview, of an import or of a bulk edit, as a page shows it.
//
// The server works out what every row would do and keeps it, and applies it in the
// background when asked. Nothing is decided here: this turns the job and its rows into
// words, says how far a preview or an apply has got, and asks for the rows a page at a
// time.

import type { Schemas } from "../api/client";
import { countText, plural } from "./format";
import { isMemberSeen, memberSeenText } from "./observedHardware";
import { optionLabel } from "./options";
import type { Option } from "./patch";
import { REGISTRATION_STATUSES } from "./systems";
import { CHANGED_SINCE_PREVIEW } from "./words";

export type Job = Schemas["ImportJobOut"];
export type PreviewRow = Schemas["ImportRowOut"];
export type Preview = Schemas["ImportPreview"];
export type Outcome = PreviewRow["outcome"];

export const OUTCOMES: readonly Outcome[] = [
  "create",
  "update",
  "unchanged",
  "unmatched",
  "rejected",
];
/** How many rows of a preview a page shows, which is also how many a preview answers with. */
export const ROWS_PAGE = 100;

const COUNT_OF = {
  create: "created",
  update: "updated",
  unchanged: "unchanged",
  unmatched: "unmatched",
  rejected: "rejected",
} as const satisfies Record<Outcome, keyof Job>;

const OUTCOME_LABELS: Readonly<Record<Outcome, string>> = {
  create: "Create",
  update: "Update",
  unchanged: "Unchanged",
  unmatched: "Not found here",
  rejected: "Rejected",
};

export function isOutcome(value: string): value is Outcome {
  return (OUTCOMES as readonly string[]).includes(value);
}

export function outcomeLabel(outcome: string): string {
  return isOutcome(outcome) ? OUTCOME_LABELS[outcome] : outcome;
}

/** How many rows of a job have an outcome. With no outcome, how many rows it has. */
export function outcomeCount(job: Job, outcome: Outcome | ""): number {
  return outcome === "" ? job.row_count : job[COUNT_OF[outcome]];
}

/**
 * 0.9.20: whether a job says how many of its rows found no record (P-334): one of a file
 * that changes only what is there, or any that has such a row. A bulk edit holds the same
 * mode within, and has none.
 */
export function saysUnmatched(job: Pick<Job, "source" | "mode" | "unmatched">): boolean {
  return job.unmatched > 0 || (job.source === "file" && job.mode === "update");
}

/**
 * The rows a preview shows under Rows: all of them, those of one outcome, or, 0.9.25, those
 * that have a note, of any outcome (P-377).
 */
export type RowsShown = Outcome | "" | "noted";

/** The rows a choice of the filter over a preview's rows shows: all, where it is no other. */
export function rowsShown(value: string): RowsShown {
  return value === "noted" || isOutcome(value) ? value : "";
}

/**
 * The choices of the filter over a preview's rows, each with its count; and the rows with a
 * note, which the job does not count. A bulk edit creates nothing, and is not asked for
 * what it would create (P-204, P-397).
 */
export function outcomeOptions(job: Job): Option[] {
  return [
    { value: "", label: `All rows (${countText(job.row_count)})` },
    ...OUTCOMES.filter(
      (outcome) =>
        (outcome !== "unmatched" || saysUnmatched(job)) &&
        (outcome !== "create" || job.source !== "bulk"),
    ).map((outcome) => ({
      value: outcome,
      label: `${OUTCOME_LABELS[outcome]} (${countText(outcomeCount(job, outcome))})`,
    })),
    { value: "noted", label: "With a note" },
  ];
}

/** The query of `GET /imports/{hid}/rows` for one page of rows. */
export function rowsQuery(
  shown: RowsShown,
  offset: number,
): { outcome?: Outcome; noted?: true; limit: number; offset: number } {
  return {
    ...(shown === "noted" ? { noted: true } : shown === "" ? {} : { outcome: shown }),
    limit: ROWS_PAGE,
    offset: Math.max(0, Math.floor(offset)),
  };
}

export interface RowsPage {
  items: PreviewRow[];
  total: number;
}

/**
 * The page of rows that a preview's own answer already holds, or null when the page
 * wanted has to be asked for. The answer holds the first rows of all outcomes; it is
 * used only when it is a whole page, so that the next page starts where this one ends.
 */
export function firstPage(
  preview: Preview | null | undefined,
  shown: RowsShown,
  offset: number,
): RowsPage | null {
  if (!preview || shown !== "" || offset !== 0) return null;
  const whole = Math.min(ROWS_PAGE, preview.job.row_count);
  if (preview.rows.length !== whole) return null;
  return { items: preview.rows, total: preview.job.row_count };
}

/** One value of a row, as a file would write it. Blank is said in words. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "(blank)";
  if (Array.isArray(value)) {
    return value.length === 0 ? "(blank)" : value.map(entryText).join("; ");
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** One of a list: 0.9.20: what was seen at a member number of a stack is said in words (P-336). */
function entryText(one: unknown): string {
  return isMemberSeen(one) ? memberSeenText(one) : valueText(one);
}

/** One change of a row, as "field: old → new". */
export function changeText(change: Schemas["RowChange"]): string {
  // 0.9.8: a row of a file read from a system makes the item's registration with it, or
  // brings it back, which is said by its status (P-248).
  if (change.field === "registration") {
    const status = (value: unknown) =>
      typeof value === "string" && value !== ""
        ? optionLabel(REGISTRATION_STATUSES, value)
        : "not registered";
    return `registration with the system: ${status(change.old)} → ${status(change.new)}`;
  }
  const said = `${change.field}: ${valueText(change.old)} → ${valueText(change.new)}`;
  // 0.9.17: a row that makes its record retired says so plainly, before the change (P-311).
  if (change.field === "record_status" && change.new === "retired" && !change.old) {
    return `made retired, as the file says: ${said}`;
  }
  // 0.9.18: a value a format writes again is said beside the file's, so that what an
  // import would tidy is seen before it is applied (P-322 (5)).
  if (change.as_in_file !== undefined && change.as_in_file !== null) {
    return `${said} (in the file: ${valueText(change.as_in_file)})`;
  }
  return said;
}

// What a bulk edit asks of the boxes of external systems: no column of a file, and the
// message names the system (P-349).
const BOXES = new Set(["register_with", "unregister_from"]);

/** Why a row is rejected, as "field: message", or the message alone when it names no column. */
export function reasonText(reason: Schemas["RowReason"]): string {
  return reason.field && !BOXES.has(reason.field)
    ? `${reason.field}: ${reason.message}`
    : reason.message;
}

/**
 * Every reason of a row, each once: why the apply left it out, then why the preview rejected
 * it, which for a rejected row that an apply went without is the same (P-397).
 */
export function rowReasons(row: Pick<PreviewRow, "applied_reasons" | "reasons">): string[] {
  return [...new Set([...row.applied_reasons, ...row.reasons].map(reasonText))];
}

/**
 * What is done about the rejected rows of a preview, after how many they are: they are put
 * right and previewed again, or the rest is applied, where there is any (P-397).
 */
export function rejectedNext(job: Pick<Job, "row_count" | "rejected" | "unmatched">): string {
  const them = job.rejected === 1 ? "it" : "them";
  const rest = rowsToApply(job) > 0 ? `, or apply the rest without ${them}` : "";
  return `Correct ${them} and preview again${rest}.`;
}

/**
 * The counts of a preview in a sentence: "2 to create, 1 to update, 5 unchanged, 0
 * rejected". 0.9.19: each with the separator of thousands (P-195). 0.9.20: and those not
 * found here, where the job says how many (P-334). A bulk edit creates nothing, and does not
 * say it would, in the list of the past imports either (P-204, P-397).
 */
export function countsText(job: Job): string {
  return [
    ...(job.source === "bulk" ? [] : [`${countText(job.created)} to create`]),
    `${countText(job.updated)} to update`,
    `${countText(job.unchanged)} unchanged`,
    ...(saysUnmatched(job) ? [`${countText(job.unmatched)} not found here`] : []),
    `${countText(job.rejected)} rejected`,
  ].join(", ");
}

/**
 * 0.9.20: what the rows that found no record are, before the names of the first of them
 * (P-334): no error, and the gap between what a tool sees and what is recorded. The kind of
 * record is named, since a device may be here as one kind and not as the other. Blank
 * where every row found its record.
 */
export function unmatchedText(job: Job): string {
  if (job.unmatched === 0) return "";
  const one = job.unmatched === 1;
  const rows = plural(job.unmatched, "row");
  const what = SOUGHT[job.entity] ?? "record";
  return applyBegun(job)
    ? `${rows} found no ${what} here. ${one ? "It was" : "They were"} left out, and nothing was added:`
    : `${rows} ${one ? "finds" : "find"} no ${what} here. ${one ? "It is" : "They are"} left out, and nothing is added:`;
}

/** How many of the unmatched rows that have a note a page reads after those a job names. */
const NOTED_PAGE = 10;

/**
 * The query of `GET /imports/{hid}/rows` for the unmatched rows that have a note and come
 * after those the job names, `unmatched_first`, which are the first of the file and show
 * their notes already: so the note of row 5,000 is shown too (P-364). Null where the job
 * names every unmatched row.
 */
export function notedQuery(job: Pick<Job, "unmatched" | "unmatched_first">) {
  if (job.unmatched <= job.unmatched_first.length) return null;
  const told = job.unmatched_first.filter((one) => one.note).length;
  return { outcome: "unmatched" as const, noted: true, offset: told, limit: NOTED_PAGE };
}

/**
 * The last line under the unmatched rows, where not all are listed: how many are not, and
 * how many of those have a note. Empty where every one is listed.
 */
export function unmatchedMore(listed: number, unmatched: number, notedLeft: number): string {
  const more = unmatched - listed;
  if (more <= 0) return "";
  const every = `and ${countText(more)} more`;
  const all = "choose Not found here under Rows to see every one";
  if (notedLeft <= 0) return `${every}: ${all}`;
  // 0.9.25: and the rows with a note, at once (P-377).
  return `${every}, ${countText(notedLeft)} of them with a note: choose Not found here under Rows to see them all, or With a note for the noted ones`;
}

/** What the rows of a tool's file are of, where they find none. */
const SOUGHT: Readonly<Record<string, string>> = { items: "item", device_groups: "device group" };

/** How many rows an apply works: all but those rejected, and those that found no record. */
export function rowsToApply(job: Pick<Job, "row_count" | "rejected" | "unmatched">): number {
  return Math.max(0, job.row_count - job.rejected - job.unmatched);
}

/**
 * Whether a job was never asked to be applied: previewed, being previewed, or a preview
 * that failed in the background.
 */
export function notAsked(job: Counted): boolean {
  return job.status === "previewed" || isPreviewing(job) || previewFailed(job);
}

/** What a job is called on its page: a preview, and an import once it is to be applied (P-396). */
export function jobTitle(job: Counted & Pick<Job, "source" | "file_name">): string {
  if (job.source === "bulk") return "Bulk edit";
  return `${notAsked(job) ? "Preview" : "Import"} of ${job.file_name ?? "a file"}`;
}

/**
 * Who made a job, or asked for its apply: an account by its name. Where no account did, the
 * command line on the server did, as `hirdir admin load-examples` does (P-396).
 */
export function madeBy(hid: string | null, name: string | null): string {
  return name ?? (hid === null ? "the command line" : "an account that is gone");
}

const STATUS_LABELS: Readonly<Record<Job["status"], string>> = {
  previewing: "Being previewed",
  previewed: "Previewed, not applied",
  queued: "Waiting to be applied",
  applying: "Being applied",
  applied: "Applied",
  stopped: "Stopped partway, to be resumed",
  failed: "Failed: nothing was applied",
};

export function statusLabel(job: Job): string {
  // 0.9.19: a preview that failed in the background was never whole, and is sent again (P-325).
  if (previewFailed(job)) return "Preview failed";
  // 0.9.25: one that waits behind other jobs says so, as the job's part does (P-371).
  if (previewWaiting(job)) return "Waiting to be previewed";
  if (job.status === "applied") {
    const without: string[] = [];
    if (job.skip_rejected && job.rejected > 0) without.push("the rejected rows");
    if (job.stale > 0) without.push("the rows changed since the preview");
    if (without.length > 0) return `Applied, without ${without.join(" and ")}`;
  }
  return STATUS_LABELS[job.status] ?? job.status;
}

// --- the preview, in the background (P-325) -----------------------------------------
//
// 0.9.19: a file of more than a hundred rows, and a bulk edit of more than a hundred
// items, is answered at once with its job, `previewing`, and no rows. The background
// work previews it and says how far it has got, `rows_previewed` of `row_count`; the job
// is then `previewed`, as a preview answered at once is, or `failed`, with why in
// `failure`, and nothing of its rows kept. Until it is previewed, its rows are not
// listed and it is not applied: the server answers both with a 409.

export function isPreviewing(job: Pick<Job, "status">): boolean {
  return job.status === "previewing";
}

/** Whether a page reads a job again every moment: its preview or its apply is under way. */
export function isUnderWay(job: Pick<Job, "status">): boolean {
  return isPreviewing(job) || isWorking(job);
}

type Counted = Pick<
  Job,
  | "status"
  | "row_count"
  | "rows_previewed"
  | "created"
  | "updated"
  | "unchanged"
  | "unmatched"
  | "rejected"
>;

/**
 * Whether a job holds what each of its rows would do, so that its counts and its rows
 * are shown: every job but one still being previewed, and one whose preview failed
 * before it was whole. Every row of a whole preview has an outcome, so its counts add up
 * to its rows; a failed job of a release before 0.7.0 was previewed whole, and one that
 * failed in the background kept none of them.
 */
export function hasPreview(job: Counted): boolean {
  if (isPreviewing(job)) return false;
  if (job.status !== "failed") return true;
  const counted = job.created + job.updated + job.unchanged + job.unmatched + job.rejected;
  return job.rows_previewed >= job.row_count && counted >= job.row_count;
}

/**
 * A preview that failed in the background: it was never whole, is never applied, and is
 * sent again.
 */
export function previewFailed(job: Counted): boolean {
  return job.status === "failed" && !hasPreview(job);
}

/** How far a preview has got: "Previewing 3,200 of 10,000 rows". */
export function previewingText(
  job: Pick<Job, "rows_previewed" | "row_count">,
  noun: [one: string, many: string] = ["row", "rows"],
): string {
  return `Previewing ${countText(job.rows_previewed)} of ${plural(job.row_count, noun[0], noun[1])}`;
}

/**
 * What a preview that was followed in the background found, said once it has come:
 * "Previewed: 9,990 to create, 0 to update, 0 unchanged, 10 rejected". A bulk edit
 * creates nothing, and does not say it would (P-204).
 */
export function previewedText(
  job: Pick<
    Job,
    "source" | "mode" | "created" | "updated" | "unchanged" | "unmatched" | "rejected"
  >,
): string {
  const counts: Array<[count: number, what: string]> = [
    [job.created, "to create"],
    [job.updated, "to update"],
    [job.unchanged, "unchanged"],
    ...(saysUnmatched(job) ? [[job.unmatched, "not found here"] as [number, string]] : []),
    [job.rejected, "rejected"],
  ];
  const said = (job.source === "bulk" ? counts.slice(1) : counts).map(
    ([count, what]) => `${countText(count)} ${what}`,
  );
  return `Previewed: ${said.join(", ")}`;
}

/**
 * What came to an end between two readings of a job: its preview, which was under way
 * and is no longer, previewed or failed; its apply, likewise, applied or stopped; or
 * nothing. A job read for the first time has ended nothing that this page saw.
 */
export function whatEnded(
  before: Job["status"] | undefined,
  after: Job["status"],
): "preview" | "apply" | null {
  if (before === undefined) return null;
  if (before === "previewing" && after !== "previewing") return "preview";
  if (WORKING.includes(before) && !WORKING.includes(after)) return "apply";
  return null;
}

/** What the rows of a job are, one and many: the items of a bulk edit, the rows of a file. */
export function jobNoun(job: Pick<Job, "source">): [one: string, many: string] {
  return job.source === "bulk" ? ["item", "items"] : ["row", "rows"];
}

/** A preview in the background with none of its rows counted yet. */
function noneCounted(job: Pick<Job, "status" | "rows_previewed">): boolean {
  return isPreviewing(job) && job.rows_previewed <= 0;
}

/**
 * A preview in the background that waits its turn: a job is ahead of it, `ahead`, or the
 * background work that takes it up is not running, as the job says, `worker` (review R1,
 * P-374). One with nothing ahead has begun, with none of its rows counted yet (P-366).
 */
export function previewWaiting(
  job: Pick<Job, "status" | "rows_previewed" | "ahead" | "worker">,
): boolean {
  return noneCounted(job) && (job.ahead > 0 || job.worker === "not_running");
}

/**
 * Whether a job may still wait for the background work to take it up: a preview with none
 * of its rows counted, or an apply that waits.
 */
export function waitsItsTurn(job: Pick<Job, "status" | "rows_previewed">): boolean {
  return noneCounted(job) || job.status === "queued";
}

/**
 * What is said of a job that waits where the background work is not running, as the job
 * says, `worker` (P-267, P-374): nothing where it runs.
 */
export function workerNote(job: Pick<Job, "status" | "rows_previewed" | "worker">): string {
  if (job.worker !== "not_running" || !waitsItsTurn(job)) return "";
  const what = isPreviewing(job) ? "preview" : "apply";
  return `Background work not running: the ${what} waits until it starts.`;
}

/** How far a job has got, in quarters, from 0 to 4: none until a row is done. */
export function quarterOf(done: number, count: number): number {
  if (!(count > 0) || !(done > 0)) return 0;
  return Math.min(4, Math.floor((done / count) * 4));
}

const QUARTERS = ["", "A quarter of", "Half of", "Three quarters of"] as const;

/** "Half of the 10,000 rows previewed.", "All 10,000 rows worked.", or "" before a quarter. */
function quarterText(
  done: number,
  count: number,
  noun: [one: string, many: string],
  did: string,
): string {
  const quarter = quarterOf(done, count);
  const rows = plural(count, noun[0], noun[1]);
  if (quarter === 0) return "";
  return quarter === 4 ? `All ${rows} ${did}.` : `${QUARTERS[quarter]} the ${rows} ${did}.`;
}

/**
 * What the page says aloud of a job, politely: each change of its state, and between,
 * how far it has got by the quarter, so that a preview or an apply of 10,000 rows is not
 * read out at every reading of it, while its numbers on show move at each (review R2).
 * A stop and a failure are said by `jobAlarm`.
 */
export function jobSaid(job: Job, noun: [one: string, many: string] = jobNoun(job)): string {
  switch (job.status) {
    case "previewing":
      if (previewWaiting(job)) return "Waiting to be previewed, in its turn.";
      return (
        quarterText(job.rows_previewed, job.row_count, noun, "previewed") || "Being previewed."
      );
    case "previewed":
      return `${previewedText(job)}.`;
    case "queued":
      return "Waiting to be applied, in its turn.";
    case "applying":
      return quarterText(job.rows_done, job.row_count, noun, "worked") || "Being applied.";
    case "applied":
      return `Applied: ${appliedText(job, noun)}.`;
    default:
      return "";
  }
}

/**
 * Why a job stopped or failed, as the server says it, to follow a colon: its words as
 * they are, ending in one full stop; `none` where it says nothing (review P3).
 */
export function failureText(failure: string | null | undefined, none: string): string {
  const said = (failure ?? "").trim().replace(/[\s.;:,]+$/u, "");
  return said === "" ? none : `${said}.`;
}

/** The first words of a stop, and of each kind of failure, before why. */
export const STOPPED_LEAD = "The apply stopped partway";
export const PREVIEW_FAILED_LEAD = "The preview failed, and nothing was applied";
export const NOT_APPLIED_LEAD = "Nothing was applied";
export const NO_REASON = "the server did not say why.";
/** Why a job of a release before 0.7.0 failed, where it does not say. */
export const OLD_FAILURE = "a record changed after this preview.";

/** What the page says at once of a job that stopped or failed, and nothing of another. */
export function jobAlarm(job: Job): string {
  if (job.status === "stopped") return `${STOPPED_LEAD}: ${failureText(job.failure, NO_REASON)}`;
  if (job.status !== "failed") return "";
  return previewFailed(job)
    ? `${PREVIEW_FAILED_LEAD}: ${failureText(job.failure, NO_REASON)}`
    : `${NOT_APPLIED_LEAD}: ${failureText(job.failure, OLD_FAILURE)}`;
}

/**
 * The sentence that opens the preview of a bulk edit, before and after the items it
 * changes, as is true of the job: being previewed, previewed, failed, or applied.
 */
export function bulkIntro(job: Job): { before: string; after: string } {
  if (previewFailed(job)) {
    return { before: "The change to ", after: " could not be previewed. Nothing changed." };
  }
  const before = "What the change would do to ";
  if (isPreviewing(job)) {
    return { before, after: ", row by row, once previewed. Nothing changed yet." };
  }
  if (!applyBegun(job)) return { before, after: ", row by row. Nothing changed yet." };
  return { before, after: ", row by row." };
}

// --- the apply, in the background -----------------------------------------------------
//
// An apply answers at once, and the server works the rows in batches beside the
// requests. The job says how far it has got, `rows_done` of `row_count`, and once every
// row is worked how many were applied and how many were left out as changed since the
// preview. What was worked and is neither was refused.

/** The states of a job whose apply is under way: it is read again until it is in another. */
export const WORKING: readonly Job["status"][] = ["queued", "applying"];

export function isWorking(job: Pick<Job, "status">): boolean {
  return WORKING.includes(job.status);
}

/**
 * Whether the apply of a job has been asked for, so that the job says what it did: not
 * while it is being previewed or waits to be applied, and not when it failed.
 */
export function applyBegun(job: Pick<Job, "status">): boolean {
  return job.status !== "previewing" && job.status !== "previewed" && job.status !== "failed";
}

/**
 * The rows the apply refused: of those it worked, the ones neither applied nor stale, nor
 * of no record here, which it counts as worked and passes over (P-334).
 */
export function refusedAtApply(
  job: Pick<Job, "rows_done" | "applied" | "stale" | "unmatched">,
): number {
  return Math.max(0, job.rows_done - job.applied - job.stale - job.unmatched);
}

/** How far an apply has got: "120 of 300 rows worked". */
export function progressText(
  job: Pick<Job, "rows_done" | "row_count">,
  noun: [one: string, many: string] = ["row", "rows"],
): string {
  return `${countText(job.rows_done)} of ${plural(job.row_count, noun[0], noun[1])} worked`;
}

/**
 * What an apply did, in a sentence: "3 rows applied, 1 left out as changed since the
 * preview, none refused". 0.9.20: and how many found no record, where any did (P-334).
 */
export function appliedText(
  job: Pick<Job, "rows_done" | "applied" | "stale" | "unmatched">,
  noun: [one: string, many: string] = ["row", "rows"],
): string {
  const refused = refusedAtApply(job);
  return [
    `${plural(job.applied, noun[0], noun[1])} applied`,
    ...(job.unmatched > 0 ? [`${countText(job.unmatched)} not found here`] : []),
    `${job.stale === 0 ? "none" : countText(job.stale)} left out as changed since the preview`,
    `${refused === 0 ? "none" : countText(refused)} refused`,
  ].join(", ");
}

/** What a stopped job had done when it stopped: "50 of 300 rows had been worked". */
export function stoppedText(
  job: Pick<Job, "rows_done" | "row_count">,
  noun: [one: string, many: string] = ["row", "rows"],
): string {
  return `${countText(job.rows_done)} of ${plural(job.row_count, noun[0], noun[1])} had been worked`;
}

export type AppliedOutcome = NonNullable<PreviewRow["applied_outcome"]>;

const APPLIED_LABELS: Readonly<Record<AppliedOutcome, string>> = {
  create: "Created",
  update: "Updated",
  unchanged: "Unchanged",
  unmatched: "Not found here",
  stale: CHANGED_SINCE_PREVIEW,
  rejected: "Refused",
};

/** What the apply did with a row, for people. Blank until it is worked. */
export function appliedLabel(outcome: PreviewRow["applied_outcome"]): string {
  return outcome ? (APPLIED_LABELS[outcome] ?? outcome) : "";
}

/** The rows an apply left out: those changed since the preview, and those it refused. */
export type LeftOut = "stale" | "rejected";

/** The query of `GET /imports/{hid}/rows` for one page of the rows an apply left out. */
export function leftOutQuery(
  outcome: LeftOut,
  offset: number,
): { applied_outcome: LeftOut; limit: number; offset: number } {
  return { applied_outcome: outcome, limit: ROWS_PAGE, offset: Math.max(0, Math.floor(offset)) };
}

/** How many rows an apply left out of one kind, as the job counts them. */
export function leftOutCount(job: Job, outcome: LeftOut): number {
  return outcome === "stale" ? job.stale : refusedAtApply(job);
}

/**
 * The page of each kind of record that has one, by the kind the audit trail names it by
 * (P-186). A kind with no page of its own, a tag, an address or a member of a group, is
 * not here.
 */
const PAGE_OF_KIND: Readonly<Record<string, string>> = {
  item: "/items/",
  catalog_entry: "/catalog/",
  vendor: "/vendors/",
  owner: "/owners/",
  device_group: "/groups/",
  operator: "/operators/",
  contact: "/contacts/",
  circuit: "/circuits/",
  circuit_group: "/circuit-groups/",
  agreement: "/agreements/",
  contract: "/contracts/",
  purchase_request: "/purchases/",
  external_system: "/systems/",
  capacity_line: "/capacity/",
  import_job: "/import/",
  region: "/geography/region/",
  site: "/geography/site/",
  location: "/geography/location/",
  user: "/admin/users/",
  user_group: "/admin/groups/",
};

/** The kinds whose page only an Admin may open. */
const ADMIN_KINDS: ReadonlySet<string> = new Set(["user", "user_group"]);

/** The kind of record of each entity an import or a bulk edit names. */
const KIND_OF_ENTITY: Readonly<Record<string, string>> = {
  items: "item",
  catalog_entries: "catalog_entry",
  vendors: "vendor",
  owners: "owner",
  device_groups: "device_group",
};

/**
 * The page of a record, by the kind the audit trail names it by, as a path of the app,
 * where its kind has one. A page that only an Admin may open is a page only for an Admin.
 */
export function kindPath(
  kind: string,
  hid: string | null | undefined,
  admin = false,
): string | null {
  const page = PAGE_OF_KIND[kind];
  if (page === undefined || !hid || (ADMIN_KINDS.has(kind) && !admin)) return null;
  return `${page}${encodeURIComponent(hid)}`;
}

/** The page of the record a row names, as a path of the app, where its kind has one. */
export function recordPath(entity: string, hid: string | null | undefined): string | null {
  const kind = KIND_OF_ENTITY[entity];
  return kind === undefined ? null : kindPath(kind, hid);
}
