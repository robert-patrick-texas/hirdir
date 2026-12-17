// The browser scenarios of the forms of a record's page on a slow server, release 0.9.24
// (P-366):
//
//   1. After a stale save in Details, Reload pressed under another form of the page reads
//      the record again, and Details no longer says that the record has changed: what was
//      typed in it stays, and saves.
//   2. Saving… is heard: its live region is on the page, empty, before the words come.
//   3. Reload reads again what a place has in force, as well as the place: the note above
//      its shipping address says what the place has now.
//   4. What is typed for a user's contact stays when the user is changed and read again,
//      and so does what is typed in its Details while the user is read again after a save.
//   5. Once a user's contact is taken away, or another is given, the choice of its contact
//      begins again.
//   6. A save that the server stored, but whose answer was lost, says that the server could
//      not be reached; the next save is stale against it, and says so, not that someone else
//      changed the record.
//   7. Saving… of the settings tried on Capacity is heard too, by the same live region,
//      and so is what became of the save, refused or saved.
//   8. What is typed in a group's name and description stays while the group is read again,
//      after its own save and after someone else's change; a blank clears the description,
//      and a blank name is refused in the page, before anything is sent.
//   9. On a user's page, a stale refusal under the contact forms, Another contact, or none,
//      Take its contact away and Answerable to, goes once Reload reads the user again.
//  10. Once a record is read again after a save whose answer was lost, a later stale save
//      says that someone else changed the record, not that the lost save may have.
//  11. 0.9.25: before that, a stale refusal of any form of the record says that the lost save
//      may have been stored: Record the hardware seen, and a system's retirement.
//
// Every answer of the API comes 150 to 500 ms late here, as a busy server's: each fault of
// the forms of 0.9.23 showed only so (`late`).
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark is
// in the name of every record it makes. Each scenario makes what it needs, with a mark of
// its own, so that no two scenarios, and no two runs of one, make the same username. Every
// account it makes is disabled when the file ends, but one that is retired, which signs in
// no more (P-371).

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { choosePerson, makeAgent } from "./agentSteps";
import { answer } from "./answers";
import { expectHeard, heardOn, listen } from "./heard";
import { open, saves } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change, makePerson, putAway, read } from "./retiredSteps";
import { hold, late } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

let suffix: string;
test.beforeEach(() => {
  suffix = mark("forms-late");
});
const madeAccounts: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await putAway(request, await session(request, await accounts.of("forms-late")), madeAccounts);
});

