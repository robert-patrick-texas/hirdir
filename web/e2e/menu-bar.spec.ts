// The browser scenario of the menu bar of 0.9.2 (P-167):
//
//   A page opened from the menu bar begins at its top, with the menu bar in view, and
//   focus is on its content, which is not scrolled up to the top of the window: Groups,
//   Addresses, Vendors, Owners, Contracts and Home, each taller than the window.
//   A page opened from a link far down another page begins at its top in the same way.
//
// And of 0.9.15 (P-301): every entry of the menu bar, read from the bar itself so that a
// new one is held too, opens its page at the top with the menu bar in view, the first
// time and again after the person has scrolled each page down and opened a row of each
// list from there. Until 0.9.14 a list put the window back where it had been when a row
// was opened from it (P-203), so that its entry in the menu bar opened it scrolled down,
// past the menu bar: the owner saw it on Contacts and Operators, which this file gives a
// row of its own each.
//
// And of the one line of the menu bar (P-398): the pages under More are links in groups, each
// role is shown its own, the button says which of them is on show, and the menu works by the
// keyboard. How much room the line takes is held by laptop.spec.ts.
//
// Until 0.9.1 focus moved to the content of a page by scrolling it to the top of the
// window, past the menu bar and the renewal alert above it, on every page taller than
// the window. The window here is shorter than each of those pages.
//
// How this file keeps to the rules of support.ts: it signs in as an Admin of its own,
// makes one contact, one operator and two accounts, under its mark, and changes nothing else, and
// reads only where the window is and what has focus, never what is in a list.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { session } from "./referenceSteps";
import { main as menuBar, menuLink, more, openFromMenu, UNDER_MORE } from "./structure";
import { type Account, createAccount, expectClean, mark, signIn, test, watch } from "./support";

test.use({ viewport: { width: 1280, height: 560 } });

const HOME = /^Welcome, /;

/** Where the window is scrolled to, in pixels from the top of the page. */
function scrolled(page: Page): Promise<number> {
  return page.evaluate(() => window.scrollY);
}

/**
 * The page that has just opened is at its top, with the whole menu bar in view and
 * focus on its content. It is taller than the window, or there would be nothing to see.
 */
async function opensAtItsTop(page: Page, heading: string | RegExp, moved = true) {
  const named = typeof heading === "string" ? heading : "Home";
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  // A grid has read its rows, and the first page its summary: each is as tall as it will be.
  if (heading === HOME) await expect(page.getByTestId("totals")).toBeVisible();
  else await expect(page.getByTestId("grid-total")).not.toBeEmpty();
  // Focus moves to the content of a page that is moved to, not of the first one shown.
  if (moved) await expect(page.locator("main")).toBeFocused();
  const taller = await page.evaluate(
    () => document.documentElement.scrollHeight > window.innerHeight + 100,
  );
  expect(taller, `${named} is taller than the window`).toBe(true);
  expect(await scrolled(page), `${named} opens at its top`).toBe(0);
  await expect(menuBar(page)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".brand")).toBeInViewport({ ratio: 1 });
}

test("a page opened from the menu bar begins at its top, with the menu bar in view", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const seen = await watch(page.context());
  await signIn(page, account);
  await opensAtItsTop(page, HOME, false);

  for (const [link, heading] of [
    ["Groups", "Groups"],
    ["Addresses", "Addresses"],
    ["Vendors", "Vendors"],
    ["Owners", "Owners"],
    ["Contracts", "Contracts"],
    ["Home", HOME],
  ] as const) {
    await openFromMenu(page, link);
    await opensAtItsTop(page, heading);
  }
  await expectClean(page, seen);
});

test("a page opened from a link far down another page begins at its top", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const seen = await watch(page.context());
  await signIn(page, account);
  const inventory = page.getByRole("region", { name: "Inventory", exact: true });

  for (const link of ["Vendors", "Contracts"]) {
    await page.goto("./");
    await expect(page.getByRole("heading", { level: 1, name: HOME })).toBeVisible();
    await expect(page.getByTestId("totals")).toBeVisible();
    // The link is far down the first page: the window is scrolled to it, past the menu bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const far = inventory.getByRole("link", { name: link, exact: true });
    await expect(far).toBeInViewport();
    expect(await scrolled(page), "the first page is scrolled down to the link").toBeGreaterThan(0);
    await expect(menuBar(page)).not.toBeInViewport();
    await far.click();
    await opensAtItsTop(page, link);
  }
  await expectClean(page, seen);
});

