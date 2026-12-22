// Small faults on the pages, each with the scenario that found it (P-396). Every record is
// made through the API, under this file's mark, and nothing here writes a setting, a choice
// or a capacity line: a Try saves nothing, so the file runs beside the others.

import { expect, type Locator, type Page } from "@playwright/test";
import { dayAfter, gridRow, openAgreement } from "./contractSteps";
import { make, session } from "./referenceSteps";
import { putAway } from "./retiredSteps";
import { region, whenApplied } from "./structure";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";

test.use({ viewport: { width: 1280, height: 900 } });

const BUDGET = 120_000;
const suffix = mark("small-faults");
const name = (one: string) => `${one} ${suffix}`;
const madeAccounts: string[] = [];
const today = new Date().toISOString().slice(0, 10);

test.afterAll(async ({ request, accounts }) => {
  await putAway(request, await session(request, await accounts.of("small-faults")), madeAccounts);
});

/** Whether a text is drawn at a size that a person can read, not kept for a screen reader. */
async function inView(text: Locator) {
  await expect(text).toBeVisible();
  const box = await text.boundingBox();
  expect(box?.width ?? 0, "the width of the text").toBeGreaterThan(20);
  expect(box?.height ?? 0, "the height of the text").toBeGreaterThan(8);
}

/** The link marked as the open page in a second row of links. */
function marked(page: Page, row: string): Locator {
  return page.getByRole("navigation", { name: row, exact: true }).locator('[aria-current="page"]');
}

test("a contract that takes a new number in a renewal has a label in view over each of its boxes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Cisco") });
  const agreement = await make(request, headers, "/agreements", {
    name: name("Agreement"),
    vendor_hid: vendor.hid,
    starts_on: dayAfter(today, -300),
    ends_on: dayAfter(today, 60),
  });
  const number = `CON-${suffix}`;
  await make(request, headers, "/contracts", { number, agreement_hid: agreement.hid });
  const seen = await watch(page.context());
  await signIn(page, account);
  await openAgreement(page, name("Agreement"));
  await region(page, "Renew").getByRole("button", { name: "Renew", exact: true }).click();
  const row = page.getByTestId("renew-members-table").locator(`tr[data-member="${number}"]`);
  await row.getByRole("combobox").first().selectOption({ label: "A new number" });
  for (const label of ["New number", "Annual cost", "Purchase reference"]) {
    const box = row.getByLabel(`${label} of ${number}`);
    await expect(box).toBeVisible();
    await inView(row.locator("label", { hasText: `${label} of ${number}` }));
  }
  // A box alone in its column is still named by the heading of the column.
  const choice = row.locator("label", { hasText: `What the renewal does with ${number}` });
  expect((await choice.boundingBox())?.width ?? 0).toBeLessThan(5);
  await expectClean(page, seen);
});

test("a purchase line that is not tracked shows a dash for received and still to come", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Example Optics") });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: vendor.hid,
    pid: name("OPT"),
  });
  const reference = `PR-${suffix}`;
  await make(request, headers, "/purchase-requests", {
    reference,
    status: "ordered",
    lines: [
      { quantity: 5, part_number: "TIE-100", description: "Cable ties" },
      { quantity: 3, catalog_entry_hid: model.hid },
    ],
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(
    `./purchases/lines?filter=${encodeURIComponent(`request.reference:eq:${reference}`)}`,
  );
  await expect(page.getByTestId("grid-total")).toHaveText("2 lines");
  const line = (at: number) =>
    page
      .getByTestId("grid-purchase-lines")
      .locator("[row-id]")
      .filter({ has: page.locator('[col-id="line"]', { hasText: String(at) }) });
  await expect(line(1).locator('[col-id="quantity"]')).toHaveText("5");
  await expect(line(1).locator('[col-id="received_quantity"]')).toHaveText("—");
  await expect(line(1).locator('[col-id="pending_quantity"]')).toHaveText("—");
  // A line that is tracked still says its numbers, 0 among them.
  await expect(line(2).locator('[col-id="received_quantity"]')).toHaveText("0");
  await expect(line(2).locator('[col-id="pending_quantity"]')).toHaveText("3");
  await expectClean(page, seen);
});

test("an import says Preview until it is applied, and then that it is an import", async ({
  page,
  account,
}) => {
  test.setTimeout(BUDGET);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./import");
  const file = `vendors-${suffix}.csv`;
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: file,
    mimeType: "text/csv",
    buffer: Buffer.from(`name\n${name("Example Broadband")}\n`),
  });
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const title = page.locator("h2#import-job");
  await expect(title).toHaveText(`Preview of ${file}`);
  await page.getByRole("button", { name: "Apply 1 row" }).click();
  await whenApplied(page, 1);
  await expect(title).toHaveText(`Import of ${file}`);
  await expectClean(page, seen);
});

