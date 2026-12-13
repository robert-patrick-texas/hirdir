// The browser scenarios of 0.9.20, lane W3, P-333, P-334 and P-350: what a tool reports.
// What it sees of the hardware is in hardware-seen.spec.ts.
//
//   1. A file in the mode Update only: a row whose item is not here is counted apart,
//      named by what the file called it and its row, and left out of the apply; it is
//      neither rejected nor refused, and no item is made for it.
//   2. A file in which no row finds a record: nothing is offered to apply, and a report
//      that is everything the tool reports says that it marks nothing, and asks whether
//      it is from that system.
//   3. A file of device groups that a tool reports: three stacks registered, then a file
//      of two that is everything it reports; the third is named as a link to its group and
//      marked as not reported, a file of items marking no group.
//   4. The group reads Not reported, with the two ways on; the list of groups shows To be
//      looked at and the status of the registration, and the first page counts it.
//   5. 0.9.23: once applied, an import that marked any leads to the list of all that the
//      system does not report now (P-359): of the items with the minor one, the draft and
//      the archived one among them, and of the groups with the draft.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in every name it gives a record. It changes no setting and no account but its own. The
// counts of the first page are of the whole inventory: each is looked at as a link and a
// number above none. The system is registered, so it shows a box on every item and group of
// every file: it is retired at the end. The scenarios run in order, on what the first makes.

import type { APIRequestContext, Browser, Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { count, openGroup, whenApplied } from "./structure";
import { type Account, createAccount, expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const id = mark("tool-reports");
const label = (name: string) => `${name} ${id}`;
/** A host name of this file, which begins with its mark. */
const host = (name: string) => `${id}-${name}`;

type Headers = { Authorization: string };

async function session(request: APIRequestContext, account: Account): Promise<Headers> {
  const answer = await request.post("./api/v1/auth/sign-in", {
    data: { username: account.username, access_code: account.accessCode },
  });
  expect(answer.status(), "the account of the file signs in through the API").toBe(200);
  const { token } = (await answer.json()) as { token: string };
  return { Authorization: `Bearer ${token}` };
}

async function make(
  request: APIRequestContext,
  headers: Headers,
  path: string,
  data: unknown,
): Promise<string> {
  const answer = await request.post(`./api/v1${path}`, { headers, data });
  expect(answer.status(), `post ${path}: ${await answer.text()}`).toBe(201);
  return ((await answer.json()) as { hid: string }).hid;
}

const vendorName = label("Example Networks");
const pid = `SW-${id}`;
const system = label("Example NMS");
const switches = [host("sw-1"), host("sw-2")];
const stranger = host("sw-9");
const stacks = [host("stack-1"), host("stack-2"), host("stack-3")];

const made: { hids: Record<string, string>; viewer?: Account; done: boolean } = {
  hids: {},
  done: false,
};

function hidOf(name: string): string {
  const hid = made.hids[name];
  expect(hid, `the record ${name} was made`).toBeDefined();
  return hid ?? "";
}

async function records(request: APIRequestContext, account: Account): Promise<void> {
  if (made.done) return;
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: vendorName });
  const model = await make(request, headers, "/catalog-entries", { vendor_hid: vendor, pid });
  for (const name of switches) {
    made.hids[name] = await make(request, headers, "/items", {
      catalog_entry_hid: model,
      hostname: name,
    });
  }
  for (const name of stacks) {
    made.hids[name] = await make(request, headers, "/device-groups", { type: "stack", name });
  }
  made.hids[system] = await make(request, headers, "/external-systems", {
    name: system,
    kind: "monitoring",
    integration: "registered",
  });
  made.viewer = await createAccount(request, `e2e-${id}-viewer`, "viewer");
  made.done = true;
}

async function signInAs(browser: Browser, account: Account) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const seen = await watch(context);
  await signIn(page, account);
  return { context, page, seen };
}

/** A link of the app, matched by the end of its address: the app may be under a prefix. */
function linkTo(scope: Locator, name: string, path: string): Locator {
  return scope.locator(`a[href$="${path}"]`, { hasText: name });
}

function csvOf(rows: string[][]): Buffer {
  return Buffer.from(rows.map((row) => `${row.join(",")}\n`).join(""), "utf8");
}

interface Report {
  file: string;
  records: "items" | "device_groups";
  rows: string[][];
  mode?: "Update only";
  from?: string;
  complete?: boolean;
}

