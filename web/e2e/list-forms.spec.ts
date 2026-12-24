// The browser scenarios of 0.9.27 for the forms that open under a row on the pages of lists
// (P-386): one way for every change that meets another person's change.
//
//   A form is keyed by its record alone. It stays on the page, with what was typed in it,
//   while the list is read again for another reason, such as the removal of another row or
//   a save of Details. A value typed in that somebody else changed meanwhile says so:
//   "Changed, now “…”. Save replaces it.".
//
//   It sends the version of its record. A stale refusal says "Record changed.",
//   with Reload. Reload reads the list again and drops what was typed of the record, and the
//   form stays, with the keyboard where Reload was pressed by it. What is chosen to be done
//   stays: what arrived on a line under Receive. After Reload the form saves.
//
//   The forms: a tag, a network, an address, a state, a country and the line of a purchase
//   request, each a form of details beneath its row; a lifecycle rule, whose refusal is made
//   in the page, since other files read the rules; a value of a list of choices; a reference
//   file; Receive on a line; and the change of a registration on a system's page. The roles
//   a group grants stay on show while the group is read again.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes. Rule 5: it adds a value to the list of choices
// `catalog_function`, never offered, as it is not active, and removes it at the end; and a
// country of the codes ISO 3166-1 keeps for private use, removed at the end with its
// states, as countries.spec.ts does. A lifecycle rule is never saved.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

const id = mark("list-forms");

/** What a form says of a save refused as stale. */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/**
 * The refusal a form shows: the first paragraph of its notice. A stale save is a warning,
 * in orange; the server out of reach is an error, in red (P-387 (2)).
 */
function refusal(part: Locator, kind: "warn" | "error" = "warn"): Locator {
  return part.locator(`.alert-${kind} > p`).first();
}

/** What a form says beneath a value kept over another's change. */
function meanwhile(now: string): string {
  return `Changed, now “${now}”. Save replaces it.`;
}

/** The version a record has now, read from the list it is in or from its own path. */
async function versionOf(
  request: APIRequestContext,
  headers: Headers,
  readFrom: string,
  hid: string,
): Promise<number> {
  const got = await read<unknown>(request, headers, readFrom);
  const rows = Array.isArray(got)
    ? got
    : "items" in (got as object)
      ? (got as { items: unknown[] }).items
      : [got];
  const row = (rows as Array<{ hid: string; row_version: number }>).find((one) => one.hid === hid);
  expect(row, `${hid} in ${readFrom}`).toBeDefined();
  return row?.row_version ?? 0;
}

/** Somebody else changes a record, at the version it has now. */
async function changeIt(
  request: APIRequestContext,
  headers: Headers,
  path: string,
  readFrom: string,
  data: Record<string, unknown>,
): Promise<void> {
  const hid = path.split("/").pop() ?? "";
  const row_version = await versionOf(request, headers, readFrom, hid);
  const changed = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version, ...data },
  });
  expect(changed.status(), `patch ${path}: ${await changed.text()}`).toBe(200);
}

