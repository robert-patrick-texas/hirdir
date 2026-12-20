// The browser scenarios of release 0.9.20 of how far hirdir works with an external system
// (P-341, P-349):
//
//   S66  A building system is linked, with an address made of the ID a person gives a
//        building; a carrier's portal, linked, is that carrier's alone; a monitor and a
//        cloud dashboard are registered. The site shows the link once it has its ID there,
//        and the room in it none. The portal shows on the carrier's own circuit, once for
//        each ID the carrier gives it. The box of the monitor shows on a switch, and not on
//        the power supply in it, which says why.
//
// On the way: the form of a system asks for what its integration has; an ID that another
// site has is refused with a link to that site; View-only sees what is there, and nothing
// to press; and a bulk edit ticks the box of many, rejecting the rows it does nothing for.
//
// The file keeps the rules of support.ts: an Admin, a viewer and an Inventory account of
// its own, and its mark in every name it gives a record. A registered system puts a box on
// the pages of every other file too, so no scenario says that a record has no box: a unit
// test holds that (systems.test.ts). The systems are found by their names, and retired at
// the end.

import {
  type APIRequestContext,
  type Browser,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { type Headers, make, session } from "./referenceSteps";
import { count, openItem, region, whenApplied } from "./structure";
import { type Account, createAccount, expectClean, mark, signIn, test, watch } from "./support";
import { retireSystems } from "./systemSteps";

test.describe.configure({ mode: "serial" });

const id = mark("system-links");
const named = (name: string) => `${name} ${id}`;

const desk = named("Building Desk");
const portal = named("Carrier Portal");
const monitor = named("NetWatch");
const dash = named("Cloud Dash");
const wiki = named("Team Wiki");
const siteA = named("Campus A");
const siteB = named("Campus B");
const room = named("Room 1");
const carrier = named("Example Carrier");
const network = named("Example MPLS");
const circuit = named("Example circuit");
const host = `${id}-sw1`;
const second = `${id}-sw2`;
const supply = `${id}-psu1`;
const viewer = `${id}-viewer`;
const keeper = `${id}-inventory`;

const hids: Record<string, string> = {};
const hid = (name: string) => hids[name] ?? "";

/** The records, made once through the API as the file's own Admin. */
async function records(request: APIRequestContext, account: Account): Promise<Headers> {
  const headers = await session(request, account);
  if (hids[circuit]) return headers;
  const add = async (name: string, path: string, data: Record<string, unknown>) => {
    hids[name] = (await make(request, headers, path, data)).hid;
    return hid(name);
  };
  await add("region", "/regions", { name: named("Links Works") });
  for (const site of [siteA, siteB]) {
    await add(site, "/sites", { name: site, region_hid: hid("region") });
  }
  await add(room, "/locations", { name: room, site_hid: hid(siteA) });
  await add("vendor", "/vendors", { name: named("Example Networks") });
  await add("model", "/catalog-entries", {
    vendor_hid: hid("vendor"),
    pid: `EN-48P-${id}`,
    type: "switch",
  });
  for (const [place, name] of [host, second].entries()) {
    await add(name, "/items", {
      catalog_entry_hid: hid("model"),
      serial_number: `ENL${id.slice(-6).toUpperCase()}0${place + 1}`,
      hostname: name,
    });
  }
  await add(supply, "/items", { name: supply, parent_item_hid: hid(host) });
  await add(carrier, "/vendors", { name: carrier });
  await add(network, "/circuit-groups", {
    name: network,
    kind: "network",
    carrier_hid: hid(carrier),
  });
  await add(circuit, "/circuits", {
    name: circuit,
    carrier_hid: hid(carrier),
    carrier_circuit_id: "EX-1001",
    a_location_hid: hid(room),
    z_note: "elsewhere",
  });
  const answer = await request.post(`./api/v1/circuits/${hid(circuit)}/carriers`, {
    headers,
    data: { role: "last_mile", side: "z", carrier_circuit_id: "LM-2002" },
  });
  expect(answer.status(), await answer.text()).toBe(201);
  reader = await createAccount(request, viewer, "viewer");
  return headers;
}

let reader: Account | null = null;
const made: string[] = [];

async function openAs(browser: Browser, who: Account, path: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, who);
  await page.goto(`.${path}`);
  return { page, close: () => context.close() };
}

