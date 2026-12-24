// The browser scenarios of 0.9.27 for a row of a list whose record somebody else removed
// meanwhile (P-386, the owner's answers of 2026-12-18).
//
//   A form beneath the row, or a box in it, saved then: above its table the page says "Not
//   saved: someone else removed it.", in orange. The rows are read again, so that the row goes,
//   and the form with it. Remove of the row then: "Already removed.", in green, and the row
//   goes. The keyboard, which the row had, goes to the heading of the table, and a pointer gets
//   no ring there.
//
//   The forms: a tag, a network, a state and a country; on an item's page an address, a
//   registration, the end of a coverage and a reference file; on a circuit's page a cost line
//   and its end, a segment and a device's connection; the priority of a contact of a circuit, a
//   vendor, an agreement, a contract and a place; a vendor's ID in another system; a membership
//   of a stack, whose item an Admin deleted; and, above a grid, a registration on the page of
//   its system and the end of a coverage on that of its contract. capacity.spec.ts has the
//   correction of a week, as no other file records one.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in the name of every record it makes, through the API as that Admin. It makes no account.
// Rule 5: it adds a country of the codes ISO 3166-1 keeps for private use, with a state, as
// list-forms.spec.ts does, and removes it at the end; and a value that is never offered, as it
// is not active, to the list of choices `location_kind`, which no other file changes, and a
// scenario removes it.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { expectKeyboardOn, open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("removed-rows");
});

/** What the page of a scenario is worked with. */
interface On {
  page: Page;
  request: APIRequestContext;
  headers: Headers;
  settled: () => Promise<void>;
}

/** A list and one of its rows. */
interface Listed {
  /** Where the words stand: the section of the list, or the whole page. */
  part: Locator;
  heading: Locator;
  row: Locator;
  /** The record of the row, and what the page reads again, under /api/v1. */
  path: string;
  reread: string;
}

/** Somebody else removes a record through the API. */
async function removeIt({ request, headers }: On, path: string): Promise<void> {
  const gone = await request.delete(`./api/v1${path}`, { headers });
  expect([200, 204], `delete ${path}: ${await gone.text()}`).toContain(gone.status());
}

/** The words above the table, its row gone, and the keyboard on its heading. */
async function saidAndGone(on: On, c: Omit<Listed, "path">, kind: "warn" | "ok", words: string) {
  const told = c.part.locator(`.alert-${kind}`, { hasText: words });
  await expect(told).toHaveText(words);
  await expect(c.row).toHaveCount(0);
  await expect(c.part.locator(".alert-error")).toHaveCount(0);
  await expectKeyboardOn(on.page, on.settled, c.heading);
  await expect(told).toBeInViewport();
}

/**
 * The form of a row, open: somebody else removes the record, and what was typed is saved by
 * Enter. The page says so above the table, and the row and its form go.
 */
async function savedThen(
  on: On,
  c: Listed & {
    form: Locator;
    field: string | RegExp;
    typed: string;
    remove?: () => Promise<void>;
  },
): Promise<void> {
  const box = c.form.getByLabel(c.field);
  await expect(box).toBeVisible();
  await on.settled();
  await box.fill(c.typed);
  await (c.remove ?? (() => removeIt(on, c.path)))();
  const refused = answer(on.page, "PATCH", c.path);
  const reread = answer(on.page, "GET", c.reread);
  await box.press("Enter");
  expect((await refused).status()).toBe(404);
  expect((await reread).status()).toBe(200);
  await saidAndGone(on, c, "warn", "Not saved: someone else removed it.");
  await expect(c.form).toHaveCount(0);
}

/**
 * Remove of a row whose record somebody else removed already, with its question answered where
 * it asks one first.
 */
async function removedThen(
  on: On,
  c: Listed & { button: Locator; confirm?: string },
): Promise<void> {
  await expect(c.button).toBeVisible();
  await on.settled();
  await removeIt(on, c.path);
  const refused = answer(on.page, "DELETE", c.path);
  const reread = answer(on.page, "GET", c.reread);
  await press(c.button);
  if (c.confirm) {
    const dialog = on.page.getByRole("dialog");
    await press(dialog.getByRole("button", { name: c.confirm, exact: true }));
  }
  expect((await refused).status()).toBe(404);
  expect((await reread).status()).toBe(200);
  await saidAndGone(on, c, "ok", "Already removed.");
}

