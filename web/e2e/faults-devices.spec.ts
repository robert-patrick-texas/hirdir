// The faults found on the pages of devices while 0.9.33 was made, each with the scenario that
// found it (P-397). The file keeps the rules of support.ts: an Admin of its own, and its mark in
// every name. Rule 5: the scenario of a list of choices adds values to the list
// `replacement_reason`, never offered, as they are not active, and removes them at the end, as
// table-action.spec.ts does.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { answer } from "./answers";
import { expectKeyboardOn, open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";
import { retireSystems } from "./systemSteps";
import { NOT_SENT, ofPath, refusal } from "./tableActionSteps";

const UNDER_WAY = "Not sent: another change is under way. Try again.";
const REMOVED = "Not saved: someone else removed it.";

let id: string;
test.beforeEach(() => {
  id = mark("faults-devices");
});

/** Count the requests of one method to a path. */
function counted(page: Page, method: string, path: string): () => number {
  let sent = 0;
  page.on("request", (one) => {
    if (one.method() === method && ofPath(path).test(one.url())) sent += 1;
  });
  return () => sent;
}

/** Somebody else changes a record, at the version it has now. */
async function changeIt(
  request: APIRequestContext,
  headers: Headers,
  path: string,
  data: Record<string, unknown>,
) {
  const { row_version } = await read<{ row_version: number }>(request, headers, path);
  const changed = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version, ...data },
  });
  expect(changed.status(), `patch ${path}: ${await changed.text()}`).toBe(200);
}

/** Somebody else removes a record. */
async function removeIt(request: APIRequestContext, headers: Headers, path: string) {
  const gone = await request.delete(`./api/v1${path}`, { headers });
  expect(gone.status(), `delete ${path}: ${await gone.text()}`).toBe(204);
}

test("a box of the external systems pressed again while its change is out, or before it is read, is not sent, and says so", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const poller = `Poller ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
    shows_on: ["items"],
  });
  const item = await make(request, headers, "/items", { hostname: `${id}-switch` });
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${item.hid}`);
  const boxes = region(page, "External systems").locator(".system-boxes");
  const box = boxes.getByRole("checkbox", { name: poller, exact: true });
  const sent = counted(page, "POST", "/registrations");
  await expect(box).toBeVisible();
  await settled();

  // The first press is out: the second says that it is not sent, and the box keeps what it shows.
  const going = await hold(page, "POST", ofPath("/registrations"));
  const reading = await hold(page, "GET", ofPath("/registrations"));
  await box.focus();
  await page.keyboard.press("Space");
  await expect.poll(going.asked).toBe(1);
  await page.keyboard.press("Space");
  await expect(refusal(boxes)).toHaveText(UNDER_WAY);
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  // The words go with the answer of the first, which the page then reads.
  going();
  await expect(boxes.locator(".alert")).toHaveCount(0);
  await expect.poll(reading.asked).toBeGreaterThan(0);
  await page.keyboard.press("Space");
  await expect(refusal(boxes)).toHaveText(NOT_SENT);
  await expect(box).toBeChecked();
  reading();
  await expect(page.getByTestId("registrations").locator("tr[data-status]")).toHaveCount(1);
  expect(sent()).toBe(1);
  // Read, it is sent: the box is cleared.
  const cleared = answer(page, "PATCH", /\/registrations\/[^/]+$/);
  await page.keyboard.press("Space");
  expect((await cleared).status()).toBe(200);
  await expect(box).not.toBeChecked();
  await expect(boxes.locator(".alert")).toHaveCount(0);
  await expectClean(page, seen);
  await retireSystems(request, account, [system.hid]);
});

