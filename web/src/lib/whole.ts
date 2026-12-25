// 0.9.6: a list a form offers whole is read to its end (P-200).

// The most rows the server lists at once.
export const EVERY = 1000;

// The most readings of a list that others change while it is read.
const READINGS = 3;

/** One page of a list, and how many records the whole of it has. */
interface Page<T> {
  items: T[];
  total: number;
}

/**
 * Every record of a list, read a page of the most the server lists at a time until the
 * last: a list a form offers whole leaves none out, past the first 1,000 (P-200).
 *
 * 0.9.33: a record made or removed between two pages moves those after it from one page to
 * the other: one was given twice, or left out. The total then differs, and the list is read
 * again from its start. In the last of the readings a record met twice is given once (P-397).
 *
 * 0.9.35: one made and another removed leave the total as it was. So each page begins at the
 * last record of the page before it: where another stands there, the list has moved (P-407).
 */
export async function whole<T extends { hid: string }>(
  read: (offset: number) => Promise<Page<T>>,
): Promise<T[]> {
  for (let reading = 1; ; reading += 1) {
    const { items, moved } = await toItsEnd(read);
    if (!moved || reading === READINGS) {
      return [...new Map(items.map((item) => [item.hid, item])).values()];
    }
  }
}

/** The pages of a list, one after another, and whether it moved between them. */
async function toItsEnd<T extends { hid: string }>(read: (offset: number) => Promise<Page<T>>) {
  const items: T[] = [];
  const totals = new Set<number>();
  let moved = false;
  for (let offset = 0; ; offset += EVERY - 1) {
    const page = await read(offset);
    if (offset > 0 && page.items[0]?.hid !== items.at(-1)?.hid) moved = true;
    items.push(...page.items);
    totals.add(page.total);
    if (page.items.length < EVERY || offset + EVERY >= page.total) {
      return { items, moved: moved || totals.size > 1 };
    }
  }
}
