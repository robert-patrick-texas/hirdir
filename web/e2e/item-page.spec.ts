// The browser scenarios of P-399: one item in one window. What a person comes for stands
// first, each other part is one line that opens it, and no value or control of the page has
// gone.
//
//   At 1351 by 640 the state, the health, the location, the management address and how long
//   the item is covered start no lower than 340 pixels, with the renewal alert in sight; the
//   page with its parts closed is at most 1,500 pixels tall, and scrolls nowhere sideways,
//   there or at 1265.
//   The contacts are those in force where the item is, each with the level it comes from, and
//   a telephone number dials. Watched by names the monitor, or says that there is none.
//   Edit opens the form of details and Close gives the keyboard back; Change beside a fact
//   opens the form at its field; More, by the keyboard alone, reaches each of its acts.
//   An address with # opens the part, or the form, that it names. A print has all of them open.
//   A retired item shows how it is brought back; a person who only reads is offered no form.
//
// item-closed.spec.ts has what the review of the page found, on the closed page too.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in every name it gives a record, made through the API as that Admin. It changes no setting,
// no list of choices, no lifecycle rule and no account but its own.

import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { fact, isOpen, lineOf, openPart, part } from "./itemSteps";
import { type Headers, make, session } from "./referenceSteps";
import { alert, noSidewaysScroll, withAlert } from "./structure";
import { createAccount, expectClean, mark, signIn, test, titled, watch } from "./support";
import { retireSystems } from "./systemSteps";

const id = mark("item-page");
const random = id.slice(-6).toUpperCase();
const name = (text: string) => `${text} ${id}`;
const router = `${id}-rtr`;
const contract = `CON-${random}`;
const person = titled(name("Dana Example"));
const desk = titled(name("Operations Desk"));
const monitor = name("M");

const systems: string[] = [];

// A registered system shows a box on every item, of every file: it is retired at the end.
test.afterAll(async ({ request, accounts }) => {
  await retireSystems(request, await accounts.of("item-page"), systems);
});

/** The records of the file, made once: a router with all that its page says first. */
let made: { item: string; alone: string; retired: string } | undefined;

async function records(request: APIRequestContext, headers: Headers) {
  if (made) return made;
  const add = async (path: string, data: unknown) => (await make(request, headers, path, data)).hid;
  const vendor = await add("/vendors", { name: name("Example Networks") });
  const model = await add("/catalog-entries", { vendor_hid: vendor, pid: `EX-${random}` });
  const region = await add("/regions", { name: name("E") });
  const site = await add("/sites", { name: name("S"), region_hid: region });
  const building = await add("/locations", { name: name("B"), site_hid: site });
  const item = await add("/items", {
    hostname: router,
    fqdn: `${router}.example.net`,
    catalog_entry_hid: model,
    serial_number: `EX${random}`,
    asset_tag: `AT-${random}`,
    location_hid: building,
    lifecycle_state: "Prod",
    condition: "good",
    observed_status: "online",
    in_service_on: "2025-02-10",
  });
  await add("/addresses", {
    item_hid: item,
    address: "192.0.2.25",
    role: "management",
    is_primary: true,
  });
  for (const [who, role, phone] of [
    [person, "technical", "+1 555 0100"],
    [desk, "escalation", "+1 555 0199"],
  ] as const) {
    const contact = await add("/contacts", { name: who, phone });
    await add("/contact-assignments", { site_hid: site, contact_hid: contact, role, priority: 1 });
  }
  const cover = await add("/contracts", {
    vendor_hid: vendor,
    number: contract,
    starts_on: "2025-01-01",
    ends_on: "2035-12-31",
    support_contact: "Example desk, +1 555 0142. Quote the contract.",
  });
  await add(`/contracts/${cover}/coverage`, { items: [{ item_hid: item }] });
  const system = await add("/external-systems", {
    name: monitor,
    kind: "monitoring",
    integration: "registered",
    link_template: "https://monitor.example.net/node/{external_id}",
  });
  systems.push(system);
  await add("/registrations", {
    system_hid: system,
    item_hid: item,
    external_id: "node-25",
    status: "registered",
  });
  const alone = await add("/items", { hostname: `${id}-alone` });
  const retired = await add("/items", { hostname: `${id}-retired` });
  const gone = await request.post(`./api/v1/items/${retired}/retire`, {
    headers,
    data: { row_version: 1 },
  });
  expect(gone.status(), await gone.text()).toBe(200);
  made = { item, alone, retired };
  return made;
}

