// Support agreements, the contracts grouped into them, and the coverage of items under
// a contract, as words. A contract is one record that is applied to many items, and what
// a contract in an agreement says nothing of, it has from the agreement: the server
// resolves that when the contract is read and says where each value came from. Nothing
// is worked out here but how to say it, and what a form sends.

import type { Schemas } from "../api/client";
import { type FilterNode, filterText } from "./filter";
import type { FieldSpec, FormValue, Option } from "./patch";

export type Agreement = Schemas["AgreementOut"];
export type Contract = Schemas["ContractOut"];
export type Coverage = Schemas["CoverageOut"];
export type CoverageRef = Schemas["CoverageRef"];
export type Term = Schemas["ContractTerm"];
export type ContractRenew = Schemas["ContractRenew"];

/** What a person says of a contract or of an agreement. The clock never changes it. */
export const CONTRACT_STATUSES: readonly Option[] = [
  { value: "active", label: "Active" },
  // The term has ended and the renewal is in procurement: the vendor still gives
  // support, by escalation, and the contract covers past its end date meanwhile.
  { value: "renewal_pending", label: "Renewal pending" },
  { value: "pending", label: "Pending" },
  { value: "expired", label: "Expired" },
  { value: "cancelled", label: "Cancelled" },
];

/** The status of a contract whose renewal is late and in procurement. */
export const RENEWAL_PENDING = "renewal_pending";

/** What a person is told wherever cover is under a contract whose renewal is pending. */
export const RENEWAL_PENDING_NOTE = "Renewal pending: go through the account manager";

/** What is said of a contract or an agreement whose period ended while it still says active. */
export const LAPSED_NOTE =
  "Lapsed: its period has ended, but its status still says Active. It covers nothing until someone renews it or sets it to Expired.";

/** What is said before a contract is retired. */
export const RETIRED_CONTRACT_NOTE =
  "A retired contract covers nothing. Its coverages stay on record.";

/** The contracts that have lapsed, in the grid of contracts. */
export const LAPSED = "lapsed:eq:true";

/** What began a part of the history of a contract or an agreement (D-181). */
export type BeganBy = Schemas["ContractTerm"]["began_by"];

const BEGAN_BY: Readonly<Record<BeganBy, string>> = {
  created: "Made",
  renewal: "A renewal",
  joined: "Joining an agreement",
  left: "Leaving its agreement",
};

/** What began a part of a contract's history, as people read it. */
export function beganByLabel(began: BeganBy | null | undefined): string {
  return began ? (BEGAN_BY[began] ?? began) : "";
}

/** The term of a contract or an agreement that is still to begin. */
export type NextTerm = NonNullable<Contract["next_term"]>;

/**
 * A term that is still to begin, in a sentence: the number it brings, where the renewal
 * gives another, the day it begins and the day it ends. Until that day the present
 * number and period stay in force.
 */
export function nextTermText(next: NextTerm): string {
  const as = next.number ? `Renews as ${next.number}` : "Renews";
  const until = next.ends_on ? `, until ${next.ends_on}` : ", with no end named";
  // A new number that waits on the agreement's next term has no dates of its own: the
  // days are the agreement's, as they stand, and it begins when that term does.
  const waits = next.with_agreement
    ? ", with the agreement's next term, whose dates these are"
    : "";
  return `${as} on ${next.starts_on}${until}${waits}`;
}

/**
 * What a page says where a change of a contract or an agreement that has a term still to
 * begin is refused as stale. From the day that term begins, the record is read with it,
 * at the version it will have once the term is written down: a change that was read
 * before is refused, and is not made to a term it was not meant for. Blank for a record
 * with no term to come, which only a person changes. 0.9.27: in the owner's words, before
 * the "Reload, then try again." of every stale refusal (P-387 (1)). Blank too before the day
 * the term begins, `today` in the application's time zone: it cannot have begun yet (review
 * of round 3, pages-3).
 */
export function staleCause(
  record: { next_term: { starts_on: string } | null },
  today: string,
): string {
  if (!record.next_term || record.next_term.starts_on > today) return "";
  return `Not saved: someone else changed it, or its next term began ${record.next_term.starts_on}.`;
}

export function contractPath(hid: string): string {
  return `/contracts/${encodeURIComponent(hid)}`;
}

export function agreementPath(hid: string): string {
  return `/agreements/${encodeURIComponent(hid)}`;
}