/** Press a button whose question asks first, and wait for the change and the list read. */
async function removeRow(page: Page, button: Locator, confirm: string, list: string | RegExp) {
  const removed = answer(page, "DELETE", /\/api\/v1\//);
  const reread = answer(page, "GET", list);
  await button.click();
  await page.getByRole("dialog").getByRole("button", { name: confirm, exact: true }).click();
  expect((await removed).status()).toBe(204);
  expect((await reread).status()).toBe(200);
}

/** One form of details beneath its row, and how the scenario works it. */
interface RowForm {
  /** The form, open. */
  form: Locator;
  /** The record it changes, under /api/v1, and where its version is read. */
  path: string;
  readFrom: string;
  /** What the page reads again for its list. */
  list: string | RegExp;
  /** The field typed in: its label, and its name in the API. */
  label: string;
  field: string;
  /** What is typed, what somebody else gives it, twice, and what is typed after Reload. */
  values: { mine: string; theirs: string; again: string; last: string };
  save: string;
  /** Another change of the page, which reads the list again. */
  nudge?: () => Promise<void>;
}

/**
 * What was typed stays while the list is read again, and says that somebody else changed it
 * meanwhile; a stale save says so, with Reload; Reload, pressed by the keyboard, drops what
 * was typed, the form takes what the record has now with the keyboard in it, and saves.
 */
async function keepsThenReloads(
  page: Page,
  request: APIRequestContext,
  headers: Headers,
  settled: () => Promise<void>,
  c: RowForm,
): Promise<void> {
  // The label of a field that must be filled says so after it: "Name (required)".
  const box = c.form.getByLabel(new RegExp(`^${c.label}( \\(required\\))?$`));
  await settled();
  await box.fill(c.values.mine);
  if (c.nudge) {
    await changeIt(request, headers, c.path, c.readFrom, { [c.field]: c.values.theirs });
    await c.nudge();
    await expect(box).toHaveValue(c.values.mine);
    await expect(c.form).toContainText(meanwhile(c.values.theirs));
  }
  // Changed again, and not read: the save is refused as stale.
  await changeIt(request, headers, c.path, c.readFrom, { [c.field]: c.values.again });
  const refused = answer(page, "PATCH", c.path);
  await c.form.getByRole("button", { name: c.save, exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(c.form)).toHaveText(STALE);

  const reread = answer(page, "GET", c.list);
  await press(c.form.getByRole("button", { name: "Reload", exact: true }));
  expect((await reread).status()).toBe(200);
  await expect(refusal(c.form)).toHaveCount(0);
  await expect(box).toHaveValue(c.values.again);
  await expect(c.form).not.toContainText("Changed, now");
  // The keyboard stays in the form.
  await expect(c.form.locator(":focus")).toHaveCount(1);

  await box.fill(c.values.last);
  const saved = answer(page, "PATCH", c.path);
  await c.form.getByRole("button", { name: c.save, exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(c.form).toHaveCount(0);
}

/** The four values of a field the scenario types in and somebody else changes. */
function valuesOf(stem: string) {
  return {
    mine: `${stem} mine ${id}`,
    theirs: `${stem} theirs ${id}`,
    again: `${stem} again ${id}`,
    last: `${stem} last ${id}`,
  };
}

test("a tag's form keeps what was typed while another tag is removed, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const [first, second] = [`first-${id}`, `second-${id}`];
  const tag = await make(request, headers, "/tags", { label: first });
  await make(request, headers, "/tags", { label: second });
  const { seen, settled } = await open(page, account);
  await page.goto("./admin/tags");
  await page.getByRole("button", { name: `Edit the tag ${first}` }).click();
  await keepsThenReloads(page, request, headers, settled, {
    form: page.getByTestId("tag-form"),
    path: `/tags/${tag.hid}`,
    readFrom: "/tags",
    list: "/tags",
    label: "Description",
    field: "description",
    values: valuesOf("Tag"),
    save: "Save",
    nudge: () =>
      removeRow(
        page,
        page.locator(`tr[data-tag="${second}"]`).getByRole("button", { name: "Remove" }),
        "Remove tag",
        "/tags",
      ),
  });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a network's form keeps what was typed while another network is removed, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const [first, second] = [`Net ${id}`, `Spare ${id}`];
  const network = await make(request, headers, "/networks", { label: first, kind: "vrf" });
  await make(request, headers, "/networks", { label: second, kind: "vrf" });
  const { seen, settled } = await open(page, account);
  await page.goto("./networks");
  await page.getByRole("button", { name: `Rename or change the network ${first}` }).click();
  const rowOf = (label: string) =>
    page
      .getByTestId("networks")
      .locator("tr", { has: page.getByRole("rowheader", { name: label, exact: true }) });
  await keepsThenReloads(page, request, headers, settled, {
    form: page.locator("section.panel", { has: page.locator("#edit-network") }),
    path: `/networks/${network.hid}`,
    readFrom: `/networks/${network.hid}`,
    list: "/networks",
    label: "Label",
    field: "label",
    values: valuesOf("Net"),
    save: "Save",
    nudge: () =>
      removeRow(
        page,
        rowOf(second).getByRole("button", { name: "Remove" }),
        "Remove network",
        "/networks",
      ),
  });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("an address's form keeps what was typed while another address is removed, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", {
    hostname: `${id}-router`,
    lifecycle_state: "Delivered",
  });
  const [first, second] = ["2001:db8:5::1", "2001:db8:5::2"];
  const address = await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: first,
    role: "interface",
  });
  await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: second,
    role: "interface",
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${item.hid}`);
  const part = region(page, "Addresses");
  await part
    .locator(`tr[data-address="${first}"]`)
    .getByRole("button", { name: /^Change the address/ })
    .click();
  await keepsThenReloads(page, request, headers, settled, {
    form: part.locator("section.panel", { has: page.locator("#edit-address") }),
    path: `/addresses/${address.hid}`,
    readFrom: `/addresses/${address.hid}`,
    list: "/addresses",
    label: "Address",
    field: "address",
    values: {
      mine: "2001:db8:5::11",
      theirs: "2001:db8:5::12",
      again: "2001:db8:5::13",
      last: "2001:db8:5::14",
    },
    save: "Save address",
    nudge: () =>
      removeRow(
        page,
        part.locator(`tr[data-address="${second}"]`).getByRole("button", { name: "Remove" }),
        "Remove address",
        "/addresses",
      ),
  });
  await expectClean(page, seen, ["409 PATCH"]);
});

// The codes ISO 3166-1 keeps for private use: none is the code of a country.
const PRIVATE = [
  "AA",
  ...Array.from({ length: 14 }, (_, at) => `Q${String.fromCharCode(77 + at)}`),
  ...Array.from({ length: 26 }, (_, at) => `X${String.fromCharCode(65 + at)}`),
  "ZZ",
];

/** A country of the private codes that the list does not hold, of the file's own. */
async function ownCountry(request: APIRequestContext, headers: Headers) {
  const held = new Set(
    (await read<Array<{ code: string }>>(request, headers, "/countries")).map((one) => one.code),
  );
  const free = PRIVATE.filter((code) => !held.has(code));
  const code = free[Math.floor(Math.random() * free.length)] ?? "ZZ";
  const made = await make(request, headers, "/countries", { code, name: `Example Land ${id}` });
  return { code, hid: made.hid };
}

test("a state's form keeps what was typed while another state is removed, and Reload drops what was typed in the forms of a state and of a country", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const country = await ownCountry(request, headers);
  try {
    const state = await make(request, headers, "/states", {
      country: country.code,
      code: "N1",
      name: `Northern ${id}`,
    });
    await make(request, headers, "/states", {
      country: country.code,
      code: "S1",
      name: `Southern ${id}`,
    });
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=states&country=${country.code}`);
    const states = page.getByTestId("states");
    await states.locator('tr[data-state="N1"]').getByRole("button", { name: /^Edit/ }).click();
    await keepsThenReloads(page, request, headers, settled, {
      form: page.getByTestId("state-form"),
      path: `/states/${state.hid}`,
      readFrom: `/states?country=${country.code}`,
      list: "/states",
      label: "Name",
      field: "name",
      values: valuesOf("State"),
      save: "Save",
      nudge: () =>
        removeRow(
          page,
          states.locator('tr[data-state="S1"]').getByRole("button", { name: /^Remove/ }),
          "Remove state",
          "/states",
        ),
    });

    // The country's form, with no other change of the page: refused, and Reload drops it.
    await page.goto("./admin/choices?list=countries");
    await page
      .getByTestId("countries")
      .locator(`tr[data-country="${country.code}"]`)
      .getByRole("button", { name: /^Edit/ })
      .click();
    await keepsThenReloads(page, request, headers, settled, {
      form: page.getByTestId("country-form"),
      path: `/countries/${country.hid}`,
      readFrom: "/countries",
      list: "/countries",
      label: "Name",
      field: "name",
      values: valuesOf("Land"),
      save: "Save",
    });
    await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
  } finally {
    const gone = await request.delete(`./api/v1/countries/${country.hid}`, { headers });
    expect(gone.status(), await gone.text()).toBe(204);
  }
});

