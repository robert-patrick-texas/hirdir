// The browser scenarios of 0.9.36 for Make it a stack and Make an operator, which go on to the
// page of what they made, where another form of the page holds typed text (P-409). The question
// of the page is asked. A person who stays is told what was made, with a link to it, finds the
// form that made it closed and the page read again, and keeps what was typed. For a person who
// goes, the next page says it, once.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect, type Page } from "@playwright/test";
import { expectHeard, heardOn, listen } from "./heard";
import { openItemForm } from "./itemSteps";
import { expectKeyboardOn, open } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { chain, openContact, openUser, putAway, read } from "./retiredSteps";
import { hold } from "./slow";
import { expectClean, mark, test } from "./support";
import { ofPath } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("made-staying");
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

/** The words were said once since the page was loaded, by a region that came before them. */
async function saidOnce(page: Page, words: string): Promise<void> {
  await expectHeard(page, words);
  const times = (await heardOn(page)).heard.filter(({ text }) => text === words);
  expect(times, "how often it is said").toHaveLength(1);
}

test("P-409: a stack that is made is said on the page of the switch, for a person who stays for another form", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const host = `${id}-sw`;
  const { hid } = await make(request, headers, "/items", {
    name: `${id}-one`,
    hostname: host,
    asset_tag: `${id}-tag`,
  });
  await make(request, headers, "/addresses", { item_hid: hid, address: "192.0.2.36" });
  await listen(page.context());
  const { seen, settled } = await open(page, account);
  const { dialog, stay, leave } = question(page);
  await page.goto(`./items/${hid}`);
  await expect(page.getByRole("heading", { level: 1, name: `${id}-one` })).toBeVisible();
  await settled();
  const addresses = page.getByRole("region", { name: "Addresses", exact: true });
  await expect(addresses).toContainText("192.0.2.36");
  const details = await openItemForm(page, "Details");
  const comments = details.getByLabel("Comments", { exact: true });
  await comments.fill("Rack 2, by the door");

  // The name of the stack is the field that the keyboard was in last.
  const fact = page.getByTestId("stack-member");
  await fact.getByRole("button", { name: "Make it a stack" }).click();
  const form = page.getByRole("region", { name: "Make it a stack" });
  const stack = `${id}-stack`;
  await form.getByLabel("Name of the stack").fill(stack);
  const reading = await hold(page, "GET", ofPath(`/items/${hid}`));
  await form.getByRole("button", { name: "Make the stack" }).click();
  await expect(dialog).toContainText("What is typed or chosen in Details, and not saved");
  await stay.click();

  // It is said with a link, once, and no second one is offered before the item is read again.
  const ITEM = new RegExp(`/items/${hid}$`);
  const words = `The stack ${stack} was made of ${id}-one, member 1.`;
  await expect(page).toHaveURL(ITEM);
  await expect(page.getByText(words)).toHaveCount(1);
  await saidOnce(page, words);
  await expect(form).toHaveCount(0);
  await expect(fact).toHaveText(`Member 1 of ${stack}`);
  await expect(page.getByRole("button", { name: "Make it a stack" })).toHaveCount(0);
  reading();
  await expect(page.getByTestId("stack-hostname")).toContainText(host);
  await expect(addresses).toContainText(`No address on ${id}-one.`);
  await expect(comments).toHaveValue("Rack 2, by the door");
  // The keyboard is in the field of the form that is left, not lost with the one that closed.
  await expectKeyboardOn(page, settled, comments);
  await page.unrouteAll({ behavior: "wait" });

  // The item was read as the stack left it: the other form is saved, and is not refused.
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await expect(page.getByText(words)).toHaveCount(0);
  expect((await read<{ comments: string }>(request, headers, `/items/${hid}`)).comments).toBe(
    "Rack 2, by the door",
  );

  // A person who goes is told by the next page, and by that one alone.
  const second = await make(request, headers, "/items", { name: `${id}-two` });
  await page.goto(`./items/${second.hid}`);
  await settled();
  await (await openItemForm(page, "Details")).getByLabel("Comments", { exact: true }).fill("No");
  await fact.getByRole("button", { name: "Make it a stack" }).click();
  await form.getByRole("button", { name: "Make the stack" }).click();
  await leave.click();
  await expect(page).toHaveURL(/\/groups\//);
  const next = `The stack ${id}-two was made of ${id}-two, member 1.`;
  await expect(page.getByText(next)).toHaveCount(1);
  await saidOnce(page, next);
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(new RegExp(`/items/${second.hid}$`));
  await expect(fact).toHaveText(`Member 1 of ${id}-two`);
  await expect(page.getByText("was made of")).toHaveCount(0);
  await expectClean(page, seen);
});