/** The page of an item as a person finds it, once the server has nothing more to say. */
async function open(page: Page, hid: string, hostname: string, hash = "") {
  // From another page, so that an address with another # is read anew.
  await page.goto("./about");
  await page.goto(`./items/${hid}${hash}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  await expect(part(page, "History")).toContainText(/\d event/);
  await expect(part(page, "Files and links")).toContainText("none");
}

test("What a person comes for is in the first window, and each other part is one line (P-399)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const { item } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await page.setViewportSize({ width: 1351, height: 640 });
  await withAlert(page);
  await signIn(page, account, "hirdir", "closed");
  await open(page, item, router);
  await expect(alert(page)).toBeVisible();

  await expect(fact(page, "on-call")).toContainText(desk);
  await expect(fact(page, "vendors-desk")).toContainText("Quote the contract.");
  for (const of of ["lifecycle", "health", "location", "management", "covered-until"]) {
    const box = await fact(page, of).boundingBox();
    expect(box?.y ?? 999, `${of} starts in the first 340 pixels`).toBeLessThanOrEqual(340);
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
    1500,
  );
  await noSidewaysScroll(page);
  await page.setViewportSize({ width: 1265, height: 640 });
  await noSidewaysScroll(page);

  // Where it is, as links, and which thing it is.
  await expect(page.getByTestId("item-path").getByRole("link")).toHaveText([
    "Items",
    name("E"),
    name("S"),
    name("B"),
    router,
  ]);
  await expect(page.getByTestId("item-now")).toContainText("GoodProd · ProductionOnline, seen");
  for (const said of [`EX-${random}`, `EX${random}`, `AT-${random}`, "2025-02-10"]) {
    await expect(page.getByTestId("item-line")).toContainText(said);
  }
  await expect(page.getByRole("link", { name: `Measurements in ${monitor}` })).toHaveAttribute(
    "href",
    "https://monitor.example.net/node/node-25",
  );

  // Whom to call, each by a number that dials: on call falls to the role that has somebody.
  const site = `from the site ${name("S")}`;
  await expect(fact(page, "site-contact")).toHaveText(`${person} · +1 555 0100 · ${site}`);
  await expect(fact(page, "on-call")).toHaveText(`${desk} · +1 555 0199 · Escalation, ${site}`);
  for (const [of, dial] of [
    ["site-contact", "tel:+15550100"],
    ["on-call", "tel:+15550199"],
    ["vendors-desk", "tel:+15550142"],
  ] as const) {
    await expect(fact(page, of).locator('a[href^="tel:"]')).toHaveAttribute("href", dial);
  }
  // The record holds no time that the monitor confirmed it, so none is said.
  await expect(fact(page, "watched-by")).toHaveText(monitor);
  await expect(fact(page, "covered-until")).toHaveText("2035-12-31");
  await expect(fact(page, "contract")).toContainText(contract);

  // Every other part is a line, closed, with its count or its value.
  for (const [title, says] of [
    ["Condition and health", "Good, condition good, expected online"],
    ["Coverage", "until 2035-12-31"],
    ["Files and links", "none"],
    ["Minor items", "none"],
    ["Where it is", "major item"],
    ["Hardware seen", "nobody has looked"],
    ["External systems", "1 registered"],
    ["Purchase", "not recorded"],
    ["Values in force", /^\d+/],
    ["Lifecycle", "Prod since"],
    ["Replacement", "none"],
    ["All facts", /^\d+, with the blank ones$/],
    ["History", /^\d+ events?$/],
    ["Retire", "can be brought back"],
    ["Delete", "only for a mistake"],
  ] as const) {
    expect(await isOpen(page, title), `${title} is closed`).toBe(false);
    await expect(lineOf(page, title)).toContainText(says);
  }
  // A line opens by the keyboard, and what was in the part is there.
  await part(page, "Coverage").locator("> details > summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("item-coverage")).toBeVisible();
  const facts = await openPart(page, "All facts");
  for (const label of ["MAC address", "Quantity", "Tags", "Comments", "Warranty", "HID"]) {
    await expect(facts.getByText(label, { exact: true })).toBeVisible();
  }
  await expectClean(page, seen);
});

test("The forms open from Edit, Change, More and their buttons, and Close gives the keyboard back (P-399, P-185)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const { item } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await signIn(page, account, "hirdir", "closed");
  await open(page, item, router);
  const details = page.getByRole("region", { name: "Details", exact: true });
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  await expect(details).toHaveCount(0);

  // Edit, by the keyboard: the form opens with the keyboard in it, and saves as it did.
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(details.getByLabel("Catalog entry")).toBeFocused();
  await details.getByLabel("Comments", { exact: true }).fill("Rack 2, by the door");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(details).toHaveCount(0);
  await expect(edit).toBeFocused();

  // Change beside a fact opens the form the field is in, with the keyboard in the field, and the
  // part that the form is in.
  const all = await openPart(page, "All facts");
  await all.getByRole("button", { name: "Change the catalog entry" }).click();
  await expect(details.getByLabel("Catalog entry", { exact: true })).toBeFocused();
  await all.getByRole("button", { name: "Change the platform" }).click();
  await expect(details.getByLabel("Platform", { exact: true })).toBeFocused();
  const facts = page.getByTestId("item-facts");
  await facts.getByRole("button", { name: "Change the lifecycle state" }).click();
  const move = part(page, "Move to another state");
  await expect(move.getByLabel("Move to")).toBeFocused();
  await move.getByRole("button", { name: "Close" }).click();
  await expect(
    part(page, "Lifecycle").getByRole("button", { name: "Move to another state" }),
  ).toBeFocused();
  expect(await isOpen(page, "Lifecycle")).toBe(true);
  // The form of the condition opens by its button, beside the value changed where it stands.
  await openPart(page, "Condition and health");
  const record = page.getByRole("button", { name: "Record the condition" });
  await record.click();
  const condition = part(page, "Record the condition");
  await expect(condition.getByLabel("Condition")).toBeFocused();
  await condition.getByRole("button", { name: "Close" }).click();
  await expect(record).toBeFocused();

  // More, by the keyboard alone.
  const more = page.getByRole("button", { name: `More for ${router}` });
  const menu = page.locator(".more-acts");
  await more.focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("button")).toHaveText([
    "Move to another state",
    "Replace",
    "Retire",
    "Delete",
  ]);
  await expect(menu.getByRole("button", { name: "Move to another state" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  for (const [presses, focused] of [
    [0, part(page, "Move to another state").getByLabel("Move to")],
    [1, page.getByRole("region", { name: `Replace ${router}` }).getByLabel("What takes its place")],
    [2, page.getByRole("button", { name: "Retire item" })],
    [3, page.getByRole("button", { name: "Delete item" })],
  ] as const) {
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("button").first()).toBeFocused();
    for (let press = 0; press < presses; press += 1) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(focused).toBeFocused();
    await expect(focused).toBeInViewport();
  }
  // In a narrow window the menu is within it, on whichever side of More there is room.
  await page.setViewportSize({ width: 360, height: 740 });
  await more.click();
  for (const choice of await menu.getByRole("button").all()) {
    await expect(choice).toBeInViewport({ ratio: 1 });
  }
  await noSidewaysScroll(page);
  await expectClean(page, seen);
});

test("An address with # opens the part or the form it names, and a print has every part open (P-399)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const { item } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await signIn(page, account, "hirdir", "closed");
  await open(page, item, router, "#coverage");
  await expect.poll(() => isOpen(page, "Coverage")).toBe(true);
  expect(await isOpen(page, "History")).toBe(false);
  await expect(page.getByRole("heading", { level: 2, name: "Coverage" })).toBeInViewport();
  // Another part, while the page is open; and the same again, once it was closed.
  await page.evaluate(() => {
    window.location.hash = "history";
  });
  await expect.poll(() => isOpen(page, "History")).toBe(true);
  await expect(page.getByRole("heading", { level: 2, name: "History" })).toBeInViewport();
  await open(page, item, router, "#details");
  await expect(
    page.getByRole("region", { name: "Details", exact: true }).getByLabel("Catalog entry"),
  ).toBeFocused();
  await open(page, item, router, "#move");
  await expect(part(page, "Move to another state").getByLabel("Move to")).toBeFocused();

  // Printed, with the parts as they were before it.
  await open(page, item, router);
  const lines = page.locator(".part > details");
  const closed = await lines.count();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(page.locator(".part > details[open]")).toHaveCount(closed);
  await expect(page.getByTestId("item-coverage")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".part > details[open]")).toHaveCount(0);
  await expectClean(page, seen);
});

test("An item with nothing on record says so in words, a retired one shows how it is brought back, and a reader is offered no form (P-399)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { item, alone, retired } = await records(request, headers);
  const seen = await watch(page.context());
  await signIn(page, account, "hirdir", "closed");
  await open(page, alone, `${id}-alone`);
  await expect(fact(page, "watched-by")).toHaveText("Registered with no monitoring system");
  await expect(fact(page, "covered-until")).toHaveText("No contract covers it today");
  await expect(fact(page, "condition")).toContainText("Nobody has said");
  await expect(fact(page, "observed")).toHaveText("Nobody has looked");
  for (const of of ["fqdn", "region-and-site", "site-contact", "management", "contract"]) {
    await expect(fact(page, of)).toHaveText("—");
  }

  await open(page, retired, `${id}-retired`);
  expect(await isOpen(page, "Retired")).toBe(true);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^More for / }).click();
  const acts = page.locator(".more-acts").getByRole("button");
  await expect(acts).toHaveText(["Bring back", "Delete"]);
  await acts.filter({ hasText: "Bring back" }).click();
  await expect(page.getByRole("button", { name: "Bring back as active" })).toBeFocused();
  await expectClean(page, seen);

  const viewer = await createAccount(request, `e2e-${id}-viewer`, "viewer");
  const context = await browser.newContext();
  const looking = await context.newPage();
  const seenToo = await watch(context);
  await signIn(looking, viewer, "hirdir", "closed");
  await open(looking, item, router, "#details");
  await expect(looking.getByRole("region", { name: "Details", exact: true })).toHaveCount(0);
  for (const button of [/^Edit$/, /^More for /, /^Change/, /^Record/]) {
    await expect(looking.getByRole("button", { name: button })).toHaveCount(0);
  }
  await expect(part(looking, "Retire")).toHaveCount(0);
  await openPart(looking, "All facts");
  await expect(looking.getByRole("region", { name: "All facts" })).toContainText(router);
  await expectClean(looking, seenToo);
  await context.close();
  const found = await request.get(`./api/v1/users/${viewer.hid}`, { headers });
  const { row_version } = (await found.json()) as { row_version: number };
  const disabled = await request.patch(`./api/v1/users/${viewer.hid}`, {
    headers,
    data: { disabled: true, row_version },
  });
  expect(disabled.status(), "the file's own viewer is disabled at the end").toBe(200);
});
