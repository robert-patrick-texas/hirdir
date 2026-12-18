// The browser scenarios of 0.9.27 of the state that people set in a tool (P-389 (2), S78): a
// monitor's report gives it for an item and for a stack, and the pages show it beside what was
// seen, named with the system and in the words of the tool. It is a fact: it changes no health
// and has no colour of a warning, and where no system gives one nothing is shown.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is in
// every name. Its system is registered, so it shows a box on every item and group of every file:
// it is retired at the end.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";
import { retireSystems } from "./systemSteps";

const id = mark("tool-states");
const monitor = `Example Monitor ${id}`;
const host = (name: string) => `${id}-${name}`;
const STATE = "State in the tool";
const systems: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await retireSystems(request, await accounts.of("tool-states"), systems);
});

/** A file that the monitor sends of what it has, applied through the API. */
async function report(
  request: APIRequestContext,
  headers: Headers,
  entity: "items" | "device_groups",
  rows: string[],
): Promise<void> {
  const query = new URLSearchParams({
    entity,
    mode: "update",
    system: monitor,
    file_name: `${entity}-${id}.csv`,
  });
  const previewed = await request.post(`./api/v1/imports/preview?${query.toString()}`, {
    headers: { ...headers, "Content-Type": "text/csv" },
    data: Buffer.from(
      `${["hid,external_id,observed_status,own_admin_state", ...rows].join("\n")}\n`,
      "utf8",
    ),
  });
  expect(previewed.status(), await previewed.text()).toBe(201);
  const { job } = (await previewed.json()) as { job: { hid: string; rejected: number } };
  expect(job.rejected, await previewed.text()).toBe(0);
  const applied = await request.post(`./api/v1/imports/${job.hid}/apply`, { headers });
  expect(applied.status(), await applied.text()).toBeLessThan(300);
  await expect
    .poll(async () => {
      const now = await request.get(`./api/v1/imports/${job.hid}`, { headers });
      return ((await now.json()) as { status: string }).status;
    })
    .toBe("applied");
}

/** No part of the state is in the colour of a warning or of an error. */
async function plain(page: Page): Promise<void> {
  const part = page.getByTestId("states-in-tools");
  const colours = await part.evaluate((one) => {
    const text = getComputedStyle(one.querySelector("li") ?? one).color;
    return [text, getComputedStyle(document.body).color];
  });
  expect(colours[0]).toBe(colours[1]);
  await expect(part.locator(".badge, .warning, .alert")).toHaveCount(0);
}