test("P-409: the link to the stack leads there, and the form of an address that is open keeps its text", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const { hid } = await make(request, headers, "/items", { name: `${id}-one` });
  await make(request, headers, "/addresses", { item_hid: hid, address: "192.0.2.37" });
  const { seen, settled } = await open(page, account);
  const { stay } = question(page);
  await page.goto(`./items/${hid}`);
  await settled();
  const addresses = page.getByRole("region", { name: "Addresses", exact: true });
  await addresses.getByRole("button", { name: /^Change the address/ }).click();
  const typed = addresses.getByRole("textbox").first();
  await typed.fill("192.0.2.38");
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  await page.getByRole("button", { name: "Make the stack" }).click();
  await stay.click();
  await expect(page.getByTestId("stack-hostname")).toBeVisible();
  await settled();
  await expect(typed).toHaveValue("192.0.2.38");
  // Put back and closed, the addresses are those of the item now: none.
  await typed.fill("192.0.2.37");
  await addresses.getByRole("button", { name: "Close", exact: true }).click();
  await expect(addresses).toContainText(`No address on ${id}-one.`);
  await page
    .getByRole("status")
    .getByRole("link", { name: `${id}-one`, exact: true })
    .click();
  await expect(page).toHaveURL(/\/groups\//);
  await expect(page.getByRole("heading", { level: 1, name: `${id}-one` })).toBeVisible();
  await expect(page.getByText("was made of")).toHaveCount(0);
  await expectClean(page, seen);
});

