// The browser scenarios of what the review of P-402 found, on the page of a circuit and of a
// contract as a person finds them, with every part closed. circuit-page.spec.ts has the page of
// a circuit itself. Each scenario here is of one fault, and makes the records it needs:
//
//   Whom to call: a link dials the number alone, the nearest place with a number is offered and
//   named, a desk that has retired is said to be, and a contract whose renewal is pending says
//   whom to go through before it offers the support line.
//   The forms: opened a second time, and closed with only a choice or a search in them.
//   The parts: a day that is still to come, one that could not be read, one that the address
//   names whose rows come late.
//   The audit trail: what was removed, cleared, put into a list and taken out of it.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in every name it gives a record, made through the API as that Admin.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { isOpen, lineOf, part } from "./itemSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change } from "./retiredSteps";
import { hold } from "./slow";
import { type Account, expectClean, mark, signIn, test, titled, watch } from "./support";
import { ofPath } from "./tableActionSteps";

const id = mark("circuit-closed");
const random = id.slice(-6).toUpperCase();
const name = (text: string) => `${text} ${id}`;

const adds =
  (request: APIRequestContext, headers: Headers) => async (path: string, data: unknown) =>
    (await make(request, headers, path, data)).hid;

/** A circuit from a building at a site of a region, all of the scenario's own. */
async function circuitOf(
  request: APIRequestContext,
  headers: Headers,
  key: string,
  data: Record<string, unknown> = {},
) {
  const add = adds(request, headers);
  const region = await add("/regions", { name: name(`Region ${key}`) });
  const site = await add("/sites", { name: name(`Site ${key}`), region_hid: region });
  const building = await add("/locations", { name: name(`Hall ${key}`), site_hid: site });
  const carrier = await add("/vendors", { name: name(`Carrier ${key}`) });
  const circuit = await add("/circuits", {
    name: name(key),
    a_location_hid: building,
    z_note: "carrier network",
    carrier_hid: carrier,
    ...data,
  });
  return { region, site, carrier, circuit, path: `/circuits/${circuit}` };
}

/** Signed in on a watched page, on which every part is closed. */
async function start(page: Page, account: Account) {
  const seen = await watch(page.context());
  await page.setViewportSize({ width: 1351, height: 640 });
  await signIn(page, account, "hirdir", "closed");
  return seen;
}

/** The page of a circuit, from another page, so that an address with a # is read anew. */
async function open(page: Page, hid: string, hash = "") {
  await page.goto("./about");
  await page.goto(`./circuits/${hid}${hash}`);
  await expect(page.getByTestId("circuit-now")).toBeVisible();
}

const band = (page: Page, which: "a" | "carrier" | "z", of: string) =>
  page.getByTestId(`band-${which}`).locator(`[data-fact="${of}"]`);

test("a link dials the number alone, and a desk that has retired is said to be", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const { carrier, circuit } = await circuitOf(request, headers, "desk");
  const desk = titled(name("Night Desk"));
  const hid = await add("/contacts", { name: desk, phone: "+1 555 0161 (24x7)" });
  await add(`/vendors/${carrier}/contacts`, { contact_hid: hid, role: "support_contact" });
  const seen = await start(page, account);
  await open(page, circuit);
  const box = band(page, "carrier", "desk");
  await expect(box).toHaveText(`${desk} · +1 555 0161 (24x7)`);
  await expect
    .soft(box.locator('a[href^="tel:"]'))
    .toHaveAttribute("href", "tel:+15550161", { timeout: 1_000 });

  // The desk retires: the page says so, and offers no number.
  await change(request, headers, "post", `/contacts/${hid}/retire`);
  await open(page, circuit);
  await expect(box).toHaveText(`The one on record is retired: ${desk}`);
  await expect(box.locator('a[href^="tel:"]')).toHaveCount(0);
  await expectClean(page, seen);
});