test("Enter pressed again in the box of a priority while its change is out is not sent, and says so", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const person = await make(request, headers, "/contacts", { name: `Ada Example ${id}` });
  const naming = await make(request, headers, `/vendors/${vendor.hid}/contacts`, {
    contact_hid: person.hid,
    role: "account_manager",
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./vendors/${vendor.hid}`);
  const box = page.getByLabel(/^Priority of /);
  const form = page.locator("form", { has: page.getByRole("button", { name: "Set priority" }) });
  const path = `/vendors/${vendor.hid}/contacts/${naming.hid}`;
  const sent = counted(page, "PATCH", path);
  await expect(box).toBeVisible();
  await settled();
  const going = await hold(page, "PATCH", ofPath(path));
  await box.fill("2");
  await box.press("Enter");
  await expect.poll(going.asked).toBe(1);
  await box.fill("3");
  await box.press("Enter");
  await expect(refusal(form)).toHaveText(UNDER_WAY);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("3");
  expect(sent()).toBe(1);
  // The first is done: the words go, and what was typed is there to be sent.
  going();
  await expect(page.locator(".alert-ok")).toContainText("is now 2.");
  await expect(form.locator(".alert")).toHaveCount(0);
  await expect(box).toHaveValue("3");
  await expect(box).toBeFocused();
  await box.press("Enter");
  await expect(page.locator(".alert-ok")).toContainText("is now 3.");
  expect(sent()).toBe(2);
  await expectClean(page, seen);
});

test("the form of the primary address, saved after Make primary of another, keeps what was typed and is never refused as someone else's change", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${id}-router` });
  const network = await make(request, headers, "/networks", { label: `Net ${id}`, kind: "vrf" });
  const [first, second] = ["192.0.2.71", "192.0.2.72"];
  const made: Record<string, string> = {};
  for (const address of [first, second]) {
    const data = { item_hid: item.hid, address, is_primary: address === first };
    made[address] = (await make(request, headers, "/addresses", data)).hid;
  }
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${item.hid}`);
  const part = region(page, "Addresses");
  const rowOf = (address: string) => part.locator(`tr[data-address="${address}"]`);
  await rowOf(first)
    .getByRole("button", { name: /^Change the address/ })
    .click();
  const form = page.locator('section[aria-labelledby="edit-address"]');
  await form.getByLabel("Network").selectOption({ label: `Net ${id}` });
  await settled();
  const sent = counted(page, "PATCH", `/addresses/${made[first]}`);
  const save = form.getByRole("button", { name: "Save address" });
  const going = await hold(page, "PATCH", ofPath(`/addresses/${made[second]}`));
  const reading = await hold(page, "GET", ofPath("/addresses"));
  await rowOf(second)
    .getByRole("button", { name: /^Make .* primary/ })
    .click();
  await expect.poll(going.asked).toBe(1);
  // The change under way takes the mark from the address of the form.
  await save.click();
  await expect(refusal(form)).toHaveText(UNDER_WAY);
  going();
  await expect.poll(reading.asked).toBeGreaterThan(0);
  await save.click();
  await expect(refusal(form)).toHaveText(NOT_SENT);
  expect(sent()).toBe(0);
  reading();
  await expect(rowOf(second).locator("td[data-primary]")).toHaveCount(1);
  await expect(rowOf(first).locator("td[data-primary]")).toHaveCount(0);
  await expect(form.getByLabel("Network")).toHaveValue(network.hid);
  const saved = answer(page, "PATCH", `/addresses/${made[first]}`);
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(form).toHaveCount(0);
  await expect(rowOf(first)).toContainText(`Net ${id}`);
  await expect(rowOf(first).locator("td[data-primary]")).toHaveCount(0);
  await expectClean(page, seen);
});

test("the form of the intended master of a stack, saved after another member is marked, is never refused as someone else's change", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const items: string[] = [];
  for (const name of ["one", "two"]) {
    items.push((await make(request, headers, "/items", { hostname: `${id}-${name}` })).hid);
  }
  const stack = await make(request, headers, "/device-groups", {
    name: `${id}-stack`,
    type: "stack",
    members: items.map((item_hid, at) => ({ item_hid, role: at === 0 ? "master" : "member" })),
  });
  const list = `/device-groups/${stack.hid}/members`;
  const { items: members } = await read<{ items: Array<{ hid: string; item_hid: string }> }>(
    request,
    headers,
    list,
  );
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${stack.hid}`);
  const rowOf = (hid = "") => page.getByTestId("members").locator(`tr[data-item="${hid}"]`);
  await rowOf(items[0])
    .getByRole("button", { name: /^Change the membership/ })
    .click();
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save membership" }) });
  await form.getByLabel("Position").fill("7");
  await settled();
  const reading = await hold(page, "GET", ofPath(list));
  await rowOf(items[1])
    .getByRole("button", { name: /^Mark .* as the intended master$/ })
    .click();
  await expect.poll(reading.asked).toBeGreaterThan(0);
  const save = form.getByRole("button", { name: "Save membership" });
  await save.click();
  await expect(refusal(form)).toHaveText(NOT_SENT);
  reading();
  await expect(rowOf(items[1])).toHaveAttribute("data-role", "master");
  await expect(form.getByLabel("Position")).toHaveValue("7");
  const mine = members.find((one) => one.item_hid === items[0])?.hid;
  const saved = answer(page, "PATCH", `${list}/${mine}`);
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(rowOf(items[1])).toHaveAttribute("data-role", "master");
  await expectClean(page, seen);
});

