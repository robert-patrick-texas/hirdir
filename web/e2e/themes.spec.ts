// The browser scenarios of the themes (P-395): a person chooses the theme of the pages in
// the menu beside Sign out, or on the sign-in page. The choice applies at once. It is kept
// in this browser alone, under hirdir.theme: no cookie is set and nothing is sent to the
// server. It is on the page before anything is painted, after a reload, in another tab and
// once signed out. The menu works by the keyboard. Where storage is blocked, the choice
// lasts for the page. With none chosen, the page follows the device.
//
// How this file keeps to the rules of support.ts: it signs in as an Admin of its own and
// changes nothing on the server. A theme is this browser's alone, so no other file sees it.

import { expect, type Page } from "@playwright/test";
import { expectClean, signIn, test, watch } from "./support";

const KEY = "hirdir.theme";

/** The themes of the menu after Match system, as theme.js lists them: a new one is tried too. */
const listed = (page: Page) => page.evaluate(() => window.theme.list.slice(1));

/** The button of the menu, which says what is chosen. */
const button = (page: Page) => page.getByRole("button", { name: /^Theme: / });

/** The menu, once it is open. */
const menu = (page: Page) => page.getByRole("menu", { name: "Theme" });

const saved = (page: Page) => page.evaluate((key) => window.localStorage.getItem(key), KEY);

async function choose(page: Page, theme: string): Promise<void> {
  await button(page).click();
  await menu(page).getByRole("menuitemradio", { name: theme, exact: true }).click();
  await expect(menu(page)).toHaveCount(0);
}

/** The theme on the page, by its id or "none", with what the browser draws of it. */
function look(page: Page): Promise<{ theme: string; scheme: string; ground: string }> {
  return page.evaluate(() => ({
    theme: document.documentElement.dataset.theme ?? "none",
    scheme: getComputedStyle(document.documentElement).colorScheme,
    ground: getComputedStyle(document.body).backgroundColor,
  }));
}

test("a theme applies at once, is sent nowhere, and stays: a reload, another tab, signed out", async ({
  page,
  account,
  context,
}) => {
  const seen = await watch(context);
  // The theme on <html> as the body comes, before anything of the page can be painted.
  await context.addInitScript(() => {
    const watching = new MutationObserver(() => {
      if (!document.body) return;
      watching.disconnect();
      document.documentElement.dataset.asBodyCame =
        document.documentElement.dataset.theme ?? "none";
    });
    watching.observe(document, { childList: true, subtree: true });
  });
  const asBodyCame = () => page.evaluate(() => document.documentElement.dataset.asBodyCame);

  // On the sign-in page: Match system first, and then each theme.
  await page.goto("./");
  await expect(button(page)).toHaveAccessibleName("Theme: Match system");
  expect(await asBodyCame()).toBe("none");
  expect(await saved(page)).toBeNull();
  const themes = await listed(page);
  await button(page).click();
  await expect(menu(page).getByRole("menuitemradio")).toHaveText([
    "Match system",
    ...themes.map(({ label }) => label),
  ]);
  await expect(menu(page).getByRole("menuitemradio", { checked: true })).toHaveText("Match system");
  await button(page).click();
  await expect(menu(page)).toHaveCount(0);

  // Nothing is asked of the server for a choice but the pictures of the theme's backdrop.
  await page.waitForLoadState("networkidle");
  const sent: string[] = [];
  page.on("request", (request) => {
    if (!/\/themes\/[\w-]+\.svg$/.test(request.url())) sent.push(request.url());
  });
  const grounds = new Set<string>();
  for (const { id, label, scheme } of themes) {
    await choose(page, label);
    await expect(button(page)).toHaveAccessibleName(`Theme: ${label}`);
    const now = await look(page);
    expect([now.theme, now.scheme]).toEqual([id, scheme]);
    expect(await saved(page)).toBe(id);
    grounds.add(now.ground);
  }
  expect(grounds.size, "each theme has a page colour of its own").toBe(themes.length);
  await choose(page, "Texas");
  await page.waitForLoadState("networkidle");
  expect(sent, "requests sent for a choice").toEqual([]);

  // Texas is there before the first paint of the page loaded again.
  const texas = await look(page);
  expect(texas.scheme).toBe("dark");
  await signIn(page, account);
  expect(await asBodyCame()).toBe("texas");
  expect(await look(page)).toEqual(texas);
  await expect(button(page)).toHaveAccessibleName("Theme: Texas");

  // Another tab opens in it, and follows a choice made here.
  const other = await context.newPage();
  await other.goto("./items");
  await expect(other.getByRole("heading", { level: 1, name: "Items" })).toBeVisible();
  expect(await look(other)).toEqual(texas);
  await choose(page, "Federal");
  await expect(button(other)).toHaveAccessibleName("Theme: Federal");
  expect((await look(other)).theme).toBe("federal");
  await other.close();

  // The theme is the browser's and not the account's: it stays when the session ends.
  await page.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to hirdir" })).toBeVisible();
  await expect(button(page)).toHaveAccessibleName("Theme: Federal");
  expect((await look(page)).theme).toBe("federal");
  expect(await saved(page)).toBe("federal");
  await expectClean(page, seen);
});

