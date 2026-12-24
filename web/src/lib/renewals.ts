// The renewal worklist and the alert after sign-in, as words. The server works out which
// contracts are on each list, as of today, and gives for each list the filter that lists
// the same rows on the list of contracts, or of items for `overlapping`: a count leads to
// its rows. Nothing is worked out here but how to say it and where it leads.

import type { Schemas } from "../api/client";
import type { FilterNode } from "./filter";
import { filterText, viewFilter } from "./filter";
import { countText, plural } from "./format";
import { allows } from "./roles";

export type RenewalsReport = Schemas["RenewalsReport"];
export type RenewalGroup = Schemas["RenewalGroup"];
export type RenewalAlert = Schemas["RenewalAlert"];
export type RenewalSection = NonNullable<RenewalsReport["section"]>;
export type RenewalTotals = Schemas["RenewalTotals"];

export interface SectionInfo {
  value: RenewalSection;
  label: string;
  about: string;
  /** What the rows of the list are: contracts, or the items of `overlapping`. */
  of: "contracts" | "items";
}

/** The lists of the worklist, in the order they are acted on. */
export const RENEWAL_SECTIONS: readonly SectionInfo[] = [
  {
    value: "lapsed",
    label: "Lapsed",
    about:
      "Their period has ended while they still say Active: they cover nothing. Renew each, or mark it expired or its renewal pending.",
    of: "contracts",
  },
  {
    value: "renewal_pending",
    label: "Renewal pending",
    about:
      "The term has ended and the renewal is in procurement. They still cover now, and support goes through the account manager. Each says how long it has been pending.",
    of: "contracts",
  },
  {
    value: "overdue",
    label: "Pending too long",
    about:
      "Of those whose renewal is pending, the ones pending for longer than the setting renewal_pending_overdue_days: ask why.",
    of: "contracts",
  },
  {
    value: "ending",
    label: "Ending soon",
    about:
      "They cover today, and their period ends within the days asked for. Neither they nor their agreement has a renewal still to begin, and none is marked not to renew.",
    of: "contracts",
  },
  {
    value: "ends_with_term",
    label: "Marked not to renew",
    about:
      "The team marked them not to renew, as when a site closes. They end within the days asked for, or have ended. They stay listed until someone sets them to Expired or retires them, so the team sees what it lets go. The mark changes nothing by itself, and the alert never counts them.",
    of: "contracts",
  },
  {
    value: "to_review",
    label: "To review after a renewal",
    about:
      "Members of a renewed agreement that runs on, which still say Renewal pending or Expired. A renewal of the agreement does not change them. Make each active, remove it from the agreement, or retire it.",
    of: "contracts",
  },
  {
    value: "overlapping",
    label: "Under more than one contract",
    about:
      "Items that more than one contract covers today: a list to look at before a renewal, and not a fault.",
    of: "items",
  },
];

export function isRenewalSection(value: string | null | undefined): value is RenewalSection {
  return RENEWAL_SECTIONS.some((section) => section.value === value);
}

export function sectionInfo(section: RenewalSection): SectionInfo {
  return (
    RENEWAL_SECTIONS.find((one) => one.value === section) ?? (RENEWAL_SECTIONS[0] as SectionInfo)
  );
}

/** The agreements counted on the lists by themselves: renewing one renews its members. */
export const AGREEMENT_SECTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "lapsed", label: "Lapsed" },
  { value: "renewal_pending", label: "Renewal pending" },
  { value: "ending", label: "Ending soon" },
];

/** The page of the worklist. */
export const RENEWALS_PATH = "/contracts/renewals";

/** What the address of the worklist may say besides its view: the list open, and the group. */
export interface Opened {
  section: RenewalSection;
  /** The vendor of the group the list is narrowed to, or blank for the whole list. */
  vendor?: string;
  /** The agreement of that group, or `none` for the contracts that stand by themselves. */
  agreement?: string;
}

/** The key of a group of the worklist in an address: its vendor, and its agreement or none. */
export function groupKey(group: Pick<RenewalGroup, "vendor_hid" | "agreement_hid">): {
  vendor: string;
  agreement: string;
} {
  return { vendor: group.vendor_hid, agreement: group.agreement_hid ?? "none" };
}

