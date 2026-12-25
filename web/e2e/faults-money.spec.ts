// Faults on the pages of agreements, contracts, purchases, renewals, capacity, circuits and
// the reports, each with the scenario that holds its mend (P-397). Every record is made
// through the API, under this file's mark, and nothing here writes a setting, a choice or a
// capacity line, so the file runs beside the others.

import { readFileSync } from "node:fs";
import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { chooseColumns, gridRow, openContract } from "./contractSteps";
import { expectKeyboardOn, open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { expectClean, mark, signIn, test, watch } from "./support";

test.use({ viewport: { width: 1280, height: 900 } });

const BUDGET = 120_000;
const suffix = mark("faults-money");
const name = (one: string) => `${one} ${suffix}`;

/** Every refusal of a read that a scenario made on purpose, as `expectClean` takes them. */
async function refusedReads(seen: Awaited<ReturnType<typeof watch>>, status = "422 GET") {
  await Promise.all(seen.pending);
  return seen.failures.filter((one) => one.startsWith(status)).map(() => status);
}

/** What the box of a list says of its filter, and that nothing else on the page says it. */
async function saysOnce(page: Page, wrong: RegExp) {
  const box = page.getByLabel("Filter", { exact: true });
  await expect(box).toHaveAttribute("aria-invalid", "true");
  await expect(box).toHaveAccessibleDescription(wrong);
  await expect(page.getByRole("main").getByText(wrong)).toHaveCount(1);
  await expect(page.getByRole("main").locator(".alert-error")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
}

test("a list says a filter that the server refuses at its box, and goes back to the filter before it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  // The third is outside the filter, so that the count says when the filter has been answered.
  for (const one of ["Example Cables", "Example Racks", "Other"]) {
    await make(request, headers, "/vendors", { name: name(one) });
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./vendors");
  const box = page.getByLabel("Filter", { exact: true });
  const total = page.getByTestId("grid-total");
  const good = `name:prefix:Example name:contains:${suffix}`;
  await box.fill(good);
  await box.press("Enter");
  await expect(total).toHaveText("2 vendors");

  // The text stays in the box to be mended, and the rows are those of the filter before it.
  const wrong = `${good} colour:eq:red`;
  await box.fill(wrong);
  await box.press("Enter");
  await saysOnce(page, /colour is not a field/);
  await expect(box).toHaveValue(wrong);
  await expect(box).toBeFocused();
  await expect(total).toHaveText("2 vendors");
  await expect(page.getByTestId("grid-vendors").getByText(name("Example Racks"))).toBeVisible();

  // What the list is remembered by is what it shows, and not what was refused.
  await page.reload();
  await expect(total).toHaveText("2 vendors");
  await expect(box).toHaveValue(good);
  await expect(box).not.toHaveAttribute("aria-invalid", "true");

  // A link has no filter before it: no row is asked for until the box holds another.
  await page.goto(`./vendors?filter=${encodeURIComponent("colour:eq:red")}`);
  await saysOnce(page, /colour is not a field/);
  await expect(total).toHaveText("No vendors shown: the filter in force cannot be read");
  await box.fill(good);
  await box.press("Enter");
  await expect(total).toHaveText("2 vendors");
  await expect(box).not.toHaveAttribute("aria-invalid", "true");
  await expectClean(page, seen, await refusedReads(seen));
});

test("the answer for a column's filter that comes after that of the next one does not change the count", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const mine = `Late ${suffix}`;
  for (const [one, review_status] of [
    ["One", "reviewed"],
    ["Two", "reviewed"],
    ["Three", "unreviewed"],
  ]) {
    await make(request, headers, "/vendors", { name: `${mine} ${one}`, review_status });
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./vendors?filter=${encodeURIComponent(`name:prefix:${mine}`)}`);
  const total = page.getByTestId("grid-total");
  await expect(total).toHaveText("3 vendors");

  /** Show the vendors of one review status alone, by the filter of the column. */
  const only = async (shown: string, other: string) => {
    const grid = page.getByTestId("grid-vendors");
    await grid.locator('[role="columnheader"][col-id="review_status"]').focus();
    await page.keyboard.press("Control+Enter");
    const group = page.getByRole("group", { name: "Show rows where Review is" });
    await group.getByLabel(shown, { exact: true }).check();
    await group.getByLabel(other, { exact: true }).uncheck();
    await page.locator(".ag-popup").getByRole("button", { name: "Apply" }).click();
  };
  // The answer for the first is held until that for the second is on the page.
  let release = () => {};
  const held = new Promise<void>((go) => (release = go));
  const asked = (status: string) => (url: URL) =>
    url.pathname.endsWith("/api/v1/vendors") && url.search.includes(`%22${status}%22`);
  await page.route(asked("reviewed"), async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const first = page.waitForRequest((sent) => asked("reviewed")(new URL(sent.url())));
  await only("Reviewed", "Unreviewed");
  await first;
  const late = page.waitForResponse((read) => asked("reviewed")(new URL(read.url())));
  await only("Unreviewed", "Reviewed");
  await expect(total).toHaveText("1 vendor");
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn))));
  await expect(total).toHaveText("1 vendor");
  await expect(page.getByTestId("grid-vendors").getByText(`${mine} Three`)).toBeVisible();
  await expectClean(page, seen);
});

interface Covered {
  number: string;
  /** The path in the API of the coverage of an item, by the name it was made for. */
  path: (host: string) => string;
}

/** A contract that covers one item of each name, by the API. */
async function covering(
  request: APIRequestContext,
  headers: Headers,
  part: string,
  hosts: readonly string[],
): Promise<Covered> {
  const vendor = await make(request, headers, "/vendors", { name: name(`Example ${part}`) });
  const number = `CON-${part}-${suffix}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const made = new Map<string, string>();
  for (const host of hosts) {
    const item = await make(request, headers, "/items", { hostname: `${host}-${suffix}` });
    made.set(item.hid, host);
  }
  const items = [...made.keys()].map((hid) => ({ item_hid: hid }));
  const base = `/contracts/${contract.hid}/coverage`;
  await make(request, headers, base, { items });
  const read = await request.get(`./api/v1${base}`, { headers });
  const rows = (await read.json()) as { items: Array<{ hid: string; item_hid: string }> };
  const path = (host: string) => {
    const row = rows.items.find((one) => made.get(one.item_hid) === host);
    return `./api/v1${base}/${row?.hid}`;
  };
  return { number, path };
}

/** Select every row of the coverage of the contract on show. */
async function selectAll(page: Page, count: number) {
  const noun = count === 1 ? "coverage" : "coverages";
  await expect(page.getByTestId("grid-total")).toHaveText(`${count} ${noun}`);
  await page.getByTestId("grid-tick-all").click();
  await expect(page.getByTestId("grid-selected")).toContainText(`${count} selected`);
}

test("several coverages are ended, or removed, past one that someone else removed or changed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const hosts = ["sw1", "sw2", "sw3", "sw4", "sw5"];
  const { number, path } = await covering(request, headers, "S", hosts);
  const seen = await watch(page.context());
  await signIn(page, account);
  await openContract(page, number);
  await selectAll(page, 5);
  await page.getByRole("button", { name: "End coverage (5)" }).click();
  // Meanwhile somebody else removes the first and changes the second.
  expect((await request.delete(path("sw1"), { headers })).status()).toBe(204);
  const changed = await request.patch(path("sw2"), {
    headers,
    data: { row_version: 1, ends_on: "2030-06-30" },
  });
  expect(changed.status()).toBe(200);
  const form = page.getByTestId("end-coverage");
  await form.getByLabel("Last day (required)").fill("2031-12-31");
  await form.getByRole("button", { name: "End 5 coverages" }).click();
  await expect(page.getByText("3 coverages ended on 2031-12-31. Nothing removed.")).toBeVisible();
  const missed = page.getByTestId("coverage-missed");
  await expect(missed).toHaveText(
    `Not saved: someone else removed sw1-${suffix}. Not saved: someone else changed sw2-${suffix} first.`,
  );
  await expect(missed).toHaveClass(/alert-warn/);
  await expect(form).toHaveCount(0);
  const rows = "grid-contract-coverage";
  for (const [host, end] of [
    ["sw2", "2030-06-30"],
    ["sw3", "2031-12-31"],
    ["sw5", "2031-12-31"],
  ] as const) {
    await expect(gridRow(page, rows, `${host}-${suffix}`)).toContainText(end);
  }

  // Removed: one that is gone already is as it was asked to be, and the rest go too.
  await selectAll(page, 4);
  await page.getByRole("button", { name: "Remove coverage (4)" }).click();
  expect((await request.delete(path("sw3"), { headers })).status()).toBe(204);
  await page
    .getByTestId("settle-coverage")
    .getByRole("button", { name: "Remove 4 coverages" })
    .click();
  await expect(
    page.getByText(
      `3 coverages removed. The audit trail keeps what they were. Already removed: sw3-${suffix}.`,
    ),
  ).toBeVisible();
  await expect(missed).toHaveCount(0);
  await expect(page.getByTestId("grid-total")).toHaveText("No coverages");
  await expectClean(page, seen, ["404 PATCH", "409 PATCH", "404 DELETE"]);
});

test("the days of a report are the reader's or the setting's, and each is called what it is", async ({
  page,
  account,
}) => {
  test.setTimeout(BUDGET);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./contracts/renewals?days=31");
  await expect(page.getByTestId("renewals-as-of")).toContainText(
    "Ending soon is within 31 days, as asked.",
  );
  const days = page.getByLabel("Ending within");
  await expect(days).toHaveAccessibleDescription(/the setting renewal_warning_days: \d+\./);
  await expect(days).not.toHaveAccessibleDescription(/renewal_warning_days: 31\./);

  // A link with days that are no number: the box says so, over the counts of the setting.
  for (const [path, label] of [
    ["contracts/renewals", "Ending within"],
    ["reports/coverage", "Cover that runs out within"],
    ["reports/end-of-life", "Approaching: within"],
  ] as const) {
    await page.goto(`./${path}?days=0`);
    await expect(page.getByLabel(label), path).toHaveAccessibleDescription(
      /A whole number of days, from 1 to 36,500\./,
    );
  }

  // The help of a filter has an example that the list takes.
  for (const [path, example] of [
    ["contracts/renewals", "vendor:eq:Cisco"],
    ["reports/circuit-costs", "circuit_type:eq:internet"],
  ] as const) {
    await page.goto(`./${path}`);
    const box = page.getByLabel("Filter", { exact: true });
    await box.fill("vendor:like");
    await box.press("Enter");
    await expect(box).toHaveAccessibleDescription(
      new RegExp(`'vendor:like' is not complete\\. The short form .* as in ${example}`),
    );
  }
  await expectClean(page, seen);
});

test("the reasons of the replacements are not said to be counting where no row is read", async ({
  page,
  account,
}) => {
  test.setTimeout(BUDGET);
  const seen = await watch(page.context());
  await signIn(page, account);
  for (const wrong of ["colour:eq:red", "reason:eq"]) {
    await page.goto(`./reports/replacements?filter=${encodeURIComponent(wrong)}`);
    const reasons = page.getByRole("region", { name: "By reason" });
    await expect(reasons).toContainText("Not counted.");
    await expect(reasons).not.toContainText("Counting");
  }
  await expectClean(page, seen, await refusedReads(seen));
});

test("a page of a list past its end shows the last page, and Back does not lead past the end again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const address = "2001:db8:397::7";
  for (const host of ["twice1", "twice2"]) {
    const item = await make(request, headers, "/items", { hostname: `${host}-${suffix}` });
    await make(request, headers, "/addresses", { item_hid: item.hid, address });
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./reports");
  // A link kept from when the list was longer: it said that no address is held twice.
  await page.goto("./reports/duplicates?offset=99950&drafts=1");
  const table = page.getByTestId("duplicates");
  await expect(table.locator("tr[data-address]")).not.toHaveCount(0);
  await expect(page).toHaveURL(/duplicates\?drafts=1$|offset=\d{1,3}\b/);
  await expect(page.getByText("No address is held more than once")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Pages of addresses" })).toContainText(
    /^(?:\d+–)?(\d+) of \1\D/,
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/reports$/);
  await expectClean(page, seen);
});

test("a contract removed from its agreement is counted, changed and renewed with it no more", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Example Licences") });
  const agreement = await make(request, headers, "/agreements", {
    name: name("Example Enterprise"),
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2027-12-31",
  });
  for (const [number, status] of [
    ["EX-1", "active"],
    ["EX-2", "renewal_pending"],
    ["EX-3", "renewal_pending"],
  ] as const) {
    await make(request, headers, "/contracts", {
      number: name(number),
      agreement_hid: agreement.hid,
      status,
    });
  }
  await signIn(page, account);
  await page.goto(`./agreements/${agreement.hid}`);
  const review = page.getByTestId("members-to-review");
  await review.getByLabel("Select every member to review").check();
  const update = page.getByTestId("update-selected").first();
  await expect(update).toHaveAttribute("data-count", "2");
  await page.getByRole("button", { name: "Renew", exact: true }).click();
  const form = page.getByTestId("renew-form");
  const kept = form.getByLabel(`What the renewal does with ${name("EX-1")}`);
  await kept.selectOption("ends");
  await expect(form.locator("tr[data-member]")).toHaveCount(3);

  // Removed from its row: it is no longer among those selected, nor on the form.
  await review
    .locator(`tr[data-contract="${name("EX-2")}"]`)
    .getByRole("button", { name: /^Remove/ })
    .click();
  await expect(page.getByText(`${name("EX-2")} removed from`)).toBeVisible();
  await expect(update).toHaveAttribute("data-count", "1");
  await expect(form.locator("tr[data-member]")).toHaveCount(2);
  await expect(kept).toHaveValue("ends");
  await form.getByRole("button", { name: "Renew the agreement" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(`${name("EX-1")} ends with this term.`)).toBeVisible();

  // A form that is cancelled leaves nothing chosen for the next one.
  await page.getByRole("button", { name: "Renew", exact: true }).click();
  const other = form.getByLabel(`What the renewal does with ${name("EX-3")}`);
  await other.selectOption("ends");
  await form.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Renew", exact: true }).click();
  await expect(other).toHaveValue("same");
});

test("the contracts of the worklist are exported with how long each is pending on show", async ({
  page,
  account,
  request,
}, testInfo) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Example Support") });
  await make(request, headers, "/contracts", {
    number: name("EX-PENDING"),
    vendor_hid: vendor.hid,
    status: "renewal_pending",
    starts_on: "2025-01-01",
    ends_on: "2025-12-31",
  });
  await signIn(page, account);
  const filter = encodeURIComponent(`number:prefix:EX-PENDING number:contains:${suffix}`);
  // An export has no column for the two that say how long a renewal is pending: it was
  // refused for them, and the worklist shows them from the start.
  const exported = async () => {
    await expect(page.getByTestId("grid-total")).toHaveText("1 contract");
    for (const shown of ["Pending for", "Overdue"]) {
      await expect(page.getByRole("columnheader", { name: shown }).first()).toBeVisible();
    }
    const saving = page.waitForEvent("download", { timeout: 15_000 });
    await page.getByRole("button", { name: /^Export CSV/ }).click();
    // Copied here first, as the browser may be elsewhere.
    const path = testInfo.outputPath("worklist.csv");
    await (await saving).saveAs(path);
    const [header, row] = readFileSync(path, "utf8").split(/\r?\n/);
    expect(header).toContain("number,vendor");
    expect(row).toContain(name("EX-PENDING"));
  };
  await page.goto(`./contracts/renewals?section=renewal_pending&filter=${filter}`);
  await exported();
  await page.goto(`./contracts?filter=${filter}`);
  await chooseColumns(page, ["Pending for", "Overdue"]);
  await exported();
});

test("a circuit that someone else took out of a group is named, and the others are taken out", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const region = await make(request, headers, "/regions", { name: name("Region") });
  const site = await make(request, headers, "/sites", {
    name: name("Site"),
    region_hid: region.hid,
  });
  const room = await make(request, headers, "/locations", {
    name: name("Room"),
    site_hid: site.hid,
  });
  const hids: string[] = [];
  for (const one of ["Line A", "Line B"]) {
    const circuit = await make(request, headers, "/circuits", {
      name: name(one),
      circuit_type: "internet",
      a_location_hid: room.hid,
      z_note: "The internet",
    });
    hids.push(circuit.hid);
  }
  const group = await make(request, headers, "/circuit-groups", {
    name: name("Example lines"),
    kind: "collection",
  });
  const members = `./api/v1/circuit-groups/${group.hid}/members`;
  await request.post(members, { headers, data: { circuit_hids: hids } });
  await signIn(page, account);
  await page.goto(`./circuit-groups/${group.hid}`);
  const grid = page.getByTestId("grid-circuit-group-circuits");
  for (const one of ["Line A", "Line B"]) {
    const row = grid.locator("[row-id]", { hasText: name(one) });
    await row.locator('[col-id="enterprise_circuit_id"]').click();
  }
  const listed: { items: { hid: string; circuit_hid: string }[] } = await (
    await request.get(members, { headers })
  ).json();
  const first = listed.items.find((one) => one.circuit_hid === hids[0]);
  await request.delete(`${members}/${first?.hid}`, { headers });
  await page.getByRole("button", { name: /^Remove from the group/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "removed from" })).toHaveText(
    `1 circuit removed from ${name("Example lines")}. Already removed: ${name("Line A")}.`,
  );
  await expect(page.getByTestId("group-circuits")).toHaveText("0");

  // The costs of a year say that they are of the circuits in view, where a filter keeps none.
  const filter = encodeURIComponent(`name:contains:nothing-${suffix}`);
  await page.goto(`./reports/circuit-costs?filter=${filter}`);
  await expect(page.getByTestId("circuit-costs-rows")).toContainText(
    "No circuit in view was in service in the year.",
  );
});