test("the menu works by the keyboard, from the button beside Sign out", async ({
  page,
  account,
  context,
}) => {
  const seen = await watch(context);
  await signIn(page, account);
  const item = (theme: string) =>
    menu(page).getByRole("menuitemradio", { name: theme, exact: true });
  const [oneBefore = "", last = ""] = (await listed(page)).slice(-2).map(({ label }) => label);

  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).focus();
  await page.keyboard.press("Tab");
  await expect(button(page)).toBeFocused();

  // An arrow opens it on what is chosen. The arrows go round, Home and End go to its ends.
  await page.keyboard.press("ArrowDown");
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  await expect(item("Match system")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item(last)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(item("Match system")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(last)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item(oneBefore)).toBeFocused();
  expect((await look(page)).theme, "nothing is chosen on the way").toBe("none");

  // Enter chooses, closes the menu and puts the keyboard back on its button.
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveAccessibleName(`Theme: ${oneBefore}`);
  const chosen = await look(page);
  expect(chosen.theme).not.toBe("none");

  // Escape closes it and chooses nothing.
  await page.keyboard.press("ArrowDown");
  await expect(item(oneBefore)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  expect(await look(page)).toEqual(chosen);
  await expectClean(page, seen);
});

test("with no theme chosen, or Match system, the page follows the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("./");
  await expect(button(page)).toHaveAccessibleName("Theme: Match system");
  const light = await look(page);
  expect(light.scheme).toBe("light");
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await look(page);
  expect(dark.scheme).toBe("dark");
  expect(dark.ground).not.toBe(light.ground);

  // A theme chosen stays as it is, whatever the device says.
  await choose(page, "Light");
  expect((await look(page)).ground).toBe(light.ground);
  await choose(page, "Match system");
  expect(await look(page)).toEqual(dark);
});

test("where storage is blocked, the choice lasts for the page", async ({
  page,
  account,
  context,
}) => {
  const seen = await watch(context);
  await context.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("storage is blocked", "SecurityError");
      },
    });
  });
  await page.goto("./");
  await choose(page, "Energy");
  await expect(button(page)).toHaveAccessibleName("Theme: Energy");

  // It lasts from page to page, as the session does.
  await page.getByLabel("Username").fill(account.username);
  await page.getByLabel("Access code").fill(account.accessCode);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Items", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Items" })).toBeVisible();
  await expect(button(page)).toHaveAccessibleName("Theme: Energy");
  expect((await look(page)).theme).toBe("energy");

  // Loaded again, the page has nothing to remember either by.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to hirdir" })).toBeVisible();
  await expect(button(page)).toHaveAccessibleName("Theme: Match system");
  expect((await look(page)).theme).toBe("none");
  await expectClean(page, seen);
});
