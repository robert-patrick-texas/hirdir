// The lists a form offers. Some are fixed by the data model; the rest are the editable
// lists of `GET /choices`, of which only the active values are offered.

import type { Schemas } from "../api/client";
import type { Option } from "./patch";

type Choice = Schemas["ChoiceOut"];

export const CATALOG_KINDS: readonly Option[] = [
  { value: "hardware", label: "Hardware" },
  { value: "virtual_machine", label: "Virtual machine" },
  { value: "virtual_context", label: "Virtual context" },
  { value: "container", label: "Container" },
  { value: "software", label: "Software" },
  { value: "service", label: "Service" },
];

export const RECORD_STATUSES: readonly Option[] = [
  { value: "active", label: "Active" },
  { value: "draft", label: "Draft" },
  { value: "retired", label: "Retired" },
];

/** The statuses a change may set. Retiring is an action of its own. */
export const SETTABLE_STATUSES: readonly Option[] = RECORD_STATUSES.filter(
  (status) => status.value !== "retired",
);

export const REVIEW_STATUSES: readonly Option[] = [
  { value: "reviewed", label: "Reviewed" },
  { value: "unreviewed", label: "Unreviewed" },
];

/** The editable lists, as the data model names them. */
export const CHOICE_LISTS: readonly Option[] = [
  { value: "catalog_type", label: "Catalog type" },
  { value: "catalog_function", label: "Catalog function" },
  // 0.9.30: the platform a model usually runs, and an item's own (P-393).
  { value: "platform", label: "Platform" },
  { value: "state_reason", label: "State reason" },
  { value: "item_condition", label: "Item condition" },
  { value: "contact_role", label: "Contact role" },
  { value: "location_kind", label: "Location kind" },
  { value: "replacement_reason", label: "Replacement reason" },
  { value: "capacity_category", label: "Capacity category" },
  // 0.8.0: the type of a circuit and the part of a carrier (P-146, P-148).
  { value: "circuit_type", label: "Circuit type" },
  { value: "carrier_role", label: "Carrier role" },
  // 0.9.0: the kind of a reference, a file or a link (P-158).
  { value: "reference_kind", label: "Reference kind" },
  // 0.9.3: the kind of an external system, a fixed list until then (P-170).
  { value: "system_kind", label: "External system kind" },
];

/**
 * The values of one list to offer in a form: the active ones, in the list's order. The
 * value a record already holds is offered too, even when it is no longer active, so
 * that saving the form does not change it by accident.
 */
export function choiceOptions(
  choices: readonly Choice[] | undefined,
  list: string,
  current: string | null = null,
): Option[] {
  const options = (choices ?? [])
    .filter((choice) => choice.list === list && (choice.active || choice.value === current))
    .map((choice) => ({
      value: choice.value,
      label: choice.active ? choice.label : `${choice.label} (inactive)`,
    }));
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: current });
  }
  return options;
}

/** Every value of one list, active or not, for a filter: old records still hold them. */
export function choiceFilterOptions(
  choices: readonly Choice[] | undefined,
  list: string,
): Option[] {
  return (choices ?? [])
    .filter((choice) => choice.list === list)
    .map((choice) => ({ value: choice.value, label: choice.label }));
}

/** The label of a value of a list, or the value itself when the list does not know it. */
export function choiceLabel(
  choices: readonly Choice[] | undefined,
  list: string,
  value: string | null | undefined,
): string {
  if (!value) return "";
  const found = (choices ?? []).find((choice) => choice.list === list && choice.value === value);
  return found ? found.label : value;
}

/** The label of a value of a fixed list. */
export function optionLabel(options: readonly Option[], value: string | null | undefined): string {
  if (!value) return "";
  return options.find((option) => option.value === value)?.label ?? value;
}
