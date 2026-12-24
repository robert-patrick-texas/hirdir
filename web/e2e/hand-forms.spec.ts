// The browser scenarios of the forms written by hand on a record's page, as they answer in
// 0.9.24: pins of what each answers today, for the lane of 0.9.25 that keys each by its
// record's HID and has it take in the newer record (P-370, P-374 (1)).
//
//   For each form: somebody else changes the record while the page shows it, and a save
//   of the form is refused as stale, in today's words; once Reload has read the record
//   again, the same save, made again, is done. What the form keeps of what was typed once
//   the record is read again is not pinned: that changes.
//
//   0.9.25, round 2: three more scenarios at the end hold what changed. A form written by
//   hand keeps what is chosen in it while another form reads the record again, and takes
//   away a stale refusal, or "could not be reached", once the page has the newer record.
//   What is chosen and not changed follows the record read again after its own save.
//
//   The forms: an item's condition, its move to another state, its standing in a state,
//   its purchase line, its retirement and its return; the name and description of a group
//   of users; a place's move; an operator's hand-over, here Leave open; the master that is
//   seen of a stack; the side where a circuit's cost counts; and a user's retirement. Those
//   of a user's contact given or taken and of whom an agent answers to are pinned so in
//   forms-late.spec.ts.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes. The accounts it makes are put away at its end.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { openItemForm } from "./itemSteps";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change, goAhead, makePerson, putAway, read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";
import { ofPath } from "./tableActionSteps";

const suffix = mark("hand-forms");
const madeAccounts: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await putAway(request, await session(request, await accounts.of("hand-forms")), madeAccounts);
});

/** What a form says of a save refused as stale, today (P-374 (1)). */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/**
 * The refusal a form shows: the first paragraph of its notice. A stale save is a warning,
 * in orange; the server out of reach is an error, in red (P-387 (2)).
 */
function refusal(part: Locator, kind: "warn" | "error" = "warn"): Locator {
  return part.locator(`.alert-${kind} > p`).first();
}

/**
 * Press Reload under a stale refusal, and wait until the form has taken the record read
 * again: the refusal is gone then, today and once the form is keyed by its HID (P-374 (1)).
 */
async function reload(page: Page, part: Locator, path: string): Promise<void> {
  const reread = answer(page, "GET", path);
  await part.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(part)).toHaveCount(0);
}

/** Move an item to a state through the API, as somebody else would. */
async function moveTo(
  request: APIRequestContext,
  headers: Headers,
  hid: string,
  to: string,
  reason: string,
): Promise<void> {
  const item = await read<{ row_version: number }>(request, headers, `/items/${hid}`);
  const moved = await request.post(`./api/v1/items/${hid}/transition`, {
    headers,
    data: { row_version: item.row_version, to, reason },
  });
  expect(moved.status(), `move to ${to}: ${await moved.text()}`).toBe(200);
}

