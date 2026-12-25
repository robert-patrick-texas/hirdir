// 0.9.6: a page that has made a record says that it was created, with its name as a link
// to it (P-204), in the region a page answers in, which stays in view (P-182). A create
// that goes on to the record's own page takes the words with it, in the state of the
// history entry: Back and Forward bring them again with that page, and nothing else does.

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { hearChanges } from "../lib/hooks";
import { goesElsewhere, onceStayed } from "../lib/leaving";
import { NOTICE } from "../lib/notice";
import { useSaid } from "../lib/said";

/** A record just made: what kind it is, what it is called, and where its page is. */
export interface Made {
  kind: string;
  name: string;
  to: string;
}

/** The state of the history entry of a page reached by a create, to say so there. */
export function createdState(made: Made): { created: Made } {
  return { created: made };
}

function madeOf(state: unknown): Made | null {
  if (typeof state !== "object" || state === null || !("created" in state)) return null;
  const { created } = state as { created: unknown };
  if (typeof created !== "object" || created === null) return null;
  const { kind, name, to } = created as Record<string, unknown>;
  return typeof kind === "string" && typeof name === "string" && typeof to === "string"
    ? { kind, name, to }
    : null;
}

/**
 * Go on to the page of a record just made, which says so with <Created> (P-405). A person who
 * chose another way while it was made, as Sign out, goes there instead (P-406). `stayed` is
 * given the words where the person stays for what is typed in another form, and only there, so
 * that they are said once (P-411).
 */
export function useGoToMade(): (
  kind: string,
  name: string,
  to: string,
  stayed?: (words: string) => void,
) => void {
  const navigate = useNavigate();
  return (kind, name, to, stayed) => {
    if (!goesElsewhere()) navigate(to, { state: createdState({ kind, name, to }) });
    if (stayed) onceStayed(() => stayed(`${kind} ${name} created.`));
  };
}

/**
 * "<Kind> <name> created.", the name a link to the record, on a page that a create went
 * on to, and nothing on a page reached another way. The words are taken away
 * while the next change is sent, as the page's other answers are. The region comes onto the page
 * empty and is given its words a moment later, so that they are heard (P-411).
 */
export function Created() {
  const { state } = useLocation();
  // The same record for as long as the page is on the same entry of the history.
  const made = useMemo(() => madeOf(state), [state]);
  const [away, setAway] = useState<Made | null>(null);
  const heard = useEffectEvent((what: "sent" | "done" | "refused") => {
    if (what === "sent") setAway(made);
  });
  useEffect(() => hearChanges(heard), []);
  const words = made !== null && away !== made ? `${made.kind} ${made.name} created.` : "";
  const shown = useSaid(words, true) === "" ? null : made;
  return (
    <div className="live" role="status" aria-live="polite">
      {shown && (
        <p className={NOTICE.ok}>
          {shown.kind} <Link to={shown.to}>{shown.name}</Link> created.
        </p>
      )}
    </div>
  );
}
