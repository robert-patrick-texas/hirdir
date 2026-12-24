import { describe, expect, it } from "vitest";
import { matching, namedInFull } from "./inPlace";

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

  it("is certain only where it is named in full", () => {
    expect(namedInFull(OPTIONS, " room ")?.value).toBe("room");
    expect(namedInFull(OPTIONS, "not SAID")?.value).toBe("");
    // Half a word, though one value alone fits it.
    expect(labels("equ")).toHaveLength(1);
    expect(namedInFull(OPTIONS, "equ")).toBeNull();
    // Two values of one label, nothing typed, and a word of no value.
    for (const typed of ["row", "", "  ", "cage"]) expect(namedInFull(OPTIONS, typed)).toBeNull();
  });
});
