// The browser scenarios of a form of details while its save is answered and the page reads
// the record again, release 0.9.23 (P-360):
//
//   The form stays on the page, and where it stands in the window while the lists above it
//   are read again, whether Enter is pressed in a field, Space on Save, or Save by a
//   pointer; whoever scrolls meanwhile is not brought back. What is typed while a save is
//   under way is kept, letter for letter, in a field that searches and in a date too, is
//   said to be unsaved, and goes with the next save, also where the save is refused or
//   stale. Save pressed again while one is under way saves again once that is answered, and
//   not where it was refused; pressed twice on the same it saves once. A second save before
//   the page has read the first says nothing of somebody else, and shows its refusal. A
//   save under way says Saving…, late. The keyboard is kept where the form changes with the
//   save: a person's email on the page of an operator and of a user, a stack made a
//   cluster. An item chosen alone, or a stack, leaves it on Choose another. After a save
//   the form offers an owner that was made meanwhile.
//
// Each waits for what it needs, and for no time: it holds whatever the server takes.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and every
// record has its mark in its name. Each scenario makes what it needs.

import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { answer } from "./answers";
import { expectKeyboardOn, open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

const suffix = mark("keyboard-save");
/** Enough rows above a form to fill the window more than once. */
const ROWS = 25;

/** Where a form or a field stands in the window, from its top. */
function top(of: Locator): Promise<number> {
  return of.evaluate((node) => Math.round(node.getBoundingClientRect().top));
}

/** Press a control where it stands: a click of Playwright's own may scroll the page first. */
async function point(of: Locator): Promise<void> {
  const { x, y, width, height } = (await of.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await of.page().mouse.click(x + width / 2, y + height / 2);
}

/** Hold the page's requests of one method to a path, until they are let go. */
async function hold(page: Page, method: string, path: string | RegExp): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(path, async (route) => {
    if (route.request().method() === method) await held;
    await route.fallback();
  });
  return letGo;
}

/** What each save of a record sent, as it is sent. */
function saves(page: Page, path: string): Array<Record<string, unknown>> {
  const sent: Array<Record<string, unknown>> = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname.endsWith(path)) {
      sent.push(request.postDataJSON());
    }
  });
  return sent;
}

/** Answer the next save of a record in this way, and no other. */
async function answerOne(page: Page, path: string, how: (route: Route) => Promise<void>) {
  let done = false;
  await page.route(path, (route) => {
    if (done || route.request().method() !== "PATCH") return route.fallback();
    done = true;
    return how(route);
  });
}

/** The server refuses a save for its asset tag. */
const refuse = (route: Route) =>
  route.fulfill({
    status: 422,
    contentType: "application/problem+json",
    json: {
      type: "about:blank",
      title: "Invalid input",
      status: 422,
      detail: "the request is not well formed",
      errors: [{ field: "asset_tag", message: "another item has it" }],
    },
  });

/** An item of this file's own, and where its page is. */
async function anItem(request: APIRequestContext, headers: Headers, part: string) {
  const { hid } = await make(request, headers, "/items", { hostname: `${suffix}-${part}` });
  return { hid, page: `./items/${hid}`, api: `**/api/v1/items/${hid}` };
}

type Place = { at: string; field: string };

