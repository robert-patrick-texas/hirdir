// The browser scenario of the mark of an operator, whose white space has one rule since
// 0.9.25 (P-370, P-374 (8)).
//
//   The mark of a short label and of a long one, one word of 40 characters, where each
//   shows: in the heading of the operator's page, in the chain of its person, in the rows
//   of a report by operator, and in the cells of a user's operators in the list of users;
//   in a window 360 pixels wide and in one 1280 wide. A short label is never broken inside.
//   The long one breaks where its line is narrower than it, and never in a table, which
//   scrolls sideways in its own box; the page never scrolls sideways.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes. The account it makes is put away at its end.

import { expect, type Locator, type Page } from "@playwright/test";
import { listed } from "./answers";
import { make, session } from "./referenceSteps";
import { makePerson, putAway } from "./retiredSteps";
import { summary } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

const suffix = mark("op-mark");
const madeAccounts: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await putAway(request, await session(request, await accounts.of("op-mark")), madeAccounts);
});

/**
 * How a mark is laid out: on how many lines its label is, or the part named, and whether the
 * page scrolls sideways.
 */
async function laidOut(page: Page, marks: Locator, part = "a") {
  await expect(marks).toHaveCount(1);
  const lines = await marks.evaluate((node, part) => {
    const label = [...(node.querySelector(part)?.childNodes ?? [])].find(
      (one) => one.nodeType === Node.TEXT_NODE && (one.textContent ?? "").trim() !== "",
    );
    if (!label) return 0;
    const range = document.createRange();
    range.selectNodeContents(label);
    const rows = [...range.getClientRects()].filter((rect) => rect.width > 0);
    return new Set(rows.map((rect) => Math.round(rect.top))).size;
  }, part);
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  return { broken: lines > 1, sideways };
}

interface Shown {
  place: string;
  width: number;
  label: "short" | "long";
  broken: boolean;
  sideways: boolean;
}

// Pins today's answer for 0.9.25 (P-370).
test("the mark of an operator: where a short label and a long one break, in a narrow window and a wide one, and no page scrolls sideways", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const pat = await makePerson(request, headers, suffix, "pat");
  madeAccounts.push(pat.user.hid);
  const [short] = pat.labels as [{ hid: string; label: string }];
  const longLabel = `${suffix}-${"w".repeat(40 - suffix.length - 1)}`;
  const long = await make(request, headers, "/operators", {
    label: longLabel,
    contact_hid: pat.contact.hid,
    record_status: "active",
  });
  // 0.9.25, round 4: a person whose name is one word wider than a narrow window.
  const longName = `Ximenaexamplewoodworthingtonsmythe ${suffix}`;
  const wide = await make(request, headers, "/contacts", { name: longName });
  const named = await make(request, headers, "/operators", {
    label: `${suffix}-n`,
    contact_hid: wide.hid,
    record_status: "active",
  });
  for (const [key, operator] of [
    ["a", short.hid],
    ["b", long.hid],
    ["c", named.hid],
  ] as const) {
    await make(request, headers, "/items", {
      hostname: `${suffix}-${key}`,
      operator_hid: operator,
    });
  }
  const labels = { short: short.hid, long: long.hid } as const;
  const seen = await watch(page.context());
  await signIn(page, account);

  const places: Array<{ place: string; open: (label: "short" | "long") => Promise<Locator> }> = [
    {
      place: "the heading of its page",
      open: async (label) => {
        await page.goto(`./operators/${labels[label]}`);
        return page.getByTestId("operator-heading");
      },
    },
    {
      place: "the chain of its person",
      open: async (label) => {
        await page.goto(`./admin/users/${pat.user.hid}`);
        return page
          .getByTestId("chain")
          .locator(`.operator-mark[data-operator="${labels[label]}"]`);
      },
    },
    {
      place: "a row of a report by operator",
      open: async (label) => {
        await summary(page, `hostname:prefix:${suffix}`, "operator");
        return page.locator(`th[scope="row"] .operator-mark[data-operator="${labels[label]}"]`);
      },
    },
    {
      place: "the cell of a user's operators",
      open: async (label) => {
        await page.goto(`./admin/users?q=${encodeURIComponent(pat.user.username)}`);
        return page
          .getByTestId("users")
          .locator(`td.user-operators .operator-mark[data-operator="${labels[label]}"]`);
      },
    },
  ];

  const shown: Shown[] = [];
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const { place, open } of places) {
      for (const label of ["short", "long"] as const) {
        const marks = await open(label);
        await expect(marks).toContainText(label === "short" ? short.label : longLabel);
        shown.push({ place, width, label, ...(await laidOut(page, marks)) });
      }
    }
  }
  const row = (place: string, width: number, label: "short" | "long", broken: boolean) => ({
    place,
    width,
    label,
    broken,
    sideways: false,
  });
  expect(shown).toEqual([
    row("the heading of its page", 360, "short", false),
    row("the heading of its page", 360, "long", true),
    row("the chain of its person", 360, "short", false),
    row("the chain of its person", 360, "long", true),
    row("a row of a report by operator", 360, "short", false),
    row("a row of a report by operator", 360, "long", false),
    // 0.9.25: the cell broke a short label here, and a long one, where a table breaks none
    // (P-374).
    row("the cell of a user's operators", 360, "short", false),
    row("the cell of a user's operators", 360, "long", false),
    row("the heading of its page", 1280, "short", false),
    row("the heading of its page", 1280, "long", false),
    row("the chain of its person", 1280, "short", false),
    row("the chain of its person", 1280, "long", false),
    row("a row of a report by operator", 1280, "short", false),
    row("a row of a report by operator", 1280, "long", false),
    row("the cell of a user's operators", 1280, "short", false),
    // 0.9.25: the cell broke a long label in a wide window, where the heading and the chain
    // do not (P-374).
    row("the cell of a user's operators", 1280, "long", false),
  ]);

  // 0.9.25, round 4: the person behind a label, a name of one word wider than its line, is
  // not broken in a table either, as the label is not: the table scrolls in its own box.
  // The Scoreboard's table of operators, with the most columns beside it, broke it. Its
  // filter keeps the one item of that label, so no wider label widens the column.
  const people: Array<{ width: number; broken: boolean; sideways: boolean }> = [];
  const filter = `hostname:prefix:${suffix}-c`;
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const counted = listed(page, "/reports/summary", "by=operator", suffix);
    await page.goto(`./reports/scoreboard?${new URLSearchParams({ filter }).toString()}`);
    await counted;
    const marks = page
      .getByTestId("score-operators")
      .locator(`tbody tr[data-operator="${named.hid}"] th .operator-mark`);
    await expect(marks).toContainText(longName);
    people.push({ width, ...(await laidOut(page, marks, ".operator-person")) });
  }
  expect(people).toEqual([
    { width: 360, broken: false, sideways: false },
    { width: 1280, broken: false, sideways: false },
  ]);
  await expectClean(page, seen);
});