const asViewer = (browser: Browser, path: string) => openAs(browser, reader as Account, path);

/** The section of the external systems of the record on show. */
const section = (page: Page): Locator => region(page, "External systems");

/** The row of a linked system in it. */
const linkedRow = (page: Page, system: string): Locator =>
  page.getByTestId("linked-systems").locator(`tr[data-system="${system}"]`);

const box = (page: Page, system: string): Locator =>
  section(page)
    .getByRole("group", { name: "Registered with" })
    .getByRole("checkbox", { name: system, exact: true });

/**
 * The form of a new system, with a kind chosen: system-kinds.spec.ts makes `other`, the
 * kind a form starts with, inactive for a moment while it runs beside this file, and a
 * system of a kind that is not offered is refused (support.ts, rule 5).
 */
async function newSystem(page: Page): Promise<Locator> {
  await page.goto("./systems");
  await page.getByRole("button", { name: "New system" }).click();
  const form = region(page, "New external system");
  await form.getByLabel("Kind").selectOption({ label: "Discovery" });
  return form;
}

test("the form of a system asks for what its integration has, and its page shows it (P-341)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(180_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);

  // General, as a new system is: nothing is asked of where it shows.
  let form = await newSystem(page);
  await expect(form.getByLabel("Integration")).toHaveValue("general");
  await expect(form).toContainText("It is named here, and shows on no other page.");
  await expect(form.getByRole("group", { name: "Shows on" })).toHaveCount(0);
  await expect(form.getByLabel("Link to a record")).toHaveCount(0);
  await expect(form.getByLabel("It knows an item by")).toHaveCount(0);
  await form.getByLabel("Name (required)").fill(wiki);
  await form.getByRole("button", { name: "Create system" }).click();
  await expect(page.getByRole("heading", { level: 1, name: wiki })).toBeVisible();
  made.push(new URL(page.url()).pathname);
  await expect(page.getByTestId("system-integration")).toContainText("General");
  // Nothing is registered with it, and nothing is said of that.
  await expect(page.getByTestId("system-registrations")).toHaveCount(0);
  await expect(region(page, "Registrations")).toHaveCount(0);

  // Linked: where, whose, and the address of its links, with what each kind gives it.
  form = await newSystem(page);
  await form.getByLabel("Name (required)").fill(desk);
  await form.getByLabel("Integration").selectOption({ label: "Linked" });
  const kinds = form.getByRole("group", { name: "Shows on" });
  await kinds.getByLabel("Sites", { exact: true }).check();
  const address = form.getByLabel("Link to a record");
  await expect(form).toContainText("The address may hold {hid}, {name}, {external_id} or {code}.");
  await expect(form.getByLabel("It knows an item by")).toHaveCount(0);
  // A word in braces that is none is refused at the field, saying which there are.
  await address.fill("https://building.example/detail/{building}");
  await form.getByRole("button", { name: "Create system" }).click();
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(address).toBeFocused();
  await expect(form).toContainText("{building} is no placeholder");
  await expect(form).not.toContainText("link_template");
  // So is one that nothing it shows on has.
  await address.fill("https://building.example/detail/{serial_number}");
  await form.getByRole("button", { name: "Create system" }).click();
  await expect(form).toContainText(
    "{serial_number} is a value of items, which the system does not show on",
  );
  // With no address of its own and none of a record, it says that it gives no link.
  await address.fill("");
  await form.getByRole("button", { name: "Create system" }).click();
  await expect(page.getByRole("heading", { level: 1, name: desk })).toBeVisible();
  made.push(new URL(page.url()).pathname);
  hids[desk] = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  await expect(page.getByTestId("system-shows-on")).toHaveText("Sites");
  await expect(page.getByTestId("system-link")).toHaveText(/^None: it gives no link until/);
  const change = region(page, "Details");
  await change.getByLabel("Link to a record").fill("https://building.example/detail/{external_id}");
  await change.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("system-link")).toHaveText(
    "https://building.example/detail/{external_id}",
  );

  // A vendor's: the form says that it shows on no place.
  form = await newSystem(page);
  await form.getByLabel("Name (required)").fill(portal);
  await form.getByLabel("Integration").selectOption({ label: "Linked" });
  const on = form.getByRole("group", { name: "Shows on" });
  for (const kind of ["Sites", "Circuits", "Circuit groups", "Vendors"]) {
    await on.getByLabel(kind, { exact: true }).check();
  }
  await form.getByLabel("Vendor", { exact: true }).selectOption({ label: carrier });
  await expect(on).toContainText("A vendor's system shows on no region, site or location.");
  await on.getByLabel("Sites", { exact: true }).uncheck();
  await form.getByLabel("URL").fill("https://carrier.example/portal/");
  await form
    .getByLabel("Link to a record")
    .fill("https://carrier.example/portal/circuit?id={carrier_circuit_id}");
  await form.getByRole("button", { name: "Create system" }).click();
  await expect(page.getByRole("heading", { level: 1, name: portal })).toBeVisible();
  made.push(new URL(page.url()).pathname);

  // Registered: items and device groups are ticked with it, and an Admin says what it
  // knows a thing by.
  for (const [name, kind] of [
    [monitor, "Monitoring"],
    [dash, "Cloud service"],
  ] as const) {
    form = await newSystem(page);
    await form.getByLabel("Name (required)").fill(name);
    await form.getByLabel("Kind").selectOption({ label: kind });
    await form.getByLabel("Integration").selectOption({ label: "Registered" });
    const shows = form.getByRole("group", { name: "Shows on" });
    await expect(shows.getByLabel("Items", { exact: true })).toBeChecked();
    await expect(shows.getByLabel("Device groups", { exact: true })).toBeChecked();
    await expect(form.getByLabel("It knows an item by")).toHaveValue("");
    // The monitor leads to the web page of each device itself, by its host name.
    await expect(form).toContainText("The site may be the device's own: https://{fqdn}/");
    if (name === monitor) {
      await form.getByLabel("Link to a record").fill("https://{hostname}.mgmt.example.net:8443/");
    }
    await form.getByRole("button", { name: "Create system" }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    made.push(new URL(page.url()).pathname);
    hids[name] = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  }
  await expect(page.getByTestId("system-identifies")).toContainText("Its hardware");

  // The Inventory role changes the rest of it, and reads what it knows an item by.
  const inventory = await createAccount(request, keeper, "inventory");
  const kept = await openAs(browser, inventory, `/systems/${hid(dash)}`);
  const details = region(kept.page, "Details");
  await expect(details.getByTestId("shown-identifies")).toContainText(
    "Its hardware. An Admin changes it.",
  );
  await details.getByLabel("Notes").fill("Kept by the cloud team");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(kept.page.getByText("The system was saved.")).toBeVisible();
  await kept.close();

  // The list has how far hirdir works with each, filtered and sorted by the server.
  await page.goto(`./systems?filter=${encodeURIComponent(`name:contains:${id}`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("5 systems");
  const grid = page.getByTestId("grid-external-systems");
  const row = grid.locator("[row-id]", { hasText: portal });
  await expect(row.locator('[col-id="integration"]')).toHaveText("Linked");
  await expect(row.locator('[col-id="vendor.name"]').getByRole("link")).toHaveText(carrier);
  await expectClean(page, seen, ["422 POST", "422 POST"]);
});

test("S66: a site has its ID in a building system, entered on its page, and the link it makes; a room in it has none (P-341)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const placeA = `/geography/site/${hid(siteA)}`;

  // Before it has one, the system shows to who may enter it, with no link.
  await page.goto(`.${placeA}`);
  const row = linkedRow(page, desk);
  await expect(row).toContainText("No link: it needs its ID there");
  const add = row.getByRole("button", { name: `Add the ID of ${siteA} in ${desk}` });
  await add.click();
  const form = page.getByTestId("external-id");
  await expect(form.getByLabel("Its ID there (required)")).toBeFocused();
  await expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
  // By the keyboard alone: typed, sent with Enter, and back on the button of its row.
  await page.keyboard.type("B 1042");
  await page.keyboard.press("Enter");
  await expect(
    section(page)
      .getByRole("status")
      .filter({ hasText: `${desk} knows` }),
  ).toContainText(`${desk} knows ${siteA} as B 1042.`);
  const link = row.getByRole("link", { name: `Open in ${desk} for ${siteA}` });
  // The value is encoded whole, and the page it opens is given nothing of hirdir's.
  await expect(link).toHaveAttribute("href", "https://building.example/detail/B%201042");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  const change = row.getByRole("button", { name: `Change the ID of ${siteA} in ${desk}` });
  await expect(change).toBeFocused();
  await change.click();
  await form.getByLabel("Its ID there").fill("B-1042");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(link).toHaveAttribute("href", "https://building.example/detail/B-1042");
  // Cancel leaves it as it is, and the keyboard where it was.
  await change.click();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(change).toBeFocused();

  // Another site may not have it: the refusal is at the field, and names the site.
  await page.goto(`./geography/site/${hid(siteB)}`);
  await linkedRow(page, desk)
    .getByRole("button", { name: /^Add the ID/ })
    .click();
  await form.getByLabel("Its ID there").fill("B-1042");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByLabel("Its ID there")).toHaveAttribute("aria-invalid", "true");
  // The field that was refused has the keyboard, which the sending took off it.
  await expect(form.getByLabel("Its ID there")).toBeFocused();
  await expect(form.getByRole("link", { name: siteA })).toHaveAttribute(
    "href",
    new RegExp(`/geography/site/${hid(siteA)}$`),
  );

  // View-only sees the link and the ID, and nothing to press; and of a site with neither,
  // nothing of the system.
  const read = await asViewer(browser, placeA);
  await expect(linkedRow(read.page, desk)).toContainText("B-1042");
  await expect(linkedRow(read.page, desk).getByRole("link", { name: /^Open in/ })).toBeVisible();
  await expect(section(read.page).getByRole("button")).toHaveCount(0);
  await read.page.goto(`./geography/site/${hid(siteB)}`);
  await expect(read.page.getByTestId("place-path")).toBeVisible();
  await expect(read.page.getByTestId("files-and-links")).toBeVisible();
  await expect(linkedRow(read.page, desk)).toHaveCount(0);
  await read.close();

  // The room in the site has nothing of it: the ID is the building's.
  await page.goto(`./geography/location/${hid(room)}`);
  await expect(page.getByTestId("place-path")).toContainText(room);
  await expect(page.getByTestId("files-and-links")).toBeVisible();
  await expect(linkedRow(page, desk)).toHaveCount(0);

  // Removed, after a question: the link goes with it.
  await page.goto(`.${placeA}`);
  await row.getByRole("button", { name: `Remove the ID of ${siteA} in ${desk}` }).click();
  const asked = page.getByRole("dialog", { name: `Remove the ID of ${siteA} in ${desk}?` });
  await asked.getByRole("button", { name: "Remove the ID" }).click();
  await expect(row).toContainText("No link: it needs its ID there");
  await expect(add).toBeFocused();
  await expectClean(page, seen, ["409 POST"]);
});

test("S66: a carrier's portal shows on the circuit, the network and the vendor it is of, with a link for each ID the carrier gives (P-341)", async ({
  page,
  account,
  request,
}) => {
  const headers = await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./circuits/${hid(circuit)}`);
  const row = linkedRow(page, portal);
  await expect(row.getByRole("link", { name: `Open in ${portal} for ${circuit}` })).toHaveAttribute(
    "href",
    "https://carrier.example/portal/circuit?id=EX-1001",
  );
  await expect(
    row.getByRole("link", { name: `Last mile, Z side in ${portal} for ${circuit}` }),
  ).toHaveAttribute("href", "https://carrier.example/portal/circuit?id=LM-2002");
  // The link is made of the ID the carrier gives a circuit. A circuit with none says so, and
  // is asked for no other ID; nor is a network or a vendor, which never has one.
  const bare = await make(request, headers, "/circuits", {
    name: named("Ordered circuit"),
    carrier_hid: hid(carrier),
    a_location_hid: hid(room),
    z_note: "elsewhere",
  });
  for (const [path, why] of [
    [`circuits/${bare.hid}`, "it needs the carrier circuit ID"],
    [`circuit-groups/${hid(network)}`, "which a circuit group has not"],
    [`vendors/${hid(carrier)}`, "which a vendor has not"],
  ] as const) {
    await page.goto(`./${path}`);
    await expect(linkedRow(page, portal)).toContainText(/No link: /);
    await expect(linkedRow(page, portal)).toContainText(why);
    await expect(linkedRow(page, portal).getByRole("button")).toHaveCount(0);
  }
  // Another vendor's page has nothing of it.
  await page.goto(`./vendors/${hid("vendor")}`);
  await expect(page.getByTestId("review-status")).toBeVisible();
  await expect(region(page, "Details")).toBeVisible();
  await expect(linkedRow(page, portal)).toHaveCount(0);
  await expectClean(page, seen);
});