test("a draft site with an item planned for a room in it says so before it is made active", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const area = await make(request, headers, "/regions", { name: name("Americas") });
  const site = await make(request, headers, "/sites", {
    name: name("Site-3"),
    region_hid: area.hid,
    record_status: "draft",
  });
  const room = await make(request, headers, "/locations", {
    name: "Room 1",
    site_hid: site.hid,
    record_status: "draft",
  });
  await make(request, headers, "/items", {
    hostname: `spare-${suffix}`,
    planned_location_hid: room.hid,
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./geography/site/${site.hid}?drafts=1`);
  await expect(page.getByTestId("planned-count")).toHaveText("1 item");
  await region(page, "Make active").getByRole("button", { name: "Make site active" }).click();
  const said = page.getByTestId("activation-text");
  await expect(said).toContainText("1 item is planned for a draft place within");
  await expect(said).not.toContainText("Nothing is planned");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expectClean(page, seen);
});

test("a filter that is not complete says so at its box, and nothing is counted for it", async ({
  page,
  account,
}) => {
  test.setTimeout(BUDGET);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./reports");
  await expect(page.getByRole("heading", { name: "Totals", exact: true })).toBeVisible();
  const box = page.getByLabel("Filter", { exact: true });
  for (const half of ["site:like", "site:"]) {
    await box.fill(half);
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(/not complete/);
    // The figures on the page are still those of the view before it.
    expect(new URL(page.url()).searchParams.get("filter")).toBeNull();
  }
  // The filter of a list says it in the same way.
  await page.goto("./items");
  const grid = page.getByLabel("Filter", { exact: true });
  await grid.fill("site:like");
  await grid.press("Enter");
  await expect(grid).toHaveAccessibleDescription(/not complete/);
  await expectClean(page, seen);
});

test("the page of a contract, a purchase or a circuit has its link marked in the second row", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Example Leasing") });
  const contract = await make(request, headers, "/contracts", {
    number: `CON-M-${suffix}`,
    vendor_hid: vendor.hid,
  });
  const purchase = await make(request, headers, "/purchase-requests", {
    reference: `PR-M-${suffix}`,
  });
  const area = await make(request, headers, "/regions", { name: name("East") });
  const site = await make(request, headers, "/sites", {
    name: name("Site-1"),
    region_hid: area.hid,
  });
  const room = await make(request, headers, "/locations", { name: "Room 1", site_hid: site.hid });
  const circuit = await make(request, headers, "/circuits", {
    name: `CKT-M-${suffix}`,
    a_location_hid: room.hid,
    z_note: "The far side of the bridge",
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  for (const [path, row, link] of [
    [`contracts/${contract.hid}`, "Contracts", "Contracts"],
    ["contracts", "Contracts", "Contracts"],
    ["contracts/renewals", "Contracts", "Renewals"],
    [`purchases/${purchase.hid}`, "Purchases", "Requests"],
    ["purchases", "Purchases", "Requests"],
    ["purchases/lines", "Purchases", "Lines, and what is still to come"],
    [`circuits/${circuit.hid}`, "Circuits", "Circuits"],
    ["circuits", "Circuits", "Circuits"],
  ] as const) {
    await page.goto(`./${path}`);
    // The one link of the open page, and no other beside it.
    await expect.soft(marked(page, row), path).toHaveText([link]);
  }
  await expectClean(page, seen);
});

test("a wrong number in Try is said at its box, with what the box takes, and the box has the focus", async ({
  page,
  account,
}) => {
  test.setTimeout(BUDGET);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./capacity");
  const panel = page.getByRole("region", { name: "Try", exact: true });
  const box = panel.getByLabel("Support weight one engineer carries");
  await box.fill("abc");
  await panel.getByRole("button", { name: "Try", exact: true }).click();
  await expect(panel.locator('[aria-invalid="true"]')).toHaveCount(1);
  await expect(box).toHaveAccessibleDescription(/a number above 0/i);
  await expect(box).toBeFocused();
  await expectClean(page, seen, ["422 POST"]);
});

test("a filter that the server refuses says so once, at its box, and the lists stay", async ({
  page,
  account,
}) => {
  test.setTimeout(BUDGET);
  const seen = await watch(page.context());
  await signIn(page, account);
  const wrong = "colour:eq:red";
  for (const [path, list, label] of [
    ["contracts/renewals", page.getByRole("heading", { name: "The lists" }), "Filter"],
    ["reports/scoreboard", page.getByTestId("score-operators"), "Filter"],
    ["reports?by=vendor", page.getByTestId("summary-rows"), "Filter"],
    ["reports/management", page.getByTestId("management-rows"), "Filter"],
    ["reports/coverage", page.getByTestId("coverage-totals"), "Filter"],
    ["reports/end-of-life", page.getByTestId("eol-dates"), "Filter"],
    ["reports/circuit-costs", page.getByTestId("circuit-costs-rows"), "Filter"],
    ["geography", page.getByTestId("geography-tree"), "Count the items that match"],
  ] as const) {
    await page.goto(`./${path}`);
    await expect(list, path).toBeVisible();
    const box = page.getByLabel(label, { exact: true });
    const refused = page.waitForResponse((one) => one.status() === 422);
    await box.fill(wrong);
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await refused;
    await expect.soft(box, path).toHaveAttribute("aria-invalid", "true");
    await expect.soft(box, path).toHaveAccessibleDescription(/colour/);
    await expect.soft(box, path).toBeFocused();
    // Said once: at the box, and in no message of its own.
    await expect.soft(page.getByRole("main").getByText(/colour/), path).toHaveCount(1);
    await expect.soft(page.getByRole("main").locator(".alert-error"), path).toHaveCount(0);
    await expect.soft(list, path).toBeVisible();
  }
  // What stays is of the view before, and so is where it leads.
  await page.goto("./contracts/renewals?drafts=1");
  const count = page.getByTestId("renewals-count-lapsed").getByRole("link");
  await expect(count).toBeVisible();
  const refused = page.waitForResponse((one) => one.status() === 422);
  await page.getByLabel("Filter", { exact: true }).fill(wrong);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await refused;
  await expect(page).toHaveURL(/filter=colour/);
  await expect(count).toHaveAttribute("href", /drafts=1/);
  await expect(count).not.toHaveAttribute("href", /colour/);
  await Promise.all(seen.pending);
  const refusals = seen.failures.filter((one) => one.startsWith("422 GET"));
  await expectClean(
    page,
    seen,
    refusals.map(() => "422 GET"),
  );
});

test("the form that changes a registration names the record that it changes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const system = await make(request, headers, "/external-systems", {
    name: name("NetWatch"),
    integration: "registered",
  });
  const item = await make(request, headers, "/items", { hostname: `sw1-${suffix}` });
  await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    external_id: "4711",
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./systems/${system.hid}`);
  const row = gridRow(page, "grid-system-registrations", `sw1-${suffix}`);
  await row.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Change registration" }).click();
  await expect(page.getByTestId("change-registration").getByRole("heading")).toHaveText(
    `The registration of sw1-${suffix} with ${name("NetWatch")}`,
  );
  await expectClean(page, seen);
});