/** The group an address names, or undefined where it names none or one there is not. */
export function findGroup(
  groups: readonly RenewalGroup[],
  vendor: string | null | undefined,
  agreement: string | null | undefined,
): RenewalGroup | undefined {
  if (!vendor) return undefined;
  return groups.find(
    (group) =>
      group.vendor_hid === vendor && (group.agreement_hid ?? "none") === (agreement ?? "none"),
  );
}

/** The worklist with one list open, as a path of the app, from the alert or a count. */
export function renewalsPath(opened: Opened, keep: Record<string, string> = {}): string {
  const query = new URLSearchParams(keep);
  query.set("section", opened.section);
  if (opened.vendor) {
    query.set("vendor", opened.vendor);
    query.set("agreement", opened.agreement ?? "none");
  } else {
    query.delete("vendor");
    query.delete("agreement");
  }
  return `${RENEWALS_PATH}?${query.toString()}`;
}

/**
 * The grid of agreements on those a list counts, as a path of the app: the filter the server
 * gives for them, with the switches as it says they must be sent, as a draft is counted only
 * where drafts are asked for (P-397).
 */
export function agreementsViewPath(section: RenewalsReport["agreements"][string]): string {
  const query = new URLSearchParams({ filter: filterText(viewFilter(section.filter)) });
  if (section.include_archived) query.set("archived", "1");
  if (section.include_drafts) query.set("drafts", "1");
  return `/agreements?${query.toString()}`;
}

/** The filter that lists the rows of a list, of the whole worklist or of one group of it. */
export function listFilter(
  report: Pick<RenewalsReport, "sections">,
  section: RenewalSection,
  group?: RenewalGroup,
): FilterNode | null {
  if (group) return viewFilter(group.filters[section]);
  return viewFilter(report.sections[section]?.filter);
}

/** What a group is called: its vendor, and its agreement or that its contracts stand alone. */
export function groupLabel(group: Pick<RenewalGroup, "vendor" | "agreement">): string {
  return group.agreement
    ? `${group.vendor} · ${group.agreement}`
    : `${group.vendor} · standing by themselves`;
}

/**
 * The day the worklist is of, and the days it goes by: those of the settings, but for the
 * days ahead that the reader `asked` for (P-397).
 */
export function asOfText(
  report: Pick<RenewalsReport, "as_of" | "within_days" | "overdue_after">,
  asked: boolean,
): string {
  const soon = `nding soon is within ${plural(report.within_days, "day")}`;
  const overdue = `a renewal is overdue after ${plural(report.overdue_after, "day")} pending.`;
  return asked
    ? `As of ${report.as_of}. E${soon}, as asked. By the settings, ${overdue}`
    : `As of ${report.as_of}. By the settings, e${soon}, and ${overdue}`;
}

/** How long a renewal has been pending, as a cell says it. Blank for one that is not. */
export function pendingText(days: number | null | undefined): string {
  if (days === null || days === undefined) return "";
  if (days === 0) return "Not yet ended";
  return plural(days, "day");
}

// --- the alert after sign-in ------------------------------------------------------------

/** One count of the alert, with the list of the worklist it leads to. */
export interface AlertLine {
  section: RenewalSection;
  /** How many contracts are on the list. */
  count: number;
  /** How many of them were not on the list when the person last dismissed the alert. */
  fresh: number;
  /** The count of contracts as a sentence, for its link: blank where there are none. */
  text: string;
  /** The same count in as few words as the one line of the alert takes (P-398). */
  brief: string;
  /** What is so of the contracts and the agreements of the list, after their counts. */
  state: string;
  /** Of a renewal pending: how many of them are overdue, which leads to its own list. */
  overdue?: { count: number; text: string; brief: string };
  /** The agreements on the same list, beside the contracts, where there are any. */
  agreements?: { count: number; text: string; brief: string };
}

/** Where the counts of the agreements lead: their part of the worklist. */
export const AGREEMENTS_PATH = "/contracts/renewals#renewal-agreements";

/** Whether a person is shown the alert: Inventory and Admin, when the server says to. */
export function alertShown(alert: RenewalAlert | undefined, role: string | null | undefined) {
  return Boolean(alert?.show) && allows(role, "inventory");
}

/** Whether a person is asked for the alert at all: a View-only person never sees it. */
export function asksForAlert(role: string | null | undefined): boolean {
  return allows(role, "inventory");
}

/** How many agreements the alert counts on a list: none where it says nothing of them. */
function agreementsOn(alert: RenewalAlert, list: string): number {
  const count = alert.agreements?.[list];
  return typeof count === "number" && count > 0 ? count : 0;
}