/** The records whose forms have a long list above them: their pages, and a field of text. */
const LONG: ReadonlyArray<{
  what: string;
  make: (request: APIRequestContext, headers: Headers, id: string) => Promise<Place[]>;
}> = [
  {
    what: "a purchase request with lines",
    make: async (request, headers, id) => {
      const vendor = await make(request, headers, "/vendors", { name: `${id} Maker` });
      const model = await make(request, headers, "/catalog-entries", {
        vendor_hid: vendor.hid,
        pid: `PID-${id}`,
      });
      const bought = await make(request, headers, "/purchase-requests", { reference: id });
      for (let line = 0; line < ROWS; line += 1) {
        await make(request, headers, `/purchase-requests/${bought.hid}/lines`, {
          catalog_entry_hid: model.hid,
          quantity: 1,
        });
      }
      return [{ at: `./purchases/${bought.hid}`, field: "reference" }];
    },
  },
  {
    what: "a region, a site and a location with circuits",
    make: async (request, headers, id) => {
      const top = await make(request, headers, "/regions", { name: `Region ${id}` });
      const site = await make(request, headers, "/sites", {
        name: `Site ${id}`,
        region_hid: top.hid,
      });
      const room = await make(request, headers, "/locations", {
        name: `Room ${id}`,
        site_hid: site.hid,
      });
      for (let line = 0; line < ROWS; line += 1) {
        await make(request, headers, "/circuits", {
          name: `${id} ${line + 1}`,
          a_location_hid: room.hid,
          z_note: "carrier network",
        });
      }
      return [
        { at: `./geography/region/${top.hid}`, field: "name" },
        { at: `./geography/site/${site.hid}`, field: "name" },
        { at: `./geography/location/${room.hid}`, field: "name" },
      ];
    },
  },
];

for (const { what, make: made } of LONG) {
  test(`the form of ${what} stays where it stands in the window after a save`, async ({
    page,
    account,
    request,
  }) => {
    test.setTimeout(240_000);
    const id = `${suffix}-${what.slice(2, 4)}`;
    const places = await made(request, await session(request, account), id);
    const { seen, settled } = await open(page, account);
    for (const size of [
      { width: 1280, height: 800 },
      { width: 360, height: 700 },
    ]) {
      await page.setViewportSize(size);
      for (const { at, field } of places) {
        await page.goto(at);
        const form = region(page, "Details").locator("form");
        const box = form.locator(`[name="${field}"]`);
        const save = form.getByRole("button", { name: "Save", exact: true });
        for (const by of ["Enter", "Space", "a pointer"]) {
          await settled();
          await box.focus();
          await page.keyboard.press("End");
          await page.keyboard.type("q");
          if (by === "Space") await save.focus();
          const stood = await top(box);
          if (by === "a pointer") {
            // From Save back to the field, to type on.
            await point(save);
            await point(box);
          } else await page.keyboard.press(by);
          await settled();
          await expect(page.locator(".alert-ok").first()).toBeVisible();
          const stands = await top(box);
          expect
            .soft(Math.abs(stands - stood), `${at} ${size.width} ${by}: ${stood} -> ${stands}`)
            .toBeLessThanOrEqual(2);
          if (by === "Space") await expectKeyboardOn(page, settled, form.locator(".form-foot"));
          else await expectKeyboardOn(page, settled, box);
        }
      }
    }
    await expectClean(page, seen);
  });
}

test("whoever scrolls up after a save, while the page reads its lists again, is not brought back", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const [bought] = LONG;
  const headers = await session(request, account);
  const [place] = (await bought?.make(request, headers, `${suffix}-up`)) ?? [];
  const { seen, settled } = await open(page, account);
  await page.goto(place?.at ?? "");
  const box = region(page, "Details").locator('[name="reference"]');
  for (const by of ["the wheel", "the scroll bar"]) {
    await settled();
    await box.focus();
    await page.keyboard.press("End");
    await page.keyboard.type("w");
    const letGo = await hold(page, "GET", /\/api\/v1\/purchase-requests\b/);
    await page.keyboard.press("Enter");
    await expect(page.locator(".alert-ok").first()).toBeVisible();
    await page.mouse.move(400, 300);
    if (by === "the wheel") await page.mouse.wheel(0, -20_000);
    else await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    letGo();
    await settled();
    expect(await page.evaluate(() => window.scrollY), `${by}: the window is at its top`).toBe(0);
    await expect(box).toBeFocused();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expectClean(page, seen);
});

/** The page of an item, once it has come, and something in its Asset tag to be saved. */
async function tagged(page: Page, settled: () => Promise<void>, at: string, tag: string) {
  await page.goto(at);
  await settled();
  const form = region(page, "Details").locator("form");
  const box = form.locator('[name="asset_tag"]');
  await box.fill(tag);
  return { form, box, save: form.getByRole("button", { name: "Save", exact: true }) };
}

const LETTERS = "abcdefghij";

