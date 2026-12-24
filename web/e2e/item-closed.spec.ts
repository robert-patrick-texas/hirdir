// The browser scenarios of what the review of P-399 found, on the page of an item as a person
// finds it, with every part closed. item-page.spec.ts has the page itself. Each scenario here
// is of one fault, and makes the records it needs:
//
//   What the facts say: cover that is still to come, a time that the record does not hold, the
//   state that people set in the monitor, a system that is no monitor, the serial number of a
//   host, the contact of the nearest place, the address of a stack.
//   The forms: opened a second time, closed with something unsaved, closed after a refusal,
//   closed from the middle and by Escape, and open still after a save.
//   The parts: one that could not be read, one named in the address whose rows come late, one
//   drawn anew, the link to Retire, files dropped on a closed line, and where the window
//   stands after a save.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in every name it gives a record, made through the API as that Admin. Its systems show on
// every item of every file: they are retired at the end.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { answer } from "./answers";
import { fact, isOpen, lineOf, openPart, part } from "./itemSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change } from "./retiredSteps";
import { hold } from "./slow";
import { type Account, expectClean, mark, signIn, test, titled, watch } from "./support";
import { report, retireSystems } from "./systemSteps";
import { ofPath } from "./tableActionSteps";

const id = mark("item-closed");
const random = id.slice(-6).toUpperCase();
const host = (name: string) => `${id}-${name}`;
const systems: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await retireSystems(request, await accounts.of("item-closed"), systems);
});

const adds =
  (request: APIRequestContext, headers: Headers) => async (path: string, data: unknown) =>
    (await make(request, headers, path, data)).hid;

/** A system of this file, retired at its end. */
async function system(
  request: APIRequestContext,
  headers: Headers,
  name: string,
  data: Record<string, unknown>,
) {
  const hid = await adds(request, headers)("/external-systems", { name, ...data });
  systems.push(hid);
  return { hid, name };
}

/** Signed in on a watched page, on which every part of an item is closed. */
async function start(page: Page, account: Account) {
  const seen = await watch(page.context());
  await page.setViewportSize({ width: 1351, height: 640 });
  await signIn(page, account, "hirdir", "closed");
  return seen;
}

/** The page of an item, from another page, so that an address with a # is read anew. */
async function open(page: Page, hid: string, hash = "") {
  await page.goto("./about");
  await page.goto(`./items/${hid}${hash}`);
  await expect(page.getByTestId("item-now")).toBeVisible();
}

/** The day that is so many days from today. */
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);

test("cover that is still to come is not said to cover the item today", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const item = await add("/items", { hostname: host("covered-later"), lifecycle_state: "Prod" });
  const vendor = await add("/vendors", { name: `Example Cover ${id}` });
  const contract = await add("/contracts", {
    vendor_hid: vendor,
    number: `CON-${random}`,
    starts_on: day(40),
    ends_on: day(400),
  });
  await add(`/contracts/${contract}/coverage`, { items: [{ item_hid: item }] });
  const seen = await start(page, account);
  await open(page, item);
  await expect(fact(page, "covered-until")).toHaveText(
    `Not covered today; covered from ${day(40)}`,
  );
  await expect(fact(page, "contract")).toHaveText("—");
  await expect(lineOf(page, "Coverage")).toHaveText(`not covered today, covered from ${day(40)}`);
  await expectClean(page, seen);
});

test("Watched by says no time that the record does not hold, and says that the monitor is off", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const monitor = await system(request, headers, `Mon ${id}`, {
    kind: "monitoring",
    integration: "registered",
  });
  // A person says that it is online: nothing says that the monitor saw it.
  const item = await add("/items", {
    hostname: host("watched"),
    lifecycle_state: "Prod",
    observed_status: "online",
  });
  await add("/registrations", { system_hid: monitor.hid, item_hid: item, external_id: "node-1" });
  const seen = await start(page, account);
  await open(page, item);
  await expect(fact(page, "observed")).toContainText("Online");
  await expect(fact(page, "watched-by")).toHaveText(monitor.name);

  // The monitor reports it, and that people disabled it there; then that it is active.
  await report(request, headers, "items", monitor.name, `items-${id}.csv`, [
    `${item},node-1,online,disabled`,
  ]);
  await open(page, item);
  await expect(fact(page, "watched-by")).toHaveText(
    new RegExp(`^${monitor.name}: Disabled, confirmed \\d{4}-\\d{2}-\\d{2} `),
  );
  await report(request, headers, "items", monitor.name, `items-${id}.csv`, [
    `${item},node-1,online,enabled`,
  ]);
  await open(page, item);
  await expect(fact(page, "watched-by")).toHaveText(
    new RegExp(`^${monitor.name}, confirmed \\d{4}-\\d{2}-\\d{2} `),
  );
  await expectClean(page, seen);
});

