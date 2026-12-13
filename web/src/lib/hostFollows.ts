// 0.9.8: what follows from a host, as the forms of Retire, Replace and Import say it
// (P-247, P-248, P-249). The server holds every rule: this only says, in words, what it
// answered or is asked.

import { plural } from "./format";
import { notReportedPath, REGISTRATION_STATUSES } from "./systems";

/** The box of Replace (P-247): "The 3 things that run on it go to the new one". */
export function handOverLabel(count: number): string {
  return count === 1
    ? "The 1 thing that runs on it goes to the new one"
    : `The ${count.toLocaleString("en-US")} things that run on it go to the new one`;
}

// How many names are listed beneath the box, at most: "where they are few".
export const FEW = 10;

/** The names beneath the box, where they are few; none where there are more. */
export function fewNames(names: readonly string[]): readonly string[] {
  return names.length <= FEW ? names : [];
}

/**
 * What the answer to Replace adds of what runs on the item that left: where it went, or
 * that it stayed. Nothing where nothing ran on it.
 */
export function handedOverText(count: number, handedOver: boolean, came: string): string {
  if (count === 0) return "";
  if (handedOver) {
    return count === 1
      ? ` The 1 thing that ran on it runs on ${came} now.`
      : ` The ${count.toLocaleString("en-US")} things that ran on it run on ${came} now.`;
  }
  return count === 1
    ? " The 1 thing that runs on it stays on it."
    : ` The ${count.toLocaleString("en-US")} things that run on it stay on it.`;
}

/** What the box says once the item that comes is chosen, where it hosts nothing by its kind. */
export function hostsNothingHint(name: string, kind: string): string {
  return `Unticked: ${name} is of the kind ${kind.replaceAll("_", " ")}, which hosts nothing. Tick it to hand them over all the same; the server says whether it may.`;
}

// --- a tool's report (P-248) -------------------------------------------------------------

/** What a file that a tool reported holds, one and many, by the kind of its records (P-333). */
function reportedNoun(entity: string): [one: string, many: string] {
  return entity === "device_groups" ? ["device group", "device groups"] : ["item", "items"];
}

/** What the box of a tool's report does, beneath it, by what the file holds. */
export function completeHint(entity: string): string {
  // A JSON file may say itself what it holds: until it is read, either is meant.
  const what = entity === "" ? "item, or device group," : reportedNoun(entity)[0];
  return `Every ${what} registered with the system that the file does not name is marked as not reported, to be looked at. Nothing is retired, moved or unregistered: the next file that names it makes it registered again.`;
}

