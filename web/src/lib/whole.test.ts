import { describe, expect, it } from "vitest";
import { EVERY, whole } from "./whole";

/** The records of a list, by their place in it. */
const records = (count: number) => Array.from({ length: count }, (_, at) => ({ hid: `R-${at}` }));

/**
 * A list as the server answers it, a page at a time. `between` changes it after an answer,
 * as someone else does: it is told how many pages were asked for so far.
 */
function server(
  list: Array<{ hid: string }>,
  between: (list: Array<{ hid: string }>, asked: number) => void = () => {},
) {
  const asked: number[] = [];
  const read = async (offset: number) => {
    asked.push(offset);
    const answer = { items: list.slice(offset, offset + EVERY), total: list.length };
    between(list, asked.length);
    return answer;
  };
  return { asked, read };
}

describe("whole", () => {
  it("reads one page of a short list", async () => {
    const { asked, read } = server(records(12));
    expect(await whole(read)).toHaveLength(12);
    expect(asked).toEqual([0]);
  });

  it("reads past the first 1,000 to the last record", async () => {
    const { asked, read } = server(records(2 * EVERY + 5));
    const items = await whole(read);
    expect(items).toHaveLength(2 * EVERY + 5);
    expect(items.at(-1)).toEqual({ hid: `R-${2 * EVERY + 4}` });
    expect(asked).toEqual([0, EVERY - 1, 2 * (EVERY - 1)]);
  });

  it("stops at a list of exactly 1,000", async () => {
    const { asked, read } = server(records(EVERY));
    expect(await whole(read)).toHaveLength(EVERY);
    expect(asked).toEqual([0]);
  });

  // The record at the end of a page moves to the next, and was given twice, or left out (P-397).
  it.each([
    ["made", (list: Array<{ hid: string }>) => void list.unshift({ hid: "NEW" })],
    ["removed", (list: Array<{ hid: string }>) => void list.shift()],
  ])("reads again a list of which a record is %s between two pages", async (_what, change) => {
    const list = records(EVERY + 5);
    const { asked, read } = server(list, (now, pages) => {
      if (pages === 1) change(now);
    });
    expect(await whole(read)).toEqual(list);
    expect(asked).toEqual([0, EVERY - 1, 0, EVERY - 1]);
  });

  // The total stays as it was, and only the place of the records tells (P-407).
  it.each([
    ["removed before the end of the first page and one made after it", 0, EVERY + 4],
    ["removed after the first page and one made before its end", EVERY + 2, 0],
  ])("reads again a list of which a record is %s", async (_what, from, to) => {
    const list = records(EVERY + 5);
    const { asked, read } = server(list, (now, pages) => {
      if (pages !== 1) return;
      now.splice(from, 1);
      now.splice(to, 0, { hid: "NEW" });
    });
    const items = await whole(read);
    expect(items).toEqual(list);
    expect(items).toHaveLength(EVERY + 5);
    expect(asked).toEqual([0, EVERY - 1, 0, EVERY - 1]);
  });

  it("reads a list that goes on moving three times, and gives no record twice", async () => {
    const list = records(EVERY + 5);
    const { asked, read } = server(list, (now, pages) => now.unshift({ hid: `NEW-${pages}` }));
    const hids = (await whole(read)).map((one) => one.hid);
    expect(new Set(hids).size).toBe(hids.length);
    expect(hids).toContain(`R-${EVERY + 4}`);
    expect(asked).toEqual([0, EVERY - 1, 0, EVERY - 1, 0, EVERY - 1]);
  });
});
