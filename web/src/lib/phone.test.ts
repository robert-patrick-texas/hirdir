import { describe, expect, it } from "vitest";
import { telHref, withNumbers } from "./phone";

describe("telHref", () => {
  it("dials the + and the digits, up to an extension", () => {
    expect(telHref("+1 555 0100")).toBe("tel:+15550100");
    expect(telHref("+1 555 0100 ext. 12")).toBe("tel:+15550100");
    expect(telHref("+1 (555) 0100 x12")).toBe("tel:+15550100");
    expect(telHref("(+1) 555-0100")).toBe("tel:+15550100");
    expect(telHref("+1 (555) 010-0124")).toBe("tel:+15550100124");
    expect(telHref("555.0100")).toBe("tel:5550100");
    expect(telHref("+1 555 0100, 12")).toBe("tel:+15550100");
    expect(telHref("+1 555 0100 #12")).toBe("tel:+15550100");
    expect(telHref("+33 1 99 00 12 34 accueil")).toBe("tel:+33199001234");
  });

  it("ends at a bracket that is no part of the number", () => {
    expect(telHref("+1 555 0161 (24x7)")).toBe("tel:+15550161");
    expect(telHref("+1 555 0161 (24/7)")).toBe("tel:+15550161");
    expect(telHref("+1 555 0161 (24)")).toBe("tel:+15550161");
    expect(telHref("+1 800 555 0199 (24x7)")).toBe("tel:+18005550199");
    expect(telHref("+1 555 0161 (2")).toBe("tel:+15550161");
  });

  it("ends at a full stop or a dash with a space after it", () => {
    expect(telHref("+1 555 0142. 24 hours")).toBe("tel:+15550142");
    expect(telHref("+1 555 0142 - 24 hours")).toBe("tel:+15550142");
    expect(telHref("+1 555 0142 – 24 hours")).toBe("tel:+15550142");
    expect(telHref("+1 555 0142.")).toBe("tel:+15550142");
  });

  it("keeps the 00 before the country, and drops the (0) that is for calls within it", () => {
    expect(telHref("001 555 010 0145")).toBe("tel:0015550100145");
    expect(telHref("+44 (0)20 7946 0018")).toBe("tel:+442079460018");
    expect(telHref("(020) 7946 0018")).toBe("tel:02079460018");
  });

  it("dials nothing where the text is not surely one number", () => {
    for (const text of [
      "ext. 12",
      "+",
      "+1 555 0100 24 hours",
      "555 010 0145 24x7",
      "+44 20 7946 0018 24 hours",
      "+1 555 0100 / +1 555 0101",
      "+1 555 0100/0101",
      "+44 20 7946 - 0018",
      "+1 555 0100 - 0101",
      "+1 555, 0100",
      "555+0100",
      "*555 0100#",
      "+1 555 010 0100 0101",
      "+1234567890123456",
      "+1 555 0100 100 seats",
      "+1 555 0100 100",
      "+1 123 456 7890",
    ]) {
      expect(telHref(text), text).toBeNull();
    }
  });
});

describe("a telephone number in free text", () => {
  const numbers = (text: string) =>
    withNumbers(text)
      .filter((piece) => piece.number)
      .map((piece) => piece.text);

  it("is found, and the words around it stay", () => {
    for (const [text, found] of [
      ["Enterprise support desk, +1 555 0100. Quote the contract number.", ["+1 555 0100"]],
      ["Call 212-555-0100 or (212) 555-0101", ["212-555-0100", "(212) 555-0101"]],
      ["Desk +1 800 555 0199 (24x7), then Sam", ["+1 800 555 0199"]],
      ["+1 555 0142. 24 hours", ["+1 555 0142"]],
      ["Call 001 555 010 0145 at night", ["001 555 010 0145"]],
      ["Toll free 1-800-555-0199", ["1-800-555-0199"]],
    ] as const) {
      expect(numbers(text), text).toEqual(found);
      expect(
        withNumbers(text)
          .map((piece) => piece.text)
          .join(""),
      ).toBe(text);
    }
  });

  it("is not a date, a contract's number, an address or a part of other figures", () => {
    expect(numbers("since 2026-12-24, CON-2025-0001, 192.0.2.25")).toEqual([]);
    expect(numbers("order 12 555 010 0145 7")).toEqual([]);
    expect(numbers("+1 555 0100 24 hours")).toEqual([]);
    expect(numbers("555 010 0145 99")).toEqual([]);
    // No area code begins with 0 or 1, and a count after a number is no part of it.
    for (const text of [
      "PO 123-456-7890",
      "Contract 100-200-3000",
      "Order 1-100-200-3000",
      "+1 555 0100 100 seats",
      "212-555-0100 1 seat",
    ]) {
      expect(numbers(text), text).toEqual([]);
    }
  });
});
