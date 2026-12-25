// The browser scenarios of 0.9.34 of leaving a page while a form that a press opened holds
// something that is not saved (P-399, P-401, P-402). A box of a value in place saves on the way:
// in-place-leaving.spec.ts has that. A form does not save by itself, so the page asks.
//
//   A link, Back and Sign out ask. Cancel and Escape stay, with what was typed and the keyboard
//   in the field that had it. Leave without saving goes where the person was going. With nothing
//   unsaved nothing is asked. The browser asks in its own words before it loads the page again.
//
// 0.9.35: so for the forms that stand on their page from the start, and those that make a record
// (P-406). What was just made or deleted is never asked about.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect, type Locator, type Page } from "@playwright/test";
import { expectHeard, listen } from "./heard";
import { openCircuitForm, openItemForm, openPart, part } from "./itemSteps";
import { open } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { change, read } from "./retiredSteps";
import { hold } from "./slow";
import { expectClean, mark, test } from "./support";
import { ofPath } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("form-leaving");
});

/** The question that the page asks, and its two answers. */
function question(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Leave the page without saving?" });
  return {
    dialog,
    stay: dialog.getByRole("button", { name: "Cancel" }),
    leave: dialog.getByRole("button", { name: "Leave without saving" }),
  };
}

test("a link, Back and Sign out ask before what is typed in the form of an item is lost", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const host = `${id}-sw`;
  const { hid } = await make(request, headers, "/items", { hostname: host });
  const { seen, settled } = await open(page, account);
  const { dialog, stay, leave } = question(page);
  const items = page
    .getByRole("navigation", { name: "Path to the item" })
    .getByRole("link", { name: "Items" });
  const ITEM = new RegExp(`/items/${hid}$`);
  const LIST = /\/items(\?.*)?$/;
  await page.goto("./about");
  await page.goto(`./items/${hid}`);
  await expect(page.getByRole("heading", { level: 1, name: host })).toBeVisible();
  await settled();

  // With the form open and nothing typed, nothing is asked.
  const details = await openItemForm(page, "Details");
  await items.click();
  await expect(page).toHaveURL(LIST);
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(ITEM);

  // A link: Cancel, and Escape, stay with the text and the keyboard in its field.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const comments = details.getByLabel("Comments", { exact: true });
  await comments.fill("Rack 2, by the door");
  for (const answered of [() => stay.click(), () => page.keyboard.press("Escape")]) {
    await items.click();
    await expect(dialog).toContainText("What is typed or chosen in Details, and not saved");
    await expect(page).toHaveURL(ITEM);
    await answered();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(ITEM);
    await expect(comments).toHaveValue("Rack 2, by the door");
    await expect(comments).toBeFocused();
    await expect(comments).toBeInViewport();
  }

  // Back stays too, and the browser is on the page still.
  await page.evaluate(() => window.history.forward());
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(ITEM);
  await stay.click();
  await expect(comments).toHaveValue("Rack 2, by the door");

  // The browser asks before it loads the page again, where a person has typed.
  let asked = "";
  page.once("dialog", (one) => {
    asked = one.type();
    void one.dismiss();
  });
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => asked).toBe("beforeunload");
  await expect(comments).toHaveValue("Rack 2, by the door");

  // Sign out asks. Then the form is saved, and the link asks nothing.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(dialog).toBeVisible();
  await stay.click();
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await expect(details.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await settled();
  await items.click();
  await expect(page).toHaveURL(LIST);
  await expect(dialog).toHaveCount(0);

  // Leave without saving goes where the link leads, and nothing is stored.
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(ITEM);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await comments.fill("Thrown away");
  await items.click();
  await leave.click();
  await expect(page).toHaveURL(LIST);
  const stored = await read<{ comments: string }>(request, headers, `/items/${hid}`);
  expect(stored.comments).toBe("Rack 2, by the door");
  await expectClean(page, seen);
});