/** The codes ISO 3166-1 keeps for private use: none is the code of a country. */
const PRIVATE = [
  "AA",
  ...Array.from({ length: 14 }, (_, at) => `Q${String.fromCharCode(77 + at)}`),
  ...Array.from({ length: 26 }, (_, at) => `X${String.fromCharCode(65 + at)}`),
  "ZZ",
];

/** The heading of a page, by its words. */
function title(page: Page, name: string): Locator {
  return page.getByRole("heading", { level: 1, name, exact: true });
}

test("a tag, a network, a state, a country and a value of choices that somebody else removed: its form closes, its Remove is done already, and both are said above the table", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };
  const main = page.getByRole("main");

  // Tags.
  const [tagged, untagged] = [`form-${id}`, `remove-${id}`];
  const tag = await make(request, headers, "/tags", { label: tagged });
  const other = await make(request, headers, "/tags", { label: untagged });
  await page.goto("./admin/tags");
  const tagRow = (label: string) => page.locator(`tr[data-tag="${label}"]`);
  await page.getByRole("button", { name: `Edit the tag ${tagged}` }).click();
  const tags = { part: main, heading: title(page, "Tags"), reread: "/tags" };
  await savedThen(on, {
    ...tags,
    row: tagRow(tagged),
    path: `/tags/${tag.hid}`,
    form: page.getByTestId("tag-form"),
    field: /^Label/,
    typed: `mine-${id}`,
  });
  await removedThen(on, {
    ...tags,
    row: tagRow(untagged),
    path: `/tags/${other.hid}`,
    button: tagRow(untagged).getByRole("button", { name: "Remove", exact: true }),
    confirm: "Remove tag",
  });

  // Networks, whose form stands beneath the table.
  const [kept, dropped] = [`Form ${id}`, `Remove ${id}`];
  const network = await make(request, headers, "/networks", { label: kept, kind: "vrf" });
  const second = await make(request, headers, "/networks", { label: dropped, kind: "vrf" });
  await page.goto("./networks");
  const networkRow = (label: string) =>
    page.locator("tr").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
  const networks = { part: main, heading: title(page, "Networks"), reread: "/networks" };
  await page.getByRole("button", { name: `Rename or change the network ${kept}` }).click();
  await savedThen(on, {
    ...networks,
    row: networkRow(kept),
    path: `/networks/${network.hid}`,
    form: page.locator('section[aria-labelledby="edit-network"]'),
    field: /^Label/,
    typed: `Mine ${id}`,
  });
  await removedThen(on, {
    ...networks,
    row: networkRow(dropped),
    path: `/networks/${second.hid}`,
    button: networkRow(dropped).getByRole("button", { name: "Remove", exact: true }),
    confirm: "Remove network",
  });

  // A state and its country.
  const held = new Set(
    (await read<Array<{ code: string }>>(request, headers, "/countries")).map((one) => one.code),
  );
  const free = PRIVATE.filter((code) => !held.has(code));
  const code = free[Math.floor(Math.random() * free.length)] ?? "ZZ";
  const country = await make(request, headers, "/countries", { code, name: `Example Land ${id}` });
  const heading = title(page, "Choices");
  try {
    const states = page.getByTestId("states");
    const made = [];
    for (const [short, name] of [
      ["N1", "Northern"],
      ["S1", "Southern"],
    ] as const) {
      const data = { country: code, code: short, name: `${name} ${id}` };
      made.push(await make(request, headers, "/states", data));
    }
    await page.goto(`./admin/choices?list=states&country=${code}`);
    const stateRow = (short: string) => states.locator(`tr[data-state="${short}"]`);
    await stateRow("N1").getByRole("button", { name: /^Edit/ }).click();
    await savedThen(on, {
      part: main,
      heading,
      reread: "/states",
      row: stateRow("N1"),
      path: `/states/${made[0]?.hid}`,
      form: page.getByTestId("state-form"),
      field: /^Name/,
      typed: `Mine ${id}`,
    });
    await removedThen(on, {
      part: main,
      heading,
      reread: "/states",
      row: stateRow("S1"),
      path: `/states/${made[1]?.hid}`,
      button: stateRow("S1").getByRole("button", { name: /^Remove/ }),
      confirm: "Remove state",
    });
    await page.goto("./admin/choices?list=countries");
    const countryRow = page.getByTestId("countries").locator(`tr[data-country="${code}"]`);
    await countryRow.getByRole("button", { name: /^Edit/ }).click();
    await savedThen(on, {
      part: main,
      heading,
      reread: "/countries",
      row: countryRow,
      path: `/countries/${country.hid}`,
      form: page.getByTestId("country-form"),
      field: /^Name/,
      typed: `Mine ${id}`,
    });
  } finally {
    const gone = await request.delete(`./api/v1/countries/${country.hid}`, { headers });
    expect([204, 404]).toContain(gone.status());
  }

  // A value of a list of choices: Remove, and Up pressed by the keyboard.
  const list = "location_kind";
  for (const what of ["remove", "up"] as const) {
    const value = `${what}_${id.replace(/-/g, "_")}`;
    const choice = await make(request, headers, "/choices", {
      list,
      value,
      label: `Label ${id}`,
      sort: 9_000,
      active: false,
    });
    await page.goto(`./admin/choices?list=${list}`);
    const row = networkRow(value);
    const c = { part: main, heading, reread: "/choices", row, path: `/choices/${choice.hid}` };
    if (what === "remove") {
      const button = row.getByRole("button", { name: "Remove", exact: true });
      await removedThen(on, { ...c, button, confirm: "Remove value" });
      continue;
    }
    const up = row.getByRole("button", { name: `Move ${value} up` });
    await expect(up).toBeEnabled();
    await settled();
    await removeIt(on, c.path);
    const refused = answer(page, "PATCH", c.path);
    await press(up);
    expect((await refused).status()).toBe(404);
    await saidAndGone(on, c, "warn", "Not saved: someone else removed it.");
  }
  await expectClean(page, seen, [
    ...["404 PATCH", "404 DELETE"],
    ...["404 PATCH", "404 DELETE"],
    ...["404 PATCH", "404 DELETE", "404 PATCH"],
    ...["404 DELETE", "404 PATCH"],
  ]);
});

