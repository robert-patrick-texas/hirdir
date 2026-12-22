// One change sent to each of several records chosen in a list, one by one, as the end or the
// removal of the coverages ticked. 0.9.33: a record that someone else removed or changed
// meanwhile does not stop the rest: they are sent, and the page names what was missed, in the
// words of every other change that meets another person's (P-386, P-397).

import { toApiError } from "./hooks";

/** Why a record was missed: what became of it before its change came. */
export type Missed = "removed" | "changed" | "unanswered";

/** What became of each record of the change, by its HID, over every press of its button. */
export interface Each<A> {
  /** What the server answered for each that was done. */
  answers: Map<string, A>;
  missed: Map<string, Missed>;
  /** Those whose last send got no answer: it may be stored. */
  unanswered: Set<string>;
}

export function nothingYet<A>(): Each<A> {
  return { answers: new Map(), missed: new Map(), unanswered: new Set() };
}

/**
 * Send the change of each record, in their order, and keep what became of it. A record done
 * or missed already is not sent again by a second press, unless `again` says that what it was
 * answered is not what is asked now, as another last day. Any other refusal stops the rest
 * and is thrown, as a day that no coverage can take, or a server that cannot be reached.
 */
export async function sendEach<T extends { hid: string }, A>(
  records: readonly T[],
  each: Each<A>,
  send: (record: T, was: A | undefined) => Promise<A>,
  again: (answer: A) => boolean = () => false,
): Promise<void> {
  for (const record of records) {
    const { hid } = record;
    const was = each.answers.get(hid);
    if (each.missed.has(hid) || (each.answers.has(hid) && !(was !== undefined && again(was)))) {
      continue;
    }
    try {
      each.answers.set(hid, await send(record, was));
      each.unanswered.delete(hid);
    } catch (thrown) {
      const refusal = toApiError(thrown);
      if (refusal.status === 404) each.missed.set(hid, "removed");
      else if (refusal.stale)
        each.missed.set(hid, each.unanswered.has(hid) ? "unanswered" : "changed");
      else {
        if (refusal.status === 0) each.unanswered.add(hid);
        throw refusal;
      }
    }
  }
}

/**
 * The records missed, each by what the page calls it, with why: blank for none. A record that
 * was to be removed and is gone already is as it was asked to be: `removing` says so.
 */
export function missedText(
  each: Pick<Each<unknown>, "missed">,
  nameOf: (hid: string) => string,
  removing = false,
): string {
  const named = (why: Missed) =>
    [...each.missed]
      .filter(([, one]) => one === why)
      .map(([hid]) => nameOf(hid))
      .join(", ");
  const [removed, changed, unanswered] = [named("removed"), named("changed"), named("unanswered")];
  const said: string[] = [];
  if (removed) {
    said.push(
      removing ? `Already removed: ${removed}.` : `Not saved: someone else removed ${removed}.`,
    );
  }
  if (changed) said.push(`Not saved: someone else changed ${changed} first.`);
  if (unanswered) {
    said.push(`Not saved: your last save of ${unanswered} got no answer but may be stored.`);
  }
  return said.join(" ");
}