test("a segment whose carrier bills a cost line is not removed: why is said in plain words, and the keyboard is back on its button", async ({
  page,
  account,
  request,
}) => {
  const headers = await records(request, account);
  for (const [part, data] of [
    ["carriers", { vendor_hid: hid("vendor"), role: "last_mile", carrier_circuit_id: "LM-3003" }],
    ["costs", { vendor_hid: hid("vendor"), description: "Last mile", monthly_cost: "10.00" }],
  ] as const) {
    const answer = await request.post(`./api/v1/circuits/${hid(circuit)}/${part}`, {
      headers,
      data,
    });
    expect(answer.status(), await answer.text()).toBe(201);
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./circuits/${hid(circuit)}`);
  const segments = page.getByTestId("segments");
  const remove = segments
    .locator("tr", { hasText: "LM-3003" })
    .getByRole("button", { name: /^Remove/ });
  await remove.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Remove/ })
    .click();
  await expect(segments.locator(".alert-error")).toContainText("1 cost line names this carrier");
  await expect(segments.locator(".alert-error")).not.toContainText("vendor_hid");
  await expect(remove).toBeFocused();
  await expectClean(page, seen, ["409 DELETE"]);
});

test("two people tick one box: the second is told, and the section shows what is so; an ID that another item has is refused at its field (P-349)", async ({
  page,
  account,
  request,
}) => {
  const headers = await records(request, account);
  const extra = (
    await make(request, headers, "/items", {
      catalog_entry_hid: hid("model"),
      serial_number: `ENL${id.slice(-6).toUpperCase()}09`,
      name: `twice-${id}`,
    })
  ).hid;
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./items/${extra}`);
  await expect(box(page, monitor)).not.toBeChecked();
  // Somebody else has ticked it since the page was read.
  await make(request, headers, "/registrations", {
    system_hid: hid(monitor),
    item_hid: extra,
    status: "pending",
  });
  await box(page, monitor).click();
  await expect(section(page).locator(".alert-error")).toContainText(
    `It is already registered with ${monitor}`,
  );
  await expect(box(page, monitor)).toBeChecked();
  const row = page.getByTestId("registrations").locator(`tr[data-system="${monitor}"]`);
  await expect(row).toHaveAttribute("data-status", "pending");

  // The ID of another that stands: the tool's next report would name neither.
  const other = (
    await make(request, headers, "/items", {
      catalog_entry_hid: hid("model"),
      serial_number: `ENL${id.slice(-6).toUpperCase()}08`,
      name: `first-${id}`,
    })
  ).hid;
  await make(request, headers, "/registrations", {
    system_hid: hid(monitor),
    item_hid: other,
    external_id: "node-1",
  });
  await page.getByRole("button", { name: `Change the registration with ${monitor}` }).click();
  const form = page.getByTestId("change-registration");
  const field = form.getByLabel("Its ID there");
  await field.fill("node-1");
  await page.keyboard.press("Enter");
  await expect(form).toContainText(`another item has it in ${monitor}, first-${id}`);
  await expect(field).toBeFocused();
  await expect(form.getByRole("link", { name: `first-${id}` })).toBeVisible();

  // Changed by somebody else meanwhile: Reload has the keyboard, and then the form again.
  const read = await request.get(`./api/v1/registrations?filter=item_hid:eq:${extra}`, {
    headers,
  });
  const [held] = ((await read.json()) as { items: { hid: string; row_version: number }[] }).items;
  await request.patch(`./api/v1/registrations/${held?.hid}`, {
    headers,
    data: { row_version: held?.row_version, external_id: "node-2" },
  });
  await field.fill("node-3");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("button", { name: "Reload" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("node-2");
  await expect(field).toBeFocused();

  // What is typed stays where the registration is changed beside the form: Confirmed now
  // makes it Registered, and Save then changes the ID alone.
  await field.fill("node-4");
  await row.getByRole("button", { name: `${monitor} confirmed it now` }).click();
  await expect(row).toHaveAttribute("data-status", "registered");
  await expect(form.getByLabel("Status")).toHaveValue("registered");
  await expect(field).toHaveValue("node-4");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(row).toContainText("node-4");
  await expect(row).toHaveAttribute("data-status", "registered");
  await expectClean(page, seen, ["409 POST", "409 PATCH", "409 PATCH"]);
});

test("S66: the box on a switch and not on its power supply, pressed with the keyboard; what is asked for, confirmed, cleared and asked for again (P-349)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  const headers = await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);

  await openItem(page, host);
  await box(page, monitor).focus();
  await page.keyboard.press("Space");
  await expect(box(page, monitor)).toBeChecked();
  const row = page.getByTestId("registrations").locator(`tr[data-system="${monitor}"]`);
  await expect(row).toContainText(`Pending: waits for ${monitor} to take it`);
  // The keyboard stays on the box through the change and what is read after it.
  await expect(box(page, monitor)).toBeFocused();
  // The other system's box is as it was.
  await expect(box(page, dash)).not.toBeChecked();

  // The system confirms: what hirdir asked for it has.
  await row.getByRole("button", { name: `${monitor} confirmed it now` }).click();
  await expect(row).toHaveAttribute("data-status", "registered");
  await expect(row.locator("time")).toBeVisible();
  // It has the switch, and so there is a link: to the switch's own page.
  await expect(row.getByRole("link", { name: `Open in ${monitor} for ${host}` })).toHaveAttribute(
    "href",
    `https://${host}.mgmt.example.net:8443/`,
  );

  // View-only: what it is registered with, and no box and no button.
  const read = await asViewer(browser, `/items/${hid(host)}`);
  await expect(
    read.page.getByTestId("registrations").locator(`tr[data-system="${monitor}"]`),
  ).toHaveAttribute("data-status", "registered");
  await expect(section(read.page).getByRole("checkbox")).toHaveCount(0);
  await expect(
    read.page.getByTestId("registrations").locator("tbody").getByRole("button"),
  ).toHaveCount(0);
  await read.close();

  // Refused, the box is as it was, and the reason stands beneath it.
  await page.route("**/api/v1/registrations/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 422,
          contentType: "application/problem+json",
          json: {
            title: "Not acceptable",
            status: 422,
            detail: "the system is busy",
            errors: [{ field: "status", message: "this external system is retired" }],
          },
        })
      : route.continue(),
  );
  await box(page, monitor).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(section(page)).toContainText("This external system is retired.");
  await expect(box(page, monitor)).toBeChecked();
  await page.unroute("**/api/v1/registrations/*");

  // The power supply in it has no box of the monitor, and says why; the dashboard knows
  // the hardware, and takes it.
  await page.goto(`./items/${hid(supply)}`);
  await expect(section(page).getByTestId("not-taken").filter({ hasText: monitor })).toContainText(
    "this is a minor item: the system takes the item it is installed in.",
  );
  await expect(box(page, dash)).not.toBeChecked();

  // A system that is retired takes nothing: it says so on what it is registered with.
  const spare = (
    await make(request, headers, "/external-systems", {
      name: named("Old Poller"),
      integration: "registered",
    })
  ).hid;
  await make(request, headers, "/registrations", {
    system_hid: spare,
    item_hid: hid(second),
    status: "registered",
  });
  await retireSystems(request, account, [spare]);
  await openItem(page, second);
  await expect(
    section(page)
      .getByTestId("not-taken")
      .filter({ hasText: named("Old Poller") }),
  ).toContainText(
    "no longer takes it: this external system is retired. Its registration stays until a person clears the box.",
  );
  await box(page, named("Old Poller")).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(
    page.getByTestId("registrations").locator(`tr[data-system="${named("Old Poller")}"]`),
  ).toHaveAttribute("data-status", "removed");
  await expect(box(page, named("Old Poller"))).toHaveCount(0);
  await expectClean(page, seen, ["422 PATCH"]);
});