test("Up of a value whose neighbour somebody else removed moves the value, and says which was removed", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = "replacement_reason";
  const values = ["a", "b"].map((one) => `up_${one}_${id.replace(/-/g, "_")}`);
  const [above = "", pressed = ""] = values;
  const listed = `/choices?list=${list}`;
  const others = await read<Array<{ sort: number }>>(request, headers, listed);
  const last = Math.max(0, ...others.map((choice) => choice.sort));
  const made: string[] = [];
  for (const [place, value] of values.entries()) {
    const data = { list, value, label: value, sort: last + 7 * (place + 1), active: false };
    made.push((await make(request, headers, "/choices", data)).hid);
  }
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const rowOf = (value: string) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name: value, exact: true }) });
    await expect(rowOf(pressed)).toBeVisible();
    await settled();
    await removeIt(request, headers, `/choices/${made[0]}`);
    await rowOf(pressed)
      .getByRole("button", { name: `Move ${pressed} up` })
      .click();
    await expect(page.locator(".alert-ok")).toHaveText(
      `${pressed} moved. Someone else removed ${above}.`,
    );
    await expect(rowOf(above)).toHaveCount(0);
    await expect(rowOf(pressed)).toHaveCount(1);
    await expect(page.locator(".alert-warn, .alert-error")).toHaveCount(0);
    // The value itself removed: that is said, as before.
    await removeIt(request, headers, `/choices/${made[1]}`);
    await rowOf(pressed)
      .getByRole("button", { name: `Move ${pressed} up` })
      .click();
    await expect(page.locator(".alert-warn")).toHaveText(REMOVED);
    await expect(rowOf(pressed)).toHaveCount(0);
    await expectClean(page, seen, ["404 PATCH", "404 PATCH"]);
  } finally {
    for (const hid of made) await request.delete(`./api/v1/choices/${hid}`, { headers });
  }
});

test("a row refused as changed and then removed by somebody else goes on Reload with the words of it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${id}-gone` });
  const network = await make(request, headers, "/networks", { label: `Net ${id}`, kind: "vrf" });
  const address = await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: "192.0.2.81",
  });
  const system = await make(request, headers, "/external-systems", {
    name: `Watcher ${id}`,
    integration: "registered",
    shows_on: ["items"],
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    external_id: "R-1",
  });
  const { seen, settled } = await open(page, account);

  // The form of an address on the page of its item.
  await page.goto(`./items/${item.hid}`);
  const part = region(page, "Addresses");
  await part.getByRole("button", { name: /^Change the address/ }).click();
  const form = page.locator('section[aria-labelledby="edit-address"]');
  const at = `/addresses/${address.hid}`;
  await form.getByLabel("Network").selectOption({ label: `Net ${id}` });
  await settled();
  await changeIt(request, headers, at, { role: "loopback" });
  await form.getByRole("button", { name: "Save address" }).click();
  await expect(refusal(form)).toContainText("Record changed.");
  await removeIt(request, headers, at);
  await form.getByRole("button", { name: "Reload", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(part.locator(".alert-warn")).toHaveText(REMOVED);
  await expect(form).toHaveCount(0);
  await expect(part.locator("tr[data-address]")).toHaveCount(0);
  await expectKeyboardOn(page, settled, part.getByRole("heading", { name: "Addresses" }));

  // The form of a registration above the grid of its system, which holds a copy of it.
  await page.goto(`./systems/${system.hid}`);
  const held = region(page, "Registrations");
  await held.getByTestId("grid-system-registrations").getByRole("checkbox").last().check();
  await page.getByRole("button", { name: "Change registration" }).click();
  const change = page.getByTestId("change-registration");
  await change.getByLabel("Its ID there").fill("R-2");
  const on = `/registrations/${registration.hid}`;
  await changeIt(request, headers, on, { external_id: "R-3" });
  await change.getByRole("button", { name: "Save", exact: true }).click();
  await expect(refusal(change)).toContainText("Record changed.");
  await removeIt(request, headers, on);
  await change.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(held.locator(".alert-warn")).toHaveText(REMOVED);
  await expect(change).toHaveCount(0);

  // A network, whose list is read whole.
  await page.goto("./networks");
  const row = page.locator("tr").filter({ hasText: `Net ${id}` });
  await row.getByRole("button", { name: /^Rename or change/ }).click();
  const label = page.locator('section[aria-labelledby="edit-network"]').getByLabel("Label");
  await label.fill(`Net mine ${id}`);
  await changeIt(request, headers, `/networks/${network.hid}`, { kind: "other" });
  await label.press("Enter");
  await expect(page.locator(".alert-warn")).toContainText("Record changed.");
  await removeIt(request, headers, `/networks/${network.hid}`);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(page.locator(".alert-warn")).toHaveText(REMOVED);
  await expect(row).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "404 GET", "409 PATCH"]);
  await retireSystems(request, account, [system.hid]);
});

