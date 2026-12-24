// A value changed where it stands (P-401): which value of a list a typed text names. What
// is saved as a person leaves the box is only what is certain.

import type { Option } from "./patch";

const folded = (text: string) => text.trim().toLocaleLowerCase("en");

/** The values whose label holds every word typed. No text is no filter. */
export function matching(options: readonly Option[], typed: string): Option[] {
  const words = folded(typed).split(/\s+/).filter(Boolean);
  return options.filter((option) => {
    const label = folded(option.label);
    return words.every((word) => label.includes(word));
  });
}

/**
 * The one value that a text names in full, without regard to case, or null. Half a word names
 * none, also where a single value fits it, and a label that two values have names neither.
 */
export function namedInFull(options: readonly Option[], typed: string): Option | null {
  const wanted = folded(typed);
  if (wanted === "") return null;
  const found = options.filter((option) => folded(option.label) === wanted);
  return found.length === 1 ? (found[0] ?? null) : null;
}
