// The browser scenarios of the coverage of a contract in release 0.6.1, for what only
// unit tests held before, and the contracts that still count an item out of service:
//
//   D-141  Coverage made by mistake is removed outright, several at once. A coverage that
//          was ended because its item left is marked until the vendor has been told, which
//          is said for several at once and clears the mark; one whose item was brought
//          back is opened again.
//   D-162  The contracts that still count an item out of service are a field of the item
//          list: the column Still counted under of the coverage report's list for the
//          vendor is the server's, filtered and sorted by it, in the item grid's column
//          chooser too, and said on the page of the item.
//   P-404  An end before the contract's first day in force is refused at its box by each
//          form that gives a coverage an end, and nothing is sent. The form End coverage on
//          an item's page keeps the day typed while its contract is read. An end left as it
//          is, is sent.
//
// It keeps to the rules of support.ts: an account and names of its own, and every report
// and grid filtered down to this file's records before anything is counted.

import { expect, type Locator, type Page } from "@playwright/test";
import { answer, answers, importFile, listed, queried } from "./answers";
import {
  chooseColumns,
  gridRow,
  type NewContract,
  pickContract,
  ROOM,
  resetGrid,
} from "./contractSteps";
import { make, session } from "./referenceSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const random = mark("x").slice(2);
const suffix = mark("coverage", random);
const upper = random.toUpperCase();
const year = new Date().getFullYear();

const vendor = `Example Networks ${suffix}`;
const pid = `EN-9500-48Y-${suffix}`;
const prefix = `site6-sw-${suffix}`;
const own = `hostname:prefix:${prefix}`;
// The first two leave service, the third leaves and comes back, the last two were mistakes.
const switches = [1, 2, 3, 4, 5].map((place) => `${prefix}-0${place}`);
const [left1, left2, back, mistake1, mistake2] = switches as [
  string,
  string,
  string,
  string,
  string,
];
const number = `CON-${suffix}-1`;
const ends = `${year + 2}-12-31`;
const coverage = "grid-contract-coverage";

/** Select rows of the coverage of the contract on show, by the names of their items. */
async function selectCoverage(page: Page, ...names: string[]) {
  for (const [at, name] of names.entries()) {
    await gridRow(page, coverage, name)
      .locator('[col-id="item.serial_number"]')
      .click(at === 0 ? {} : { modifiers: ["ControlOrMeta"] });
  }
  await expect(page.getByTestId("grid-selected")).toContainText(`${names.length} selected`);
}

// P-309: each answer of the server is waited for before what the page shows of it is
// expected (answers.ts). The steps of contractSteps.ts and structure.ts that read a page
// are taken here in that way: an item's page, a contract's, a new contract.
const ITEM = /\/api\/v1\/items\/[^/]+$/;
const CONTRACT = /\/api\/v1\/contracts\/[^/]+$/;
const CONTRACT_COVERAGE = /\/api\/v1\/contracts\/[^/]+\/coverage$/;

/**
 * The answers an item's page reads: the item, and its coverage. They are read again
 * when the item changes.
 */
function itemRead(page: Page): Promise<unknown> {
  return Promise.all([answer(page, "GET", ITEM), answer(page, "GET", "/contract-coverage")]);
}

/**
 * The answers a contract's page reads: the contract, and the coverage in its grid. They
 * are read again when a coverage changes.
 */
function contractRead(page: Page): Promise<unknown> {
  return Promise.all([answer(page, "GET", CONTRACT), answer(page, "GET", CONTRACT_COVERAGE)]);
}

/**
 * Open an item from the grid, by its hostname, once the server has answered with it. The
 * link asks for minor items too, as the links of the app do.
 */
async function openItem(page: Page, hostname: string) {
  await page.goto(`./items?filter=${encodeURIComponent(`hostname:eq:${hostname}`)}&minor=1`);
  const read = itemRead(page);
  await page.getByTestId("grid-items").getByRole("link", { name: hostname, exact: true }).click();
  await read;
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
}

/** Open a contract from the grid of contracts, by its number, once it is read. */
async function openContract(page: Page, number: string) {
  await page.goto(`./contracts?filter=${encodeURIComponent(`number:eq:${number}`)}`);
  const read = contractRead(page);
  await page.getByTestId("grid-contracts").getByRole("link", { name: number, exact: true }).click();
  await read;
  await expect(page.getByRole("heading", { level: 1, name: number })).toBeVisible();
}

