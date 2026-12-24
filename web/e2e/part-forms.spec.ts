// The browser scenarios of 0.9.27 (P-386): the forms of the parts of a record follow the one
// rule of a form, as the forms of a record's own page do since P-384.
//
//   A form is keyed by its part's HID alone, so that what is typed in it stays while the
//   page reads the record again for another form's save; a value typed that somebody else
//   changed meanwhile says so. A form gives the action the version and the HID of the part
//   it sends a change with, and a stale refusal says so in the words of every form, with
//   Reload, which drops what was typed for what the part now has.
//
//   Record the master that is seen of a stack, pressed by the keyboard, leaves it at the
//   foot of its buttons while the members are read again, as Record what is seen does.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in the name of every record it makes, through the API as that Admin. It makes no
// account.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { openDetails } from "./itemSteps";
import { expectKeyboardOn, open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("part-forms");
});

test("Record master seen, pressed with the keyboard, leaves it at the foot of its buttons while the members are read again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const members = [`${id}-member-1`, `${id}-member-2`];
  const made = [];
  for (const hostname of members) {
    made.push(await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" }));
  }
  const name = `${id}-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: made.map((member) => ({ item_hid: member.hid })),
  });
  const path = `/device-groups/${stack.hid}`;
  const { seen, settled } = await open(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  const part = region(page, "Master seen");
  const foot = part.locator(".actions");
  // The first master seen, then another: each by the keyboard, and each time the members
  // are read again beneath the form.
  for (const [at, hostname] of members.entries()) {
    await part
      .getByLabel("Member seen as master")
      .selectOption({ label: `${at + 1}: ${hostname}` });
    const recorded = answer(page, "PATCH", path);
    const reread = answer(page, "GET", `${path}/members`);
    await press(part.getByRole("button", { name: "Record master seen" }));
    expect((await recorded).status()).toBe(200);
    expect((await reread).status()).toBe(200);
    await expectKeyboardOn(page, settled, foot);
    await expect(page.getByTestId("group-observed-master")).toContainText(hostname);
  }
  const again = answer(page, "PATCH", path);
  await press(part.getByRole("button", { name: "Seen now" }));
  expect((await again).status()).toBe(200);
  await expectKeyboardOn(page, settled, foot);
  await expectClean(page, seen);
});

/** What a form says of a save refused as stale. */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/**
 * The refusal a form shows: the first paragraph of its notice. A stale save is a warning,
 * in orange; the server out of reach is an error, in red (P-387 (2)).
 */
function refusal(part: Locator, kind: "warn" | "error" = "warn"): Locator {
  return part.locator(`.alert-${kind} > p`).first();
}

/** What a field says of a value typed that somebody else has meanwhile changed. */
function meanwhile(now: string): string {
  return `Changed, now “${now}”. Save replaces it.`;
}

/**
 * Somebody else changes a part of a record through the API, at the version it has now:
 * `list` reads the part, among others or alone, and `path` changes it.
 */
async function changePart(
  request: APIRequestContext,
  headers: Headers,
  list: string,
  path: string,
  data: Record<string, unknown>,
): Promise<void> {
  const read = await request.get(`./api/v1${list}`, { headers });
  expect(read.status(), await read.text()).toBe(200);
  const body = (await read.json()) as
    | { hid: string; row_version: number }
    | { items: Array<{ hid: string; row_version: number }> };
  const hid = path.split("/").at(-1);
  const part = "items" in body ? body.items.find((one) => one.hid === hid) : body;
  const made = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: part?.row_version, ...data },
  });
  expect(made.status(), await made.text()).toBe(200);
}

/** Save one field of Details, which reads the record again, as another form's save does. */
async function saveDetails(page: Page, path: string, label: string, value: string) {
  if (path.startsWith("/items/")) await openDetails(page);
  const details = region(page, "Details").locator("form");
  const saved = answer(page, "PATCH", path);
  const reread = answer(page, "GET", path);
  await details.getByLabel(label, { exact: true }).fill(value);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  expect((await reread).status()).toBe(200);
}

/** A circuit of the scenario's own, with a carrier, a segment and a cost line. */
async function circuitOf(request: APIRequestContext, headers: Headers) {
  const top = await make(request, headers, "/regions", { name: `Region ${id}` });
  const site = await make(request, headers, "/sites", { name: `Site ${id}`, region_hid: top.hid });
  const room = await make(request, headers, "/locations", {
    name: `Room ${id}`,
    site_hid: site.hid,
  });
  const carrier = await make(request, headers, "/vendors", { name: `Example Carrier ${id}` });
  const circuit = await make(request, headers, "/circuits", {
    name: `Uplink ${id}`,
    carrier_hid: carrier.hid,
    a_location_hid: room.hid,
    z_note: "elsewhere",
  });
  const path = `/circuits/${circuit.hid}`;
  const segment = await make(request, headers, `${path}/carriers`, {
    role: "last_mile",
    side: "a",
    carrier_circuit_id: "LM-1",
  });
  const line = await make(request, headers, `${path}/costs`, {
    description: "Port",
    monthly_cost: "100.00",
  });
  return { path, circuit, segment, line };
}

test("on a circuit's page, a cost line, its end and a segment keep what is typed while the circuit is read again, and a stale refusal offers Reload, which drops what was typed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const { path, segment, line } = await circuitOf(request, headers);
  const costs = `${path}/costs`;
  const linePath = `${costs}/${line.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const part = region(page, "Cost");
  const row = part.locator('tr[data-line="Port"]');
  await expect(row).toBeVisible();
  await settled();

  // Change the line: a cost typed stays while Details reads the circuit again, a field not
  // typed in takes what somebody else saved, and a cost they saved meanwhile is said.
  await row.getByRole("button", { name: "Change", exact: true }).click();
  const form = page.locator('[aria-labelledby^="cost-form-"]');
  await form.getByLabel("Monthly cost").fill("150.00");
  await changePart(request, headers, costs, linePath, { notes: `From the carrier ${id}` });
  await saveDetails(page, path, "Notes", `Changed here ${id}`);
  await expect(form.getByLabel("Monthly cost")).toHaveValue("150.00");
  await expect(form.getByLabel("Notes")).toHaveValue(`From the carrier ${id}`);
  await changePart(request, headers, costs, linePath, { monthly_cost: "120.00" });
  await saveDetails(page, path, "Notes", `Changed again ${id}`);
  await expect(form.getByLabel("Monthly cost")).toHaveValue("150.00");
  await expect(form).toContainText(meanwhile("120.00"));

  // Somebody else renames it before the page knows: refused, and Reload drops what was typed.
  await changePart(request, headers, costs, linePath, { description: "Port A" });
  const refused = answer(page, "PATCH", linePath);
  await form.getByRole("button", { name: "Save the line" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  const reread = answer(page, "GET", path);
  await form.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(form)).toHaveCount(0);
  await expect(form.getByLabel("Line")).toHaveValue("Port A");
  await expect(form.getByLabel("Monthly cost")).toHaveValue("120.00");
  await expect(form).not.toContainText("Changed, now");
  await form.getByLabel("Monthly cost").fill("160.00");
  const saved = answer(page, "PATCH", linePath);
  await form.getByRole("button", { name: "Save the line" }).click();
  expect((await saved).status()).toBe(200);
  await expect(form).toHaveCount(0);
  await expect(part.locator('tr[data-line="Port A"] [data-testid="line-cost"]')).toContainText(
    "160",
  );

  // Its end: somebody else ends it first; refused, and Reload shows the day they gave.
  await part
    .locator('tr[data-line="Port A"]')
    .getByRole("button", { name: "End", exact: true })
    .click();
  const end = page.locator('[aria-labelledby^="end-line-"]');
  await expect(end.getByLabel("Last day billed")).toBeVisible();
  await changePart(request, headers, costs, linePath, { ends_on: "2031-01-31" });
  const late = answer(page, "PATCH", linePath);
  await end.getByRole("button", { name: "End the line" }).click();
  expect((await late).status()).toBe(409);
  await expect(refusal(end)).toHaveText(STALE);
  const again = answer(page, "GET", path);
  await end.getByRole("button", { name: "Reload" }).click();
  expect((await again).status()).toBe(200);
  await expect(refusal(end)).toHaveCount(0);
  await expect(end.getByLabel("Last day billed")).toHaveValue("2031-01-31");
  await end.getByLabel("Last day billed").fill("2031-02-28");
  const ended = answer(page, "PATCH", linePath);
  await end.getByRole("button", { name: "End the line" }).click();
  expect((await ended).status()).toBe(200);
  await expect(end).toHaveCount(0);

  // A segment: what is typed stays while Details reads the circuit again, and an ID that
  // somebody else gave it meanwhile is said.
  const segments = region(page, "Segments");
  await segments.getByRole("button", { name: /^Change the segment / }).click();
  const change = segments.locator("tr.row-form");
  await change.getByLabel("Carrier circuit ID").fill("LM-9");
  const segmentPath = `${path}/carriers/${segment.hid}`;
  await changePart(request, headers, `${path}/carriers`, segmentPath, {
    carrier_circuit_id: "LM-7",
  });
  await saveDetails(page, path, "Notes", `Changed a third time ${id}`);
  await expect(change.getByLabel("Carrier circuit ID")).toHaveValue("LM-9");
  await expect(change).toContainText(meanwhile("LM-7"));
  const segmentSaved = answer(page, "PATCH", segmentPath);
  await change.getByRole("button", { name: "Save", exact: true }).click();
  expect((await segmentSaved).status()).toBe(200);
  await expect(segments.locator("td.mono", { hasText: "LM-9" })).toBeVisible();
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

// A form beneath a row gives the keyboard back to the button that opened it as it closes. The
// forms of a cost line stand beneath the table, and left it to the page (P-386 (5)).
test("a cost line changed, or ended, by Enter leaves the keyboard on the button that opened its form, and so does Cancel", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { path, line } = await circuitOf(request, headers);
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const row = region(page, "Cost").locator('tr[data-line="Port"]');
  await expect(row).toBeVisible();
  await settled();
  for (const [name, form, label, typed] of [
    ["Change", '[aria-labelledby^="cost-form-"]', /^Monthly cost/, "150.00"],
    ["End", '[aria-labelledby^="end-line-"]', /^Last day billed/, "2031-01-31"],
  ] as const) {
    const button = row.getByRole("button", { name, exact: true });
    await press(button);
    const box = page.locator(form).getByLabel(label);
    await box.fill(typed);
    const saved = answer(page, "PATCH", `${path}/costs/${line.hid}`);
    await box.press("Enter");
    expect((await saved).status()).toBe(200);
    await expect(page.locator(form)).toHaveCount(0);
    await expectKeyboardOn(page, settled, button);
    await press(button);
    await press(page.locator(form).getByRole("button", { name: "Cancel" }));
    await expect(page.locator(form)).toHaveCount(0);
    await expectKeyboardOn(page, settled, button);
  }
  await expectClean(page, seen);
});

test("an ID in another system, a registration and the end of a coverage keep what is typed while the page reads the record again, and a stale refusal offers Reload, which drops what was typed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  // A carrier with a portal of its own, which knows it by an ID; and a maker whose tool has
  // its items registered, one of which is covered by a contract.
  const carrier = await make(request, headers, "/vendors", { name: `Example Carrier ${id}` });
  const portal = `Carrier Portal ${id}`;
  const linked = await make(request, headers, "/external-systems", {
    name: portal,
    integration: "linked",
    vendor_hid: carrier.hid,
    shows_on: ["vendors"],
    link_template: "https://portal.example.com/{external_id}",
  });
  const known = await make(request, headers, "/external-ids", {
    system_hid: linked.hid,
    record_type: "vendor",
    record_hid: carrier.hid,
    external_id: "P-1",
  });
  const maker = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EN-48P-${id}`,
    type: "switch",
  });
  const poller = `Poller ${id}`;
  const registered = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
    vendor_hid: maker.hid,
    shows_on: ["items"],
  });
  const item = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-switch`,
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: registered.hid,
    item_hid: item.hid,
    status: "registered",
    external_id: "R-1",
  });
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: maker.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  await make(request, headers, `/contracts/${contract.hid}/coverage`, {
    items: [{ item_hid: item.hid }],
  });
  const { seen, settled } = await open(page, account);

  // The vendor's ID in its portal.
  const vendorPath = `/vendors/${carrier.hid}`;
  const idPath = `/external-ids/${known.hid}`;
  await page.goto(`.${vendorPath}`);
  const portalRow = page.getByTestId("linked-systems").locator(`tr[data-system="${portal}"]`);
  await expect(portalRow).toContainText("P-1");
  await settled();
  await portalRow.getByRole("button", { name: /^Change the ID of / }).click();
  const idForm = page.getByTestId("external-id");
  await idForm.getByLabel("Its ID there").fill("P-2");
  await changePart(request, headers, idPath, idPath, { external_id: "P-3" });
  await saveDetails(page, vendorPath, "Notes", `Changed here ${id}`);
  await expect(idForm.getByLabel("Its ID there")).toHaveValue("P-2");
  await expect(idForm).toContainText(meanwhile("P-3"));
  await changePart(request, headers, idPath, idPath, { external_id: "P-4" });
  const refused = answer(page, "PATCH", idPath);
  await idForm.getByRole("button", { name: "Save", exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(idForm)).toHaveText(STALE);
  await idForm.getByRole("button", { name: "Reload" }).click();
  await expect(refusal(idForm)).toHaveCount(0);
  await expect(idForm.getByLabel("Its ID there")).toHaveValue("P-4");
  await expect(idForm).not.toContainText("Changed, now");
  await idForm.getByLabel("Its ID there").fill("P-5");
  const idSaved = answer(page, "PATCH", idPath);
  await idForm.getByRole("button", { name: "Save", exact: true }).click();
  expect((await idSaved).status()).toBe(200);
  await expect(portalRow).toContainText("P-5");

  // The item's registration with the poller, and the end of its coverage.
  const itemPath = `/items/${item.hid}`;
  const registrationPath = `/registrations/${registration.hid}`;
  await page.goto(`.${itemPath}`);
  const pollerRow = page.getByTestId("registrations").locator(`tr[data-system="${poller}"]`);
  await expect(pollerRow).toContainText("R-1");
  const coverageRow = page.getByTestId("item-coverage").locator(`tr[data-contract="${number}"]`);
  await expect(coverageRow).toBeVisible();
  await settled();
  await page.getByRole("button", { name: `Change the registration with ${poller}` }).click();
  const change = page.getByTestId("change-registration");
  await change.getByLabel("Its ID there").fill("R-2");
  await coverageRow.getByRole("button", { name: `End the coverage under ${number}` }).click();
  const ending = page.getByTestId("end-coverage");
  await ending.getByLabel("Last day").fill("2030-06-30");
  await changePart(request, headers, registrationPath, registrationPath, { external_id: "R-3" });
  await saveDetails(page, itemPath, "Comments", `Changed here ${id}`);
  await expect(change.getByLabel("Its ID there")).toHaveValue("R-2");
  await expect(change).toContainText(meanwhile("R-3"));
  await expect(ending.getByLabel("Last day")).toHaveValue("2030-06-30");
  await changePart(request, headers, registrationPath, registrationPath, { external_id: "R-4" });
  const late = answer(page, "PATCH", registrationPath);
  await change.getByRole("button", { name: "Save", exact: true }).click();
  expect((await late).status()).toBe(409);
  await expect(refusal(change)).toHaveText(STALE);
  await change.getByRole("button", { name: "Reload" }).click();
  await expect(refusal(change)).toHaveCount(0);
  await expect(change.getByLabel("Its ID there")).toHaveValue("R-4");
  await expect(change).not.toContainText("Changed, now");
  await change.getByLabel("Its ID there").fill("R-5");
  const registrationSaved = answer(page, "PATCH", registrationPath);
  await change.getByRole("button", { name: "Save", exact: true }).click();
  expect((await registrationSaved).status()).toBe(200);
  await expect(pollerRow).toContainText("R-5");
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

/**
 * A button of a row pressed after somebody else changed the row: the row says so in the
 * words of every form, with Reload, and the refusal goes once the page reads the row newer
 * by another way. Pressed again then, the change is made.
 */
async function refusedThenNewer(
  page: Page,
  part: Locator,
  button: () => Locator,
  sent: string | RegExp,
  newer: () => Promise<void>,
): Promise<void> {
  const refused = answer(page, "PATCH", sent);
  await button().click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);
  await expect(part.getByRole("button", { name: "Reload" })).toBeVisible();
  await newer();
  await expect(refusal(part)).toHaveCount(0);
  const made = answer(page, "PATCH", sent);
  await button().click();
  expect((await made).status()).toBe(200);
}

test("a button of a row is sent with the row's version: refused over another's change it says so in the row, and the refusal goes once the page reads the row newer", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);

  // A circuit's device, moved to the other side.
  const { path } = await circuitOf(request, headers);
  const switchItem = await make(request, headers, "/items", { hostname: `${id}-edge` });
  const connected = await request.post(`./api/v1${path}/devices`, {
    headers,
    data: { devices: [{ item_hid: switchItem.hid, side: "a" }] },
  });
  expect(connected.status(), await connected.text()).toBe(201);
  const [device] = (await connected.json()) as Array<{ hid: string }>;
  const devicePath = `${path}/devices/${device?.hid}`;
  await page.goto(`.${path}`);
  const devices = region(page, "Devices");
  await expect(devices.locator(`tr[data-device="${id}-edge"]`)).toBeVisible();
  await settled();
  await changePart(request, headers, `${path}/devices`, devicePath, { interface: "Gi0/0/1" });
  await refusedThenNewer(
    page,
    devices,
    () => devices.getByRole("button", { name: /^To the Z side/ }),
    devicePath,
    () => saveDetails(page, path, "Notes", `Changed here ${id}`),
  );
  await expect(devices.locator(`tr[data-device="${id}-edge"]`)).toHaveAttribute("data-side", "z");

  // An owner's person, made the primary.
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  const ownerPath = `/owners/${owner.hid}`;
  for (const name of ["Ada", "Sam"]) {
    const person = await make(request, headers, "/contacts", { name: `${name} Example ${id}` });
    await make(request, headers, `${ownerPath}/members`, { contact_hid: person.hid });
  }
  const { members } = (await (await request.get(`./api/v1${ownerPath}`, { headers })).json()) as {
    members: Array<{ hid: string; role: string; row_version: number }>;
  };
  const sam = members.find((one) => one.role !== "primary");
  const samPath = `${ownerPath}/members/${sam?.hid}`;
  await page.goto(`.${ownerPath}`);
  const people = region(page, "People");
  await expect(people.getByTestId("owner-people").locator("tbody tr")).toHaveCount(2);
  await settled();
  const samChanged = await request.patch(`./api/v1${samPath}`, {
    headers,
    data: { row_version: sam?.row_version, priority: 3 },
  });
  expect(samChanged.status(), await samChanged.text()).toBe(200);
  await refusedThenNewer(
    page,
    people,
    () => people.getByRole("button", { name: `Make primary: Sam Example ${id}` }),
    samPath,
    () => saveDetails(page, ownerPath, "Organization", `Example Org ${id}`),
  );

  // A stack's member, marked as the intended master.
  const made: Array<{ hid: string }> = [];
  for (const hostname of [`${id}-m1`, `${id}-m2`]) {
    made.push(await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" }));
  }
  const stack = await make(request, headers, "/device-groups", {
    name: `${id}-rows`,
    type: "stack",
    members: made.map((member) => ({ item_hid: member.hid })),
  });
  const groupPath = `/device-groups/${stack.hid}`;
  const read = await request.get(`./api/v1${groupPath}/members`, { headers });
  const second = (
    (await read.json()) as { items: Array<{ hid: string; item_hid: string }> }
  ).items.find((one) => one.item_hid === made[1]?.hid);
  const memberPath = `${groupPath}/members/${second?.hid}`;
  await page.goto(`./groups/${stack.hid}`);
  const part = region(page, "Members");
  await expect(part.getByTestId("members").locator("tbody tr")).toHaveCount(2);
  await settled();
  await changePart(request, headers, `${groupPath}/members`, memberPath, { position: 7 });
  await refusedThenNewer(
    page,
    part,
    () => part.getByRole("button", { name: `Mark ${id}-m2 as the intended master` }),
    memberPath,
    async () => {
      const reread = answer(page, "GET", `${groupPath}/members`);
      await part.getByLabel("Show past memberships").check();
      expect((await reread).status()).toBe(200);
    },
  );

  // An item's registration, confirmed now.
  const maker = await make(request, headers, "/vendors", { name: `Example Makers ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EM-24P-${id}`,
    type: "switch",
  });
  const poller = `Row Poller ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
    vendor_hid: maker.hid,
    shows_on: ["items"],
  });
  const item = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-access`,
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    status: "registered",
    external_id: "R-1",
  });
  const itemPath = `/items/${item.hid}`;
  const registrationPath = `/registrations/${registration.hid}`;
  await page.goto(`.${itemPath}`);
  const registrations = region(page, "External systems");
  const row = registrations.getByTestId("registrations").locator(`tr[data-system="${poller}"]`);
  await expect(row).toContainText("R-1");
  await settled();
  await changePart(request, headers, registrationPath, registrationPath, { external_id: "R-2" });
  await refusedThenNewer(
    page,
    registrations,
    () => row.getByRole("button", { name: `${poller} confirmed it now` }),
    registrationPath,
    () => saveDetails(page, itemPath, "Comments", `Changed here ${id}`),
  );
  await expect(row).toContainText("R-2");
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 PATCH", "409 PATCH"]);
});

