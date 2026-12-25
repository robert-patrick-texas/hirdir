// The browser scenarios of 0.9.34 of leaving a page while a form that a press opened holds
// something that is not saved (P-399, P-401, P-402). A box of a value in place saves on the way:
// in-place-leaving.spec.ts has that. A form does not save by itself, so the page asks.
//
//   A link, Back and Sign out ask. Cancel and Escape stay, with what was typed and the keyboard
//   in the field that had it. Leave without saving goes where the person was going. With nothing
//   unsaved nothing is asked. The browser asks in its own words before it loads the page again.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect, type Page } from "@playwright/test";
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
