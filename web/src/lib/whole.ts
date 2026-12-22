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

/** The pages of a list, one after another, and whether its total moved between them. */
async function toItsEnd<T>(read: (offset: number) => Promise<Page<T>>) {
  const items: T[] = [];
  const totals = new Set<number>();
  for (let offset = 0; ; offset += EVERY) {
    const page = await read(offset);
    items.push(...page.items);
    totals.add(page.total);
    if (page.items.length < EVERY || items.length >= page.total) {
      return { items, moved: totals.size > 1 };
    }
  }
}
