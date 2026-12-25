// The browser scenarios of 0.9.34 of the values of an item and of a circuit that are changed
// where they stand (P-401). What a box does is in in-place.spec.ts, on the page of a place.
//
//   On the page of an item: the name, whose box says that imports find an item by it, the asset
//   tag, the description, the comments and the condition. The owner, the operator and the
//   location are looked for as they are typed. One that is inherited says from where, and only a
//   pick makes it the item's own. On the page of a circuit: the description and the notes.
//   Nothing else is changed in place, View-only changes nothing, and nothing scrolls sideways.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { openPart, part } from "./itemSteps";
import { open, press, saves } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { noSidewaysScroll } from "./structure";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";
import { ofPath } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("item-in-place");
});

const NOT_CHOSEN = "Not saved: choose a value from the list, or press Escape.";

/** A value of the record called so, among the facts given: how it reads, its button, its box. */
function value(within: Locator, label: string, of: string) {
  const name = `${label} of ${of}`;
  return {
    open: within.getByRole("button", { name: `Change ${name}`, exact: true }),
    box: within.getByLabel(name, { exact: true }).and(within.locator("input, textarea")),
  };
}

const shown = (within: Locator, field: string) => within.getByTestId(`in-place-${field}`);

/** An item within another, which gives it an owner, an operator and a location. */
async function records(request: APIRequestContext, headers: Headers) {
  const add = async (path: string, data: unknown) => (await make(request, headers, path, data)).hid;
  const region = await add("/regions", { name: `Works ${id}` });
  const site = await add("/sites", { name: `Campus ${id}`, region_hid: region });
  const room = await add("/locations", { name: `Room 1 ${id}`, site_hid: site });
  const other = await add("/locations", { name: `Room 2 ${id}`, site_hid: site, code: "R2" });
  const owner = await add("/owners", { label: `Network ${id}` });
  const services = await add("/owners", { label: `Services ${id}` });
  const operator = await add("/operators", { label: `${id}-ka` });
  const second = await add("/operators", { label: `${id}-lo` });
  const chassis = await add("/items", {
    hostname: `${id}-chassis`,
    owner_hid: owner,
    operator_hid: operator,
    location_hid: room,
  });
  const card = await add("/items", { name: `${id}-card`, parent_item_hid: chassis });
  return { site, room, other, owner, services, operator, second, chassis, card };
}

interface Item {
  name: string | null;
  asset_tag: string | null;
  description: string | null;
  comments: string | null;
  condition: string | null;
  owner_hid: string | null;
  operator_hid: string | null;
  location_hid: string | null;
}