/** Choose a file as a tool wrote it, say what it is, and preview it. */
async function preview(page: Page, report: Report): Promise<Locator> {
  await page.goto("./import");
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: report.file,
    mimeType: "text/csv",
    buffer: csvOf(report.rows),
  });
  await expect(page.getByLabel("Records")).toHaveValue(report.records);
  if (report.mode) await page.getByLabel("Mode").selectOption({ label: report.mode });
  if (report.from) await page.getByLabel("Read from").selectOption({ label: report.from });
  if (report.complete) {
    await page.getByLabel("This file is everything it reports").check();
    // What the box does is said of what the file holds.
    const what = report.records === "items" ? "item" : "device group";
    await expect(
      page.getByText(`Every ${what} registered with the system that the file does not name`),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const job = page.getByTestId("import-job");
  await expect(job).toHaveAttribute("data-status", "previewed", { timeout: 20_000 });
  return job;
}

test("Update only: a row whose item is not here is named and left out, is no error, and adds nothing (P-334)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const job = await preview(page, {
    file: `items-${id}-seen.csv`,
    records: "items",
    mode: "Update only",
    rows: [
      ["hostname", "observed_status"],
      [switches[0] ?? "", "online"],
      [stranger, "online"],
      [switches[1] ?? "", "unreachable"],
    ],
  });
  await expect(count(page, "updated")).toHaveText("2");
  await expect(count(page, "unmatched")).toHaveText("1");
  await expect(count(page, "rejected")).toHaveText("0");
  const gap = job.getByTestId("import-unmatched");
  await expect(gap.locator("p")).toHaveText(
    "1 row finds no item here. It is left out, and nothing is added:",
  );
  // The words of the file and the number of its row: there is no record to lead to.
  await expect(gap.locator("li")).toHaveText(`${stranger} · row 2`);
  await expect(gap.getByRole("link")).toHaveCount(0);
  // The rows found so are one choice of the filter over the rows.
  await page.getByLabel("Show").first().selectOption({ label: "Not found here (1)" });
  const rows = page.getByTestId("preview-rows").locator("tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(stranger);
  await expect(rows.first()).toContainText("Not found here");

  await page.getByRole("button", { name: "Apply 2 rows" }).click();
  await whenApplied(page, 2);
  await expect(page.getByTestId("preview-applied").locator("p").first()).toHaveText(
    "Applied: 2 rows applied, 1 not found here, none left out as changed since the preview, none refused.",
  );
  await expect(gap.locator("p")).toHaveText(
    "1 row found no item here. It was left out, and nothing was added:",
  );
  await expect(job.getByTestId("left-out-rejected")).toHaveCount(0);
  // No item was made for it.
  const answer = await request.get(
    `./api/v1/items?filter=${encodeURIComponent(`hostname:eq:${stranger}`)}`,
    { headers: await session(request, account) },
  );
  expect(((await answer.json()) as { total: number }).total).toBe(0);
  await expectClean(page, seen);
});

test("a file in which no row finds a record has nothing to apply, and marks nothing as not reported (P-334, P-350)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const job = await preview(page, {
    file: `items-${id}-wrong.csv`,
    records: "items",
    mode: "Update only",
    from: system,
    complete: true,
    rows: [
      ["hostname", "external_id"],
      [stranger, "n-9"],
    ],
  });
  await expect(count(page, "unmatched")).toHaveText("1");
  await expect(job.getByTestId("import-not-reported").locator("p")).toHaveText(
    `Nothing will be marked as not reported: no row finds an item that is here. Check that the file is from ${system}.`,
  );
  await expect(job.getByTestId("nothing-to-apply")).toHaveText(
    "No row finds a record here, so there is nothing to apply.",
  );
  await expect(job.getByRole("button", { name: /^Apply/ })).toHaveCount(0);
  await expectClean(page, seen);
});

const groupRows = (names: readonly string[]) => [
  ["name", "external_id", "observed_status"],
  ...names.map((name) => [name, `n-${name}`, "online"]),
];

test("a file of device groups that a tool reports registers them, and one that is everything it reports marks the group it does not name (P-333)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  // Not offered for a kind of record no tool reports.
  await page.goto("./import");
  await page.getByLabel("Records").selectOption({ label: "Members of device groups" });
  await expect(page.getByLabel("Read from")).toHaveCount(0);

  await preview(page, {
    file: `device_groups-${id}-1.csv`,
    records: "device_groups",
    mode: "Update only",
    from: system,
    rows: groupRows(stacks),
  });
  await expect(count(page, "updated")).toHaveText("3");
  await expect(count(page, "unmatched")).toHaveText("0");
  await expect(page.getByTestId("preview-rows")).toContainText(
    "registration with the system: not registered → Registered",
  );
  await page.getByRole("button", { name: "Apply 3 rows" }).click();
  await whenApplied(page, 3);

  const job = await preview(page, {
    file: `device_groups-${id}-2.csv`,
    records: "device_groups",
    from: system,
    complete: true,
    rows: groupRows(stacks.slice(0, 2)),
  });
  const marks = job.getByTestId("import-not-reported");
  await expect(marks.locator("p")).toHaveText(
    `1 device group registered with ${system} is not named by the file, and will be marked as not reported once it is applied whole:`,
  );
  const third = stacks[2] ?? "";
  await expect(linkTo(marks, third, `/groups/${hidOf(third)}`)).toBeVisible();
  await page.getByRole("button", { name: "Apply 2 rows" }).click();
  await whenApplied(page, 2);
  await expect(marks.locator("p").first()).toHaveText(
    `1 device group was marked as not reported by ${system}, each to be looked at.`,
  );
  await expectClean(page, seen);
});

