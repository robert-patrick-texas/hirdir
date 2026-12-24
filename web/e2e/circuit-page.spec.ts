// The browser scenarios of P-402: one circuit, and whom to call first.
//
//   At 1351 by 640, with the renewal alert, the carrier's circuit ID and the telephone number of
//   its support desk start at 320 pixels at the most, in every theme, and nothing scrolls
//   sideways, there, at 1265 or at 360. A long circuit ID is whole.
//   The band has each side: its site, its room, two devices and how many more, and the first
//   contact with a number; or its network; or where it ends. Every number dials.
//   One table has every contact, each with where it came from; each other part is a line.
//   No form is open. More opens each by the keyboard, and Close asks where something is typed.
//   A draft, a retired circuit, a dark fiber and a View-only person each read right.
//   One contract says first when it ends, what it covers and whom to call, by numbers that dial.
//   An event of the audit trail is one line, with its values on demand.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in every name it gives a record, made through the API as that Admin.

import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { openPart, part } from "./itemSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change } from "./retiredSteps";
import { alert, noSidewaysScroll, withAlert } from "./structure";
import { createAccount, expectClean, mark, signIn, test, titled, watch } from "./support";

const id = mark("circuit-page");
const random = id.slice(-6).toUpperCase();
const name = (text: string) => `${text} ${id}`;
const carrier = name("Example Telecom");
const link = name("Link");
const theirs = `KRFN-0123456789-ABCDEFGHIJ/${random}/0987654321/EXTL/0001`;
const contract = `MSA-${random}`;
const desk = titled(name("Repair Desk"));
const manager = titled(name("Morgan Example"));
const dana = titled(name("Dana Example"));
const dock = titled(name("Dock Example"));

interface Made {
  link: string;
  bare: string;
  draft: string;
  retired: string;
  contract: string;
  devices: string[];
}
let made: Made | undefined;

async function records(request: APIRequestContext, headers: Headers): Promise<Made> {
  if (made) return made;
  const add = async (path: string, data: unknown) => (await make(request, headers, path, data)).hid;
  const vendor = await add("/vendors", { name: carrier });
  const region = await add("/regions", { name: name("E") });
  const site = await add("/sites", { name: name("S"), region_hid: region });
  const building = await add("/locations", { name: name("B"), site_hid: site });
  const contact = (who: string, more: object) => add("/contacts", { name: who, ...more });
  const contacts = {
    desk: await contact(desk, { phone: "+1 555 0161", email: `repair-${id}@example.org` }),
    manager: await contact(manager, { phone: "+1 555 0160", phone2: "+1 555 0162" }),
    dana: await contact(dana, { phone: "+1 555 0100", email: `dana-${id}@example.net` }),
    dock: await contact(dock, { phone: "+1 555 0110" }),
  };
  await add(`/vendors/${vendor}/contacts`, {
    contact_hid: contacts.desk,
    role: "support_contact",
  });
  await add(`/vendors/${vendor}/contacts`, {
    contact_hid: contacts.manager,
    role: "account_manager",
  });
  for (const [role, contact_hid] of [
    ["shipping", contacts.dock],
    ["technical", contacts.dana],
  ]) {
    await add("/contact-assignments", { site_hid: site, contact_hid, role, priority: 1 });
  }
  const devices: string[] = [];
  for (const end of ["a", "b", "c"]) {
    devices.push(await add("/items", { hostname: `${id}-rtr-${end}` }));
  }
  const billed = await add("/contracts", {
    vendor_hid: vendor,
    number: contract,
    starts_on: "2025-01-01",
    ends_on: "2035-12-31",
    support_contact: "Example desk, +1 555 0142. Quote the contract.",
  });
  const main = await add("/circuits", {
    name: link,
    enterprise_circuit_id: `EC-${random}`,
    port_mbps: "1000",
    down_mbps: "200",
    a_location_hid: building,
    a_activated_on: "2025-08-18",
    z_note: "cloud on-ramp",
    carrier_hid: vendor,
    carrier_circuit_id: theirs,
    billing_contract: contract,
  });
  const connected = await request.post(`./api/v1/circuits/${main}/devices`, {
    headers,
    data: {
      devices: devices.map((item_hid, port) => ({
        item_hid,
        side: "a",
        interface: `Gi0/0/${port}`,
      })),
    },
  });
  expect(connected.ok(), await connected.text()).toBe(true);
  const ends = { a_location_hid: building, z_note: "demarc" };
  const retired = await add("/circuits", { name: name("Old line"), ...ends });
  await change(request, headers, "post", `/circuits/${retired}/retire`);
  made = {
    link: main,
    bare: await add("/circuits", { name: name("Dark fiber"), ...ends }),
    draft: await add("/circuits", { name: name("Ordered"), ...ends, record_status: "draft" }),
    retired,
    contract: billed,
    devices,
  };
  return made;
}

