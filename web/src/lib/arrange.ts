// A list that people put in order (P-400): where a row goes, what is sent, and what is on
// show until the page has read the list again. The server works the numbers out.

/** A row of such a list, by its HID and the version it was read at. */
export interface Arranged {
  hid: string;
  row_version: number;
}

/** One row of a new order, as it is sent. A number is given only to undo a move. */
export interface SentRow extends Arranged {
  number?: number;
}

/** The rows with the one at `from` put at `to`, both counted from 0. */
export function movedTo<T>(rows: readonly T[], from: number, to: number): T[] {
  const order = [...rows];
  const [row] = order.splice(from, 1);
  if (row === undefined) return order;
  order.splice(Math.max(0, Math.min(to, order.length)), 0, row);
  return order;
}

/**
 * Where a row dragged from `from` lands: at the row it is over, above or below its middle.
 * The row leaves its own place first, so that a place after it is one less.
 */
export function landing(from: number, over: number, above: boolean): number {
  const to = above ? over : over + 1;
  return to > from ? to - 1 : to;
}

/** The place typed under Move to place, counted from 0, or null where it is none of the list. */
export function placeTyped(typed: string, of: number): number | null {
  const text = typed.trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  const place = Number.parseInt(text, 10);
  return place >= 1 && place <= of ? place - 1 : null;
}

/** Where a row stands, as it is said: "Ada Example, place 2 of 4." */
export function placeWords(name: string, place: number, of: number): string {
  return `${name}, place ${place + 1} of ${of}.`;
}

/** The new order as it is sent: each row with its version, and its number where one is given. */
export function sentRows(order: readonly Arranged[], numbers?: readonly number[]): SentRow[] {
  return order.map(({ hid, row_version }, place) => {
    const number = numbers?.[place];
    return number === undefined ? { hid, row_version } : { hid, row_version, number };
  });
}

/** A row of a new order of contacts, which are numbered by their priority. */
export function byPriority({ number, ...row }: SentRow): Arranged & { priority?: number } {
  return number === undefined ? row : { ...row, priority: number };
}

/** A row of a new order of choices, which are numbered by their `sort`. */
export function bySort({ number, ...row }: SentRow): Arranged & { sort?: number } {
  return number === undefined ? row : { ...row, sort: number };
}

/**
 * The list to show: as the page read it, or as the last move was answered while the page has
 * not read that yet. A row that the page has newer is the page's.
 */
export function newest<T extends Arranged>(
  read: readonly T[],
  answer: readonly T[] | undefined,
): T[] {
  const held = new Map(read.map((row) => [row.hid, row]));
  const behind = answer?.some(
    (row) => (held.get(row.hid)?.row_version ?? Infinity) < row.row_version,
  );
  if (!answer || !behind) return [...read];
  return answer.map((row) => {
    const other = held.get(row.hid);
    return other && other.row_version > row.row_version ? other : row;
  });
}