test("a switch that is an item here is no device group, and the list of a file of groups says so and what to do (P-334, P-350)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await records(request, account);
  const headers = await session(request, account);
  const known = switches[0] ?? "";
  await make(request, headers, "/registrations", {
    system_hid: hidOf(system),
    item_hid: hidOf(known),
    external_id: `n-${known}`,
    status: "registered",
  });
  const seen = await watch(page.context());
  await signIn(page, account);
  const job = await preview(page, {
    file: `device_groups-${id}-3.csv`,
    records: "device_groups",
    mode: "Update only",
    from: system,
    rows: groupRows([stacks[0] ?? "", known]),
  });
  const gap = job.getByTestId("import-unmatched");
  await expect(gap.locator("p")).toHaveText(
    "1 row finds no device group here. It is left out, and nothing is added:",
  );
  await expect(gap.locator("li")).toContainText(`the item ${known} is registered with the system`);
  await expectClean(page, seen);
});

test("a group its system reports no more is marked on its page, in the list and on the first page (P-350)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(180_000);
  await records(request, account);
  const third = stacks[2] ?? "";
  // View-only: the mark, and no button that changes it.
  const viewer = await signInAs(browser, made.viewer as Account);
  await openGroup(viewer.page, third);
  const viewed = viewer.page.getByTestId("registrations");
  await expect(viewed.locator(`tr[data-system="${system}"]`)).toHaveAttribute(
    "data-review",
    "not_reported",
  );
  await expect(viewed.getByTestId("not-reported-line")).toBeVisible();
  await expect(viewed.getByRole("button", { name: "Set back to Registered" })).toHaveCount(0);
  await expectClean(viewer.page, viewer.seen);
  await viewer.context.close();

  const seen = await watch(page.context());
  await signIn(page, account);
  // The first page counts the groups on a line of their own, with why.
  const line = page.getByTestId("home-review-groups");
  await expect(line).toBeVisible({ timeout: 20_000 });
  expect(Number(await line.getAttribute("data-count"))).toBeGreaterThan(0);
  await expect(line).toContainText(/^[\d,]+ groups? (is|are) to be looked at:/, {
    timeout: 20_000,
  });
  const why = line.locator('[data-reason="not_reported"]').getByRole("link");
  await expect(why).toHaveText(/^[\d,]+ (is|are) reported no more by a tool$/);
  await why.click();
  const filter = page.getByLabel("Filter", { exact: true });
  await expect(filter).toHaveValue("review:eq:not_reported");

  // The list shows why and how far the system has it, once the two columns are turned on.
  await filter.fill(
    `name:prefix:${id} registration.system:eq:${system} registration.status:eq:not_reported`,
  );
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("grid-total")).toHaveText("1 group");
  // Wide enough that the columns turned on are in view.
  await page.setViewportSize({ width: 1900, height: 900 });
  await page.getByText("Columns", { exact: true }).click();
  const columns = page.getByRole("group", { name: "Columns to show" });
  await columns.getByLabel("To be looked at").check();
  await columns.getByLabel("Registration status").check();
  await page.getByText("Columns", { exact: true }).click();
  const grid = page.getByTestId("grid-device-groups");
  await expect(grid.locator('.ag-row [col-id="review"]')).toHaveText(`Not reported: ${system}`);
  await expect(grid.locator('.ag-row [col-id="registration.status"]')).toHaveText(
    `Not reported: ${system}`,
  );

  await openGroup(page, third);
  const table = page.getByTestId("registrations");
  const row = table.locator(`tr[data-system="${system}"]`);
  await expect(row).toContainText("To be looked at");
  const told = table.getByTestId("not-reported-line");
  await expect(told).toContainText(`${system} reports ${third} no more`);
  await expect(told.getByRole("link")).toHaveAttribute("href", /#retire$/);
  await told.getByRole("button", { name: "Set back to Registered" }).click();
  await expect(row).toHaveAttribute("data-status", "registered");
  await expect(table.getByTestId("not-reported-line")).toHaveCount(0);
  await expectClean(page, seen);
});

