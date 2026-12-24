import { describe, expect, it } from "vitest";
import {
  edgeScroll,
  landing,
  movedTo,
  newest,
  pastTies,
  placeTyped,
  placeWords,
  sentRows,
} from "./arrange";

const row = (hid: string, row_version = 1) => ({ hid, row_version });
const hids = (rows: readonly { hid: string }[]) => rows.map((one) => one.hid).join("");

describe("a row of a list that people put in order", () => {
  it("is put at another place, and never past an end", () => {
    const rows = ["a", "b", "c", "d"];
    expect(movedTo(rows, 0, 2).join("")).toBe("bcad");
    expect(movedTo(rows, 3, 0).join("")).toBe("dabc");
    expect(movedTo(rows, 1, 9).join("")).toBe("acdb");
    expect(movedTo(rows, 1, -1).join("")).toBe("bacd");
    expect(movedTo(rows, 9, 0).join("")).toBe("abcd");
  });

  it("lands after each other row whose middle is above the pointer, and at an end past it", () => {
    // Of a b c d, b dragged: the middles of a, c and d.
    const middles = [10, 50, 70];
    expect(landing(middles, 9)).toBe(0);
    expect(landing(middles, 11)).toBe(1);
    expect(landing(middles, 49)).toBe(1);
    expect(landing(middles, 51)).toBe(2);
    expect(landing(middles, 71)).toBe(3);
    expect(landing(middles, -400)).toBe(0);
    expect(landing(middles, 4000)).toBe(3);
  });

  it("goes past rows that share a number in one step, and never between them", () => {
    // Each row is its number, and two next to each other with the same one share it.
    const tied = (above: string, below: string) => above[1] === below[1];
    const go = (rows: string, from: number, to: number) =>
      pastTies(rows.split(" "), from, to, tied);
    // Up and Down of the third, past the two that share 1.
    expect(go("a1 b1 c2", 2, 1)).toBe(0);
    expect(go("c1 a2 b2", 0, 1)).toBe(2);
    // Dropped between them from below or from above, it goes on the way it was going.
    expect(go("a1 b1 c2 d3", 3, 1)).toBe(0);
    expect(go("c1 a2 b2 d3", 0, 1)).toBe(2);
    // One of those that share is moved itself: past the others, who go on sharing.
    expect(go("a1 b1 c1", 0, 1)).toBe(2);
    expect(go("a1 b1 c1", 2, 1)).toBe(0);
    expect(go("a1 b1", 0, 1)).toBe(1);
    // Where none share, a step is a step, and where it stands it stays.
    expect(go("a1 b2 c3", 2, 1)).toBe(1);
    expect(go("a1 c1 b1", 1, 1)).toBe(1);
  });

  it("scrolls the page near an edge of the window, the faster the nearer", () => {
    expect(edgeScroll(320, 640)).toBe(0);
    expect(edgeScroll(56, 640)).toBe(0);
    expect(edgeScroll(28, 640)).toBe(-8);
    expect(edgeScroll(0, 640)).toBe(-16);
    expect(edgeScroll(-300, 640)).toBe(-16);
    expect(edgeScroll(612, 640)).toBe(8);
    expect(edgeScroll(900, 640)).toBe(16);
  });

  it("takes a place of the list and no other", () => {
    expect(placeTyped(" 1 ", 4)).toBe(0);
    expect(placeTyped("4", 4)).toBe(3);
    for (const typed of ["", "0", "5", "-1", "1.5", "two"]) expect(placeTyped(typed, 4)).toBeNull();
  });

  it("says where it stands, counted from 1", () => {
    expect(placeWords("Ada Example", 1, 4)).toBe("Ada Example, place 2 of 4.");
  });
});

describe("what is sent, and what is shown after", () => {
  it("sends every row with its version, and the numbers only to undo", () => {
    expect(sentRows([row("b", 3), row("a")])).toEqual([
      { hid: "b", row_version: 3 },
      { hid: "a", row_version: 1 },
    ]);
    expect(sentRows([row("a"), row("b")], [1, 1])).toEqual([
      { hid: "a", row_version: 1, number: 1 },
      { hid: "b", row_version: 1, number: 1 },
    ]);
  });

  it("shows the answer of a move until the page has read it", () => {
    const read = [row("a"), row("b"), row("c")];
    expect(hids(newest(read, undefined))).toBe("abc");
    const answer = [row("a"), row("c", 2), row("b", 2)];
    expect(hids(newest(read, answer))).toBe("acb");
    // Read again: the page's own, also where someone else changed it since.
    expect(hids(newest([row("a"), row("c", 2), row("b", 2)], answer))).toBe("acb");
    expect(hids(newest([row("b", 3), row("a", 2), row("c", 3)], answer))).toBe("bac");
    // A row that was removed since is gone.
    expect(hids(newest([row("a"), row("c", 2)], answer))).toBe("ac");
  });

  it("shows a row that the page has newer as the page has it", () => {
    const read = [
      { ...row("a", 5), label: "new" },
      { ...row("b"), label: "b" },
    ];
    const answer = [
      { ...row("b", 2), label: "b" },
      { ...row("a", 2), label: "old" },
    ];
    expect(newest(read, answer)).toEqual([answer[0], read[0]]);
  });
});