test("after a stale save, Reload under another form reads the item again, and Details no longer says it has changed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${suffix}-stale` });
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./items/${item.hid}`);
  await settled();
  await change(request, headers, "patch", `/items/${item.hid}`, {
    comments: "Moved to the west room",
  });

  // Details is refused as stale, and then the condition is.
  const details = region(page, "Details").locator("form");
  const tag = details.locator('[name="asset_tag"]');
  await tag.fill(`AT-${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details.getByText("This record has changed.")).toBeVisible();
  const condition = region(page, "Record the condition");
  await condition.getByLabel("Condition").selectOption({ index: 1 });
  await condition.getByRole("button", { name: "Save condition" }).click();
  await expect(condition.getByText("This record has changed.")).toBeVisible();

  // Reload under the condition reads the item again, for every form of the page.
  const readAgain = answer(page, "GET", `/items/${item.hid}`);
  await condition.getByRole("button", { name: "Reload" }).click();
  await readAgain;
  await settled();
  await expect(details.locator('[name="comments"]')).toHaveValue("Moved to the west room");
  await expect(details.getByText("This record has changed.")).toHaveCount(0);
  await expect(tag).toHaveValue(`AT-${suffix}`);

  // What was typed in Details goes with the version read again.
  const saved = answer(page, "PATCH", `/items/${item.hid}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText("The item was saved.")).toBeVisible();
  expect(await read(request, headers, `/items/${item.hid}`)).toMatchObject({
    asset_tag: `AT-${suffix}`,
    comments: "Moved to the west room",
  });
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

test("Saving… is heard: its region is on the page, empty, before the words come", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${suffix}-saving` });
  await listen(page.context());
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./items/${item.hid}`);
  await settled();
  const details = region(page, "Details").locator("form");
  await details.locator('[name="asset_tag"]').fill(`SV-${suffix}`);
  const letGo = await hold(page, "PATCH", `**/api/v1/items/${item.hid}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details.getByText("Saving…")).toBeVisible();
  letGo();
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await expect(details.getByText("Saving…")).toHaveCount(0);
  await expectHeard(page, "Saving…");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("Reload reads again what a place has in force: the note above its shipping address says what it has now", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const top = await make(request, headers, "/regions", {
    name: `Region ${suffix}`,
    ship_address1: "100 Example Way",
    ship_city: "Springfield",
    ship_country: "US",
  });
  const site = await make(request, headers, "/sites", {
    name: `Depot ${suffix}`,
    region_hid: top.hid,
  });
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./geography/site/${site.hid}`);
  await settled();
  const details = region(page, "Details").locator("form");
  const note = details.getByTestId("shipping-note");
  await expect(note).toHaveAttribute("data-standing", "inherited");
  await expect(note).toContainText("100 Example Way");

  // Somebody else gives the site a shipping address of its own; a save here is stale.
  await change(request, headers, "patch", `/sites/${site.hid}`, {
    ship_address1: "200 Sample Street",
    ship_city: "Riverton",
    ship_country: "US",
  });
  await details.locator('[name="notes"]').fill(`Dock at the back ${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details.getByText("This record has changed.")).toBeVisible();
  const readAgain = answer(page, "GET", `/sites/${site.hid}`);
  await details.getByRole("button", { name: "Reload" }).click();
  await readAgain;
  await settled();
  await expect(details.locator('[name="ship_address1"]')).toHaveValue("200 Sample Street");
  await expect(note).toHaveAttribute("data-standing", "override");
  await expect(note).not.toContainText("100 Example Way");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("what is typed for a user's contact stays when the user is changed, and so does what is typed in its Details after a save", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const made = (await make(request, headers, "/users", {
    username: `e2e-${suffix}-kim`,
    role: "viewer",
    contact: { name: `Kim Lee ${suffix}`, email: `kim.lee.${suffix}@example.org` },
  })) as unknown as { user: { hid: string } };
  const user = made.user.hid;
  madeAccounts.push(user);
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./admin/users/${user}`);
  await settled();
  const contact = page.locator("form", {
    has: page.getByRole("button", { name: "Save on the contact" }),
  });
  const email = contact.locator('[name="email"]');
  await email.fill(`kim.new.${suffix}@example.org`);

  // The user is changed, and read again: what is typed for the contact stays.
  const details = region(page, "Details").locator("form");
  const notes = details.getByLabel("Notes");
  const readAgain = await hold(page, "GET", `**/api/v1/users/${user}`);
  await notes.fill("Until the end of the project.");
  const saved = answer(page, "PATCH", `/users/${user}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  // Typed in Details while the user is read again after the save.
  await notes.press("End");
  await page.keyboard.type(" Then ask.");
  const reread = answer(page, "GET", `/users/${user}`);
  readAgain();
  await reread;
  await settled();
  await expect(page.getByTestId("user-notes")).toHaveText("Until the end of the project.");
  await expect(notes).toHaveValue("Until the end of the project. Then ask.");
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(email).toHaveValue(`kim.new.${suffix}@example.org`);

  // Each saves what was typed in it.
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("user-notes")).toHaveText(
    "Until the end of the project. Then ask.",
  );
  await contact.getByRole("button", { name: "Save on the contact" }).click();
  await expect(page.getByTestId("person-email")).toHaveText(`kim.new.${suffix}@example.org`);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("once a user's contact is taken away, or another is given, the choice of its contact begins again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const username = `e2e-${suffix}-sam`;
  const made = (await make(request, headers, "/users", {
    username,
    role: "viewer",
    contact: { name: `Sam Roe ${suffix}`, email: `sam.roe.${suffix}@example.org` },
  })) as unknown as { user: { hid: string } };
  madeAccounts.push(made.user.hid);
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./admin/users/${made.user.hid}`);
  await settled();
  const facts = page.getByTestId("user-person");

  // None: the choice offers a contact again, and no longer to take one away.
  const another = region(page, "Another contact, or none");
  await another.getByRole("radio", { name: "None", exact: true }).check();
  await another.getByRole("button", { name: "Take its contact away" }).click();
  await expect(facts).toContainText(`${username} has no contact`);
  const give = region(page, "Give it a contact");
  await expect(give.getByRole("radio", { name: "A contact there is" })).toBeChecked();
  await expect(give.getByRole("button", { name: "Give it this contact" })).toBeEnabled();

  // A new contact: once given, it is not offered again.
  await give.getByRole("radio", { name: "A new contact" }).check();
  await give.getByLabel("Name (required)").fill(`Rex Example ${suffix}`);
  await give.getByRole("button", { name: "Give it this contact" }).click();
  await expect(facts.getByRole("link", { name: `Rex Example ${suffix}` })).toBeVisible();
  await expect(another.getByRole("radio", { name: "A contact there is" })).toBeChecked();
  await expect(another.getByTestId("chosen-give-contact")).toHaveText("No contact chosen");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a save that was stored but whose answer was lost is not blamed on someone else at the next save", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${suffix}-lost` });
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./items/${item.hid}`);
  await settled();
  const details = region(page, "Details").locator("form");
  const tag = details.locator('[name="asset_tag"]');
  const refusal = details.locator(".alert-error");
  await tag.fill(`LOST-${suffix}`);
  // The server stores the save, and its answer is lost on the way.
  let lost = false;
  await page.route(`**/api/v1/items/${item.hid}`, async (route) => {
    if (lost || route.request().method() !== "PATCH") return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await tag.press("Enter");
  await expect(refusal).toContainText("The server could not be reached.");
  expect(await read(request, headers, `/items/${item.hid}`)).toMatchObject({
    asset_tag: `LOST-${suffix}`,
  });

  // Saved again, it is stale against its own save: the page says that it may be so.
  const again = answer(page, "PATCH", `/items/${item.hid}`);
  await tag.press("Enter");
  expect((await again).status()).toBe(409);
  await expect(refusal).toContainText(
    "Your save before this one got no answer, but the server may have stored it, so this one was not saved.",
  );
  await expect(refusal).not.toContainText("Someone changed it");
  await refusal.getByRole("button", { name: "Reload" }).click();
  await settled();
  await expect(refusal).toHaveCount(0);
  await expect(tag).toHaveValue(`LOST-${suffix}`);
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH"]);
});

test("Saving… of the settings tried is heard too, and so is what became of the save: each region is on the page, empty, before the words come", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  await listen(page.context());
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto("./capacity");
  await settled();
  const panel = page.getByRole("region", { name: "Try", exact: true });
  const siteDefault = panel.getByLabel("Default weight of a site", { exact: true });
  await siteDefault.fill((await siteDefault.inputValue()) === "7" ? "8" : "7");
  await panel.getByRole("button", { name: "Try", exact: true }).click();
  await expect(panel.getByTestId("try-changed")).toContainText("default_site_weight at");

  // Every other file reads the settings, so none is changed here: the server's answer to
  // the save is a refusal made up by the scenario, after it is held back.
  await page.route("**/api/v1/settings/*", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await route.fulfill({
      status: 409,
      contentType: "application/problem+json",
      body: JSON.stringify({ type: "about:blank", title: "Stale version", status: 409 }),
    });
  });
  const letGo = await hold(page, "PUT", "**/api/v1/settings/*");
  await panel.getByRole("button", { name: "Save these settings" }).click();
  await expect(panel.getByText("Saving…", { exact: true })).toBeVisible();
  letGo();
  await expect(panel.getByTestId("try-refused")).toContainText("default_site_weight");
  await expect(panel.getByText("Saving…", { exact: true })).toHaveCount(0);
  await expectHeard(page, "Saving…");

  // What became of the save is heard too, refused or saved. The second answer is made up
  // as well, and nothing is stored.
  await page.route("**/api/v1/settings/*", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await panel.getByRole("button", { name: "Save these settings" }).click();
  await expect(panel.getByTestId("try-saved")).toContainText("Saved: default_site_weight at");
  await settled();
  const outcome = (await heardOn(page)).heard.filter((one) => /^(Not saved|Saved:)/.test(one.text));
  expect(
    outcome.map((one) => one.text.split(":")[0]),
    "the refusal and the save were said",
  ).toEqual(["Not saved", "Saved"]);
  expect(
    outcome.filter((one) => one.came),
    "what became of the save came onto the page with its words, which nobody hears",
  ).toEqual([]);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PUT"]);
});

test("what is typed in a group's name and description stays while the group is read again, after a save and after someone else's change", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const group = await make(request, headers, "/user-groups", {
    name: `Team ${suffix}`,
    description: "First",
  });
  const made = (await make(request, headers, "/users", {
    username: `e2e-${suffix}-lee`,
    role: "viewer",
    contact: { name: `Ada Example ${suffix}`, email: `ada.example.${suffix}@example.org` },
  })) as unknown as { user: { hid: string } };
  madeAccounts.push(made.user.hid);
  const path = `/user-groups/${group.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./admin/groups/${group.hid}`);
  await settled();
  const form = region(page, "Name and description").locator("form");
  const name = form.locator('[name="name"]');
  const description = form.locator('[name="description"]');
  const save = form.getByRole("button", { name: "Save", exact: true });

  // Typed while the group is read again after a save: it stays, to be saved next.
  const readAgain = await hold(page, "GET", `**/api/v1${path}`);
  await description.fill("Second");
  const saved = answer(page, "PATCH", path);
  await save.click();
  expect((await saved).status()).toBe(200);
  await description.press("End");
  await page.keyboard.type(", then third");
  const reread = answer(page, "GET", path);
  readAgain();
  await reread;
  await settled();
  await expect(description).toHaveValue("Second, then third");
  await expect(save).toBeEnabled();

  // Someone else renames the group, and the page reads it again as a member is added: the
  // form takes the new name, and what is typed in it stays.
  await change(request, headers, "patch", path, { name: `Crew ${suffix}` });
  const members = region(page, "Members");
  await members.getByLabel("Add a member").selectOption({ value: made.user.hid });
  const again = answer(page, "GET", path);
  await members.getByRole("button", { name: "Add", exact: true }).click();
  await again;
  await settled();
  await expect(name).toHaveValue(`Crew ${suffix}`);
  await expect(description).toHaveValue("Second, then third");

  // It saves with the version read again.
  const last = answer(page, "PATCH", path);
  await save.click();
  expect((await last).status()).toBe(200);
  expect(await read(request, headers, path)).toMatchObject({
    name: `Crew ${suffix}`,
    description: "Second, then third",
  });
  await settled();

  // A blank clears the description. A blank name is refused at its field, in the page's
  // words, and nothing is sent.
  await description.fill("");
  const cleared = answer(page, "PATCH", path);
  await save.click();
  expect((await cleared).status()).toBe(200);
  await settled();
  const sent = saves(page, path);
  await name.fill("");
  await save.click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(form).toContainText("Must not be blank.");
  await settled();
  expect(sent, "a blank name was sent").toEqual([]);
  expect(await read(request, headers, path)).toMatchObject({
    name: `Crew ${suffix}`,
    description: "",
  });
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

interface StaleUnderForm {
  page: Page;
  settled: () => Promise<void>;
  request: APIRequestContext;
  headers: Headers;
  /** The user, under /api/v1. */
  path: string;
  /** The form whose press is refused. */
  form: Locator;
  press: () => Promise<void>;
}

/**
 * Somebody else changes the notes of the user whose page is open, and a press under a form
 * of the page is refused as stale. Reload there reads the user again: the page shows the
 * new notes, and the form no longer says that the record has changed.
 */
async function staleUntilReload({
  page,
  settled,
  request,
  headers,
  path,
  form,
  press,
}: StaleUnderForm) {
  const notes = `Changed by another admin ${suffix}`;
  await change(request, headers, "patch", path, { notes });
  const refused = answer(page, "PATCH", path);
  await press();
  expect((await refused).status()).toBe(409);
  await expect(form.getByText("This record has changed.")).toBeVisible();
  const readAgain = answer(page, "GET", path);
  await form.getByRole("button", { name: "Reload" }).click();
  await readAgain;
  await settled();
  await expect(page.getByTestId("user-notes")).toHaveText(notes);
  await expect(form.getByText("This record has changed.")).toHaveCount(0);
}

test("on a user's page, a stale refusal under Another contact, or none goes once Reload reads the user again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { user: ray } = await makePerson(request, headers, suffix, "ray");
  madeAccounts.push(ray.hid);
  const path = `/users/${ray.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./admin/users/${ray.hid}`);
  await settled();
  const another = region(page, "Another contact, or none");
  const take = another.getByRole("button", { name: "Take its contact away" });
  await staleUntilReload({
    page,
    settled,
    request,
    headers,
    path,
    form: another,
    press: async () => {
      await another.getByRole("radio", { name: "None", exact: true }).check();
      await take.click();
    },
  });
  // None is still chosen: pressed again, it goes with the version read again.
  await take.click();
  await expect(page.getByTestId("user-person")).toContainText(`${ray.username} has no contact`);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a stale refusal under Take its contact away, of a retired account, goes once Reload reads it again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const mia = await makePerson(request, headers, suffix, "mia");
  madeAccounts.push(mia.user.hid);
  const [label] = mia.labels as [{ hid: string; label: string }];
  await change(request, headers, "post", `/users/${mia.user.hid}/retire`, {
    linked: { contact: "keep", operators: [{ hid: label.hid, action: "keep" }] },
  });
  const path = `/users/${mia.user.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./admin/users/${mia.user.hid}`);
  await settled();
  const take = region(page, "Take its contact away");
  const press = async () => {
    await take.getByRole("button", { name: "Take its contact away" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Take its contact away" }).click();
  };
  await staleUntilReload({ page, settled, request, headers, path, form: take, press });
  // Pressed again, it goes with the version read again.
  await press();
  await expect(page.getByTestId("user-person")).toContainText("has no contact");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a stale refusal under Answerable to, of an agent, goes once Reload reads the agent again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const tia = await makePerson(request, headers, suffix, "tia");
  const jan = await makePerson(request, headers, suffix, "jan");
  madeAccounts.push(tia.user.hid, jan.user.hid);
  const agent = await makeAgent(request, headers, suffix, "bot", tia.user, "viewer", madeAccounts);
  const path = `/users/${agent.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./admin/users/${agent.hid}`);
  await settled();
  const hand = region(page, "Answerable to");
  const handTo = hand.getByRole("button", {
    name: `Hand ${agent.username} to ${jan.contact.name}`,
  });
  await staleUntilReload({
    page,
    settled,
    request,
    headers,
    path,
    form: hand,
    press: async () => {
      await choosePerson(page, `Person to hand ${agent.username} to`, jan.contact.name);
      await handTo.click();
    },
  });
  // Jan is still chosen: pressed again, it goes with the version read again.
  await handTo.click();
  await expect(
    page.getByTestId("user-answerable").getByRole("link", { name: jan.contact.name }),
  ).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("once the item is read again after a save whose answer was lost, a later stale save says that someone else changed it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${suffix}-lost-read` });
  const path = `/items/${item.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./items/${item.hid}`);
  await settled();
  const details = region(page, "Details").locator("form");
  const tag = details.locator('[name="asset_tag"]');
  const refusal = details.locator(".alert-error");
  await tag.fill(`KEPT-${suffix}`);
  // The server stores the save, and its answer is lost on the way.
  let lost = false;
  await page.route(`**/api/v1${path}`, async (route) => {
    if (lost || route.request().method() !== "PATCH") return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await tag.press("Enter");
  await expect(refusal).toContainText("The server could not be reached.");

  // The condition is saved with the version the page holds, and is stale against that
  // save. Reload under it reads the item again, with the save in it.
  const condition = region(page, "Record the condition");
  await condition.getByLabel("Condition").selectOption({ index: 1 });
  await condition.getByRole("button", { name: "Save condition" }).click();
  await expect(condition.getByText("This record has changed.")).toBeVisible();
  // 0.9.25: in the words of the form whose answer was lost (P-377 (5)).
  await expect(condition.locator(".alert-error")).toContainText(
    "Your save before this one got no answer, but the server may have stored it",
  );
  const readAgain = answer(page, "GET", path);
  await condition.getByRole("button", { name: "Reload" }).click();
  await readAgain;
  await settled();
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

  // Somebody else changes the item: the next save in Details is stale against their change.
  await change(request, headers, "patch", path, { comments: "Moved to the west room" });
  await tag.fill(`NEXT-${suffix}`);
  const stale = answer(page, "PATCH", path);
  await tag.press("Enter");
  expect((await stale).status()).toBe(409);
  await expect(refusal).toContainText("Someone changed it after you opened it");
  await expect(refusal).not.toContainText("got no answer");
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH", "409 PATCH"]);
});

/** Lose the answer of the next save of `path`: the server stores it, and the page hears nothing. */
async function loseNextSave(page: Page, path: string) {
  let lost = false;
  await page.route(`**/api/v1${path}`, async (route) => {
    if (lost || route.request().method() !== "PATCH") return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

// 0.9.25, round 4: after a save of a record whose answer was lost, a stale refusal of any form
// of that record says so (P-377 (5)): here Record the hardware seen, and the retirement of an
// external system, which followed another rule before (P-374 (1)).
test("after a save whose answer was lost, a stale refusal under Record the hardware seen says so too", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", { hostname: `${suffix}-lost-hardware` });
  const path = `/items/${item.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`.${path}`);
  await settled();
  const details = region(page, "Details").locator("form");
  const tag = details.locator('[name="asset_tag"]');
  await tag.fill(`LOST-${suffix}`);
  await loseNextSave(page, path);
  await tag.press("Enter");
  await expect(details.locator(".alert-error")).toContainText("The server could not be reached.");

  await region(page, "Hardware seen")
    .getByRole("button", { name: "Record the hardware seen" })
    .click();
  const form = region(page, "Record the hardware seen");
  await form.getByLabel("Vendor seen").fill(`Vendor ${suffix}`);
  const refused = answer(page, "PATCH", path);
  await form.getByRole("button", { name: "Record", exact: true }).click();
  expect((await refused).status()).toBe(409);
  const refusal = form.locator(".alert-error");
  await expect(refusal).toContainText(
    "Your save before this one got no answer, but the server may have stored it, so this one was not saved.",
  );
  await expect(refusal).not.toContainText("Someone changed it");
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH"]);
});

test("after a save whose answer was lost, a stale refusal of a system's retirement says so too", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const system = await make(request, headers, "/external-systems", {
    name: `System ${suffix}`,
    integration: "registered",
  });
  const path = `/external-systems/${system.hid}`;
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./systems/${system.hid}`);
  await settled();
  const details = region(page, "Details").locator("form");
  await details.getByLabel("Notes").fill(`Lost ${suffix}`);
  await loseNextSave(page, path);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details.locator(".alert-error")).toContainText("The server could not be reached.");

  const part = region(page, "Retire");
  await part.getByRole("button", { name: "Retire this system" }).click();
  const refused = answer(page, "POST", `${path}/retire`);
  await page.getByRole("dialog").getByRole("button", { name: "Retire", exact: true }).click();
  expect((await refused).status()).toBe(409);
  const refusal = part.locator(".alert-error");
  await expect(refusal).toContainText(
    "Your save before this one got no answer, but the server may have stored it, so this one was not saved.",
  );
  await expect(refusal).not.toContainText("Someone changed it");
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 POST"]);
});
