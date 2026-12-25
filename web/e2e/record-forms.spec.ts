// The browser scenarios of 0.9.27 (P-384): the forms written by hand on the pages of the
// other records follow the one rule of a form, as those of an item's page do since 0.9.25.
//
//   A form is keyed by its record's HID alone, so that what a person chose or typed in it
//   stays while another form's save reads the record again: on a contract's page, the
//   agreement chosen to put it into and the renewal; on an agreement's page, its renewal
//   and what it does with each member; the links of a place and of a model; the person
//   chosen to add to an owner; and the contact named for a vendor.
//
//   A form gives the action the version and the HID of the record it sends a change with:
//   after a save of the contract whose answer was lost, a stale refusal of its period, and
//   whom to ask, says that the lost save may have been stored. So does End of a membership,
//   whose record is the membership, after its own save whose answer was lost.
//
//   A form offers Reload under a stale refusal: the members of an agreement to review, and
//   the people of an owner, where each row is sent with its own version.
//
//   A form that stays while the record is read again closes once the record may no longer
//   be changed: the links of a model that is retired while they are open. A choice that
//   somebody else has meanwhile made the record's own is dropped: the agreement chosen for
//   a contract, and the person chosen to add to an owner.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in the name of every record it makes, through the API as that Admin. It makes no
// account.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change } from "./retiredSteps";
import { memberRow, region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("record-forms");
});

/** What a form says of a save refused as stale. */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/** What it says where a save of the same record before it got no answer. */
const UNANSWERED =
  "Record changed. Not saved: your last save got no answer but may be stored. Reload, then try again.";

/**
 * The refusal a form shows: the first paragraph of its notice. A stale save is a warning,
 * in orange; the server out of reach is an error, in red (P-387 (2)).
 */
function refusal(part: Locator, kind: "warn" | "error" = "warn"): Locator {
  return part.locator(`.alert-${kind} > p`).first();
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

/** A vendor and an agreement with it, of the scenario's own. */
async function agreementOf(request: APIRequestContext, headers: Headers) {
  const vendor = await make(request, headers, "/vendors", { name: `Example Support ${id}` });
  const agreement = await make(request, headers, "/agreements", {
    name: `Agreement ${id}`,
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
    account_manager: `Sam Roe ${id}`,
  });
  return { vendor, agreement };
}

test("on a contract's page, the agreement chosen and the renewal typed stay while Details reads the contract again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { vendor, agreement } = await agreementOf(request, headers);
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2030-12-31",
  });
  const path = `/contracts/${contract.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
  const into = region(page, "Support agreement");
  const chosen = into.getByLabel("Put it into");
  await settled();
  await expect(chosen.locator("option", { hasText: `Agreement ${id}` })).toHaveCount(1);
  await chosen.selectOption(agreement.hid);
  await region(page, "Renew").getByRole("button", { name: "Renew", exact: true }).click();
  const renewal = page.getByTestId("renew-form");
  await renewal.getByLabel("New number").fill(`${number}-2`);

  await saveDetails(page, path, "Notes", `Changed here ${id}`);
  await expect(chosen).toHaveValue(agreement.hid);
  await expect(renewal.getByLabel("New number")).toHaveValue(`${number}-2`);

  // Each does its work, and then begins again.
  const put = answer(page, "PATCH", path);
  await into.getByRole("button", { name: "Put into the agreement" }).click();
  expect((await put).status()).toBe(200);
  await expect(page.getByTestId("contract-agreement")).toContainText(`Agreement ${id}`);
  await expect(into.getByLabel("Move it to another agreement")).toHaveValue("");
  await expect(renewal.getByLabel("New number")).toHaveValue(`${number}-2`);
  // The period that follows the present one begins after today: it is kept as the next term.
  const renewed = answer(page, "POST", `${path}/renew`);
  await renewal.getByRole("button", { name: /^Renew for/ }).click();
  expect((await renewed).status()).toBe(200);
  await expect(page.getByTestId("next-term")).toBeVisible();
  await expect(renewal).toHaveCount(0);
  await expectClean(page, seen);
});

test("on a contract's page, a stale refusal of its period, and whom to ask, after a save whose answer was lost says so", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { vendor, agreement } = await agreementOf(request, headers);
  const number = `CON-${id}`;
  // Its own account manager, in place of the agreement's.
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: vendor.hid,
    agreement_hid: agreement.hid,
    account_manager: `Kim Lee ${id}`,
  });
  const path = `/contracts/${contract.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
  const part = region(page, "Period, and whom to ask");
  const again = part.getByRole("button", {
    name: /^Have the agreement's again\W+account manager$/,
  });
  await expect(again).toBeVisible();
  await settled();
  // The save of Details is stored, and its answer lost.
  let lost = false;
  await page.route(`**/api/v1${path}`, async (route) => {
    if (lost || route.request().method() !== "PATCH") return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  const details = region(page, "Details").locator("form");
  await details.getByLabel("Notes", { exact: true }).fill(`Changed here ${id}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(refusal(details, "error")).toContainText("The server could not be reached.");

  const refused = answer(page, "PATCH", path);
  await again.click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(UNANSWERED);
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH"]);
});

test("on an agreement's page, the renewal typed and what it does with a member stay while Details reads the agreement again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { vendor, agreement } = await agreementOf(request, headers);
  const member = `CON-${id}`;
  await make(request, headers, "/contracts", {
    number: member,
    vendor_hid: vendor.hid,
    agreement_hid: agreement.hid,
  });
  const path = `/agreements/${agreement.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: `Agreement ${id}` })).toBeVisible();
  await region(page, "Renew").getByRole("button", { name: "Renew", exact: true }).click();
  const renewal = page.getByTestId("renew-form");
  const choice = renewal.getByLabel(`What the renewal does with ${member}`);
  await expect(choice).toBeVisible();
  await settled();
  await renewal.getByLabel("New number").fill(`EA-${id}-2`);
  await choice.selectOption({ label: "End with this term" });

  await saveDetails(page, path, "Notes", `Changed here ${id}`);
  await expect(renewal.getByLabel("New number")).toHaveValue(`EA-${id}-2`);
  await expect(choice).toHaveValue("ends");

  const renewed = answer(page, "POST", `${path}/renew`);
  await renewal.getByRole("button", { name: "Renew the agreement" }).click();
  expect((await renewed).status()).toBe(200);
  await expect(page.getByTestId("next-term")).toBeVisible();
  await expect(renewal).toHaveCount(0);
  await expectClean(page, seen);
});

