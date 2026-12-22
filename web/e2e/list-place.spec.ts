// The browser scenarios of release 0.9.27 of a list that keeps its place (P-203), where the
// moment matters: the grid says that a scroll has ended once the page has gone, the rows are
// laid out long after they came, and the person scrolls before they are.
//
// The file keeps the rules of support.ts: an Admin of its own, its mark in every name, and the
// list filtered down to its own items.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { queried } from "./answers";
import { make, session } from "./referenceSteps";
import { type Account, expectClean, mark, signIn, test, watch } from "./support";

const id = mark("list-place");
const host = (name: string) => `${id}-${name}`;
const BACK = "Back where the list was left. The row opened last is marked.";

let made = false;

/** Sixty items of the file's own, for a list longer than its window. */
async function items(request: APIRequestContext, account: Account): Promise<void> {
  if (made) return;
  const headers = await session(request, account);
  for (let at = 0; at < 60; at += 1) {
    await make(request, headers, "/items", {
      hostname: host(`row-${String(at).padStart(2, "0")}`),
    });
  }
  made = true;
}

/** The part of the grid whose rows scroll. */
const rowsOf = (page: Page): Locator => page.getByTestId("grid-items").locator(".ag-grid-viewport");

const scrolled = (page: Page): Promise<number> =>
  rowsOf(page).evaluate((rows) => Math.round(rows.scrollTop));

/**
 * Whether a row is within the window of the grid. Not whether it is on the screen: the banner
 * of the renewals, which the contracts of another file may show, puts the grid lower on the
 * page, and the row under the edge of the screen.
 */
const inGridWindow = (row: Locator): Promise<boolean> =>
  row.evaluate((element) => {
    const rows = element.closest(".ag-grid-viewport")?.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    return rows !== undefined && own.top >= rows.top && own.bottom <= rows.bottom;
  });

/** The list of the file's items, scrolled down to row 40. Returns that row. */
async function listAtRow40(page: Page): Promise<Locator> {
  await page.goto("./items");
  await page.getByLabel("Filter", { exact: true }).fill(`hostname:prefix:${host("row-")}`);
  const filtered = queried(page, "/items/query", host("row-"));
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await filtered;
  await expect(page.getByText("60 items", { exact: true })).toBeVisible();
  const grid = page.getByTestId("grid-items");
  await expect(grid.locator(".ag-row[row-index='0']")).toBeVisible();
  await rowsOf(page).evaluate((rows) => {
    rows.scrollTop = 1000;
  });
  const row = grid.locator(".ag-row[row-index='40']");
  await expect(row).toBeVisible();
  return row;
}

/** Open the item of a row by its link, and wait for its page. */
async function openRow(page: Page, row: Locator): Promise<void> {
  const link = row.locator('[col-id="name"] a');
  const name = (await link.textContent()) ?? "";
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

/** Go back to the list by the browser's Back, and wait for its rows to be answered. */
async function back(page: Page): Promise<void> {
  const listed = queried(page, "/items/query", host("row-"));
  await page.goBack();
  expect((await listed).status()).toBe(200);
  // The page has the rows once it says how many there are.
  await expect(page.getByTestId("grid-total")).toHaveText("60 items");
}

/**
 * Hold the layout of the page by a rule of style, as on a page that is slow to draw. Returns
 * what lets it go. The page's content security policy allows a sheet made by a script.
 */
async function holdLayout(page: Page, rule: string): Promise<() => Promise<void>> {
  await page.evaluate((rule) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rule);
    document.adoptedStyleSheets = [sheet];
  }, rule);
  return () =>
    page.evaluate(() => {
      document.adoptedStyleSheets = [];
    });
}