/** Make a contract that stands by itself, on the page of contracts, and open it. */
async function newContract(page: Page, contract: NewContract) {
  await page.goto("./contracts");
  await page.getByRole("button", { name: "New contract" }).click();
  const form = region(page, "New contract");
  await form.getByLabel("Number (required)").fill(contract.number);
  await form.getByLabel("Vendor", { exact: true }).selectOption({ label: contract.vendor });
  if (contract.starts) await form.getByLabel("Starts on").fill(contract.starts);
  if (contract.ends) await form.getByLabel("Ends on").fill(contract.ends);
  const made = answer(page, "POST", "/contracts");
  const read = contractRead(page);
  await form.getByRole("button", { name: "Create contract" }).click();
  expect((await made).status(), "the contract is made").toBe(201);
  await read;
  await expect(page.getByRole("heading", { level: 1, name: contract.number })).toBeVisible();
}

/** Retire the item on show, once the server has answered, and read it again. */
async function retire(page: Page) {
  const retired = answer(page, "POST", /\/api\/v1\/items\/[^/]+\/retire$/);
  const read = itemRead(page);
  await page.getByRole("button", { name: "Retire item" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Retire item" }).click();
  expect((await retired).status(), "the item is retired").toBe(200);
  await read;
  await expect(page.getByText("Item retired.")).toBeVisible();
}

/**
 * Press the button that settles the coverages chosen, one request for each, and wait for
 * the last, and for the contract and its coverage read again.
 */
async function settleCoverage(
  page: Page,
  button: Locator,
  rows: number,
  method: "DELETE" | "PATCH",
) {
  const done = answers(page, rows, method, /\/api\/v1\/contracts\/[^/]+\/coverage\/[^/]+$/);
  const read = contractRead(page);
  await button.click();
  await done;
  await read;
}

/** The coverage of the item on show under this file's contract. */
function itsCoverage(page: Page) {
  return page.getByTestId("item-coverage").locator(`tr[data-contract="${number}"]`);
}

test("five switches are put under one contract from the item grid", async ({ page, account }) => {
  test.setTimeout(180_000);
  const seen = await watch(page.context());
  await signIn(page, account);
  await importFile(page, "vendors", `vendors-${suffix}.csv`, ["name"], [[vendor]]);
  await importFile(
    page,
    "catalog_entries",
    `catalog-entries-${suffix}.csv`,
    ["vendor", "pid", "model_name", "type"],
    [[vendor, pid, "Example 9500 48-port", "switch"]],
  );
  await importFile(
    page,
    "items",
    `items-${suffix}.csv`,
    ["vendor", "pid", "serial_number", "hostname", "lifecycle_state"],
    switches.map((name, at) => [vendor, pid, `ENC${upper}0${at + 1}`, name, "Prod"]),
  );
  await newContract(page, { number, vendor, starts: `${year - 1}-01-01`, ends });

  const listedItems = queried(page, "/items/query", prefix);
  await page.goto(`./items?filter=${encodeURIComponent(own)}`);
  await listedItems;
  await expect(page.getByTestId("grid-total")).toHaveText("5 items");
  await page.getByRole("button", { name: "Select all that match" }).click();
  await page.getByRole("button", { name: "Cover with a contract" }).click();
  const cover = page.getByTestId("cover-items");
  await expect(cover.getByRole("heading", { name: "Cover 5 items with a contract" })).toBeVisible();
  await pickContract(cover, number);
  const covered = answer(page, "POST", CONTRACT_COVERAGE);
  await cover.getByRole("button", { name: "Cover 5 items" }).click();
  expect((await covered).status(), "the items are covered").toBe(201);
  await expect(
    page.getByText(`5 items are now under ${number}. Nothing was written to any of them.`),
  ).toBeVisible();
  await expectClean(page, seen);
});

test("D-141: two coverages made by mistake are removed at once", async ({ page, account }) => {
  test.setTimeout(180_000);
  const seen = await watch(page.context());
  await signIn(page, account);

  await openContract(page, number);
  await expect(page.getByTestId("grid-total")).toHaveText("5 coverages");
  await selectCoverage(page, mistake1, mistake2);
  await page.getByRole("button", { name: "Remove coverage" }).click();
  const settle = page.getByTestId("settle-coverage");
  await expect(settle.getByRole("heading", { name: "Remove 2 coverages" })).toBeVisible();
  await expect(settle).toContainText(mistake1);
  await expect(settle).toContainText(mistake2);
  await settleCoverage(
    page,
    settle.getByRole("button", { name: "Remove 2 coverages" }),
    2,
    "DELETE",
  );
  await expect(
    page.getByText("2 coverages removed. The audit trail keeps what they were."),
  ).toBeVisible();
  await expect(page.getByTestId("grid-total")).toHaveText("3 coverages");
  await expect(page.getByTestId("covered-items")).toHaveText("3 items");

  // Removed outright: the switch was never under the contract, as far as it shows.
  await openItem(page, mistake1);
  await expect(region(page, "Coverage")).toContainText("Never under a contract.");
  await expectClean(page, seen);
});

test("D-141, D-162: two switches leave service, are counted under the contract, and the vendor is told at once", async ({
  page,
  account,
}) => {
  test.setTimeout(240_000);
  const seen = await watch(page.context());
  await signIn(page, account);

  // Retired, each has its coverage ended that day and marked, and says that the contract
  // still counts it.
  // Where each is, for once it is retired: the grid leaves it out until asked.
  const pages: string[] = [];
  for (const name of [left1, left2]) {
    await openItem(page, name);
    pages.push(page.url());
    await retire(page);
    await expect(itsCoverage(page)).toHaveAttribute("data-left-service", "true");
    const counted = page.getByTestId("item-counted-under");
    await expect(counted.locator(`[data-contract="${number}"]`)).toBeVisible();
    await expect(counted).toContainText("the list to send the vendor");
  }

  // The list for the vendor in the coverage report: the column is the server's field.
  const report = listed(page, "/reports/coverage", prefix);
  const section = queried(page, "/items/query", prefix);
  await page.goto(
    `./reports/coverage?${new URLSearchParams({ filter: own, section: "out_of_service" }).toString()}`,
  );
  await Promise.all([report, section]);
  await expect(page.getByTestId("count-out_of_service")).toHaveAttribute("data-count", "2");
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  const list = "grid-coverage-out_of_service";
  for (const name of [left1, left2]) {
    await expect(
      gridRow(page, list, name).locator('[col-id="out_of_service_contract.number"]'),
    ).toHaveText(number);
  }
  // The column is the field of the item list, under the header the page gave its own.
  const header = page
    .getByTestId(list)
    .locator('.ag-header-cell[col-id="out_of_service_contract.number"]');
  await expect(header).toContainText("Still counted under");

  // The item grid finds them by the contract that still counts them, and the column is in
  // its chooser.
  const stillCounted = () => queried(page, "/items/query", number);
  const found = stillCounted();
  await page.goto(
    `./items?filter=${encodeURIComponent(`out_of_service_contract.number:eq:${number}`)}&archived=1`,
  );
  await found;
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  await chooseColumns(page, ["Still counted under"], ROOM);
  await expect(
    gridRow(page, "grid-items", left1).locator('[col-id="out_of_service_contract.number"]'),
  ).toHaveText(number);
  // Sorted by it on the server: the header sorts, and both rows stay.
  const sorted = stillCounted();
  await page
    .getByTestId("grid-items")
    .locator('.ag-header-cell[col-id="out_of_service_contract.number"] .ag-header-cell-label')
    .click();
  await sorted;
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  await resetGrid(page);

  // The vendor is told of both, at once, from the page of the contract.
  await openContract(page, number);
  await expect(gridRow(page, coverage, left1).locator('[col-id="left_service"]')).toHaveText(
    "Ended: it left service",
  );
  await selectCoverage(page, left1, left2);
  await page.getByRole("button", { name: "Vendor told (2)" }).click();
  const settle = page.getByTestId("settle-coverage");
  await expect(settle.getByRole("heading", { name: "Vendor told: 2 items" })).toBeVisible();
  await settleCoverage(
    page,
    settle.getByRole("button", { name: "Vendor told", exact: true }),
    2,
    "PATCH",
  );
  await expect(page.getByText("Vendor told of 2 items that left service.")).toBeVisible();
  for (const name of [left1, left2]) {
    await expect(gridRow(page, coverage, name).locator('[col-id="left_service"]')).toHaveText("");
  }

  // The contract counts them no longer: the list for the vendor is empty, and the
  // switch says nothing of it.
  const again = listed(page, "/reports/coverage", prefix);
  await page.goto(`./reports/coverage?filter=${encodeURIComponent(own)}`);
  await again;
  await expect(page.getByTestId("count-out_of_service")).toHaveAttribute("data-count", "0");
  const read = itemRead(page);
  await page.goto(pages[0] ?? "");
  await read;
  await expect(page.getByRole("heading", { level: 1, name: left1 })).toBeVisible();
  await expect(itsCoverage(page)).toHaveAttribute("data-left-service", "false");
  await expect(page.getByTestId("item-counted-under")).toHaveCount(0);

  await expectClean(page, seen);
});

test("D-141: a switch that left and came back has its coverage opened again", async ({
  page,
  account,
}) => {
  test.setTimeout(180_000);
  const seen = await watch(page.context());
  await signIn(page, account);

  await openItem(page, back);
  await expect(page.getByTestId("item-covered-until")).toHaveText(ends);
  await retire(page);
  await expect(itsCoverage(page)).toHaveAttribute("data-left-service", "true");
  // While it is retired its coverage is not opened again: it has not come back.
  await expect(
    itsCoverage(page).getByRole("button", { name: `Reopen the coverage under ${number}` }),
  ).toHaveCount(0);

  // Brought back once the server has answered, and the item read again.
  const brought = answer(page, "PATCH", ITEM);
  const readBack = itemRead(page);
  await region(page, "Retired").getByRole("button", { name: "Bring back as active" }).click();
  expect((await brought).status(), "the item is brought back").toBe(200);
  await readBack;
  await expect(page.getByText("Item brought back.")).toBeVisible();
  // Back in service, it is on no list of what has left, and its coverage stays ended
  // until a person opens it again.
  await expect(page.getByTestId("item-counted-under")).toHaveCount(0);
  await expect(itsCoverage(page)).toHaveAttribute("data-left-service", "true");
  const opened = answer(page, "PATCH", /\/api\/v1\/contracts\/[^/]+\/coverage\/[^/]+$/);
  const readAgain = itemRead(page);
  await itsCoverage(page)
    .getByRole("button", { name: `Reopen the coverage under ${number}` })
    .click();
  expect((await opened).status(), "the coverage is opened again").toBe(200);
  await readAgain;
  await expect(
    page.getByText(`Coverage of ${back} under ${number} reopened, with the contract's period.`),
  ).toBeVisible();
  await expect(itsCoverage(page)).toHaveAttribute("data-left-service", "false");
  await expect(itsCoverage(page)).toHaveAttribute("data-in-force", "true");
  await expect(itsCoverage(page)).toContainText(ends);
  await expect(page.getByTestId("item-covered")).toHaveAttribute("data-covered", "true");
  await expect(page.getByTestId("item-covered-until")).toHaveText(ends);

  await expectClean(page, seen);
});

test("P-404: an end before the contract's first day is refused at its box, and nothing is sent", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const maker = await make(request, headers, "/vendors", { name: `Example Early ${suffix}` });
  // The first day in force is the agreement's: the contract has none of its own.
  const agreement = await make(request, headers, "/agreements", {
    name: `Example Agreement ${suffix}`,
    vendor_hid: maker.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const dated = `CON-${suffix}-E1`;
  const open = `CON-${suffix}-E2`;
  const contract = await make(request, headers, "/contracts", {
    number: dated,
    agreement_hid: agreement.hid,
  });
  await make(request, headers, "/contracts", { number: open, vendor_hid: maker.hid });
  const later = `CON-${suffix}-E3`;
  const coming = await make(request, headers, "/contracts", {
    number: later,
    vendor_hid: maker.hid,
    starts_on: "2099-01-01",
  });
  const host = `early-${suffix}`;
  const item = await make(request, headers, "/items", { hostname: host });
  await make(request, headers, `/contracts/${coming.hid}/coverage`, {
    items: [{ item_hid: item.hid, ends_on: "2098-06-30" }],
  });
  const seen = await watch(page.context());
  const sent: string[] = [];
  page.on("request", (one) => {
    if (one.method() !== "GET" && one.url().includes("/coverage")) sent.push(one.method());
  });
  await signIn(page, account);
  const said = "The contract starts on 2026-01-01. Give that day or a later one.";

  // From the item: the words go with the end, and with the contract.
  await page.goto(`./items/${item.hid}`);
  await page.getByRole("button", { name: "Cover with a contract" }).click();
  const cover = page.getByTestId("cover-items");
  const until = cover.getByLabel("Covered until");
  const press = cover.getByRole("button", { name: `Cover ${host}` });
  await pickContract(cover, dated);
  await until.fill("2025-12-31");
  await expect(cover.getByText(said)).toHaveCount(0);
  await press.click();
  await expect(until).toHaveAccessibleDescription(said);
  await expect(until).toBeFocused();
  await until.fill("");
  await expect(cover.getByText(said)).toHaveCount(0);
  await until.fill("2025-11-30");
  await press.click();
  await expect(until).toHaveAccessibleDescription(said);
  await pickContract(cover, open);
  await expect(cover.getByText(said)).toHaveCount(0);
  expect(sent).toEqual([]);
  // A contract with no first day refuses nothing.
  await press.click();
  await expect(page.getByText(`1 item is now under ${open}.`)).toBeVisible();
  expect(sent).toEqual(["POST"]);

  // From the contract: Add items.
  await page.goto(`./contracts/${contract.hid}`);
  await page.getByRole("button", { name: "Add items" }).click();
  const adding = page.getByTestId("add-coverage");
  await adding.getByLabel("Add an item", { exact: true }).fill(host);
  await adding
    .getByRole("list", { name: "Items that match" })
    .getByRole("button", { name: new RegExp(`^${host}( |$)`) })
    .click();
  // Its own start is in an earlier term, as a renewal leaves it.
  await adding.getByLabel("Covered from").fill("2025-01-01");
  await adding.getByLabel("Covered until").fill("2025-12-31");
  await adding.getByRole("button", { name: "Cover 1 item" }).click();
  await expect(adding.getByLabel("Covered until")).toHaveAccessibleDescription(said);
  expect(sent).toEqual(["POST"]);
  await adding.getByLabel("Covered until").fill("");
  await adding.getByRole("button", { name: "Cover 1 item" }).click();
  await expect(page.getByText(`1 item was put under ${dated}.`)).toBeVisible();

  // End coverage, on the contract's page and on the item's.
  const ending = page.getByTestId("end-coverage");
  const last = ending.getByLabel("Last day (required)");
  const end = ending.getByRole("button", { name: "End coverage" });
  await gridRow(page, coverage, host).locator('[col-id="item.serial_number"]').click();
  await page.getByRole("button", { name: "End coverage" }).click();
  await last.fill("2025-12-31");
  await end.click();
  await expect(last).toHaveAccessibleDescription(said);
  // A busy server does not answer the read of the contract: the form opens all the same,
  // and keeps the day typed while the contract is asked for again.
  const read = `**/api/v1/contracts/${contract.hid}`;
  await page.route(read, (route) =>
    route.fulfill({
      status: 503,
      headers: { "Retry-After": "5", "Content-Type": "application/problem+json" },
      body: JSON.stringify({
        type: "about:blank",
        title: "Busy",
        status: 503,
        detail: "server busy. Try again in 5 seconds",
        errors: [],
        busy: { health: "busy", because: ["response_ms"], refusing: "reads", retry_after: 5 },
      }),
    }),
  );
  await page.goto(`./items/${item.hid}`);
  await page.getByRole("button", { name: `End the coverage under ${dated}` }).click();
  await last.fill("2025-12-31");
  await expect(end).toBeEnabled();
  await page.unroute(read);
  const reading = await hold(page, "GET", read);
  await page.getByTestId("item-facts").getByRole("button", { name: "Try again" }).click();
  await expect(end).toBeDisabled();
  await expect(last).toHaveValue("2025-12-31");
  reading();
  await end.click();
  await expect(last).toHaveAccessibleDescription(said);
  expect(sent).toEqual(["POST", "POST"]);
  await last.fill("2026-01-01");
  await end.click();
  await expect(page.getByText("1 coverage ended on 2026-01-01. Nothing removed.")).toBeVisible();
  expect(sent).toEqual(["POST", "POST", "PATCH"]);

  // An end that is before the first day already is left as it is; another is refused.
  await page.getByRole("button", { name: `End the coverage under ${later}` }).click();
  await last.fill("2098-06-29");
  await end.click();
  await expect(last).toHaveAccessibleDescription(
    "The contract starts on 2099-01-01. Give that day or a later one.",
  );
  expect(sent).toEqual(["POST", "POST", "PATCH"]);
  await last.fill("2098-06-30");
  await end.click();
  await expect(page.getByText("1 coverage ended on 2098-06-30. Nothing removed.")).toBeVisible();
  expect(sent).toEqual(["POST", "POST", "PATCH", "PATCH"]);
  // The page's facts and the form each read the contract.
  await expectClean(page, seen, ["503 GET", "503 GET"]);
});