test("the state that people set in a monitor stands beside what it saw of an item and of a stack, on its registration and in the lists, and changes no health", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const headers = await session(request, account);
  systems.push(
    (
      await make(request, headers, "/external-systems", {
        name: monitor,
        kind: "monitoring",
        integration: "registered",
      })
    ).hid,
  );
  const item = async (name: string) =>
    (
      await make(request, headers, "/items", {
        hostname: host(name),
        lifecycle_state: "Prod",
        condition: "good",
      })
    ).hid;
  const [alone, silent, member] = [await item("sw-1"), await item("sw-2"), await item("sw-3")];
  const stack = (
    await make(request, headers, "/device-groups", { type: "stack", name: host("stack") })
  ).hid;
  await make(request, headers, `/device-groups/${stack}/members`, {
    members: [{ item_hid: member, position: 1 }],
  });
  await report(request, headers, "items", [
    `${alone},node-1,online,maintenance`,
    `${silent},node-2,online,`,
  ]);
  // A controller domain has no health: its state stands among its facts.
  const domain = (
    await make(request, headers, "/device-groups", {
      type: "controller_domain",
      name: host("domain"),
    })
  ).hid;
  await report(request, headers, "device_groups", [
    `${stack},node-3,online,enabled`,
    `${domain},node-4,,ping`,
  ]);

  const { seen } = await open(page, account);
  const doing = region(page, "Condition and health");
  const states = page.getByTestId("states-in-tools");
  const own = page.getByTestId("registrations").locator(`tr[data-system="${monitor}"]`);

  // Beside what was seen, and on the row of its registration. The health does not read it.
  await page.goto(`./items/${alone}`);
  await expect(doing.getByTestId("observed")).toContainText("Online");
  await expect(doing.locator("dt", { hasText: STATE })).toHaveCount(1);
  await expect(states).toHaveText(`${monitor}: Maintenance`);
  await expect(doing.getByTestId("health")).toHaveAttribute("data-health", "good");
  await plain(page);
  await expect(page.getByTestId("registrations").getByRole("columnheader")).toContainText([
    "Status",
    STATE,
    "Confirmed",
  ]);
  await expect(own.getByTestId("own-state")).toHaveText("Maintenance");

  // The monitor gives none for this one: nothing is said of it.
  await page.goto(`./items/${silent}`);
  await expect(doing.getByTestId("observed")).toContainText("Online");
  await expect(own).toHaveCount(1);
  await expect(page.getByText(STATE)).toHaveCount(0);

  // A stack is one device in the tool: its member says whose state it is.
  await page.goto(`./groups/${stack}`);
  await expect(region(page, "Health").getByTestId("states-in-tools")).toHaveText(
    `${monitor}: Active`,
  );
  await expect(own.getByTestId("own-state")).toHaveText("Active");
  await page.goto(`./groups/${domain}`);
  await expect(states).toHaveText(`${monitor}: Ping`);
  await page.goto(`./items/${member}`);
  await expect(states).toHaveText(`${monitor}: Active · through ${host("stack")}`);
  await expect(states.getByRole("link", { name: host("stack") })).toHaveAttribute(
    "href",
    new RegExp(`/groups/${stack}$`),
  );
  await expect(page.getByTestId("group-registrations").getByTestId("own-state")).toHaveText(
    "Active",
  );

  // The lists: hidden until asked for, then shown and filtered with the system.
  for (const [list, filter, shown] of [
    [
      "items",
      `hostname:prefix:${id}-`,
      { [host("sw-1")]: "Maintenance", [host("sw-3")]: "Active" },
    ],
    ["groups", `name:prefix:${id}-`, { [host("stack")]: "Active", [host("domain")]: "Ping" }],
  ] as const) {
    await page.goto(`./${list}?filter=${encodeURIComponent(filter)}`);
    const grid = page.getByTestId(/^grid-(items|groups|device-groups)$/);
    await page.getByText("Columns", { exact: true }).click();
    const columns = page.getByRole("group", { name: "Columns to show" });
    await expect(columns.getByLabel(STATE, { exact: true })).not.toBeChecked();
    // The column in view: those before it are put away.
    const on = await columns
      .getByRole("checkbox", { checked: true })
      .evaluateAll((boxes) =>
        boxes.map((box) => (box as HTMLInputElement).labels?.[0]?.textContent?.trim() ?? ""),
      );
    for (const name of on.filter((one) => one !== "Name")) {
      await columns.getByLabel(name, { exact: true }).uncheck();
    }
    await columns.getByLabel(STATE, { exact: true }).check();
    await page.getByText("Columns", { exact: true }).click();
    const cell = (name: string) =>
      grid.locator(".ag-row", { hasText: name }).locator('[col-id="registration.own_admin_state"]');
    for (const [name, state] of Object.entries(shown)) {
      await expect(cell(name)).toHaveText(`${monitor}: ${state}`);
    }
    await page
      .getByLabel("Filter", { exact: true })
      .fill(`${filter} registration.own_admin_state:eq:enabled`);
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("grid-total")).toHaveText(/^1 /);
  }

  // The registrations of the system have it too.
  await page.goto(`./systems/${systems[0]}`);
  const registered = page.getByTestId("grid-system-registrations");
  await page.getByText("Columns", { exact: true }).click();
  await page
    .getByRole("group", { name: "Columns to show" })
    .getByLabel(STATE, { exact: true })
    .check();
  await page.getByText("Columns", { exact: true }).click();
  await expect(
    registered.locator(".ag-row", { hasText: host("sw-1") }).locator('[col-id="own_admin_state"]'),
  ).toHaveText("Maintenance");

  // In a narrow window too, the menu that turns the column on is within the window.
  await page.setViewportSize({ width: 360, height: 800 });
  for (const list of ["items", "groups", "circuits"]) {
    await page.goto(`./${list}`);
    await page.getByText("Columns", { exact: true }).click();
    const first = page.getByRole("group", { name: "Columns to show" }).getByLabel("Name", {
      exact: true,
    });
    await expect(first).toBeVisible();
    await expect(first, `the menu of Columns of ${list}`).toBeInViewport({ ratio: 1 });
  }
  await expectClean(page, seen);
});
