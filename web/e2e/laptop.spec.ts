// The browser scenarios of the room that the top of a page takes (P-398):
//
//   On a laptop of 1366 by 768 the window of the browser shows about 640 pixels. There the
//   title of every page of the menu bar, and of its menu under More, begins at 130 pixels at
//   the most, with the renewal alert on show; and at 1351 and at 1265 pixels wide nothing
//   scrolls sideways. Both in every theme, since one writes the pages in capitals. The page of
//   one record under a second row of links has its title there too.
//   In a narrow window, and at a zoom of 200%, which halves the pixels there are, everything
//   of the menu bar, of its menu and of the alert is still there and in the window.
//
// How this file keeps to the rules of support.ts: it signs in as an Admin of its own and
// changes nothing on the server. The alert is of the whole inventory, so this file writes the
// answer that brings it, for its own pages alone, with something on every list.

import { expect, type Page } from "@playwright/test";
import { main as menuBar, more, noSidewaysScroll, UNDER_MORE } from "./structure";
import { signIn, test } from "./support";

const HEIGHT = 640;
const WIDTHS = [1351, 1265];
/** Where the title of a page begins, at the most. */
const TITLE_AT = 130;

/** Every page is shown the alert, with contracts and agreements on each of its lists. */
async function withAlert(page: Page): Promise<void> {
  await page.route("**/api/v1/renewals/alert", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: {
        ...(await answer.json()),
        show: true,
        within_days: 90,
        lapsed: { section: "lapsed", count: 3, new: 2 },
        renewal_pending: { section: "renewal_pending", count: 12, new: 3 },
        overdue: 4,
        ending: { section: "ending", count: 28, new: 14 },
        agreements: { lapsed: 1, renewal_pending: 1, ending: 2 },
      },
    });
  });
}

const alert = (page: Page) => page.getByTestId("renewal-alert");

test("the title of every page of the menu begins at the top of a laptop's window, in every theme, and nothing scrolls sideways", async ({
  page,
  account,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1351, height: HEIGHT });
  await withAlert(page);
  await signIn(page, account);
  const themes = await page.evaluate(() => window.theme.list.slice(1).map(({ id }) => id));
  expect(themes.length).toBeGreaterThanOrEqual(7);

  await more(page).click();
  const pages = await menuBar(page)
    .getByRole("link")
    .evaluateAll((links) =>
      links.map((link) => ({
        name: link.textContent ?? "",
        href: (link as HTMLAnchorElement).href,
      })),
    );
  expect(pages.map(({ name }) => name)).toEqual(expect.arrayContaining(UNDER_MORE));

  for (const { name, href } of pages) {
    await page.goto(href);
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(alert(page)).toBeVisible();
    await page.waitForLoadState("networkidle");
    for (const theme of themes) {
      await page.evaluate((id) => window.theme.choose(id), theme);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT });
        const where = `${name}, ${theme}, ${width} pixels wide`;
        const at = await page.evaluate(() => {
          const box = (which: string) => document.querySelector(which)?.getBoundingClientRect();
          return {
            title: box("main h1")?.top ?? Number.NaN,
            bar: box("header.top")?.height ?? Number.NaN,
            alert: box("[data-testid=renewal-alert]")?.height ?? Number.NaN,
            past: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        });
        expect.soft(at.title, `${where}: where the title begins`).toBeLessThanOrEqual(TITLE_AT);
        expect.soft(at.bar, `${where}: the menu bar is one line`).toBeLessThan(50);
        expect.soft(at.alert, `${where}: the alert is one line`).toBeLessThan(40);
        expect.soft(at.past, `${where}: how far it scrolls sideways`).toBeLessThanOrEqual(0);
      }
    }
  }
});

test("on the page of one record under a second row of links, the title begins no lower", async ({
  page,
  account,
}) => {
  await page.setViewportSize({ width: 1351, height: HEIGHT });
  await withAlert(page);
  await signIn(page, account);
  // A record that is not there has the frame of its page all the same, and its title.
  for (const [path, title] of [
    ["contracts/none", "Contract"],
    ["circuits/none", "Circuit"],
    ["purchases/none", "Purchase request"],
    ["admin/groups/none", "Group"],
  ] as const) {
    await page.goto(`./${path}`);
    const heading = page.getByRole("heading", { level: 1, name: title });
    await expect(heading).toBeVisible();
    await expect(alert(page)).toBeVisible();
    await expect(page.locator(".crumbs")).toBeVisible();
    const box = await heading.boundingBox();
    expect(box?.y, `${path}: where the title begins`).toBeLessThanOrEqual(TITLE_AT);
  }
});

test("in a narrow window, and at a zoom of 200%, nothing of the menu bar and the alert is lost", async ({
  page,
  account,
}) => {
  await withAlert(page);
  await signIn(page, account);
  await expect(alert(page)).toBeVisible();
  const banner = page.getByRole("banner");
  // 675 by 320 is a window of 1351 by 640 at a zoom of 200%.
  for (const [width, height] of [
    [1240, HEIGHT],
    [675, 320],
    [360, HEIGHT],
  ] as const) {
    await page.setViewportSize({ width, height });
    await more(page).click();
    await noSidewaysScroll(page);
    for (const part of [
      page.getByTestId("brand"),
      ...(await menuBar(page).getByRole("link").all()),
      more(page),
      banner.getByRole("searchbox", { name: "Find an item" }),
      banner.getByRole("button", { name: "Find", exact: true }),
      page.getByTestId("health-mark"),
      page.locator(".who-name"),
      page.locator(".who-role"),
      banner.getByRole("button", { name: "Sign out" }),
      banner.getByRole("button", { name: /^Theme: / }),
      ...(await alert(page).getByRole("link").all()),
      alert(page).getByRole("button", { name: "Dismiss for today" }),
    ]) {
      const box = await part.boundingBox();
      const what = `${await part.textContent()}, ${width} pixels wide`;
      expect(box, `${what}: it is drawn`).not.toBeNull();
      expect(box?.x, `${what}: its left side`).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0), `${what}: its right side`).toBeLessThanOrEqual(
        width,
      );
    }
    await page.keyboard.press("Escape");
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  }
});