/** An item of the file's own, in a state, with its page open. */
async function openNewItem(
  page: Page,
  request: APIRequestContext,
  headers: Headers,
  key: string,
  state = "Delivered",
) {
  const hostname = `${suffix}-${key}`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: state });
  await page.goto(`./items/${item.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  return { hid: item.hid, path: `/items/${item.hid}` };
}

/** Somebody else changes the item's comments, which no form here shows, to new words each time. */
let changes = 0;
async function changeItem(request: APIRequestContext, headers: Headers, path: string) {
  changes += 1;
  await change(request, headers, "patch", path, {
    comments: `Changed by another admin ${suffix}, change ${changes}`,
  });
}

// Pins today's answer for 0.9.25 (P-370).
test("an item's condition: a save over another's change is refused as stale, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "condition");
  const form = await openItemForm(page, "Record the condition");
  await settled();
  await changeItem(request, headers, item.path);
  await form.getByLabel("Condition").selectOption({ index: 1 });
  const refused = answer(page, "PATCH", item.path);
  await form.getByRole("button", { name: "Save condition" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);

  await reload(page, form, item.path);
  await expect(page.getByTestId("condition")).toHaveAttribute("data-condition", "");
  await form.getByLabel("Condition").selectOption({ index: 1 });
  const chosen = await form.getByLabel("Condition").inputValue();
  const saved = answer(page, "PATCH", item.path);
  await form.getByRole("button", { name: "Save condition" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("condition")).toHaveAttribute("data-condition", chosen);
  await expect(refusal(form)).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("an item's move to another state: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "move");
  const form = await openItemForm(page, "Move to another state");
  await settled();
  await changeItem(request, headers, item.path);
  const move = async () => {
    await form.getByLabel("Move to").selectOption("Assigned");
    await form.getByLabel("Reason").selectOption({ label: "Received" });
    await form.getByRole("button", { name: "Move", exact: true }).click();
  };
  const refused = answer(page, "POST", `${item.path}/transition`);
  await move();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  await expect(page.getByTestId("state")).toHaveText("Delivered");

  await reload(page, form, item.path);
  await expect(page.getByTestId("state")).toHaveText("Delivered");
  await move();
  await expect(page.getByTestId("state")).toHaveText("Assigned");
  await expectClean(page, seen, ["409 POST"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("an item's standing in its state: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const hostname = `${suffix}-standing`;
  const made = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  for (const [to, reason] of [
    ["Assigned", "received"],
    ["Test", "staged"],
    ["Prod", "deployed"],
  ] as const) {
    await moveTo(request, headers, made.hid, to, reason);
  }
  const path = `/items/${made.hid}`;
  await page.goto(`.${path}`);
  await expect(page.getByTestId("disposition")).toHaveText("Production");
  const form = await openItemForm(page, "Change the disposition, Expected online or Watch");
  await settled();
  await changeItem(request, headers, path);
  const standing = async () => {
    await form.getByLabel("Disposition").selectOption("Spare");
    await form.getByLabel("Expected online").selectOption({ label: "No" });
    await form.getByRole("button", { name: "Save standing" }).click();
  };
  const refused = answer(page, "PATCH", path);
  await standing();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  await expect(page.getByTestId("disposition")).toHaveText("Production");

  await reload(page, form, path);
  await expect(page.getByTestId("intent")).toHaveText("Expected online");
  await standing();
  await expect(page.getByTestId("disposition")).toHaveText("Spare");
  await expect(page.getByTestId("intent")).toHaveText("Expected offline");
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("an item's retirement and its return: each refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "status");
  const part = region(page, "Retire");
  const retire = async () => {
    await part.getByRole("button", { name: "Retire item" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Retire item" }).click();
  };
  await settled();
  await changeItem(request, headers, item.path);
  const refused = answer(page, "POST", `${item.path}/retire`);
  await retire();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);

  await reload(page, part, item.path);
  await expect(part.getByRole("button", { name: "Retire item" })).toBeEnabled();
  await retire();
  const retired = region(page, "Retired");
  await expect(retired.getByRole("button", { name: "Bring back as active" })).toBeVisible();

  await settled();

  await changeItem(request, headers, item.path);
  const back = answer(page, "PATCH", item.path);
  await retired.getByRole("button", { name: "Bring back as active" }).click();
  expect((await back).status()).toBe(409);
  await expect(refusal(retired)).toHaveText(STALE);
  await reload(page, retired, item.path);
  await expect(retired.getByRole("button", { name: "Bring back as active" })).toBeEnabled();
  await retired.getByRole("button", { name: "Bring back as active" }).click();
  await expect(region(page, "Retire").getByRole("button", { name: "Retire item" })).toBeVisible();
  expect((await read<{ record_status: string }>(request, headers, item.path)).record_status).toBe(
    "active",
  );
  await expectClean(page, seen, ["409 POST", "409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("a group's name and description: a save over another's change is refused as stale, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const name = `Group ${suffix}`;
  const group = await make(request, headers, "/user-groups", { name, description: "First" });
  const path = `/user-groups/${group.hid}`;
  await page.goto(`./admin/groups/${group.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const form = region(page, "Name and description").locator("form");
  await settled();
  await change(request, headers, "patch", path, { description: "Second" });
  await form.getByLabel("Name").fill(`${name} renamed`);
  const refused = answer(page, "PATCH", path);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);

  await reload(page, form, path);
  await expect(form.getByLabel("Description")).toHaveValue("Second");
  await form.getByLabel("Name").fill(`${name} renamed`);
  const saved = answer(page, "PATCH", path);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: `${name} renamed` })).toBeVisible();
  expect(await read(request, headers, path)).toMatchObject({
    name: `${name} renamed`,
    description: "Second",
  });
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("an operator's hand-over, left open: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const kim = await makePerson(request, headers, suffix, "kim");
  madeAccounts.push(kim.user.hid);
  const [label] = kim.labels as [{ hid: string; label: string }];
  const path = `/operators/${label.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByTestId("operator-heading")).toContainText(label.label);
  const part = region(page, "Hand over, or leave open");
  await settled();
  await change(request, headers, "patch", path, {
    description: `Changed by another admin ${suffix}`,
  });
  const refused = answer(page, "PATCH", path);
  await part.getByRole("button", { name: "Leave open" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);

  await reload(page, part, path);
  await expect(part.getByRole("button", { name: "Leave open" })).toBeEnabled();
  await part.getByRole("button", { name: "Leave open" }).click();
  await expect(
    page.getByText(`${label.label} left open: nobody is behind it for now.`),
  ).toBeVisible();
  expect(
    (await read<{ contact_hid: string | null }>(request, headers, path)).contact_hid,
  ).toBeNull();
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("a user's retirement: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const ida = await makePerson(request, headers, suffix, "ida");
  madeAccounts.push(ida.user.hid);
  const path = `/users/${ida.user.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`./admin/users/${ida.user.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: ida.user.username })).toBeVisible();
  await region(page, "Retire").getByRole("button", { name: "Retire account" }).click();
  const ask = page.getByTestId("retire-person");
  await settled();
  await change(request, headers, "patch", path, { notes: `Changed by another admin ${suffix}` });
  const refused = answer(page, "POST", `${path}/retire`);
  await goAhead(ask).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(ask)).toHaveText(STALE);

  await reload(page, ask, path);
  await expect(goAhead(ask)).toBeEnabled();
  await goAhead(ask).click();
  await expect(page.getByTestId("user-state")).toHaveText("Retired");
  await expectClean(page, seen, ["409 POST"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("a place's move: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const from = `Region A ${suffix}`;
  const to = `Region B ${suffix}`;
  const name = `Site ${suffix}`;
  const first = await make(request, headers, "/regions", { name: from });
  await make(request, headers, "/regions", { name: to });
  const site = await make(request, headers, "/sites", { name, region_hid: first.hid });
  const path = `/sites/${site.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/site/${site.hid}`);
  await expect(page.getByTestId("place-path")).toHaveText(`${from} > ${name}`);
  const part = region(page, "Move");
  const move = async () => {
    await part.getByLabel("Region").selectOption({ label: to });
    await part.getByRole("button", { name: "Move site" }).click();
  };
  await settled();
  await change(request, headers, "patch", path, { notes: `Changed by another admin ${suffix}` });
  const refused = answer(page, "PATCH", path);
  await move();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);
  await expect(page.getByTestId("place-path")).toHaveText(`${from} > ${name}`);

  await reload(page, part, path);
  await move();
  await expect(page.getByTestId("place-path")).toHaveText(`${to} > ${name}`);
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("an item's purchase line: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${suffix}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${suffix}`,
  });
  const reference = `REQ-${suffix}`;
  await make(request, headers, "/purchase-requests", {
    reference,
    status: "ordered",
    lines: [{ catalog_entry_hid: model.hid, quantity: 2 }],
  });
  const line = `${reference}/1`;
  const hostname = `${suffix}-purchase`;
  const item = await make(request, headers, "/items", {
    hostname,
    lifecycle_state: "Delivered",
    catalog_entry_hid: model.hid,
  });
  const path = `/items/${item.hid}`;
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  const purchase = region(page, "Purchase");
  const form = page.getByTestId("set-purchase-line");
  // Today the form closes when the item is read again; P-374 (1) keeps it open. Either way
  // it is opened here, and the line is chosen again.
  const name = async () => {
    const opens = purchase.getByRole("button", { name: "Name the line it arrived on" });
    if (await opens.isVisible()) await opens.click();
    await form.getByLabel("Purchase line", { exact: true }).fill(line);
    await form
      .getByRole("list", { name: "Lines that match" })
      .getByRole("button", { name: new RegExp(`^${line} · `) })
      .click();
    await form.getByRole("button", { name: "Save" }).click();
  };
  await settled();
  await changeItem(request, headers, path);
  const refused = answer(page, "PATCH", path);
  await name();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  await expect(page.getByTestId("item-purchase-line")).toHaveText("No line of a purchase request");

  await reload(page, form, path);
  const saved = answer(page, "PATCH", path);
  await name();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("item-purchase-line")).toContainText(line);
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("a stack's master that is seen: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const members = [`${suffix}-member-1`, `${suffix}-member-2`];
  const made = [];
  for (const hostname of members) {
    made.push(await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" }));
  }
  const name = `${suffix}-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: made.map((member) => ({ item_hid: member.hid })),
  });
  const path = `/device-groups/${stack.hid}`;
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const part = region(page, "Master seen");
  const record = async () => {
    await part.getByLabel("Member seen as master").selectOption({ label: `2: ${members[1]}` });
    await part.getByRole("button", { name: "Record master seen" }).click();
  };
  await settled();
  await change(request, headers, "patch", path, { expected_members: 2 });
  const refused = answer(page, "PATCH", path);
  await record();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);
  await expect(page.getByTestId("group-observed-master")).toHaveText("Nobody has recorded one");

  await reload(page, part, path);
  const saved = answer(page, "PATCH", path);
  await record();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("group-observed-master")).toContainText(members[1] ?? "");
  await expectClean(page, seen, ["409 PATCH"]);
});

// Pins today's answer for 0.9.25 (P-370).
test("the side where a circuit's cost counts: refused as stale over another's change, and done after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const top = await make(request, headers, "/regions", { name: `Counts ${suffix}` });
  const site = await make(request, headers, "/sites", {
    name: `Counts ${suffix}`,
    region_hid: top.hid,
  });
  const room = await make(request, headers, "/locations", {
    name: `Counts ${suffix}`,
    site_hid: site.hid,
  });
  const name = `${suffix} counts`;
  const circuit = await make(request, headers, "/circuits", {
    name,
    a_location_hid: room.hid,
    z_note: "carrier network",
  });
  const path = `/circuits/${circuit.hid}`;
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const part = region(page, "Where it counts");
  const counts = page.getByTestId("counts-at");
  await expect(counts).toHaveAttribute("data-side", "a");
  await settled();
  await change(request, headers, "patch", path, {
    billing_account: `Changed by another admin ${suffix}`,
  });
  const refused = answer(page, "PATCH", path);
  await part.getByRole("button", { name: "Count it at the Z side" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);
  await expect(counts).toHaveAttribute("data-side", "a");

  await reload(page, part, path);
  const saved = answer(page, "PATCH", path);
  await part.getByRole("button", { name: "Count it at the Z side" }).click();
  expect((await saved).status()).toBe(200);
  await expect(counts).toHaveAttribute("data-side", "z");
  await expectClean(page, seen, ["409 PATCH"]);
});

// 0.9.25 (P-374 (1)): a form written by hand takes in the record read again, as a form of
// details does. What is chosen in it stays while another form's save reads the record again,
// and a stale refusal, or "could not be reached", goes once it has the newer record.
test("what is chosen to move an item stays while another form reads the item again, and a stale refusal goes then", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "keeps");
  const moving = await openItemForm(page, "Move to another state");
  const condition = await openItemForm(page, "Record the condition");
  await settled();
  await moving.getByLabel("Move to").selectOption("Assigned");
  await moving.getByLabel("Reason").selectOption({ label: "Received" });
  // The condition's save reads the item again: what is chosen to move it stays.
  const saved = answer(page, "PATCH", item.path);
  const reread = answer(page, "GET", item.path);
  await condition.getByLabel("Condition").selectOption({ index: 1 });
  await condition.getByRole("button", { name: "Save condition" }).click();
  expect((await saved).status()).toBe(200);
  expect((await reread).status()).toBe(200);
  await expect(page.getByTestId("condition")).not.toHaveAttribute("data-condition", "");
  await expect(moving.getByLabel("Move to")).toHaveValue("Assigned");
  await expect(moving.getByLabel("Reason")).not.toHaveValue("");

  // Somebody else changes the item: the move is refused as stale.
  await settled();
  await changeItem(request, headers, item.path);
  const refused = answer(page, "POST", `${item.path}/transition`);
  await moving.getByRole("button", { name: "Move", exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(moving)).toHaveText(STALE);
  // The condition is refused too. Its Reload reads the item again: the move's refusal goes,
  // and what is chosen to move it stays.
  const alsoRefused = answer(page, "PATCH", item.path);
  await condition.getByLabel("Condition").selectOption({ index: 2 });
  await condition.getByRole("button", { name: "Save condition" }).click();
  expect((await alsoRefused).status()).toBe(409);
  await reload(page, condition, item.path);
  await expect(refusal(moving)).toHaveCount(0);
  await expect(moving.getByLabel("Move to")).toHaveValue("Assigned");
  const moved = answer(page, "POST", `${item.path}/transition`);
  await moving.getByRole("button", { name: "Move", exact: true }).click();
  expect((await moved).status()).toBe(200);
  await expect(page.getByTestId("state")).toHaveText("Assigned");
  await expectClean(page, seen, ["409 POST", "409 PATCH"]);
});

test("the region chosen to move a place stays while another form's save reads the place again, and 'could not be reached' goes then", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const from = `Region E ${suffix}`;
  const to = `Region F ${suffix}`;
  const name = `Site kept ${suffix}`;
  const first = await make(request, headers, "/regions", { name: from });
  const second = await make(request, headers, "/regions", { name: to });
  const site = await make(request, headers, "/sites", { name, region_hid: first.hid });
  const path = `/sites/${site.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/site/${site.hid}`);
  await expect(page.getByTestId("place-path")).toHaveText(`${from} > ${name}`);
  const move = region(page, "Move");
  const details = region(page, "Details").locator("form");
  await settled();
  // The move gets no answer: it is not sent, as when the server is out of reach.
  let lost = false;
  await page.route(`**/api/v1${path}`, async (route) => {
    if (lost || route.request().method() !== "PATCH") return route.fallback();
    lost = true;
    await route.abort("connectionreset");
  });
  await move.getByLabel("Region").selectOption({ label: to });
  await move.getByRole("button", { name: "Move site" }).click();
  await expect(refusal(move, "error")).toContainText("The server could not be reached.");

  // The notes are saved in Details, and the place is read again: the region chosen stays,
  // and what the move said goes.
  const saved = answer(page, "PATCH", path);
  const reread = answer(page, "GET", path);
  await details.getByLabel("Notes").fill(`Dock B ${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  expect((await reread).status()).toBe(200);
  await expect(refusal(move, "error")).toHaveCount(0);
  await expect(move.getByLabel("Region")).toHaveValue(second.hid);
  await move.getByRole("button", { name: "Move site" }).click();
  await expect(page.getByTestId("place-path")).toHaveText(`${to} > ${name}`);
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen);
});

// 0.9.25 (P-374 (1)): the part of what is seen on an item's page is no longer made anew for
// each version of the item, so the status chosen in it follows the item read again, as a
// form of details does, until it is changed here.
test("what is seen of an item, recorded and then cleared: the status chosen follows the item read again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "seen");
  const part = await openItemForm(page, "Record what is seen");
  const status = part.getByLabel("Observed status");
  await settled();
  await status.selectOption("online");
  const recorded = answer(page, "PATCH", item.path);
  await openItemForm(page, "Record what is seen");
  await part.getByRole("button", { name: "Record what is seen" }).click();
  expect((await recorded).status()).toBe(200);
  await expect(page.getByTestId("observed")).toHaveAttribute("data-observed", "online");
  await expect(status).toHaveValue("online");

  const cleared = answer(page, "PATCH", item.path);
  await part.getByRole("button", { name: "Clear what is seen" }).click();
  expect((await cleared).status()).toBe(200);
  await expect(page.getByTestId("observed")).toHaveAttribute("data-observed", "");
  await expect(status).toHaveValue("");
  await openItemForm(page, "Record what is seen");
  await expect(part.getByRole("button", { name: "Record what is seen" })).toBeDisabled();
  await expectClean(page, seen);
});

