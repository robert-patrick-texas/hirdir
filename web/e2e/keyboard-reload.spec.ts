// The browser scenarios of 0.9.27 for where the keyboard is after a press that takes its own
// button away, or disables it (P-384, as P-360 has it for Save):
//
//   Reload, pressed with the keyboard under a stale refusal, goes with the refusal. The
//   keyboard stays in the form, at the next field or button after where the refusal stood:
//   a form of details, a move to another state and a retirement on an item's page, and
//   Clear the members seen on a stack's page, past the buttons that sort its table. A form
//   beneath a row that the page makes anew for the record read again takes it in its first
//   field, and a dialog keeps it. A pointer gets no ring. A press made after Reload, before
//   the newer record has come, sends nothing and says so, and whoever has put the keyboard
//   elsewhere meanwhile keeps it there. Those words offer Reload, as the item read again may
//   not come.
//
//   The members seen of a stack are sent with the stack's version, as every form of a
//   record's page: their stale refusal goes once another form's Reload reads the stack.
//
//   Record of "Record the hardware seen", Make <item> its host and Make the stack are
//   disabled while their change is under way: the keyboard stays at the foot of their form,
//   as with Record what is seen, and at what the item runs on once the host is made.
//
// Each is done by the keyboard, and looked at once the page has read all that it reads.
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes. The accounts it makes are put away at its end.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { expectKeyboardOn, keyboardOn, open, press } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change, goAhead, makePerson, putAway, read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

const suffix = mark("keyboard-reload");
const madeAccounts: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await putAway(
    request,
    await session(request, await accounts.of("keyboard-reload")),
    madeAccounts,
  );
});

/** Somebody else changes the item's comments, which no form here shows. */
let changes = 0;
async function changeItem(request: APIRequestContext, headers: Headers, path: string) {
  changes += 1;
  await change(request, headers, "patch", path, {
    comments: `Changed by another admin ${suffix}, change ${changes}`,
  });
}