test("P-409: a save of another form before the item is read again is not called someone else's change", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { hid } = await make(request, headers, "/items", {
    name: `${id}-one`,
    hostname: `${id}-sw`,
    asset_tag: `${id}-tag`,
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${hid}`);
  await settled();
  const details = await openItemForm(page, "Details");
  await details.getByLabel("Comments", { exact: true }).fill("Rack 2");
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  const reading = await hold(page, "GET", ofPath(`/items/${hid}`));
  await page.getByRole("button", { name: "Make the stack" }).click();
  await question(page).stay.click();
  const save = details.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(details).toContainText("Not sent: record still loading");
  await expect(details).not.toContainText("someone else");
  reading();
  await expect(page.getByTestId("stack-hostname")).toContainText(`${id}-sw`);
  await page.unrouteAll({ behavior: "wait" });
  await save.click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await expectClean(page, seen);
});

test("P-409: the addresses that went to the stack go from the page, though the form of one was open before", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const { stay } = question(page);
  const addresses = page.getByRole("region", { name: "Addresses", exact: true });

  // The address whose form was open is removed, and the form goes with its row.
  const one = await make(request, headers, "/items", { name: `${id}-one` });
  await make(request, headers, "/addresses", { item_hid: one.hid, address: "192.0.2.41" });
  await make(request, headers, "/addresses", { item_hid: one.hid, address: "192.0.2.42" });
  await page.goto(`./items/${one.hid}`);
  await settled();
  const row = addresses.locator('tr[data-address="192.0.2.41"]');
  await row.getByRole("button", { name: /^Change the address/ }).click();
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Remove address" }).click();
  await expect(row).toHaveCount(0);
  await expect(addresses).toContainText("192.0.2.42");
  const details = await openItemForm(page, "Details");
  const comments = details.getByLabel("Comments", { exact: true });
  await comments.fill("Rack 2");
  // The item has nothing of its own to give up, so its version stays: a save before it is read
  // again is taken.
  const reading = await hold(page, "GET", ofPath(`/items/${one.hid}`));
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  await page.getByRole("button", { name: "Make the stack" }).click();
  await stay.click();
  await expect(addresses).toContainText(`No address on ${id}-one.`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  reading();
  await settled();
  await page.unrouteAll({ behavior: "wait" });

  // Add an address closes the form that was open, and the addresses are read then.
  const two = await make(request, headers, "/items", { name: `${id}-two` });
  await make(request, headers, "/addresses", { item_hid: two.hid, address: "192.0.2.43" });
  await page.goto(`./items/${two.hid}`);
  await settled();
  await addresses.getByRole("button", { name: /^Change the address/ }).click();
  await addresses.getByRole("textbox").first().fill("192.0.2.44");
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  await page.getByRole("button", { name: "Make the stack" }).click();
  await stay.click();
  await expect(page.getByTestId("stack-member")).toContainText("Member 1 of");
  await settled();
  await expect(addresses).toContainText("192.0.2.43");
  await addresses.getByRole("button", { name: "Add an address" }).click();
  await expect(addresses).toContainText(`No address on ${id}-two.`);
  await expectClean(page, seen);
});

test("P-409: an operator that is made is said on the page of the user, and of the contact, for a person who stays", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  await listen(page.context());
  const headers = await session(request, account);
  const username = `e2e-${id}-ann`;
  const answer = await request.post("./api/v1/users", {
    headers,
    data: { username, contact: { name: `Ann Example ${id}` }, role: "viewer" },
  });
  expect(answer.status(), await answer.text()).toBe(201);
  const { user } = (await answer.json()) as { user: { hid: string; username: string } };
  const contact = { name: `Bo ${id}`, hid: "" };
  contact.hid = (await make(request, headers, "/contacts", { name: contact.name })).hid;
  const { seen, settled } = await open(page, account);
  const { dialog, stay, leave } = question(page);
  const cases = [
    {
      path: `/users/${user.hid}`,
      label: username,
      marks: "user-operators",
      go: () => openUser(page, user),
    },
    {
      path: `/contacts/${contact.hid}`,
      label: contact.name,
      marks: "contact-operator-marks",
      go: () => openContact(page, contact),
    },
  ];
  for (const { path, label, marks, go } of cases) {
    await go();
    await settled();
    const here = page.url();
    const operators = page.getByTestId(marks);
    const press = operators.getByRole("button", { name: "Make an operator" });
    const notes = page
      .getByRole("region", { name: "Details", exact: true })
      .getByLabel("Notes", { exact: true });
    await notes.fill("On call at night");
    const reading = await hold(page, "GET", ofPath(path));
    await press.click();
    await expect(dialog).toContainText("What is typed or chosen in Details, and not saved");
    await stay.click();
    await expect(page).toHaveURL(here);
    await expect(page.getByText(`Operator ${label} created.`)).toHaveCount(1);
    // Before the person is read again, and after, no second one is offered.
    await expect(press).toHaveCount(0);
    reading();
    await expect(operators.getByRole("link", { name: label })).toBeVisible();
    await expect(press).toHaveCount(0);
    await expect(chain(page).operators).toContainText(label);
    await expect(notes).toHaveValue("On call at night");
    await expectKeyboardOn(page, settled, notes);
    await page.unrouteAll({ behavior: "wait" });

    // The link leads to it: the page asks, as for any link, and the operator is not made anew.
    await page
      .getByRole("status")
      .filter({ hasText: "created." })
      .getByRole("link", { name: label })
      .click();
    await leave.click();
    await expect(page.getByTestId("operator-heading")).toContainText(label);
    await expect(page.getByText("created.")).toHaveCount(0);
  }
  // A person who goes on is told by the page of the operator, and by that one alone.
  const third = { name: `Cy ${id}`, hid: "" };
  third.hid = (await make(request, headers, "/contacts", { name: third.name })).hid;
  await openContact(page, third);
  await page
    .getByTestId("contact-operator-marks")
    .getByRole("button", { name: "Make an operator" })
    .click();
  await expect(page.getByTestId("operator-heading")).toContainText(third.name);
  await expect(page.getByText(`Operator ${third.name} created.`)).toHaveCount(1);
  await saidOnce(page, `Operator ${third.name} created.`);
  // The contact is said to be behind it, where the page lists what names it.
  await openContact(page, contact);
  await expect(page.getByTestId("contact-operators")).toContainText("Behind 1 operator");
  await expectClean(page, seen);
  await putAway(request, headers, [user.hid]);
});

test("P-409: Sign out chosen while an operator is made is where the person goes, and not the page of the operator", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const contact = { name: `Di ${id}`, hid: "" };
  contact.hid = (await make(request, headers, "/contacts", { name: contact.name })).hid;
  const { seen, settled } = await open(page, account);
  const { dialog, leave } = question(page);
  await openContact(page, contact);
  await settled();
  await page
    .getByRole("region", { name: "Details", exact: true })
    .getByLabel("Notes", { exact: true })
    .fill("On call at night");
  const making = await hold(page, "POST", ofPath("/operators"));
  const operators = page.getByTestId("contact-operator-marks");
  await operators.getByRole("button", { name: "Make an operator" }).click();
  await expect.poll(making.asked).toBe(1);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(dialog).toBeVisible();
  making();
  await expect(operators.getByRole("link", { name: contact.name })).toBeAttached();
  await expect(dialog).toBeVisible();
  await leave.click();
  await expect(page.getByLabel("Access code")).toBeVisible();
  await expectClean(page, seen);
});

test("P-411: what was said of one item is not on show at another, and a region made at the top is said to a person who stays", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const parent = await make(request, headers, "/items", { name: `${id}-parent` });
  const minor = await make(request, headers, "/items", {
    name: `${id}-part`,
    parent_item_hid: parent.hid,
  });
  const top = await make(request, headers, "/regions", { name: `Region ${id}` });
  const { seen, settled } = await open(page, account);
  const { stay } = question(page);
  await page.goto(`./items/${minor.hid}`);
  await settled();
  const details = await openItemForm(page, "Details");
  await details.getByLabel("Comments", { exact: true }).fill("In the first slot");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Item saved.")).toBeVisible();
  await page
    .getByRole("link", { name: `${id}-parent`, exact: true })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: `${id}-parent` })).toBeVisible();
  await expect(page.getByText("Item saved.")).toHaveCount(0);

  await page.goto(`./geography/region/${top.hid}`);
  await settled();
  await page
    .getByRole("region", { name: "Details", exact: true })
    .getByLabel("Notes", { exact: true })
    .fill("Two sites to come");
  await page.getByRole("button", { name: "New region", exact: true }).click();
  const form = page.getByRole("region", { name: "New region", exact: true });
  const name = `Second region ${id}`;
  await form.getByLabel(/^Name/).fill(name);
  await form.getByRole("button", { name: /^Create/ }).click();
  await stay.click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(`Region ${name} created.`)).toHaveCount(1);
  await expectClean(page, seen);
});