/** An item with a place in the scenario, under a maker and a model of its own. */
async function itemOf(request: APIRequestContext, headers: Headers) {
  const maker = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EN-48P-${id}`,
    type: "switch",
  });
  const item = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-switch`,
  });
  return { maker, item };
}

test("on an item's page, an address, a registration, a coverage and a reference file that somebody else removed: its form closes and its Remove is done already", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { maker, item } = await itemOf(request, headers);
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };

  // Two of each: one whose form is open, and one that is removed.
  const addresses: Array<{ address: string; hid: string }> = [];
  for (const address of ["2001:db8:8::1", "2001:db8:8::2"]) {
    const data = { item_hid: item.hid, address, role: "management" };
    addresses.push({ address, ...(await make(request, headers, "/addresses", data)) });
  }
  const registrations: Array<{ name: string; hid: string }> = [];
  for (const name of [`Poller ${id}`, `Watcher ${id}`]) {
    const system = await make(request, headers, "/external-systems", {
      name,
      integration: "registered",
      vendor_hid: maker.hid,
      shows_on: ["items"],
    });
    const data = { system_hid: system.hid, item_hid: item.hid, status: "registered" };
    registrations.push({ name, ...(await make(request, headers, "/registrations", data)) });
  }
  const coverages: Array<{ number: string; path: string }> = [];
  for (const number of [`CON-1-${id}`, `CON-2-${id}`]) {
    const contract = await make(request, headers, "/contracts", {
      number,
      vendor_hid: maker.hid,
      starts_on: "2026-01-01",
      ends_on: "2035-12-31",
    });
    const base = `/contracts/${contract.hid}/coverage`;
    await make(request, headers, base, { items: [{ item_hid: item.hid }] });
    const { items } = await read<{ items: Array<{ hid: string }> }>(request, headers, base);
    coverages.push({ number, path: `${base}/${items[0]?.hid}` });
  }
  const links: Array<{ name: string; hid: string }> = [];
  // On another record too, so that it is taken off the item and not erased with it.
  const elsewhere = await make(request, headers, "/regions", { name: `Region ${id}` });
  for (const name of [`Survey ${id}`, `Drawing ${id}`, `Plan ${id}`]) {
    const data = {
      attach_to: [item.hid, elsewhere.hid],
      kind: "other",
      title: name,
      url: `https://files.example.com/${encodeURIComponent(name)}`,
    };
    links.push({ name, ...(await make(request, headers, "/reference-files/links", data)) });
  }
  await page.goto(`./items/${item.hid}`);

  const addressPart = region(page, "Addresses");
  const ofAddresses = {
    part: addressPart,
    heading: page.locator("h2#addresses"),
    reread: "/addresses",
  };
  const addressRow = (at: number) =>
    addressPart.locator(`tr[data-address="${addresses[at]?.address}"]`);
  await addressRow(0)
    .getByRole("button", { name: /^Change the address / })
    .click();
  await savedThen(on, {
    ...ofAddresses,
    row: addressRow(0),
    path: `/addresses/${addresses[0]?.hid}`,
    form: page.locator('section[aria-labelledby="edit-address"]'),
    field: /^Address/,
    typed: "2001:db8:8::9",
  });
  await removedThen(on, {
    ...ofAddresses,
    row: addressRow(1),
    path: `/addresses/${addresses[1]?.hid}`,
    button: addressRow(1).getByRole("button", { name: "Remove", exact: true }),
    confirm: "Remove address",
  });

  const systems = region(page, "External systems");
  const ofSystems = {
    part: systems,
    heading: page.locator("h2#registrations"),
    reread: "/registrations",
  };
  const systemRow = (at: number) =>
    systems.getByTestId("registrations").locator(`tr[data-system="${registrations[at]?.name}"]`);
  const form = page.getByTestId("change-registration");
  for (const at of [0, 1]) {
    await page
      .getByRole("button", { name: `Change the registration with ${registrations[at]?.name}` })
      .click();
    const c = {
      ...ofSystems,
      row: systemRow(at),
      path: `/registrations/${registrations[at]?.hid}`,
    };
    if (at === 0) await savedThen(on, { ...c, form, field: "Its ID there", typed: "R-2" });
    else {
      await removedThen(on, {
        ...c,
        button: form.getByRole("button", { name: "Remove as a mistake" }),
        confirm: "Remove the registration",
      });
    }
  }

  const covered = region(page, "Coverage");
  const ofCoverage = {
    part: covered,
    heading: page.locator("h2#coverage"),
    reread: "/contract-coverage",
  };
  const coverageRow = (at: number) =>
    covered.locator(`tr[data-contract="${coverages[at]?.number}"]`);
  await coverageRow(0)
    .getByRole("button", { name: `End the coverage under ${coverages[0]?.number}` })
    .click();
  await savedThen(on, {
    ...ofCoverage,
    row: coverageRow(0),
    path: coverages[0]?.path ?? "",
    form: page.getByTestId("end-coverage"),
    field: /^Last day/,
    typed: "2030-06-30",
  });
  await removedThen(on, {
    ...ofCoverage,
    row: coverageRow(1),
    path: coverages[1]?.path ?? "",
    button: coverageRow(1).getByRole("button", { name: "Remove", exact: true }),
    confirm: "Remove the coverage",
  });

  const files = page.getByTestId("files-and-links");
  const ofFiles = { part: files, heading: page.locator("h2#references") };
  const fileRow = (at: number) => files.locator(`tr[data-reference="${links[at]?.hid}"]`);
  const reread = `/items/${item.hid}/references`;
  await page.getByRole("button", { name: `Change ${links[0]?.name}`, exact: true }).click();
  await savedThen(on, {
    ...ofFiles,
    reread,
    row: fileRow(0),
    path: `/reference-files/${links[0]?.hid}`,
    form: files
      .locator(`tr[data-form-of="${links[0]?.hid}"]`)
      .getByRole("region", { name: "Edit", exact: true }),
    field: /^Title/,
    typed: `Mine ${id}`,
  });
  await page.getByRole("button", { name: `Change ${links[1]?.name}`, exact: true }).click();
  await removedThen(on, {
    ...ofFiles,
    reread,
    row: fileRow(1),
    path: `/reference-files/${links[1]?.hid}`,
    button: files.getByRole("button", { name: "Delete", exact: true }),
    confirm: "Delete it",
  });
  const listed = await read<{ items: Array<{ hid: string; attachment_hid: string }> }>(
    request,
    headers,
    reread,
  );
  const plan = listed.items.find((one) => one.hid === links[2]?.hid);
  await page.getByRole("button", { name: `Change ${links[2]?.name}`, exact: true }).click();
  await removedThen(on, {
    ...ofFiles,
    reread,
    row: fileRow(2),
    path: `/reference-files/${links[2]?.hid}/attachments/${plan?.attachment_hid}`,
    button: files.getByRole("button", { name: "Remove from this item", exact: true }),
  });
  const each = ["404 PATCH", "404 DELETE"];
  await expectClean(page, seen, [...each, ...each, ...each, ...each, "404 DELETE"]);
});