test("an import that marked any leads to the list of all that its system does not report now (P-359)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  await records(request, account);
  const headers = await session(request, account);
  const named = host("sw-11");
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: await make(request, headers, "/vendors", { name: label("Example Optics") }),
    pid: `LIST-${id}`,
  });
  const item = (hostname: string, more: object) =>
    make(request, headers, "/items", { catalog_entry_hid: model, hostname, ...more });
  const register = (held: object, name: string) =>
    make(request, headers, "/registrations", {
      system_hid: hidOf(system),
      ...held,
      external_id: `n-${name}`,
      status: "registered",
    });
  // Everything an import marks, whatever a list leaves out until it is asked for.
  const chassis = await item(named, {});
  await register({ item_hid: chassis }, named);
  const left = {
    [host("sw-12")]: {},
    [host("sw-13")]: { record_status: "draft" },
    [host("sw-14")]: { lifecycle_state: "Archived" },
    [host("mod-12")]: {},
  };
  let module = "";
  for (const [name, more] of Object.entries(left)) {
    module = await item(name, more);
    await register({ item_hid: module }, name);
  }
  // The last is put into the chassis once it is registered: a system takes no minor item.
  const moved = await request.patch(`./api/v1/items/${module}`, {
    headers,
    data: { parent_item_hid: chassis, position: "Slot 1", row_version: 1 },
  });
  expect(moved.status(), await moved.text()).toBe(200);
  const draft = host("stack-4");
  const planned = await make(request, headers, "/device-groups", {
    type: "stack",
    name: draft,
    record_status: "draft",
  });
  await register({ group_hid: planned }, draft);

  const seen = await watch(page.context());
  await signIn(page, account);
  let job = await preview(page, {
    file: `items-${id}-list.csv`,
    records: "items",
    mode: "Update only",
    from: system,
    complete: true,
    rows: [
      ["hostname", "external_id", "observed_status"],
      [named, `n-${named}`, "online"],
    ],
  });
  const marks = job.getByTestId("import-not-reported");
  const list = marks.getByTestId("not-reported-list");
  // Nothing is marked yet: there is no list to lead to.
  await expect(marks).toHaveAttribute("data-count", /^[4-9]$/);
  await expect(list).toHaveCount(0);
  await page.getByRole("button", { name: "Apply 1 row" }).click();
  await whenApplied(page, 1);
  await expect(list).toHaveText(
    `Every item ${system} does not report now, or whose stack or cluster it does not report, from earlier imports too.`,
  );
  await list.getByRole("link", { name: `Every item ${system} does not report now` }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Items" })).toBeVisible();
  await expect(page.getByLabel("Filter", { exact: true })).toHaveValue(
    `registration.system:eq:${system} registration.status:eq:not_reported`,
  );
  const items = page.getByTestId("grid-items");
  for (const name of Object.keys(left)) {
    await expect(items.getByRole("link", { name, exact: true }), name).toBeVisible();
  }
  await expect(items.getByRole("link", { name: named, exact: true })).toHaveCount(0);

  // Device groups: the list of groups, with the draft among them.
  job = await preview(page, {
    file: `device_groups-${id}-list.csv`,
    records: "device_groups",
    from: system,
    complete: true,
    rows: groupRows(stacks.slice(0, 2)),
  });
  await page.getByRole("button", { name: "Apply 2 rows" }).click();
  await whenApplied(page, 2);
  await expect(list).toHaveText(
    `Everything ${system} does not report now, from earlier imports too.`,
  );
  await list.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1, name: "Groups" })).toBeVisible();
  const groups = page.getByTestId("grid-device-groups");
  for (const name of [stacks[2] ?? "", draft]) {
    await expect(groups.getByRole("link", { name, exact: true }), name).toBeVisible();
  }
  await expect(page.getByTestId("grid-total")).toHaveText("2 groups");
  await expectClean(page, seen);
});

test("the system of this file is retired, so that its box shows on no page of another", async ({
  account,
  request,
}) => {
  await records(request, account);
  const headers = await session(request, account);
  const found = await request.get(`./api/v1/external-systems/${hidOf(system)}`, { headers });
  const { row_version } = (await found.json()) as { row_version: number };
  const retired = await request.post(`./api/v1/external-systems/${hidOf(system)}/retire`, {
    headers,
    data: { row_version },
  });
  expect(retired.status(), await retired.text()).toBe(200);
});
