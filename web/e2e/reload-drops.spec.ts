// The browser scenarios of 0.9.27 for Reload under a form that closes once it has saved
// (P-386 (4)): a segment and a device's connection on a circuit's page, a membership on a
// stack's page, and a tag beneath its row on the page of tags.
//
//   Each form is keyed by its record alone, and stays through Reload. Reload drops what was
//   typed of the record at once, as in every other form. A save pressed after Reload,
//   before the record read again has come, is not sent: the form says so. Once the record
//   has come, what was typed after Reload stays beside the other person's change, and saves.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in the name of every record it makes, through the API as that Admin. It makes no account.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("reload-drops");
});

/** What a form says of a save pressed after Reload, before the record read again has come. */
const NOT_SENT =
  "The record was being read again. Your change was not sent. Look at the record, then make your change again.";

/** The refusal a form shows: the first paragraph of its notice. */
function refusal(form: Locator): Locator {
  return form.locator(".alert > p").first();
}

/** A field by its label, which says "(required)" after it where it must be filled. */
function field(form: Locator, label: string): Locator {
  return form.getByLabel(new RegExp(`^${label}( \\(required\\))?$`));
}

/** The requests of the page to one path under /api/v1, of every method or of one. */
function ofPath(path: string): RegExp {
  return new RegExp(`/api/v1${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\?.*)?$`);
}

/** Somebody else changes a record, at the version that the list it is in has now. */
async function changeIt(
  request: APIRequestContext,
  headers: Headers,
  c: Case,
  data: Record<string, unknown>,
): Promise<void> {
  const got = await read<unknown>(request, headers, c.readFrom);
  const rows = (Array.isArray(got) ? got : (got as { items: unknown[] }).items) as Array<{
    hid: string;
    row_version: number;
  }>;
  const hid = c.path.split("/").at(-1);
  const row = rows.find((one) => one.hid === hid);
  expect(row, `${hid} in ${c.readFrom}`).toBeDefined();
  const changed = await request.patch(`./api/v1${c.path}`, {
    headers,
    data: { row_version: row?.row_version, ...data },
  });
  expect(changed.status(), `patch ${c.path}: ${await changed.text()}`).toBe(200);
}

/** One form that closes once it has saved, and how the scenario works it. */
interface Case {
  /** The form, open, on a page read whole. */
  form: Locator;
  /** The record it changes, under /api/v1, and the list its version is read from. */
  path: string;
  readFrom: string;
  /** What the page reads again on Reload, under /api/v1. */
  reread: string;
  /** The field typed in, by its label, and what is typed. */
  label: string;
  typed: string;
  /** What somebody else changes meanwhile: another field, by its label and its name. */
  theirs: { label: string; field: string; value: string };
  save: string;
}

/**
 * Reload drops what was typed at once. A save pressed before the record read again has come
 * is not sent, and says so. Once the record has come, what was typed after Reload stays
 * beside the other person's change, and saves.
 */
async function dropsThenWaits(
  page: Page,
  request: APIRequestContext,
  headers: Headers,
  c: Case,
): Promise<void> {
  const box = field(c.form, c.label);
  const stored = await box.inputValue();
  await box.fill(c.typed);
  await changeIt(request, headers, c, { [c.theirs.field]: c.theirs.value });
  const refused = answer(page, "PATCH", c.path);
  await c.form.getByRole("button", { name: c.save, exact: true }).click();
  expect((await refused).status()).toBe(409);
  const reload = c.form.getByRole("button", { name: "Reload", exact: true });
  await expect(reload).toBeVisible();

  // The record read again comes late. What was typed is gone at once, and a save meanwhile
  // is not sent.
  let sent = 0;
  page.on("request", (one) => {
    if (one.method() === "PATCH" && ofPath(c.path).test(one.url())) sent += 1;
  });
  const reading = await hold(page, "GET", ofPath(c.reread));
  await reload.click();
  await expect.poll(reading.asked).toBe(1);
  await expect(box).toHaveValue(stored);
  await box.fill(c.typed);
  await c.form.getByRole("button", { name: c.save, exact: true }).click();
  await expect(refusal(c.form)).toHaveText(NOT_SENT);
  expect(sent).toBe(0);

  // The record comes: what was typed after Reload stays beside the other's change, and saves.
  const reread = answer(page, "GET", c.reread);
  reading();
  expect((await reread).status()).toBe(200);
  await expect(field(c.form, c.theirs.label)).toHaveValue(c.theirs.value);
  await expect(box).toHaveValue(c.typed);
  const saved = answer(page, "PATCH", c.path);
  await c.form.getByRole("button", { name: c.save, exact: true }).click();
  expect((await saved).status()).toBe(200);
  expect(sent).toBe(1);
  await page.unrouteAll({ behavior: "wait" });
}

