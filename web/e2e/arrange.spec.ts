// The browser scenarios of 0.9.34 of a list that people put in order (P-400): the contacts of a
// place, a vendor, an agreement, a contract and a circuit, and the alternates of an owner. The
// values of a list of choices are in table-action.spec.ts, with the other shared actions.
//
//   Down moves a row at once, in one request, and Undo puts back the order and the numbers. The
//   handle works by the keyboard: Space lifts, the arrows move, Space puts down, Escape puts
//   back. Move to place takes a number. A pointer drags. A header that sorts turns the control
//   off, and one press goes back. A list that somebody else changed is refused whole. Two that
//   share a priority share it until one of them is moved. View-only has no control, and at the
//   two sizes of a laptop nothing scrolls sideways.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";
import { ofPath, STALE } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("arrange");
});

const PEOPLE = ["Ada", "Bo", "Cy"] as const;

/** One list of three contacts: its page, its section, and where its order is sent. */
interface List {
  page: string;
  section: string;
  order: string;
  /** Where each contact is changed. */
  row: (hid: string) => string;
  made: { hid: string }[];
}

/** The six kinds of list that name contacts, each with Ada, Bo and Cy. */
async function lists(request: APIRequestContext, headers: Headers): Promise<List[]> {
  const add = (path: string, data: unknown) => make(request, headers, path, data);
  const people = [];
  for (const name of PEOPLE) people.push(await add("/contacts", { name: `${name} Example ${id}` }));
  const region = await add("/regions", { name: `Order Works ${id}` });
  const site = await add("/sites", { name: `Campus ${id}`, region_hid: region.hid });
  const room = await add("/locations", { name: `Room ${id}`, site_hid: site.hid });
  const vendor = await add("/vendors", { name: `Example Carrier ${id}` });
  const agreement = await add("/agreements", { name: `Support ${id}`, vendor_hid: vendor.hid });
  const contract = await add("/contracts", { number: `CON-${id}`, vendor_hid: vendor.hid });
  const circuit = await add("/circuits", {
    name: `Uplink ${id}`,
    carrier_hid: vendor.hid,
    a_location_hid: room.hid,
    z_note: "elsewhere",
  });
  const owner = await add("/owners", { label: `Owner ${id}` });
  const first = await add("/contacts", { name: `Kim Example ${id}` });
  await add(`/owners/${owner.hid}/members`, { contact_hid: first.hid });

  const found: List[] = [];
  for (const [at, section, names] of [
    [`/vendors/${vendor.hid}`, "vendor-contacts", { role: "account_manager" }],
    [`/agreements/${agreement.hid}`, "contract-contacts", { role: "account_manager" }],
    [`/contracts/${contract.hid}`, "contract-contacts", { role: "support_contact" }],
    [`/circuits/${circuit.hid}`, "own-contacts", { role: "technical", side: "a" }],
  ] as const) {
    const made = [];
    for (const one of people) {
      made.push(await add(`${at}/contacts`, { contact_hid: one.hid, ...names }));
    }
    const row = (hid: string) => `${at}/contacts/${hid}`;
    found.push({ page: at, section, order: `${at}/contacts/order`, row, made });
  }
  const members = [];
  for (const one of people) {
    members.push(await add(`/owners/${owner.hid}/members`, { contact_hid: one.hid }));
  }
  found.push({
    page: `/owners/${owner.hid}`,
    section: "people",
    order: `/owners/${owner.hid}/members/order`,
    row: (hid) => `/owners/${owner.hid}/members/${hid}`,
    made: members,
  });
  const assigned = [];
  for (const one of people) {
    const data = { site_hid: site.hid, contact_hid: one.hid, role: "technical" };
    assigned.push(await add("/contact-assignments", data));
  }
  found.push({
    page: `/geography/site/${site.hid}`,
    section: "assigned-here",
    order: "/contact-assignments/order",
    row: (hid) => `/contact-assignments/${hid}`,
    made: assigned,
  });
  return found;
}

/** The site's list alone, the last. */
async function siteList(request: APIRequestContext, headers: Headers): Promise<List> {
  return (await lists(request, headers)).at(-1) as List;
}

/** What a scenario works of one list on its page. */
function parts(page: Page, list: List) {
  const part = page.locator(`section[aria-labelledby="${list.section}"]`);
  const rows = part.locator("tbody tr").filter({ hasText: /(Ada|Bo|Cy) Example/ });
  const row = (name: string) => rows.filter({ hasText: `${name} Example ${id}` });
  const button = (name: string, what: string) =>
    row(name).getByRole("button", { name: new RegExp(`^Move ${name} Example .*${what}`) });
  return {
    part,
    rows,
    row,
    up: (name: string) => button(name, " up$"),
    down: (name: string) => button(name, " down$"),
    toPlace: (name: string) => button(name, " to a place$"),
    handle: (name: string) => button(name, "Space lifts it"),
    said: part.getByTestId("arranged"),
    notice: part.getByTestId("arrange-notice"),
    heard: part.getByTestId("arrange-heard"),
    undo: part.getByRole("button", { name: "Undo", exact: true }),
  };
}