test("a link pressed while a form saves waits for the answer: stored, the next page opens, and refused, the page asks", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const host = `${id}-sw`;
  const { hid } = await make(request, headers, "/items", { hostname: host });
  const path = `/items/${hid}`;
  const { seen, settled } = await open(page, account);
  const { dialog, stay } = question(page);
  const items = page
    .getByRole("navigation", { name: "Path to the item" })
    .getByRole("link", { name: "Items" });
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: host })).toBeVisible();
  await settled();
  const details = part(page, "Details");
  const comments = details.getByLabel("Comments", { exact: true });
  const save = details.getByRole("button", { name: "Save", exact: true });

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await comments.fill("Rack 2");
  let saving = await hold(page, "PATCH", ofPath(path));
  await save.click();
  await expect.poll(saving.asked).toBe(1);
  await items.click();
  await expect(details.getByTestId("page-waits")).toHaveText("Saving…");
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(dialog).toHaveCount(0);
  saving();
  await expect(page).toHaveURL(/\/items(\?.*)?$/);
  await expect(dialog).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  const stored = await read<{ comments: string; row_version: number }>(request, headers, path);
  expect(stored.comments).toBe("Rack 2");

  // Refused as somebody else changed the item first: the page stays, and asks.
  await page.goto(`.${path}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await comments.fill("Rack 3");
  await settled();
  await change(request, headers, "patch", path, { description: "Theirs" });
  saving = await hold(page, "PATCH", ofPath(path));
  await save.click();
  await expect.poll(saving.asked).toBe(1);
  await items.click();
  saving();
  await expect(dialog).toBeVisible();
  await stay.click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(details).toContainText("Record changed.");
  await expect(comments).toHaveValue("Rack 3");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("so do the small forms of an item and of a circuit, one question for two forms", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Carrier ${id}` });
  const region = await make(request, headers, "/regions", { name: `Works ${id}` });
  const site = await make(request, headers, "/sites", {
    name: `Campus ${id}`,
    region_hid: region.hid,
  });
  const room = await make(request, headers, "/locations", {
    name: `Room ${id}`,
    site_hid: site.hid,
  });
  const circuit = await make(request, headers, "/circuits", {
    name: `Uplink ${id}`,
    carrier_hid: vendor.hid,
    a_location_hid: room.hid,
    z_note: "elsewhere",
  });
  const { seen, settled } = await open(page, account);
  const { dialog, stay, leave } = question(page);
  await page.goto(`./circuits/${circuit.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: `Uplink ${id}` })).toBeVisible();
  await settled();
  const away = page.getByTestId("band-carrier").getByRole("link", { name: /^Example Carrier/ });
  const CIRCUIT = new RegExp(`/circuits/${circuit.hid}$`);

  await openPart(page, "Cost");
  const cost = await openCircuitForm(page, "Add a cost line");
  await cost.getByLabel("Line (required)").fill("Local loop");
  // Words that are only looked for are asked about, as Close asks about them.
  const contact = await openCircuitForm(page, "Name a contact");
  await contact.locator('input[type="search"]').first().fill("Dana");
  await away.click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText(
    "What is typed or chosen in Add a cost line and Name a contact, and not saved, is dropped.",
  );
  await stay.click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(CIRCUIT);
  await expect(cost.getByLabel("Line (required)")).toHaveValue("Local loop");
  await expect(contact.locator('input[type="search"]').first()).toHaveValue("Dana");
  await expect(contact.locator('input[type="search"]').first()).toBeFocused();
  // With the second form closed, one is asked about.
  await contact.locator('input[type="search"]').first().fill("");
  await contact.getByRole("button", { name: "Close", exact: true }).click();
  await expect(part(page, "Name a contact")).toHaveCount(0);
  await away.click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText("What is typed or chosen in Add a cost line, and");
  await leave.click();
  await expect(page).toHaveURL(/\/vendors\//);
  await expectClean(page, seen);
});

test("a new item typed is asked about, and one that is made is not, whatever its form still holds", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const { seen, settled } = await open(page, account);
  const { dialog, stay } = question(page);
  const away = page.getByRole("link", { name: "Home", exact: true }).first();
  await page.goto("./items");
  await settled();
  const form = page.getByRole("region", { name: "New item", exact: true });
  const name = form.getByLabel("Name", { exact: true });
  const LIST = /\/items(\?.*)?$/;
  await page.getByRole("button", { name: "New item", exact: true }).click();

  // Typed, it is asked about: Cancel puts the keyboard back.
  await name.fill(`${id}-one`);
  await away.click();
  await expect(dialog).toContainText("What is typed or chosen in New item, and not saved");
  await stay.click();
  await expect(page).toHaveURL(LIST);
  await expect(name).toBeFocused();

  // Put back, nothing is asked.
  await name.fill("");
  await away.click();
  await expect(page).not.toHaveURL(LIST);
  await expect(dialog).toHaveCount(0);

  // Made by the second button, what the next one shares is nothing typed.
  await page.goto("./items");
  await page.getByRole("button", { name: "New item", exact: true }).click();
  await name.fill(`${id}-two`);
  await form.getByLabel("Lifecycle state").selectOption({ index: 1 });
  await form.getByRole("button", { name: "Create and add another like it" }).click();
  await expect(form.getByTestId("enter-as-another")).toBeVisible();
  await expect(name).toHaveValue("");
  await expect(form.getByLabel("Lifecycle state")).not.toHaveValue("");
  await name.fill(`${id}-next`);
  await away.click();
  await expect(dialog).toContainText("chosen in New item, and");
  await stay.click();
  await name.fill("");
  await away.click();
  await expect(page).not.toHaveURL(LIST);
  await expect(dialog).toHaveCount(0);

  // Made by the first, the page of the item opens, also with words left in a search.
  await page.goto("./items");
  await page.getByRole("button", { name: "New item", exact: true }).click();
  await name.fill(`${id}-three`);
  await form.locator('input[type="search"]').first().fill("left");
  const making = await hold(page, "POST", ofPath("/items"));
  await form.getByRole("button", { name: "Create item", exact: true }).click();
  await expect.poll(making.asked).toBe(1);
  making();
  await expect(page.getByRole("heading", { level: 1, name: `${id}-three` })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("the forms that stand on a page ask one question, wait for a save, and are lost with the session", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const name = `Example Vendor ${id}`;
  const { hid } = await make(request, headers, "/vendors", { name });
  const path = `/vendors/${hid}`;
  const { seen, settled } = await open(page, account);
  const { dialog, stay, leave } = question(page);
  const HERE = new RegExp(`${path}$`);
  const away = page.getByRole("link", { name: "Home", exact: true }).first();
  // With nothing typed, nothing is asked.
  await page.goto(`.${path}`);
  await settled();
  await away.click();
  await expect(page).not.toHaveURL(HERE);
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(HERE);
  await settled();
  const details = page.getByRole("region", { name: "Details", exact: true });
  const contact = page.getByRole("region", { name: "Name a contact", exact: true });
  const notes = details.getByLabel("Notes", { exact: true });
  const priority = contact.getByLabel("Priority");

  // Two forms, one question. Forward, Sign out and the browser ask too.
  await priority.fill("2");
  await notes.fill("Mine");
  await away.click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText(
    /chosen in (Details and Name a contact|Name a contact and Details), and/,
  );
  await stay.click();
  await expect(notes).toBeFocused();
  await priority.fill("");
  await page.evaluate(() => window.history.forward());
  await expect(dialog).toContainText("chosen in Details, and");
  await expect(page).toHaveURL(HERE);
  await stay.click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(dialog).toBeVisible();
  await stay.click();
  let asked = "";
  page.once("dialog", (one) => {
    asked = one.type();
    void one.dismiss();
  });
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => asked).toBe("beforeunload");

  // A save that is out is waited for: refused, the page asks, and stored, the next page opens.
  await change(request, headers, "patch", path, { review_status: "unreviewed" });
  let saving = await hold(page, "PATCH", ofPath(path));
  const save = details.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect.poll(saving.asked).toBe(1);
  await away.click();
  await expect(details.getByTestId("page-waits")).toHaveText("Saving…");
  await expect(dialog).toHaveCount(0);
  saving();
  await expect(dialog).toBeVisible();
  await stay.click();
  await page.unrouteAll({ behavior: "wait" });
  await details.getByRole("button", { name: "Reload" }).click();
  await settled();
  await notes.fill("Mine, again");
  saving = await hold(page, "PATCH", ofPath(path));
  await save.click();
  await expect.poll(saving.asked).toBe(1);
  await away.click();
  saving();
  await expect(page).not.toHaveURL(HERE);
  await expect(dialog).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  expect((await read<{ notes: string }>(request, headers, path)).notes).toBe("Mine, again");

  // Leave without saving goes.
  await page.goto(`.${path}`);
  await notes.fill("Thrown away");
  await away.click();
  await leave.click();
  await expect(page).not.toHaveURL(HERE);

  // The session ended elsewhere: the sign-in page comes at once.
  await page.goto(`.${path}`);
  await settled();
  await notes.fill("Lost");
  const ended = await request.post("./api/v1/auth/sign-out-everywhere", { headers });
  expect(ended.ok()).toBe(true);
  await save.click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH", "401 PATCH"]);
});

test("a group that is made, and one that is deleted, are not asked about", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { hid } = await make(request, headers, "/user-groups", { name: `Team ${id}` });
  const { seen, settled } = await open(page, account);
  const { dialog } = question(page);
  await page.goto("./groups");
  await settled();
  await page.getByRole("button", { name: "New group", exact: true }).click();
  const form = page.getByRole("region", { name: "New group", exact: true });
  await form.getByLabel(/^Name/).fill(`Stack ${id}`);
  await form.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Stack ${id}` })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await page.goto(`./admin/groups/${hid}`);
  await settled();
  await page
    .getByRole("region", { name: "Name and description" })
    .getByLabel("Description")
    .fill("Typed for nothing");
  await page.getByRole("button", { name: /^Delete/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Delete/ })
    .click();
  await expect(page).toHaveURL(/\/admin\/groups$/);
  await expect(dialog).toHaveCount(0);
  await expectClean(page, seen);
});