/** The page of a circuit as a person finds it, once the server has nothing more to say. */
async function open(page: Page, hid: string, title: string, hash = "") {
  await page.goto("./about");
  await page.goto(`./circuits/${hid}${hash}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(part(page, "History")).toContainText(/\d event/);
  await expect(part(page, "Files and links")).toContainText("none");
}

const box = (page: Page, which: "a" | "carrier" | "z", of: string) =>
  page.getByTestId(`band-${which}`).locator(`[data-fact="${of}"]`);
const figure = (page: Page, of: string) =>
  page.getByTestId("circuit-figures").locator(`[data-fact="${of}"]`);

test("The carrier's circuit ID and its desk are in the first window, in every theme, and every number dials (P-402)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const { link: hid } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await page.setViewportSize({ width: 1351, height: 640 });
  await withAlert(page);
  await signIn(page, account, "hirdir", "closed");
  await open(page, hid, link);
  await expect(alert(page)).toBeVisible();

  // Who carries it, by which ID, and whom to call, there and at each side.
  await expect(box(page, "carrier", "carrier").getByRole("link")).toHaveText(carrier);
  await expect(box(page, "carrier", "carrier-id")).toHaveText(theirs);
  await expect(box(page, "carrier", "our-id")).toHaveText(`EC-${random}`);
  await expect(box(page, "carrier", "desk")).toHaveText(
    `${desk} · +1 555 0161 · repair-${id}@example.org`,
  );
  await expect(box(page, "a", "site").getByRole("link")).toHaveText(name("S"));
  await expect(box(page, "a", "room").getByRole("link")).toHaveText(name("B"));
  await expect(box(page, "a", "devices").getByRole("listitem")).toHaveText([
    `${id}-rtr-a · Gi0/0/0`,
    `${id}-rtr-b · Gi0/0/1`,
    "1 more at the A side",
  ]);
  // The technical contact, though the dock is listed before.
  await expect(box(page, "a", "contact")).toHaveText(
    `${dana} · +1 555 0100 · Technical, from the site ${name("S")}`,
  );
  await expect(box(page, "z", "note")).toHaveText("cloud on-ramp");
  await expect(box(page, "z", "contact")).toHaveText("None on record");
  for (const [which, of, dial] of [
    ["carrier", "desk", "tel:+15550161"],
    ["a", "contact", "tel:+15550100"],
  ] as const) {
    await expect(box(page, which, of).locator('a[href^="tel:"]')).toHaveAttribute("href", dial);
  }

  // What it gives, whether it runs, and the contract that bills it.
  await expect(page.getByTestId("circuit-now")).toContainText("In service1G / 200M");
  await expect(figure(page, "speed")).toHaveText("down 200 Mbps, up 1,000 Mbps");
  await expect(figure(page, "in-service")).toHaveText("Yes, since 2025-08-18");
  await expect(figure(page, "contract")).toHaveText(`${contract}, until 2035-12-31`);
  await expect(figure(page, "contract").getByRole("link")).toHaveAttribute(
    "href",
    new RegExp(`/contracts/${made?.contract}$`),
  );

  const themes = await page.evaluate(() => window.theme.list.slice(1).map((theme) => theme.id));
  expect(themes.length).toBeGreaterThanOrEqual(7);
  for (const theme of themes) {
    await page.evaluate((one) => window.theme.choose(one), theme);
    await page.setViewportSize({ width: 1351, height: 640 });
    for (const [what, there] of [
      ["the carrier's circuit ID", box(page, "carrier", "carrier-id")],
      ["the number of the desk", box(page, "carrier", "desk").locator('a[href^="tel:"]')],
    ] as const) {
      const at = await there.boundingBox();
      expect.soft(at?.y ?? 999, `${theme}: where ${what} starts`).toBeLessThanOrEqual(320);
    }
    for (const width of [1351, 1265, 360]) {
      await page.setViewportSize({ width, height: 640 });
      await noSidewaysScroll(page);
      // The long ID is whole: nothing of it is past its box.
      const cut = await box(page, "carrier", "carrier-id").evaluate(
        (cell) => cell.scrollWidth - cell.clientWidth,
      );
      expect.soft(cut, `${theme}, ${width}: what is cut of the ID`).toBeLessThanOrEqual(0);
    }
  }
  await expectClean(page, seen);
});

test("One table has every contact, and each other part is one line (P-402)", async ({
  page,
  account,
  request,
}) => {
  const { link: hid, bare, draft } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await signIn(page, account, "hirdir", "closed");
  await open(page, hid, link);
  const rows = page.getByTestId("contacts-in-force").locator("tbody tr");
  await expect(rows.locator("td:first-child")).toHaveText([
    "Carrier",
    "Carrier",
    "A side",
    "A side",
  ]);
  await expect(rows.locator("th")).toHaveText([desk, manager, dock, dana]);
  await expect(rows.nth(1).getByTestId("contact-phone").getByRole("link")).toHaveText([
    "+1 555 0160",
    "+1 555 0162",
  ]);
  await expect(rows.nth(0).getByTestId("contact-source")).toHaveText(`From the carrier ${carrier}`);
  await expect(rows.nth(3).getByTestId("contact-source")).toContainText("From its site");
  // None is its own: there is nothing to change in the table.
  await expect(rows.getByRole("button")).toHaveCount(0);

  for (const [title, says] of [
    ["Devices", "3 at the A side"],
    ["Segments", `none: ${carrier} carries it from end to end`],
    ["Cost", "no cost line"],
    ["Groups", "none"],
    ["Files and links", "none"],
    ["Dates of both sides", "activated 2025-08-18"],
    ["Where it counts", `A side, ${name("S")}`],
    ["Retire", "can be brought back"],
    ["All facts", /^\d+, with the blank ones$/],
    ["History", /^\d+ events?$/],
  ] as const) {
    const line = part(page, title).locator("> details");
    await expect(line, `${title} is closed`).not.toHaveAttribute("open");
    await expect(line.locator("> summary .part-value")).toContainText(says);
  }
  // How many more devices there are leads to them all.
  await page.getByRole("button", { name: "1 more at the A side" }).click();
  await expect(part(page, "Devices").locator("tbody tr")).toHaveCount(3);
  // What was among the facts is there still, and so is what was changed.
  const facts = await openPart(page, "All facts");
  for (const label of ["Billing account", "Support weight", "Tags", "Notes", "HID"]) {
    await expect(facts.getByText(label, { exact: true })).toBeVisible();
  }
  await expect((await openPart(page, "History")).locator("tbody[data-action]")).not.toHaveCount(0);

  // A dark fiber with no carrier, and a draft.
  await open(page, bare, name("Dark fiber"));
  await expect(box(page, "carrier", "carrier")).toHaveText("None on record");
  await expect(box(page, "carrier", "desk")).toHaveText("None on record");
  await expect(box(page, "z", "note")).toHaveText("demarc");
  await open(page, draft, name("Ordered"));
  await expect(page.getByTestId("circuit-status")).toHaveText("Draft");
  await expect(page.getByTestId("circuit-now")).toContainText("Not in service");
  await expectClean(page, seen);
});

test("The forms open by the keyboard from More and Edit, and Close asks before it drops what was typed (P-402)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const { link: hid, retired } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await signIn(page, account, "hirdir", "closed");
  await open(page, hid, link);
  for (const form of ["Details", "Add a cost line", "Connect devices", "Name a contact"]) {
    await expect(part(page, form), `${form} is closed`).toHaveCount(0);
  }

  const more = page.getByRole("button", { name: `More for ${link}` });
  const acts = page.locator(".more-acts").getByRole("button");
  await more.focus();
  await page.keyboard.press("ArrowDown");
  await expect(acts).toHaveText(["Add a cost line", "Connect devices", "Name a contact", "Retire"]);
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  for (const [presses, focused] of [
    [0, part(page, "Add a cost line").getByLabel("Line (required)")],
    [1, part(page, "Connect devices").getByLabel("Side of what is chosen next")],
    [2, part(page, "Name a contact").getByLabel("Contact", { exact: true })],
    [3, page.getByRole("button", { name: "Retire this circuit" })],
  ] as const) {
    await more.focus();
    await page.keyboard.press("ArrowDown");
    await expect(acts.first()).toBeFocused();
    for (let press = 0; press < presses; press += 1) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(focused).toBeFocused();
    await expect(focused).toBeInViewport();
  }

  // Nothing typed: Close closes. Something typed: it asks, and Cancel keeps it.
  const cost = part(page, "Add a cost line");
  const close = cost.getByRole("button", { name: "Close", exact: true });
  await cost.getByLabel("Line (required)").fill("Port");
  await close.click();
  const ask = page.getByRole("dialog");
  await expect(ask).toContainText(
    "What is typed or chosen in Add a cost line, and not saved, is dropped.",
  );
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(close).toBeFocused();
  await expect(cost.getByLabel("Line (required)")).toHaveValue("Port");
  await cost.getByLabel("Line (required)").fill("");
  await close.click();
  await expect(cost).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a cost line" })).toBeFocused();

  // The form of details, through a save that leaves nothing to ask about.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const details = part(page, "Details");
  await expect(details.getByLabel("Name (required)")).toBeFocused();
  await details.getByLabel("Description").fill("To the cloud");
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Circuit saved.")).toBeVisible();
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeFocused();

  // An address names a form or a part. A retired circuit shows how it is brought back.
  await open(page, hid, link, "#connect-devices");
  await expect(part(page, "Connect devices")).toBeInViewport();
  await open(page, retired, name("Old line"));
  await expect(page.getByTestId("circuit-status")).toHaveText("Retired");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bring back" })).toBeVisible();
  await expectClean(page, seen);

  // Who only reads is offered no form.
  const viewer = await createAccount(request, `e2e-${id}-viewer`, "viewer");
  const context = await page.context().browser()?.newContext();
  const looking = await context?.newPage();
  if (!context || !looking) throw new Error("no second window");
  await signIn(looking, viewer, "hirdir", "closed");
  await open(looking, hid, link);
  for (const button of [/^Edit$/, /^More for /, /^Name a contact$/]) {
    await expect(looking.getByRole("button", { name: button })).toHaveCount(0);
  }
  await expect(part(looking, "Retire")).toHaveCount(0);
  await context.close();
});

test("One contract says first when it ends, what it covers and whom to call, and the audit trail has a line for each event (P-402)", async ({
  page,
  account,
  request,
}) => {
  const {
    contract: hid,
    link: circuit,
    retired,
  } = await records(request, await session(request, account));
  const seen = await watch(page.context());
  await page.setViewportSize({ width: 1351, height: 640 });
  await signIn(page, account);
  await page.goto(`./contracts/${hid}`);
  const first = page.getByTestId("contract-in-force");
  await expect(first.locator("dt")).toHaveText([
    "Status",
    "Ends on",
    "Starts on",
    "Covers today",
    "Items covered today",
    "Items in scope",
    "Support contact",
    "Support URL",
    "Support level",
    "Account manager",
    "Reseller",
  ]);
  await expect(first.locator('[data-field="support_contact"] a')).toHaveAttribute(
    "href",
    "tel:+15550142",
  );
  await expect(first.locator('[data-field="ends_on"] dd')).toBeInViewport();
  await expect(first.locator('[data-field="support_contact"] dd')).toBeInViewport();
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText(
    "Period, and whom to ask",
  );

  for (const width of [1351, 1265]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto("./audit?action=retire&record_type=circuit");
    const short = page.locator("table.audit tbody tr").filter({ hasText: retired });
    await expect(short.locator("summary")).toHaveText("record status: active → retired");
    expect((await short.boundingBox())?.height, "one line of the trail").toBeLessThan(36);

    await page.goto("./audit?action=create&record_type=circuit");
    const row = page.locator("table.audit tbody tr").filter({ hasText: circuit });
    const line = row.locator("details > summary");
    await expect(line).toHaveText(/^name Link circuit-page-\w+, .* and \d+ more$/);
    await expect(row.locator("ul.changes")).toBeHidden();
    await line.click();
    await expect(row.locator("ul.changes")).toContainText(`carrier_circuit_id: (none) → ${theirs}`);
  }
  await expectClean(page, seen);
});