/** The rows stand in this order, "Ada Bo Cy". */
async function expectOrder(rows: Locator, order: string) {
  await expect(rows).toHaveText(order.split(" ").map((name) => new RegExp(`${name} Example`)));
}

/** How many orders the page sent. */
function sentOrders(page: Page): () => number {
  let sent = 0;
  page.on("request", (one) => {
    if (one.method() === "POST" && new URL(one.url()).pathname.endsWith("/order")) sent += 1;
  });
  return () => sent;
}

test("wherever a record names contacts, Down moves one at once, in one request, and Undo puts it back", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const all = await lists(request, headers);
  const { seen, settled } = await open(page, account);
  const sent = sentOrders(page);
  for (const [turn, list] of all.entries()) {
    await page.goto(`.${list.page}`);
    const at = parts(page, list);
    await expectOrder(at.rows, "Ada Bo Cy");
    await expect(at.up("Ada")).toBeDisabled();
    await expect(at.down("Cy")).toBeDisabled();
    await settled();
    const saved = answer(page, "POST", list.order);
    await press(at.down("Ada"));
    expect((await saved).status()).toBe(200);
    await expectOrder(at.rows, "Bo Ada Cy");
    await expect(at.said).toContainText("place 2 of 3. Saved.");
    // The keyboard stays on the button, which goes on moving the row.
    await settled();
    await expect(at.down("Ada")).toBeFocused();
    await expectOrder(at.rows, "Bo Ada Cy");
    // Its place is the last now: the button that is off gives the keyboard to the handle.
    await page.keyboard.press("Enter");
    await expectOrder(at.rows, "Bo Cy Ada");
    await expect(at.handle("Ada")).toBeFocused();
    await settled();

    const back = answer(page, "POST", list.order);
    await press(at.undo);
    expect((await back).status()).toBe(200);
    await expectOrder(at.rows, "Bo Ada Cy");
    await expect(at.said).toContainText("place 2 of 3. Put back.");
    await expect(at.undo).toHaveCount(0);
    await expect(at.handle("Ada")).toBeFocused();
    expect(sent()).toBe((turn + 1) * 3);
    await page.reload();
    await expectOrder(at.rows, "Bo Ada Cy");
  }
  await expectClean(page, seen);
});

test("the handle lifts a row by the keyboard, the arrows move it, Escape puts it back, and Move to place takes a number", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = await siteList(request, headers);
  const { seen, settled } = await open(page, account);
  const sent = sentOrders(page);
  await page.goto(`.${list.page}`);
  const at = parts(page, list);
  await expectOrder(at.rows, "Ada Bo Cy");
  await settled();

  await press(at.handle("Ada"), "Space");
  await expect(at.handle("Ada")).toHaveAttribute("aria-pressed", "true");
  await expect(at.heard).toContainText("place 1 of 3. Lifted.");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  // No further than the end of its role.
  await page.keyboard.press("ArrowDown");
  await expectOrder(at.rows, "Bo Cy Ada");
  await expect(at.heard).toContainText("place 3 of 3.");
  await expect(at.handle("Ada")).toBeFocused();
  await page.keyboard.press("Escape");
  await expectOrder(at.rows, "Ada Bo Cy");
  await expect(at.heard).toContainText("place 1 of 3. Put back.");
  await expect(at.handle("Ada")).toBeFocused();
  expect(sent()).toBe(0);

  // Put down by Space, and saved then, in one request for the two places.
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const saved = answer(page, "POST", list.order);
  await page.keyboard.press("Space");
  expect((await saved).status()).toBe(200);
  await expect(at.said).toContainText("place 3 of 3. Saved.");
  await expectOrder(at.rows, "Bo Cy Ada");
  expect(sent()).toBe(1);
  await settled();

  // Leaving the handle puts the row down too.
  await press(at.handle("Ada"), "Space");
  await page.keyboard.press("ArrowUp");
  const left = answer(page, "POST", list.order);
  await page.keyboard.press("Tab");
  expect((await left).status()).toBe(200);
  await expectOrder(at.rows, "Bo Ada Cy");
  await settled();

  await press(at.toPlace("Cy"));
  const box = at.row("Cy").getByLabel(/^Place of Cy Example/);
  await expect(box).toBeFocused();
  await box.fill("4");
  await box.press("Enter");
  await expect(at.row("Cy")).toContainText("A place from 1 to 3.");
  await expect(box).toBeFocused();
  await box.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(at.handle("Cy")).toBeFocused();
  await press(at.toPlace("Cy"));
  await box.fill("1");
  await box.press("Enter");
  await expectOrder(at.rows, "Cy Bo Ada");
  await expect(at.handle("Cy")).toBeFocused();
  await expect(at.said).toContainText("place 1 of 3. Saved.");
  expect(sent()).toBe(3);
  await expectClean(page, seen);
});

