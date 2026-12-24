// The browser scenarios of 0.9.34 of a list that people put in order (P-400): the contacts of a
// place, a vendor, an agreement, a contract and a circuit, and the alternates of an owner. The
// values of a list of choices are in table-action.spec.ts, with the other shared actions.
//
//   Down moves a row at once, in one request, and Undo puts back the order and the numbers. The
//   handle works by the keyboard: Space lifts, the arrows move, Space puts down, Escape puts
//   back. Move to place takes a number. A pointer drags: the row lands where it is let go, the
//   page scrolls near an edge, and a drop past an end is that end. A header that sorts turns the
//   control off, and one press goes back. A list that somebody else changed is refused whole, by
//   Undo too. Moves made while one is out go after it. Two that share a priority share it until
//   one of them is moved, as a third goes past both. View-only has no control, and at the two
//   sizes of a laptop nothing scrolls sideways.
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
    [`/circuits/${circuit.hid}`, "circuit-contacts", { role: "technical", side: "a" }],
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
  // Those of the record itself: a circuit's table has those of its carrier too, to read.
  const rows = part.locator("tbody tr:not(.inherited)").filter({ hasText: /(Ada|Bo|Cy) Example/ });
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
    // A circuit shows those of its carrier too, which are arranged where they are named.
    const above = at.part.locator("tbody tr.inherited");
    await expect(above).toHaveCount(list.page.startsWith("/circuits") ? 3 : 0);
    await expect(above.getByRole("button")).toHaveCount(0);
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