test("a count of the agreements on the worklist leads to the drafts it counted", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Example Drafts") });
  const agreement = await make(request, headers, "/agreements", {
    name: name("Example draft agreement"),
    vendor_hid: vendor.hid,
    status: "active",
    record_status: "draft",
    starts_on: "2025-01-01",
    ends_on: "2025-12-31",
  });
  await make(request, headers, "/contracts", {
    number: name("EX-DRAFT"),
    vendor_hid: vendor.hid,
    agreement_hid: agreement.hid,
    record_status: "draft",
  });
  await signIn(page, account);
  const filter = encodeURIComponent(`number:contains:${suffix} number:prefix:EX-DRAFT`);
  await page.goto(`./contracts/renewals?drafts=1&filter=${filter}`);
  const lapsed = page.getByTestId("renewal-agreements").locator('tr[data-section="lapsed"]');
  await expect(lapsed).toHaveAttribute("data-count", "1");
  await lapsed.getByRole("link").click();
  await expect(page.getByTestId("grid-total")).toHaveText("1 agreement");
  await expect(gridRow(page, "grid-agreements", name("Example draft agreement"))).toBeVisible();
});

test("a coverage refused as changed and then removed by somebody else is said on Reload", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const { number, path } = await covering(request, headers, "G", ["gone"]);
  const seen = await watch(page.context());
  await signIn(page, account);
  await openContract(page, number);
  await selectAll(page, 1);
  await page.getByRole("button", { name: "End coverage" }).click();
  const changed = await request.patch(path("gone"), {
    headers,
    data: { row_version: 1, ends_on: "2030-06-30" },
  });
  expect(changed.status()).toBe(200);
  const form = page.getByTestId("end-coverage");
  await form.getByRole("button", { name: "End coverage" }).click();
  await expect(form.locator(".alert-warn")).toContainText("Record changed.");
  expect((await request.delete(path("gone"), { headers })).status()).toBe(204);
  await form.getByRole("button", { name: "Reload", exact: true }).click();
  const section = page.locator('section[aria-labelledby="contract-coverage"]');
  await expect(section.locator(".alert-warn")).toHaveText("Not saved: someone else removed it.");
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId("grid-total")).toHaveText("No coverages");
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a member to review that somebody else made active goes on Reload, and is not said to be removed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: name("Example Reviews") });
  const agreement = await make(request, headers, "/agreements", {
    name: name("Example Reviewed"),
    vendor_hid: vendor.hid,
    starts_on: "2026-01-01",
    ends_on: "2035-12-31",
  });
  const contracts: string[] = [];
  for (const number of ["EX-R1", "EX-R2"]) {
    const data = {
      number: name(number),
      agreement_hid: agreement.hid,
      status: "renewal_pending",
    };
    contracts.push((await make(request, headers, "/contracts", data)).hid);
  }
  const { seen, settled } = await open(page, account);
  await page.goto(`./agreements/${agreement.hid}`);
  const review = page.getByTestId("members-to-review");
  const rows = review.locator("tr[data-contract]");
  await expect(rows).toHaveCount(2);
  await settled();
  const changed = await request.patch(`./api/v1/contracts/${contracts[0]}`, {
    headers,
    data: { row_version: 1, status: "active" },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  const row = review.locator(`tr[data-contract="${name("EX-R1")}"]`);
  await row.getByRole("button", { name: /^Make active/ }).click();
  await expect(row.locator(".alert-warn")).toContainText("Record changed.");
  await row.getByRole("button", { name: "Reload", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(row).toHaveCount(0);
  await expectKeyboardOn(page, settled, review.getByRole("heading", { name: "Members to review" }));
  await expect(review.locator(".alert")).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH"]);
});

test("Remove from the group, refused half way, says how many it removed, keeps the rest selected, and goes on with them", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  const region = await make(request, headers, "/regions", { name: name("Region of lines") });
  const site = await make(request, headers, "/sites", {
    name: name("Site of lines"),
    region_hid: region.hid,
  });
  const room = await make(request, headers, "/locations", { name: "Room 1", site_hid: site.hid });
  const circuit_hids: string[] = [];
  for (const one of ["Line 1", "Line 2", "Line 3", "Line 4"]) {
    const circuit = await make(request, headers, "/circuits", {
      name: name(one),
      a_location_hid: room.hid,
      z_note: "The internet",
    });
    circuit_hids.push(circuit.hid);
  }
  const group = await make(request, headers, "/circuit-groups", { name: name("Example half") });
  const members = `/api/v1/circuit-groups/${group.hid}/members`;
  const put = await request.post(`.${members}`, { headers, data: { circuit_hids } });
  expect(put.status(), await put.text()).toBe(201);
  const { seen, settled } = await open(page, account);
  // The third of them is refused, as by a busy server.
  let sent = 0;
  await page.route(`**${members}/*`, async (route) => {
    sent += 1;
    if (sent !== 3) return route.fallback();
    await route.fulfill({
      status: 503,
      contentType: "application/problem+json",
      json: { type: "about:blank", title: "Busy", status: 503, detail: "Try again in a moment." },
    });
  });
  await page.goto(`./circuit-groups/${group.hid}`);
  const part = page.getByTestId("group-circuits-section");
  const rows = part.getByTestId("grid-circuit-group-circuits").locator("[row-id]");
  await expect(rows).toHaveCount(4);
  await part.getByTestId("grid-tick-all").click();
  const takeOut = part.getByRole("button", { name: /^Remove from the group/ });
  await expect(takeOut).toHaveText("Remove from the group (4)");
  await settled();
  await takeOut.focus();
  await page.keyboard.press("Enter");
  await expect(
    part.getByText("2 circuits were removed before this one was refused."),
  ).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("group-circuits")).toHaveText("2");
  await expect(takeOut).toHaveText("Remove from the group (2)");
  await expectKeyboardOn(page, settled, part.getByRole("heading", { name: "Its circuits" }));
  await expect(part.locator(".alert-error, .alert-warn").first()).toContainText("Busy");

  // Pressed again, it says what this press did, and calls none of its own removed already.
  await takeOut.click();
  await expect(page.getByRole("status").filter({ hasText: "removed from" })).toHaveText(
    `2 circuits removed from ${name("Example half")}.`,
  );
  await expect(rows).toHaveCount(0);
  await expect(part.locator(".alert, .warning")).toHaveCount(0);
  await expectClean(page, seen, ["503 DELETE"]);
});

test("the form of a purchase line offers every site, past the first 1,000", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const bought = await make(request, headers, "/purchase-requests", { reference: name("REQ") });
  const { seen } = await open(page, account);
  // The server's list, as long as no scenario makes one: 1,000 sites, and a last one.
  await page.route(/\/api\/v1\/sites\?/, async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? 0);
    const items = Array.from({ length: offset === 0 ? 1000 : 1 }, (_, at) => ({
      hid: `made-up-${offset + at}`,
      path: `Region > Site ${String(offset + at).padStart(4, "0")}`,
      record_status: "active",
    }));
    await route.fulfill({ json: { items, total: 1001, limit: 1000, offset } });
  });
  await page.goto(`./purchases/${bought.hid}`);
  await page.getByRole("button", { name: "Add a line" }).click();
  const offered = page.locator('select[name="destination_site_hid"] option');
  // The first says that none is chosen.
  await expect(offered).toHaveCount(1002);
  await expect(offered.last()).toHaveText("Region > Site 1000");
  await expectClean(page, seen);
});