test("a form that stays open after its save asks for nothing that was stored, and asks for the next choice", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const headers = await session(request, account);
  const to = await make(request, headers, "/regions", { name: `North ${id}` });
  const moved = await make(request, headers, "/regions", { name: `Works ${id}` });
  const member = await make(request, headers, "/items", { hostname: `${id}-sw` });
  const stack = await make(request, headers, "/device-groups", {
    name: `Stack ${id}`,
    type: "stack",
    members: [{ item_hid: member.hid }],
  });
  const contact = await make(request, headers, "/contacts", { name: `Dana ${id}` });
  const made = (await make(request, headers, "/users", {
    username: `${id}-dana`,
    role: "viewer",
    contact_hid: contact.hid,
  })) as unknown as { user: { hid: string } };
  const { seen, settled } = await open(page, account);
  const { dialog, stay } = question(page);
  const away = page.getByRole("link", { name: "Home", exact: true }).first();

  const group = { url: `/groups/${stack.hid}`, path: `/device-groups/${stack.hid}` };
  const user = { url: `/admin/users/${made.user.hid}`, path: `/users/${made.user.hid}` };
  const forms = [
    {
      url: `/geography/region/${moved.hid}`,
      path: `/regions/${moved.hid}`,
      form: "Move",
      choose: (form: Locator) => form.getByLabel("In region").selectOption(to.hid),
      again: (form: Locator) => form.getByLabel("In region").selectOption(""),
      send: "Move region",
    },
    {
      ...group,
      form: "Master seen",
      choose: (form: Locator) => form.getByLabel("Member seen as master").selectOption(member.hid),
      again: (form: Locator) => form.getByLabel("Member seen as master").selectOption(""),
      send: "Record master seen",
    },
    {
      ...group,
      form: "Record what is seen of the stack",
      choose: (form: Locator) => form.getByLabel("Observed status").selectOption("online"),
      again: (form: Locator) => form.getByLabel("Observed status").selectOption("degraded"),
      send: "Record what is seen",
    },
    {
      ...user,
      form: "Another contact, or none",
      choose: async (form: Locator) => {
        await form.getByRole("radio", { name: "A new contact" }).check();
        await form.getByLabel("Name (required)").fill(`Dana Two ${id}`);
      },
      again: async (form: Locator) => {
        await form.getByRole("radio", { name: "A new contact" }).check();
        await form.getByLabel("Name (required)").fill(`Dana Three ${id}`);
      },
      send: "Give it this contact",
    },
  ];
  for (const { url, path, form: name, choose, again, send } of forms) {
    const here = new RegExp(`${url}$`);
    await page.goto(`.${url}`);
    await settled();
    const form = page.getByRole("region", { name, exact: true });
    await choose(form);
    const saving = await hold(page, "PATCH", ofPath(path));
    // The record is read again late: what it holds is old until then.
    const reading = await hold(page, "GET", ofPath(path));
    await form.getByRole("button", { name: send, exact: true }).click();
    await expect.poll(saving.asked).toBe(1);
    await away.click();
    await expect(form.getByTestId("page-waits")).toHaveText("Saving…");
    saving();
    await expect(page, name).not.toHaveURL(here);
    await expect(dialog).toHaveCount(0);
    reading();
    await page.unrouteAll({ behavior: "wait" });

    // Stored and not read again, another choice is held.
    if (name === "Another contact, or none") continue;
    await page.goto(`.${url}`);
    await settled();
    await again(form);
    await away.click();
    await expect(dialog).toContainText(`chosen in ${name}, and`);
    await stay.click();
  }
  await expectClean(page, seen);
});

