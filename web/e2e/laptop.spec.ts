// The browser scenarios of the room that the top of a page takes (P-398):
//
//   On a laptop of 1366 by 768 the window of the browser shows about 640 pixels. There the
//   title of every page of the menu bar, and of its menu under More, begins at 130 pixels at
//   the most, with the renewal alert on show; and at 1351 and at 1265 pixels wide nothing
//   scrolls sideways. Both in every theme, since one writes the pages in capitals. The page of
//   one record under a second row of links has its title there too.
//   In a narrow window, and at a zoom of 200%, which halves the pixels there are, everything
//   of the menu bar, of its menu and of the alert is still there and in the window.
//   The longest product name and the longest username there may be change none of this: on
//   the one line they are cut, and where the line wraps the product name is whole.
//
// The words are drawn in Liberation Sans, which is as wide as Arial: how much room they take
// is of the font, and that of the browsers' container is one that few people have.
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

/** The longest product name, 40 characters, and the longest username, 64. */
const LONG_NAME = "Example Regional Networks Equipment List";
const LONG_USER = `kim.${"lee-".repeat(15)}`;

/** Open a page, by its address, with its words as wide as in Arial. */
async function open(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  const wide = await page.evaluate(() => {
    const font = '"Liberation Sans", Arial, sans-serif';
    for (const name of ["--font-body", "--font-display"]) {
      document.documentElement.style.setProperty(name, font);
    }
    const pen = document.createElement("canvas").getContext("2d");
    if (!pen) return 0;
    pen.font = `100px ${font}`;
    return pen.measureText("mmmmmmmmmm").width;
  });
  expect(Math.round(wide), "ten letters m of Arial are 833 pixels wide at 100").toBe(833);
}

/** Every page has the name of the product, and of who is signed in, that are given. */
async function named(page: Page, product: string, username?: string): Promise<void> {
  const answers = async (path: string, change: object) =>
    page.route(`**/api/v1/${path}`, async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, json: { ...(await answer.json()), ...change } });
    });
  await answers("about", { product_name: product });
  if (username) await answers("auth/me", { username });
}

/** The top of the page as it is drawn: where each part of it is, in pixels. */
function top(page: Page) {
  return page.evaluate(() => {
    const box = (which: string) => document.querySelector(which)?.getBoundingClientRect();
    return {
      title: box("main h1")?.top ?? Number.NaN,
      bar: box("header.top")?.height ?? Number.NaN,
      alert: box("[data-testid=renewal-alert]")?.height ?? Number.NaN,
      past: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

/** Whether the name of the product is cut: its words are wider than what is on show of them. */
function nameCut(page: Page): Promise<boolean> {
  return page
    .getByTestId("brand")
    .evaluate((brand) =>
      [brand, ...brand.querySelectorAll("*")].some(
        (part) =>
          getComputedStyle(part).overflowX !== "visible" && part.scrollWidth > part.clientWidth,
      ),
    );
}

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

// An answer that is still being written as a test ends is no fault of it.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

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
    await open(page, href);
    await expect(alert(page)).toBeVisible();
    for (const theme of themes) {
      await page.evaluate((id) => window.theme.choose(id), theme);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT });
        const where = `${name}, ${theme}, ${width} pixels wide`;
        const at = await top(page);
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
    await open(page, `./${path}`);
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
  await open(page, "./");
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
    // A press by a finger needs 24 pixels.
    const dismiss = await alert(page).getByRole("button").boundingBox();
    expect(dismiss?.height, `Dismiss for today, ${width} pixels wide`).toBeGreaterThanOrEqual(24);
    await page.keyboard.press("Escape");
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  }
});

test("the longest product name and username leave the menu bar one line, and the title where it is", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  await withAlert(page);
  await signIn(page, account);
  await named(page, LONG_NAME, LONG_USER);
  const themes = await page.evaluate(() => window.theme.list.slice(1).map(({ id }) => id));
  const who = page.locator(".who-name");
  // External systems has the longest name of the pages under More.
  for (const path of ["./systems", "./"]) {
    await open(page, path);
    await expect(page.getByTestId("brand")).toHaveText(LONG_NAME);
    await expect(alert(page)).toBeVisible();
    for (const theme of themes) {
      await page.evaluate((id) => window.theme.choose(id), theme);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT });
        const where = `${path}, ${theme}, ${width} pixels wide`;
        const at = await top(page);
        expect.soft(at.title, `${where}: where the title begins`).toBeLessThanOrEqual(TITLE_AT);
        expect.soft(at.bar, `${where}: the menu bar is one line`).toBeLessThan(50);
        expect.soft(at.past, `${where}: how far it scrolls sideways`).toBeLessThanOrEqual(0);
        const name = await who.boundingBox();
        expect.soft(name?.height, `${where}: the username is one line`).toBeLessThan(20);
      }
    }
  }
  // The whole username is where it is pointed at, and on the page that it leads to.
  await expect(who).toHaveAttribute("title", new RegExp(LONG_USER));
  await who.click();
  await expect(page.getByTestId("profile-facts")).toContainText(LONG_USER);
});