/** An item of the file's own, delivered, with its page open and read whole. */
async function openNewItem(
  page: Page,
  request: APIRequestContext,
  headers: Headers,
  settled: () => Promise<void>,
  key: string,
) {
  const hostname = `${suffix}-${key}`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  await page.goto(`./items/${item.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: hostname })).toBeVisible();
  await settled();
  return `/items/${item.hid}`;
}

/** Press Reload with the keyboard, and wait for the record read again. */
async function reloadByKeyboard(page: Page, part: Locator, path: string): Promise<void> {
  const reread = answer(page, "GET", path);
  await press(part.getByRole("button", { name: "Reload", exact: true }));
  expect((await reread).status()).toBe(200);
}

test("Reload, pressed with the keyboard, leaves it at the next field or button of its form, and a pointer gets no ring", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  const path = await openNewItem(page, request, headers, settled, "next");

  // Pressed with a pointer, Reload leaves no ring.
  const condition = region(page, "Record the condition");
  await changeItem(request, headers, path);
  await condition.getByLabel("Condition").selectOption({ index: 1 });
  const pointed = answer(page, "PATCH", path);
  await condition.getByRole("button", { name: "Save condition" }).click();
  expect((await pointed).status()).toBe(409);
  const reread = answer(page, "GET", path);
  await condition.getByRole("button", { name: "Reload", exact: true }).click();
  expect((await reread).status()).toBe(200);
  await settled();
  await expect(page.locator(":focus-visible")).toHaveCount(0);

  // A form of details: the keyboard goes to its first field.
  await changeItem(request, headers, path);
  await condition.getByLabel("Condition").selectOption({ index: 1 });
  const refused = answer(page, "PATCH", path);
  await press(condition.getByRole("button", { name: "Save condition" }));
  expect((await refused).status()).toBe(409);
  await reloadByKeyboard(page, condition, path);
  await expectKeyboardOn(page, settled, condition.getByLabel("Condition"));

  // A move to another state: to the state to move to.
  const moving = region(page, "Move to another state");
  await changeItem(request, headers, path);
  await moving.getByLabel("Move to").selectOption("Assigned");
  const moved = answer(page, "POST", `${path}/transition`);
  await press(moving.getByRole("button", { name: "Move", exact: true }));
  expect((await moved).status()).toBe(409);
  await reloadByKeyboard(page, moving, path);
  await expectKeyboardOn(page, settled, moving.getByLabel("Move to"));

  // A retirement, which has buttons alone: to its button.
  const retire = region(page, "Retire");
  await changeItem(request, headers, path);
  await press(retire.getByRole("button", { name: "Retire item" }));
  const retired = answer(page, "POST", `${path}/retire`);
  await press(page.getByRole("dialog").getByRole("button", { name: "Retire item" }));
  expect((await retired).status()).toBe(409);
  await reloadByKeyboard(page, retire, path);
  await expectKeyboardOn(page, settled, retire.getByRole("button", { name: "Retire item" }));
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 POST", "409 POST"]);
});

test("a press after Reload, before the newer item has come, sends nothing and says so, and whoever goes elsewhere meanwhile stays there", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const path = await openNewItem(page, request, headers, settled, "early");
  const moving = region(page, "Move to another state");
  await changeItem(request, headers, path);
  await moving.getByLabel("Move to").selectOption("Assigned");
  const refused = answer(page, "POST", `${path}/transition`);
  await press(moving.getByRole("button", { name: "Move", exact: true }));
  expect((await refused).status()).toBe(409);

  // The item read again comes late: the move pressed meanwhile is not sent.
  let sent = 0;
  page.on("request", (one) => {
    if (one.method() === "POST" && one.url().endsWith(`${path}/transition`)) sent += 1;
  });
  const reading = await hold(page, "GET", `**/api/v1${path}`);
  await press(moving.getByRole("button", { name: "Reload", exact: true }));
  await expect.poll(reading.asked).toBe(1);
  await expect(moving.getByLabel("Move to")).toBeFocused();
  await moving.getByLabel("Move to").selectOption("Assigned");
  await press(moving.getByRole("button", { name: "Move", exact: true }));
  const said = moving.locator(".alert-error");
  await expect(said.locator("p").first()).toHaveText(
    "The record was being read again. Your change was not sent. Look at the record, then make your change again.",
  );
  expect(sent).toBe(0);
  // Where the item read again does not come, Reload asks for it again.
  await expect(said.getByRole("button", { name: "Reload", exact: true })).toBeVisible();

  // Whoever goes elsewhere before the item comes stays there, and the words stay.
  const find = page.getByRole("searchbox", { name: "Find an item" });
  await find.focus();
  const reread = answer(page, "GET", path);
  reading();
  expect((await reread).status()).toBe(200);
  await settled();
  await expect(find).toBeFocused();
  await expect(said).toContainText("Your change was not sent.");
  const done = answer(page, "POST", `${path}/transition`);
  await moving.getByRole("button", { name: "Move", exact: true }).click();
  expect((await done).status()).toBe(200);
  await expect(page.getByTestId("state")).toHaveText("Assigned");
  expect(sent).toBe(1);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 POST"]);
});

test("a form beneath a row that Reload makes anew takes the keyboard in its first field, and a dialog keeps it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const hostname = `${suffix}-member`;
  const member = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const name = `${suffix}-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: [{ item_hid: member.hid }],
  });
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  await press(page.getByRole("button", { name: `Change the membership of ${hostname}` }));
  const form = page.getByRole("region", { name: `The membership of ${hostname}` });
  await form.getByLabel("Position").fill("2");
  const { items } = await read<{ items: Array<{ hid: string; row_version: number }> }>(
    request,
    headers,
    `/device-groups/${stack.hid}/members`,
  );
  const [membership] = items as [{ hid: string; row_version: number }];
  const changed = await request.patch(
    `./api/v1/device-groups/${stack.hid}/members/${membership.hid}`,
    { headers, data: { row_version: membership.row_version, joined_on: "2020-01-02" } },
  );
  expect(changed.status(), await changed.text()).toBe(200);
  const refused = answer(page, "PATCH", `/device-groups/${stack.hid}/members/${membership.hid}`);
  await press(form.getByRole("button", { name: /^Save/ }));
  expect((await refused).status()).toBe(409);
  const reread = answer(page, "GET", `/device-groups/${stack.hid}/members`);
  await press(form.getByRole("button", { name: "Reload", exact: true }));
  expect((await reread).status()).toBe(200);
  await expectKeyboardOn(page, settled, form.getByLabel("Role"));
  await expect(form.getByLabel("Joined on")).toHaveValue("2020-01-02");

  // A user's retirement asks in a dialog: Reload leaves the keyboard in it.
  const ida = await makePerson(request, headers, suffix, "ida");
  madeAccounts.push(ida.user.hid);
  const path = `/users/${ida.user.hid}`;
  await page.goto(`./admin/users/${ida.user.hid}`);
  await expect(page.getByRole("heading", { level: 1, name: ida.user.username })).toBeVisible();
  await press(region(page, "Retire").getByRole("button", { name: "Retire account" }));
  const ask = page.getByTestId("retire-person");
  await settled();
  await change(request, headers, "patch", path, { notes: `Changed by another admin ${suffix}` });
  const stale = answer(page, "POST", `${path}/retire`);
  await press(goAhead(ask));
  expect((await stale).status()).toBe(409);
  await press(ask.getByRole("button", { name: "Reload", exact: true }));
  await settled();
  expect(await keyboardOn(page), "the keyboard is lost to the page").not.toBeNull();
  await expect(ask.locator(":focus")).toHaveCount(1);
  await expectClean(page, seen, ["409 PATCH", "409 POST"]);
});