test("on an agreement's page, a stale refusal of a member to review offers Reload, and the change is made after it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { vendor, agreement } = await agreementOf(request, headers);
  const member = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number: member,
    vendor_hid: vendor.hid,
    agreement_hid: agreement.hid,
    status: "renewal_pending",
  });
  const path = `/agreements/${agreement.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const part = region(page, "Members to review");
  const row = part.locator(`tr[data-contract="${member}"]`);
  await expect(row).toBeVisible();
  await settled();
  // Somebody else changes the member.
  await change(request, headers, "patch", `/contracts/${contract.hid}`, {
    notes: `Changed by another admin ${id}`,
  });
  const refused = answer(page, "PATCH", `/contracts/${contract.hid}`);
  await row.getByRole("button", { name: /^Make active/ }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);

  const reread = answer(page, "GET", path);
  await part.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(part)).toHaveCount(0);
  const made = answer(page, "PATCH", `/contracts/${contract.hid}`);
  await row.getByRole("button", { name: /^Make active/ }).click();
  expect((await made).status()).toBe(200);
  await expect(part).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH"]);
});

test("the links typed for a place and for a model stay while Details reads the record again, and Reload drops them", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const top = await make(request, headers, "/regions", { name: `Region ${id}` });
  const site = await make(request, headers, "/sites", {
    name: `Site ${id}`,
    region_hid: top.hid,
  });
  const vendor = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${id}`,
  });
  const { seen, settled } = await open(page, account);
  for (const [page_, path, label] of [
    [`./geography/site/${site.hid}`, `/sites/${site.hid}`, "Notes"],
    [`./catalog/${model.hid}`, `/catalog-entries/${model.hid}`, "Description"],
  ] as const) {
    await page.goto(page_);
    const links = region(page, "Links");
    await links.getByRole("button", { name: "Add links" }).click();
    const address = links.getByRole("group", { name: "Link 1", exact: true }).getByLabel("Address");
    await settled();
    await address.fill(`https://wiki.example.net/${id}/plan`);

    await saveDetails(page, path, label, `Changed here ${id}`);
    await expect(address).toHaveValue(`https://wiki.example.net/${id}/plan`);

    // Somebody else changes the record: the links are refused as stale, and Reload drops
    // what was typed for what the record now has.
    await change(request, headers, "patch", path, {
      links: [{ url: `https://intranet.example.com/${id}`, text: "" }],
    });
    const refused = answer(page, "PATCH", path);
    await links.getByRole("button", { name: "Save the links" }).click();
    expect((await refused).status()).toBe(409);
    await expect(refusal(links)).toHaveText(STALE);
    const reread = answer(page, "GET", path);
    await links.getByRole("button", { name: "Reload" }).click();
    expect((await reread).status()).toBe(200);
    await expect(refusal(links)).toHaveCount(0);
    await expect(address).toHaveValue(`https://intranet.example.com/${id}`);
  }
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

