// A value changed where it stands (P-401), as it reads before its box is opened: its own value,
// one from a level above with where it comes from, and none. What the box does is in
// e2e/in-place.spec.ts, on a real page.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ListInPlace, TextInPlace } from "./InPlace";

const given = {
  name: "field",
  record: { hid: "ITM-000001", row_version: 1 },
  save: () => Promise.resolve({ row_version: 2 }),
  reload: () => {},
};
const options = [
  { value: "", label: "Not said" },
  { value: "good", label: "Good" },
];

/** What is read of the markup, its tags left out. */
function words(markup: string): string {
  return markup.replace(/<[^>]*>/g, "");
}

describe("a value that is changed where it stands, before it is opened", () => {
  it("reads as its text, with a button after it that says what it changes", () => {
    const markup = renderToStaticMarkup(
      createElement(TextInPlace, { ...given, label: "Notes of sw1", value: "By the door" }),
    );
    // The text is text, to be selected and copied, and the button stands after it.
    expect(markup).toContain('<span class="in-place-text">By the door</span>');
    expect(markup).toContain('<button type="button" class="in-place-open" title="Change">');
    expect(words(markup)).toBe("By the door ✎Change Notes of sw1");
  });

  it("shows a value of a list by its label, and one that the list no longer has as it is held", () => {
    const shown = (value: string) =>
      words(
        renderToStaticMarkup(
          createElement(ListInPlace, { ...given, label: "Condition of sw1", value, options }),
        ),
      );
    expect(shown("good")).toBe("Good ✎Change Condition of sw1");
    expect(shown("on_loan")).toBe("on_loan ✎Change Condition of sw1");
  });

  it("says where an inherited value comes from, and shows the record's own in its place", () => {
    const inherited = { value: "Network Engineering", from: "Site-2" };
    const shown = (value: string) =>
      renderToStaticMarkup(
        createElement(TextInPlace, { ...given, label: "Owner of sw1", value, inherited }),
      );
    expect(words(shown(""))).toBe("Network Engineering (from Site-2) ✎Change Owner of sw1");
    expect(shown("")).toContain('class="in-place inherited"');
    expect(words(shown("Campus Services"))).toBe("Campus Services ✎Change Owner of sw1");
    expect(shown("Campus Services")).not.toContain("inherited");
  });

  it("reads as the page gives it where it is more than a text, as a link, with the button after it", () => {
    const link = createElement("a", { href: "/owners/1" }, "Campus Services");
    const markup = renderToStaticMarkup(
      createElement(ListInPlace, { ...given, label: "Owner of sw1", value: "1", options }, link),
    );
    expect(markup).toContain('<a href="/owners/1">Campus Services</a>');
    expect(words(markup)).toBe("Campus Services ✎Change Owner of sw1");
  });

  it("says that there is none, which a dash alone does not say to a screen reader", () => {
    const markup = renderToStaticMarkup(
      createElement(TextInPlace, { ...given, label: "Notes of sw1", value: "" }),
    );
    expect(markup).toContain('<span aria-hidden="true">—</span>');
    expect(words(markup)).toBe("—Blank ✎Change Notes of sw1");
  });
});
