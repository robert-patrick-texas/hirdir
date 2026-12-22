// The coverage report and the end-of-life report, as words. The server counts, and for
// each count it gives the filter that lists the same items on the item list: a count
// leads to its rows, to the grid and to an export of them.

import type { Schemas } from "../api/client";
import type { Option } from "./patch";

export type CoverageReport = Schemas["CoverageReport"];
export type EndOfLifeReport = Schemas["EndOfLifeReport"];
export type ReportSection = Schemas["ReportSection"];

export type CoverageSection = NonNullable<CoverageReport["section"]>;
export type EndOfLifeSection = NonNullable<EndOfLifeReport["section"]>;
export type EndOfLifeDate = EndOfLifeReport["date"];

/** The six lists of the coverage report. */
export const COVERAGE_SECTIONS: ReadonlyArray<{
  value: CoverageSection;
  label: string;
  about: string;
}> = [
  {
    value: "uncovered",
    label: "In service with no cover",
    about: "Major items in service that no contract covers today.",
  },
  {
    value: "expiring",
    label: "Cover that runs out soon",
    about: "Items in service whose cover runs out within the days asked for, the soonest first.",
  },
  {
    value: "out_of_service",
    label: "Out of service, and still counted",
    about:
      "Items out of service that a contract still counts. Their cover goes on, or it ended when they left during the contract's term. Send this list to the vendor: cover paid for but no longer needed.",
  },
  {
    value: "renewal_pending",
    label: "Covered while a renewal is pending",
    about:
      "Items under a contract whose term ended while its renewal is in procurement. Support still works by escalation: go through the account manager.",
  },
  {
    value: "overlapping",
    label: "Under more than one contract",
    about:
      "Items that more than one contract covers today. Check this list before a renewal. It is not a fault: two contracts for one device are often one too many, but some are meant.",
  },
  {
    value: "not_renewed",
    label: "Not to be renewed",
    about:
      "Major items in service that no contract covers today, flagged not to renew on the item or its model. They are left out of support on purpose: no gap. Counted by model below.",
  },
];

/** One model of the items not to be renewed, as the coverage report counts them. */
export type NotRenewedModel = Schemas["NotRenewedModel"];

/** A model of the items not to be renewed as people read it: its vendor and PID, or none. */
export function notRenewedModelLabel(row: NotRenewedModel): string {
  if (!row.catalog_entry_hid) return "No model";
  return [row.vendor, row.pid].filter(Boolean).join(" ");
}

export function isCoverageSection(value: string | null): value is CoverageSection {
  return COVERAGE_SECTIONS.some((section) => section.value === value);
}

/** The four end-of-life dates, the last day of support first: it is what the report is of unless asked. */
export const END_OF_LIFE_DATES: ReadonlyArray<Option & { value: EndOfLifeDate }> = [
  { value: "ldos", label: "Last day of support (LDoS)" },
  { value: "end_of_sale", label: "End of sale" },
  { value: "end_of_sw_support", label: "End of software support" },
  { value: "end_of_hw_support", label: "End of hardware support" },
];

export function isEndOfLifeDate(value: string | null): value is EndOfLifeDate {
  return END_OF_LIFE_DATES.some((date) => date.value === value);
}

export function endOfLifeDateLabel(date: string): string {
  return END_OF_LIFE_DATES.find((known) => known.value === date)?.label ?? date;
}

export const END_OF_LIFE_SECTIONS: ReadonlyArray<{
  value: EndOfLifeSection;
  label: string;
}> = [
  { value: "past", label: "Past" },
  { value: "approaching", label: "Approaching" },
];

export function isEndOfLifeSection(value: string | null): value is EndOfLifeSection {
  return END_OF_LIFE_SECTIONS.some((section) => section.value === value);
}

/**
 * A number of days from what was typed, for `within_days`: a whole number of at least
 * one, or null for what is none, and the report then has its own.
 */
export function daysOf(text: string | null): number | null {
  const typed = (text ?? "").trim();
  if (!/^\d{1,5}$/.test(typed)) return null;
  const days = Number.parseInt(typed, 10);
  return days >= 1 ? days : null;
}

/** What the days box says of what is typed in it: blank for no number yet, and for one it takes. */
export function wrongDays(text: string): string {
  const typed = text.trim();
  return typed === "" || daysOf(typed) !== null ? "" : "A whole number of days, from 1 to 36,500.";
}

/**
 * The days a report takes where none are given: the setting in force, or what the
 * setting is unless set, until the settings are read (P-277).
 */
export function settingDays(
  settings: readonly { key: string; value?: unknown }[] | undefined,
  key: string,
  unlessSet: number,
): number {
  const value = settings?.find((setting) => setting.key === key)?.value;
  return typeof value === "number" ? value : unlessSet;
}

/** Whether a fiscal year has ended, begun, or is the one today is in. */
export function fiscalYearStanding(
  year: { starts_on: string; ends_on: string },
  today: string,
): "past" | "current" | "ahead" {
  if (year.ends_on < today) return "past";
  return year.starts_on > today ? "ahead" : "current";
}