test("on an owner's page, the person chosen to add stays while another is removed, and a stale refusal of its people offers Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  const people = [];
  for (const name of ["Ada", "Sam", "Kim"]) {
    people.push(await make(request, headers, "/contacts", { name: `${name} Example ${id}` }));
  }
  const [ada, sam] = people;
  for (const person of [ada, sam]) {
    await make(request, headers, `/owners/${owner.hid}/members`, { contact_hid: person?.hid });
  }
  const path = `/owners/${owner.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const part = region(page, "People");
  const table = part.getByTestId("owner-people");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const adding = region(page, "Add a person");
  const contact = adding.getByRole("combobox", { name: "Contact (required)" });
  await settled();
  await expect(contact.locator("option", { hasText: `Kim Example ${id}` })).toHaveCount(1);
  await contact.selectOption({ label: `Kim Example ${id}` });
  const kim = await contact.inputValue();

  // Somebody else makes Sam the primary: Ada's row is refused as stale, and Reload is offered.
  const members = (await (await request.get(`./api/v1${path}`, { headers })).json()) as {
    members: Array<{ hid: string; contact_hid: string; row_version: number }>;
  };
  const samMember = members.members.find((one) => one.contact_hid === sam?.hid);
  const made = await request.patch(`./api/v1${path}/members/${samMember?.hid}`, {
    headers,
    data: { row_version: samMember?.row_version, role: "primary" },
  });
  expect(made.status(), await made.text()).toBe(200);
  const refused = answer(page, "PATCH", /\/members\//);
  await part.getByRole("button", { name: `Make primary: Sam Example ${id}` }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(part)).toHaveText(STALE);
  const reread = answer(page, "GET", path);
  await part.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(part)).toHaveCount(0);
  await expect(contact).toHaveValue(kim);

  // Ada is removed: the person chosen to add stays.
  const removed = answer(page, "DELETE", /\/members\//);
  const after = answer(page, "GET", path);
  await table
    .locator("tr", { hasText: `Ada Example ${id}` })
    .getByRole("button", { name: "Remove" })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  expect((await removed).status()).toBe(204);
  expect((await after).status()).toBe(200);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(contact).toHaveValue(kim);
  const added = answer(page, "POST", `${path}/members`);
  await adding.getByRole("button", { name: "Add person" }).click();
  expect((await added).status()).toBe(201);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(contact).toHaveValue("");
  await expectClean(page, seen, ["409 PATCH"]);
});

test("on a vendor's page, the role and the priority of a contact to name stay while Details reads the vendor again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Carrier ${id}` });
  const path = `/vendors/${vendor.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const naming = region(page, "Name a contact");
  await expect(naming.getByLabel("Role")).toBeVisible();
  await settled();
  await naming.getByLabel("Role").selectOption({ index: 1 });
  const role = await naming.getByLabel("Role").inputValue();
  await naming.getByLabel("Priority").fill("3");

  await saveDetails(page, path, "Notes", `Changed here ${id}`);
  await expect(naming.getByLabel("Role")).toHaveValue(role);
  await expect(naming.getByLabel("Priority")).toHaveValue("3");
  await expectClean(page, seen);
});

test("on a group's page, a stale refusal of End after its own save whose answer was lost says so", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hostname = `${id}-member`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const name = `${id}-cluster`;
  const group = await make(request, headers, "/device-groups", {
    name,
    type: "cluster",
    members: [{ item_hid: item.hid }],
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./groups/${group.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await memberRow(page, hostname)
    .getByRole("button", { name: `End the membership of ${hostname}` })
    .click();
  const ending = region(page, `End the membership of ${hostname}`);
  await settled();
  // The end is stored, and its answer lost.
  const members = `**/api/v1/device-groups/${group.hid}/members/*`;
  let lost = false;
  await page.route(members, async (route) => {
    if (lost || route.request().method() !== "PATCH") return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await ending.getByRole("button", { name: "End membership" }).click();
  await expect(refusal(ending, "error")).toContainText("The server could not be reached.");

  const refused = answer(page, "PATCH", /\/members\/[^/]+$/);
  await ending.getByRole("button", { name: "End membership" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(ending)).toHaveText(UNANSWERED);
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH"]);
});

test("the links of a model, open while the model is retired on its page, close, as nobody changes the links of a retired model", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${id}`,
  });
  const path = `/catalog-entries/${model.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`./catalog/${model.hid}`);
  const links = region(page, "Links");
  await links.getByRole("button", { name: "Add links" }).click();
  const address = links.getByRole("group", { name: "Link 1", exact: true }).getByLabel("Address");
  await settled();
  await address.fill(`https://wiki.example.net/${id}/plan`);

  const retired = answer(page, "POST", `${path}/retire`);
  const reread = answer(page, "GET", path);
  await region(page, "Retire").getByRole("button", { name: "Retire catalog entry" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Retire catalog entry", exact: true })
    .click();
  expect((await retired).status()).toBe(200);
  expect((await reread).status()).toBe(200);
  await expect(region(page, "Retired")).toBeVisible();
  await expect(links.getByRole("button", { name: "Save the links" })).toHaveCount(0);
  await expect(links.getByRole("button", { name: "Add links" })).toHaveCount(0);
  await expect(links).toContainText("This catalog entry has no links.");
  await expectClean(page, seen);
});

test("an agreement and a person chosen, which somebody else has meanwhile made the record's own, are chosen no more once the page reads it again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { vendor, agreement } = await agreementOf(request, headers);
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2030-12-31",
  });
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  const ada = await make(request, headers, "/contacts", { name: `Ada Example ${id}` });
  const sam = await make(request, headers, "/contacts", { name: `Sam Example ${id}` });
  const kim = await make(request, headers, "/contacts", { name: `Kim Example ${id}` });
  for (const person of [ada, sam]) {
    await make(request, headers, `/owners/${owner.hid}/members`, { contact_hid: person.hid });
  }
  const path = `/contracts/${contract.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
  const into = region(page, "Support agreement");
  const chosen = into.getByLabel("Put it into");
  await settled();
  await expect(chosen.locator("option", { hasText: `Agreement ${id}` })).toHaveCount(1);
  await chosen.selectOption(agreement.hid);

  // Somebody else puts the contract into that agreement; a save of Details is refused, and
  // its Reload reads the contract again.
  await change(request, headers, "patch", path, { agreement_hid: agreement.hid });
  const details = region(page, "Details").locator("form");
  const refused = answer(page, "PATCH", path);
  await details.getByLabel("Notes", { exact: true }).fill(`Changed here ${id}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await refused).status()).toBe(409);
  const reread = answer(page, "GET", path);
  await region(page, "Details").getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(page.getByTestId("contract-agreement")).toContainText(`Agreement ${id}`);
  await expect(into.getByLabel("Move it to another agreement")).toHaveValue("");
  await expect(into.getByRole("button", { name: "Put into the agreement" })).toBeDisabled();

  // Somebody else adds the person chosen to add; a removal reads the owner again.
  const ownerPath = `/owners/${owner.hid}`;
  await page.goto(`.${ownerPath}`);
  const adding = region(page, "Add a person");
  const contact = adding.getByRole("combobox", { name: "Contact (required)" });
  await settled();
  await expect(contact.locator("option", { hasText: `Kim Example ${id}` })).toHaveCount(1);
  await contact.selectOption({ label: `Kim Example ${id}` });
  await make(request, headers, `${ownerPath}/members`, { contact_hid: kim.hid });
  const table = region(page, "People").getByTestId("owner-people");
  const removed = answer(page, "DELETE", /\/members\//);
  const reread2 = answer(page, "GET", ownerPath);
  await table
    .locator("tr", { hasText: `Sam Example ${id}` })
    .getByRole("button", { name: "Remove" })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  expect((await removed).status()).toBe(204);
  expect((await reread2).status()).toBe(200);
  await expect(table.locator("tbody tr", { hasText: `Kim Example ${id}` })).toHaveCount(1);
  await expect(contact).toHaveValue("");
  await expect(adding.getByRole("button", { name: "Add person" })).toBeDisabled();
  await expectClean(page, seen, ["409 PATCH"]);
});