test("the members seen of a stack: a stale refusal goes once Details' Reload reads the stack, and their own Reload leaves the keyboard at Clear", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const hostname = `${suffix}-seen-member`;
  const member = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const name = `${suffix}-seen-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: [{ item_hid: member.hid }],
  });
  const path = `/device-groups/${stack.hid}`;
  await change(request, headers, "patch", path, {
    observed_members: [{ position: 1, vendor: `Vendor ${suffix}`, role: "master" }],
  });
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  const part = page.getByTestId("members-seen");
  const clear = part.getByRole("button", { name: "Clear the members seen" });
  const said = part.locator(".alert-error");

  // Refused as stale; Details is refused too, and its Reload reads the stack: the refusal of
  // the members seen goes, as there is a newer stack to clear them on.
  await change(request, headers, "patch", path, { expected_members: 2 });
  const refused = answer(page, "PATCH", path);
  await clear.click();
  expect((await refused).status()).toBe(409);
  await expect(said).toContainText("This record has changed.");
  const details = region(page, "Details").locator("form");
  const alsoRefused = answer(page, "PATCH", path);
  await details.locator('[name="fqdn"]').fill(`${suffix}.example.net`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await alsoRefused).status()).toBe(409);
  const reread = answer(page, "GET", path);
  await details.getByRole("button", { name: "Reload", exact: true }).click();
  expect((await reread).status()).toBe(200);
  await expect(said).toHaveCount(0);

  // Refused again, and Reload pressed with the keyboard: it stays at Clear, past the buttons
  // that sort the table.
  await change(request, headers, "patch", path, { expected_members: 3 });
  const again = answer(page, "PATCH", path);
  await press(clear);
  expect((await again).status()).toBe(409);
  const readAgain = answer(page, "GET", path);
  await press(part.getByRole("button", { name: "Reload", exact: true }));
  expect((await readAgain).status()).toBe(200);
  await expectKeyboardOn(page, settled, clear);
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 PATCH"]);
});

/** The models the hardware scenario makes its items of. */
async function models(request: APIRequestContext, headers: Headers) {
  const vendor = (await make(request, headers, "/vendors", { name: `Example Systems ${suffix}` }))
    .hid;
  const entry = async (pid: string, more: Record<string, string>) =>
    (await make(request, headers, "/catalog-entries", { vendor_hid: vendor, pid, ...more })).hid;
  return {
    box: await entry(`SRV-${suffix}`, { model_name: `Example Server ${suffix}` }),
    vm: await entry(`VM-${suffix}`, { kind: "virtual_machine" }),
    switch: await entry(`SW-${suffix}`, { model_name: `Edge Switch ${suffix}`, type: "switch" }),
  };
}

test("Record the hardware seen, Make its host and Make the stack, pressed with the keyboard, keep it at their foot", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  const made = await models(request, headers);

  // Record of the hardware seen: at its foot while it is under way, and at the button that
  // opened the form once it has closed.
  const path = await openNewItem(page, request, headers, settled, "hardware");
  await press(
    region(page, "Hardware seen").getByRole("button", { name: "Record the hardware seen" }),
  );
  const form = region(page, "Record the hardware seen");
  await form.getByLabel("Vendor seen").fill(`Vendor ${suffix}`);
  const recording = await hold(page, "PATCH", `**/api/v1${path}`);
  await press(form.getByRole("button", { name: "Record", exact: true }));
  await expect.poll(recording.asked).toBe(1);
  await expect(form.locator(".actions")).toBeFocused();
  const recorded = answer(page, "PATCH", path);
  recording();
  expect((await recorded).status()).toBe(200);
  await expectKeyboardOn(
    page,
    settled,
    region(page, "Hardware seen").getByRole("button", { name: "Record the hardware seen" }),
  );
  await page.unrouteAll({ behavior: "wait" });

  // Make <server> its host, of an item installed in it: at what the item runs on.
  const server = `${suffix}-esx`;
  const serverHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.box,
      hostname: server,
      lifecycle_state: "Prod",
    })
  ).hid;
  const vm = `${suffix}-vm`;
  const vmHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.vm,
      hostname: vm,
      parent_item_hid: serverHid,
    })
  ).hid;
  await page.goto(`./items/${vmHid}`);
  await expect(page.getByRole("heading", { level: 1, name: vm })).toBeVisible();
  await settled();
  const hosted = answer(page, "PATCH", `/items/${vmHid}`);
  await press(page.getByRole("button", { name: `Make ${server} its host` }));
  expect((await hosted).status()).toBe(200);
  await expect(page.getByTestId("runs-on").getByTestId("host-link")).toHaveText(server);
  await expectKeyboardOn(page, settled, page.getByTestId("runs-on"));

  // Make the stack, refused as stale: at the foot of its form.
  const name = `${suffix}-sw`;
  const switchHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.switch,
      hostname: name,
      // Known by more than its host name, which the stack takes (P-243).
      serial_number: `LAB${suffix.slice(-6).toUpperCase()}`,
      lifecycle_state: "Prod",
    })
  ).hid;
  const switchPath = `/items/${switchHid}`;
  await page.goto(`.${switchPath}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  const stack = page.getByRole("region", { name: "Make it a stack" });
  await stack.getByLabel("Name of the stack").fill(`${suffix}-stk`);
  await settled();
  await changeItem(request, headers, switchPath);
  const refused = answer(page, "POST", `${switchPath}/make-stack`);
  await press(stack.getByRole("button", { name: "Make the stack" }));
  expect((await refused).status()).toBe(409);
  await expectKeyboardOn(page, settled, stack.locator(".actions"));
  await expectClean(page, seen, ["409 POST"]);
});
