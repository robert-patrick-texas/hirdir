// The browser scenarios of 0.9.27 of a person's own second change of a record, from another form
// of its page (P-386): pressed while the first is out, or before the page has read what the
// first made, it is not sent and says why. It was sent at the version before the first, and
// refused as someone else's change.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { openItemForm } from "./itemSteps";
import { open } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";
import { NOT_SENT, ofPath, refusal } from "./tableActionSteps";

const id = mark("own-change");
const host = (name: string) => `${id}-${name}`;
const UNDER_WAY = "Not sent: another change is under way. Try again.";

/** The form of the condition on an item's page, its choice and its button. */
function condition(page: Page): { form: Locator; choice: Locator; save: Locator } {
  const form = region(page, "Condition and health").locator("form").first();
  return {
    form,
    choice: form.getByLabel("Condition"),
    save: form.getByRole("button", { name: "Save condition" }),
  };
}

test("a second form of an item saved while the first is out, or before the item is read again, is not sent and says why, and is saved after", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", {
    hostname: host("forms"),
    lifecycle_state: "Prod",
  });
  const path = `/items/${item.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const standing = await openItemForm(page, "Change the disposition, Expected online or Watch");
  await openItemForm(page, "Record the condition");
  const { form, choice, save } = condition(page);
  await expect(save).toBeVisible();
  await settled();
  let sent = 0;
  page.on("request", (one) => {
    if (one.method() === "PATCH") sent += 1;
  });
  const reading = await hold(page, "GET", ofPath(path));
  const saving = await hold(page, "PATCH", ofPath(path));

  // The first is out: the second is not sent, and says so, with no Reload.
  await choice.selectOption({ label: "Good" });
  await standing.getByLabel("Watch").selectOption({ label: "Ping only" });
  const saved = answer(page, "PATCH", path);
  await standing.getByRole("button", { name: "Save standing" }).click();
  await expect.poll(saving.asked).toBe(1);
  await save.click();
  await expect(refusal(form)).toHaveText(UNDER_WAY);
  await expect(form.getByRole("button", { name: "Reload" })).toHaveCount(0);

  // The first is taken, and the item is not read yet.
  saving();
  expect((await saved).status()).toBe(200);
  await expect.poll(reading.asked).toBeGreaterThan(0);
  await expect(refusal(form)).toHaveText(UNDER_WAY);
  await save.click();
  await expect(refusal(form)).toHaveText(NOT_SENT);
  await expect(form.getByRole("button", { name: "Reload" })).toBeVisible();
  expect(sent).toBe(1);

  // Once it is read, what was chosen is there still, and is saved.
  reading();
  await expect(page.getByTestId("watch")).toHaveText("Ping only");
  await expect(choice.locator("option:checked")).toHaveText("Good");
  await save.click();
  await expect(page.getByText("Condition saved.")).toBeVisible();
  await expect(form.locator(".alert")).toHaveCount(0);
  expect(await read(request, headers, path)).toMatchObject({ watch: "ping", condition: "good" });
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a form of an item saved at once after the item is replaced is not sent, and does not say that someone else changed it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const old = await make(request, headers, "/items", {
    hostname: host("leaves"),
    lifecycle_state: "Prod",
  });
  await make(request, headers, "/items", { hostname: host("comes"), lifecycle_state: "Delivered" });
  const path = `/items/${old.hid}`;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  await page.getByRole("button", { name: "Replace this item" }).click();
  const replace = page.getByRole("region", { name: `Replace ${host("leaves")}` });
  await replace.getByLabel("The item that takes its place", { exact: true }).fill(host("comes"));
  await replace
    .getByRole("list", { name: "Items that match" })
    .getByRole("button", { name: new RegExp(`^${host("comes")}`) })
    .click();
  await replace.getByLabel("Reason").selectOption({ label: "Refresh" });
  await settled();
  const reading = await hold(page, "GET", ofPath(path));
  const replaced = answer(page, "POST", `${path}/replace`);
  await replace.getByRole("button", { name: "Replace", exact: true }).click();
  expect((await replaced).status()).toBe(201);
  await expect.poll(reading.asked).toBeGreaterThan(0);

  await openItemForm(page, "Record the condition");
  const { form, choice, save } = condition(page);
  await choice.selectOption({ label: "Good" });
  await save.click();
  await expect(refusal(form)).toHaveText(NOT_SENT);
  const reread = answer(page, "GET", path);
  reading();
  expect((await reread).status()).toBe(200);
  await page.unrouteAll({ behavior: "wait" });
  await settled();
  await save.click();
  await expect(page.getByText("Condition saved.")).toBeVisible();
  await expectClean(page, seen);
});