/**
 * The counts of the alert, each as a sentence and with the list it leads to: the
 * contracts and the agreements that have lapsed, that have a renewal pending, of which
 * overdue, and that end within the warning period. A list with nothing on it is left out.
 * The alert shows the brief words, and each sentence is what a screen reader hears.
 */
export function alertLines(alert: RenewalAlert): AlertLine[] {
  const lines: AlertLine[] = [];
  const { lapsed, renewal_pending: pending, ending } = alert;
  const days = plural(alert.within_days, "day");
  const of = (list: string, one: string, many: string) => {
    const count = agreementsOn(alert, list);
    return count > 0
      ? { agreements: { count, text: plural(count, one, many), brief: plural(count, "agreement") } }
      : {};
  };
  const contracts = (count: number) => (count > 0 ? plural(count, "contract") : "");
  if (lapsed.count > 0 || agreementsOn(alert, "lapsed") > 0) {
    lines.push({
      section: lapsed.section,
      count: lapsed.count,
      fresh: lapsed.new,
      text:
        lapsed.count > 0 ? `${plural(lapsed.count, "contract has", "contracts have")} lapsed` : "",
      brief: contracts(lapsed.count),
      state: "lapsed",
      ...of("lapsed", "agreement has lapsed", "agreements have lapsed"),
    });
  }
  if (pending.count > 0 || agreementsOn(alert, "renewal_pending") > 0) {
    lines.push({
      section: pending.section,
      count: pending.count,
      fresh: pending.new,
      text:
        pending.count > 0
          ? `${plural(pending.count, "contract has its", "contracts have their")} renewal pending`
          : "",
      brief: contracts(pending.count),
      state: "pending",
      ...(alert.overdue > 0
        ? {
            overdue: {
              count: alert.overdue,
              text: `${countText(alert.overdue)} overdue${pending.count === 1 ? "" : " among them"}`,
              brief: `${countText(alert.overdue)} overdue`,
            },
          }
        : {}),
      ...of(
        "renewal_pending",
        "agreement has its renewal pending",
        "agreements have their renewal pending",
      ),
    });
  }
  if (ending.count > 0 || agreementsOn(alert, "ending") > 0) {
    lines.push({
      section: ending.section,
      count: ending.count,
      fresh: ending.new,
      text:
        ending.count > 0
          ? `${plural(ending.count, "contract ends", "contracts end")} within ${days}`
          : "",
      brief: contracts(ending.count),
      state: `${ending.count + agreementsOn(alert, "ending") === 1 ? "ends" : "end"} within ${days}`,
      ...of("ending", `agreement ends within ${days}`, `agreements end within ${days}`),
    });
  }
  return lines;
}

/** What is new on the alert since it was last seen, as a few words beside a count. */
export function freshText(fresh: number): string {
  return fresh > 0 ? `${countText(fresh)} new` : "";
}

// --- an agreement renewed with its members (D-173, D-180) -------------------------------

export type MemberChoice = "same" | "new_number" | "ends";
type MemberRenewal = Schemas["MemberRenewal"];
type MemberRenewed = Schemas["MemberRenewedOut"];

/** What a renewal of an agreement may do with a member, as the form offers it. */
export const MEMBER_CHOICES: ReadonlyArray<{ value: MemberChoice; label: string; about: string }> =
  [
    {
      value: "same",
      label: "Keep its number",
      about: "It follows the agreement into the new term under the number it has.",
    },
    {
      value: "new_number",
      label: "A new number",
      about:
        "The vendor gave it another number: it begins with the agreement's new term, with no dates of its own.",
    },
    {
      value: "ends",
      label: "End with this term",
      about:
        "It is let go, as when a site closes. It takes the agreement's present end as its own, and its start where it has none. It stays in the agreement, marked not to renew, and the new term does not carry it.",
    },
  ];

/** A contract as a renewal of its agreement needs it. */
export interface MemberOf {
  hid: string;
  number: string;
  status: ContractStatus;
  record_status: string;
  starts_on: string | null;
  ends_on: string | null;
  ends_with_term: boolean;
  covered_items: number;
}

/** What a person says of a contract: its status. */
export type ContractStatus = Schemas["ContractOut"]["status"];

/** The statuses a member is to be confirmed out of when its agreement is renewed. */
export const TO_CONFIRM: readonly ContractStatus[] = ["renewal_pending", "expired"];