/** An item as it is stored now. */
async function stored(request: APIRequestContext, headers: Headers, hid: string) {
  const answered = await request.get(`./api/v1/items/${hid}`, { headers });
  return (await answered.json()) as { row_version: number };
}

test("what is typed while a save is under way is kept whole, said to be unsaved, and goes with the next save", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await anItem(request, headers, "typed");
  const { seen, settled } = await open(page, account);
  const { form, box, save } = await tagged(page, settled, item.page, `AT-${suffix}`);
  const sent = saves(page, `/items/${item.hid}`);
  const answered = await hold(page, "PATCH", item.api);
  const readAgain = await hold(page, "GET", item.api);
  await box.focus();
  await page.keyboard.press("End");
  // Enter twice on the same saves it once.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(form.getByText("Saving…")).toBeVisible();
  await expect(save).toBeDisabled();
  await page.keyboard.type(LETTERS.slice(0, 4));
  await expect(save).toBeEnabled();
  answered();
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await expect(form.getByText("Saving…")).toHaveCount(0);
  await page.keyboard.type(LETTERS.slice(4, 7));
  readAgain();
  await settled();
  await page.keyboard.type(LETTERS.slice(7));
  await expectKeyboardOn(page, settled, box);
  await expect(box).toHaveValue(`AT-${suffix}${LETTERS}`);
  await expect(save).toBeEnabled();
  await expect(page.getByText("Changed meanwhile")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await settled();
  expect(sent.map((one) => one.asset_tag)).toEqual([`AT-${suffix}`, `AT-${suffix}${LETTERS}`]);
  await expect(save).toBeDisabled();
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("what is typed while a save that is refused, or stale, is under way is kept, where it is typed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await anItem(request, headers, "refused");
  await make(request, headers, "/items", {
    hostname: `${suffix}-taken`,
    asset_tag: `TAKEN-${suffix}`,
  });
  const { seen, settled } = await open(page, account);
  const { form, box } = await tagged(page, settled, item.page, `TAKEN-${suffix}`);
  const name = form.locator('[name="name"]');
  let letGo = await hold(page, "PATCH", item.api);
  // Refused for the asset tag, which another item has, while the name is typed.
  await press(box);
  await page.keyboard.press("Tab");
  await page.keyboard.type("abcde");
  letGo();
  await expect(form.locator(".field-error, .alert-error").first()).toBeVisible();
  await page.keyboard.type("fghij");
  await expectKeyboardOn(page, settled, name);
  await expect(name).toHaveValue(LETTERS);
  await expect(box).toHaveValue(`TAKEN-${suffix}`);
  await page.unrouteAll({ behavior: "wait" });

  // Stale: somebody else changed the item meanwhile.
  await box.fill("");
  const read = await stored(request, headers, item.hid);
  const theirs = { row_version: read.row_version, comments: "Moved to the west room" };
  await request.patch(`./api/v1/items/${item.hid}`, { headers, data: theirs });
  letGo = await hold(page, "PATCH", item.api);
  await name.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("klm");
  letGo();
  await expect(form.getByText("This record has changed.")).toBeVisible();
  await page.keyboard.type("nop");
  await expectKeyboardOn(page, settled, name);
  await expect(name).toHaveValue(`${LETTERS}klmnop`);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

test("a save that is refused while nobody types puts the keyboard where the refusal is", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await anItem(request, headers, "stale");
  await make(request, headers, "/items", {
    hostname: `${suffix}-held`,
    asset_tag: `HELD-${suffix}`,
  });
  const { seen, settled } = await open(page, account);
  const { form, box, save } = await tagged(page, settled, item.page, `HELD-${suffix}`);
  // At a field: the field has it, from another field and from the button.
  await press(form.locator('[name="name"]'));
  await expectKeyboardOn(page, settled, box);
  await press(save, "Space");
  await expectKeyboardOn(page, settled, box);
  // At none: Reload has it.
  await box.fill(`FREE-${suffix}`);
  const read = await stored(request, headers, item.hid);
  await request.patch(`./api/v1/items/${item.hid}`, {
    headers,
    data: { row_version: read.row_version, comments: "Moved to the west room" },
  });
  const reload = form.getByRole("button", { name: "Reload" });
  await press(box);
  await expectKeyboardOn(page, settled, reload);
  await press(save, "Space");
  await expectKeyboardOn(page, settled, reload);
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 PATCH", "409 PATCH"]);
});

test("Save pressed again while a save is under way saves again once it is answered, and not where it was refused", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  for (const refused of [false, true]) {
    const item = await anItem(request, headers, refused ? "again-refused" : "again");
    const tag = `AG-${suffix}-${refused}`;
    const { form, box, save } = await tagged(page, settled, item.page, tag);
    const sent = saves(page, `/items/${item.hid}`);
    if (refused) await answerOne(page, item.api, refuse);
    const letGo = await hold(page, "PATCH", item.api);
    await press(box);
    await page.keyboard.press("Tab");
    const name = form.locator('[name="name"]');
    await page.keyboard.type(LETTERS);
    await page.keyboard.press("Enter");
    // Asked for, and under way with the first: what is typed after it is not.
    await expect(save).toBeDisabled();
    await page.keyboard.press("End");
    await page.keyboard.type("k");
    await expect(save).toBeEnabled();
    expect(sent).toHaveLength(1);
    letGo();
    await expectKeyboardOn(page, settled, name);
    await expect(name).toHaveValue(`${LETTERS}k`);
    await expect(save).toBeEnabled();
    if (refused) {
      expect(sent).toEqual([{ row_version: 1, asset_tag: tag }]);
      await expect(form.getByText("another item has it")).toBeVisible();
      await expect(page.getByText("The item was saved.")).toHaveCount(0);
    } else {
      expect(sent).toEqual([
        { row_version: 1, asset_tag: tag },
        { row_version: 2, name: LETTERS },
      ]);
      await expect(page.getByText("The item was saved.")).toBeVisible();
    }
    await page.unrouteAll({ behavior: "wait" });
  }
  await expectClean(page, seen, ["422 PATCH"]);
});

for (const how of ["taken", "refused", "not answered"] as const) {
  test(`a second save that is ${how} before the page has read the first says what came of it`, async ({
    page,
    account,
    request,
  }) => {
    test.setTimeout(120_000);
    const headers = await session(request, account);
    const item = await anItem(request, headers, `twice-${how.slice(0, 1)}`);
    const { seen, settled } = await open(page, account);
    const tag = `TW-${suffix}-${how.slice(0, 1)}`;
    const { form, box, save } = await tagged(page, settled, item.page, tag);
    const sent = saves(page, `/items/${item.hid}`);
    const readAgain = await hold(page, "GET", item.api);
    await box.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(page.getByText("The item was saved.")).toBeVisible();
    await page.keyboard.type("2");
    if (how === "refused") await answerOne(page, item.api, refuse);
    if (how === "not answered") {
      await answerOne(page, item.api, (route) => route.abort("connectionrefused"));
    }
    const saveAgain = await hold(page, "PATCH", item.api);
    await page.keyboard.press("Enter");
    // The page has read the first save, with the second under way.
    const first = answer(page, "GET", `/items/${item.hid}`);
    readAgain();
    await (await first).finished();
    await page.keyboard.type("3");
    await page.keyboard.press("Enter");
    saveAgain();
    // A refusal that is of no field leaves it on Save.
    await expectKeyboardOn(page, settled, how === "not answered" ? save : box);
    await expect(box).toHaveValue(`${tag}23`);
    await expect(page.getByText("Changed meanwhile")).toHaveCount(0);
    const refusal = form.locator(".alert-error");
    if (how === "taken") {
      await expect(refusal).toHaveCount(0);
      expect(sent.map((one) => one.row_version)).toEqual([1, 2, 3]);
    } else {
      await expect(refusal).toBeVisible();
      await expect(page.getByText("The item was saved.")).toHaveCount(0);
      expect(sent.map((one) => one.row_version)).toEqual([1, 2]);
      await press(box);
      await settled();
    }
    await expect(save).toBeDisabled();
    expect(await stored(request, headers, item.hid)).toMatchObject({ asset_tag: `${tag}23` });
    await page.unrouteAll({ behavior: "wait" });
    seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_REFUSED/.test(line));
    await expectClean(page, seen, how === "refused" ? ["422 PATCH"] : []);
  });
}