test("the two hints under Successor are two sentences", async ({ page, account }) => {
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./catalog");
  await page.getByRole("button", { name: "New catalog entry" }).click();
  const form = region(page, "New catalog entry");
  await expect(form.getByLabel("Successor")).toHaveAccessibleDescription(
    /The model that replaces this one\. Type part of its PID/,
  );
  await expectClean(page, seen);
});

test("Remove looks the same for each member of a group, and the one that takes the last role asks first", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const group = await make(request, headers, "/user-groups", { name: name("Team") });
  await make(request, headers, "/role-grants", { group_hid: group.hid, role: "viewer" });
  const only = await createAccount(request, `e2e-${suffix}-only`, null, undefined, [group.hid]);
  const both = await createAccount(request, `e2e-${suffix}-both`, "viewer", undefined, [group.hid]);
  madeAccounts.push(only.hid, both.hid);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./admin/groups/${group.hid}`);
  const members = region(page, "Members");
  const looks: string[] = [];
  for (const one of [only, both]) {
    const button = members.getByRole("button", { name: `Remove ${one.username}` });
    await expect(button).toBeVisible();
    looks.push(
      await button.evaluate((drawn) => {
        const style = getComputedStyle(drawn);
        return [style.color, style.backgroundColor, style.borderColor].join(" ");
      }),
    );
  }
  expect(looks[0]).toBe(looks[1]);
  // The dialog says why this one asks.
  await members.getByRole("button", { name: `Remove ${only.username}` }).click();
  await expect(page.getByRole("dialog").getByTestId("no-role-left")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expectClean(page, seen);
});
