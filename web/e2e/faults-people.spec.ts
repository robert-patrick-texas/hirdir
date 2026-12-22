// The browser scenarios of 0.9.33 for the small faults of the pages on people, places and
// settings (P-397).
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in the name of every record it makes. The accounts it makes are put away when it ends.

import { expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { openUser, putAway } from "./retiredSteps";
import { region } from "./structure";
import { createAccount, expectClean, mark, test, titled } from "./support";

const suffix = mark("faults-people");
const madeAccounts: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await putAway(request, await session(request, await accounts.of("faults-people")), madeAccounts);
});

/** Press Remove or Revoke, answer its question, and read what the server says of it. */
async function pressed(page: Page, button: Locator, path: string, confirm?: string) {
  const refused = answer(page, "DELETE", path);
  await button.click();
  if (confirm) {
    await page.getByRole("dialog").getByRole("button", { name: confirm, exact: true }).click();
  }
  expect((await refused).status()).toBe(404);
}

test("a role revoked, and a member removed, that someone else removed first: Already removed, and the row goes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const remove = async (path: string) => {
    const gone = await request.delete(`./api/v1${path}`, { headers });
    expect(gone.status(), `delete ${path}`).toBe(204);
  };
  const group = async (key: string) => {
    const name = `${suffix}-${key}`;
    return { name, ...(await make(request, headers, "/user-groups", { name })) };
  };
  const team = await group("team");
  const other = await group("other");
  const kim = await createAccount(
    request,
    `e2e-${suffix}-kim`,
    "viewer",
    { name: `Kim Example ${suffix}` },
    [team.hid, other.hid],
  );
  madeAccounts.push(kim.hid);
  const grant = (to: object, role: string) =>
    make(request, headers, "/role-grants", { ...to, role });
  const { seen, settled } = await open(page, account);
  const done = page.locator(".alert-ok");

  // Admin → Roles.
  const first = await grant({ group_hid: team.hid }, "viewer");
  await page.goto("./admin/roles");
  const row = page.locator("tbody tr").filter({ hasText: team.name });
  await expect(row).toHaveCount(1);
  await settled();
  await remove(`/role-grants/${first.hid}`);
  await pressed(
    page,
    row.getByRole("button", { name: "Revoke" }),
    `/role-grants/${first.hid}`,
    "Revoke role",
  );
  await expect(done).toHaveText("Already removed.");
  await expect(row).toHaveCount(0);

  // A group's page: a role it grants, and a member of it.
  const second = await grant({ group_hid: team.hid }, "inventory");
  await page.goto(`./admin/groups/${team.hid}`);
  const grants = region(page, "Roles it grants");
  await expect(grants.getByRole("listitem")).toHaveCount(1);
  await settled();
  await remove(`/role-grants/${second.hid}`);
  await pressed(
    page,
    grants.getByRole("button", { name: "Revoke Inventory" }),
    `/role-grants/${second.hid}`,
    "Revoke role",
  );
  await expect(grants.locator(".alert-ok")).toHaveText("Already removed.");
  await expect(grants.getByRole("listitem")).toHaveCount(0);
  const members = region(page, "Members");
  const membership = `/user-groups/${team.hid}/members/${kim.hid}`;
  await settled();
  await remove(membership);
  await pressed(page, members.getByRole("button", { name: `Remove ${kim.username}` }), membership);
  await expect(members.locator(".alert-ok")).toHaveText("Already removed.");
  await expect(members.getByRole("rowheader", { name: kim.username })).toHaveCount(0);

  // The user's page: the box of a group, and the only role of its own.
  await openUser(page, kim);
  const box = region(page, "Groups").locator(`[data-group="${other.name}"]`);
  await expect(box.getByRole("checkbox")).toBeChecked();
  await settled();
  const others = `/user-groups/${other.hid}/members/${kim.hid}`;
  await remove(others);
  await pressed(page, box.getByRole("checkbox"), others);
  await expect(box).toContainText("Already removed.");
  await expect(box.getByRole("checkbox")).not.toBeChecked();
  const role = page.getByTestId("user-role");
  const own = (
    (await (await request.get(`./api/v1/users/${kim.hid}`, { headers })).json()) as {
      grants: Array<{ hid: string }>;
    }
  ).grants[0]?.hid;
  await remove(`/role-grants/${own}`);
  await pressed(
    page,
    role.getByRole("button", { name: "Revoke View-only" }),
    `/role-grants/${own}`,
    "Revoke role",
  );
  await expect(role.locator(".alert-ok")).toHaveText("Already removed.");
  await expect(role).toContainText("No role");
  await expectClean(page, seen, Array(5).fill("404 DELETE"));
});