test("an item registered with a system that is no monitor, or linked to one, is not said to be watched by nobody", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const poller = await system(request, headers, `Poller ${id}`, { integration: "registered" });
  const graphs = await system(request, headers, `Graphs ${id}`, {
    kind: "monitoring",
    integration: "linked",
    shows_on: ["items"],
    link_template: "https://graphs.example.net/{asset_tag}",
  });
  const item = await add("/items", { hostname: host("other"), asset_tag: `AT-${random}` });
  await add("/registrations", { system_hid: poller.hid, item_hid: item, external_id: "p-1" });
  const seen = await start(page, account);
  await open(page, item);
  await expect(page.getByRole("link", { name: `Measurements in ${graphs.name}` })).toBeVisible();
  await expect(fact(page, "watched-by")).toHaveText(
    `Registered with no monitoring system; registered with ${poller.name}; linked to ${graphs.name}`,
  );
  await expectClean(page, seen);
});

test("a virtual context says that the serial number is its host's", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const vendor = await add("/vendors", { name: `Example Contexts ${id}` });
  const model = await add("/catalog-entries", {
    vendor_hid: vendor,
    pid: `VDC-${random}`,
    kind: "virtual_context",
  });
  const box = await add("/items", { hostname: host("box"), serial_number: `BOX${random}` });
  const context = await add("/items", {
    hostname: host("context"),
    catalog_entry_hid: model,
    host_item_hid: box,
  });
  const seen = await start(page, account);
  await open(page, context);
  await expect(page.getByTestId("item-line")).toContainText(
    `Serial number BOX${random}, its host's`,
  );
  await open(page, box);
  await expect(page.getByTestId("item-line")).toContainText(`Serial number BOX${random}`);
  await expect(page.getByTestId("item-line")).not.toContainText("its host's");
  await expectClean(page, seen);
});

test("whom to call is the contact of the nearest place that has one, and the page names that place", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const region = await add("/regions", { name: `Region ${id}` });
  const site = await add("/sites", { name: `Site ${id}`, region_hid: region });
  const building = await add("/locations", { name: `Building ${id}`, site_hid: site });
  const room = await add("/locations", {
    name: `Room ${id}`,
    site_hid: site,
    parent_location_hid: building,
  });
  const [keyholder, technician, onCall] = [
    titled(`Room Keyholder ${id}`),
    titled(`Regional Technician ${id}`),
    titled(`Building Desk ${id}`),
  ];
  for (const [name, role, place] of [
    [keyholder, "technical", { location_hid: room }],
    [technician, "technical", { region_hid: region }],
    [onCall, "operational", { location_hid: building }],
  ] as const) {
    const contact = await add("/contacts", { name, phone: "+1 555 0100" });
    await add("/contact-assignments", { ...place, contact_hid: contact, role, priority: 1 });
  }
  const inRoom = await add("/items", { hostname: host("in-room"), location_hid: room });
  const inBuilding = await add("/items", { hostname: host("in-building"), location_hid: building });
  const seen = await start(page, account);
  await open(page, inRoom);
  await expect(fact(page, "site-contact")).toHaveText(
    `${keyholder} · +1 555 0100 · from the location Room ${id}`,
  );
  await expect(fact(page, "on-call")).toHaveText(
    `${onCall} · +1 555 0100 · from the location Building ${id}`,
  );
  await open(page, inBuilding);
  await expect(fact(page, "site-contact")).toHaveText(
    `${technician} · +1 555 0100 · from the region Region ${id}`,
  );
  await expectClean(page, seen);
});

test("a member of a stack is reached by the address of the stack", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const member = await add("/items", { hostname: host("member"), lifecycle_state: "Prod" });
  const stack = await add("/device-groups", {
    type: "stack",
    name: host("stack"),
    fqdn: `${host("stack")}.example.net`,
  });
  await make(request, headers, `/device-groups/${stack}/members`, {
    members: [{ item_hid: member, position: 1 }],
  });
  await add("/addresses", {
    group_hid: stack,
    address: "192.0.2.77",
    role: "management",
    is_primary: true,
  });
  const seen = await start(page, account);
  await open(page, member);
  await expect(fact(page, "management")).toHaveText("192.0.2.77 IPv4 · the stack's");
  await expect(fact(page, "fqdn")).toHaveText(`${host("stack")}.example.net · the stack's`);
  await expect(
    page.getByTestId("item-line").getByRole("link", { name: host("stack") }),
  ).toBeVisible();
  await expectClean(page, seen);
});