test("a row is dragged by its handle, and stopped by Escape or dropped where it was it stays", async ({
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

  // Past the first of its list, where it is already; and a press that is no drag.
  await lift("Bo");
  await page.mouse.move(5, 5, { steps: 5 });
  await page.mouse.up();
  await lift("Cy");
  await page.mouse.up();
  await expectOrder(at.rows, "Bo Cy Ada");
  expect(sent()).toBe(1);
  await expectClean(page, seen);
});

/** A site whose technical contacts are as many as asked for, "P01 Example …" first. */
async function longList(request: APIRequestContext, headers: Headers, count: number) {
  const region = await make(request, headers, "/regions", { name: `Long Works ${id}` });
  const data = { name: `Long Campus ${id}`, region_hid: region.hid };
  const site = await make(request, headers, "/sites", data);
  for (let turn = 1; turn <= count; turn += 1) {
    const name = `P${String(turn).padStart(2, "0")} Example ${id}`;
    const person = await make(request, headers, "/contacts", { name });
    const naming = { site_hid: site.hid, contact_hid: person.hid, role: "technical" };
    await make(request, headers, "/contact-assignments", naming);
  }
  return site;
}

/** The rows of a long list, by the names they begin with. */
function longRows(page: Page) {
  const part = page.locator('section[aria-labelledby="assigned-here"]');
  const rows = part.locator("tbody tr");
  const row = (name: string) => rows.filter({ hasText: `${name} Example` });
  return {
    part,
    row,
    handle: (name: string) => row(name).getByRole("button", { name: /Space lifts it/ }),
    down: (name: string) => row(name).getByRole("button", { name: / down$/ }),
    /** The names in their order, as the page has them. */
    order: async () => (await rows.allInnerTexts()).map((text) => /P\d\d/.exec(text)?.[0] ?? ""),
  };
}

test("a row that is let go while it moves lands where it is let go, and not where it was last drawn", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const site = await longList(request, headers, 6);
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/site/${site.hid}`);
  const at = longRows(page);
  await expect(at.row("P06")).toBeVisible();
  await settled();
  await at.row("P03").evaluate((node) => node.scrollIntoView({ block: "center" }));
  const from = await at.handle("P01").boundingBox();
  const to = await at.row("P05").boundingBox();
  if (!from || !to) throw new Error("not on show");
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y + 25);
  // The browser tells the release at a place that no move was told of.
  const saved = answer(page, "POST", "/contact-assignments/order");
  await at.handle("P01").evaluate(
    (node, y) => {
      const told = { bubbles: true, pointerId: 1, clientX: 5, clientY: y, button: 0 };
      node.dispatchEvent(new PointerEvent("pointerup", told));
    },
    to.y + to.height * 0.75,
  );
  await page.mouse.up();
  expect((await saved).status()).toBe(200);
  await expect(at.part.getByTestId("arranged")).toContainText("place 5 of 6. Saved.");
  expect(await at.order()).toEqual(["P02", "P03", "P04", "P05", "P01", "P06"]);
  await expectClean(page, seen);
});

test("a drag near the edge of the window scrolls the page, and a drop past the last row is the last place", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const site = await longList(request, headers, 24);
  const { seen, settled } = await open(page, account);
  await page.setViewportSize({ width: 1265, height: 640 });
  await page.goto(`./geography/site/${site.hid}`);
  const at = longRows(page);
  await expect(at.row("P24")).toHaveCount(1);
  await settled();
  await at.row("P02").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await expect(at.row("P24")).not.toBeInViewport();
  const from = await at.handle("P02").boundingBox();
  if (!from) throw new Error("not on show");
  const x = from.x + 5;
  await page.mouse.move(x, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(x, 600, { steps: 4 });
  await page.mouse.move(x, 636);
  // Held there, with no other move: the page goes on to the end of the list.
  await expect(at.row("P24")).toBeInViewport({ ratio: 1, timeout: 15_000 });
  const last = await at.row("P24").boundingBox();
  if (!last) throw new Error("not on show");
  const saved = answer(page, "POST", "/contact-assignments/order");
  await page.mouse.up();
  expect((await saved).status()).toBe(200);
  await expect(at.part.getByTestId("arranged")).toContainText("place 24 of 24. Saved.");
  expect((await at.order()).at(-1)).toBe("P02");
  await settled();

  // Eight pixels under the last row, with no edge near.
  await at.row("P02").evaluate((node) => node.scrollIntoView({ block: "center" }));
  const near = await at.handle("P23").boundingBox();
  const end = await at.row("P02").boundingBox();
  if (!near || !end) throw new Error("not on show");
  await page.mouse.move(near.x + 5, near.y + 5);
  await page.mouse.down();
  await page.mouse.move(near.x + 5, end.y + end.height + 8, { steps: 4 });
  await page.mouse.up();
  await expect(at.part.getByTestId("arranged")).toContainText("P23");
  await expect(at.part.getByTestId("arranged")).toContainText("place 24 of 24. Saved.");
  expect((await at.order()).slice(-3)).toEqual(["P24", "P02", "P23"]);
  await expectClean(page, seen);
});

test("presses of Down made while a move is out are all taken, in one order after it, and Undo puts back where the row stood before them", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const site = await longList(request, headers, 6);
  const { seen, settled } = await open(page, account);
  const sent = sentOrders(page);
  await page.goto(`./geography/site/${site.hid}`);
  const at = longRows(page);
  await expect(at.row("P06")).toBeVisible();
  await settled();
  const going = await hold(page, "POST", ofPath("/contact-assignments/order"));
  await at.down("P01").focus();
  for (let press = 0; press < 4; press += 1) await page.keyboard.press("Enter");
  await expect.poll(going.asked).toBe(1);
  // Each press shows at once, and none is said to be dropped.
  expect(await at.order()).toEqual(["P02", "P03", "P04", "P05", "P01", "P06"]);
  await expect(at.part.locator(".alert")).toHaveCount(0);
  going();
  await expect(at.part.getByTestId("arranged")).toContainText("place 5 of 6. Saved.");
  expect(sent()).toBe(2);
  await settled();
  expect(await at.order()).toEqual(["P02", "P03", "P04", "P05", "P01", "P06"]);
  await expect(at.down("P01")).toBeFocused();
  await at.part.getByRole("button", { name: "Undo" }).click();
  await expect(at.part.getByTestId("arranged")).toContainText("place 1 of 6. Put back.");
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await expect(at.row("P06")).toBeVisible();
  expect(await at.order()).toEqual(["P01", "P02", "P03", "P04", "P05", "P06"]);
  await expectClean(page, seen);
});

test("Undo of a move is refused where somebody else changed the list since, though the page has read their change", async ({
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
  const reading = await hold(page, "GET", ofPath("/contact-assignments"));
  await press(at.down("Ada"));
  await expect(at.undo).toBeVisible();
  await expect.poll(reading.asked).toBeGreaterThan(0);
  // Somebody else puts Cy first: it alone changes, and shares the first place with Bo.
  const cy = list.row(list.made[2]?.hid ?? "");
  const data = { row_version: 1, priority: 1 };
  const theirs = await request.patch(`./api/v1${cy}`, { headers, data });
  expect(theirs.status()).toBe(200);
  reading();
  await expectOrder(at.rows, "Bo Cy Ada");
  await settled();
  const refused = answer(page, "POST", list.order);
  await at.undo.click();
  expect((await refused).status()).toBe(409);
  await expect(at.notice.locator(".alert-warn > p").first()).toHaveText(STALE);
  await expectOrder(at.rows, "Bo Cy Ada");
  // Their change is on show already: a move after Reload is sent.
  await at.notice.getByRole("button", { name: "Reload" }).click();
  await settled();
  await press(at.up("Ada"));
  await expect(at.said).toContainText("Saved.");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 POST"]);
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

test("an order over somebody else's change is refused whole, with Reload, and is then taken", async ({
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

  await press(at.up("Cy"));
  await expect(at.said).toContainText("place 1 of 2. Saved.");
  await expectOrder(at.rows, "Cy Ada");
  await expectClean(page, seen, ["409 POST"]);
});

test("two contacts that share a priority share it while a third goes past them, and Undo gives it back once one of them was moved", async ({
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
  // Up and Down pass both in one step, and so do the arrows and Move to place.
  await press(at.up("Cy"));
  await expectOrder(at.rows, "Cy Ada Bo");
  await expect(numbers).toHaveText(["1", "2", "2"]);
  await settled();
  await press(at.down("Cy"));
  await expectOrder(at.rows, "Ada Bo Cy");
  await expect(numbers).toHaveText(["1", "1", "2"]);
  await settled();
  await press(at.handle("Cy"), "Space");
  await page.keyboard.press("ArrowUp");
  await expectOrder(at.rows, "Cy Ada Bo");
  await page.keyboard.press("Space");
  await expect(numbers).toHaveText(["1", "2", "2"]);
  await settled();
  const cy = at.row("Cy");
  await press(at.toPlace("Cy"));
  await cy.getByLabel(/^Place of/).fill("2");
  await page.keyboard.press("Enter");
  await expect(at.said).toContainText("place 3 of 3. Saved.");
  await expect(numbers).toHaveText(["1", "1", "2"]);
  await settled();
  await press(at.up("Cy"));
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
