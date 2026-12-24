import { describe, expect, it } from "vitest";
import { landing, movedTo, newest, placeTyped, placeWords, sentRows } from "./arrange";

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

  it("lands above or below the row it is over", () => {
    // Of a b c d, b dragged over each of the others.
    expect(landing(1, 0, true)).toBe(0);
    expect(landing(1, 0, false)).toBe(1);
    expect(landing(1, 2, true)).toBe(1);
    expect(landing(1, 2, false)).toBe(2);
    expect(landing(1, 3, false)).toBe(3);
    // Over itself it stays.
    expect(landing(1, 1, true)).toBe(1);
    expect(landing(1, 1, false)).toBe(1);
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