test("what is typed in a field that searches, and a date, stay across a save and the reading after it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  for (const { name, typed, holds } of [
    { name: "location_hid", typed: ["No ", "such ", "room"], holds: "No such room" },
    { name: "procured_on", typed: ["03", "15", "2026"], holds: "2026-03-15" },
  ]) {
    const item = await anItem(request, headers, name.slice(0, 4));
    const { form, box } = await tagged(page, settled, item.page, `SD-${suffix}-${name}`);
    const answered = await hold(page, "PATCH", item.api);
    const readAgain = await hold(page, "GET", item.api);
    await press(box);
    const field = form.locator(`[name="${name}"]`);
    await field.focus();
    const [before = "", between = "", after = ""] = typed;
    await page.keyboard.type(before);
    answered();
    await expect(page.getByText("The item was saved.")).toBeVisible();
    await page.keyboard.type(between);
    readAgain();
    await settled();
    await page.keyboard.type(after);
    await expect(field).toHaveValue(holds);
    await expectKeyboardOn(page, settled, field);
    await page.unrouteAll({ behavior: "wait" });
  }
  await expectClean(page, seen);
});

test("a person's email saved on the page of an operator and of a user leaves the keyboard in it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const person = { name: `Ada Example ${suffix}`, email: `ada.${suffix}@example.org` };
  const made = (await make(request, headers, "/users", {
    username: `e2e-${suffix}-ada`,
    role: "viewer",
    contact: person,
  })) as unknown as { user: { hid: string; contact: { hid: string } } };
  const operator = await make(request, headers, "/operators", {
    label: `${suffix}-ada`,
    contact_hid: made.user.contact.hid,
  });
  const { seen, settled } = await open(page, account);
  for (const at of [`./operators/${operator.hid}`, `./admin/users/${made.user.hid}`]) {
    await page.goto(at);
    await settled();
    const phone = page
      .locator("form", { has: page.getByRole("button", { name: "Save on the contact" }) })
      .locator('[name="phone"]');
    await phone.fill(at.includes("users") ? "+1 555 0100" : "+1 555 0101");
    const saved = answer(page, "PATCH", /\/contacts\//);
    await press(phone);
    expect((await saved).status()).toBe(200);
    await expectKeyboardOn(page, settled, phone);
  }

  // The reading after a save fails: the form, and what is typed in it, stay.
  const phone = page.locator('[name="phone2"]');
  await page.route(/\/api\/v1\/contacts\//, (route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 503 }) : route.fallback(),
  );
  await phone.fill("+1 555 0102");
  await press(phone);
  await page.keyboard.type("3");
  await expectKeyboardOn(page, settled, phone);
  await expect(phone).toHaveValue("+1 555 01023");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["503 GET"]);
});