test("a registration that is being saved says so at its form, and a day chosen to end a coverage is held", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Vendor ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `EN-48P-${id}`,
    type: "switch",
  });
  const { hid } = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-sw`,
  });
  const system = await make(request, headers, "/external-systems", {
    name: `Poller ${id}`,
    integration: "registered",
    vendor_hid: vendor.hid,
    shows_on: ["items"],
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: hid,
    status: "registered",
  });
  const contract = await make(request, headers, "/contracts", {
    number: `CON-${id}`,
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  await make(request, headers, `/contracts/${contract.hid}/coverage`, {
    items: [{ item_hid: hid }],
  });
  const { seen, settled } = await open(page, account);
  const { dialog, stay } = question(page);
  const away = page.getByRole("link", { name: "Home", exact: true }).first();
  const ITEM = new RegExp(`/items/${hid}$`);
  await page.goto(`./items/${hid}`);
  await settled();

  await page.getByRole("button", { name: `End the coverage under CON-${id}` }).click();
  const ending = page.getByTestId("end-coverage");
  await ending.getByLabel(/^Last day/).fill("2030-06-30");
  await away.click();
  await expect(dialog).toContainText("chosen in End the coverage of");
  await stay.click();
  await ending.getByRole("button", { name: "Cancel", exact: true }).click();

  await page.getByRole("button", { name: `Change the registration with Poller ${id}` }).click();
  const form = page.getByTestId("change-registration");
  await form.getByLabel("Its ID there").fill("R-2");
  const saving = await hold(page, "PATCH", ofPath(`/registrations/${registration.hid}`));
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(saving.asked).toBe(1);
  await away.click();
  await expect(form.getByTestId("page-waits")).toBeVisible();
  await expect(form.getByTestId("page-waits")).toHaveText("Saving…");
  saving();
  await expect(page).not.toHaveURL(ITEM);
  await expect(dialog).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a colour chosen, and an operator's label typed over, are held on the form of a user", async ({
  page,
  account,
}) => {
  const { seen, settled } = await open(page, account);
  const { dialog, stay } = question(page);
  const away = page.getByRole("link", { name: "Home", exact: true }).first();
  for (const typed of ["Colour", "Label"]) {
    await page.goto("./admin/users");
    await settled();
    await page.getByRole("button", { name: "New user", exact: true }).click();
    const form = page.getByRole("region", { name: "New user", exact: true });
    await form
      .getByRole("textbox", { name: typed })
      .fill(typed === "Colour" ? "#123456" : `${id}-lo`);
    await away.click();
    await expect(dialog).toContainText("chosen in New user, and");
    await stay.click();
  }
  await expectClean(page, seen);
});

test("a form opened and left alone asks nothing, also once its record has changed", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${id}` });
  const item = await make(request, headers, "/items", { hostname: `${id}-sw` });
  const contract = await make(request, headers, "/contracts", {
    number: `CN-${id}`,
    vendor_hid: vendor.hid,
  });
  const { seen, settled } = await open(page, account);
  const { dialog } = question(page);
  const home = page.getByRole("link", { name: "Home", exact: true }).first();

  await page.goto(`./items/${item.hid}`);
  await settled();
  await openPart(page, "Coverage");
  await page.getByRole("button", { name: "Cover with a contract" }).click();
  await expect(page.getByTestId("cover-items")).toBeVisible();
  await home.click();
  await expect(page).not.toHaveURL(/\/items\//);
  await expect(dialog).toHaveCount(0);

  await page.goto(`./contracts/${contract.hid}`);
  await settled();
  await page.getByRole("button", { name: "Renew", exact: true }).click();
  await expect(page.getByTestId("renew-form")).toBeVisible();
  const details = page.getByRole("region", { name: "Details", exact: true });
  await details.getByLabel("Ends on", { exact: true }).fill("2099-06-30");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Contract saved.")).toBeVisible();
  await settled();
  await home.click();
  await expect(page).not.toHaveURL(/\/contracts\//);
  await expect(dialog).toHaveCount(0);
  await expectClean(page, seen);
});