/**
 * Whether a contract shares its agreement's period, and so is a member that a renewal of
 * the agreement asks about: it is not retired and its end is the agreement's, having no
 * end of its own, whatever its start (D-180).
 */
export function sharesPeriod(contract: MemberOf): boolean {
  return contract.record_status !== "retired" && !contract.ends_on;
}

/** One member on the form of a renewal: what is to be done with it, and its new term. */
export interface MemberDraft {
  hid: string;
  number: string;
  covered: number;
  /** Its status now: one still pending or expired is for the operator to confirm. */
  current: ContractStatus;
  /**
   * The status it is to have from the renewal, the operator's confirmation that it moves
   * forward, or blank to leave it as it is: no renewal of an agreement changes it else.
   */
  status: ContractStatus | "";
  /** The team marked it not to renew: carried into the new term, it is to be reviewed. */
  marked: boolean;
  choice: MemberChoice;
  /** For a new number: the number, its annual cost and what it was bought under. */
  newNumber: string;
  annualCost: string;
  purchaseReference: string;
}

/**
 * The members of an agreement on the form of its renewal, each with what the server does
 * with one left out: keep its number. One the team marked not to renew says so, as it
 * is then among those to review.
 *
 * What the person has `chosen` stays while the contracts are read again: each member is as
 * it was read last, with what was chosen for it, and one that has left the agreement is
 * asked about no more (P-397).
 */
export function memberDrafts(
  contracts: readonly MemberOf[],
  chosen: readonly MemberDraft[] = [],
): MemberDraft[] {
  return contracts.filter(sharesPeriod).map((contract) => ({
    status: "",
    choice: "same",
    newNumber: "",
    annualCost: "",
    purchaseReference: "",
    ...chosen.find((draft) => draft.hid === contract.hid),
    hid: contract.hid,
    number: contract.number,
    covered: contract.covered_items,
    current: contract.status,
    marked: contract.ends_with_term,
  }));
}

/**
 * Those selected that are still on the page, among `rows`: a contract that was selected and
 * then left the agreement is not counted, or changed, with the others (P-397).
 */
export function stillSelected(
  selected: ReadonlySet<string>,
  rows: ReadonlyArray<{ hid: string }>,
): ReadonlySet<string> {
  return new Set(rows.map((row) => row.hid).filter((hid) => selected.has(hid)));
}

/**
 * What a renewal of the agreement sends of its members, or what is wrong with the form:
 * every member, with its choice, and a new number with its number, and its cost and its
 * purchase reference where they are given.
 */
export function membersBody(
  drafts: readonly MemberDraft[],
): { ok: true; value: MemberRenewal[] } | { ok: false; error: string } {
  const members: MemberRenewal[] = [];
  for (const draft of drafts) {
    const status = draft.status === "" ? {} : { status: draft.status };
    if (draft.choice !== "new_number") {
      members.push({ contract_hid: draft.hid, renewal: draft.choice, ...status });
      continue;
    }
    const number = draft.newNumber.trim();
    if (number === "") return { ok: false, error: `Give the new number of ${draft.number}.` };
    if (number.length > 200) {
      return {
        ok: false,
        error: `The new number of ${draft.number} is longer than 200 characters.`,
      };
    }
    const cost = draft.annualCost.trim();
    if (cost !== "" && !/^\d+(\.\d{1,2})?$/.test(cost)) {
      return {
        ok: false,
        error: `The annual cost of ${draft.number} is a number that is not negative, with at most 2 digits after the point.`,
      };
    }
    const reference = draft.purchaseReference.trim();
    members.push({
      contract_hid: draft.hid,
      renewal: "new_number",
      number,
      ...(cost === "" ? {} : { annual_cost: cost }),
      ...(reference === "" ? {} : { purchase_reference: reference }),
      ...status,
    });
  }
  return { ok: true, value: members };
}

/** What a choice made for the members selected at once changes: either part, or both. */
export interface ForSelected {
  /** What the renewal does with them, or blank to leave each as it is. */
  choice: MemberChoice | "";
  /** The status each is to have, `keep` to leave it as it is, or blank to leave each as set. */
  status: ContractStatus | "keep" | "";
}

/**
 * The members with one choice applied to those selected at once: what the renewal does
 * with them, the status each is to have from it, or both. The others stay as they are.
 */