test("the contact of a side is of the nearest place that has a number, and the box names it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const { region, site, circuit } = await circuitOf(request, headers, "near");
  const [far, near] = [titled(name("Region Tech")), titled(name("Site Ops"))];
  await add("/contact-assignments", {
    region_hid: region,
    contact_hid: await add("/contacts", { name: far, phone: "+1 555 0100" }),
    role: "technical",
  });
  await add("/contact-assignments", {
    site_hid: site,
    contact_hid: await add("/contacts", { name: near, phone: "001 555 010 0145" }),
    role: "operational",
  });
  const seen = await start(page, account);
  await open(page, circuit);
  await expect(band(page, "a", "contact")).toHaveText(
    `${near} · 001 555 010 0145 · Operational, from the site ${name("Site near")}`,
  );
  await expect(band(page, "a", "contact").locator('a[href^="tel:"]')).toHaveAttribute(
    "href",
    "tel:0015550100145",
  );
  await expectClean(page, seen);
});

test("a contract whose renewal is pending says whom to go through before it offers the support line", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const contract = await add("/contracts", {
    vendor_hid: await add("/vendors", { name: name("Maker") }),
    number: `CON-${random}`,
    status: "renewal_pending",
    starts_on: "2020-01-01",
    ends_on: "2024-12-31",
    account_manager: "Morgan, +1 555 0160",
    support_contact: "Desk, +1 555 0142. 24 hours",
  });
  const seen = await start(page, account);
  await page.goto(`./contracts/${contract}`);
  const warning = page.getByTestId("renewal-pending");
  const line = page.locator('[data-field="support_contact"] a[href^="tel:"]');
  await expect(warning).toContainText("before calling the support line");
  await expect(warning).toBeInViewport({ ratio: 1 });
  await expect(line).toHaveAttribute("href", "tel:+15550142");
  const [above, beneath] = [await warning.boundingBox(), await line.boundingBox()];
  expect(above?.y ?? 999).toBeLessThan(beneath?.y ?? 0);
  await expectClean(page, seen);
});

test("a day that is still to come is not said to be past", async ({ page, account, request }) => {
  const headers = await session(request, account);
  const { circuit } = await circuitOf(request, headers, "days", {
    a_activated_on: "2025-08-18",
    a_disconnected_on: "2099-06-30",
    z_disconnected_on: "2099-07-31",
  });
  const seen = await start(page, account);
  await open(page, circuit);
  await expect(lineOf(page, "Dates of both sides")).toHaveText(
    "A side to be disconnected 2099-06-30, Z side to be disconnected 2099-07-31",
  );
  await expectClean(page, seen);
});

/** Open a form of the circuit on show by More, with the window at the top of the page. */
async function openByMore(page: Page, form: string) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  await page.getByRole("button", { name: /^More for / }).click();
  await page.locator(".more-acts").getByRole("button", { name: form }).click();
  return part(page, form);
}

test("a form of a circuit opened again has the window and the keyboard, as the first time", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { circuit } = await circuitOf(request, headers, "again");
  const seen = await start(page, account);
  await open(page, circuit);
  for (const [form, field] of [
    ["Add a cost line", "Line (required)"],
    ["Connect devices", "Side of what is chosen next"],
    ["Name a contact", "Contact"],
  ] as const) {
    for (const time of ["first", "second", "third"]) {
      const shown = await openByMore(page, form);
      const first = shown.getByLabel(field, { exact: true });
      await expect(first, `${form}, the ${time} time`).toBeFocused();
      await expect(first).toBeInViewport({ ratio: 1 });
      await shown.getByRole("button", { name: "Close", exact: true }).click();
      await expect(shown).toHaveCount(0);
    }
  }
  await expectClean(page, seen);
});

test("Close asks also where something is only chosen, or looked for", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { circuit } = await circuitOf(request, headers, "chosen");
  const seen = await start(page, account);
  await open(page, circuit);
  const ask = page.getByRole("dialog");
  for (const [form, field, typed] of [
    ["Name a contact", "For", ""],
    ["Name a contact", "Contact", "exa"],
    ["Connect devices", "Add an item", "exa"],
    ["Connect devices", "Add a device group", "exa"],
  ] as const) {
    const shown = await openByMore(page, form);
    const box = shown.getByLabel(field, { exact: true });
    await (typed ? box.fill(typed) : box.selectOption({ index: 1 }));
    await shown.getByRole("button", { name: "Close", exact: true }).click();
    await expect
      .soft(ask, `${form}, ${field}`)
      .toContainText("Close the form without saving?", { timeout: 1_000 });
    if (await ask.isVisible()) {
      await ask.getByRole("button", { name: "Close without saving" }).click();
    }
    await expect(shown).toHaveCount(0);
  }
  await expectClean(page, seen);
});