test("Sign out pressed while a record is made signs out, and does not open its page", async ({
  page,
  account,
}) => {
  const { seen, settled } = await open(page, account);
  await page.goto("./vendors");
  await settled();
  await page.getByRole("button", { name: "New vendor", exact: true }).click();
  const form = page.getByRole("region", { name: "New vendor", exact: true });
  await form.getByLabel(/^Name/).fill(`Vendor ${id}`);
  const making = await hold(page, "POST", ofPath("/vendors"));
  await form.getByRole("button", { name: "Create vendor", exact: true }).click();
  await expect.poll(making.asked).toBe(1);
  await page.getByRole("button", { name: "Sign out" }).click();
  making();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(question(page).dialog).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a person who stays for another form is told what was made", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${id}` });
  const agreement = await make(request, headers, "/agreements", {
    name: `Agreement ${id}`,
    vendor_hid: vendor.hid,
  });
  const land = await make(request, headers, "/regions", { name: `Region ${id}` });
  await listen(page.context());
  const { seen, settled } = await open(page, account);
  const { dialog, stay } = question(page);

  await page.goto(`./agreements/${agreement.hid}`);
  await settled();
  const details = page.getByRole("region", { name: "Details", exact: true });
  await details.getByLabel("Support level").fill("8x5");
  await page.getByRole("button", { name: "New contract in this agreement" }).click();
  const contract = page.getByRole("region", { name: `New contract in Agreement ${id}` });
  await contract.getByLabel(/^Number/).fill(`CN-${id}`);
  await contract.getByRole("button", { name: "Create contract" }).click();
  await expect(dialog).toContainText("chosen in Details, and");
  await stay.click();
  await expect(page.getByText(`Contract CN-${id} created.`)).toBeVisible();
  await expectHeard(page, `Contract CN-${id} created.`);
  await expect(contract).toHaveCount(0);
  await expect(page.getByRole("link", { name: `CN-${id}` })).toBeVisible();
  await expect(details.getByLabel("Support level")).toHaveValue("8x5");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Agreement saved.")).toBeVisible();

  await page.goto(`./geography/region/${land.hid}`);
  await settled();
  const area = page.getByRole("region", { name: "Details", exact: true });
  await area.getByLabel("Code", { exact: true }).fill("RIVER");
  await page.getByRole("button", { name: "New site in it", exact: true }).click();
  const site = page.getByRole("region", { name: "New site", exact: true });
  await site.getByLabel(/^Name/).fill(`Site ${id}`);
  await site.getByRole("button", { name: /^Create/ }).click();
  await expect(dialog).toBeVisible();
  await stay.click();
  await expect(page.getByText(`Site Site ${id} created.`)).toBeVisible();
  await expectHeard(page, `Site Site ${id} created.`);
  await expect(area.getByLabel("Code", { exact: true })).toHaveValue("RIVER");
  await expectClean(page, seen);
});