test("each form opened a second time comes into the window again and takes the keyboard", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const item = await adds(request, headers)("/items", {
    hostname: host("again"),
    lifecycle_state: "Prod",
  });
  const seen = await start(page, account);
  await open(page, item);
  await openPart(page, "Condition and health");
  await openPart(page, "Lifecycle");
  const facts = page.getByTestId("item-facts");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const [form, label, ask] of [
    ["Details", "Owner", () => facts.getByRole("button", { name: "Change the owner" }).click()],
    [
      "Record the condition",
      "Condition",
      () => facts.getByRole("button", { name: "Change the condition" }).click(),
    ],
    ["Record what is seen", "Observed status", () => button("Record what is seen").click()],
    [
      "Move to another state",
      "Move to",
      async () => {
        await page.getByRole("button", { name: /^More for / }).click();
        await page
          .locator(".more-acts")
          .getByRole("button", { name: "Move to another state" })
          .click();
      },
    ],
    [
      "Change the disposition, Expected online or Watch",
      "Disposition",
      () => button("Change the disposition, Expected online or Watch").click(),
    ],
  ] as const) {
    for (const time of ["first", "second", "third"]) {
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      await ask();
      const field = part(page, form).getByLabel(label, { exact: label !== "Move to" });
      await expect(field, `${form}, the ${time} time`).toBeFocused();
      await expect(field, `${form}, the ${time} time`).toBeInViewport({ ratio: 1 });
      await part(page, form).getByRole("button", { name: "Close", exact: true }).click();
      await expect(part(page, form)).toHaveCount(0);
    }
  }
  await expectClean(page, seen);
});

test("Close asks before it drops what is not saved, and asks nothing where all is saved", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const item = await adds(request, headers)("/items", {
    hostname: host("unsaved"),
    lifecycle_state: "Prod",
  });
  const seen = await start(page, account);
  await open(page, item);
  const dialog = page.getByRole("dialog");
  const details = part(page, "Details");
  const comments = details.getByLabel("Comments", { exact: true });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await comments.fill("Rack 2, by the door");
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog.getByRole("heading")).toHaveText("Close the form without saving?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(comments).toHaveValue("Rack 2, by the door");
  await expect(details.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  // Said yes to, it is dropped.
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Close without saving" }).click();
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(comments).toHaveValue("");
  // With nothing unsaved nothing is asked, also after a save.
  await comments.fill("Rack 3");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(details).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expectClean(page, seen);
});

test("a refusal, and what was chosen, do not come back with a form that was closed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const item = await adds(request, headers)("/items", {
    hostname: host("refused"),
    lifecycle_state: "Prod",
  });
  const path = `/items/${item}`;
  const seen = await start(page, account);
  await open(page, item);
  const dialog = page.getByRole("dialog");
  // The two forms written by hand, each refused as stale.
  await openPart(page, "Condition and health");
  await openPart(page, "Lifecycle");
  for (const [form, label, choice, sends, method, at] of [
    ["Move to another state", "Move to", "Down", "Move", "POST", `${path}/transition`],
    ["Record what is seen", "Observed status", "degraded", "Record what is seen", "PATCH", path],
  ] as const) {
    const section = part(page, form);
    await page.getByRole("button", { name: form, exact: true }).click();
    await change(request, headers, "patch", path, { description: `${form} ${id}` });
    const field = section.getByLabel(label, { exact: label !== "Move to" });
    await field.selectOption(choice);
    const refused = answer(page, method, at);
    await section.getByRole("button", { name: sends, exact: true }).click();
    expect((await refused).status()).toBe(409);
    await expect(section).toContainText("Record changed.");
    await section.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.getByRole("button", { name: "Close without saving" }).click();
    await expect(section).toHaveCount(0);
    await page.getByRole("button", { name: form, exact: true }).click();
    await expect(field).toHaveValue("");
    await expect(section).not.toContainText("Record changed.");
    await section.getByRole("button", { name: "Close", exact: true }).click();
    await expect(section).toHaveCount(0);
  }
  await expectClean(page, seen, ["409 POST", "409 PATCH"]);
});

