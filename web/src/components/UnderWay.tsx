// 0.9.25: what is under way, as Loading…, Counting… or Saving…, said late (P-375).

import { useSaid } from "../lib/said";

interface UnderWayProps {
  words: string;
  /** In a line of text, as beside the buttons of a form: a `span`, where it is a `p`. */
  inline?: boolean;
  /**
   * Whether it is a live region of its own: not where a region around it says it, as the
   * Searching… of a field that searches, whose region says what it finds too, and Counting
   * what follows… of a renewal, whose region gives the counts.
   */
  live?: boolean;
}

/**
 * What is under way, in a live region that comes onto the page empty and is given its
 * words a moment later, as `said.ts` has it: so it is heard, and a quick answer shows
 * nothing (P-366). 0.9.25: every such line of the pages is this one (P-375).
 */
export function UnderWay({ words, inline = false, live = true }: UnderWayProps) {
  const said = useSaid(words, true);
  const Line = inline ? "span" : "p";
  return (
    <Line role={live ? "status" : undefined} className="muted">
      {said}
    </Line>
  );
}
