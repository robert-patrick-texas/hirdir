// 0.9.30: the platform a device runs, its operating system family, a value of the list
// `platform` (P-393). A model has the one it usually runs, and an item may have its own,
// which wins; a blank has its model's, as the flag not to renew does. The server works out
// the one in force and says where it came from: this only puts it in words.

import type { Schemas } from "../api/client";
import type { Effective } from "./effective";
import { choiceLabel } from "./options";

type Choice = Schemas["ChoiceOut"];

/** The list the platforms are values of. */
export const PLATFORM_LIST = "platform";

/** A platform by the label of its list, or as it is where the list does not know it. */
export function platformLabel(
  choices: readonly Choice[] | undefined,
  value: string | null | undefined,
): string {
  return choiceLabel(choices, PLATFORM_LIST, value);
}

/** The platform in force by the label of its list. Blank where there is none. */
export function platformText(
  choices: readonly Choice[] | undefined,
  effective: Effective | null | undefined,
): string {
  const value = effective?.value;
  return typeof value === "string" ? platformLabel(choices, value) : "";
}

/**
 * What the form of an item says under Platform: that its own is set there, or what a
 * blank has: its model's, none from its model, or nothing to inherit where it has no
 * model, as the other fields that inherit say.
 */
export function platformHint(
  own: string | null | undefined,
  effective: Effective | null | undefined,
  choices: readonly Choice[] | undefined,
  hasModel: boolean,
): string {
  if (own) return 'Set here. "As its model says" has its model\'s again.';
  const model = effective?.source === "catalog" ? platformText(choices, effective) : "";
  if (model) return `Blank has its model's: ${model}.`;
  return hasModel ? "Blank, and its model has none." : "Blank, and nothing to inherit.";
}
