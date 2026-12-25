// The browser scenarios of 0.9.27 of how a monitor watches an item (P-389 (1)): Watch, Full or
// Ping only, in New item, on the item's page beside its intent, in a bulk edit, and as a column
// of the list that is filtered and sorted by the server. 0.9.36: among the facts it is changed
// where it stands, also on an item with no state of its own (P-408).
//
// The file keeps the rules of support.ts: an Admin of its own, its mark in every name, and the
// list filtered down to its own items.

import { expect, type Page } from "@playwright/test";
import { answer, queried } from "./answers";
import { openItemForm } from "./itemSteps";
import { open } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { count, region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("item-watch");
});

const HINT = "Ping only: the monitor pings it and reads nothing else.";

interface Watched {
  hid: string;
  watch: string;
  expected_online: boolean | null;
}

test("a new item is watched in full unless Ping only is chosen, the next like it as the one before, and the form of its standing changes it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  await page.goto("./items");
  await page.getByRole("button", { name: "New item" }).click();
  const form = region(page, "New item");
  const choice = form.getByLabel("Watch");
  await expect(choice).toHaveValue("full");
  expect(await choice.locator("option").allTextContents()).toEqual(["Full", "Ping only"]);
  await expect(choice).toHaveAccessibleDescription(HINT);
  await form.getByLabel("Hostname").fill(`${id}-a`);
  await form.getByLabel("Lifecycle state").selectOption("Prod");
  await choice.selectOption({ label: "Ping only" });
  const first = answer(page, "POST", "/items");
  await form.getByRole("button", { name: "Create and add another like it" }).click();
  const made = (await (await first).json()) as Watched;
  expect([made.watch, made.expected_online]).toEqual(["ping", true]);
  // The state and how it is watched are shared with the next; a name of its own is not.
  await expect(form.getByLabel("Hostname")).toHaveValue("");
  await expect(form.getByLabel("Lifecycle state")).toHaveValue("Prod");
  await expect(choice).toHaveValue("ping");

  // On its page: among the facts, and beside the intent.
  const path = `/items/${made.hid}`;
  await page.goto(`.${path}`);
  const fact = region(page, "All facts").getByTestId("watch-fact");
  await expect(fact).toHaveText(/^Ping only ✎/);
  await expect(page.getByTestId("watch")).toHaveText("Ping only");
  await expect(page.getByTestId("intent")).toHaveText("Expected online");
  await settled();
  const standing = await openItemForm(page, "Change the disposition, Expected online or Watch");
  const watched = standing.getByLabel("Watch");
  await expect(watched).toHaveValue("ping");
  await expect(watched).toHaveAccessibleDescription(HINT);
  await watched.selectOption({ label: "Full" });
  const saved = answer(page, "PATCH", path);
  await standing.getByRole("button", { name: "Save standing" }).click();
  const sent = (await saved).request().postDataJSON() as Record<string, unknown>;
  expect(Object.keys(sent).sort()).toEqual(["row_version", "watch"]);
  await expect(fact).toHaveText(/^Full ✎/);

  // Not expected online, it keeps how it is watched, and nothing more is said.
  await settled();
  await standing.getByLabel("Disposition").selectOption("Spare");
  await standing.getByLabel("Expected online").selectOption({ label: "No" });
  await watched.selectOption({ label: "Ping only" });
  await standing.getByRole("button", { name: "Save standing" }).click();
  await expect(page.getByTestId("intent")).toHaveText("Expected offline");
  await expect(page.getByTestId("watch")).toHaveText("Ping only");
  await expect(watched).toHaveAccessibleDescription(HINT);
  expect((await read<Watched>(request, headers, path)).watch).toBe("ping");
  await expectClean(page, seen);
});