/** "an item", "a device group". */
function article(noun: string): string {
  return `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;
}

/** Why a complete import marks nothing, as the job says in `not_reported_held`. */
export type NotReportedHeld = "rejected" | "skipped" | "stale" | "none_found" | null;

const HELD_WORDS: Readonly<Record<string, string>> = {
  rejected: "a row was rejected",
  skipped: "the rows that were rejected were left out",
  stale: "a row was left out, its record having changed since the preview",
};

/**
 * What the preview of a complete report says it would mark, or the applied one marked.
 * `named` says whether the first of them are listed after it: the sentence then ends in
 * a colon, and otherwise in a full stop.
 */
export function notReportedText(
  job: {
    entity: string;
    complete: boolean | null;
    status: string;
    not_reported: number;
    not_reported_held?: NotReportedHeld;
    rejected: number;
    system: { name: string } | null;
  },
  named = false,
): string {
  if (!job.complete) return "";
  const system = job.system?.name ?? "the system";
  const count = job.not_reported;
  const held = job.not_reported_held ?? null;
  const [one, many] = reportedNoun(job.entity);
  if (held === "none_found") {
    // 0.9.20: as of a file sent under another system's name (P-350).
    return job.status === "previewed"
      ? `Nothing will be marked as not reported: no row finds ${article(one)} that is here. Check that the file is from ${system}.`
      : `Nothing was marked as not reported: no row found ${article(one)} that was here. Check that the file is from ${system}.`;
  }
  if (job.status === "previewed") {
    if (held !== null || job.rejected > 0) {
      return `Nothing will be marked as not reported: a row is rejected, and only a file applied whole is everything ${system} reports.`;
    }
    return count === 0
      ? `Every ${one} registered with ${system} is named by the file: none will be marked as not reported.`
      : `${plural(count, `${one} registered with`, `${many} registered with`)} ${system} ${count === 1 ? "is" : "are"} not named by the file, and will be marked as not reported once it is applied whole${named ? ":" : "."}`;
  }
  if (job.status === "applied" || job.status === "stopped") {
    if (held !== null) {
      return `Nothing was marked as not reported: ${HELD_WORDS[held] ?? held}, and only a file applied whole is everything ${system} reports.`;
    }
    if (job.status === "stopped") {
      return "Nothing is marked as not reported until the file is applied whole.";
    }
    return count === 0
      ? `No ${one} was marked as not reported by ${system}.`
      : `${plural(count, `${one} was`, `${many} were`)} marked as not reported by ${system}, each to be looked at.`;
  }
  return "Nothing is marked as not reported until the file is applied whole.";
}

/**
 * 0.9.23: once an import is applied and has marked any, the way to the list of what its
 * system does not report now (P-359): the words of the link and what follows it. The list
 * of items finds an item by the registration of its stack or its cluster too, whose members
 * the system may report themselves, so its words name both. Null where the import marked
 * none, and where the system is gone.
 */
export function notReportedList(job: {
  entity: string;
  status: string;
  not_reported: number;
  system: { name: string } | null;
}): { path: string; link: string; after: string } | null {
  if (job.status !== "applied" || job.not_reported === 0 || !job.system) return null;
  const { name } = job.system;
  return job.entity === "device_groups"
    ? {
        path: notReportedPath("groups", name),
        link: `Everything ${name} does not report now`,
        after: ", from earlier imports too.",
      }
    : {
        path: notReportedPath("items", name),
        link: `Every item ${name} does not report now`,
        after: ", or whose stack or cluster it does not report, from earlier imports too.",
      };
}

// --- what is to be looked at (P-249) -----------------------------------------------------

/** The filter of a list for every record with a reason to be looked at. */
export const TO_REVIEW = "review:empty:false";

/** 0.9.20: the two lists whose records are marked: the items, and the groups (P-350). */
export type Reviewed = "items" | "groups";

/** A list filtered by its marks; that of the items with the minor ones among them. */
function reviewedPath(of: Reviewed, filter: string): string {
  const query = new URLSearchParams({ filter, ...(of === "items" ? { minor: "1" } : {}) });
  return `/${of}?${query.toString()}`;
}

/** The list with every record to be looked at. */
export function toReviewPath(of: Reviewed = "items"): string {
  return reviewedPath(of, TO_REVIEW);
}

/** The first page's line, as a link and what follows it. */
export function toReviewText(
  count: number,
  of: Reviewed = "items",
): { link: string; after: string } {
  return {
    link:
      of === "items"
        ? plural(count, "item is", "items are")
        : plural(count, "group is", "groups are"),
    after: " to be looked at",
  };
}

/** The reasons a record is to be looked at, in the order the first page says them. */
export type ReviewReasonName =
  "no_host" | "host_gone" | "not_reported" | "hardware_differs" | "members_differ";
export const REVIEW_ORDER: Readonly<Record<Reviewed, readonly ReviewReasonName[]>> = {
  items: ["no_host", "host_gone", "not_reported", "hardware_differs"],
  groups: ["not_reported", "members_differ"],
};

const REASON_WORDS: Readonly<Record<ReviewReasonName, [one: string, many: string]>> = {
  no_host: ["names no host", "name no host"],
  host_gone: ["has a host that is gone", "have a host that is gone"],
  not_reported: ["is reported no more by a tool", "are reported no more by a tool"],
  hardware_differs: ["is not the hardware on record", "are not the hardware on record"],
  members_differ: ["has other members than on record", "have other members than on record"],
};

/**
 * 0.9.8, review: the first page says why each is to be looked at by a link of its own for
 * each reason, to the list filtered by it, so that the list it opens says the reason
 * in its filter without a column of its own. A reason that counts none is left out.
 */
export function reviewReasonParts(
  counts: Readonly<Partial<Record<ReviewReasonName, number>>>,
  of: Reviewed = "items",
): { reason: ReviewReasonName; count: number; text: string; path: string }[] {
  return REVIEW_ORDER[of].flatMap((reason) => {
    const count = counts[reason] ?? 0;
    if (count === 0) return [];
    const [one, many] = REASON_WORDS[reason];
    return [
      {
        reason,
        count,
        text: plural(count, one, many),
        path: reviewedPath(of, `review:eq:${reason}`),
      },
    ];
  });
}

// --- the status of a registration, in a grid (P-341, P-350) ------------------------------

interface Registered {
  status: string;
  system: { name: string };
}

/**
 * The statuses of the registrations of a record, each once and with its systems, as the
 * column that filters by them shows them: by the alphabet, as the list sorts by the first
 * of them, and a removed one too, which the filter finds where it is named.
 */
export function registrationStatusText(registrations: readonly Registered[]): string {
  return REGISTRATION_STATUSES.map(({ value, label }) => ({
    label,
    systems: registrations.filter((one) => one.status === value).map((one) => one.system.name),
  }))
    .filter(({ systems }) => systems.length > 0)
    .map(({ label, systems }) => `${label}: ${[...new Set(systems)].join(", ")}`)
    .sort()
    .join("; ");
}