/** The contracts of one agreement, in the grid of contracts. */
export function contractsOfPath(agreementHid: string): string {
  return `/contracts?filter=${encodeURIComponent(`agreement_hid:eq:${agreementHid}`)}`;
}

/** The contracts that stand by themselves, in the grid of contracts. */
export const STANDALONE = "agreement_hid:empty:true";

/** The items a contract covers today, in the grid of items. */
export function coveredItemsPath(contractHid: string): string {
  const filter: FilterNode = { field: "contract.hid", op: "eq", value: contractHid };
  return `/items?filter=${encodeURIComponent(filterText(filter))}&minor=1`;
}

/** The fields a contract may have from its agreement, each by itself. */
/** The fields a contract has from its agreement one by one. The contact lists of each
 * role are had from it as a whole, and are shown apart. */
export type Inherited = Exclude<
  keyof Contract["effective"],
  "account_managers" | "support_contacts"
>;

/** Those fields as people read them, in the order a page shows them. */
export const INHERITED: ReadonlyArray<{ field: Inherited; label: string }> = [
  { field: "reseller_hid", label: "Reseller" },
  { field: "starts_on", label: "Starts on" },
  { field: "ends_on", label: "Ends on" },
  { field: "support_level", label: "Support level" },
  { field: "account_manager", label: "Account manager" },
  { field: "support_contact", label: "Support contact" },
  { field: "support_url", label: "Support URL" },
];

/**
 * How a value in force stands: the contract's own, had from its agreement, its own where
 * the agreement has one too, or nothing at all.
 */
export type Standing = "own" | "inherited" | "override" | "none";

export interface InForce {
  standing: Standing;
  /** The value in force, as text: a reseller by its name. Blank when there is none. */
  text: string;
  /** For an override: what the agreement gives, which the contract's own takes the place of. */
  overridden: string;
  /**
   * For an override: the contract's own is the same as what the agreement gives. It is
   * still an override: it stays as it is when the agreement's changes.
   */
  same: boolean;
}

/**
 * What the agreement gives for one field of a contract today, as text, whether the
 * contract overrides it or not: the server answers it beside the value in force, and
 * the reseller by its name. Blank for a contract in no agreement, and where the
 * agreement has nothing.
 */
export function agreementGives(contract: Pick<Contract, "effective">, field: Inherited): string {
  if (field === "reseller_hid") {
    const reseller = contract.effective.reseller_hid;
    return reseller.from_agreement_label ?? reseller.from_agreement ?? "";
  }
  return contract.effective[field].from_agreement ?? "";
}

/**
 * One field of a contract as it is in force, with how it stands. The server says where
 * the value came from, and what the agreement gives for it: an own value is an override
 * where the agreement gives one too, also where the two are the same.
 */
export function inForce(contract: Pick<Contract, "effective">, field: Inherited): InForce {
  const effective = contract.effective[field];
  const value = effective.value;
  const text =
    field === "reseller_hid"
      ? (contract.effective.reseller_hid.label ?? (typeof value === "string" ? value : ""))
      : typeof value === "string"
        ? value
        : "";
  if (effective.source === "agreement" && text !== "") {
    return { standing: "inherited", text, overridden: "", same: false };
  }
  if (effective.source === "own" && text !== "") {
    const above = agreementGives(contract, field);
    if (above === "") return { standing: "own", text, overridden: "", same: false };
    // A reseller is the same by its HID; any other value by its text.
    const same =
      field === "reseller_hid"
        ? value === contract.effective.reseller_hid.from_agreement
        : text === above;
    return { standing: "override", text, overridden: above, same };
  }
  return { standing: "none", text: "", overridden: "", same: false };
}

/** The fields of a contract that are its own where its agreement gives one too. */
export function overrides(contract: Pick<Contract, "effective">): Inherited[] {
  return INHERITED.map(({ field }) => field).filter(
    (field) => inForce(contract, field).standing === "override",
  );
}

/**
 * A period as text. A blank start is from the beginning and a blank end until further
 * notice, as a contract has them.
 */