test("Change those selected on an agreement's page says of a contract that somebody else changed meanwhile that it was changed, in plain words", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Support ${id}` });
  const agreement = await make(request, headers, "/agreements", {
    name: `Agreement ${id}`,
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: vendor.hid,
    agreement_hid: agreement.hid,
  });
  const path = `/agreements/${agreement.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const box = page.getByRole("checkbox", { name: `Select ${number}` });
  await expect(box).toBeVisible();
  await settled();
  const contractPath = `/contracts/${contract.hid}`;
  await changePart(request, headers, contractPath, contractPath, { notes: `Changed ${id}` });
  await box.check();
  const refused = answer(page, "PATCH", contractPath);
  await page.getByRole("button", { name: "Change those selected (1)" }).click();
  expect((await refused).status()).toBe(409);
  await expect(page.locator(".alert-ok")).toContainText(
    `Refused: ${number}, someone else changed it first.`,
  );
  await expectClean(page, seen, ["409 PATCH"]);
});

/**
 * A button of a row pressed by the keyboard after somebody else changed the row: refused, the
 * keyboard stays on it, and after Reload, pressed by the keyboard too, it is on it again.
 */
async function keyboardKept(
  page: Page,
  settled: () => Promise<void>,
  part: Locator,
  button: Locator,
  sent: string,
  reread: string,
): Promise<void> {
  const refused = answer(page, "PATCH", sent);
  await press(button);
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);
  await expectKeyboardOn(page, settled, button);
  const read = answer(page, "GET", reread);
  await press(part.getByRole("button", { name: "Reload" }));
  expect((await read).status()).toBe(200);
  await expect(refusal(part)).toHaveCount(0);
  await expectKeyboardOn(page, settled, button);
}

