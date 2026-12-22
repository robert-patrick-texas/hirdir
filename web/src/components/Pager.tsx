import { useEffect, useEffectEvent } from "react";
import { useSearchParams } from "react-router";
import { countText } from "../lib/format";

interface PagerProps {
  total: number;
  limit: number;
  offset: number;
  /** What is counted, in the plural: "users", "events". */
  noun: string;
  onChange: (offset: number) => void;
}

/** Which part of a list is on show, with buttons for the pages before and after. */
export function Pager({ total, limit, offset, noun, onChange }: PagerProps) {
  useLastPage(total, limit, offset, onChange);
  const last = Math.min(offset + limit, total);
  return (
    <nav className="pager" aria-label={`Pages of ${noun}`}>
      {/* 0.9.19: every count with the separator of thousands (P-195). */}
      <p>{shownText(total, limit, offset, noun)}</p>
      <button
        type="button"
        disabled={offset <= 0}
        onClick={() => onChange(Math.max(0, offset - limit))}
      >
        Previous
      </button>
      <button type="button" disabled={last >= total} onClick={() => onChange(offset + limit)}>
        Next
      </button>
    </nav>
  );
}

/**
 * 0.9.33: a list that is shorter than it was, as when the last row of its last page is
 * removed or a link to a page of it was kept, shows its last page. It showed no row, and
 * the page said that there was none (P-397).
 */
function useLastPage(
  total: number,
  limit: number,
  offset: number,
  onChange: (offset: number) => void,
) {
  const [params, setParams] = useSearchParams();
  const past = offset > 0 && offset >= total;
  const toLast = useEffectEvent(() => {
    const last = lastPage(total, limit);
    if (toOffset(params.get("offset")) !== offset) {
      onChange(last);
      return;
    }
    // Where the address holds the page, it is put right in its place: Back then leads to
    // the page before it, and not past the end again.
    const right = new URLSearchParams(params);
    if (last > 0) right.set("offset", String(last));
    else right.delete("offset");
    setParams(right, { replace: true });
  });
  useEffect(() => {
    if (past) toLast();
  }, [past]);
}

/**
 * Which rows of a list are on show: "1–50 of 120 users", and "101 of 101 users" for a page
 * of one row. A list of one row is "1 of 1", with no noun: the nouns are in the plural, and
 * it said "1–1 of 1 weeks" (P-397).
 */
export function shownText(total: number, limit: number, offset: number, noun: string): string {
  if (total === 0) return `No ${noun}`;
  const last = Math.min(offset + limit, total);
  const first = Math.min(offset + 1, last);
  const rows = first === last ? countText(last) : `${countText(first)}–${countText(last)}`;
  return `${rows} of ${countText(total)}${total === 1 ? "" : ` ${noun}`}`;
}

/** Where the last page of a list begins: 0 for a list of one page, or of nothing. */
export function lastPage(total: number, limit: number): number {
  return total <= 0 ? 0 : Math.floor((total - 1) / limit) * limit;
}

/** An offset from a URL: a whole number, never negative. */
export function toOffset(text: string | null): number {
  const value = Number.parseInt(text ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}