/** A model, and a purchase request of one line of it, of the file's own. */
async function oneLine(request: APIRequestContext, headers: Headers, key: string) {
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${key} ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${key}-${id}`,
  });
  const reference = `REQ-${key}-${id}`;
  const made = (await make(request, headers, "/purchase-requests", {
    reference,
    status: "ordered",
    lines: [{ catalog_entry_hid: model.hid, quantity: 3 }],
  })) as unknown as { hid: string; lines: Array<{ hid: string; name: string }> };
  const [line] = made.lines as [{ hid: string; name: string }];
  return { request: made.hid, reference, line };
}

/** Save the notes of a purchase request's Details, which reads its lines again. */
async function saveRequestNotes(page: Page, hid: string, notes: string) {
  const details = region(page, "Details").locator("form");
  const saved = answer(page, "PATCH", `/purchase-requests/${hid}`);
  const lines = answer(page, "GET", `/purchase-requests/${hid}/lines`);
  await details.getByLabel("Notes", { exact: true }).fill(notes);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  expect((await lines).status()).toBe(200);
}

test("a line's form keeps what was typed while Details of the request is saved, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const bought = await oneLine(request, headers, "change");
  const { seen, settled } = await open(page, account);
  await page.goto(`./purchases/${bought.request}`);
  await page.getByRole("button", { name: `Change ${bought.line.name}` }).click();
  await keepsThenReloads(page, request, headers, settled, {
    form: page.getByTestId("change-line"),
    path: `/purchase-lines/${bought.line.hid}`,
    readFrom: `/purchase-lines/${bought.line.hid}`,
    list: `/purchase-requests/${bought.request}/lines`,
    label: "Notes",
    field: "notes",
    values: valuesOf("Line"),
    save: "Save",
    nudge: () => saveRequestNotes(page, bought.request, `Details ${id}`),
  });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("Receive on a line keeps what arrived while Details is saved, and through Reload after a stale refusal", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const bought = await oneLine(request, headers, "receive");
  const { seen, settled } = await open(page, account);
  await page.goto(`./purchases/${bought.request}`);
  await page.getByRole("button", { name: `Receive on ${bought.line.name}` }).click();
  const form = page.getByTestId("receive-line");
  const arrived = form.getByLabel("Serial numbers");
  const serials = `SN-${id}-1\nSN-${id}-2`;
  await settled();
  await arrived.fill(serials);
  await saveRequestNotes(page, bought.request, `Details ${id}`);
  await expect(arrived).toHaveValue(serials);

  // Somebody else changes the line: Receive is refused as stale, and Reload keeps what arrived.
  const path = `/purchase-lines/${bought.line.hid}`;
  await changeIt(request, headers, path, path, { notes: `Changed by another admin ${id}` });
  const refused = answer(page, "POST", `${path}/receive`);
  await form.getByRole("button", { name: /^Receive/ }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  const reread = answer(page, "GET", `/purchase-requests/${bought.request}/lines`);
  await form.getByRole("button", { name: "Reload", exact: true }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(form)).toHaveCount(0);
  await expect(arrived).toHaveValue(serials);
  const received = answer(page, "POST", `${path}/receive`);
  await form.getByRole("button", { name: /^Receive/ }).click();
  expect((await received).status()).toBe(201);
  await expect(page.getByText(/2 items were received on/)).toBeVisible();
  await expectClean(page, seen, ["409 POST"]);
});

test("a lifecycle rule's form, refused as stale, takes what the rule has by Reload, with the keyboard in it", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const { seen, settled } = await open(page, account);
  // Other files read the rules: the refusal is made here, and the rule is never saved.
  await page.route("**/api/v1/lifecycle-rules/*", (route) =>
    route.request().method() !== "PATCH"
      ? route.fallback()
      : route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({ type: "about:blank", title: "Stale version", status: 409 }),
        }),
  );
  await page.goto("./admin/lifecycle-rules");
  await page.getByRole("button", { name: "Edit the rule of Delivered" }).click();
  const form = page.getByTestId("rule-form");
  const keeps = form.getByLabel("An item keeps the disposition it came with");
  await settled();
  const was = await keeps.isChecked();
  await keeps.setChecked(!was);
  const refused = answer(page, "PATCH", /\/lifecycle-rules\//);
  await form.getByRole("button", { name: "Save rule" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  const reread = answer(page, "GET", "/lifecycle-rules");
  await press(form.getByRole("button", { name: "Reload", exact: true }));
  expect((await reread).status()).toBe(200);
  await expect(refusal(form)).toHaveCount(0);
  await expect(keeps).toBeChecked({ checked: was });
  await expect(form.locator(":focus")).toHaveCount(1);
  // It takes what is typed again, and would save it.
  await keeps.setChecked(!was);
  await expect(form.getByRole("button", { name: "Save rule" })).toBeEnabled();
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a value of a list of choices keeps what was typed while another is removed, says it was changed meanwhile, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const list = "catalog_function";
  // Of the file's own, and never offered: they are not active.
  const made = [];
  for (const [value, sort] of [
    [`${id}-a`, 9001],
    [`${id}-b`, 9002],
  ] as const) {
    made.push(
      await make(request, headers, "/choices", {
        list,
        value,
        label: `Label ${value}`,
        sort,
        active: false,
      }),
    );
  }
  const [first, second] = made as [{ hid: string }, { hid: string }];
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const row = page.locator("tr", { has: page.getByRole("rowheader", { name: `${id}-a` }) });
    // 0.9.34: the value reads as text until Edit is pressed, and Save closes it (P-400).
    await row.getByRole("button", { name: `Edit ${id}-a` }).click();
    const box = row.getByLabel(`Label of ${id}-a`);
    const path = `/choices/${first.hid}`;
    const readFrom = `/choices?list=${list}`;
    await settled();
    await box.fill(`Mine ${id}`);
    await changeIt(request, headers, path, readFrom, { label: `Theirs ${id}` });
    const removed = answer(page, "DELETE", `/choices/${second.hid}`);
    const reread = answer(page, "GET", "/choices");
    await page
      .locator("tr", { has: page.getByRole("rowheader", { name: `${id}-b` }) })
      .getByRole("button", { name: "Remove" })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove value" }).click();
    expect((await removed).status()).toBe(204);
    expect((await reread).status()).toBe(200);
    await expect(box).toHaveValue(`Mine ${id}`);
    await expect(row).toContainText(meanwhile(`Theirs ${id}`));

    // Changed again, and not read: refused as stale, and Reload drops what was typed.
    await changeIt(request, headers, path, readFrom, { label: `Again ${id}` });
    const refused = answer(page, "PATCH", path);
    await row.getByRole("button", { name: "Save", exact: true }).click();
    expect((await refused).status()).toBe(409);
    await expect(refusal(row)).toHaveText(STALE);
    const again = answer(page, "GET", "/choices");
    await row.getByRole("button", { name: "Reload", exact: true }).click();
    expect((await again).status()).toBe(200);
    await expect(refusal(row)).toHaveCount(0);
    await expect(box).toHaveValue(`Again ${id}`);
    await expect(row).not.toContainText("Changed, now");
    await box.fill(`Last ${id}`);
    const saved = answer(page, "PATCH", path);
    await row.getByRole("button", { name: "Save", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(`${id}-a saved.`)).toBeVisible();
    await expect(box).toHaveCount(0);
    await expect(row).toContainText(`Last ${id}`);
    await expect(row).not.toContainText("Changed, now");
    await expectClean(page, seen, ["409 PATCH"]);
  } finally {
    const gone = await request.delete(`./api/v1/choices/${first.hid}`, { headers });
    expect([204, 404]).toContain(gone.status());
    const other = await request.delete(`./api/v1/choices/${second.hid}`, { headers });
    expect([204, 404]).toContain(other.status());
  }
});

test("a reference's Edit keeps what was typed while it is put on another record, and Reload drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const home = await make(request, headers, "/regions", { name: `Region ${id}` });
  await make(request, headers, "/regions", { name: `Annex ${id}` });
  const title = `Survey ${id}`;
  const link = await make(request, headers, "/reference-files/links", {
    attach_to: [home.hid],
    kind: "map",
    title,
    url: `https://maps.example.com/${id}/survey`,
  });
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/files?title=${encodeURIComponent(id)}`);
    await page.getByRole("button", { name: `Change ${title}`, exact: true }).click();
    const panel = page.locator(`tr[data-form-of="${link.hid}"]`);
    const edit = panel.getByRole("region", { name: "Edit", exact: true });
    const notes = edit.getByLabel("Notes", { exact: true });
    const path = `/reference-files/${link.hid}`;
    await settled();
    await notes.fill(`Mine ${id}`);
    await changeIt(request, headers, path, path, { notes: `Theirs ${id}` });
    // Put on another record from the same panel: the list is read again.
    const putOn = panel.getByRole("region", { name: "Put on other records" });
    await putOn.getByLabel("Find a record").fill(`Annex ${id}`);
    await putOn
      .getByRole("list", { name: /that match$/ })
      .getByRole("button", { name: new RegExp(`Annex ${id}`) })
      .click();
    const attached = answer(page, "POST", `${path}/attachments`);
    const reread = answer(page, "GET", "/reference-files");
    await putOn.getByRole("button", { name: /^Put it on/ }).click();
    expect((await attached).status()).toBe(200);
    expect((await reread).status()).toBe(200);
    await expect(notes).toHaveValue(`Mine ${id}`);
    await expect(edit).toContainText(meanwhile(`Theirs ${id}`));

    // Changed again, and not read: refused as stale, and Reload drops what was typed.
    await changeIt(request, headers, path, path, { notes: `Again ${id}` });
    const refused = answer(page, "PATCH", path);
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    expect((await refused).status()).toBe(409);
    await expect(refusal(edit)).toHaveText(
      "Record changed. Not saved: someone else changed it first. Reload, then try again.",
    );
    const again = answer(page, "GET", "/reference-files");
    await edit.getByRole("button", { name: "Reload", exact: true }).click();
    expect((await again).status()).toBe(200);
    await expect(refusal(edit)).toHaveCount(0);
    await expect(notes).toHaveValue(`Again ${id}`);
    await notes.fill(`Last ${id}`);
    const saved = answer(page, "PATCH", path);
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(`${title} saved.`)).toBeVisible();
    await expect(notes).toHaveValue(`Last ${id}`);
    await expectClean(page, seen, ["409 PATCH"]);
  } finally {
    const gone = await request.delete(`./api/v1/reference-files/${link.hid}`, { headers });
    expect([204, 404]).toContain(gone.status());
  }
});

test("Reload under the change of a registration on a system's page keeps the form, with the registration as it is now", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const name = `Monitor ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name,
    integration: "registered",
  });
  const item = await make(request, headers, "/items", {
    hostname: `${id}-watched`,
    lifecycle_state: "Delivered",
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    external_id: `node-${id}-1`,
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./systems/${system.hid}`);
  const grid = page.getByTestId("grid-system-registrations");
  await grid.locator("[row-id]").first().locator(".ag-selection-checkbox input").check();
  await page.getByRole("button", { name: "Change registration" }).click();
  const form = page.getByTestId("change-registration");
  const field = form.getByLabel("Its ID there");
  await settled();
  await field.fill(`node-${id}-2`);
  const path = `/registrations/${registration.hid}`;
  await changeIt(request, headers, path, path, { external_id: `node-${id}-3` });
  const refused = answer(page, "PATCH", path);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  const reread = answer(page, "GET", path);
  await form.getByRole("button", { name: "Reload", exact: true }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(form)).toHaveCount(0);
  await expect(form).toBeVisible();
  await field.fill(`node-${id}-4`);
  const saved = answer(page, "PATCH", path);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(form).toHaveCount(0);
  expect((await read<{ external_id: string }>(request, headers, path)).external_id).toBe(
    `node-${id}-4`,
  );
  await expectClean(page, seen, ["409 PATCH"]);
});

test("the roles a group grants stay on show while the group is read again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  // A group of the file's own, with no member: the role it grants is nobody's.
  const group = await make(request, headers, "/user-groups", { name: `Group ${id}` });
  await make(request, headers, "/role-grants", { group_hid: group.hid, role: "viewer" });
  const { seen, settled } = await open(page, account);
  await page.goto(`./admin/groups/${group.hid}`);
  const grants = page.getByTestId("group-grants");
  await expect(grants).toContainText("View-only");
  await settled();
  // The roles read again are held back: what was read stays on show meanwhile.
  const release = await hold(page, "GET", "**/api/v1/role-grants");
  const saved = answer(page, "PATCH", `/user-groups/${group.hid}`);
  const details = region(page, "Name and description");
  await details.getByLabel("Description", { exact: true }).fill(`Described ${id}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(() => release.asked()).toBe(1);
  await expect(grants).toContainText("View-only");
  const read = answer(page, "GET", "/role-grants");
  release();
  expect((await read).status()).toBe(200);
  await expect(grants).toContainText("View-only");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});
