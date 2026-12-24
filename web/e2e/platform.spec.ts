// The browser scenarios of 0.9.30, the platform of a model and of an item (P-393, S80): a
// model is given its usual platform on its page, and the catalog list shows it and filters by
// it; an item of the model has it from its model, sets its own, and clears it to have its
// model's again; the item list has the platform in force as a column to turn on, filtered by
// the server; and a bulk edit sets the platform of the rows selected, and clears it.
//
// The file keeps the rules of support.ts: an Admin of its own, its mark in every name, and the
// lists filtered down to its own records. It changes no list of choices: it uses the
// platforms that migration 0024 loads.

import { expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { ROOM } from "./contractSteps";
import { openDetails } from "./itemSteps";
import { open } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { count, freshGrid, region } from "./structure";
import { expectClean, mark, test } from "./support";

const IOS = "Cisco IOS and IOS XE";
const NXOS = "Cisco NX-OS";

interface InForce {
  value: string | null;
  source: string;
}

interface Running {
  platform: string | null;
  effective: { platform: InForce };
}

/** The platform among the values in force on the page of an item. */
function platformInForce(page: Page): Locator {
  return region(page, "Values in force").locator('tr[data-field="platform"]');
}

/** A fact of the page of a catalog entry, by its label. */
function entryFact(page: Page, label: string): Locator {
  return region(page, "Catalog entry")
    .locator("dt", { hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd[1]");
}

/**
 * Open the filter of a column of a grid from its header, by the keyboard, and choose one
 * value, after clearing the one chosen before, if one is named.
 */
async function filterColumn(
  page: Page,
  grid: Locator,
  id: string,
  header: string,
  value: string,
  before?: string,
) {
  await grid.locator(`[role="columnheader"][col-id="${id}"]`).focus();
  await page.keyboard.press("Control+Enter");
  const filter = page.getByRole("group", { name: `Show rows where ${header} is` });
  if (before) await filter.getByLabel(before, { exact: true }).uncheck();
  await filter.getByLabel(value, { exact: true }).check();
  await page.locator(".ag-popup").getByRole("button", { name: "Apply" }).click();
}

test("S80 on the pages: a model's platform on its page and in the catalog list, and an item that has it, sets its own and clears it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const id = mark("platform");
  const upper = id.slice(-6).toUpperCase();
  const vendor = `Example Systems ${id}`;
  const usual = `EX-IOS-${upper}`;
  const other = `EX-NONE-${upper}`;
  const headers = await session(request, account);
  const maker = await make(request, headers, "/vendors", { name: vendor });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: usual,
  });
  await make(request, headers, "/catalog-entries", { vendor_hid: maker.hid, pid: other });
  const hostname = `${id}-sw-01`;
  const item = await make(request, headers, "/items", {
    hostname,
    catalog_entry_hid: model.hid,
    lifecycle_state: "Prod",
  });
  const { seen, settled } = await open(page, account);

  // The model is given its usual platform on its page, chosen from the list.
  await page.goto(`./catalog/${model.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: `${vendor} ${usual}` })).toBeVisible();
  await expect(entryFact(page, "Platform")).toHaveText("—");
  const details = region(page, "Details");
  const field = details.getByLabel("Platform", { exact: true });
  // The list's values come after the form: wait for them, then read the first three.
  const options = field.locator("option");
  await expect(options.nth(2)).toHaveText(NXOS);
  expect((await options.allTextContents()).slice(0, 3)).toEqual(["No platform", IOS, NXOS]);
  await field.selectOption({ label: IOS });
  const entrySaved = answer(page, "PATCH", `/catalog-entries/${model.hid}`);
  await details.getByRole("button", { name: "Save" }).click();
  const sentEntry = (await entrySaved).request().postDataJSON() as Record<string, unknown>;
  expect(sentEntry.platform).toBe("cisco_ios");
  await expect(page.getByText("Catalog entry saved.")).toBeVisible();
  await expect(entryFact(page, "Platform")).toHaveText(IOS);

  // The catalog list shows it, by the label of the list, and nothing for the other model.
  await page.goto(`./catalog?filter=${encodeURIComponent(`vendor:eq:${vendor}`)}`);
  const catalog = page.getByTestId("grid-catalog");
  await expect(page.getByTestId("grid-total")).toHaveText("2 catalog entries");
  const entryCell = (pid: string) =>
    catalog.locator("[row-id]", { hasText: pid }).locator('[col-id="platform"]');
  await expect(entryCell(usual)).toHaveText(IOS);
  await expect(entryCell(other)).toHaveText("");

  // An item of the model has its platform from it, lighter, and says from where.
  await page.goto(`./items/${item.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  const row = platformInForce(page);
  await expect(row).toHaveAttribute("data-source", "catalog");
  await expect(row.locator("td").first()).toHaveText(IOS);
  await expect(row.locator("td").first()).toHaveClass(/inherited/);
  await expect(row.locator("td").nth(1)).toContainText("From the catalog entry");
  const fact = page.getByTestId("platform-fact");
  await expect(fact).toHaveAttribute("data-source", "catalog");
  await expect(fact).toContainText(IOS);
  await expect(fact).toContainText(`Inherited from the catalog entry ${vendor} ${usual}`);

  // Change, among the first facts, goes to the field of the form, which says what a blank has.
  await settled();
  await region(page, "All facts").getByRole("button", { name: "Change the platform" }).click();
  await openDetails(page);
  const own = region(page, "Details").getByLabel("Platform", { exact: true });
  await expect(own).toBeFocused();
  await expect(own).toHaveValue("");
  await expect(own).toHaveAccessibleDescription(`Blank has its model's: ${IOS}.`);

  // Its own platform is set, and shown as its own.
  await own.selectOption({ label: NXOS });
  const setOwn = answer(page, "PATCH", `/items/${item.hid}`);
  await openDetails(page);
  await region(page, "Details").getByRole("button", { name: "Save" }).click();
  const sentOwn = (await setOwn).request().postDataJSON() as Record<string, unknown>;
  expect(Object.keys(sentOwn).sort()).toEqual(["platform", "row_version"]);
  expect(sentOwn.platform).toBe("cisco_nxos");
  await expect(page.getByText("Item saved.")).toBeVisible();
  await expect(row).toHaveAttribute("data-source", "own");
  await expect(row.locator("td").first()).toHaveText(NXOS);
  await expect(row.locator("td").first()).not.toHaveClass(/inherited/);
  await expect(row.locator("td").nth(1)).toContainText("Set here");
  await expect(fact).toHaveAttribute("data-source", "own");
  await expect(fact).toHaveText(`${NXOS} · Set here`);
  await expect(own).toHaveAccessibleDescription(
    `Set here. "As its model says" has its model's again.`,
  );

  // Cleared, it has its model's again.
  await own.selectOption({ label: "As its model says" });
  const cleared = answer(page, "PATCH", `/items/${item.hid}`);
  await openDetails(page);
  await region(page, "Details").getByRole("button", { name: "Save" }).click();
  const sentClear = (await cleared).request().postDataJSON() as Record<string, unknown>;
  expect(sentClear.platform).toBeNull();
  await expect(row).toHaveAttribute("data-source", "catalog");
  await expect(row.locator("td").first()).toHaveText(IOS);
  await expect(fact).toContainText(`Inherited from the catalog entry ${vendor} ${usual}`);
  const stored = await read<Running>(request, headers, `/items/${item.hid}`);
  expect([stored.platform, stored.effective.platform]).toEqual([
    null,
    expect.objectContaining({ value: "cisco_ios", source: "catalog" }),
  ]);

  // The catalog list filters by it, among the values of the list.
  await page.goto(`./catalog?filter=${encodeURIComponent(`vendor:eq:${vendor}`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("2 catalog entries");
  await filterColumn(page, catalog, "platform", "Platform", IOS);
  await expect(page.getByTestId("grid-total")).toHaveText("1 catalog entry");
  await expect(entryCell(usual)).toHaveText(IOS);
  await expectClean(page, seen);
});

test("the item list shows the platform in force, filters by it, and a bulk edit sets an item's own and clears it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const id = mark("platform");
  const upper = id.slice(-6).toUpperCase();
  const vendor = `Example Systems ${id}`;
  const headers = await session(request, account);
  const maker = await make(request, headers, "/vendors", { name: vendor });
  const usual = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EX-IOS-${upper}`,
    platform: "cisco_ios",
  });
  const none = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EX-NONE-${upper}`,
  });
  const host = (name: string) => `${id}-${name}`;
  const items: Record<string, string> = {};
  for (const [name, model] of [
    ["a", usual],
    ["b", none],
    ["c", usual],
  ] as const) {
    const made = await make(request, headers, "/items", {
      hostname: host(name),
      catalog_entry_hid: model.hid,
      lifecycle_state: "Prod",
    });
    items[name] = made.hid;
  }
  const { seen } = await open(page, account);
  await freshGrid(page, `catalog.vendor:eq:${vendor}`);
  const grid = page.getByTestId("grid-items");
  await expect(page.getByTestId("grid-total")).toHaveText("3 items");

  // Hidden until it is asked for, beside the type and the function of the model.
  await page.getByText("Columns", { exact: true }).click();
  const columns = page.getByRole("group", { name: "Columns to show" });
  await expect(columns.getByLabel("Platform", { exact: true })).not.toBeChecked();
  for (const column of ROOM) await columns.getByLabel(column, { exact: true }).uncheck();
  await columns.getByLabel("Platform", { exact: true }).check();
  await page.getByText("Columns", { exact: true }).click();
  const cell = (name: string) =>
    grid.locator(".ag-row", { hasText: host(name) }).locator('[col-id="effective.platform"]');
  await expect(cell("a")).toHaveText(IOS);
  await expect(cell("a")).toHaveClass(/cell-inherited/);
  await expect(cell("b")).toHaveText("");
  await expect(cell("c")).toHaveText(IOS);

  // A bulk edit gives two rows a platform of their own: one had its model's, one had none.
  for (const name of ["a", "b"]) {
    await grid
      .locator(".ag-row", { hasText: host(name) })
      .locator('[col-id="lifecycle_state"]')
      .click();
  }
  await page.getByRole("button", { name: /^Bulk edit/ }).click();
  const bulk = page.getByTestId("bulk-edit");
  await bulk.getByLabel("Field to change").selectOption({ label: "Platform" });
  await bulk.getByRole("button", { name: "Add", exact: true }).click();
  const line = bulk.getByRole("group", { name: "Platform" });
  // It promises no platform of its own: one that its model has leaves an item inheriting it.
  await expect(line).toContainText(
    "Sets each item's platform. An item whose model has that platform keeps its model's. Cleared, an item takes its model's platform again.",
  );
  await line.getByLabel("Set to").selectOption({ label: NXOS });
  await bulk.getByRole("button", { name: "Preview the change" }).click();
  await expect(count(page, "updated")).toHaveText("2");
  await bulk.getByRole("button", { name: "Apply 2 items" }).click();
  await expect(cell("a")).toHaveText(NXOS);
  await expect(cell("a")).not.toHaveClass(/cell-inherited/);
  await expect(cell("b")).toHaveText(NXOS);
  await expect(cell("c")).toHaveText(IOS);
  await bulk.getByRole("button", { name: "Close" }).click();

  // The list keeps the rows whose platform in force is the one chosen in the column's filter.
  await filterColumn(page, grid, "effective.platform", "Platform", NXOS);
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");

  // A bulk edit clears it: each has its model's again, or none.
  await page.getByRole("button", { name: "Select all that match" }).click();
  await page.getByRole("button", { name: /^Bulk edit/ }).click();
  await bulk.getByLabel("Field to change").selectOption({ label: "Platform" });
  await bulk.getByRole("button", { name: "Add", exact: true }).click();
  await line.getByLabel("Clear it instead").check();
  await bulk.getByRole("button", { name: "Preview the change" }).click();
  await expect(count(page, "updated")).toHaveText("2");
  await bulk.getByRole("button", { name: "Apply 2 items" }).click();
  await expect(page.getByTestId("grid-total")).toHaveText("No items");
  await bulk.getByRole("button", { name: "Close" }).click();

  // The filter is by the platform in force, not the item's own: a and c have IOS from their
  // model and none of their own, and a filter on the own value would keep no row.
  await filterColumn(page, grid, "effective.platform", "Platform", IOS, NXOS);
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  await expect(cell("a")).toHaveText(IOS);
  await expect(cell("a")).toHaveClass(/cell-inherited/);
  await expect(cell("c")).toHaveText(IOS);
  await expect(grid.locator(".ag-row", { hasText: host("b") })).toHaveCount(0);
  for (const [name, platform] of [
    ["a", { value: "cisco_ios", source: "catalog" }],
    ["b", { value: null, source: "none" }],
    ["c", { value: "cisco_ios", source: "catalog" }],
  ] as const) {
    const stored = await read<Running>(request, headers, `/items/${items[name]}`);
    expect(stored.platform, name).toBeNull();
    expect(stored.effective.platform, name).toMatchObject(platform);
  }
  await expectClean(page, seen);
});