test("Close is in reach from the middle of the form of details, and Escape closes it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await adds(request, headers)("/items", { hostname: host("escape") });
  const seen = await start(page, account);
  await open(page, item);
  const details = part(page, "Details");
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  const dialog = page.getByRole("dialog");
  await edit.click();
  await details.getByLabel("FQDN", { exact: true }).focus();
  const close = details.getByRole("button", { name: "Close", exact: true });
  await expect(close).toHaveCount(1);
  await expect(close).toBeInViewport({ ratio: 1 });
  // The first Escape is for the words in a search box, the next for the form.
  const search = details.getByLabel("Location", { exact: true });
  await search.fill("Nowhere");
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(details).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(edit).toBeFocused();
  // With something unsaved it asks, and Escape again goes back to the form.
  await edit.click();
  const comments = details.getByLabel("Comments", { exact: true });
  await comments.fill("Kept");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(comments).toHaveValue("Kept");
  await expect(comments).toBeFocused();
  await expectClean(page, seen);
});

test("a part that could not be read says so on its closed line, and so do the links at the top", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const item = await add("/items", { hostname: host("unread"), lifecycle_state: "Prod" });
  const vendor = await add("/vendors", { name: `Example Unread ${id}` });
  const model = await add("/catalog-entries", {
    vendor_hid: vendor,
    pid: `VM-${random}`,
    kind: "virtual_machine",
  });
  await add("/items", {
    hostname: host("runs-on-it"),
    catalog_entry_hid: model,
    host_item_hid: item,
  });
  await start(page, account);
  for (const path of [
    "/registrations",
    `/items/${item}/systems`,
    `/items/${item}/history`,
    `/items/${item}/references`,
    `/items/${item}/children`,
    `/items/${item}/hosted`,
    "/contract-coverage",
  ]) {
    await page.route(ofPath(path), (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        body: JSON.stringify({ title: "Internal Server Error", status: 500, detail: "it broke" }),
      }),
    );
  }
  await open(page, item);
  for (const [title, says] of [
    ["External systems", "not read"],
    ["History", "not read"],
    ["Files and links", "not read"],
    ["Minor items", "not read"],
    ["What runs on it (1)", "not read"],
    ["Coverage", "not covered today, contracts not read"],
  ] as const) {
    await expect(lineOf(page, title), title).toHaveText(says);
    expect(await isOpen(page, title), `${title} is closed`).toBe(false);
  }
  await expect(page.getByTestId("systems-not-read")).toHaveText("Links not read");
});

test("an address that names a part moves the window again when its rows come, unless the person has scrolled", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await adds(request, headers)("/items", { hostname: host("late") });
  const path = `/items/${item}`;
  for (let turn = 1; turn <= 5; turn += 1) {
    await change(request, headers, "patch", path, { comments: `Change ${turn} ${id}` });
  }
  const seen = await start(page, account);
  const rows = part(page, "History").locator("table.history tbody");
  const reading = await hold(page, "GET", ofPath(`${path}/history`));
  await open(page, item, "#history");
  await expect.poll(() => isOpen(page, "History")).toBe(true);
  await expect.poll(reading.asked).toBeGreaterThan(0);
  await expect(page.getByRole("heading", { level: 2, name: "History" })).toBeInViewport();
  reading();
  await expect(rows).toHaveCount(6);
  await expect(rows.last()).toBeInViewport({ ratio: 1 });

  // Whoever has scrolled meanwhile stays where they are.
  await page.unrouteAll({ behavior: "wait" });
  const again = await hold(page, "GET", ofPath(`${path}/history`));
  await open(page, item, "#history");
  await expect.poll(again.asked).toBeGreaterThan(0);
  await expect(page.getByRole("heading", { level: 2, name: "History" })).toBeInViewport();
  await page.mouse.move(600, 300);
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  again();
  await expect(rows).toHaveCount(6);
  // Long enough for the window to have moved.
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a part that is open stays open as the item is read again, and when it is drawn anew", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const add = adds(request, headers);
  const vendor = await add("/vendors", { name: `Example Machines ${id}` });
  const model = await add("/catalog-entries", {
    vendor_hid: vendor,
    pid: `VMX-${random}`,
    kind: "virtual_machine",
  });
  const server = await add("/items", { hostname: host("server"), lifecycle_state: "Prod" });
  const machine = await add("/items", {
    hostname: host("machine"),
    catalog_entry_hid: model,
    host_item_hid: server,
  });
  const seen = await start(page, account);
  await open(page, server);
  const runs = "What runs on it (1)";
  await openPart(page, runs);
  await openPart(page, "Coverage");
  await openPart(page, "Condition and health");
  await page.getByRole("button", { name: "Record the condition" }).click();
  const condition = part(page, "Record the condition");
  /** Save another condition, after which the item is read again. */
  const save = async (value: string) => {
    const read = answer(page, "GET", `/items/${server}`);
    await condition.getByLabel("Condition").selectOption(value);
    await condition.getByRole("button", { name: "Save condition" }).click();
    expect((await read).status()).toBe(200);
  };
  // Nothing runs on it now, and its part is gone; then the machine is back, and so is the part.
  await change(request, headers, "patch", `/items/${machine}`, { host_item_hid: null });
  await save("good");
  await expect(part(page, runs)).toHaveCount(0);
  await change(request, headers, "patch", `/items/${machine}`, { host_item_hid: server });
  await save("suspect");
  await expect(part(page, runs)).toHaveCount(1);
  for (const title of [runs, "Coverage", "Condition and health"]) {
    expect(await isOpen(page, title), `${title} is open still`).toBe(true);
  }
  // One that the person closed stays closed.
  await part(page, "Coverage").locator("> details > summary").click();
  await save("good");
  await expect(lineOf(page, "Condition and health")).toContainText("condition good");
  expect(await isOpen(page, "Coverage")).toBe(false);
  await expectClean(page, seen);
});

