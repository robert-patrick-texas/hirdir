import { type KeyboardEvent, useId, useRef, useState } from "react";
import { api, type Schemas } from "../api";
import { all, type FilterNode } from "../lib/filter";
import { plural } from "../lib/format";
import { queryBody } from "../lib/gridQuery";
import { useAsked, useLoad, useReloadOn, useReloadOnReturn } from "../lib/hooks";
import {
  firstThen,
  itemSearch,
  type OfferFacts,
  offered,
  PICK_LIMIT,
  pickLabel,
} from "../lib/pick";
import { SEARCHING } from "../lib/words";
import { Problem } from "./Problem";
import { UnderWay } from "./UnderWay";

type Item = Schemas["ItemOut"];

// The most items one search asks the server for.
const MOST_ASKED = 100;

interface ItemPickerProps {
  /** What the item is wanted for: "Put it in", "Add a member". */
  label: string;
  hint?: string;
  /** Narrow the search, as to major items. */
  only?: FilterNode | null;
  /** Items that are not offered: the item itself, or ones chosen already. */
  taken?: readonly string[];
  onPick: (item: Item) => void;
  disabled?: boolean;
  /**
   * 0.9.6: the items offered first, as the spares are to a group (P-221). It is a second
   * search beside the first, sent at the same time: the server sorts by no field that
   * puts them first.
   */
  first?: FilterNode | null;
  /** What to say beside each item offered, and why it may not be chosen (P-221). */
  standing?: (item: Item) => OfferFacts;
}

/**
 * Find an item and choose it. What is typed is sent to the server as a filter of the
 * item list, by name, serial number or asset tag, and the first few that match are
 * offered as buttons. Drafts are offered too; retired and archived items are not.
 *
 * It is not a form of its own, so it can stand inside one: Enter in its box searches at
 * once and submits nothing.
 */
export function ItemPicker({
  label,
  hint,
  only = null,
  taken = [],
  onPick,
  disabled,
  first = null,
  standing,
}: ItemPickerProps) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const { asked, again, askNow, forget } = useAsked(typed);
  const box = useRef<HTMLInputElement>(null);

  const filter = itemSearch(asked, only);
  // A few more than are offered, to make up for those that are taken already.
  const limit = Math.min(PICK_LIMIT + taken.length, MOST_ASKED);
  const found = useLoad(`pick ${JSON.stringify([filter, first])} ${limit}`, async (signal) => {
    if (filter === null) return null;
    const ask = (wanted: FilterNode | null) =>
      api.request("post", "/api/v1/items/query", {
        body: queryBody({
          filter: wanted,
          sort: ["name"],
          limit,
          offset: 0,
          include_archived: false,
          include_drafts: true,
        }),
        signal,
      });
    if (first === null) return ask(filter);
    const [early, every] = await Promise.all([ask(all(filter, first)), ask(filter)]);
    return { items: firstThen(early.items, every.items, limit), total: every.total };
  });

  // Asked again, by Enter, the same text or a return to the tab: read again (P-183).
  useReloadOn(again, found.reload);
  useReloadOnReturn(found.refresh, filter !== null);

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    // Inside another form, Enter would send that form: it searches instead.
    event.preventDefault();
    askNow();
  }

  const items = found.data ? offered(found.data.items, taken).slice(0, PICK_LIMIT) : [];
  const more = found.data ? found.data.total - found.data.items.length : 0;
  return (
    <div className="picker">
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          ref={box}
          type="search"
          value={typed}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          aria-describedby={`${id}-hint`}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={keyDown}
        />
        <p className="hint" id={`${id}-hint`}>
          {hint ?? "Type a part of its name, serial number or asset tag."}
        </p>
      </div>
      <Problem error={found.error} />
      <div role="status" aria-live="polite">
        {filter !== null && found.data && items.length === 0 && (
          <p className="muted">
            {found.data.total === 0 ? "No item matches." : "No other item matches."}
          </p>
        )}
        {filter !== null && found.loading && !found.data && (
          <UnderWay words={SEARCHING} live={false} />
        )}
      </div>
      {items.length > 0 && (
        <ul className="pick-results" aria-label="Items that match">
          {items.map((item) => {
            const said = standing?.(item);
            const factsId = `${id}-${item.hid}`;
            return (
              <li key={item.hid} data-item={item.hid}>
                <button
                  type="button"
                  disabled={disabled || Boolean(said?.refused)}
                  aria-describedby={said ? factsId : undefined}
                  onClick={(event) => {
                    // 0.9.23: the offers go with the press: the keyboard is put in the
                    // box again, for the next one (P-360). A pointer gets no ring there.
                    if (event.currentTarget.matches(":focus-visible")) box.current?.focus();
                    onPick(item);
                    setTyped("");
                    forget();
                  }}
                >
                  {pickLabel(item)}
                </button>
                {item.record_status === "draft" && (
                  <span className="badge t-badge t-attention">Draft</span>
                )}
                {!item.is_major && <span className="muted"> minor item</span>}
                {said && (
                  <span id={factsId} className="pick-facts">
                    <span className="muted">{said.facts}</span>
                    {said.refused && <span className="pick-refused">{said.refused}</span>}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 && more > 0 && (
        <p className="hint">
          {plural(more, "more item")} {more === 1 ? "matches" : "match"}. Type more to narrow them
          down.
        </p>
      )}
    </div>
  );
}