/** A circuit with two cost lines, and a third to end, two segments and two routers. */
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
  const lines: Record<string, string> = {};
  for (const description of ["Port", "Loop", "Access"]) {
    const line = { description, monthly_cost: "100.00" };
    lines[description] = (await make(request, headers, `${path}/costs`, line)).hid;
  }
  const segments: string[] = [];
  for (const own of ["LM-1", "LM-2"]) {
    const segment = { role: "last_mile", side: "a", carrier_circuit_id: own };
    segments.push((await make(request, headers, `${path}/carriers`, segment)).hid);
  }
  const routers = [`${id}-edge`, `${id}-spare`];
  for (const hostname of routers) {
    const item = await make(request, headers, "/items", { hostname });
    const added = { devices: [{ item_hid: item.hid, side: "a" }] };
    const connected = await request.post(`./api/v1${path}/devices`, { headers, data: added });
    expect(connected.status(), await connected.text()).toBe(201);
  }
  const { devices } = await read<{ devices: Array<{ hid: string; name: string }> }>(
    request,
    headers,
    path,
  );
  return { path, site, carrier, lines, segments, routers, devices };
}

test("on a circuit's page, a cost line, a segment and a device's connection that somebody else removed: its form closes and its Remove is done already", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { path, lines, segments, routers, devices } = await circuitOf(request, headers);
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };
  await page.goto(`.${path}`);

  const costs = region(page, "Cost");
  const lineOf = (description: string) => ({
    part: costs,
    heading: page.locator("h2#costs"),
    reread: path,
    row: costs.locator(`tr[data-line="${description}"]`),
    path: `${path}/costs/${lines[description]}`,
  });
  const port = lineOf("Port");
  await port.row.getByRole("button", { name: "Change", exact: true }).click();
  await savedThen(on, {
    ...port,
    form: page.locator('[aria-labelledby^="cost-form-"]'),
    field: /^Monthly cost/,
    typed: "150.00",
  });
  const loop = lineOf("Loop");
  await loop.row.getByRole("button", { name: "End", exact: true }).click();
  await savedThen(on, {
    ...loop,
    form: page.locator('[aria-labelledby^="end-line-"]'),
    field: /^Last day billed/,
    typed: "2031-01-31",
  });
  const access = lineOf("Access");
  await removedThen(on, {
    ...access,
    button: access.row.getByRole("button", { name: "Remove", exact: true }),
    confirm: "Remove the line",
  });

  const part = region(page, "Segments");
  const segmentOf = (at: number) => ({
    part,
    heading: page.locator("h2#segments"),
    reread: path,
    row: part.locator("tr[data-segment]").filter({ hasText: `LM-${at + 1}` }),
    path: `${path}/carriers/${segments[at]}`,
  });
  const first = segmentOf(0);
  await first.row.getByRole("button", { name: /^Change the segment / }).click();
  await savedThen(on, {
    ...first,
    form: part.locator("tr.row-form"),
    field: "Carrier circuit ID",
    typed: "LM-9",
  });
  const last = segmentOf(1);
  await removedThen(on, {
    ...last,
    button: last.row.getByRole("button", { name: /^Remove the segment / }),
    confirm: "Remove the segment",
  });

  const connected = region(page, "Devices");
  const deviceOf = (name: string) => ({
    part: connected,
    heading: page.locator("h2#devices"),
    reread: path,
    row: connected.locator(`tr[data-device="${name}"]`),
    path: `${path}/devices/${devices.find((one) => one.name === name)?.hid}`,
  });
  const [edge, spare] = [deviceOf(routers[0] ?? ""), deviceOf(routers[1] ?? "")];
  await edge.row.getByRole("button", { name: /^Change the connection of / }).click();
  await savedThen(on, {
    ...edge,
    form: connected.locator("tr.row-form"),
    field: "Interface",
    typed: "Te1/1/2",
  });
  await removedThen(on, {
    ...spare,
    button: spare.row.getByRole("button", { name: "Disconnect", exact: true }),
    confirm: "Disconnect",
  });
  const each = ["404 PATCH", "404 DELETE"];
  await expectClean(page, seen, ["404 PATCH", ...each, ...each, ...each]);
});