/** A contact and an operator behind it, so that Contacts and Operators have a row each. */
async function people(request: APIRequestContext, account: Account): Promise<void> {
  const headers = await session(request, account);
  const id = mark("menu-bar");
  const contact = await request.post("./api/v1/contacts", {
    headers,
    data: { name: `Menu Person ${id}`, email: `${id}@example.com` },
  });
  expect(contact.status(), await contact.text()).toBe(201);
  const { hid } = (await contact.json()) as { hid: string };
  const operator = await request.post("./api/v1/operators", {
    headers,
    data: { label: id, contact_hid: hid },
  });
  expect(operator.status(), await operator.text()).toBe(201);
}

/**
 * The page pressed has settled: its heading is shown, its list has read its first rows,
 * nothing more is being read, and the frames after the rows came are drawn, when a list
 * that went back to where it was left would have moved the window.
 */
async function settled(page: Page): Promise<void> {
  await expect(page.locator("main h1").first()).toBeVisible();
  // The page left can stay on the screen for a moment after the address changes. So
  // whether the page has a list, and whether the list shows its count, are read again
  // together, until the page has no list or its list shows a count.
  await expect
    .poll(
      async () => {
        if ((await page.locator("main .ag-root-wrapper").count()) === 0) return true;
        const [total = ""] = await page.getByTestId("grid-total").allTextContents();
        return total !== "";
      },
      { message: "the list of the page has read its first rows" },
    )
    .toBe(true);
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test("every entry of the menu bar opens its page at the top, again after each list was left from far down", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(300_000);
  await people(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  await settled(page);

  // Every entry of the menu bar, those under More too, and the two pages beside it reached
  // from the bar: the product name, Home, and the name of the person signed in, their Profile.
  await more(page).click();
  const entries = await menuBar(page).getByRole("link").allTextContents();
  expect(entries.length, "the menu bar has its entries").toBeGreaterThan(10);
  const pressed = async (entry: string) =>
    entry === "(product name)"
      ? page.getByTestId("brand")
      : entry === "(profile)"
        ? page.locator(".who-name")
        : menuLink(page, entry);
  const every = [...entries, "(product name)", "(profile)"];

  for (const round of ["first", "after each list was left from far down"]) {
    for (const entry of every) {
      // The person presses the entry from the top of the page they are on: it is there
      // that the menu bar is.
      await page.evaluate(() => window.scrollTo(0, 0));
      // The page pressed for, and not the one left, is the one read: its address first.
      const href = await (await pressed(entry)).getAttribute("href");
      expect(href, `${entry} is a link`).not.toBeNull();
      const target = new URL(href ?? "", page.url()).pathname;
      await (await pressed(entry)).click();
      // Admin goes on to the first of its own pages, beneath its address.
      const reached = (path: string) =>
        path === target || (!target.endsWith("/") && path.startsWith(`${target}/`));
      await expect
        .poll(() => reached(new URL(page.url()).pathname), {
          message: `${entry} opens its page`,
          timeout: 20_000,
        })
        .toBe(true);
      await settled(page);
      const where = `${entry}, ${round}`;
      expect(await scrolled(page), `${where}: the page opens at its top`).toBe(0);
      await expect(menuBar(page), `${where}: the menu bar is in view`).toBeInViewport({
        ratio: 1,
      });

      // The person's own: down to the foot of the page, and a row of its list opened
      // from there, which the list keeps its place for (P-203).
      if (round !== "first") continue;
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const link = page
        .locator(
          "main .ag-row[row-index='0'] a[href]" +
            ':not([href^="mailto:"]):not([href^="tel:"]):not([href^="http"])',
        )
        .first();
      if ((await link.count()) === 0 || (await scrolled(page)) === 0) continue;
      const before = page.url();
      await link.click();
      await expect(page).not.toHaveURL(before);
      await expect(page.locator("main h1").first()).toBeVisible();
    }
  }
  await expectClean(page, seen);
});

/** What the menu under More holds: the title of each group, and its pages. */
function groupsOf(page: Page): Promise<string[][]> {
  return menuBar(page)
    .locator(".more-pages > li")
    .evaluateAll((groups) =>
      groups.map((group) => [
        group.firstElementChild?.textContent ?? "",
        ...[...group.querySelectorAll("a")].map((link) => link.textContent ?? ""),
      ]),
    );
}

test("P-398: More holds the other pages in groups, says which of them is on show, and closes", async ({
  page,
  account,
}) => {
  const seen = await watch(page.context());
  await signIn(page, account);
  await expect(more(page)).toHaveAccessibleName("More");
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  await expect(more(page)).not.toHaveAttribute("aria-current");
  await expect(menuBar(page).getByRole("link")).toHaveText([
    "Home",
    "Items",
    "Circuits",
    "Geography",
    "Contacts",
    "Contracts",
    "Capacity",
    "Reports",
  ]);
  await more(page).click();
  await expect(more(page)).toHaveAttribute("aria-expanded", "true");
  expect(await groupsOf(page)).toEqual([
    ["Records", "Groups", "Addresses", "Catalog", "Vendors", "Operators", "Owners"],
    ["Buying", "Purchases"],
    ["Tools", "External systems", "Import", "Audit"],
    ["System", "Admin", "About"],
  ]);

  // A screen reader hears each list by the name of its group.
  for (const name of ["Records", "Buying", "Tools", "System"]) {
    await expect(menuBar(page).getByRole("list", { name, exact: true })).toBeVisible();
  }

  // The button closes what it opened, and so does a press anywhere else.
  const groups = menuBar(page).getByRole("link", { name: "Groups", exact: true });
  await expect(groups).toBeVisible();
  await more(page).click();
  await expect(groups).toHaveCount(0);
  await more(page).click();
  await expect(groups).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click({ position: { x: 5, y: 5 } });
  await expect(groups).toHaveCount(0);

  // On a page of the menu the button has its name and is marked, and its link too. A page
  // beneath it, and Networks beneath Addresses, count as that page.
  await openFromMenu(page, "Vendors");
  await expect(page.getByRole("heading", { level: 1, name: "Vendors" })).toBeVisible();
  await expect(groups).toHaveCount(0);
  await expect(more(page)).toHaveAccessibleName("More: Vendors");
  await expect(more(page)).toHaveAttribute("aria-current", "true");
  await expect(await menuLink(page, "Vendors")).toHaveAttribute("aria-current", "page");
  for (const [path, name] of [
    ["admin/tags", "More: Admin"],
    ["networks", "More: Addresses"],
    ["systems", "More: External systems"],
    ["circuit-groups", "More"],
    ["profile", "More"],
  ] as const) {
    await page.goto(`./${path}`);
    await expect(more(page), path).toHaveAccessibleName(name);
  }
  await expectClean(page, seen);
});

test("P-398: the menu under More works by the keyboard", async ({ page, account }) => {
  await signIn(page, account);
  const link = (name: string) => menuBar(page).getByRole("link", { name, exact: true });

  // Tab comes to the button after Reports. An arrow opens the menu on its first page.
  await link("Reports").focus();
  await page.keyboard.press("Tab");
  await expect(more(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(link("Groups")).toBeFocused();

  // Up and Down go round, Home and End to the ends, Left and Right to the group beside.
  await page.keyboard.press("ArrowUp");
  await expect(link("About")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(link("Addresses")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(link("Purchases")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(link("External systems")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(link("Groups")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(link("Admin")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(link("Groups")).toBeFocused();
  await page.keyboard.press("End");
  await expect(link("About")).toBeFocused();

  // Escape closes it and puts the keyboard back on the button.
  await page.keyboard.press("Escape");
  await expect(link("About")).toHaveCount(0);
  await expect(more(page)).toBeFocused();

  // Enter opens the menu, Tab goes into it and, after its last page, out of it.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(link("Groups")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("searchbox", { name: "Find an item" })).toBeFocused();
  await expect(link("About")).toHaveCount(0);

  // Enter on a page opens it, with the keyboard in its content, and the arrow then opens
  // the menu on the page on show.
  await more(page).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Addresses" })).toBeVisible();
  await expect(page.locator("main")).toBeFocused();
  await expect(link("Addresses")).toHaveCount(0);
  await more(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(link("Addresses")).toBeFocused();
  // The page on show, chosen again, leaves the keyboard on the button.
  await page.keyboard.press("Enter");
  await expect(more(page)).toBeFocused();

  // On Networks, which counts as Addresses, the arrow opens the menu on Addresses too.
  await page.goto("./networks");
  await expect(more(page)).toHaveAccessibleName("More: Addresses");
  await more(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(link("Addresses")).toBeFocused();
});

test("P-398: Escape closes the menu after a press on the title of a group, which takes the keyboard", async ({
  page,
  account,
}) => {
  await signIn(page, account);
  await more(page).click();
  const groups = menuBar(page).getByRole("link", { name: "Groups", exact: true });
  await menuBar(page).getByText("Records", { exact: true }).click();
  await expect(groups).toBeVisible();
  await expect(more(page)).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(groups).toHaveCount(0);
  await expect(more(page)).toBeFocused();
});

test("P-398: a person with View-only has every page, and one with Inventory", async ({
  browser,
  playwright,
}) => {
  const api = await playwright.request.newContext({
    baseURL: test.info().project.use.baseURL,
    ignoreHTTPSErrors: true,
  });
  for (const role of ["viewer", "inventory"]) {
    const person = await createAccount(api, `e2e-${mark("menu-bar")}-${role}`, role);
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, person);
    await more(page).click();
    const pages = (await groupsOf(page)).flatMap(([, ...names]) => names);
    expect(pages, role).toEqual(UNDER_MORE);
    await expect(menuBar(page).getByRole("link"), role).toHaveCount(8 + UNDER_MORE.length);
    await context.close();
  }
  await api.dispose();
});
