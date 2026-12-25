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
import { hold } from "./slow";
import { openFromMenu, region } from "./structure";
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

test("circuits taken out of a group that someone else took out first: each is named", async ({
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
    `1 circuit removed from ${suffix}-circuits. Already removed: ${names[0]}.`,
  );
  await expect(rows).toHaveCount(1);
  await settled();
  await select(2);
  await gone(2);
  await takeOut.click();
  await expect(page.locator(".alert-ok")).toHaveText(
    `No circuit removed from ${suffix}-circuits. Already removed: ${names[2]}.`,
  );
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

test("Audit, Users and Files: the boxes say what the list shows after Back, and from the menu", async ({
  page,
  account,
}) => {
  test.setTimeout(90_000);
  const { seen, settled } = await open(page, account);
  await page.goto("./audit");
  const action = page.getByLabel("Action", { exact: true });
  const kind = page.getByLabel("Kind", { exact: true });
  await action.fill("sign_in");
  await kind.selectOption({ label: "People" });
  const filter = page.getByRole("button", { name: "Filter", exact: true });
  await filter.click();
  await expect(page).toHaveURL(/action=sign_in&actor_kind=person/);
  await expect(filter).toBeFocused();
  await settled();
  await page.goBack();
  await expect(page).not.toHaveURL(/action=/);
  await expect(action).toHaveValue("");
  await expect(kind).toHaveValue("");
  await page.goForward();
  await expect(action).toHaveValue("sign_in");
  await expect(kind).toHaveValue("person");
  await openFromMenu(page, "Audit");
  await expect(action).toHaveValue("");

  await page.goto("./admin/users");
  const search = page.getByLabel("Search users");
  await search.fill(suffix);
  await search.press("Enter");
  await expect(page).toHaveURL(/q=/);
  await settled();
  await page.goBack();
  await expect(page).not.toHaveURL(/q=/);
  await expect(search).toHaveValue("");

  await page.goto("./admin/files");
  const holds = page.getByLabel("Title holds");
  const form = page.getByLabel("Form", { exact: true });
  await holds.fill(suffix);
  await form.selectOption({ label: "Links" });
  await holds.press("Enter");
  await expect(page).toHaveURL(/title=/);
  await settled();
  await page.goBack();
  await expect(page).not.toHaveURL(/title=/);
  await expect(holds).toHaveValue("");
  await expect(form).toHaveValue("");
  await expectClean(page, seen);
});

test("Move offers every location of a site, past the first 1,000, and marks a draft", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  const region_ = await make(request, headers, "/regions", { name: `Region of many ${suffix}` });
  const site = await make(request, headers, "/sites", {
    name: `Site of many ${suffix}`,
    region_hid: region_.hid,
  });
  const room = await make(request, headers, "/locations", { name: "Room 1", site_hid: site.hid });
  const { seen } = await open(page, account);
  // The server's list, as long as no scenario makes one: 1,000 rooms, and a last one.
  await page.route(/\/api\/v1\/locations\?.*site_hid/, async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? 0);
    const items = Array.from({ length: offset === 0 ? 1000 : 2 }, (_, at) => ({
      hid: `made-up-${offset + at}`,
      path: `Region > Site > Rack ${String(offset + at).padStart(4, "0")}`,
      record_status: offset + at < 1000 ? "active" : "draft",
    }));
    await route.fulfill({ json: { items, total: 1001, limit: 1000, offset } });
  });
  await page.goto(`./geography/location/${room.hid}`);
  const into = region(page, "Move").getByLabel("In location");
  await expect(into.locator("option")).toHaveCount(1002);
  await expect(into.locator("option").last()).toHaveText("Region > Site > Rack 1000 (draft)");
  await expectClean(page, seen);
});

