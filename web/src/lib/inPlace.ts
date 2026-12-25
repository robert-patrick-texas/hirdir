// A value changed where it stands (P-401): which value of a list a typed text names. What
// is saved as a person leaves the box is only what is certain.

import type { Option } from "./patch";

/**
 * A value that a list offers. `name` is what it is known by too, where its label says more, as
 * that of an operator, which has the person behind it.
 */
export type Offer = Option & { name?: string; draft?: boolean };

const folded = (text: string) => text.trim().toLocaleLowerCase("en");

/**
 * The values whose label holds every word typed: first those that begin with the text, then
 * the others, each in the order of the list. No text is no filter.
 */
export function matching(options: readonly Option[], typed: string): Option[] {
  const text = folded(typed);
  const words = text.split(/\s+/).filter(Boolean);
  const found = options.filter((option) => {
    const label = folded(option.label);
    return words.every((word) => label.includes(word));
  });
  const begins = (option: Option) => folded(option.label).startsWith(text);
  return [...found.filter(begins), ...found.filter((option) => !begins(option))];
}

/**
 * The place of the value that Enter takes for a text typed, or -1 where it takes none: the
 * first that matches and is not the blank one. A blank clears the field, so it is taken only
 * where it is typed in full, marked by the arrows or pressed.
 */
export function offered(found: readonly Option[]): number {
  return found.findIndex((option) => option.value !== "");
}

/**
 * The one value that a text names in full, without regard to case, or null. Half a word names
 * none, also where a single value fits it, and a label that two values have names neither.
 */
export function namedInFull(options: readonly Offer[], typed: string): Offer | null {
  const wanted = folded(typed);
  if (wanted === "") return null;
  const found = options.filter(({ label, name = label }) =>
    [label, name].some((text) => folded(text) === wanted),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}
