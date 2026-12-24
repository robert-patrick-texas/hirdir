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
 * Where a row that is dragged lands: after every other row whose middle is above the pointer.
 * `middles` are those of the other rows, in their order. Past either end it lands at that end.
 */
export function landing(middles: readonly number[], pointer: number): number {
  return middles.filter((middle) => middle < pointer).length;
}

/**
 * Where a row goes that is put at `to`: past two rows that are `tied`, and never between them.
 * Two that share a number have no order of their own, so nothing stands between them, and a
 * row put there would end what they share. It goes on the way that it was going.
 */
export function pastTies<T>(
  rows: readonly T[],
  from: number,
  to: number,
  tied: (above: T, below: T) => boolean,
): number {
  const others = rows.filter((_, place) => place !== from);
  const way = Math.sign(to - from);
  let at = Math.max(0, Math.min(to, others.length));
  while (way !== 0) {
    const [above, below] = [others[at - 1], others[at]];
    if (above === undefined || below === undefined || !tied(above, below)) break;
    at += way;
  }
  return at;
}

/** How near an edge of the window a drag scrolls the page, in pixels, and how far in a frame. */
const EDGE = 56;
const FASTEST = 16;

/** How far the page scrolls in a frame while a drag is held near an edge, or past it. */
export function edgeScroll(pointer: number, height: number): number {
  const speed = (into: number) => Math.ceil((Math.min(into, EDGE) / EDGE) * FASTEST);
  if (pointer < EDGE) return -speed(EDGE - pointer);
  if (pointer > height - EDGE) return speed(pointer - (height - EDGE));
  return 0;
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