test("a save that changes which fields the form has keeps the keyboard in its field, and one where a field becomes a list keeps the page", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const stack = await make(request, headers, "/device-groups", {
    name: `${suffix}-stack`,
    type: "stack",
  });
  const { hid: region_hid } = await make(request, headers, "/regions", { name: `Area ${suffix}` });
  // A country that the lists have no states of: its State is a box of text.
  const site = await make(request, headers, "/sites", {
    name: `Office ${suffix}`,
    region_hid,
    address1: "1 Example Road",
    city: "Example",
    country: "BM",
  });
  const { seen, settled } = await open(page, account);

  // A stack made a cluster has one field more, Managed as.
  await page.goto(`./groups/${stack.hid}`);
  await settled();
  const form = region(page, "Details").locator("form");
  await form.locator('[name="type"]').selectOption("cluster");
  await form.locator('[name="hostname"]').fill(`${suffix}-cluster`);
  await press(form.locator('[name="hostname"]'));
  await expect(page.getByText("The group was saved.")).toBeVisible();
  await expectKeyboardOn(page, settled, form.locator('[name="hostname"]'));

  // Somebody else moves the site to a country whose states are a list, as it is saved.
  const at = `./api/v1/sites/${site.hid}`;
  await page.goto(`./geography/site/${site.hid}`);
  await settled();
  const state = form.locator('[name="state"]');
  await state.fill("Pembroke");
  const letGo = await hold(page, "GET", `**/api/v1/sites/${site.hid}`);
  await press(state);
  await expect(page.getByText("The site was saved.")).toBeVisible();
  const now = (await (await request.get(at, { headers })).json()) as { row_version: number };
  const moved = await request.patch(at, {
    headers,
    data: { row_version: now.row_version, country: "US", state: null },
  });
  expect(moved.status(), await moved.text()).toBe(200);
  letGo();
  await expect(page.locator('select[name="state"]')).toBeVisible();
  await settled();
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("the one item or stack that a form takes leaves the keyboard on Choose another", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await anItem(request, headers, "one");
  const other = await anItem(request, headers, "other");
  await make(request, headers, "/device-groups", { name: `${suffix}-joined`, type: "stack" });
  expect(other.hid).not.toBe(item.hid);
  const { seen, settled } = await open(page, account);
  for (const { opens, box, typed } of [
    { opens: "Put in another item", box: "The item to put it in", typed: `${suffix}-other` },
    { opens: "Join a stack", box: "Stack", typed: `${suffix}-joined` },
    {
      opens: "Replace this item",
      box: "The item that takes its place",
      typed: `${suffix}-other`,
    },
  ]) {
    await page.goto(item.page);
    await press(page.getByRole("button", { name: opens, exact: true }));
    await page.getByLabel(box, { exact: true }).fill(typed);
    await press(
      page
        .getByRole("list", { name: / that match$/ })
        .getByRole("button", { name: new RegExp(`^${typed}`) }),
    );
    await expectKeyboardOn(page, settled, page.getByRole("button", { name: "Choose another" }));
  }
  await expectClean(page, seen);
});