test("Close asks where only the carrier of a cost line is chosen, and not once the line is added", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const add = adds(request, headers);
  const { circuit, path } = await circuitOf(request, headers, "billed");
  const exchange = name("Exchange");
  await add(`${path}/carriers`, {
    vendor_hid: await add("/vendors", { name: exchange }),
    role: "last_mile",
    side: "a",
  });
  const seen = await start(page, account);
  await open(page, circuit, "#cost-form");
  const form = part(page, "Add a cost line");
  await form.getByLabel("Billed by").selectOption({ label: exchange });
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await form.getByLabel("Line (required)").fill("Local loop");
  await form.getByLabel("Monthly cost (required)").fill("120");
  await form.getByRole("button", { name: "Add the line" }).click();
  await expect(page.getByText(/^Line Local loop added to/)).toBeVisible();
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expectClean(page, seen);
});

test("a part of a circuit that the address names is followed as its rows come", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { circuit, path } = await circuitOf(request, headers, "late");
  for (let turn = 1; turn <= 8; turn += 1) {
    await change(request, headers, "patch", path, { notes: `Change ${turn} ${id}` });
  }
  const seen = await start(page, account);
  const rows = part(page, "History").locator("table.history tbody");
  const reading = await hold(page, "GET", ofPath("/audit-events"));
  await open(page, circuit, "#history");
  await expect.poll(() => isOpen(page, "History")).toBe(true);
  await expect.poll(reading.asked).toBeGreaterThan(0);
  reading();
  await expect(rows).toHaveCount(9);
  await expect(rows.nth(7)).toBeInViewport({ ratio: 1 });
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a part of a circuit that could not be read says so on its closed line", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { circuit, path } = await circuitOf(request, headers, "unread");
  await start(page, account);
  for (const read of ["/audit-events", `${path}/references`, `${path}/systems`]) {
    await page.route(ofPath(read), (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        body: JSON.stringify({ title: "Internal Server Error", status: 500, detail: "it broke" }),
      }),
    );
  }
  await open(page, circuit);
  for (const title of ["History", "Files and links", "External systems"]) {
    await expect(lineOf(page, title), title).toHaveText("not read");
    expect(await isOpen(page, title), `${title} is closed`).toBe(false);
  }
});

test("a line of the audit trail says what was removed or cleared, and what a list gained and lost", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { path } = await circuitOf(request, headers, "trail");
  const add = adds(request, headers);
  const line = await add(`${path}/costs`, { description: "Port", monthly_cost: "1250" });
  const gone = await request.delete(`./api/v1${path}/costs/${line}`, { headers });
  expect(gone.status(), await gone.text()).toBe(204);
  const item = `/items/${await add("/items", { hostname: `${id}-rtr`, asset_tag: `AT${random}` })}`;
  const tag = `${id}-lab`;
  await add("/tags", { label: tag });
  await change(request, headers, "patch", item, { asset_tag: null });
  await change(request, headers, "patch", item, { tags: [tag] });
  await change(request, headers, "patch", item, { tags: [] });

  const seen = await start(page, account);
  const lines = async (query: string, hid: string) => {
    await page.goto(`./audit?${query}`);
    const found = page.locator("table.audit tbody tr").filter({ hasText: hid }).locator("summary");
    await expect(found.first()).toBeVisible();
    return found;
  };
  await expect(await lines("action=delete&record_type=circuit_cost", line)).toHaveText(
    /^description: Port → \(none\), monthly cost: 1250(\.00)? → \(none\)/,
  );
  await expect(
    await lines("action=update&record_type=item", item.slice("/items/".length)),
  ).toHaveText([`tags: − ${tag}`, `tags: + ${tag}`, `asset tag: AT${random} → (none)`]);
  await expectClean(page, seen);
});