test("pressed by the keyboard and refused over another's change, a button of a row and the end of a coverage keep the keyboard, and Reload by the keyboard leaves it in the row or the form", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);

  // An item covered by a contract, whose coverage is marked as left service: Vendor told.
  const maker = await make(request, headers, "/vendors", { name: `Example Makers ${id}` });
  const item = await make(request, headers, "/items", { hostname: `${id}-covered` });
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: maker.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const coveragePath = `/contracts/${contract.hid}/coverage`;
  await make(request, headers, coveragePath, { items: [{ item_hid: item.hid }] });
  const read = await request.get(`./api/v1${coveragePath}`, { headers });
  const [coverage] = ((await read.json()) as { items: Array<{ hid: string }> }).items;
  const onePath = `${coveragePath}/${coverage?.hid}`;
  await changePart(request, headers, coveragePath, onePath, { left_service: true });
  await page.goto(`./items/${item.hid}`);
  const row = page.getByTestId("item-coverage").locator(`tr[data-contract="${number}"]`);
  const told = row.getByRole("button", { name: `Vendor told, for ${number}` });
  await expect(told).toBeVisible();
  await settled();
  await changePart(request, headers, coveragePath, onePath, { ends_on: "2031-01-31" });
  await keyboardKept(page, settled, row, told, onePath, "/contract-coverage");

  // The end of the coverage: the refusal takes the keyboard to Reload, and Reload leaves the
  // form open, with the day chosen, and the keyboard in it.
  await row.getByRole("button", { name: `End the coverage under ${number}` }).click();
  const ending = page.getByTestId("end-coverage");
  const last = ending.getByLabel("Last day");
  await last.fill("2030-06-30");
  await changePart(request, headers, coveragePath, onePath, { ends_on: "2031-02-28" });
  const late = answer(page, "PATCH", onePath);
  await last.press("Enter");
  expect((await late).status()).toBe(409);
  await expect(refusal(ending)).toHaveText(STALE);
  await expectKeyboardOn(page, settled, ending.getByRole("button", { name: "Reload" }));
  const again = answer(page, "GET", "/contract-coverage");
  await page.keyboard.press("Enter");
  expect((await again).status()).toBe(200);
  await expect(refusal(ending)).toHaveCount(0);
  await expect(last).toHaveValue("2030-06-30");
  await expectKeyboardOn(page, settled, last);
  const ended = answer(page, "PATCH", onePath);
  await page.keyboard.press("Enter");
  expect((await ended).status()).toBe(200);
  await expect(ending).toHaveCount(0);

  // Mark as intended master, on a stack's member.
  const made: Array<{ hid: string }> = [];
  for (const hostname of [`${id}-k1`, `${id}-k2`]) {
    made.push(await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" }));
  }
  const stack = await make(request, headers, "/device-groups", {
    name: `${id}-keys`,
    type: "stack",
    members: made.map((member) => ({ item_hid: member.hid })),
  });
  const groupPath = `/device-groups/${stack.hid}`;
  const listed = await request.get(`./api/v1${groupPath}/members`, { headers });
  const second = (
    (await listed.json()) as { items: Array<{ hid: string; item_hid: string }> }
  ).items.find((one) => one.item_hid === made[1]?.hid);
  const memberPath = `${groupPath}/members/${second?.hid}`;
  await page.goto(`./groups/${stack.hid}`);
  const members = region(page, "Members");
  const mark = members.getByRole("button", { name: `Mark ${id}-k2 as the intended master` });
  await expect(mark).toBeVisible();
  await settled();
  await changePart(request, headers, `${groupPath}/members`, memberPath, { position: 7 });
  await keyboardKept(page, settled, members, mark, memberPath, `${groupPath}/members`);

  // Make primary, on an owner's person.
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  const ownerPath = `/owners/${owner.hid}`;
  for (const name of ["Ada", "Sam"]) {
    const person = await make(request, headers, "/contacts", { name: `${name} Example ${id}` });
    await make(request, headers, `${ownerPath}/members`, { contact_hid: person.hid });
  }
  const { members: people } = (await (
    await request.get(`./api/v1${ownerPath}`, { headers })
  ).json()) as { members: Array<{ hid: string; role: string; row_version: number }> };
  const sam = people.find((one) => one.role !== "primary");
  const samPath = `${ownerPath}/members/${sam?.hid}`;
  await page.goto(`.${ownerPath}`);
  const part = region(page, "People");
  const primary = part.getByRole("button", { name: `Make primary: Sam Example ${id}` });
  await expect(primary).toBeVisible();
  await settled();
  const samChanged = await request.patch(`./api/v1${samPath}`, {
    headers,
    data: { row_version: sam?.row_version, priority: 3 },
  });
  expect(samChanged.status(), await samChanged.text()).toBe(200);
  await keyboardKept(page, settled, part, primary, samPath, ownerPath);

  // Make active, on an agreement's member to review.
  const agreement = await make(request, headers, "/agreements", {
    name: `Agreement ${id}`,
    vendor_hid: maker.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const pending = await make(request, headers, "/contracts", {
    number: `CON-R-${id}`,
    vendor_hid: maker.hid,
    agreement_hid: agreement.hid,
    status: "renewal_pending",
  });
  const pendingPath = `/contracts/${pending.hid}`;
  await page.goto(`./agreements/${agreement.hid}`);
  const review = page.getByTestId("members-to-review");
  const active = review.getByRole("button", { name: /^Make active/ });
  await expect(active).toBeVisible();
  await settled();
  await changePart(request, headers, pendingPath, pendingPath, { notes: `Changed ${id}` });
  await keyboardKept(page, settled, review, active, pendingPath, `/agreements/${agreement.hid}`);

  // A cost line and its end, on a circuit's page: the refusal takes the keyboard to Reload,
  // and Reload leaves it in the form.
  const { path, line } = await circuitOf(request, headers);
  const costs = `${path}/costs`;
  const linePath = `${costs}/${line.hid}`;
  await page.goto(`.${path}`);
  const lineRow = region(page, "Cost").locator('tr[data-line="Port"]');
  await expect(lineRow).toBeVisible();
  await settled();
  for (const { button, form, field, value, first } of [
    {
      button: "Change",
      form: page.locator('[aria-labelledby^="cost-form-"]'),
      field: "Monthly cost",
      value: "150.00",
      first: "Line",
    },
    {
      button: "End",
      form: page.locator('[aria-labelledby^="end-line-"]'),
      field: "Last day billed",
      value: "2031-03-31",
      first: "Last day billed",
    },
  ]) {
    await lineRow.getByRole("button", { name: button, exact: true }).click();
    await form.getByLabel(field).fill(value);
    await changePart(request, headers, costs, linePath, { notes: `${button} elsewhere ${id}` });
    const lineRefused = answer(page, "PATCH", linePath);
    await form.getByLabel(field).press("Enter");
    expect((await lineRefused).status()).toBe(409);
    await expect(refusal(form)).toHaveText(STALE);
    await expectKeyboardOn(page, settled, form.getByRole("button", { name: "Reload" }));
    const lineRead = answer(page, "GET", path);
    await page.keyboard.press("Enter");
    expect((await lineRead).status()).toBe(200);
    await expect(refusal(form)).toHaveCount(0);
    await expectKeyboardOn(page, settled, form.getByLabel(first));
    await form.getByRole("button", { name: "Cancel" }).click();
  }
  await expectClean(page, seen, Array(7).fill("409 PATCH"));
});

// 0.9.27, the owner's answer of 2026-12-18: a button a row has of its own, pressed on a record
// that somebody else removed meanwhile, says so above its table, in orange, and the rows are
// read again, so that the row goes (P-386).
test("a button a row has of its own, pressed on a record that somebody else removed meanwhile, says so above the table, and the row goes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const words = "Not saved: someone else removed it.";

  /** Somebody else removes the record of a row, its button is pressed, and the part says so. */
  async function removedThenPressed(
    part: Locator,
    row: Locator,
    button: Locator,
    path: string,
    reread: string,
  ) {
    await expect(button).toBeVisible();
    await settled();
    const gone = await request.delete(`./api/v1${path}`, { headers });
    expect(gone.status(), await gone.text()).toBe(204);
    const refused = answer(page, "PATCH", path);
    const again = answer(page, "GET", reread);
    await button.click();
    expect((await refused).status()).toBe(404);
    expect((await again).status()).toBe(200);
    await expect(part.locator(".alert-warn")).toHaveText(words);
    await expect(row).toHaveCount(0);
    await expect(part.locator("table .alert")).toHaveCount(0);
  }

  // A circuit's device, moved to the other side.
  const { path } = await circuitOf(request, headers);
  const edge = await make(request, headers, "/items", { hostname: `${id}-gone` });
  const connected = await request.post(`./api/v1${path}/devices`, {
    headers,
    data: { devices: [{ item_hid: edge.hid, side: "a" }] },
  });
  expect(connected.status(), await connected.text()).toBe(201);
  const [device] = (await connected.json()) as Array<{ hid: string }>;
  await page.goto(`.${path}`);
  const devices = region(page, "Devices");
  const deviceRow = devices.locator(`tr[data-device="${id}-gone"]`);
  await removedThenPressed(
    devices,
    deviceRow,
    deviceRow.getByRole("button", { name: /^To the Z side/ }),
    `${path}/devices/${device?.hid}`,
    path,
  );

  // An owner's person, made the primary.
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  const ownerPath = `/owners/${owner.hid}`;
  for (const name of ["Ada", "Sam"]) {
    const person = await make(request, headers, "/contacts", { name: `${name} Example ${id}` });
    await make(request, headers, `${ownerPath}/members`, { contact_hid: person.hid });
  }
  const { members } = (await (await request.get(`./api/v1${ownerPath}`, { headers })).json()) as {
    members: Array<{ hid: string; role: string }>;
  };
  const sam = members.find((one) => one.role !== "primary");
  await page.goto(`.${ownerPath}`);
  const people = region(page, "People");
  await removedThenPressed(
    people,
    people.locator(`tr[data-member="${sam?.hid}"]`),
    people.getByRole("button", { name: `Make primary: Sam Example ${id}` }),
    `${ownerPath}/members/${sam?.hid}`,
    ownerPath,
  );

  // An item's registration, confirmed now.
  const maker = await make(request, headers, "/vendors", { name: `Example Makers ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EM-24P-${id}`,
    type: "switch",
  });
  const poller = `Row Poller ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
    vendor_hid: maker.hid,
    shows_on: ["items"],
  });
  const item = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-access`,
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    status: "registered",
    external_id: "R-1",
  });
  await page.goto(`./items/${item.hid}`);
  const registrations = region(page, "External systems");
  const row = registrations.getByTestId("registrations").locator(`tr[data-system="${poller}"]`);
  await removedThenPressed(
    registrations,
    row,
    row.getByRole("button", { name: `${poller} confirmed it now` }),
    `/registrations/${registration.hid}`,
    "/registrations",
  );

  // The coverage of an item that left service: Vendor told.
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: maker.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const coveragePath = `/contracts/${contract.hid}/coverage`;
  await make(request, headers, coveragePath, { items: [{ item_hid: item.hid }] });
  const read = await request.get(`./api/v1${coveragePath}`, { headers });
  const [coverage] = ((await read.json()) as { items: Array<{ hid: string }> }).items;
  const onePath = `${coveragePath}/${coverage?.hid}`;
  await changePart(request, headers, coveragePath, onePath, { left_service: true });
  await page.goto(`./items/${item.hid}`);
  const covered = page.getByTestId("item-coverage").locator(`tr[data-contract="${number}"]`);
  await removedThenPressed(
    region(page, "Coverage"),
    covered,
    covered.getByRole("button", { name: `Vendor told, for ${number}` }),
    onePath,
    "/contract-coverage",
  );

  await expectClean(page, seen, ["404 PATCH", "404 PATCH", "404 PATCH", "404 PATCH"]);
});
