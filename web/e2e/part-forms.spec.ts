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
import { expectKeyboardOn, open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("part-forms");
});

test("Record the master that is seen, pressed with the keyboard, leaves it at the foot of its buttons while the members are read again", async ({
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
  const part = region(page, "The master that is seen");
  const foot = part.locator(".actions");
  // The first master seen, then another: each by the keyboard, and each time the members
  // are read again beneath the form.
  for (const [at, hostname] of members.entries()) {
    await part
      .getByLabel("Member seen as master")
      .selectOption({ label: `${at + 1}: ${hostname}` });
    const recorded = answer(page, "PATCH", path);
    const reread = answer(page, "GET", `${path}/members`);
    await press(part.getByRole("button", { name: "Record the master that is seen" }));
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
const STALE =
  "This record has changed. Someone changed it after you opened it, so your change was not saved. Reload it, then make your change again.";

/** The refusal a form shows: the first paragraph of its error. */
function refusal(part: Locator): Locator {
  return part.locator(".alert-error > p").first();
}

/** What a field says of a value typed that somebody else has meanwhile changed. */
function meanwhile(now: string): string {
  return `Changed meanwhile to “${now}”; saving replaces it.`;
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
  await expect(form).not.toContainText("Changed meanwhile");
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
