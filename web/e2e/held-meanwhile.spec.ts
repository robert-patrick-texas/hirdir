// The browser scenarios of 0.9.27 for a value that a form written by hand holds of its
// record (P-384). Such a form keeps what the person chose while the page reads the record
// again, as a form of details does (P-374 (1)). Where someone else changed that value
// meanwhile, it says so beneath the field, in the words of a form of details: "Changed, now
// “…”. Save replaces it.", naming the value as the field shows it. A screen
// reader hears it in the field's description, and once as it comes.
//
//   The forms: on an item's page the position in the item it is in, the purchase line, the
//   status of what is seen, the disposition within its state and the hardware seen typed by
//   hand; a place's move; and on a stack's page the master that is seen and what is seen of
//   the stack, and what is seen of a cluster. The hardware typed by hand follows the item
//   read again where it is not typed in, and its own Reload drops what was typed.
//
//   A change of the person's own is no change made meanwhile: what is seen and the master
//   that is seen hold what they sent while the page reads the record again, and a position
//   saved with spaces around it is opened again as saved, with no note.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { openDetails, openItemForm } from "./itemSteps";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change, read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

const suffix = mark("held-meanwhile");

/** What a field says beneath it of a value someone else saved meanwhile. */
function changedTo(now: string): string {
  return `Changed, now “${now}”. Save replaces it.`;
}

/**
 * The field says beneath it what the record has now, a screen reader hears that in its
 * description, and the part's status says it once, after the field's label.
 */