test("an ID that the links take no more can be removed, and the keyboard is then on the heading; a host name that a browser takes for an IP address gives no link (P-341, P-349)", async ({
  page,
  account,
  request,
}) => {
  const headers = await records(request, account);
  const [notes, own] = [named("Team Notes"), named("Own Page")];
  for (const [name, link_template] of [
    [notes, "https://notes.example/{name}"],
    [own, "https://{hostname}/"],
  ] as const) {
    const system = { name, integration: "linked", shows_on: ["items"], link_template };
    hids[name] = (await make(request, headers, "/external-systems", system)).hid;
    made.push(hid(name));
  }
  const item = (
    await make(request, headers, "/items", { name: `numbered-${id}`, hostname: "3232235777" })
  ).hid;
  await make(request, headers, "/external-ids", {
    system_hid: hid(notes),
    record_type: "item",
    record_hid: item,
    external_id: "N-1",
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./items/${item}`);
  // The browser would go to 192.168.1.1.
  await expect(linkedRow(page, own)).toContainText(
    "No link: a browser takes the host name for an IP address, since it ends in a number",
  );
  await expect(linkedRow(page, own).locator('a[href^="https://"]')).toHaveCount(0);

  const row = linkedRow(page, notes);
  await expect(row).toContainText("N-1");
  await expect(row.getByRole("button", { name: /^(Add|Change)/ })).toHaveCount(0);
  await row.getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("button", { name: "Remove the ID", exact: true }).click();
  await expect(row).not.toContainText("N-1");
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(
    section(page).getByRole("heading", { name: "External systems", exact: true }),
  ).toBeFocused();

  // So on a page that has the section for itself, as a site's.
  await make(request, headers, "/external-ids", {
    system_hid: hid(desk),
    record_type: "site",
    record_hid: hid(siteB),
    external_id: "B-9",
  });
  const read = await request.get(`./api/v1/external-systems/${hid(desk)}`, { headers });
  const { row_version } = (await read.json()) as { row_version: number };
  const changed = await request.patch(`./api/v1/external-systems/${hid(desk)}`, {
    headers,
    data: { row_version, link_template: "https://building.example/all/{name}" },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  await page.goto(`./geography/site/${hid(siteB)}`);
  await linkedRow(page, desk)
    .getByRole("button", { name: /^Remove/ })
    .click();
  await page.getByRole("button", { name: "Remove the ID", exact: true }).click();
  await expect(linkedRow(page, desk)).not.toContainText("B-9");
  await expect(
    section(page).getByRole("heading", { name: "External systems", exact: true }),
  ).toBeFocused();
  await expectClean(page, seen);
});

test("a linked system made registered says how many IDs it holds, and each passes to its registration as the box is ticked (P-349)", async ({
  page,
  account,
  request,
}) => {
  const headers = await records(request, account);
  const assets = named("Asset Desk");
  const system = (
    await make(request, headers, "/external-systems", {
      name: assets,
      integration: "linked",
      shows_on: ["items", "sites"],
    })
  ).hid;
  made.push(system);
  for (const [record_type, record_hid] of [
    ["item", hid(second)],
    ["site", hid(siteB)],
  ] as const) {
    await make(request, headers, "/external-ids", {
      system_hid: system,
      record_type,
      record_hid,
      external_id: `AD-${record_type}`,
    });
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./systems/${system}`);
  const details = region(page, "Details");
  await expect(details).not.toContainText("has an ID there");
  await details.getByLabel("Integration").selectOption({ label: "Registered" });
  // The one of an item: that of a site stays as it is.
  await expect(details).toContainText(
    "1 item or device group has an ID there. It passes to its registration when its box is ticked, and is not shown until then.",
  );
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("system-integration")).toContainText("Registered");
  await openItem(page, second);
  await box(page, assets).check();
  await expect(
    page.getByTestId("registrations").locator(`tr[data-system="${assets}"]`),
  ).toContainText("AD-item");
  await expectClean(page, seen);
});

