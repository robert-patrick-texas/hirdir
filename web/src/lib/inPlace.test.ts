import { describe, expect, it } from "vitest";
import { matching, namedInFull, offered } from "./inPlace";

const OPTIONS = [
  { value: "", label: "Not said" },
  { value: "room", label: "Room" },
  { value: "equipment_room", label: "Equipment room" },
  { value: "rack", label: "Rack" },
  { value: "row-1", label: "Row" },
  { value: "row-2", label: "Row" },
];
const labels = (typed: string) => matching(OPTIONS, typed).map((one) => one.label);

describe("a value from a list, typed where it stands", () => {
  it("is offered where its label holds every word typed", () => {
    expect(labels("")).toHaveLength(OPTIONS.length);
    expect(labels("ROOM")).toEqual(["Room", "Equipment room"]);
    expect(labels(" room equip ")).toEqual(["Equipment room"]);
    expect(labels("cage")).toEqual([]);
  });

  it("comes first where its label begins with the text", () => {
    const kinds = ["Not said", "Building", "Floor", "Room", "Rack", "Warehouse", "Other"].map(
      (label) => ({ value: label === "Not said" ? "" : label, label }),
    );
    const found = (typed: string) => matching(kinds, typed).map((one) => one.label);
    expect(found("ot")).toEqual(["Other", "Not said"]);
    expect(found("o")).toEqual(["Other", "Not said", "Floor", "Room", "Warehouse"]);
    expect(found("r")[0]).toBe("Room");
  });

  it("is never the blank one that Enter takes for a part of a word", () => {
    const found = (typed: string) => matching(OPTIONS, typed);
    expect(offered(found("no"))).toBe(-1);
    expect(offered(found("not said"))).toBe(-1);
    expect(offered(found("roo"))).toBe(0);
    // The blank one is first in the list, and is passed over.
    expect(found("")[offered(found(""))]?.value).toBe("room");
  });

  it("is certain only where it is named in full", () => {
    expect(namedInFull(OPTIONS, " room ")?.value).toBe("room");
    expect(namedInFull(OPTIONS, "not SAID")?.value).toBe("");
    // Half a word, though one value alone fits it.
    expect(labels("equ")).toHaveLength(1);
    expect(namedInFull(OPTIONS, "equ")).toBeNull();
    // Two values of one label, nothing typed, and a word of no value.
    for (const typed of ["row", "", "  ", "cage"]) expect(namedInFull(OPTIONS, typed)).toBeNull();
  });

  it("is named in full by its label or by the shorter name that it is known by too", () => {
    const operators = [
      { value: "ka", label: "KA · Kim Example", name: "KA" },
      { value: "kab", label: "KAB · open", name: "KAB" },
    ];
    for (const typed of ["ka", "KA · Kim Example"]) {
      expect(namedInFull(operators, typed)?.value).toBe("ka");
    }
    expect(namedInFull(operators, "Kim Example")).toBeNull();
  });
});