test("Watch is changed where it stands, also on an item with no state of its own", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const host = `${id}-bare`;
  const { hid } = await make(request, headers, "/items", { hostname: host });
  const path = `/items/${hid}`;
  const now = async () => (await read<Watched>(request, headers, path)).watch;
  const { seen, settled } = await open(page, account);
  await page.goto(`.${path}`);
  const facts = region(page, "All facts");
  const fact = facts.getByTestId("watch-fact");
  await expect(fact).toHaveText(/^Full ✎/);
  await settled();
  // No form of a standing that the item does not have.
  await expect(
    page.getByRole("button", { name: "Change the disposition, Expected online or Watch" }),
  ).toHaveCount(0);

  const opens = facts.getByRole("button", { name: `Change Watch of ${host}`, exact: true });
  const box = facts.getByRole("combobox", { name: `Watch of ${host}`, exact: true });
  await opens.click();
  await expect(box).toBeFocused();
  await expect(box).toHaveAccessibleDescription(new RegExp(`^${HINT}`));
  await expect(facts.getByRole("option")).toHaveText(["Full", "Ping only"]);
  // It is never blank.
  await box.fill("");
  await box.press("Enter");
  await expect(facts.getByRole("alert")).toHaveText(
    "Not saved: choose a value from the list, or press Escape.",
  );
  await box.fill("ping");
  const saved = answer(page, "PATCH", path);
  await box.press("Enter");
  const sent = (await saved).request().postDataJSON() as Record<string, unknown>;
  expect(Object.keys(sent).sort()).toEqual(["row_version", "watch"]);
  await expect(fact).toHaveText(/^Ping only ✎/);
  await expect(page.getByTestId("watch")).toHaveText("Ping only");
  await expect(opens).toBeFocused();
  expect(await now()).toBe("ping");
  await facts.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(fact).toHaveText(/^Full ✎/);
  expect(await now()).toBe("full");
  await expectClean(page, seen);
});

/** The names of the rows of the list, from the top. */
const names = (page: Page) =>
  page.getByTestId("grid-items").locator('[row-id] [col-id="name"]').allTextContents();

test("many items are watched by ping only by a bulk edit, and the list shows, filters and sorts by it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const host = (name: string) => `${id}-${name}`;
  for (const name of ["a", "b", "c"]) {
    await make(request, headers, "/items", { hostname: host(name), lifecycle_state: "Prod" });
  }
  const { seen } = await open(page, account);
  await page.goto(`./items?filter=${encodeURIComponent(`hostname:prefix:${id}-`)}`);
  const grid = page.getByTestId("grid-items");
  await expect(page.getByTestId("grid-total")).toHaveText("3 items");

  // Hidden until it is asked for, as Expected online is.
  await page.getByText("Columns", { exact: true }).click();
  const columns = page.getByRole("group", { name: "Columns to show" });
  await expect(columns.getByLabel("Watch", { exact: true })).not.toBeChecked();
  for (const column of ["Stack", "PID", "Serial number", "Health", "Location", "Site"]) {
    await columns.getByLabel(column, { exact: true }).uncheck();
  }
  await columns.getByLabel("Watch", { exact: true }).check();
  await page.getByText("Columns", { exact: true }).click();
  const cells = grid.locator('[row-id] [col-id="watch"]');
  await expect(cells).toHaveText(["Full", "Full", "Full"]);

  for (const name of ["a", "c"]) {
    await grid
      .locator(".ag-row", { hasText: host(name) })
      .locator('[col-id="lifecycle_state"]')
      .click();
  }
  await page.getByRole("button", { name: /^Bulk edit/ }).click();
  const bulk = page.getByTestId("bulk-edit");
  await bulk.getByLabel("Field to change").selectOption({ label: "Watch" });
  await bulk.getByRole("button", { name: "Add", exact: true }).click();
  const line = bulk.getByRole("group", { name: "Watch" });
  await expect(line).toContainText(HINT);
  await line.getByLabel("Set to").selectOption({ label: "Ping only" });
  await bulk.getByRole("button", { name: "Preview the change" }).click();
  await expect(count(page, "updated")).toHaveText("2");
  await bulk.getByRole("button", { name: "Apply 2 items" }).click();
  await expect(cells).toHaveText(["Ping only", "Full", "Ping only"]);
  await bulk.getByRole("button", { name: "Close" }).click();

  // The server sorts by it, and filters by it among its two values.
  const header = grid.locator('[role="columnheader"][col-id="watch"]');
  const sorted = queried(page, "/items/query", '"-watch"');
  await header.click();
  await header.click();
  await sorted;
  await expect.poll(async () => (await names(page)).slice(2)).toEqual([host("b")]);
  await header.focus();
  await page.keyboard.press("Control+Enter");
  const filter = page.getByRole("group", { name: "Show rows where Watch is" });
  await expect(filter.getByLabel("Full", { exact: true })).toBeVisible();
  await filter.getByLabel("Ping only").check();
  await page.locator(".ag-popup").getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  await expect.poll(async () => (await names(page)).sort()).toEqual([host("a"), host("c")]);
  await expectClean(page, seen);
});