test("a bulk edit registers the items ticked, and rejects a row the system does not take, with why (P-349)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  // Both switches and the power supply: the first switch has the monitor already.
  const filter = JSON.stringify({
    or: [
      { field: "hostname", op: "prefix", value: id },
      { field: "name", op: "prefix", value: id },
    ],
  });
  await page.goto(`./items?filter=${encodeURIComponent(filter)}&minor=1`);
  await expect(page.getByTestId("grid-total")).toHaveText("3 items");
  await page.getByRole("button", { name: "Select all that match" }).click();
  await page.getByRole("button", { name: /^Bulk edit/ }).click();
  const form = page.getByTestId("bulk-edit");
  const join = form.getByRole("group", { name: "Register with" });
  const leave = form.getByRole("group", { name: "Leave" });
  await join.getByRole("checkbox", { name: monitor, exact: true }).check();
  // Asked for both ways, it is refused beside the second, by its name.
  await leave.getByRole("checkbox", { name: monitor, exact: true }).check();
  await form.getByRole("button", { name: "Preview the change" }).click();
  await expect(leave).toContainText(`${monitor} is also among those to register with`);
  await expect(leave.getByRole("checkbox").first()).toBeFocused();
  await leave.getByRole("checkbox", { name: monitor, exact: true }).uncheck();
  await form.getByRole("button", { name: "Preview the change" }).click();
  await expect(count(page, "updated")).toHaveText("1");
  await expect(count(page, "unchanged")).toHaveText("1");
  await expect(count(page, "rejected")).toHaveText("1");
  await expect(page.getByTestId("preview-rows")).toContainText(`${monitor}: this is a minor item`);
  await expect(page.getByTestId("preview-rows")).not.toContainText("register_with");
  await form.getByRole("button", { name: "Cancel" }).click();

  // The two switches alone, and the change applied.
  await page.goto(`./items?filter=${encodeURIComponent(`hostname:prefix:${id}`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  await page.getByRole("button", { name: "Select all that match" }).click();
  await page.getByRole("button", { name: /^Bulk edit/ }).click();
  await join.getByRole("checkbox", { name: monitor, exact: true }).check();
  await form.getByRole("button", { name: "Preview the change" }).click();
  await form.getByRole("button", { name: /^Apply/ }).click();
  // The first has it already: its row is applied, and changes nothing.
  await whenApplied(form, 2);
  await openItem(page, second);
  await expect(box(page, monitor)).toBeChecked();
  await expect(
    page.getByTestId("registrations").locator(`tr[data-system="${monitor}"]`),
  ).toHaveAttribute("data-status", "pending");

  await retireSystems(request, account, made);
  await expectClean(page, seen, ["422 POST"]);
});