test("after a save the form offers an owner and a tag made meanwhile, and stays on show", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `${suffix} Lists` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `LIST-${suffix}`,
  });
  const group = await make(request, headers, "/device-groups", {
    name: `${suffix}-lists`,
    type: "cluster",
  });
  const item = await anItem(request, headers, "lists");
  const { hid: region_hid } = await make(request, headers, "/regions", { name: `List ${suffix}` });
  const { hid: site_hid } = await make(request, headers, "/sites", {
    name: `List ${suffix}`,
    region_hid,
  });
  const { hid: a_location_hid } = await make(request, headers, "/locations", {
    name: `List ${suffix}`,
    site_hid,
  });
  const circuit = await make(request, headers, "/circuits", {
    name: `${suffix} lists`,
    a_location_hid,
    z_note: "carrier network",
  });
  const { seen, settled } = await open(page, account);
  for (const [made, { at, field, list }] of [
    { at: item.page, field: "asset_tag", list: "owner_hid" },
    { at: `./groups/${group.hid}`, field: "fqdn", list: "owner_hid" },
    { at: `./circuits/${circuit.hid}`, field: "billing_account", list: "owner_hid" },
    { at: `./catalog/${model.hid}`, field: "model_name", list: "vendor_hid" },
  ].entries()) {
    await page.goto(at);
    await settled();
    const form = region(page, "Details").locator("form");
    const name = `Made meanwhile ${suffix} ${field}`;
    // Named after no field: the tag is offered in the forms of every other file.
    const tag = `${suffix}-tag-${made}`;
    await (list === "vendor_hid"
      ? make(request, headers, "/vendors", { name })
      : make(request, headers, "/owners", { label: name }));
    await make(request, headers, "/tags", { label: tag });
    const box = form.locator(`[name="${field}"]`);
    await box.fill(`${suffix}-lists`);
    await press(box);
    await expect(form.locator(`[name="${list}"]`).locator("option", { hasText: name })).toHaveCount(
      1,
    );
    await expect(form.getByLabel(tag, { exact: true })).toBeVisible();
    await expectKeyboardOn(page, settled, box);
  }
  await expectClean(page, seen);
});