test("a purchase line that is chosen and not saved is asked about, and Cancel drops it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${id}`,
  });
  await make(request, headers, "/purchase-requests", {
    reference: `REQ-${id}`,
    status: "ordered",
    lines: [{ catalog_entry_hid: model.hid, quantity: 2 }],
  });
  const line = `REQ-${id}/1`;
  const host = `${id}-sw`;
  const { hid } = await make(request, headers, "/items", { hostname: host });
  const path = `/items/${hid}`;
  const { seen, settled } = await open(page, account);
  const { dialog, stay, leave } = question(page);
  const items = page
    .getByRole("navigation", { name: "Path to the item" })
    .getByRole("link", { name: "Items" });
  const LIST = /\/items(\?.*)?$/;
  await page.goto(`.${path}`);
  await expect(page.getByRole("heading", { level: 1, name: host })).toBeVisible();
  await settled();
  const purchase = part(page, "Purchase");
  const opens = purchase.getByRole("button", { name: "Name the line it arrived on" });
  const form = page.getByTestId("set-purchase-line");
  const box = form.getByLabel("Purchase line", { exact: true });
  const chosen = form.getByTestId("chosen-purchase_line_hid");
  const patches: string[] = [];
  page.on("request", (one) => {
    if (one.method() === "PATCH") patches.push(one.url());
  });
  const choose = async () => {
    await opens.click();
    await box.fill(line);
    // Enter in the search looks, and sends nothing.
    await box.press("Enter");
    await form.getByRole("button", { name: new RegExp(`^${line} · `) }).click();
    await expect(chosen).toContainText(line);
  };

  // Chosen: the way to another page asks. Cancel in the form drops it, and nothing is asked.
  await choose();
  await items.click();
  await expect(dialog).toContainText("What is typed or chosen in Purchase, and not saved");
  await stay.click();
  await expect(chosen).toContainText(line);
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(patches).toEqual([]);
  await items.click();
  await expect(page).toHaveURL(LIST);
  await expect(dialog).toHaveCount(0);

  // Left without saving, the item has no line.
  await page.goBack();
  await choose();
  await items.click();
  await leave.click();
  await expect(page).toHaveURL(LIST);
  const stored = await read<{ purchase_line_hid: string | null }>(request, headers, path);
  expect(stored.purchase_line_hid).toBeNull();

  // Saved, nothing is asked, also where the link is pressed while the save is out.
  await page.goBack();
  await choose();
  await settled();
  const saving = await hold(page, "PATCH", ofPath(path));
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(saving.asked).toBe(1);
  await items.click();
  saving();
  await expect(page).toHaveURL(LIST);
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId("item-purchase-line")).toContainText(line);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("the form of the purchase line takes the keyboard, and gives it back to its button", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Vendor ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: `PID-${id}`,
  });
  await make(request, headers, "/purchase-requests", {
    reference: `REQ-${id}`,
    status: "ordered",
    lines: [{ catalog_entry_hid: model.hid, quantity: 2 }],
  });
  const { hid } = await make(request, headers, "/items", { hostname: `${id}-sw` });
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${hid}`);
  await settled();
  const purchase = part(page, "Purchase");
  const opens = purchase.getByRole("button", { name: /^Name (the|another) line/ });
  const form = page.getByTestId("set-purchase-line");
  const box = form.getByLabel("Purchase line", { exact: true });
  // The page as it comes leaves the keyboard alone.
  await expect(opens).toBeAttached();
  await expect(opens).not.toBeFocused();

  await opens.press("Enter");
  await expect(box).toBeFocused();
  await form.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(opens).toBeFocused();

  await opens.press("Enter");
  await box.fill(`REQ-${id}/1`);
  await form.getByRole("button", { name: new RegExp(`^REQ-${id}/1 · `) }).press("Enter");
  await expect(form.getByTestId("chosen-purchase_line_hid")).toContainText(`REQ-${id}/1`);
  await expect(box).toBeFocused();
  await form.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId("item-purchase-line")).toContainText(`REQ-${id}/1`);
  await settled();
  await expect(opens).toBeFocused();
  await expectClean(page, seen);
});