test("a row is dragged by its handle, and dropped outside its list or stopped by Escape it stays", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = await siteList(request, headers);
  const { seen, settled } = await open(page, account);
  const sent = sentOrders(page);
  await page.goto(`.${list.page}`);
  const at = parts(page, list);
  await expectOrder(at.rows, "Ada Bo Cy");
  await settled();
  const middle = async (what: Locator) => {
    await what.scrollIntoViewIfNeeded();
    const box = await what.boundingBox();
    if (!box) throw new Error("not on show");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
  };
  const lift = async (name: string) => {
    const from = await middle(at.handle(name));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
  };

  await lift("Ada");
  const cy = await middle(at.row("Cy"));
  await page.mouse.move(cy.x, cy.y + cy.height / 4, { steps: 5 });
  await expect(at.row("Cy")).toHaveClass(/arrange-below/);
  const saved = answer(page, "POST", list.order);
  await page.mouse.up();
  expect((await saved).status()).toBe(200);
  await expectOrder(at.rows, "Bo Cy Ada");
  await settled();

  await lift("Ada");
  const bo = await middle(at.row("Bo"));
  await page.mouse.move(bo.x, bo.y - bo.height / 4, { steps: 5 });
  await expect(at.row("Bo")).toHaveClass(/arrange-above/);
  await page.keyboard.press("Escape");
  await expect(at.row("Bo")).not.toHaveClass(/arrange-above/);
  await page.mouse.up();
  await expectOrder(at.rows, "Bo Cy Ada");

  await lift("Bo");
  await page.mouse.move(5, 5, { steps: 5 });
  await page.mouse.up();
  await expectOrder(at.rows, "Bo Cy Ada");
  expect(sent()).toBe(1);
  await expectClean(page, seen);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a finger drags a row by its handle, and does not scroll the page", async ({
    page,
    account,
    request,
  }) => {
    const headers = await session(request, account);
    const list = await siteList(request, headers);
    const { seen, settled } = await open(page, account);
    await page.goto(`.${list.page}`);
    const at = parts(page, list);
    await expectOrder(at.rows, "Ada Bo Cy");
    await settled();
    await at.row("Bo").scrollIntoViewIfNeeded();
    const from = await at.handle("Ada").boundingBox();
    const to = await at.row("Cy").boundingBox();
    if (!from || !to) throw new Error("not on show");
    const x = from.x + from.width / 2;
    const start = from.y + from.height / 2;
    const end = to.y + to.height * 0.75;
    const scrolled = () => page.evaluate(() => window.scrollY);
    const stood = await scrolled();
    const finger = await page.context().newCDPSession(page);
    await finger.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y: start }],
    });
    for (let step = 1; step <= 6; step += 1) {
      const y = start + ((end - start) * step) / 6;
      await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    }
    await expect(at.row("Cy")).toHaveClass(/arrange-below/);
    expect(await scrolled()).toBe(stood);
    const saved = answer(page, "POST", list.order);
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    expect((await saved).status()).toBe(200);
    await expectOrder(at.rows, "Bo Cy Ada");
    await expectClean(page, seen);
  });
});

test("a header that sorts turns the control off, and one press goes back to the list's own order", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = await siteList(request, headers);
  const { seen } = await open(page, account);
  await page.goto(`.${list.page}`);
  const at = parts(page, list);
  await expect(at.down("Ada")).toBeEnabled();
  const header = at.part.getByRole("columnheader", { name: "Contact" }).getByRole("button");
  await header.click();
  await header.click();
  await expectOrder(at.rows, "Cy Bo Ada");
  for (const button of [at.handle("Bo"), at.up("Bo"), at.down("Bo"), at.toPlace("Bo")]) {
    await expect(button).toBeDisabled();
  }
  await at.part.getByRole("button", { name: "Back to its own order" }).click();
  await expectOrder(at.rows, "Ada Bo Cy");
  await expect(at.down("Ada")).toBeEnabled();
  await expectClean(page, seen);
});