test("each form stays open and where it stands through a save", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const item = await adds(request, headers)("/items", {
    hostname: host("saves"),
    lifecycle_state: "Prod",
  });
  const seen = await start(page, account);
  await open(page, item);
  await openPart(page, "Condition and health");
  await openPart(page, "Lifecycle");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  for (const name of [
    "Record the condition",
    "Record what is seen",
    "Change the disposition, Expected online or Watch",
    "Move to another state",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  const saved = `/items/${item}`;
  for (const [form, label, value, button, says] of [
    ["Details", "Comments", null, "Save", "Item saved."],
    ["Record the condition", "Condition", "good", "Save condition", "Condition saved."],
    ["Record what is seen", "Observed status", "online", "Record what is seen", "recorded."],
    [
      "Change the disposition, Expected online or Watch",
      "Watch",
      "ping",
      "Save standing",
      "Standing saved.",
    ],
    ["Move to another state", "Move to", "Down", "Move", "Item moved to Down."],
  ] as const) {
    const section = part(page, form);
    const field = section.getByLabel(label, { exact: label !== "Move to" });
    if (value === null) await field.fill("Kept here");
    else await field.selectOption(value);
    await field.scrollIntoViewIfNeeded();
    const top = async () => Math.round((await field.boundingBox())?.y ?? -1);
    const press = section.getByRole("button", { name: button, exact: true });
    await press.scrollIntoViewIfNeeded();
    const box = await press.boundingBox();
    if (!box) throw new Error(`${form} has no button`);
    const before = await top();
    const read = answer(page, "GET", saved);
    // By the pointer as a person has it: the click of a locator scrolls a foot that sticks.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect((await read).status()).toBe(200);
    await expect(page.getByRole("status").filter({ hasText: says })).toHaveCount(1);
    await expect(section, `${form} is open still`).toBeVisible();
    // The notice comes above, and the browser holds what is on show where it stands.
    await expect
      .poll(async () => Math.abs((await top()) - before), {
        message: `${form} stands where it was`,
      })
      .toBeLessThanOrEqual(4);
  }
  await expectClean(page, seen);
});

test("the link to Retire opens its part, and files dropped on the closed line are taken", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const inventory = await system(request, headers, `Silent ${id}`, { integration: "registered" });
  const item = await add("/items", { hostname: host("silent"), lifecycle_state: "Prod" });
  await add("/registrations", {
    system_hid: inventory.hid,
    item_hid: item,
    external_id: "s-1",
    status: "not_reported",
  });
  const seen = await start(page, account);
  await open(page, item);
  // Its closed line says that it is to be looked at.
  await expect(lineOf(page, "External systems")).toContainText("To be looked at");
  const external = await openPart(page, "External systems");
  expect(await isOpen(page, "Retire")).toBe(false);
  await external.getByRole("link", { name: "retire the item" }).click();
  await expect.poll(() => isOpen(page, "Retire")).toBe(true);
  await expect(page.getByRole("button", { name: "Retire item" })).toBeInViewport({ ratio: 1 });

  const files = part(page, "Files and links");
  expect(await isOpen(page, "Files and links")).toBe(false);
  await expect(lineOf(page, "Files and links")).toHaveText("none");
  const dropped = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["rack plan"], "rack-plan.txt", { type: "text/plain" }));
    return data;
  });
  const line = files.locator("> details > summary");
  await line.dispatchEvent("dragover", { dataTransfer: dropped });
  await line.dispatchEvent("drop", { dataTransfer: dropped });
  await expect.poll(() => isOpen(page, "Files and links")).toBe(true);
  await expect(files.getByText("rack-plan.txt").first()).toBeVisible();
  await expectClean(page, seen);
});