test("Roles, a group and Audit offer every account, past the first 1,000", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const team = await make(request, headers, "/user-groups", { name: `${suffix}-many` });
  const { seen } = await open(page, account);
  // The server's list, as long as no scenario makes one: 1,000 accounts, and a last one.
  await page.route(/\/api\/v1\/users\?/, async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? 0);
    const items = Array.from({ length: offset === 0 ? 1000 : 2 }, (_, at) => ({
      hid: `made-up-${offset + at}`,
      username: `user-${String(offset + at).padStart(4, "0")}`,
      kind: "person",
      record_status: "active",
      grants: [],
      groups: [],
      agents: [],
    }));
    await route.fulfill({ json: { items, total: 1001, limit: 1000, offset } });
  });
  for (const [path, label] of [
    ["./admin/roles", "User"],
    [`./admin/groups/${team.hid}`, "Add a member"],
    ["./audit", "Who"],
  ] as const) {
    await page.goto(path);
    const offered = page.getByLabel(label, { exact: true }).locator("option");
    // The first says that none is chosen.
    await expect(offered, path).toHaveCount(1002);
    await expect(offered.last(), path).toHaveText("user-1000");
  }
  await expectClean(page, seen);
});

test("Home: the components with no operator, and the list that the number opens, are as many", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = await session(request, account);
  // One that nobody is assigned to and that is no component yet: it has only been delivered.
  const hostname = `${suffix}-delivered`;
  await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  await make(request, headers, "/items", { hostname: `${suffix}-prod`, lifecycle_state: "Prod" });
  const { seen } = await open(page, account);
  // Other files make items meanwhile: the two are read again until none came between them.
  await expect(async () => {
    await page.goto("./");
    const line = page.getByTestId("unassigned");
    const count = Number(await line.getAttribute("data-count"));
    expect(count).toBeGreaterThan(0);
    await line.getByRole("link").first().click();
    await expect(page.getByTestId("grid-total")).toHaveText(
      count === 1 ? "1 item" : `${count.toLocaleString("en-US")} items`,
      { timeout: 5_000 },
    );
  }).toPass({ timeout: 60_000 });
  await expectClean(page, seen);
});

