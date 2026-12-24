import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { Part, PartLines, unreadText } from "./Part";

const part = (more: Record<string, unknown> = {}) =>
  createElement(
    Part,
    { id: "coverage", title: "Coverage", value: "until 2027-12-31", ...more },
    "The table",
  ) as ReactNode;

describe("a part of a page (P-399)", () => {
  it("is a section under its heading, as on the page of a group", () => {
    expect(renderToStaticMarkup(part({ "data-testid": "cover" }))).toBe(
      '<section aria-labelledby="coverage" data-testid="cover"><h2 id="coverage">Coverage</h2>The table</section>',
    );
  });

  it("is a closed line with its value among the lines of an item's page", () => {
    const markup = renderToStaticMarkup(createElement(PartLines, null, part()));
    expect(markup).toContain('<section aria-labelledby="coverage" class="part"><details><summary>');
    expect(markup).toContain('<h2 id="coverage">Coverage</h2>');
    expect(markup).toContain('<span class="part-value">until 2027-12-31</span>');
    expect(markup).toContain('<div class="part-body">The table</div>');
  });

  it("says on its closed line that it could not be read, beside what is known of it", () => {
    const line = (more: Record<string, unknown>) =>
      renderToStaticMarkup(createElement(PartLines, null, part(more)));
    const said = '<span class="warn-words">not read</span>';
    expect(line({ value: undefined, unread: "not read" })).toContain(
      `<span class="part-value">${said}</span>`,
    );
    expect(line({ unread: "not read" })).toContain(
      `<span class="part-value">until 2027-12-31, ${said}</span>`,
    );
  });

  it("tells what was never read from what was not read again", () => {
    const error = new ApiError({ status: 500, title: "Internal Server Error", detail: "it broke" });
    expect(unreadText({ data: undefined, error: null })).toBeUndefined();
    expect(unreadText({ data: undefined, error })).toBe("not read");
    expect(unreadText({ data: undefined, error }, "contracts")).toBe("contracts not read");
    expect(unreadText({ data: [], error })).toBe("not read again");
  });

  it("is open from the start where it says what is to be done", () => {
    const markup = renderToStaticMarkup(createElement(PartLines, null, part({ shown: true })));
    expect(markup).toContain('<details open="">');
  });
});