export function periodText(
  starts: string | boolean | null | undefined,
  ends: string | boolean | null | undefined,
): string {
  const from = typeof starts === "string" ? starts : "";
  const to = typeof ends === "string" ? ends : "";
  if (from && to) return `${from} to ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;
  return "Open";
}

/** What to say under the input of a field a contract may have from its agreement. */
export function agreementHint(contract: Contract | null, field: Inherited): string | undefined {
  if (!contract?.agreement) return undefined;
  const name = contract.agreement.name;
  const mine = inForce(contract, field);
  if (mine.standing === "override") {
    return mine.same
      ? `Set here, and the same as ${name} gives. Clear it to follow ${name} when that changes.`
      : `Set here, in place of ${mine.overridden} from ${name}. Clear it to have that.`;
  }
  if (mine.standing === "own") {
    return `Set here. ${name} gives nothing for it.`;
  }
  if (mine.standing === "inherited") {
    return `Blank has ${mine.text} from ${contract.agreement.name}.`;
  }
  return `Blank, and ${contract.agreement.name} says nothing of it either.`;
}

/** The fields the form of a renewal asks for: what a new term usually changes. */
export const RENEW_SPECS: readonly FieldSpec[] = [
  {
    name: "number",
    label: "New number",
    kind: "text",
    maxLength: 200,
    hint: "The number of the new term. Left as it is, the number stays.",
  },
  { name: "starts_on", label: "New period: starts on", kind: "date" },
  { name: "ends_on", label: "New period: ends on", kind: "date" },
  {
    name: "purchase_reference",
    label: "Purchase reference",
    kind: "text",
    maxLength: 200,
    hint: "The request or tracking number of the new term. The term before keeps its own.",
  },
  { name: "annual_cost", label: "Annual cost", kind: "decimal", places: 2 },
  { name: "support_level", label: "Support level", kind: "text", maxLength: 200 },
];

/** A day written as YYYY-MM-DD, as a moment at noon UTC, or null for anything else. */
function dayOf(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const moment = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return moment.toISOString().slice(0, 10) === text ? moment : null;
}

function written(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/**
 * 0.9.6 (P-214): the period that follows a term that ends on `ends`: from the day after,
 * for a year, less a day, so that 2026-01-01 to 2026-12-31 is followed by 2027-01-01 to
 * 2027-12-31. It is a year whatever the length of the term before, a term of three
 * years or of seven months among them, since a renewal is most often bought for a year;
 * the form shows both days to be changed. A year from the 29th of February ends on the
 * 28th of the next. Null for a term that names no end, or a day that cannot be read.
 */
export function followingPeriod(
  ends: string | null | undefined,
): { starts_on: string; ends_on: string } | null {
  const end = typeof ends === "string" ? dayOf(ends) : null;
  if (!end) return null;
  const starts = new Date(end);
  starts.setUTCDate(starts.getUTCDate() + 1);
  // A year on, by the calendar: the 29th of February of a year that has none is the 1st
  // of March, and a day less is the 28th of February.
  const year = new Date(
    Date.UTC(starts.getUTCFullYear() + 1, starts.getUTCMonth(), starts.getUTCDate(), 12),
  );
  year.setUTCDate(year.getUTCDate() - 1);
  return { starts_on: written(starts), ends_on: written(year) };
}

/**
 * 0.9.6 (P-214): what the form of a renewal begins with. Its number and its terms are
 * as the record has them; the purchase reference is blank, since the new term is saved
 * with the one typed and no more; and the period is the one that follows the present
 * term, where the record has an end of its own and no term still to come. A contract
 * whose end is its agreement's begins with its dates blank, which keeps the agreement's.
 */
export function renewStart(
  record: { ends_on: string | null; next_term: unknown } & Readonly<Record<string, unknown>>,
  from: Readonly<Record<string, FormValue>>,
): Record<string, FormValue> {
  const following = record.next_term ? null : followingPeriod(record.ends_on);
  return { ...from, purchase_reference: "", ...(following ?? {}) };
}

/**
 * Why a renewal cannot be sent as it stands, or blank when it can: it gives the contract
 * a new number, a new period, or both, and the server refuses one that gives neither.
 */
export function renewProblem(changed: readonly string[]): string {
  const renews = ["number", "starts_on", "ends_on"].some((name) => changed.includes(name));
  return renews ? "" : "A renewal gives the contract a new number, a new period, or both.";
}

/** True for a renewal whose period begins after today: it is kept as the next term. */
export function startsLater(body: Pick<ContractRenew, "starts_on">, today: string): boolean {
  return typeof body.starts_on === "string" && body.starts_on > today;
}

/**
 * The body of a renewal as it is sent. A renewal whose period begins after today is the
 * next term, and says the day that term ends, or that it names none: the end the form
 * holds goes with it also where it was left as it stood, since the old end is seldom
 * the new one and the server asks for it.
 */
export function renewBody(
  built: ContractRenew,
  endsOn: string | null,
  today: string,
): ContractRenew {
  if (!startsLater(built, today) || "ends_on" in built) return built;
  return { ...built, ends_on: endsOn };
}

/**
 * What is wrong with the period of a renewal, found before it is sent: a term that is
 * still to begin ends on or after the day it starts, so the end the term before had
 * cannot stay.
 */
export function renewPeriodProblem(body: ContractRenew, today: string): string {
  if (!startsLater(body, today)) return "";
  const { starts_on: starts, ends_on: ends } = body;
  if (typeof starts === "string" && typeof ends === "string" && ends < starts) {
    return `A term that begins on ${starts} cannot end on ${ends}. Give the day the new term ends, or leave it blank for none.`;
  }
  return "";
}

/**
 * The body of `POST /contracts/{hid}/coverage` for several items at once, each for the
 * same days. A date left blank is left out, and the coverage then has the contract's,
 * whatever that becomes when the contract is renewed.
 */
export function coverBody(
  itemHids: readonly string[],
  starts: string,
  ends: string,
): Schemas["CoverageAdd"] {
  const from = starts.trim();
  const to = ends.trim();
  return {
    items: itemHids.map((item_hid) => ({
      item_hid,
      ...(from === "" ? {} : { starts_on: from }),
      ...(to === "" ? {} : { ends_on: to }),
    })),
  };
}

/**
 * 0.9.35 (P-404): what is wrong with an end given to a coverage, found before it is sent:
 * it is before the contract's first day in force. The server takes such an end, as the
 * coverages of an earlier term stay on record. A blank end, or a contract with no first
 * day, refuses nothing.
 */
export function coverageEndProblem(ends: string, contractStarts: string): string {
  if (ends === "" || contractStarts === "" || ends >= contractStarts) return "";
  return `The contract starts on ${contractStarts}. Give that day or a later one.`;
}

/**
 * The most items one request puts under a contract until the setting is read: the
 * default of `max_items_per_request`.
 */
export const COVER_AT_ONCE = 1000;
/** The most items the page puts under a contract in one go, a request after another. */
export const COVER_MOST = 10_000;

/**
 * How many items one request may cover, add to a group or receive: the
 * `max_items_per_request` setting as `GET /settings` answers it, which the server holds
 * to, or its default until it is read or where it is not a whole number above zero.
 */
export function pieceSize(
  settings: ReadonlyArray<{ key: string; value: unknown }> | undefined,
): number {
  const value = settings?.find((setting) => setting.key === "max_items_per_request")?.value;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : COVER_AT_ONCE;
}

/** The items to cover, in the pieces one request takes: `size` to a request. */
export function coverBatches(
  itemHids: readonly string[],
  size: number = COVER_AT_ONCE,
): string[][] {
  const piece = Number.isInteger(size) && size > 0 ? size : COVER_AT_ONCE;
  const batches: string[][] = [];
  for (let at = 0; at < itemHids.length; at += piece) {
    batches.push(itemHids.slice(at, at + piece));
  }
  return batches;
}

/**
 * The days of a coverage as a cell shows them: the day in force, and whether it is the
 * coverage's own or the contract's.
 */
export function coverageDay(
  own: string | null | undefined,
  effective: string | null | undefined,
): { text: string; inherited: boolean } {
  if (own) return { text: own, inherited: false };
  return { text: effective ?? "", inherited: Boolean(effective) };
}

/** Whether a coverage can still be ended: it has no end of its own that has passed. */
export function endable(coverage: Pick<Coverage, "ends_on">, today: string): boolean {
  return !coverage.ends_on || coverage.ends_on >= today;
}

/** 0.9.6 (P-213): how an item is left out of a renewal, where an end on the last day is not. */
export const LEAVE_OUT_NOTE =
  "To leave an item out of a renewal, first mark it Not to be renewed, in its details or its model's. Or end its coverage on an earlier day.";

/**
 * 0.9.6 (P-213): whether ending a coverage on `day` would change nothing, because the
 * day is the contract's own last day. The server keeps such a day as blank (D-156): the
 * coverage keeps the contract's period and follows it into a renewal. The contract's
 * end is given where the page has it; otherwise a coverage that has no end of its own
 * has the contract's in force. A coverage that has the day as its own already keeps it,
 * as the end a renewal gave an item not to be renewed (D-182).
 */
export function followsOnEnd(
  coverage: Pick<Coverage, "ends_on" | "effective_ends_on">,
  day: string,
  contractEnds?: string | null,
): boolean {
  if (day === "" || coverage.ends_on === day) return false;
  if (contractEnds) return day === contractEnds;
  return !coverage.ends_on && coverage.effective_ends_on === day;
}

/**
 * 0.9.6 (P-213): what the page says once coverages were sent an end of `day`, read from
 * what the server answered for each: a coverage whose own end is now that day was
 * ended; one the server kept with no end of its own, or with another, was not.
 */
export function endedText(day: string, answers: ReadonlyArray<Pick<Coverage, "ends_on">>): string {
  const kept = answers.filter((answer) => answer.ends_on === day).length;
  const open = answers.length - kept;
  const said: string[] = [];
  if (kept > 0) {
    said.push(
      `${kept.toLocaleString("en-US")} ${kept === 1 ? "coverage" : "coverages"} ended on ${day}. Nothing removed.`,
    );
  }
  if (open > 0) {
    const which =
      kept === 0
        ? open === 1
          ? "The coverage was not ended"
          : `None of the ${open.toLocaleString("en-US")} coverages was ended`
        : `${open.toLocaleString("en-US")} ${open === 1 ? "was" : "were"} not ended`;
    said.push(
      `${which}: ${day} is the contract's own last day, so the server kept the contract's period, which follows a renewal. ${LEAVE_OUT_NOTE}`,
    );
  }
  return said.join(" ");
}

/** A contract as a search offers it: its number, then its vendor. */
export function contractLabel(contract: {
  number: string;
  vendor: { name: string } | string;
}): string {
  const vendor = typeof contract.vendor === "string" ? contract.vendor : contract.vendor.name;
  return [contract.number, vendor].filter(Boolean).join(" · ");
}

/**
 * The numbers of the contracts that cover an item today, each once, as the Contracts
 * column of the item grid shows them.
 */
export function coveringNumbers(coverage: readonly CoverageRef[]): string {
  const numbers: string[] = [];
  for (const one of coverage) {
    if (one.in_force && !numbers.includes(one.contract.number)) numbers.push(one.contract.number);
  }
  return numbers.join(", ");
}

/**
 * The numbers of the contracts that still count an item that is out of service, each
 * once, as the server lists them: those that cover it past today, and those whose
 * coverage of it was ended because it left while their term still runs. The list to
 * send the vendor. Blank for an item in service.
 */
export function countedUnder(item: { out_of_service_contracts: readonly { number: string }[] }) {
  return [...new Set(item.out_of_service_contracts.map((contract) => contract.number))].join(", ");
}

/** What is said of an item that a contract still counts while it is out of service. */
export const COUNTED_NOTE =
  "Out of service, but these contracts still count it: the list to send the vendor. A contract counts it if it covers the item past today. It also counts it if the coverage ended in the present term because the item left, until the vendor is told.";

/**
 * The statuses of the contracts that cover an item today, each once, as the item grid
 * shows them: Active, or Renewal pending where the renewal is late.
 */
export function coveringStatuses(coverage: readonly CoverageRef[]): string {
  const statuses: string[] = [];
  for (const one of coverage) {
    const label =
      CONTRACT_STATUSES.find((status) => status.value === one.contract.status)?.label ??
      one.contract.status;
    if (one.in_force && !statuses.includes(label)) statuses.push(label);
  }
  return statuses.join(", ");
}

/** True for an item that a contract covers today while the renewal of that contract is pending. */
export function renewalPending(coverage: readonly CoverageRef[]): boolean {
  return coverage.some((one) => one.in_force && one.contract.status === RENEWAL_PENDING);
}

/**
 * 0.9.6 (P-214): the filters of the coverages of a contract that the form of a renewal
 * counts under its button, by the last day of the present term, `end`, and `today`:
 * those that have the contract's period and begin by that day, which follow; those that
 * begin after it, with the new term; and those that end on a day of their own that has
 * not passed, by that day, which do not follow. The server counts each, from
 * `GET /contracts/{hid}/coverage`.
 */
export function renewScopeFilters(
  end: string,
  today: string,
): { follow: FilterNode; begin: FilterNode; ownEnd: FilterNode } {
  return {
    follow: {
      and: [
        { field: "ends_on", op: "empty", value: true },
        {
          or: [
            { field: "starts_on", op: "empty", value: true },
            { field: "starts_on", op: "lte", value: end },
          ],
        },
      ],
    },
    begin: { field: "starts_on", op: "gt", value: end },
    ownEnd: {
      and: [
        { field: "ends_on", op: "gte", value: today },
        { field: "ends_on", op: "lte", value: end },
      ],
    },
  };
}

/**
 * 0.9.6 (P-214): the items a contract covers today whose flag not to be renewed is in
 * force, as the filter of the item list. A renewal leaves behind each of them whose
 * coverage runs to the end of the term (D-182), and its answer counts them.
 */
export function flaggedFilter(contractHid: string): FilterNode {
  return {
    and: [
      { field: "contract.hid", op: "eq", value: contractHid },
      { field: "effective.do_not_renew", op: "eq", value: true },
    ],
  };
}

/**
 * 0.9.6 (P-214): what the renewal form says of the items it covers today that are marked
 * not to be renewed, by their count, the server's, and the last day of the present term,
 * blank for a term that names none. It says what the count is, and the server's rule as
 * a rule, since the two differ at the edges: an item whose coverage ends before that day,
 * or that has left service, is not left behind, and one whose coverage begins later
 * within the term is. `link` is the words that lead to those items, `text` what follows.
 */
export function flaggedWords(flagged: number, end: string): { link: string | null; text: string } {
  if (flagged === 0) {
    return { link: null, text: "None of the items it covers today is marked not to be renewed." };
  }
  const until = end === "" ? "the day before the new term begins" : end;
  const one = flagged === 1;
  return {
    link: `${flagged} ${one ? "item" : "items"} it covers today`,
    text: ` ${one ? "is" : "are"} marked not to be renewed; the renewal leaves behind those whose coverage runs to ${until}, and its answer says how many it left.`,
  };
}

/** 0.9.6 (P-214): those items in the item grid, minor items among them. */
export function flaggedItemsPath(contractHid: string): string {
  return `/items?filter=${encodeURIComponent(filterText(flaggedFilter(contractHid)))}&minor=1`;
}

/**
 * 0.9.6 (P-215): the contracts of an agreement whose costs its total counts: those that
 * are active records and neither cancelled nor expired. How many are left out for each
 * of the two, as the row says.
 */
export function costCounted<C extends { record_status: string; status: string }>(
  contracts: readonly C[],
): { counted: C[]; drafts: number; ended: number } {
  const records = contracts.filter((contract) => contract.record_status === "active");
  const counted = records.filter(
    (contract) => contract.status !== "cancelled" && contract.status !== "expired",
  );
  return {
    counted,
    drafts: contracts.length - records.length,
    ended: records.length - counted.length,
  };
}

/** What the contracts of an agreement cost a year together, as the page says it. */
export interface CostTotal {
  /** The sum, as a decimal with the places of the most precise cost: `1201500.00`. */
  total: string;
  /** How many contracts were summed: those with a cost. */
  counted: number;
  /** How many have no cost: they count as none. */
  none: number;
}

/**
 * 0.9.6 (P-215): the annual costs of contracts, added up exactly, in the smallest unit
 * the costs are written in. A contract with no cost counts as none, and is counted
 * apart; so is a cost that is not a decimal, which the server never answers.
 */
export function costTotal(costs: ReadonlyArray<string | null | undefined>): CostTotal {
  const read = costs.map((cost) => (cost ? /^(-?)(\d+)(?:\.(\d+))?$/.exec(cost.trim()) : null));
  const places = Math.max(2, ...read.map((match) => (match?.[3] ?? "").length));
  let sum = 0n;
  let counted = 0;
  for (const match of read) {
    if (!match) continue;
    const [, sign = "", whole = "0", fraction = ""] = match;
    const units = BigInt(whole + fraction.padEnd(places, "0"));
    sum += sign === "-" ? -units : units;
    counted += 1;
  }
  const negative = sum < 0n;
  const digits = (negative ? -sum : sum).toString().padStart(places + 1, "0");
  const total = `${negative ? "-" : ""}${digits.slice(0, -places)}.${digits.slice(-places)}`;
  return { total, counted, none: costs.length - counted };
}