test("a long product name is whole where the menu bar wraps, and by the keyboard and a finger where it is cut", async ({
  page,
  account,
  browser,
}) => {
  await signIn(page, account);
  await named(page, LONG_NAME);
  await open(page, "./systems");
  const brand = page.getByTestId("brand");
  await expect(brand).toHaveText(LONG_NAME);
  for (const width of [1240, 675, 360]) {
    await page.setViewportSize({ width, height: HEIGHT });
    expect(await nameCut(page), `the name is cut, ${width} pixels wide`).toBe(false);
    await noSidewaysScroll(page);
  }

  // On the one line it is cut, and shown whole over its neighbours while it has the keyboard.
  await page.setViewportSize({ width: 1265, height: HEIGHT });
  await page.evaluate(() => window.theme.choose("military"));
  expect(await nameCut(page), "the name is cut on the one line").toBe(true);
  const bar = (await top(page)).bar;
  await page.getByRole("button", { name: "Skip to content" }).focus();
  await page.keyboard.press("Tab");
  await expect(brand).toBeFocused();
  expect(await nameCut(page), "the name is cut with the keyboard on it").toBe(false);
  expect((await top(page)).bar, "the bar is as tall").toBe(bar);

  // A finger that presses it opens the first page, and the name stays whole there.
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1265, height: HEIGHT },
  });
  const touched = await context.newPage();
  await signIn(touched, account);
  await named(touched, LONG_NAME);
  await open(touched, "./systems");
  await expect(touched.getByTestId("brand")).toHaveText(LONG_NAME);
  await touched.evaluate(() => window.theme.choose("military"));
  expect(await nameCut(touched), "the name is cut before the press").toBe(true);
  await touched.getByTestId("brand").tap();
  await expect(touched.getByRole("heading", { level: 1, name: /^Welcome, / })).toBeVisible();
  expect(await nameCut(touched), "the name is cut after the press").toBe(false);
  await context.close();
});

test("Find an item shows what is typed in it, however little room the menu bar has", async ({
  page,
  account,
}) => {
  await signIn(page, account);
  await named(page, LONG_NAME, "kim.lee-of-example");
  await open(page, "./systems");
  await expect(page.getByTestId("brand")).toHaveText(LONG_NAME);
  await page.setViewportSize({ width: 1265, height: HEIGHT });
  await page.evaluate(() => window.theme.choose("military"));
  const bar = (await top(page)).bar;
  const box = page.getByRole("searchbox", { name: "Find an item" });
  const beside = await more(page).boundingBox();
  await box.click();
  await page.keyboard.type("serial_number:nope:1");
  const { shown, typed } = await box.evaluate((node: HTMLInputElement) => ({
    shown: node.clientWidth,
    typed: node.scrollWidth,
  }));
  expect(typed, "all that is typed is in view").toBeLessThanOrEqual(shown);
  // As wide as it was on a row of its own, before the one line.
  expect((await box.boundingBox())?.width).toBeGreaterThanOrEqual(240);
  // It lies over its neighbours, which stay where they are.
  expect(await more(page).boundingBox()).toEqual(beside);
  expect((await top(page)).bar).toBe(bar);
  await noSidewaysScroll(page);
  // Its button is still beside it, and Tab goes on to it.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Find", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("search").getByRole("alert")).toBeVisible();
});

test("the notice of a new version is a line as the alert is, and the title begins as high", async ({
  page,
  account,
}) => {
  await page.setViewportSize({ width: 1351, height: HEIGHT });
  await withAlert(page);
  await signIn(page, account);
  await page.route("**/api/v1/about", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: { ...(await answer.json()), version: "99.0.0", product_name: LONG_NAME },
    });
  });
  await open(page, "./vendors");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const notice = page.getByTestId("new-version");
  await expect(notice).toContainText(LONG_NAME);
  await expect(alert(page)).toBeVisible();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    const [one, other] = [await notice.boundingBox(), await alert(page).boundingBox()];
    expect([one?.x, one?.width], "it is as wide as the alert").toEqual([other?.x, other?.width]);
    expect(one?.height, "it is one line").toBeLessThan(40);
    expect((await top(page)).title, "where the title begins").toBeLessThanOrEqual(TITLE_AT);
  }
});

test("the menu under More opens at its button where the menu bar wraps", async ({
  page,
  account,
}) => {
  await signIn(page, account);
  await named(page, LONG_NAME);
  await open(page, "./systems");
  await expect(page.getByTestId("brand")).toHaveText(LONG_NAME);
  const menu = page.locator(".more-pages");
  for (const theme of ["military", "light"] as const) {
    await page.evaluate((id) => window.theme.choose(id), theme);
    for (const width of [1351, 900, 675, 360]) {
      await page.setViewportSize({ width, height: HEIGHT });
      await more(page).click();
      const [button, box] = [await more(page).boundingBox(), await menu.boundingBox()];
      if (!button || !box) throw new Error("the menu is not drawn");
      const where = `${theme}, ${width} pixels wide`;
      const middle = button.x + button.width / 2;
      expect(box.x, `${where}: the menu begins before the button`).toBeLessThan(middle);
      expect(box.x + box.width, `${where}: and ends after it`).toBeGreaterThan(middle);
      expect(box.x, `${where}: in the window`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${where}: in the window`).toBeLessThanOrEqual(width);
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
    }
  }
});