test("circuits taken out of a group that someone else took out first: Already removed", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const region_hid = (await make(request, headers, "/regions", { name: `Region ${suffix}` })).hid;
  const site_hid = (await make(request, headers, "/sites", { name: `Site ${suffix}`, region_hid }))
    .hid;
  const room = await make(request, headers, "/locations", { name: "Room 1", site_hid });
  const names = ["a", "b", "c"].map((key) => `${suffix}-${key}`);
  const circuits: string[] = [];
  for (const name of names) {
    circuits.push(
      (
        await make(request, headers, "/circuits", {
          name,
          a_location_hid: room.hid,
          z_note: "the carrier",
        })
      ).hid,
    );
  }
  const group = await make(request, headers, "/circuit-groups", { name: `${suffix}-circuits` });
  const members = (await (
    await request.post(`./api/v1/circuit-groups/${group.hid}/members`, {
      headers,
      data: { circuit_hids: circuits },
    })
  ).json()) as Array<{ hid: string; circuit_hid: string }>;
  const gone = async (at: number) => {
    const member = members.find((one) => one.circuit_hid === circuits[at]);
    const path = `./api/v1/circuit-groups/${group.hid}/members/${member?.hid}`;
    expect((await request.delete(path, { headers })).status()).toBe(204);
  };
  const { seen, settled } = await open(page, account);
  await page.goto(`./circuit-groups/${group.hid}`);
  const rows = page.getByTestId("grid-circuit-group-circuits").locator("[row-id]");
  const select = async (at: number) => {
    await rows
      .filter({ hasText: names[at] ?? "" })
      .getByRole("checkbox")
      .first()
      .check();
  };
  const takeOut = page.getByRole("button", { name: /^Remove from the group/ });
  await expect(rows).toHaveCount(3);
  await settled();
  // One of the two selected is gone already, and then the only one selected.
  await select(0);
  await select(1);
  await gone(0);
  await takeOut.click();
  await expect(page.locator(".alert-ok")).toHaveText(
    `1 circuit removed from ${suffix}-circuits. 1 circuit removed already.`,
  );
  await expect(rows).toHaveCount(1);
  await settled();
  await select(2);
  await gone(2);
  await takeOut.click();
  await expect(page.locator(".alert-ok")).toHaveText("Already removed.");
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId("group-circuits")).toHaveText("0");
  await expectClean(page, seen);
});