test("Settings: the address of a map is set to blank, as its form says it may be", async ({
  page,
  account,
}) => {
  const { seen } = await open(page, account);
  // Every file reads the setting (support.ts), so what is sent for it is answered here, as
  // the server answers it: nothing is stored.
  const key = "map_link";
  const sent: unknown[] = [];
  let blank = false;
  await page.route("**/api/v1/settings", async (route) => {
    const answer = await route.fetch();
    const all = (await answer.json()) as { key: string; value: unknown; is_default: boolean }[];
    await route.fulfill({
      response: answer,
      json: all.map((one) =>
        blank && one.key === key ? { ...one, value: "", is_default: false } : one,
      ),
    });
  });
  await page.route(`**/api/v1/settings/${key}`, async (route) => {
    const body = route.request().postDataJSON() as { value: unknown };
    sent.push(body.value);
    blank = true;
    await route.fulfill({ json: { key, value: body.value, is_default: false } });
  });
  await page.goto("./admin/settings");
  const row = page.getByTestId("settings").locator(`tr[data-setting="${key}"]`);
  await row.getByRole("button", { name: `Change ${key}` }).click();
  const form = page.getByTestId("setting-form");
  await expect(form).toContainText("It takes blank, or a web address");
  await form.getByLabel("New value").fill("");
  await form.getByRole("button", { name: "Set", exact: true }).click();
  await expect(page.getByText(`${key} set to blank.`)).toBeVisible();
  expect(sent).toEqual([""]);
  await expect(page.getByTestId(`value-${key}`)).toHaveText("Blank");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a new name saved on the page of one's own contact shows in the header and on Home at once", async ({
  page,
  account,
  request,
}) => {
  const own = await createAccount(request, `e2e-${suffix}-ada`, "inventory");
  madeAccounts.push(own.hid);
  const headers = await session(request, account);
  const contact = await make(request, headers, "/contacts", { name: `Ada ${suffix}` });
  const user = `./api/v1/users/${own.hid}`;
  const { row_version } = (await (await request.get(user, { headers })).json()) as {
    row_version: number;
  };
  const given = await request.patch(user, {
    headers,
    data: { row_version, contact_hid: contact.hid },
  });
  expect(given.status(), await given.text()).toBe(200);

  const { seen } = await open(page, own);
  const who = page.getByRole("banner").getByRole("link", { name: own.username });
  await expect(who).toHaveAttribute("title", `Ada ${suffix} (${own.username}): your profile`);
  await page.goto(`./contacts/${contact.hid}`);
  const name = page.getByLabel("Name (required)");
  await name.fill(`Kim ${suffix}`);
  // As the box writes a person's name once it is left (P-322).
  await name.blur();
  const renamed = await name.inputValue();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(who).toHaveAttribute("title", `${renamed} (${own.username}): your profile`);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Welcome, ${renamed}` })).toBeVisible();
  await expectClean(page, seen);
});

test("a new name saved on the page of one's own account shows in the header at once, and so does another contact", async ({
  page,
  request,
}) => {
  const own = await createAccount(request, `e2e-${suffix}-roe`, "admin", {
    name: `Sam Roe ${suffix}`,
  });
  madeAccounts.push(own.hid);
  const { seen } = await open(page, own);
  const who = page.getByRole("banner").getByRole("link", { name: own.username });
  await openUser(page, own);
  const person = region(page, "The person");
  const name = person.getByLabel("Name (required)").first();
  await name.fill(`Rex ${suffix}`);
  await name.blur();
  const renamed = await name.inputValue();
  await person.getByRole("button", { name: "Save on the contact" }).click();
  await expect(person.locator(".alert-ok")).toBeVisible();
  await expect(who).toHaveAttribute("title", `${renamed} (${own.username}): your profile`);
  await person.getByRole("radio", { name: "None", exact: true }).check();
  await person.getByRole("button", { name: "Remove its contact" }).click();
  await expect(person).toContainText("has no contact");
  await expect(who).not.toHaveAttribute("title", new RegExp(renamed));
  await expectClean(page, seen);
});

test("Items of this owner opens those that have the owner from their group too", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const owner = await make(request, headers, "/owners", { label: `${suffix}-team-of` });
  const group = await make(request, headers, "/device-groups", {
    name: `${suffix}-pair`,
    type: "cluster",
    owner_hid: owner.hid,
  });
  const item = (key: string, more: object = {}) =>
    make(request, headers, "/items", {
      hostname: `${suffix}-${key}`,
      lifecycle_state: "Prod",
      ...more,
    });
  await item("own", { owner_hid: owner.hid });
  const member = await item("of-the-group");
  const joined = await request.post(`./api/v1/device-groups/${group.hid}/members`, {
    headers,
    data: { members: [{ item_hid: member.hid }] },
  });
  expect(joined.ok(), await joined.text()).toBe(true);
  const { seen } = await open(page, account);
  await page.goto(`./owners/${owner.hid}`);
  await page.getByRole("link", { name: "Items of this owner" }).click();
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  await expectClean(page, seen);
});

test("a tag, a country and a contact that get a new name are said to be saved by it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  await make(request, headers, "/tags", { label: `old-${suffix}` });
  const kim = await createAccount(request, `e2e-${suffix}-named`, "viewer", {
    name: titled(`Kim ${suffix}`),
  });
  madeAccounts.push(kim.hid);
  // One of the codes that ISO 3166-1 keeps for private use, that the list does not hold.
  const listed = await request.get("./api/v1/countries", { headers });
  const held = ((await listed.json()) as Array<{ code: string }>).map((one) => one.code);
  const code = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]
    .map((letter) => `X${letter}`)
    .find((one) => !held.includes(one));
  const land = await make(request, headers, "/countries", { code, name: `Old Land ${suffix}` });
  const { seen, settled } = await open(page, account);

  await page.goto("./admin/tags");
  await page.getByRole("button", { name: `Edit the tag old-${suffix}` }).click();
  const label = page.getByTestId("tag-form").getByLabel("Label (required)");
  await label.fill(`new-${suffix}`);
  await label.press("Enter");
  await expect(page.getByText(`Tag new-${suffix} saved.`)).toBeVisible();

  await page.goto("./admin/choices?list=countries");
  const row = page.getByRole("row").filter({ hasText: `Old Land ${suffix}` });
  await row.getByRole("button", { name: /^(Edit|Change)/ }).click();
  const name = page.getByTestId("country-form").getByLabel("Name (required)");
  await name.fill(`New Land ${suffix}`);
  await name.press("Enter");
  await expect(page.getByText(`New Land ${suffix} saved.`)).toBeVisible();
  const gone = await request.delete(`./api/v1/countries/${land.hid}`, { headers });
  expect(gone.status()).toBe(204);

  await openUser(page, kim);
  const person = page.locator('section[aria-labelledby="person-details"]');
  await settled();
  await person.getByLabel("Name (required)").fill(titled(`Sam ${suffix}`));
  await person.getByRole("button", { name: "Save on the contact" }).click();
  await expect(page.getByText(`Contact ${titled(`Sam ${suffix}`)} saved.`)).toBeVisible();
  await expectClean(page, seen);
});

test("the box of a group pressed again while its change is out is not sent, and says so", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const team = await make(request, headers, "/user-groups", { name: `${suffix}-again` });
  const kim = await createAccount(request, `e2e-${suffix}-again`, "viewer");
  madeAccounts.push(kim.hid);
  const { seen, settled } = await open(page, account);
  await openUser(page, kim);
  const box = region(page, "Groups").locator(`[data-group="${suffix}-again"]`);
  await expect(box).toBeVisible();
  await settled();
  const path = new RegExp(`/api/v1/user-groups/${team.hid}/members/`);
  const adding = await hold(page, "PUT", path);
  await box.getByRole("checkbox").click();
  await expect(box).toContainText("Adding…");
  await box.getByRole("checkbox").click();
  await expect(box.locator(".alert-warn")).toHaveText(
    "Not sent: another change is under way. Try again.",
  );
  await expect(box.locator(".field-error")).toHaveCount(0);
  adding();
  await expect(box).not.toContainText("Adding…");
  await expect(box.locator(".alert")).toHaveCount(0);
  await expect(box.getByRole("checkbox")).toBeChecked();
  expect(adding.asked()).toBe(1);
  await expectClean(page, seen);
});

test("the addresses not in the lists, fewer than they were, show their last page", async ({
  page,
  account,
}) => {
  const { seen } = await open(page, account);
  // The server's list: 101 values, and 100 once somebody has put the last one right.
  let past = false;
  await page.route(/\/api\/v1\/places\/unlisted-addresses\?/, async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? 0);
    const items = Array.from({ length: offset === 0 ? 100 : 0 }, (_, at) => ({
      hid: `made-up-${at}`,
      field: "country",
      level: "site",
      name: `Site ${at}`,
      path: `Region > Site ${at}`,
      record_status: "active",
      set: "street",
      value: "Nowhere",
    }));
    const total = offset === 0 && !past ? 101 : 100;
    if (offset > 0) past = true;
    await route.fulfill({ json: { items, total, limit: 100, offset } });
  });
  await page.goto("./admin/choices?list=countries");
  const part = page.getByTestId("unlisted-addresses");
  await expect(part.getByTestId("unlisted-row")).toHaveCount(100);
  await part.getByRole("button", { name: "Next" }).click();
  await expect.poll(() => past).toBe(true);
  await expect(part.getByTestId("unlisted-row")).toHaveCount(100);
  await expectClean(page, seen);
});