test("the priority of a contact, and its Remove, where somebody else removed it from the record, on the pages of a circuit, a vendor, an agreement, a contract and a place, and the primary person of an owner", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const { path, carrier, site } = await circuitOf(request, headers);
  const agreement = await make(request, headers, "/agreements", {
    name: `Support ${id}`,
    vendor_hid: carrier.hid,
  });
  const contract = await make(request, headers, "/contracts", {
    number: `CON-${id}`,
    vendor_hid: carrier.hid,
  });
  const people = [];
  for (const name of ["Ada", "Sam"]) {
    people.push(await make(request, headers, "/contacts", { name: `${name} Example ${id}` }));
  }
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };

  const namings = "/contact-assignments";
  const pages = [
    { at: path, list: `${path}/contacts`, heading: "h2#circuit-contacts" },
    { at: `/vendors/${carrier.hid}`, heading: "h2#vendor-contacts" },
    { at: `/agreements/${agreement.hid}`, heading: "h2#contract-contacts" },
    { at: `/contracts/${contract.hid}`, heading: "h2#contract-contacts" },
    { at: `/geography/site/${site.hid}`, list: namings, heading: "h3#assigned-here" },
  ];
  for (const { at, list = `${at}/contacts`, heading } of pages) {
    const ofPlace = list === namings;
    const made = [];
    for (const person of people) {
      const naming = ofPlace
        ? { site_hid: site.hid, contact_hid: person.hid, role: "technical" }
        : { contact_hid: person.hid, role: "account_manager" };
      made.push(await make(request, headers, list, naming));
    }
    await page.goto(`.${at}`);
    const part = page.locator("section", { has: page.locator(heading) }).last();
    const rowOf = (name: string) => ({
      part,
      heading: page.locator(heading),
      reread: ofPlace ? namings : at,
      row: part.locator("tbody tr").filter({ hasText: `${name} Example ${id}` }),
    });
    const ada = rowOf("Ada");
    await savedThen(on, {
      ...ada,
      path: `${list}/${made[0]?.hid}`,
      form: ada.row.locator("form"),
      field: /^Priority of /,
      typed: "7",
    });
    const sam = rowOf("Sam");
    await removedThen(on, {
      ...sam,
      path: `${list}/${made[1]?.hid}`,
      button: sam.row.getByRole("button", { name: "Remove", exact: true }),
      confirm: ofPlace ? "Remove contact" : "Remove the naming",
    });
  }

  // The people of an owner: Make primary by the keyboard, and Remove.
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  const ownerPath = `/owners/${owner.hid}`;
  const kim = await make(request, headers, "/contacts", { name: `Kim Example ${id}` });
  for (const person of [kim, ...people]) {
    await make(request, headers, `${ownerPath}/members`, { contact_hid: person.hid });
  }
  const { members } = await read<{
    members: Array<{ hid: string; contact: { name: string } }>;
  }>(request, headers, ownerPath);
  await page.goto(`.${ownerPath}`);
  const part = region(page, "People");
  const memberOf = (name: string) => {
    const hid = members.find((one) => one.contact.name === `${name} Example ${id}`)?.hid;
    return {
      part,
      heading: page.locator("h2#people"),
      reread: ownerPath,
      row: part.locator(`tr[data-member="${hid}"]`),
      path: `${ownerPath}/members/${hid}`,
    };
  };
  const ada = memberOf("Ada");
  const button = ada.row.getByRole("button", { name: /^Make primary/ });
  await expect(button).toBeVisible();
  await settled();
  await removeIt(on, ada.path);
  const refused = answer(page, "PATCH", ada.path);
  await press(button);
  expect((await refused).status()).toBe(404);
  await saidAndGone(on, ada, "warn", "Not saved: someone else removed it.");
  const sam = memberOf("Sam");
  await removedThen(on, {
    ...sam,
    button: sam.row.getByRole("button", { name: "Remove", exact: true }),
    confirm: "Remove",
  });
  await expectClean(
    page,
    seen,
    Array.from({ length: 6 }, () => ["404 PATCH", "404 DELETE"]).flat(),
  );
});