test("the link to the addresses of a network finds them, whatever its label holds", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `odd-${id}` });
  const labels = [`vrf:red:100 ${id}`, `A/B #2 50% + & ${id}`];
  for (const [place, label] of labels.entries()) {
    const network = await make(request, headers, "/networks", { label, kind: "vrf" });
    await make(request, headers, "/addresses", {
      item_hid: item.hid,
      address: `192.0.2.${10 + place}`,
      network_hid: network.hid,
      role: "interface",
    });
  }
  const { seen, settled } = await open(page, account);
  for (const [place, label] of labels.entries()) {
    await page.goto("./networks");
    await page
      .locator("tr")
      .filter({ has: page.getByRole("rowheader", { name: label, exact: true }) })
      .getByRole("link", { name: "1 address" })
      .click();
    await settled();
    await expect(page.getByTestId("grid-total")).toHaveText("1 address");
    await expect(page.locator('main [col-id="address"]').last()).toHaveText(
      `192.0.2.${10 + place}`,
    );
  }
  await expectClean(page, seen);
});

test("Networks lists every network, past the first 1,000", async ({ page, account }) => {
  const { seen } = await open(page, account);
  // The server's list, as long as no scenario makes one: 1,000 networks, and a last one.
  await page.route(/\/api\/v1\/networks\?/, async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? 0);
    const items = Array.from({ length: offset === 0 ? 1000 : 1 }, (_, at) => ({
      hid: `made-up-${offset + at}`,
      label: `Tenant ${String(offset + at).padStart(4, "0")}`,
      kind: "vrf",
      uses: 0,
      row_version: 1,
    }));
    await route.fulfill({ json: { items, total: 1001, limit: 1000, offset } });
  });
  await page.goto("./networks");
  const rows = page.getByTestId("networks").locator("tbody tr");
  await expect(rows).toHaveCount(1001);
  await expect(rows.last()).toContainText("Tenant 1000");
  await expectClean(page, seen);
});

test("a network and an address that get a new name are said to be saved by it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  await make(request, headers, "/networks", { label: `Old ${id}`, kind: "vrf" });
  const item = await make(request, headers, "/items", { hostname: `named-${id}` });
  await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: "192.0.2.61",
    role: "interface",
  });
  const { seen } = await open(page, account);
  await page.goto("./networks");
  await page.getByRole("button", { name: `Rename or change the network Old ${id}` }).click();
  const label = page.locator('section[aria-labelledby="edit-network"]').getByLabel("Label");
  await label.fill(`New ${id}`);
  await label.press("Enter");
  await expect(page.getByText(`Network New ${id} saved.`)).toBeVisible();

  await page.goto(`./items/${item.hid}`);
  const part = region(page, "Addresses");
  await part.getByRole("button", { name: /^Change the address/ }).click();
  const address = part.getByLabel("Address (required)");
  await address.fill("2001:DB8:0::61");
  await address.press("Enter");
  await expect(part.getByText("Address 2001:db8::61 saved.")).toBeVisible();
  await expectClean(page, seen);
});

