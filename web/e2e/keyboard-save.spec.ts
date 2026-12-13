// The browser scenarios of a form of details while its save is answered and the page reads
// the record again, release 0.9.23 (P-360):
//
//   The form stays where it stands in the window while the lists above it are read again,
//   whether Enter is pressed in a field or Space on Save, and whoever scrolls meanwhile is
//   not held. What is typed while a save is under way is kept, letter for letter, is said
//   to be unsaved, and goes with the next save, also where the save is refused or stale;
//   Enter pressed twice saves once. The keyboard is kept where the form changes with the
//   save: a person's email on the page of an operator and of a user, a stack made a
//   cluster, a second save while the page still reads the first, and a State that has
//   become a list. An item chosen alone, or a stack, leaves the keyboard on Choose another.
//   After a save the form offers an owner that was made meanwhile.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and every
// record has its mark in its name. Each scenario makes what it needs.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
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

/** An item of this file's own, and where its page is. */
async function anItem(request: APIRequestContext, headers: Headers, part: string) {
  const { hid } = await make(request, headers, "/items", { hostname: `${suffix}-${part}` });
  return { hid, page: `./items/${hid}`, api: `**/api/v1/items/${hid}` };
}

/** The records whose forms have a long list above them: the page, and a field of text. */
const LONG: ReadonlyArray<{
  what: string;
  field: string;
  make: (request: APIRequestContext, headers: Headers, id: string) => Promise<string>;
}> = [
  {
    what: "a purchase request with lines",
    field: "reference",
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
      return `./purchases/${bought.hid}`;
    },
  },
  {
    what: "a region with circuits",
    field: "code",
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
      return `./geography/region/${top.hid}`;
    },
  },
];

for (const { what, field, make: made } of LONG) {
  test(`the form of ${what} stays where it stands in the window after a save by the keyboard`, async ({
    page,
    account,
    request,
  }) => {
    test.setTimeout(120_000);
    const id = `${suffix}-${field}`;
    const at = await made(request, await session(request, account), id);
    const { seen, settled } = await open(page, account);
    await page.goto(at);
    const form = region(page, "Details").locator("form");
    const box = form.locator(`[name="${field}"]`);
    const save = form.getByRole("button", { name: "Save", exact: true });
    for (const by of ["Enter", "Space"]) {
      await settled();
      await box.focus();
      await page.keyboard.press("End");
      await page.keyboard.type(field === "code" && by === "Enter" ? suffix.slice(-6) : "q");
      if (by === "Space") await save.focus();
      const stood = await top(box);
      await page.keyboard.press(by);
      await settled();
      const stands = await top(box);
      expect.soft(Math.abs(stands - stood), `${by}: ${stood} -> ${stands}`).toBeLessThanOrEqual(2);
      await expectKeyboardOn(page, settled, by === "Enter" ? box : form.locator(".form-foot"));
    }

    // And for a pointer that goes from Save back to the field, to type on.
    await settled();
    await box.click();
    await page.keyboard.press("End");
    await page.keyboard.type("p");
    const was = await top(box);
    await save.click();
    await box.click();
    await page.keyboard.type("m");
    await settled();
    const stands = await top(box);
    expect(Math.abs(stands - was), `a pointer: ${was} -> ${stands}`).toBeLessThanOrEqual(2);

    // Whoever scrolls while the page is still reading is not brought back, and what comes
    // above the form after that does not move what they look at.
    const letGo = await hold(page, "GET", /\/api\/v1\/(purchase-requests|regions|circuits)\b/);
    await box.focus();
    await page.keyboard.press("End");
    await page.keyboard.type("w");
    await page.keyboard.press("Enter");
    await expect(page.locator(".alert-ok").first()).toBeVisible();
    await expect(box).toBeFocused();
    await page.mouse.move(400, 300);
    const before = await top(box);
    await page.mouse.wheel(0, -240);
    await expect.poll(() => top(box)).toBe(before + 240);
    letGo();
    await settled();
    expect(Math.abs((await top(box)) - before - 240), "the window was moved").toBeLessThanOrEqual(
      2,
    );
    await page.unrouteAll({ behavior: "wait" });
    await expectClean(page, seen);
  });
}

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

test("what is typed while a save is under way is kept whole, said to be unsaved, and goes with the next save", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await anItem(request, headers, "typed");
  const { seen, settled } = await open(page, account);
  const { box, save } = await tagged(page, settled, item.page, `AT-${suffix}`);
  const sent: unknown[] = [];
  // A save of 300 ms and a reading of 600 ms, as of a busy server.
  await page.route(item.api, async (route) => {
    const saves = route.request().method() === "PATCH";
    if (saves) sent.push(route.request().postDataJSON().asset_tag);
    await new Promise((resolve) => setTimeout(resolve, saves ? 300 : 600));
    await route.fallback();
  });
  await box.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(LETTERS, { delay: 80 });
  // A second Enter while the save was under way would have sent it again.
  await expectKeyboardOn(page, settled, box);
  await expect(box).toHaveValue(`AT-${suffix}${LETTERS}`);
  await expect(save).toBeEnabled();
  await expect(page.getByText("Changed meanwhile")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await settled();
  expect(sent).toEqual([`AT-${suffix}`, `AT-${suffix}${LETTERS}`]);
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
  const read = (await (await request.get(`./api/v1/items/${item.hid}`, { headers })).json()) as {
    row_version: number;
  };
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
  const read = (await (await request.get(`./api/v1/items/${item.hid}`, { headers })).json()) as {
    row_version: number;
  };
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

test("a second save while the page still reads the record after the first keeps the keyboard and what is typed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await anItem(request, headers, "twice");
  const { seen, settled } = await open(page, account);
  const { box, save } = await tagged(page, settled, item.page, `TW-${suffix}-1`);
  const readAgain = await hold(page, "GET", item.api);
  await press(box);
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.type("2");
  const saveAgain = await hold(page, "PATCH", item.api);
  await page.keyboard.press("Enter");
  // The page has read the first save, with the second under way.
  const first = answer(page, "GET", `/items/${item.hid}`);
  readAgain();
  await (await first).finished();
  await page.keyboard.type("3");
  saveAgain();
  await expectKeyboardOn(page, settled, box);
  await expect(box).toHaveValue(`TW-${suffix}-123`);
  await expect(save).toBeEnabled();
  await page.keyboard.press("Enter");
  await settled();
  await expect(save).toBeDisabled();
  const stored = (await (await request.get(`./api/v1/items/${item.hid}`, { headers })).json()) as {
    asset_tag: string;
  };
  expect(stored.asset_tag).toBe(`TW-${suffix}-123`);
  await page.unrouteAll({ behavior: "wait" });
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
  await expectClean(page, seen);
});

test("a save that changes which fields the form has, or what a field is, keeps the keyboard in its field", async ({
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
  await expectKeyboardOn(page, settled, page.locator('select[name="state"]'));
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