async function expectNote(part: Locator, label: string, now: string) {
  const note = changedTo(now);
  await expect(part.locator(".hint", { hasText: note })).toBeVisible();
  await expect(part.getByLabel(label, { exact: true })).toHaveAccessibleDescription(
    new RegExp(note.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await expect(part.getByTestId("changed-meanwhile")).toHaveText(`${label}: ${note}`);
}

/**
 * A save of the form of details is refused, as somebody else has changed the record, and
 * its Reload reads the record again: the other forms keep what is chosen in them.
 */
async function readAgainByDetails(page: Page, details: Locator, field: Locator, path: string) {
  const refused = answer(page, "PATCH", path);
  await field.fill(`Changed here ${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await refused).status()).toBe(409);
  const reread = answer(page, "GET", path);
  await details.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(details.locator(".alert-warn")).toHaveCount(0);
}

/** A model, and a purchase request of two lines of it. */
async function twoLines(request: APIRequestContext, headers: Headers) {
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${suffix}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${suffix}`,
  });
  const reference = `REQ-${suffix}`;
  const made = (await make(request, headers, "/purchase-requests", {
    reference,
    status: "ordered",
    lines: [
      { catalog_entry_hid: model.hid, quantity: 1 },
      { catalog_entry_hid: model.hid, quantity: 1 },
    ],
  })) as unknown as { lines: Array<{ hid: string; name: string }> };
  const [first, second] = made.lines as [
    { hid: string; name: string },
    { hid: string; name: string },
  ];
  return { model: model.hid, first, second };
}

test("on an item's page the position, the purchase line and the status seen, kept over another's change, say what it is now", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const lines = await twoLines(request, headers);
  const chassis = await make(request, headers, "/items", { hostname: `${suffix}-chassis` });
  const hostname = `${suffix}-card`;
  const card = await make(request, headers, "/items", {
    hostname,
    parent_item_hid: chassis.hid,
    position: "Slot 1",
    catalog_entry_hid: lines.model,
  });
  const path = `/items/${card.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  await settled();

  const place = region(page, "Where it is");
  await place.getByRole("button", { name: "Put in another item, or change the position" }).click();
  await place.getByRole("textbox", { name: "Position" }).fill("Slot 2");
  const purchase = region(page, "Purchase");
  await purchase.getByRole("button", { name: "Name the line it arrived on" }).click();
  const form = page.getByTestId("set-purchase-line");
  await form.getByLabel("Purchase line", { exact: true }).fill(lines.first.name);
  await form
    .getByRole("list", { name: "Lines that match" })
    .getByRole("button", { name: new RegExp(`^${lines.first.name} · `) })
    .click();
  const observed = await openItemForm(page, "Record what is seen");
  await observed.getByLabel("Observed status").selectOption("online");

  // Somebody else changes all three, and the page reads the item again.
  await change(request, headers, "patch", path, {
    position: "Slot 3",
    purchase_line_hid: lines.second.hid,
    observed_status: "degraded",
  });
  await openDetails(page);
  await readAgainByDetails(
    page,
    region(page, "Details").locator("form"),
    region(page, "Details").locator('[name="asset_tag"]'),
    path,
  );

  await expect(place.getByRole("textbox", { name: "Position" })).toHaveValue("Slot 2");
  await expectNote(place, "Position", "Slot 3");
  await expect(form.getByTestId("chosen-purchase_line_hid")).toContainText(lines.first.name);
  await expectNote(form, "Purchase line", lines.second.name);
  await expect(observed.getByLabel("Observed status")).toHaveValue("online");
  await expectNote(observed, "Observed status", "Degraded: seen on the network");

  // What the record has, chosen again, replaces nothing: the note goes.
  await observed.getByLabel("Observed status").selectOption("degraded");
  await expect(observed.locator(".hint", { hasText: "Changed, now" })).toHaveCount(0);
  await expect(observed.getByTestId("changed-meanwhile")).toHaveText("");
  // Saving replaces the other change, as the note said.
  const saved = answer(page, "PATCH", path);
  await place.getByRole("button", { name: "Save position" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("position")).toHaveText("Slot 2");
  await expectClean(page, seen, ["409 PATCH"]);
});

// 0.9.27: the standing within a state is a form of details, and so says it too (P-384).
test("an item's disposition within its state, kept over another's change, says what it is now", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hostname = `${suffix}-standing`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const path = `/items/${item.hid}`;
  const moved = await request.post(`./api/v1${path}/transition`, {
    headers,
    data: {
      row_version: (await read<{ row_version: number }>(request, headers, path)).row_version,
      to: "Assigned",
      reason: "received",
    },
  });
  expect(moved.status(), await moved.text()).toBe(200);
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByTestId("disposition")).toHaveText("Staging");
  await settled();
  const standing = await openItemForm(page, "Change the disposition, Expected online or Watch");
  await standing.getByLabel("Disposition").selectOption("Spare");

  await change(request, headers, "patch", path, { disposition: "Excess" });
  const details = (await openDetails(page)).locator("form");
  await readAgainByDetails(page, details, details.locator('[name="asset_tag"]'), path);
  await expect(page.getByTestId("disposition")).toHaveText("Excess");
  await expect(standing.getByLabel("Disposition")).toHaveValue("Spare");
  await expectNote(standing, "Disposition", "Excess");
  const saved = answer(page, "PATCH", path);
  await standing.getByRole("button", { name: "Save standing" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("disposition")).toHaveText("Spare");
  await expectClean(page, seen, ["409 PATCH"]);
});

test("the hardware seen typed by hand follows the item read again, says what is kept over another's change, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hostname = `${suffix}-hardware`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const path = `/items/${item.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  await settled();
  await region(page, "Hardware seen")
    .getByRole("button", { name: "Record the hardware seen" })
    .click();
  const form = region(page, "Record the hardware seen");
  await form.getByLabel("Vendor seen").fill(`Mine ${suffix}`);

  const theirs = { vendor: `Theirs ${suffix}`, pid: `PID-T-${suffix}` };
  await change(request, headers, "patch", path, {
    observed_vendor: theirs.vendor,
    observed_pid: theirs.pid,
    observed_serial_number: null,
  });
  const details = (await openDetails(page)).locator("form");
  await readAgainByDetails(page, details, details.locator('[name="asset_tag"]'), path);
  await expect(form.getByLabel("PID seen")).toHaveValue(theirs.pid);
  await expect(form.getByLabel("Vendor seen")).toHaveValue(`Mine ${suffix}`);
  await expectNote(form, "Vendor seen", theirs.vendor);

  // Its own Reload, under a stale refusal, drops what was typed.
  await change(request, headers, "patch", path, { comments: `Changed by another ${suffix}` });
  const refused = answer(page, "PATCH", path);
  await form.getByRole("button", { name: "Record", exact: true }).click();
  expect((await refused).status()).toBe(409);
  const reread = answer(page, "GET", path);
  await form.getByRole("button", { name: "Reload", exact: true }).click();
  expect((await reread).status()).toBe(200);
  await expect(form.getByLabel("Vendor seen")).toHaveValue(theirs.vendor);
  await expect(form.getByTestId("changed-meanwhile")).toHaveText("");
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

test("a place's move, kept over another's change, says where the place is now", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const regions: Array<{ hid: string; name: string }> = [];
  for (const letter of ["A", "B", "C"]) {
    const name = `Region ${letter} ${suffix}`;
    regions.push({ hid: (await make(request, headers, "/regions", { name })).hid, name });
  }
  const [from, chosen, theirs] = regions as [
    { hid: string; name: string },
    { hid: string; name: string },
    { hid: string; name: string },
  ];
  const name = `Site ${suffix}`;
  const site = await make(request, headers, "/sites", { name, region_hid: from.hid });
  const path = `/sites/${site.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/site/${site.hid}`);
  await expect(page.getByTestId("place-path")).toHaveText(`${from.name} > ${name}`);
  await settled();
  const move = region(page, "Move");
  await move.getByLabel("Region").selectOption({ label: chosen.name });

  await change(request, headers, "patch", path, { region_hid: theirs.hid });
  const details = region(page, "Details").locator("form");
  await readAgainByDetails(page, details, details.getByLabel("Notes"), path);
  await expect(page.getByTestId("place-path")).toHaveText(`${theirs.name} > ${name}`);
  await expect(move.getByLabel("Region")).toHaveValue(chosen.hid);
  await expectNote(move, "Region", theirs.name);
  await expectClean(page, seen, ["409 PATCH"]);
});

test("on a stack's page the master seen and the status seen, and on a cluster's the status seen, kept over another's change, say what it is now", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const members = [`${suffix}-member-1`, `${suffix}-member-2`, `${suffix}-member-3`];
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
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  const master = region(page, "Master seen");
  await master.getByLabel("Member seen as master").selectOption({ label: `2: ${members[1]}` });
  const observed = region(page, "Record what is seen of the stack");
  await observed.getByLabel("Observed status").selectOption("degraded");

  await change(request, headers, "patch", path, {
    observed_master_hid: made[2]?.hid,
    observed_status: "unreachable",
  });
  const details = region(page, "Details").locator("form");
  await readAgainByDetails(page, details, details.locator('[name="fqdn"]'), path);
  await expect(master.getByLabel("Member seen as master")).toHaveValue(made[1]?.hid ?? "");
  await expectNote(master, "Member seen as master", `3: ${members[2]}`);
  await expect(observed.getByLabel("Observed status")).toHaveValue("degraded");
  await expectNote(observed, "Observed status", "Unreachable: seen on the network");

  // A cluster's page holds what is seen by the same rule.
  const clusterName = `${suffix}-cluster`;
  const cluster = await make(request, headers, "/device-groups", {
    name: clusterName,
    type: "cluster",
  });
  const clusterPath = `/device-groups/${cluster.hid}`;
  await page.goto(`./groups/${cluster.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: clusterName })).toBeVisible();
  await settled();
  const clusterSeen = region(page, "Record what is seen of the cluster");
  await clusterSeen.getByLabel("Observed status").selectOption("degraded");
  await change(request, headers, "patch", clusterPath, { observed_status: "online" });
  await readAgainByDetails(page, details, details.locator('[name="fqdn"]'), clusterPath);
  await expect(clusterSeen.getByLabel("Observed status")).toHaveValue("degraded");
  await expectNote(clusterSeen, "Observed status", "Online: seen on the network");
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

test("what a form written by hand sent stays in its field while the record is read again, and is no change made meanwhile", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const chassis = await make(request, headers, "/items", { hostname: `${suffix}-own-box` });
  const hostname = `${suffix}-own-card`;
  const card = await make(request, headers, "/items", {
    hostname,
    parent_item_hid: chassis.hid,
    position: "Slot 1",
  });
  const path = `/items/${card.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  await settled();

  // The status recorded stays in its field while the item read again is held back.
  const observed = await openItemForm(page, "Record what is seen");
  const status = observed.getByLabel("Observed status");
  await status.selectOption("degraded");
  const reading = await hold(page, "GET", `**/api/v1${path}`);
  const recorded = answer(page, "PATCH", path);
  await openItemForm(page, "Record what is seen");
  await observed.getByRole("button", { name: "Record what is seen" }).click();
  expect((await recorded).status()).toBe(200);
  await expect.poll(reading.asked).toBeGreaterThan(0);
  await expect(status).toHaveValue("degraded");
  reading();
  await page.unrouteAll({ behavior: "wait" });
  await expect(page.getByTestId("observed")).toHaveAttribute("data-observed", "degraded");
  await expect(status).toHaveValue("degraded");
  await expect(observed.getByTestId("changed-meanwhile")).toHaveText("");

  // A position saved with spaces around it is opened again as saved, with no note.
  const place = region(page, "Where it is");
  const opener = place.getByRole("button", { name: "Put in another item, or change the position" });
  await opener.click();
  await place.getByRole("textbox", { name: "Position" }).fill(" Slot 2 ");
  const saved = answer(page, "PATCH", path);
  await place.getByRole("button", { name: "Save position" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("position")).toHaveText("Slot 2");
  await settled();
  await opener.click();
  await expect(place.getByRole("textbox", { name: "Position" })).toHaveValue("Slot 2");
  await expect(place.locator(".hint", { hasText: "Changed, now" })).toHaveCount(0);
  await expect(place.getByTestId("changed-meanwhile")).toHaveText("");

  // The master recorded on a stack's page stays chosen while the stack read again is held
  // back, once its members have been read.
  const members = [`${suffix}-own-1`, `${suffix}-own-2`];
  const made = [];
  for (const one of members) {
    made.push(
      await make(request, headers, "/items", { hostname: one, lifecycle_state: "Delivered" }),
    );
  }
  const [first, second] = made as [{ hid: string }, { hid: string }];
  const name = `${suffix}-own-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: made.map((member) => ({ item_hid: member.hid })),
  });
  const stackPath = `/device-groups/${stack.hid}`;
  await change(request, headers, "patch", stackPath, { observed_master_hid: first.hid });
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  const master = region(page, "Master seen");
  const member = master.getByLabel("Member seen as master");
  await member.selectOption(second.hid);
  const stackReading = await hold(page, "GET", `**/api/v1${stackPath}`);
  const masterSaved = answer(page, "PATCH", stackPath);
  await master.getByRole("button", { name: "Record master seen" }).click();
  expect((await masterSaved).status()).toBe(200);
  await expect.poll(stackReading.asked).toBeGreaterThan(0);
  await expect(member).toHaveValue(second.hid);
  stackReading();
  await page.unrouteAll({ behavior: "wait" });
  await settled();
  await expect(member).toHaveValue(second.hid);
  await expect(master.getByTestId("changed-meanwhile")).toHaveText("");
  await expectClean(page, seen);
});