async function openItem(page: Page, hid: string, name: string) {
  await page.goto(`./items/${hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const all = await openPart(page, "All facts");
  return { all, facts: page.getByTestId("item-facts") };
}

test("the name, the texts and the condition of an item are changed where they stand, and the name says that imports find the item by it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const host = `${id}-sw`;
  const { hid } = await make(request, headers, "/items", { hostname: host });
  const { seen, settled } = await open(page, account);
  const path = `/items/${hid}`;
  const now = () => read<Item>(request, headers, path);
  const { all, facts } = await openItem(page, hid, host);
  await settled();
  const sent = saves(page, path);

  // The name: its box says what else a change of it touches, before it is changed.
  const called = `Core ${id}`;
  const name = value(all, "Name", host);
  await press(name.open);
  await expect(name.box).toBeFocused();
  await expect(all.getByText("Imports find an item by its name")).toBeVisible();
  await name.box.fill(called);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(called);
  await expect(shown(all, "name")).toContainText(called);
  expect((await now()).name).toBe(called);
  await settled();
  await press(all.getByRole("button", { name: "Undo", exact: true }));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(host);
  expect((await now()).name).toBeNull();
  await settled();

  for (const [label, field, text] of [
    ["Asset tag", "asset_tag", `AT-${id}`],
    ["Description", "description", "By the door"],
    ["Comments", "comments", "Rack 2"],
  ] as const) {
    const one = value(all, label, host);
    await press(one.open);
    await one.box.fill(text);
    // Left, it is saved as well as by Enter.
    const saved = answer(page, "PATCH", path);
    await page.keyboard.press("Tab");
    expect((await saved).status(), label).toBe(200);
    await expect(shown(all, field)).toContainText(text);
    expect((await now())[field]).toBe(text);
    await settled();
  }

  // The condition stands among the facts at the top.
  await expect(shown(facts, "condition")).toContainText("Nobody has said");
  const condition = value(facts, "Condition", host);
  await condition.open.click();
  await condition.box.pressSequentially("goo");
  await expect(facts.getByRole("option")).toHaveText(["Good"]);
  await page.keyboard.press("Enter");
  await expect(shown(facts, "condition")).toHaveText(/^Good ✎/);
  expect((await now()).condition).toBe("good");
  await expect(part(page, "Condition and health").locator("> details > summary")).toContainText(
    "condition good",
  );
  expect(sent.map(({ row_version, ...one }) => one)).toEqual([
    { name: called },
    { name: null },
    { asset_tag: `AT-${id}` },
    { description: "By the door" },
    { comments: "Rack 2" },
    { condition: "good" },
  ]);
  await expectClean(page, seen);
});

test("an inherited owner, operator and location say from where, only a pick makes one the item's own, and None of its own gives it up", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const made = await records(request, headers);
  const card = `${id}-card`;
  const { seen, settled } = await open(page, account);
  const path = `/items/${made.card}`;
  const now = () => read<Item>(request, headers, path);
  const { all, facts } = await openItem(page, made.card, card);
  await settled();
  const sent = saves(page, path);
  const from = `the item ${id}-chassis`;
  await expect(shown(facts, "owner_hid")).toContainText(`Network ${id} · inherited from ${from}`);
  await expect(shown(facts, "location_hid")).toContainText(`inherited from ${from}`);

  for (const [label, field, theirs, typed, pick, own] of [
    ["Owner", "owner_hid", `Network ${id}`, "serv", `Services ${id}`, made.services],
    ["Operator", "operator_hid", `${id}-ka`, `${id}-l`, `${id}-lo · open`, made.second],
    ["Location", "location_hid", `Room 1 ${id}`, `Room 2 ${id}`, `Room 2 ${id}`, made.other],
  ] as const) {
    const one = value(all, label, card);
    // It opens empty, and says what it has and from where. Left so, nothing is sent.
    await press(one.open);
    await expect(one.box).toBeFocused();
    await expect(one.box).toHaveValue("");
    await expect(shown(all, field)).toHaveCount(0);
    await expect(
      all.getByText(new RegExp(`Inherits “.*${theirs}.*” from ${from}\\.`)),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(one.box).toHaveCount(0);
    expect(sent).toEqual([]);

    // A part of its name finds it, and only a pick takes it.
    await press(one.open);
    await one.box.fill(typed);
    const option = all.getByRole("option").filter({ hasText: pick });
    await expect(option).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(all.getByText(NOT_CHOSEN)).toBeVisible();
    expect(sent).toEqual([]);
    await one.box.focus();
    await expect(option).toBeVisible();
    await option.click();
    await expect(shown(all, field)).toContainText(pick.replace(" · open", ""));
    await expect(shown(all, field)).not.toContainText("Inherited");
    expect((await now())[field]).toBe(own);
    await settled();
    // What it reads as is a link still, which a press follows; the button alone opens the box.
    await expect(shown(all, field).getByRole("link").first()).toContainText(
      pick.replace(" · open", ""),
    );

    // None of its own gives it up again: typed in full it is certain.
    await press(one.open);
    await expect(all.getByRole("option").first()).toHaveText("None of its own");
    await one.box.fill("none of its own");
    const cleared = answer(page, "PATCH", path);
    await page.keyboard.press("Enter");
    expect((await cleared).status()).toBe(200);
    await expect(shown(all, field)).toContainText(theirs);
    await expect(shown(all, field)).toContainText(`Inherited from ${from}`);
    expect((await now())[field]).toBeNull();
    await settled();
    // And Undo puts back the pick.
    await press(all.getByRole("button", { name: "Undo", exact: true }));
    await expect(shown(all, field)).toContainText(pick.replace(" · open", ""));
    expect((await now())[field]).toBe(own);
    await settled();
    expect(sent.splice(0).map((body) => body[field])).toEqual([own, null, own]);
  }
  await expectClean(page, seen);
});

test("a location that is looked for is taken once it is found: not by Enter before the answer, and by its whole path on leaving", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const made = await records(request, headers);
  const host = `${id}-chassis`;
  const { seen, settled } = await open(page, account);
  const path = `/items/${made.chassis}`;
  const now = async () => (await read<Item>(request, headers, path)).location_hid;
  const { facts } = await openItem(page, made.chassis, host);
  await settled();
  const sent = saves(page, path);
  const location = value(facts, "Location", host);
  const whole = `Works ${id} > Campus ${id} > Room 2 ${id}`;

  // A word that nothing matches is said, and is not saved.
  await location.open.click();
  await expect(location.box).toHaveValue(`Works ${id} > Campus ${id} > Room 1 ${id}`);
  await location.box.fill(`Nowhere ${id}`);
  await expect(facts.getByText("No location matches.")).toBeVisible();

  // Enter while the search is out searches, and takes nothing.
  const finding = await hold(page, "POST", /\/api\/v1\/locations\/query$/);
  await location.box.fill("R2");
  await page.keyboard.press("Enter");
  await expect.poll(finding.asked).toBeGreaterThan(0);
  await expect(facts.getByText("Searching…")).toBeVisible();
  await expect(facts.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Enter");
  expect(sent).toEqual([]);
  finding();
  await page.unrouteAll({ behavior: "wait" });
  // Its code finds it too, though its path does not hold the code. Of others with that code it
  // is told by its path.
  await location.box.fill(`${id} R2`);
  await expect(facts.getByRole("option")).toHaveText([whole]);
  await page.keyboard.press("Enter");
  await expect(shown(facts, "location_hid")).toContainText("Room 2");
  expect(await now()).toBe(made.other);
  await settled();

  // Its whole path is certain, though the box is left before the search has answered: of a room
  // that the page has not seen yet.
  const third = await make(request, headers, "/locations", {
    name: `Room 3 ${id}`,
    site_hid: made.site,
  });
  await location.open.click();
  const looking = await hold(page, "POST", /\/api\/v1\/locations\/query$/);
  await location.box.fill(whole.replace("Room 2", "Room 3"));
  await page.keyboard.press("Tab");
  await expect.poll(looking.asked).toBeGreaterThan(0);
  expect(sent).toHaveLength(1);
  const saved = answer(page, "PATCH", path);
  looking();
  expect((await saved).status()).toBe(200);
  await expect(shown(facts, "location_hid")).toContainText("Room 3");
  expect(await now()).toBe(third.hid);
  expect(sent).toHaveLength(2);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a value that was not sent, as another change was under way, is sent as its box is left again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const host = `${id}-sw`;
  const { hid } = await make(request, headers, "/items", { hostname: host });
  const { seen, settled } = await open(page, account);
  const path = `/items/${hid}`;
  const { all, facts } = await openItem(page, hid, host);
  await settled();
  const sent = saves(page, path);
  const tag = value(all, "Asset tag", host);
  const NOT_SENT = "Not sent: another change is under way";
  /** Save an asset tag that the server is slow to take, and answer what lets it go. */
  const slowly = async (text: string) => {
    const saving = await hold(page, "PATCH", ofPath(path));
    await press(tag.open);
    await tag.box.fill(text);
    await page.keyboard.press("Enter");
    await expect.poll(saving.asked).toBe(1);
    return async () => {
      saving();
      await expect(shown(all, "asset_tag")).toContainText(text);
      await page.unrouteAll({ behavior: "wait" });
      await settled();
    };
  };

  // A value from a list: left again with nothing typed anew, it is saved.
  let taken = await slowly(`AT-1-${id}`);
  const condition = value(facts, "Condition", host);
  await condition.open.click();
  await condition.box.fill("good");
  await page.keyboard.press("Tab");
  await expect(facts.getByText(NOT_SENT)).toBeVisible();
  await taken();
  await condition.box.focus();
  let saved = answer(page, "PATCH", path);
  await page.keyboard.press("Tab");
  expect((await saved).status()).toBe(200);
  await expect(shown(facts, "condition")).toHaveText(/^Good ✎/);
  await settled();

  // A text, left by a link: the page goes on once it is stored.
  taken = await slowly(`AT-2-${id}`);
  const description = value(all, "Description", host);
  await description.open.click();
  await description.box.fill("By the door");
  await page.keyboard.press("Tab");
  await expect(all.getByText(NOT_SENT)).toBeVisible();
  await taken();
  saved = answer(page, "PATCH", path);
  const items = page
    .getByRole("navigation", { name: "Path to the item" })
    .getByRole("link", { name: "Items" });
  await items.click();
  expect((await saved).status()).toBe(200);
  await expect(page).toHaveURL(/\/items(\?.*)?$/);

  // The link pressed while the other change is out still: both are stored, and the page goes on.
  await openItem(page, hid, host);
  await settled();
  const saving = await hold(page, "PATCH", ofPath(path));
  await press(tag.open);
  await tag.box.fill(`AT-3-${id}`);
  await page.keyboard.press("Enter");
  await expect.poll(saving.asked).toBe(1);
  await description.open.click();
  await description.box.fill("By the window");
  await page.keyboard.press("Tab");
  await expect(all.getByText(NOT_SENT)).toBeVisible();
  await items.click();
  await expect(all.getByText("Saving…").first()).toBeVisible();
  saving();
  await expect(page).toHaveURL(/\/items(\?.*)?$/);
  await page.unrouteAll({ behavior: "wait" });
  expect(sent.map(({ row_version, ...one }) => one)).toEqual([
    { asset_tag: `AT-1-${id}` },
    { condition: "good" },
    { asset_tag: `AT-2-${id}` },
    { description: "By the door" },
    { asset_tag: `AT-3-${id}` },
    { description: "By the window" },
  ]);

  // The other change is refused: the text is sent all the same, and the page goes on.
  const other = await make(request, headers, "/items", { asset_tag: `AT-4-${id}` });
  expect(other.hid).not.toBe(hid);
  await openItem(page, hid, host);
  await settled();
  const refused = await hold(page, "PATCH", ofPath(path));
  await press(tag.open);
  await tag.box.fill(`AT-4-${id}`);
  await page.keyboard.press("Enter");
  await expect.poll(refused.asked).toBe(1);
  await description.open.click();
  await description.box.fill("By the stairs");
  await page.keyboard.press("Tab");
  await expect(all.getByText(NOT_SENT)).toBeVisible();
  saved = page.waitForResponse(
    (one) =>
      one.request().method() === "PATCH" && one.request().postData()?.includes("stairs") === true,
  );
  await items.click();
  refused();
  expect((await saved).status()).toBe(200);
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/items(\?.*)?$/);
  await page.unrouteAll({ behavior: "wait" });

  // A word that names no value, once the other change is over: nothing is out, and the page says so.
  await openItem(page, hid, host);
  await settled();
  taken = await slowly(`AT-5-${id}`);
  await condition.open.click();
  await condition.box.fill("degraded");
  await page.keyboard.press("Tab");
  await expect(facts.getByText(NOT_SENT)).toBeVisible();
  await taken();
  await condition.box.fill("zzz");
  await items.click();
  await expect(
    facts.getByTestId("page-waits").filter({ hasText: "This page stays open" }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expectClean(page, seen, ["409 PATCH"]);
});

test("only these facts of an item and of a circuit are changed in place, View-only changes none, and an open box scrolls nothing sideways", async ({
  page,
  account,
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const made = await records(request, headers);
  const host = `${id}-chassis`;
  const circuit = `Uplink ${id}`;
  const line = await make(request, headers, "/circuits", {
    name: circuit,
    a_location_hid: made.room,
    z_note: "elsewhere",
    description: "To the exchange",
  });
  const { seen, settled } = await open(page, account);
  const inPlace = (within: Page | Locator) =>
    within
      .getByTestId(/^in-place-/)
      .evaluateAll((all) => all.map((one) => one.getAttribute("data-testid")?.slice(9)));

  const { all, facts } = await openItem(page, made.chassis, host);
  expect(await inPlace(facts)).toEqual(["condition", "location_hid", "owner_hid"]);
  expect(await inPlace(all)).toEqual([
    "name",
    "asset_tag",
    "owner_hid",
    "operator_hid",
    "location_hid",
    "watch",
    "description",
    "comments",
  ]);
  expect(await inPlace(page)).toHaveLength(11);
  for (const width of [1351, 1265, 360]) {
    await page.setViewportSize({ width, height: 640 });
    for (const [within, label] of [
      [facts, "Location"],
      [facts, "Owner"],
      [facts, "Condition"],
      [all, "Name"],
      [all, "Comments"],
    ] as const) {
      const one = value(within, label, host);
      await one.open.click();
      await expect(one.box).toBeFocused();
      await expect(within.getByText("Escape puts it back.")).toBeVisible();
      await noSidewaysScroll(page);
      await one.box.press("Escape");
      await expect(one.box).toHaveCount(0);
    }
  }

  // A circuit: its description and its notes, and nothing else.
  await page.setViewportSize({ width: 1351, height: 640 });
  await page.goto(`./circuits/${line.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: circuit })).toBeVisible();
  const its = await openPart(page, "All facts");
  expect(await inPlace(page)).toEqual(["description", "notes"]);
  await settled();
  const path = `/circuits/${line.hid}`;
  for (const [label, field, text] of [
    ["Description", "description", "To the exchange, by the river"],
    ["Notes", "notes", "Ask for the night desk"],
  ] as const) {
    const one = value(its, label, circuit);
    await press(one.open);
    await one.box.fill(text);
    const saved = answer(page, "PATCH", path);
    await page.keyboard.press("Enter");
    expect((await saved).status()).toBe(200);
    await expect(shown(its, field)).toContainText(text);
    expect((await read<Record<string, unknown>>(request, headers, path))[field]).toBe(text);
    await settled();
  }
  await expectClean(page, seen);

  const viewer = await createAccount(request, `e2e-${id}-viewer`, "viewer");
  const context = await browser.newContext();
  try {
    const own = await context.newPage();
    const watched = await watch(context);
    await signIn(own, viewer);
    await openItem(own, made.chassis, host);
    expect(await inPlace(own)).toEqual([]);
    await expect(own.getByTestId("watch-fact")).toHaveText("Full");
    await expect(own.getByTestId("item-facts")).toContainText(`Network ${id}`);
    await expect(own.getByRole("button", { name: /^Change / })).toHaveCount(0);
    await own.goto(`./circuits/${line.hid}`);
    await expect(await openPart(own, "All facts")).toContainText("Ask for the night desk");
    expect(await inPlace(own)).toEqual([]);
    await expectClean(own, watched);
  } finally {
    await context.close();
  }
});