test("a refusal in a row of a table is brought into view where a window 360 pixels wide cuts it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const owner = await make(request, headers, "/owners", { label: `Owner ${suffix}` });
  const people: string[] = [];
  for (const key of ["Ada", "Kim"]) {
    const name = titled(`${key} Example ${suffix}`);
    const contact = await make(request, headers, "/contacts", { name });
    people.push(
      (await make(request, headers, `/owners/${owner.hid}/members`, { contact_hid: contact.hid }))
        .hid,
    );
  }
  await page.setViewportSize({ width: 360, height: 740 });
  const { seen, settled } = await open(page, account);
  await page.goto(`./owners/${owner.hid}`);
  const button = page.getByRole("button", { name: /^Make primary: Kim/ });
  await expect(button).toBeVisible();
  await settled();
  // Someone else makes Kim the primary, and then Ada again.
  for (const at of [1, 0]) {
    const read = (await (
      await request.get(`./api/v1/owners/${owner.hid}`, { headers })
    ).json()) as {
      members: Array<{ hid: string; row_version: number }>;
    };
    const member = read.members.find((one) => one.hid === people[at]);
    const changed = await request.patch(`./api/v1/owners/${owner.hid}/members/${people[at]}`, {
      headers,
      data: { row_version: member?.row_version, role: "primary" },
    });
    expect(changed.status()).toBe(200);
  }
  await button.click();
  const notice = page.getByTestId("owner-people").locator(".alert-warn");
  await expect(notice).toContainText("Record changed.");
  await expect
    .poll(() =>
      notice.evaluate((drawn) => {
        const at = drawn.getBoundingClientRect();
        const shown = drawn.closest(".scroll")?.getBoundingClientRect() ?? at;
        return [at.left >= shown.left - 1, at.right <= shown.right + 1];
      }),
    )
    .toEqual([true, true]);
  await expectClean(page, seen, ["409 PATCH"]);
});

test("a name typed in lower case after a save is given capitals, as the first was, and a correction is kept", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const contact = await make(request, headers, "/contacts", { name: titled(`Ada ${suffix}`) });
  const { seen } = await open(page, account);
  await page.goto(`./contacts/${contact.hid}`);
  const details = region(page, "Details");
  const name = details.getByLabel(/^Name/);
  const save = details.getByRole("button", { name: "Save", exact: true });
  for (const [typed, written] of [
    [`kim ${suffix}`, titled(`Kim ${suffix}`)],
    [`sam ${suffix}`, titled(`Sam ${suffix}`)],
  ] as const) {
    await name.fill(typed);
    await name.blur();
    await expect(name).toHaveValue(written);
    await save.click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(written);
    await expect(save).toBeDisabled();
  }
  // A correction stands, and stays as it is once it is saved and the box is passed over.
  await name.fill(`rex van ${suffix}`);
  await name.blur();
  const corrected = titled(`Rex Van ${suffix}`).replace(" Van ", " van ");
  await name.fill(corrected);
  await name.blur();
  await expect(name).toHaveValue(corrected);
  await save.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(corrected);
  await name.focus();
  await name.blur();
  await expect(name).toHaveValue(corrected);
  await expect(save).toBeDisabled();
  await expectClean(page, seen);
});

test("an Admin who resets their own code keeps it in view until Done, and Disabled says that it signs them out", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const own = await createAccount(request, `e2e-${suffix}-lee`, "admin");
  madeAccounts.push(own.hid);
  const { seen } = await open(page, own);
  await openUser(page, own);

  // Ticked, Disabled says whom it shuts out; as it stands, it does not.
  const details = region(page, "Details");
  const warned = details.getByText("This is your own account: you are signed out at once");
  await expect(warned).toHaveCount(0);
  await details.getByLabel("Disabled").check();
  await expect(warned).toBeVisible();
  await details.getByRole("button", { name: "Undo changes" }).click();
  await expect(warned).toHaveCount(0);

  // The code is noted in another window: coming back, the page asks, and is refused.
  await region(page, "Access code").getByRole("button", { name: "Reset access code" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reset access code" }).click();
  const code = page.getByTestId("secret-box").getByLabel("Shown once");
  await expect(code).toHaveValue(/.{12,}/);
  const made = await code.inputValue();
  const refused = page.waitForResponse(
    (one) => one.url().endsWith("/api/v1/about") && one.status() === 401,
  );
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refused;
  await page.waitForLoadState("networkidle");
  await expect(code).toHaveValue(made);
  await page.getByTestId("secret-box").getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Session ended. Sign in again")).toBeVisible();
  await page.getByLabel("Username (required)").fill(own.username);
  await page.getByLabel("Access code (required)").fill(made);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: own.username })).toBeVisible();
  await expectClean(page, seen, ["401 GET", "401 GET"]);
});