// 0.9.25, round 4: Reload takes away a stale refusal in every form, also one that came after
// the page had read the newer record: Reload then reads the same version again, and no newer
// one comes to take the refusal away (P-374 (1)).
test("Reload takes away a stale refusal that came after the page had read the newer item", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "late-stale");
  const part = await openItemForm(page, "Record what is seen");
  await settled();
  // What is seen is sent at the item's first version, and held back until somebody else has
  // changed the item and the page has read it, as it does once an address is added.
  const letGo = await hold(page, "PATCH", ofPath(item.path));
  await part.getByLabel("Observed status").selectOption("online");
  await openItemForm(page, "Record what is seen");
  await part.getByRole("button", { name: "Record what is seen" }).click();
  await expect.poll(letGo.asked).toBe(1);
  await change(request, headers, "patch", item.path, { condition: "good" });
  const addresses = region(page, "Addresses");
  await addresses.getByRole("button", { name: "Add an address" }).click();
  const form = region(page, "New address");
  await form.getByLabel("Address (required)").fill("2001:db8:a2::10");
  const reread = answer(page, "GET", item.path);
  await form.getByRole("button", { name: "Add address" }).click();
  expect((await reread).status()).toBe(200);
  await expect(page.getByTestId("condition")).toHaveAttribute("data-condition", "good");
  const refused = answer(page, "PATCH", item.path);
  letGo();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);

  await reload(page, part, item.path);
  await part.getByLabel("Observed status").selectOption("online");
  const recorded = answer(page, "PATCH", item.path);
  await openItemForm(page, "Record what is seen");
  await part.getByRole("button", { name: "Record what is seen" }).click();
  expect((await recorded).status()).toBe(200);
  await expect(page.getByTestId("observed")).toHaveAttribute("data-observed", "online");
  await expectClean(page, seen, ["409 PATCH"]);
});

