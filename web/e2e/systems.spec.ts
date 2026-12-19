// The browser scenario of external systems in release 0.6.0, as 0.9.20 has it:
//
//   S33  A stack is registered with a monitoring system and with an SDN controller:
//        both registrations are on the stack, and not on its members, each of which
//        says what its stack is registered with.
//
// 0.9.20: a person registers a record by the box of the system on its page (P-341, P-349):
// ticked, the registration is Pending until the system confirms it; cleared, it has the
// status Removed and stays on record, and ticked again it is the same registration. A
// member shows no box of a system that takes its stack, and says so. On the way: a
// registration that was a mistake is removed outright; a system lists what is registered
// with it, and the grids of groups and of items find a record by a system, a member by a
// system that knows its stack.
//
// It keeps to the rules of support.ts: an account and names of its own, systems of its
// own, which are retired at the end so that no other page shows their boxes after, and
// every grid filtered down to this file's records before anything is counted.

import { expect, type Locator, type Page } from "@playwright/test";
import { importFile, main, openGroup, openItem, region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";
import { retireSystems } from "./systemSteps";

test.describe.configure({ mode: "serial" });

const random = mark("x").slice(2);
const suffix = mark("systems", random);
const upper = random.toUpperCase();

const vendor = `Example Networks ${suffix}`;
const pid = `EN-9300-48P-${suffix}`;
const stack = `site9-stack-${suffix}`;
const members = [1, 2].map((place) => `site9-stk-${suffix}-0${place}`) as [string, string];
const monitoring = `NetWatch ${suffix}`;
const controller = `Fabric Controller ${suffix}`;

/** The row of one system in the table of what a record is registered with. */
function registration(page: Page, system: string): Locator {
  return page.getByTestId("registrations").locator(`tr[data-system="${system}"]`);
}

/** The box of one system on the page of an item or a group. */
function box(page: Page, system: string): Locator {
  return region(page, "External systems")
    .getByRole("group", { name: "Registered with" })
    .getByRole("checkbox", { name: system, exact: true });
}

async function newSystem(page: Page, name: string, kind: string): Promise<string> {
  await page.goto("./systems");
  await expect(page.getByRole("heading", { level: 1, name: "External systems" })).toBeVisible();
  await page.getByRole("button", { name: "New system" }).click();
  const form = region(page, "New external system");
  await form.getByLabel("Name (required)").fill(name);
  await form.getByLabel("Kind").selectOption({ label: kind });
  await form.getByLabel("Integration").selectOption({ label: "Registered" });
  await form.getByRole("button", { name: "Create system" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByTestId("system-registrations")).toContainText("0 records");
  return new URL(page.url()).pathname;
}

/** Tick the box of a system, which then waits for the system to take the record. */
async function register(page: Page, system: string, whose = stack) {
  await box(page, system).check();
  await expect(
    page.getByText(
      `${system} is asked to take ${whose}: the registration is Pending until it has.`,
    ),
  ).toBeVisible();
  await expect(registration(page, system)).toContainText(`Pending: waits for ${system} to take it`);
}

/** The system has taken it, under an ID of its own. */
async function confirm(page: Page, system: string, id: string) {
  await page.getByRole("button", { name: `${system} confirmed it now` }).click();
  await expect(registration(page, system)).toHaveAttribute("data-status", "registered");
  await page.getByRole("button", { name: `Change the registration with ${system}` }).click();
  const form = page.getByTestId("change-registration");
  await expect(form.getByLabel("Its ID there")).toBeFocused();
  await form.getByLabel("Its ID there").fill(id);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(registration(page, system)).toContainText(id);
  await expect(
    page.getByRole("button", { name: `Change the registration with ${system}` }),
  ).toBeFocused();
}

test("S33: a stack registered with two systems: on the stack, not on its members", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const seen = await watch(page.context());
  await signIn(page, account);

  // Two switches and the stack they are in.
  await importFile(page, "vendors", `vendors-${suffix}.csv`, ["name"], [[vendor]]);
  await importFile(
    page,
    "catalog_entries",
    `catalog-entries-${suffix}.csv`,
    ["vendor", "pid", "model_name", "type"],
    [[vendor, pid, "Example 9300 48-port", "switch"]],
  );
  await importFile(
    page,
    "items",
    `items-${suffix}.csv`,
    ["vendor", "pid", "serial_number", "hostname", "lifecycle_state"],
    members.map((host, place) => [vendor, pid, `ENR${upper}0${place + 1}`, host, "Prod"]),
  );
  await importFile(
    page,
    "device_groups",
    `device-groups-${suffix}.csv`,
    ["name", "type", "hostname"],
    [[stack, "stack", stack]],
  );
  await importFile(
    page,
    "device_group_members",
    `device-group-members-${suffix}.csv`,
    ["group", "item", "role", "position"],
    [
      [stack, members[0], "master", "1"],
      [stack, members[1], "member", "2"],
    ],
  );

  // The two systems: a monitoring tool and an SDN controller.
  await main(page).getByRole("link", { name: "External systems" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "External systems" })).toBeVisible();
  const systemPages = [
    await newSystem(page, monitoring, "Monitoring"),
    await newSystem(page, controller, "SDN controller"),
  ];
  // What each knows a thing by is as its kind has it, until an Admin says otherwise.
  await expect(page.getByTestId("system-identifies")).toContainText("Its hardware");

  // The stack is registered with both, from its own page, as one device.
  await openGroup(page, stack);
  const registered = region(page, "External systems");
  await expect(registered.getByTestId("no-registrations")).toBeVisible();
  await register(page, monitoring);
  await register(page, controller);
  await expect(page.getByTestId("registrations").locator("tbody tr")).toHaveCount(2);
  await expect(registration(page, monitoring)).toHaveAttribute("data-status", "pending");
  await expect(registration(page, monitoring)).toContainText("Monitoring");
  await expect(registration(page, controller)).toContainText("SDN controller");
  // Each takes it, and says so with its own ID for it: the moment is shown.
  await confirm(page, monitoring, "node-17");
  await confirm(page, controller, "fabric-3/stack-1");
  await expect(registration(page, monitoring).locator("time")).toBeVisible();
  await expect(box(page, monitoring)).toBeChecked();

  // Neither registration is on a member of the stack: a member has none of its own,
  // and says what its stack is registered with, to be read there.
  for (const member of members) {
    await openItem(page, member);
    const own = region(page, "External systems");
    await expect(own.getByTestId("no-registrations")).toHaveText(
      `${member} has no registration of its own.`,
    );
    await expect(page.getByTestId("registrations")).toHaveCount(0);
    // The monitor knows the node: the member says that its stack is what it takes, once for
    // all the systems that do, those of other files among them.
    const taken = own.getByTestId("not-taken").filter({ hasText: monitoring });
    await expect(taken).toContainText(
      `not take it: it is a member of the stack ${stack}, which the system takes in its place: register the stack.`,
    );
    await expect(taken.getByRole("link", { name: stack, exact: true })).toBeVisible();
    await expect(box(page, monitoring)).toHaveCount(0);
    const through = page.getByTestId("group-registrations").locator("tbody tr");
    await expect(through).toHaveCount(2);
    for (const [system, key] of [
      [monitoring, "node-17"],
      [controller, "fabric-3/stack-1"],
    ] as const) {
      const row = page.getByTestId("group-registrations").locator(`tr[data-system="${system}"]`);
      await expect(row).toHaveAttribute("data-group", stack);
      await expect(row).toHaveAttribute("data-status", "registered");
      await expect(row.getByRole("link", { name: stack, exact: true })).toBeVisible();
      await expect(row).toContainText(key);
    }
    // They are the stack's to change: the member's page offers nothing to do to them.
    await expect(
      page.getByTestId("group-registrations").locator("tbody").getByRole("button"),
    ).toHaveCount(0);
  }

  // The controller knows the hardware, and so takes a member too. This one was a mistake:
  // the registration is removed outright, and the member has none of its own again.
  await register(page, controller, members[1]);
  await page.getByRole("button", { name: `Change the registration with ${controller}` }).click();
  await page
    .getByTestId("change-registration")
    .getByRole("button", { name: "Remove as a mistake" })
    .click();
  await page.getByRole("button", { name: "Remove the registration", exact: true }).click();
  await expect(
    page.getByText(
      `The registration of ${members[1]} with ${controller} was removed. The audit trail holds what it was.`,
    ),
  ).toBeVisible();
  await expect(registered.getByTestId("no-registrations")).toBeVisible();
  await expect(page.getByTestId("registrations")).toHaveCount(0);
  await expect(page.getByTestId("group-registrations").locator("tbody tr")).toHaveCount(2);
  await expect(box(page, controller)).not.toBeChecked();
  // Its row is gone with its buttons: the keyboard is on the heading of the section.
  await expect(registered.getByRole("heading", { name: "External systems" })).toBeFocused();

  // The grid of groups finds the stack by a system it is registered with. The grid of
  // items finds its two members by it: what knows the stack knows them.
  const bySystem = `registration.system:eq:${monitoring}`;
  await page.goto(`./groups?filter=${encodeURIComponent(bySystem)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("1 group");
  const groups = page.getByTestId("grid-device-groups");
  await expect(groups.getByRole("link", { name: stack, exact: true })).toBeVisible();
  await page.goto(`./items?filter=${encodeURIComponent(bySystem)}&minor=1`);
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  for (const member of members) {
    await expect(
      page.getByTestId("grid-items").getByRole("link", { name: member, exact: true }),
    ).toBeVisible();
  }

  // The system lists what is registered with it: the stack, as a device group.
  await page.goto(`./systems?filter=${encodeURIComponent(`name:eq:${monitoring}`)}`);
  const systems = page.getByTestId("grid-external-systems");
  await expect(systems.locator('[row-id] [col-id="registrations"]')).toHaveText("1");
  await systems.getByRole("link", { name: monitoring, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: monitoring })).toBeVisible();
  await expect(page.getByTestId("system-registrations")).toContainText("1 record");
  await expect(page.getByTestId("grid-total")).toHaveText("1 registration");
  const ofSystem = page.getByTestId("grid-system-registrations").locator("[row-id]");
  // The name of the row and the group it registers are one stack here, each a link.
  await expect(ofSystem.getByRole("link", { name: stack, exact: true }).first()).toBeVisible();
  await expect(ofSystem.locator('[col-id="group.name"]')).toHaveText(stack);
  await expect(ofSystem.locator('[col-id="external_id"]')).toHaveText("node-17");
  await expect(ofSystem.locator('[col-id="status"]')).toHaveText("Registered");

  // The box cleared: what the system is asked, and that it stays on record, is said first,
  // since it has the stack. The row stays, and the system counts it no longer.
  await openGroup(page, stack);
  await box(page, controller).click();
  const asked = page.getByRole("dialog", { name: `Take ${stack} out of ${controller}?` });
  await expect(asked).toContainText("keeps the history it has");
  await asked.getByRole("button", { name: "Cancel" }).click();
  await expect(box(page, controller)).toBeChecked();
  await expect(box(page, controller)).toBeFocused();
  await page.keyboard.press("Space");
  await asked.getByRole("button", { name: "Take it out" }).click();
  await expect(
    page.getByText(
      `${stack} is no longer registered with ${controller}. The registration stays on record, with the status Removed.`,
    ),
  ).toBeVisible();
  await expect(box(page, controller)).not.toBeChecked();
  await expect(box(page, controller)).toBeFocused();
  await expect(page.getByTestId("registrations").locator("tbody tr")).toHaveCount(2);
  await expect(registration(page, controller)).toHaveAttribute("data-status", "removed");
  await page.goto(`./groups?filter=${encodeURIComponent(`registration.system:eq:${controller}`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("No groups");

  // Ticked again, it is the same registration: its ID is as it was, and it waits for the
  // system to take it. What waits is cleared with no question.
  await openGroup(page, stack);
  await register(page, controller);
  await expect(registration(page, controller)).toContainText("fabric-3/stack-1");
  await expect(registration(page, controller).locator("time")).toHaveCount(0);
  await expect(page.getByTestId("registrations").locator("tbody tr")).toHaveCount(2);
  await box(page, controller).uncheck();
  await expect(registration(page, controller)).toHaveAttribute("data-status", "removed");

  await retireSystems(request, account, systemPages);
  await expectClean(page, seen);
});