test("a vendor's ID in another system that somebody else removed: its form closes, its Remove is done already, and the row of the system stays without it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Carrier ${id}` });
  const portal = `Carrier Portal ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: portal,
    integration: "linked",
    vendor_hid: vendor.hid,
    shows_on: ["vendors"],
    link_template: "https://portal.example.com/{external_id}",
  });
  const known = (external_id: string) =>
    make(request, headers, "/external-ids", {
      system_hid: system.hid,
      record_type: "vendor",
      record_hid: vendor.hid,
      external_id,
    });
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };
  const part = page.getByTestId("in-other-systems");
  const row = part.getByTestId("linked-systems").locator(`tr[data-system="${portal}"]`);
  const c = {
    part,
    heading: page.locator("#external-systems"),
    reread: `/vendors/${vendor.hid}/systems`,
  };
  // What goes is the ID in the row.
  const first = await known("P-1");
  await page.goto(`./vendors/${vendor.hid}`);
  await row.getByRole("button", { name: /^Change the ID of / }).click();
  await savedThen(on, {
    ...c,
    row: row.filter({ hasText: "P-1" }),
    path: `/external-ids/${first.hid}`,
    form: page.getByTestId("external-id"),
    field: /^Its ID there/,
    typed: "P-2",
  });
  await expect(row.getByRole("button", { name: /^Add the ID of / })).toBeVisible();
  const second = await known("P-3");
  await page.reload();
  await removedThen(on, {
    ...c,
    row: row.filter({ hasText: "P-3" }),
    path: `/external-ids/${second.hid}`,
    button: row.getByRole("button", { name: /^Remove/ }),
    confirm: "Remove the ID",
  });
  await expectClean(page, seen, ["404 PATCH", "404 DELETE"]);
});

test("a membership of a stack whose item an Admin deleted meanwhile: its form and its End close, and the row goes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const names = [`${id}-one`, `${id}-two`, `${id}-three`];
  const items: string[] = [];
  for (const hostname of names) {
    items.push((await make(request, headers, "/items", { hostname })).hid);
  }
  const stack = await make(request, headers, "/device-groups", {
    name: `${id}-stack`,
    type: "stack",
    members: items.map((item_hid) => ({ item_hid })),
  });
  const list = `/device-groups/${stack.hid}/members`;
  const given = await read<{ items: Array<{ hid: string; item_hid: string }> }>(
    request,
    headers,
    list,
  );
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };
  await page.goto(`./groups/${stack.hid}`);
  const part = region(page, "Members");
  for (const [at, what] of (["Change", "End"] as const).entries()) {
    const hid = items[at] ?? "";
    const row = part.getByTestId("members").locator(`tr[data-item="${hid}"]`);
    await row.getByRole("button", { name: `${what} the membership of ${names[at]}` }).click();
    await savedThen(on, {
      part,
      heading: page.locator("h2#members"),
      reread: list,
      row,
      path: `${list}/${given.items.find((one) => one.item_hid === hid)?.hid}`,
      form: part.locator("tr.row-form"),
      field: what === "Change" ? /^Position/ : /^Left on/,
      typed: what === "Change" ? "5" : "2026-01-02",
      remove: async () => {
        const deleted = await request.post("./api/v1/items/delete", {
          headers,
          data: { hids: [hid], reason: `Entered by mistake ${id}` },
        });
        expect(deleted.status(), await deleted.text()).toBe(200);
      },
    });
  }
  await expectClean(page, seen, ["404 PATCH", "404 PATCH"]);
});

test("above a grid: a registration on the page of its system and a coverage on that of its contract, which somebody else removed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const { maker, item } = await itemOf(request, headers);
  const system = await make(request, headers, "/external-systems", {
    name: `Monitor ${id}`,
    integration: "registered",
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    external_id: `node-${id}`,
  });
  const contract = await make(request, headers, "/contracts", {
    number: `CON-${id}`,
    vendor_hid: maker.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const base = `/contracts/${contract.hid}/coverage`;
  const cover = async () => {
    await make(request, headers, base, { items: [{ item_hid: item.hid }] });
    const { items } = await read<{ items: Array<{ hid: string }> }>(request, headers, base);
    return `${base}/${items[0]?.hid}`;
  };
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };

  const tick = (grid: string) =>
    page
      .getByTestId(`grid-${grid}`)
      .locator("[row-id]")
      .first()
      .locator(".ag-selection-checkbox input")
      .check();
  await page.goto(`./systems/${system.hid}`);
  await tick("system-registrations");
  await page.getByRole("button", { name: "Change registration" }).click();
  await savedThen(on, {
    part: region(page, "Registrations"),
    heading: page.locator("h2#system-registrations"),
    reread: "/registrations",
    row: page.getByTestId("grid-system-registrations").locator("[row-id]"),
    path: `/registrations/${registration.hid}`,
    form: page.getByTestId("change-registration"),
    field: "Its ID there",
    typed: `node-${id}-2`,
  });

  const c = {
    part: region(page, "Items it covers"),
    heading: page.locator("h2#contract-coverage"),
    reread: base,
    row: page.getByTestId("grid-contract-coverage").locator("[row-id]"),
  };
  const ended = await cover();
  await page.goto(`./contracts/${contract.hid}`);
  await tick("contract-coverage");
  await page.getByRole("button", { name: /^End coverage/ }).click();
  await savedThen(on, {
    ...c,
    path: ended,
    form: page.getByTestId("end-coverage"),
    field: /^Last day/,
    typed: "2030-06-30",
  });
  // The other coverage, removed as a mistake.
  const mistaken = await cover();
  await page.reload();
  await tick("contract-coverage");
  await page.getByRole("button", { name: /^Remove coverage/ }).click();
  const button = page.getByRole("button", { name: "Remove the coverage", exact: true });
  await expect(button).toBeVisible();
  await settled();
  await removeIt(on, mistaken);
  const refused = answer(page, "DELETE", mistaken);
  await press(button);
  expect((await refused).status()).toBe(404);
  await saidAndGone(on, c, "ok", "Already removed.");
  await expect(page.getByTestId("settle-coverage")).toHaveCount(0);
  await expectClean(page, seen, ["404 PATCH", "404 PATCH", "404 DELETE"]);
});

test("pressed by a pointer, a button on a row that somebody else removed leaves no ring on the heading, and whoever has gone elsewhere keeps the keyboard", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const labels = [`first-${id}`, `second-${id}`, `third-${id}`];
  const tags: string[] = [];
  for (const label of labels) tags.push((await make(request, headers, "/tags", { label })).hid);
  const { seen, settled } = await open(page, account);
  const on: On = { page, request, headers, settled };
  await page.goto("./admin/tags");
  const rowOf = (at: number) => page.locator(`tr[data-tag="${labels[at]}"]`);
  const remove = async (at: number) => {
    await expect(rowOf(at)).toBeVisible();
    await settled();
    await removeIt(on, `/tags/${tags[at]}`);
    await rowOf(at).getByRole("button", { name: "Remove", exact: true }).click();
    const refused = answer(page, "DELETE", `/tags/${tags[at]}`);
    await page.getByRole("dialog").getByRole("button", { name: "Remove tag" }).click();
    expect((await refused).status()).toBe(404);
  };
  await remove(0);
  await expect(rowOf(0)).toHaveCount(0);
  await settled();
  await expect(page.locator(".alert-ok")).toHaveText("Already removed.");
  await expect(page.locator(":focus-visible")).toHaveCount(0);

  // Whoever has put the keyboard elsewhere before the row goes keeps it there.
  const tagList = await page.route("**/api/v1/tags", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await page.getByRole("button", { name: `Edit the tag ${labels[2]}` }).focus();
    await route.fallback();
  });
  await remove(1);
  await expect(rowOf(1)).toHaveCount(0);
  await settled();
  await expect(page.getByRole("button", { name: `Edit the tag ${labels[2]}` })).toBeFocused();
  await tagList.dispose();
  await removeIt(on, `/tags/${tags[2]}`);
  await expectClean(page, seen, ["404 DELETE", "404 DELETE"]);
});