test("an order over somebody else's change is refused whole, with Reload, and is then taken; and a move made while another is out is not sent", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = await siteList(request, headers);
  const { seen, settled } = await open(page, account);
  await page.goto(`.${list.page}`);
  const at = parts(page, list);
  await expectOrder(at.rows, "Ada Bo Cy");
  await settled();
  // Somebody else removes Bo: the order names a contact that the list no longer has.
  const gone = await request.delete(`./api/v1${list.row(list.made[1]?.hid ?? "")}`, { headers });
  expect(gone.status()).toBe(204);
  const refused = answer(page, "POST", list.order);
  await press(at.up("Cy"));
  expect((await refused).status()).toBe(409);
  await expect(at.notice.locator(".alert-warn > p").first()).toHaveText(STALE);
  await expectOrder(at.rows, "Ada Bo Cy");
  const reread = answer(page, "GET", "/contact-assignments");
  await at.notice.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expectOrder(at.rows, "Ada Cy");
  await expect(at.notice.locator(".alert")).toHaveCount(0);
  await settled();

  const going = await hold(page, "POST", ofPath(list.order));
  await at.up("Cy").click();
  await expect.poll(going.asked).toBe(1);
  await expectOrder(at.rows, "Cy Ada");
  await at.down("Cy").click();
  await expect(at.notice.locator(".alert-warn > p").first()).toHaveText(
    "Not sent: another change is under way. Try again.",
  );
  going();
  await expect(at.said).toContainText("place 1 of 2. Saved.");
  await expectOrder(at.rows, "Cy Ada");
  expect(going.asked()).toBe(1);
  await expectClean(page, seen, ["409 POST"]);
});

test("two contacts that share a priority share it while a third is moved, and Undo gives it back once one of them was moved", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = await siteList(request, headers);
  const { hid } = list.made[1] as { hid: string };
  const tied = await request.patch(`./api/v1${list.row(hid)}`, {
    headers,
    data: { row_version: 1, priority: 1 },
  });
  expect(tied.status()).toBe(200);
  const { seen, settled } = await open(page, account);
  await page.goto(`.${list.page}`);
  const at = parts(page, list);
  const numbers = at.part.getByTestId("priority");
  await expect(numbers).toHaveText(["1", "1", "3"]);
  await settled();
  await press(at.toPlace("Cy"));
  await at
    .row("Cy")
    .getByLabel(/^Place of/)
    .fill("1");
  await page.keyboard.press("Enter");
  await expectOrder(at.rows, "Cy Ada Bo");
  await expect(numbers).toHaveText(["1", "2", "2"]);
  await settled();
  await press(at.up("Bo"));
  await expectOrder(at.rows, "Cy Bo Ada");
  await expect(numbers).toHaveText(["1", "2", "3"]);
  await settled();
  await press(at.undo);
  await expectOrder(at.rows, "Cy Ada Bo");
  await expect(numbers).toHaveText(["1", "2", "2"]);
  await expectClean(page, seen);
});

test("View-only sees the order and no control, and on a laptop nothing scrolls sideways", async ({
  page,
  account,
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const all = await lists(request, headers);
  const { seen } = await open(page, account);
  for (const width of [1351, 1265]) {
    await page.setViewportSize({ width, height: 640 });
    for (const list of all) {
      await page.goto(`.${list.page}`);
      const at = parts(page, list);
      await expect(at.down("Ada")).toBeVisible();
      const wide = await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      });
      expect(wide, `${list.section} at ${width}`).toBeLessThanOrEqual(0);
      const cut = await at.part
        .locator(".scroll")
        .first()
        .evaluate((box) => box.scrollWidth - box.clientWidth);
      expect(cut, `the table of ${list.section} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
  await expectClean(page, seen);

  const viewer = await createAccount(request, `e2e-${id}-viewer`, "viewer");
  const context = await browser.newContext();
  try {
    const own = await context.newPage();
    const watched = await watch(context);
    await signIn(own, viewer);
    for (const list of all) {
      await own.goto(`.${list.page}`);
      const at = parts(own, list);
      await expectOrder(at.rows, "Ada Bo Cy");
      await expect(at.part.getByRole("button", { name: /^Move / })).toHaveCount(0);
      await expect(at.part.getByRole("columnheader", { name: "Order" })).toHaveCount(0);
    }
    await expectClean(own, watched);
  } finally {
    await context.close();
  }
  const order = await read<{ items: { contact: { name: string } }[] }>(
    request,
    headers,
    `${all[0]?.page}/contacts`,
  );
  expect(order.items.map((one) => one.contact.name.split(" ")[0])).toEqual(["Ada", "Bo", "Cy"]);
});
