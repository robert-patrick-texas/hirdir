import { createContext, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { Link } from "react-router";
import type { ApiError, ExistingRecord } from "../api/client";
import {
  alreadyRemoved,
  askAgain,
  canAskAgain,
  hearChanges,
  noteReload,
  noticeClass,
  offersReload,
  outOfView,
  removedMeanwhile,
  staleAfterLost,
} from "../lib/hooks";
import { headingOver, keyboardAfterReload, keyboardToHeading } from "../lib/keyboard";
import { NOTICE } from "../lib/notice";
import { existingLead, existingPath, fieldErrors, fieldLine, sentence } from "../lib/problems";
import { runOnItLead } from "../lib/removal";
import { ALREADY_REMOVED } from "../lib/words";

/** No other cause than another person: the parts of a page that the cause is not of. */
export const NO_CAUSE = () => "";

/**
 * What else than another person may have changed the record a page shows, said where a
 * change of it is refused as stale: the next term of a contract, which moves its version
 * on the day it begins. A page gives it around the forms of that record alone. 0.9.27: it is
 * worked out as the refusal is shown, as the day may have come since the page was drawn
 * (review of round 3, pages-3).
 */
export const StaleCause = createContext<() => string>(NO_CAUSE);

/**
 * Why a save is refused as stale after a save of the same record whose answer was lost, in
 * any form of the page (P-366, P-377 (5)). 0.9.27: in the owner's words, as every stale
 * refusal (P-387 (1)).
 */
const UNANSWERED = "Not saved: your last save got no answer but may be stored.";

/**
 * Why a save is refused as stale, where the page names no other cause (P-387 (1)). Update
 * selected, on an agreement's page, says it of each contract refused so.
 */
export const CHANGED_FIRST = "someone else changed it first";
const STALE = `Not saved: ${CHANGED_FIRST}.`;

/** 0.9.27: a row's change, where someone else removed its record meanwhile (P-386). */
const REMOVED = "Not saved: someone else removed it.";

/** 0.9.29: a request of the wrong shape that names no field beside an input (P-392). */
const NOT_VALID = "Not saved: a value is not valid.";

interface ProblemProps {
  error: ApiError | null;
  /** The fields whose messages are shown beside their inputs, and so not repeated here. */
  shown?: readonly string[];
  /** Read the record again. Offered when the server says it has changed. */
  onReload?: () => void;
  /**
   * What to call a field that has no input on the page, in place of the name the server
   * knows it by: `parent_region_hid` is "The region it is in". A field named as blank
   * is not named at all, and its message stands as a sentence of its own.
   */
  labels?: Readonly<Record<string, string>>;
  /**
   * 0.9.14: what is said before the records a refusal names in `depends_on`, where they
   * are not what runs on an item: the linked records a retirement did not say (P-297).
   */
  dependsLead?: (count: number) => string;
  /**
   * 0.9.14: what is said before the record a refusal names as `existing`, where it is
   * not one that has a value already: the retired contact a label is not brought back
   * onto (P-298).
   */
  existingLead?: string;
}

/**
 * What the server said went wrong. The region is always in the page, so that a screen
 * reader announces the message when it appears.
 */
export function Problem(props: ProblemProps) {
  const { error, shown = [], onReload, labels = {}, dependsLead = runOnItLead } = props;
  const { existingLead: lead } = props;
  // 0.9.25: Reload takes away the refusal it was pressed under, in every form. A refusal
  // that came after the page had read the newer record stays otherwise, as no newer version
  // comes to take it away (P-374 (1)). The next refusal is another, and shows.
  const [reloaded, setReloaded] = useState<ApiError | null>(null);
  // 0.9.33: nothing is said of a row that may only be out of view (P-397).
  const unsaid = outOfView(error);
  const visible = error && !error.aborted && error !== reloaded && !unsaid ? error : null;
  // 0.9.27: Reload goes as it is pressed. Pressed by the keyboard, the keyboard stays in the
  // form, at the next field or button after the refusal, once the refusal has gone (P-384).
  const region = useRef<HTMLDivElement>(null);
  const [byKeyboard, setByKeyboard] = useState<ApiError | null>(null);
  useEffect(() => {
    if (byKeyboard) keyboardAfterReload(region.current);
  }, [byKeyboard]);
  // 0.9.27: a row that someone else removed goes once its table is read again. Where it had the
  // keyboard, the heading of the table takes it, once (P-386).
  const gone = unsaid || removedMeanwhile(visible) || alreadyRemoved(visible) ? error : null;
  const given = useRef<ApiError | null>(null);
  useEffect(() => {
    if (!gone || given.current === gone) return;
    if (keyboardToHeading(headingOver(region.current))) given.current = gone;
  });
  // 0.9.33: in a row of a table that a narrow window cuts, it is brought into view (P-397).
  useEffect(() => {
    const notice = visible && region.current?.firstElementChild;
    if (notice?.closest(".scroll tr:not(.row-form) > td")) {
      notice.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [visible]);
  const cause = useContext(StaleCause)();
  // A message about a field the form shows is shown beside its input, not here. 0.9.26: nor
  // is one in the very words of the refusal, said above already (P-380).
  const others = fieldErrors(visible, shown).rest.filter(
    ([, message]) => sentence(message) !== sentence(visible?.message ?? ""),
  );
  // 0.9.29: a request of the wrong shape says no more than each field's own message, beside
  // its input. Where a field it names has no input here, or it names none, it says that it
  // is not saved, with those fields under it (P-392).
  const besideInputs =
    visible?.wrongShape === true && others.length === 0 && Object.keys(visible.fields).length > 0;
  // 0.9.10: a busy server is said in the page's own words, which need no title before
  // them (P-265); the 503 of a change that waited keeps the server's, under its title.
  const heading =
    visible &&
    visible.detail !== "" &&
    visible.status !== 429 &&
    visible.status !== 0 &&
    !visible.busy
      ? visible.title
      : "";
  // 0.9.6: the record that has the value already, as a link to it (P-207).
  const named = visible && !visible.stale ? visible.existing : null;
  const existingTo = named ? existingPath(named) : null;
  // 0.9.18: a record with no page that the message names already is not named again
  // beneath it, as "The code CA is taken by Canada." is not followed by "The country that
  // has it: Canada" (review of the web, finding 12).
  const existing =
    named && (existingTo !== null || !visible?.message.includes(named.label)) ? named : null;
  return (
    <div className="live" aria-live="assertive" aria-atomic="true" ref={region}>
      {visible && !besideInputs && (
        <div
          className={noticeClass(visible)}
          data-status={visible.status}
          data-busy={visible.busy ? visible.busy.refusing : undefined}
        >
          {visible.stale ? (
            <p>
              <strong>Record changed.</strong>{" "}
              {staleAfterLost(visible) ? UNANSWERED : cause || STALE} Reload, then try again.
            </p>
          ) : gone ? (
            <p>{alreadyRemoved(gone) ? ALREADY_REMOVED : REMOVED}</p>
          ) : visible.wrongShape ? (
            <p>{NOT_VALID}</p>
          ) : (
            <p>
              {heading && <strong>{sentence(heading)} </strong>}
              {/* 0.9.17: a username or a label it begins with is as it is written. */}
              {sentence(visible.message, [
                ...(visible.existing ? [visible.existing.label] : []),
                ...visible.dependsOn.map((record) => record.label),
              ])}
            </p>
          )}
          {/* 0.9.7: a record that was deleted: the detail says when and by whom (P-227). */}
          {visible.deleted?.reason && (
            <p data-testid="deleted-reason">The reason given: {visible.deleted.reason}</p>
          )}
          {existing && (
            <p>
              {lead ?? existingLead(existing)}{" "}
              {existingTo ? (
                <Link to={existingTo}>{existing.label}</Link>
              ) : (
                <strong>{existing.label}</strong>
              )}
            </p>
          )}
          {/* 0.9.8: what runs on a stack or a cluster refused retirement, as links (P-247). */}
          {visible.dependsOn.length > 0 && (
            <DependsOn records={visible.dependsOn} lead={dependsLead} />
          )}
          {others.length > 0 && (
            <ul>
              {others.map(([field, message]) => (
                <li key={field}>{fieldLine(field, message, labels)}</li>
              ))}
            </ul>
          )}
          {offersReload(visible) && onReload && (
            <p>
              <button
                type="button"
                onClick={(event) => {
                  if (event.currentTarget.matches(":focus-visible")) setByKeyboard(visible);
                  setReloaded(visible);
                  // A press made before the newer record has come is not sent (P-384).
                  noteReload(visible, onReload);
                }}
              >
                Reload
              </button>
            </p>
          )}
          {/* 0.9.10: a read that a busy server did not answer is asked again from here,
              with every other read on the page that was so refused (P-265). */}
          {canAskAgain(visible) && (
            <p>
              <button type="button" onClick={askAgain}>
                Try again
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The records a refusal names as standing on the record refused: today, the items that
 * run on a stack or a cluster, which the server's words say to give another host, or to
 * retire, first. Each is a link to its page.
 */
function DependsOn({
  records,
  lead,
}: {
  records: readonly ExistingRecord[];
  lead: (count: number) => string;
}) {
  return (
    <div data-testid="problem-depends-on">
      <p>{lead(records.length)}</p>
      <ul className="removal-refused">
        {records.map((record) => {
          const to = existingPath(record);
          return (
            <li key={`${record.record_type} ${record.hid}`}>
              {to ? <Link to={to}>{record.label}</Link> : <strong>{record.label}</strong>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * A quiet message that something was done. Always in the page, as Problem is.
 *
 * It is taken away when the next change is sent from the page (P-182), so that the page
 * never says done and refused at once, and comes back when that change is done: with
 * what the page says of it, which may be the very words it said before, as after a
 * second save of the same record.
 */
export function Notice({
  text,
  link,
  parts,
}: {
  text: string;
  link?: { to: string; text: string };
  /**
   * 0.9.8: what is said in parts, each words or a record as a link, as a replacement
   * names both of its items (P-242). `text` is then the same words, all of them.
   */
  parts?: ReadonlyArray<string | { to: string; text: string }>;
}) {
  // The words taken away, while they are what the page would say.
  const [away, setAway] = useState<string | null>(null);
  const heard = useEffectEvent((what: "sent" | "done" | "refused") => {
    if (what === "sent") setAway(text);
    else if (what === "done") setAway(null);
  });
  useEffect(() => hearChanges(heard), []);
  const shown = away !== null && away === text ? "" : text;
  return (
    <div className="live" role="status" aria-live="polite">
      {shown && (
        <p className={NOTICE.ok}>
          {parts ? <Parts parts={parts} /> : shown}
          {/* 0.9.5: what was made, as a link to it (P-192). */}
          {link && (
            <>
              {" "}
              <Link to={link.to}>{link.text}</Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Words and links in their order, each known by where its words begin. */
function Parts({ parts }: { parts: ReadonlyArray<string | { to: string; text: string }> }) {
  let at = 0;
  const placed = parts.map((part) => {
    const words = typeof part === "string" ? part : part.text;
    const one = { part, key: `${at}` };
    at += words.length + 1;
    return one;
  });
  return (
    <>
      {placed.map(({ part, key }) =>
        typeof part === "string" ? (
          <span key={key}>{part}</span>
        ) : (
          <Link key={key} to={part.to}>
            {part.text}
          </Link>
        ),
      )}
    </>
  );
}