// The cause of a scenario that failed on a busy host, with the grid at its top: the grid says
// that a scroll has ended 150 ms after it. Where the row was opened within that time, the page
// had gone by then and the grid was not yet taken apart: the top was kept in place of where
// the list was left.
test("a list left as its scroll ends is gone back to where it was left, though the grid says so once the page has gone", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await items(request, account);
  // What waits 150 ms, as the end of a scroll does, is told at once when the grid goes from
  // the page: the moment that a busy host gives it.
  await page.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    const never = window.clearTimeout.bind(window);
    const waiting = new Map<number, () => void>();
    window.setTimeout = ((run: () => void, wait?: number, ...rest: unknown[]) => {
      if (wait !== 150) return later(run, wait, ...rest);
      const timer = later(() => {
        waiting.delete(timer);
        run();
      }, wait);
      waiting.set(timer, run);
      return timer;
    }) as typeof window.setTimeout;
    window.clearTimeout = (timer) => {
      waiting.delete(Number(timer));
      never(timer);
    };
    let there = false;
    new MutationObserver(() => {
      const now = document.querySelector(".ag-grid-viewport") !== null;
      if (there && !now) {
        for (const [timer, run] of [...waiting]) {
          waiting.delete(timer);
          never(timer);
          (window as unknown as { told: number }).told += 1;
          run();
        }
      }
      there = now;
    }).observe(document, { childList: true, subtree: true });
    (window as unknown as { told: number }).told = 0;
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  const row = await listAtRow40(page);
  const opened = page
    .getByTestId("grid-items")
    .locator(`[row-id="${await row.getAttribute("row-id")}"]`);
  // Scrolled a little, and the row opened at once, before the scroll is said to have ended.
  const name = (await row.locator('[col-id="name"] a').textContent()) ?? "";
  await rowsOf(page).evaluate(async (rows) => {
    rows.scrollTop = 1010;
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    rows.querySelector<HTMLElement>('.ag-row[row-index="40"] [col-id="name"] a')?.click();
  });
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { told: number }).told),
    "the grid says that the scroll has ended once it is off the page",
  ).toBeGreaterThan(0);

  await back(page);
  await expect(page.getByTestId("grid-cell-note")).toHaveText(BACK);
  expect(await scrolled(page)).toBe(1010);
  await expect(opened).toHaveClass(/row-opened/);
  await expect.poll(() => inGridWindow(opened)).toBe(true);
  await expectClean(page, seen);
});

test("a list gone back to takes its place once its rows are laid out, however long after they came, and at the last row there is where it is shorter", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await items(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const row = await listAtRow40(page);
  await openRow(page, row);

  // The rows come while the grid has no height.
  let letGo = await holdLayout(page, ".ag-grid-viewport { display: none }");
  await back(page);
  await expect(page.getByTestId("grid-cell-note")).toHaveText("");
  await letGo();
  await expect(page.getByTestId("grid-cell-note")).toHaveText(BACK);
  expect(await scrolled(page)).toBe(1000);

  // The rows come while there is room for a few of them.
  await openRow(page, row);
  letGo = await holdLayout(
    page,
    ".ag-grid-scrollable-area { max-height: 600px; overflow: hidden }",
  );
  await back(page);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
  await expect(page.getByTestId("grid-cell-note")).toHaveText("");
  await letGo();
  await expect(page.getByTestId("grid-cell-note")).toHaveText(BACK);
  expect(await scrolled(page)).toBe(1000);

  // In a taller window the last row is reached before the place is: the list is at its end.
  const last = await rowsOf(page).evaluate((rows) => rows.scrollHeight - rows.clientHeight);
  await rowsOf(page).evaluate((rows, last) => {
    rows.scrollTop = last;
  }, last);
  await expect.poll(() => scrolled(page)).toBe(last);
  await openRow(page, page.getByTestId("grid-items").locator(".ag-row[row-index='55']"));
  await page.setViewportSize({ width: 1280, height: 1000 });
  await back(page);
  await expect(page.getByTestId("grid-cell-note")).toHaveText(BACK);
  const end = await rowsOf(page).evaluate((rows) => rows.scrollHeight - rows.clientHeight);
  expect(end).toBeLessThan(last);
  expect(await scrolled(page)).toBe(end);
  await expectClean(page, seen);
});

test("a list gone back to stays where the person scrolled it before its rows were all laid out", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await items(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const row = await listAtRow40(page);
  await openRow(page, row);
  const letGo = await holdLayout(
    page,
    ".ag-grid-scrollable-area { max-height: 600px; overflow: hidden }",
  );
  await back(page);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
  await rowsOf(page).hover();
  await page.mouse.wheel(0, -40);
  const short = await rowsOf(page).evaluate((rows) => rows.scrollHeight - rows.clientHeight);
  await expect.poll(() => scrolled(page)).toBeLessThan(short);
  const at = await scrolled(page);
  await letGo();
  // Its rows are laid out to the last, and drawn.
  await expect.poll(() => rowsOf(page).evaluate((rows) => rows.scrollHeight)).toBeGreaterThan(1500);
  await page.evaluate(
    () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
  );
  expect(await scrolled(page)).toBe(at);
  await expect(page.getByTestId("grid-cell-note")).toHaveText("");
  await expectClean(page, seen);
});