/** A circuit of the scenario's own, with a segment and a router connected on its A side. */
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
  const router = `${id}-rtr`;
  const item = await make(request, headers, "/items", {
    hostname: router,
    lifecycle_state: "Delivered",
  });
  await make(request, headers, `${path}/devices`, {
    devices: [{ item_hid: item.hid, side: "a", interface: "Gi0/0/1" }],
  });
  const { devices } = await read<{ devices: Array<{ hid: string; name: string }> }>(
    request,
    headers,
    path,
  );
  const device = devices.find((one) => one.name === router);
  expect(device, `${router} on the circuit`).toBeDefined();
  return { path, segment, router, device: device?.hid ?? "" };
}

test("on a circuit's page, Reload under Change of a segment and of a device's connection drops what was typed, and a save before the circuit has come is not sent", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { path, segment, router, device } = await circuitOf(request, headers);
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const segments = region(page, "Segments");
  await expect(segments.getByRole("button", { name: /^Change the segment / })).toBeVisible();
  await settled();

  await segments.getByRole("button", { name: /^Change the segment / }).click();
  await dropsThenWaits(page, request, headers, {
    form: segments.locator("tr.row-form"),
    path: `${path}/carriers/${segment.hid}`,
    readFrom: `${path}/carriers`,
    reread: path,
    label: "Carrier circuit ID",
    typed: "LM-9",
    theirs: { label: "Notes", field: "notes", value: `From the carrier ${id}` },
    save: "Save",
  });
  await expect(segments.locator("td.mono", { hasText: "LM-9" })).toBeVisible();

  await page.getByRole("button", { name: `Change the connection of ${router}` }).click();
  await dropsThenWaits(page, request, headers, {
    form: region(page, `The connection of ${router}`),
    path: `${path}/devices/${device}`,
    readFrom: `${path}/devices`,
    reread: path,
    label: "Interface",
    typed: "Te1/1/2",
    theirs: { label: "Notes", field: "notes", value: `Patched by another admin ${id}` },
    save: "Save",
  });
  await expect(page.getByTestId("devices")).toContainText("Te1/1/2");
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

test("on a stack's page, Reload under Change of a membership drops what was typed, and a save before the members have come is not sent", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hostname = `${id}-member`;
  const member = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const name = `${id}-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: [{ item_hid: member.hid }],
  });
  const members = `/device-groups/${stack.hid}/members`;
  const { items } = await read<{ items: Array<{ hid: string }> }>(request, headers, members);
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  await page.getByRole("button", { name: `Change the membership of ${hostname}` }).click();
  await dropsThenWaits(page, request, headers, {
    form: region(page, `The membership of ${hostname}`),
    path: `${members}/${items[0]?.hid}`,
    readFrom: members,
    reread: members,
    label: "Position",
    typed: "4",
    theirs: { label: "Joined on", field: "joined_on", value: "2020-01-02" },
    save: "Save membership",
  });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("on the page of tags, Reload under the form of a tag drops what was typed, and a save before the tags have come is not sent", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const label = `tag-${id}`;
  const tag = await make(request, headers, "/tags", { label });
  const { seen, settled } = await open(page, account);
  await page.goto("./admin/tags");
  await expect(page.getByRole("button", { name: `Edit the tag ${label}` })).toBeVisible();
  await settled();
  await page.getByRole("button", { name: `Edit the tag ${label}` }).click();
  await dropsThenWaits(page, request, headers, {
    form: page.getByTestId("tag-form"),
    path: `/tags/${tag.hid}`,
    readFrom: "/tags",
    reread: "/tags",
    label: "Description",
    typed: `Typed here ${id}`,
    theirs: { label: "Label", field: "label", value: `${label}-theirs` },
    save: "Save",
  });
  await expectClean(page, seen, ["409 PATCH"]);
});
