// The browser scenario of release 0.9.20 of many device groups and an external system
// (P-349): two stacks and a group of another kind, ticked in the list of device groups, are
// registered with a monitoring tool at once. The stacks are, the third is refused with why;
// one that was registered already is named and not changed. The panel acts on the rows
// ticked as a button is pressed, and Leave asks first where the system has one of them.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { openGroup } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";
import { retireSystems } from "./systemSteps";

const id = mark("register-groups");
const monitor = `NetWatch ${id}`;
const stacks = [`${id}-stack1`, `${id}-stack2`] as const;
const custom = `${id}-gateways`;

test("the groups ticked now are registered with a system, and leave it, by two buttons, each named; one it does not take is said with why (P-349)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  for (const name of stacks) {
    await make(request, headers, "/device-groups", { type: "stack", name });
  }
  await make(request, headers, "/device-groups", { type: "custom", name: custom });
  const system = (
    await make(request, headers, "/external-systems", { name: monitor, integration: "registered" })
  ).hid;
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(`./groups?filter=${encodeURIComponent(`name:prefix:${id}`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("3 groups");
  await page.getByRole("checkbox", { name: "Select the 3 rows read so far" }).check();
  await page.getByRole("button", { name: /^External systems/ }).click();

  const panel = page.getByTestId("register-groups");
  await expect(panel.getByRole("heading")).toHaveText("External systems of 3 groups");
  const names = panel.getByTestId("register-groups-names");
  for (const name of [...stacks, custom]) await expect(names).toContainText(name);
  const join = panel.getByRole("button", { name: "Register with" });
  const leave = panel.getByRole("button", { name: "Leave" });
  // Nothing is asked of no system.
  await expect(join).toBeDisabled();
  await expect(leave).toBeDisabled();
  await panel.getByRole("checkbox", { name: monitor, exact: true }).check();
  await join.click();
  const outcome = panel.getByTestId("register-groups-outcome");
  await expect(outcome).toContainText(
    `${monitor} is asked to take 2 groups: ${stacks[0]} and ${stacks[1]}.`,
  );
  await expect(outcome).toContainText("1 group was refused:");
  await expect(outcome.getByRole("listitem")).toHaveText(
    `${custom}: a custom group is no device of its own: register its members.`,
  );
  await expect(outcome.getByRole("link", { name: custom })).toBeVisible();
  // Asked again, they stand so already.
  await join.click();
  await expect(outcome).toContainText(
    `${stacks[0]} and ${stacks[1]} were registered with ${monitor} already.`,
  );

  // The panel acts on what is ticked as the button is pressed: one is unticked while it is
  // open, and stays registered.
  const box = (name: string) =>
    page
      .getByTestId("grid-device-groups")
      .locator("[row-id]", { has: page.getByRole("link", { name, exact: true }) })
      .locator(".ag-selection-checkbox input");
  await box(stacks[0]).uncheck();
  await box(custom).uncheck();
  await expect(panel.getByRole("heading")).toHaveText("External systems of 1 group");
  await expect(names).toHaveText(`${stacks[1]}.`);
  await leave.click();
  await expect(outcome).toContainText(`${stacks[1]} left ${monitor}.`);
  await expect(outcome).not.toContainText(stacks[0]);
  // With none ticked there is nothing to press.
  await box(stacks[1]).uncheck();
  await expect(names).toHaveText("No group selected. Select groups in the list below.");
  await expect(join).toBeDisabled();
  await expect(leave).toBeDisabled();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Groups" })).toBeFocused();

  // The system takes the first: Leave then asks, naming it, and Cancel leaves it there.
  const filter = encodeURIComponent(`group.name:eq:${stacks[0]}`);
  const read = await request.get(`./api/v1/registrations?filter=${filter}`, { headers });
  const held = ((await read.json()) as { items: { hid: string; row_version: number }[] }).items[0];
  const taken = await request.patch(`./api/v1/registrations/${held?.hid}`, {
    headers,
    data: { row_version: held?.row_version, status: "registered" },
  });
  expect(taken.status(), await taken.text()).toBe(200);
  await page.reload();
  await expect(page.getByTestId("grid-total")).toHaveText("3 groups");
  await box(stacks[0]).check();
  await page.getByRole("button", { name: /^External systems/ }).click();
  await panel.getByRole("checkbox", { name: monitor, exact: true }).check();
  await leave.click();
  const asks = page.getByTestId("ask-first");
  await expect(asks).toContainText(`${monitor} has ${stacks[0]}.`);
  await asks.getByRole("button", { name: "Cancel" }).click();
  await expect(outcome).toHaveCount(0);
  await leave.click();
  await expect(asks.getByRole("heading")).toHaveText(`1 group leaves ${monitor}?`);
  await asks.getByRole("button", { name: "Leave" }).click();
  await expect(outcome).toContainText(`${stacks[0]} left ${monitor}.`);

  await openGroup(page, stacks[0]);
  await expect(
    page.getByTestId("registrations").locator(`tr[data-system="${monitor}"]`),
  ).toHaveAttribute("data-status", "removed");
  await retireSystems(request, account, [system]);
  await expectClean(page, seen);
});