// 0.9.25, round 4: Record the hardware seen takes in the item read again, as the forms of
// P-374 (1) do: its stale refusal goes once another form's Reload reads the newer item, and
// what was typed in it stays.
test("a stale refusal under Record the hardware seen goes once another form's Reload reads the item", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const item = await openNewItem(page, request, headers, "hardware");
  const condition = await openItemForm(page, "Record the condition");
  await settled();
  await region(page, "Hardware seen")
    .getByRole("button", { name: "Record the hardware seen" })
    .click();
  const form = region(page, "Record the hardware seen");
  const vendor = `Vendor ${suffix}`;
  await form.getByLabel("Vendor seen").fill(vendor);
  await changeItem(request, headers, item.path);
  const refused = answer(page, "PATCH", item.path);
  await form.getByRole("button", { name: "Record", exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);

  // The condition is refused too. Its Reload reads the item again: the refusal under the
  // hardware goes, and the vendor typed stays.
  const alsoRefused = answer(page, "PATCH", item.path);
  await condition.getByLabel("Condition").selectOption({ index: 1 });
  await condition.getByRole("button", { name: "Save condition" }).click();
  expect((await alsoRefused).status()).toBe(409);
  await reload(page, condition, item.path);
  await expect(refusal(form)).toHaveCount(0);
  await expect(form.getByLabel("Vendor seen")).toHaveValue(vendor);
  const recorded = answer(page, "PATCH", item.path);
  await form.getByRole("button", { name: "Record", exact: true }).click();
  expect((await recorded).status()).toBe(200);
  await expect(page.getByTestId("hardware-beside")).toContainText(vendor);
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

// 0.9.25, round 4: In force on a place's page takes in the place read again: a stale refusal
// of "Use the instructions from … again" goes once another form's Reload reads the newer place.
test("a stale refusal under In force goes once another form's Reload reads the place", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const top = `Region G ${suffix}`;
  const first = await make(request, headers, "/regions", {
    name: top,
    ship_instructions: "Ring the bell",
  });
  const site = await make(request, headers, "/sites", {
    name: `Site G ${suffix}`,
    region_hid: first.hid,
    ship_instructions: "Use the side door",
  });
  const path = `/sites/${site.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/site/${site.hid}`);
  const part = region(page, "In force");
  const again = part.getByRole("button", { name: `Use the instructions from ${top} again` });
  await expect(again).toBeVisible();
  const details = region(page, "Details").locator("form");
  await settled();
  await change(request, headers, "patch", path, { notes: `Changed by another admin ${suffix}` });
  const refused = answer(page, "PATCH", path);
  await again.click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);

  // Details is refused too. Its Reload reads the place again: the refusal under In force goes.
  const alsoRefused = answer(page, "PATCH", path);
  await details.getByLabel("Notes").fill(`Dock C ${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await alsoRefused).status()).toBe(409);
  await reload(page, details, path);
  await expect(refusal(part)).toHaveCount(0);
  const saved = answer(page, "PATCH", path);
  await again.click();
  expect((await saved).status()).toBe(200);
  expect(
    (await read<{ ship_instructions: string | null }>(request, headers, path)).ship_instructions,
  ).toBeNull();
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

// 0.9.25, round 4: what is seen of a stack follows the rule it follows on an item's page: the
// status chosen stays while another form's save reads the stack again (P-374 (1)).
test("the status chosen under what is seen of a stack stays while Details reads the stack again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const member = await make(request, headers, "/items", {
    hostname: `${suffix}-seen-member`,
    lifecycle_state: "Delivered",
  });
  const name = `${suffix}-seen-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: [{ item_hid: member.hid }],
  });
  const path = `/device-groups/${stack.hid}`;
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const part = region(page, "Record what is seen of the stack");
  const status = part.getByLabel("Observed status");
  const details = region(page, "Details").locator("form");
  await settled();
  await status.selectOption("degraded");
  const saved = answer(page, "PATCH", path);
  const reread = answer(page, "GET", path);
  await details.locator('[name="expected_members"]').fill("2");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  expect((await reread).status()).toBe(200);
  await expect(page.getByText("Group saved.")).toBeVisible();
  await expect(status).toHaveValue("degraded");
  const recorded = answer(page, "PATCH", path);
  await part.getByRole("button", { name: "Record what is seen" }).click();
  expect((await recorded).status()).toBe(200);
  await expect(page.getByTestId("observed")).toHaveAttribute("data-observed", "degraded");
  await expectClean(page, seen);
});