export function applyToSelected(
  drafts: readonly MemberDraft[],
  selected: ReadonlySet<string>,
  apply: ForSelected,
): MemberDraft[] {
  return drafts.map((draft) => {
    if (!selected.has(draft.hid)) return draft;
    return {
      ...draft,
      ...(apply.choice === "" ? {} : { choice: apply.choice }),
      ...(apply.status === "" ? {} : { status: apply.status === "keep" ? "" : apply.status }),
    };
  });
}

/** Whether a member is still pending or expired, and so for the operator to confirm. */
export function toConfirm(draft: Pick<MemberDraft, "current">): boolean {
  return TO_CONFIRM.includes(draft.current);
}

// --- several contracts of an agreement updated at once ----------------------------------

/** What "Change those selected" does to each contract selected. */
export type Update =
  { kind: "status"; status: ContractStatus } | { kind: "take_out" } | { kind: "retire" };

/** What became of each contract of an update of several, as it was sent one by one. */
export interface Updated {
  done: string[];
  refused: Array<{ number: string; message: string }>;
}

/** What an update of several did, in a sentence or two, naming each refusal by contract. */
export function updatedText(update: Update, outcome: Updated, label: (status: string) => string) {
  const { done, refused } = outcome;
  const single = done.length === 1;
  const what =
    update.kind === "status"
      ? `now ${single ? "says" : "say"} ${label(update.status)}`
      : update.kind === "take_out"
        ? `${single ? "was" : "were"} removed from the agreement, and ${single ? "stands" : "stand"} alone`
        : `${single ? "was" : "were"} retired`;
  const parts: string[] = [];
  if (done.length > 0) parts.push(`${done.join(", ")} ${what}.`);
  if (refused.length > 0) {
    parts.push(
      `Refused: ${refused.map((one) => `${one.number}, ${one.message.replace(/\.$/, "")}`).join("; ")}.`,
    );
  }
  return parts.join(" ") || "Nothing selected.";
}

/** What the fields of each member are called, where the server refuses one of them. */
export function memberLabels(drafts: readonly MemberDraft[]): Record<string, string> {
  const labels: Record<string, string> = { members: "The members" };
  drafts.forEach((draft, place) => {
    labels[`members.${place}`] = draft.number;
    labels[`members.${place}.contract_hid`] = draft.number;
    labels[`members.${place}.renewal`] = `What is done with ${draft.number}`;
    labels[`members.${place}.number`] = `The new number of ${draft.number}`;
    labels[`members.${place}.annual_cost`] = `The annual cost of ${draft.number}`;
    labels[`members.${place}.purchase_reference`] = `The purchase reference of ${draft.number}`;
  });
  return labels;
}

/** How many coverages a renewal left behind, as a sentence. Blank for none. */
export function leftBehindText(count: number): string {
  if (count <= 0) return "";
  return `${plural(count, "coverage of an item not to be renewed was", "coverages of items not to be renewed were")} ended with the present term.`;
}

/**
 * What a renewal of an agreement did with each member, as the server answered it, a
 * sentence each: `numbers` holds what each was called before, by its HID.
 */
export function membersText(
  members: readonly MemberRenewed[],
  numbers: Readonly<Record<string, string>>,
): string {
  return members
    .map((member) => {
      const was = numbers[member.contract_hid] ?? member.number;
      if (member.renewal === "new_number") {
        return `${was} takes the new number ${member.number} with the new term.`;
      }
      if (member.renewal === "ends") return `${was} ends with this term.`;
      return `${was} keeps its number.`;
    })
    .join(" ");
}

/**
 * What is said of the members a renewal of an agreement left to be reviewed: those that
 * still say their renewal is pending or that they have expired, which no renewal of an
 * agreement changes, and those marked not to renew that it carried on. Blank for none.
 */
export function toReviewText(count: number): string {
  if (count <= 0) return "";
  return `${plural(count, "member still says", "members still say")} renewal pending or expired, or ${count === 1 ? "is" : "are"} marked not to renew: review ${count === 1 ? "it" : "them"}.`;
}

/**
 * What is said of the members of an agreement to review, as its record lists them: those
 * that still say their renewal is pending or that they have expired while it runs on.
 */
export function membersToReviewText(count: number): string {
  if (count <= 0) return "";
  return `${plural(count, "member still says", "members still say")} renewal pending or expired while the agreement runs on: make each active, remove it from the agreement, or retire it.`;
}