test("a preview with one rejected row says what to do about that one, and each reason once", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `kept-${id}` });
  const { seen } = await open(page, account);
  const read = async (rows: string[]) => {
    await page.goto("./import");
    await page.getByLabel("File", { exact: true }).setInputFiles({
      name: `items-${id}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(["hid,hostname,quantity", ...rows, ""].join("\n")),
    });
    await page.getByRole("button", { name: "Preview", exact: true }).click();
  };
  const apply = page.getByTestId("apply");
  // The whole file is rejected: there is no rest to apply.
  await read([`,bad-${id},none`]);
  await expect(apply).toContainText("1 row rejected. Correct it and preview again.");
  await expect(apply.getByRole("button", { name: /^Apply/ })).toHaveCount(0);

  await read([`${item.hid},kept-${id},1`, `,bad-${id},none`]);
  await expect(apply).toContainText(
    "1 row rejected. Correct it and preview again, or apply the rest without it.",
  );
  await apply.getByRole("button", { name: "Apply the other 1 row" }).click();
  await expect(page.getByTestId("preview-applied")).toBeVisible();
  const rejected = page.getByTestId("preview-rows").locator('tr[data-outcome="rejected"]');
  await expect(rejected.locator("li.reason")).toHaveCount(1);
  await expectClean(page, seen);
});

test("Replace this item stays through Reload and through a save beside it, with what was typed, and goes once the item is replaced", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${id}-leaves` });
  const path = `/items/${item.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await page.getByRole("button", { name: "Replace this item" }).click();
  const form = page.getByRole("region", { name: `Replace ${id}-leaves` });
  await form.getByLabel("What takes its place").selectOption({ label: "A new item, created now" });
  const hostname = form.getByLabel("Hostname", { exact: true });
  await hostname.fill(`${id}-comes`);
  await form.getByLabel("Reason").selectOption({ label: "RMA" });
  await form.getByLabel("Reference").fill(`RMA-${id}`);

  // Another form of the page is saved: the item is read again, and this form stays.
  const details = region(page, "Details");
  await details.getByLabel("Comments").fill("Saved beside it");
  await details.getByRole("button", { name: "Save", exact: false }).first().click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await settled();
  await expect(hostname).toHaveValue(`${id}-comes`);

  // Somebody else changes the item: Reload reads it again, and keeps what was typed.
  await changeIt(request, headers, path, { comments: "Changed meanwhile" });
  await form.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(refusal(form)).toContainText("Record changed.");
  await form.getByRole("button", { name: "Reload" }).press("Enter");
  await expect(form.locator(".alert")).toHaveCount(0);
  await settled();
  await expect(hostname).toHaveValue(`${id}-comes`);
  await expect(form.getByLabel("Reference")).toHaveValue(`RMA-${id}`);
  await expect(form.locator(":focus")).toHaveCount(1);
  await form.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.getByTestId("replaced-by")).toContainText(`${id}-comes`);
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replace this item" })).toBeVisible();
  await expectClean(page, seen, ["409 POST"]);
});

test("Register with, pressed again for many groups while it is out, is not sent, and says so", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const poller = `Poller ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
  });
  await make(request, headers, "/device-groups", { type: "stack", name: `${id}-stack` });
  const { seen } = await open(page, account);
  await page.goto(`./groups?filter=${encodeURIComponent(`name:prefix:${id}`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("1 group");
  await page.getByRole("checkbox", { name: /^Select the / }).check();
  await page.getByRole("button", { name: /^External systems/ }).click();
  const panel = page.getByTestId("register-groups");
  await panel.getByRole("checkbox", { name: poller, exact: true }).check();
  const sent = counted(page, "POST", "/device-groups/registrations");
  const going = await hold(page, "POST", ofPath("/device-groups/registrations"));
  const press = panel.getByRole("button", { name: "Register with" });
  await press.click();
  await expect.poll(going.asked).toBe(1);
  await press.click();
  await expect(refusal(panel)).toHaveText(UNDER_WAY);
  going();
  await expect(panel.getByTestId("register-groups-outcome")).toContainText(
    `${poller} is asked to take ${id}-stack.`,
  );
  await expect(panel.locator(".alert:not(.alert-ok)")).toHaveCount(0);
  expect(sent()).toBe(1);
  await expectClean(page, seen);
  await retireSystems(request, account, [system.hid]);
});

test("the last membership of a later page ended leaves a way to the members before it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const members: { item_hid: string }[] = [];
  for (let one = 0; one <= 100; one += 1) {
    const hostname = `${id}-${String(one).padStart(3, "0")}`;
    members.push({ item_hid: (await make(request, headers, "/items", { hostname })).hid });
  }
  const group = await make(request, headers, "/device-groups", {
    type: "custom",
    name: `${id}-many`,
    members,
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${group.hid}`);
  const part = region(page, "Members");
  const rows = part.getByTestId("members").locator("tbody tr[data-item]");
  await expect(rows).toHaveCount(100);
  await part.getByRole("button", { name: "Next" }).click();
  await expect(rows).toHaveCount(1);
  await part.getByRole("button", { name: /^End the membership of / }).click();
  await part.getByRole("button", { name: "End membership" }).click();
  await expect(page.getByText(/^The membership of .* ended on /)).toBeVisible();
  await settled();
  // The page leads back to them by itself, or by Previous.
  const previous = part.getByRole("button", { name: "Previous", disabled: false });
  await expect(async () => {
    if (await previous.isVisible()) await previous.click();
    await expect(rows).toHaveCount(101, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expectClean(page, seen);
});

test("Reload under the form of a member reads how many members the group has too", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const members: { item_hid: string }[] = [];
  for (const name of ["one", "two"]) {
    const item = await make(request, headers, "/items", { hostname: `${id}-${name}` });
    members.push({ item_hid: item.hid });
  }
  const group = await make(request, headers, "/device-groups", {
    type: "custom",
    name: `${id}-counted`,
    members,
  });
  const list = `/device-groups/${group.hid}/members`;
  const { items } = await read<{
    items: Array<{ hid: string; item_hid: string; joined_on: string; row_version: number }>;
  }>(request, headers, list);
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${group.hid}`);
  const count = page.getByTestId("member-count");
  await expect(count).toHaveText("2 current members");
  await page
    .getByTestId("members")
    .locator(`tr[data-item="${members[0]?.item_hid}"]`)
    .getByRole("button", { name: /^Change the membership/ })
    .click();
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save membership" }) });
  await form.getByLabel("Position").fill("7");
  await settled();
  // Somebody else changes this member, and ends the other.
  for (const { hid, item_hid, joined_on, row_version } of items) {
    const change = item_hid === members[0]?.item_hid ? { position: 3 } : { left_on: joined_on };
    const data = { row_version, ...change };
    const changed = await request.patch(`./api/v1${list}/${hid}`, { headers, data });
    expect(changed.status(), await changed.text()).toBe(200);
  }
  await form.getByRole("button", { name: "Save membership" }).click();
  await expect(refusal(form)).toContainText("Record changed.");
  await form.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(page.getByTestId("members").locator("tbody tr[data-item]")).toHaveCount(1);
  await expect(count).toHaveText("1 current member");
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a member that only went out of view on Reload, as somebody else ended its membership, is not said to be removed", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const members: { item_hid: string }[] = [];
  for (const name of ["stays", "leaves"]) {
    const item = await make(request, headers, "/items", { hostname: `${id}-${name}` });
    members.push({ item_hid: item.hid });
  }
  const group = await make(request, headers, "/device-groups", {
    type: "custom",
    name: `${id}-ended`,
    members,
  });
  const list = `/device-groups/${group.hid}/members`;
  const { items } = await read<{
    items: Array<{ hid: string; item_hid: string; joined_on: string; row_version: number }>;
  }>(request, headers, list);
  const leaves = items.find((one) => one.item_hid === members[1]?.item_hid);
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${group.hid}`);
  const part = region(page, "Members");
  const rows = part.getByTestId("members").locator("tbody tr[data-item]");
  const row = part.getByTestId("members").locator(`tr[data-item="${leaves?.item_hid}"]`);
  await row.getByRole("button", { name: /^Change the membership/ }).click();
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save membership" }) });
  await form.getByLabel("Position").fill("7");
  await settled();
  const ended = await request.patch(`./api/v1${list}/${leaves?.hid}`, {
    headers,
    data: { row_version: leaves?.row_version, left_on: leaves?.joined_on },
  });
  expect(ended.status(), await ended.text()).toBe(200);
  await form.getByRole("button", { name: "Save membership" }).click();
  await expect(refusal(form)).toContainText("Record changed.");
  await form.getByRole("button", { name: "Reload", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(form).toHaveCount(0);
  await expectKeyboardOn(page, settled, part.getByRole("heading", { name: "Members" }));
  await expect(part.locator(".alert")).toHaveCount(0);
  // It is on record, as ended.
  await part.getByLabel("Show past memberships").check();
  await expect(rows).toHaveCount(2);
  await expect(row).toContainText(leaves?.joined_on ?? "no day");
  await expect(part.locator(".alert")).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH"]);
});
