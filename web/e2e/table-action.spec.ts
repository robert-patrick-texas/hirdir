// The browser scenarios of 0.9.27 for a button that one action of its table serves, for
// every row (P-386 (2)): Make primary of an address on an item's page, Up of a value of a
// list of choices, and the boxes of the external systems an item is registered with. The
// steps are in tableActionSteps.ts, which settings.spec.ts shares for Return to its default.
//
//   The action takes the version and the HID of the row pressed, at the press. Refused over
//   another's change, a row's button says so in its row, next to the button, with Reload;
//   the boxes say so above the boxes. The refusal goes once the page reads that row newer
//   by another form's save. A press after Reload, before the row read again has come, is not
//   sent. A stale refusal after a press whose answer was lost says so. Down, refused because
//   somebody else changed the value below, moves the value once Reload has read the list. A
//   press in another row while a change is under way is not sent, and that row says so. Down
//   pressed again before the list is read after the first is not sent, and says so.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark is
// in the name of every record it makes, through the API as that Admin. It makes no account.
// Rule 5: each scenario of a list of choices adds two values to the list
// `replacement_reason`, which no other file changes, never offered, as they are not active,
// moves one of them and removes both at the end.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { openDetails } from "./itemSteps";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";
import { NOT_SENT, ofPath, refusal, sharedActionSteps } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("table-action");
});

/** Somebody else changes a record, at the version that `readFrom` gives of it now. */
async function changeIt(
  request: APIRequestContext,
  headers: Headers,
  path: string,
  readFrom: string,
  data: Record<string, unknown>,
): Promise<void> {
  const got = await read<unknown>(request, headers, readFrom);
  const hid = path.split("/").at(-1);
  const rows = (Array.isArray(got) ? got : [got]) as Array<{ hid: string; row_version: number }>;
  const row = rows.find((one) => one.hid === hid);
  expect(row, `${hid} in ${readFrom}`).toBeDefined();
  const changed = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: row?.row_version, ...data },
  });
  expect(changed.status(), `patch ${path}: ${await changed.text()}`).toBe(200);
}

test("Make primary on an address's row says its stale refusal in the row, which goes once the row is read newer, sends nothing after Reload until it is read, and says when its answer before was lost", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", {
    hostname: `${id}-switch`,
    lifecycle_state: "Delivered",
  });
  const networks = [
    await make(request, headers, "/networks", { label: `Net A ${id}`, kind: "vrf" }),
    await make(request, headers, "/networks", { label: `Net B ${id}`, kind: "vrf" }),
  ];
  const [first, second] = ["2001:db8:6::1", "2001:db8:6::2"];
  const primary = await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: first,
    role: "management",
    is_primary: true,
  });
  const address = await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: second,
    role: "management",
  });
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${item.hid}`);
  const part = region(page, "Addresses");
  const row = part.locator(`tr[data-address="${second}"]`);
  const button = row.getByRole("button", { name: /^Make .* primary/ });
  await expect(button).toBeVisible();
  await settled();
  const path = `/addresses/${address.hid}`;
  let turn = 0;
  await sharedActionSteps(page, {
    button,
    key: "Enter",
    said: row.locator("td.row-actions"),
    method: "PATCH",
    path,
    // Somebody else puts it in another network, which leaves it a management address.
    change: () => {
      turn += 1;
      return changeIt(request, headers, path, path, { network_hid: networks[turn % 2]?.hid });
    },
    // The other address is changed in its form: the addresses are read again.
    nudge: async () => {
      await part
        .locator(`tr[data-address="${first}"]`)
        .getByRole("button", { name: /^Change the address / })
        .click();
      const form = page.locator('section[aria-labelledby="edit-address"]');
      await form.getByLabel("Network").selectOption({ label: `Net A ${id}` });
      const saved = answer(page, "PATCH", `/addresses/${primary.hid}`);
      const reread = answer(page, "GET", "/addresses");
      await form.getByRole("button", { name: "Save address" }).click();
      expect((await saved).status()).toBe(200);
      expect((await reread).status()).toBe(200);
    },
    reread: "/addresses",
  });
  // The press whose answer was lost was stored: the address is the primary.
  await expect(button).toHaveCount(0);
  await expect(row.locator("td[data-primary]")).toHaveCount(1);
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 PATCH"]);
});

test("Up on a value of a list of choices says its stale refusal in the row, which goes once the row is read newer, sends nothing after Reload until it is read, and says when its answer before was lost", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const list = "replacement_reason";
  const listed = `/choices?list=${list}`;
  const after = (await read<Array<{ sort: number }>>(request, headers, listed)).reduce(
    (highest, choice) => Math.max(highest, choice.sort),
    0,
  );
  const values = [`first_${id.replace(/-/g, "_")}`, `second_${id.replace(/-/g, "_")}`];
  const made: string[] = [];
  for (const [place, value] of values.entries()) {
    const choice = await make(request, headers, "/choices", {
      list,
      value,
      label: `Label ${place + 1} ${id}`,
      sort: after + 10 * (place + 1),
      active: false,
    });
    made.push(choice.hid);
  }
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const rowOf = (value: string) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name: value, exact: true }) });
    const row = rowOf(values[1] ?? "");
    const up = row.getByRole("button", { name: `Move ${values[1]} up` });
    await expect(up).toBeEnabled();
    await settled();
    const path = `/choices/${made[1]}`;
    let turn = 0;
    await sharedActionSteps(page, {
      button: up,
      key: "Enter",
      said: row.locator("td.row-actions"),
      method: "PATCH",
      path,
      change: () => {
        turn += 1;
        return changeIt(request, headers, path, listed, { label: `Theirs ${turn} ${id}` });
      },
      // The label of the other value is saved in its row: the list is read again.
      nudge: async () => {
        const other = rowOf(values[0] ?? "");
        await other.getByLabel(`Label of ${values[0]}`).fill(`Mine ${id}`);
        const saved = answer(page, "PATCH", `/choices/${made[0]}`);
        const reread = answer(page, "GET", "/choices");
        await other.getByRole("button", { name: "Save", exact: true }).click();
        expect((await saved).status()).toBe(200);
        expect((await reread).status()).toBe(200);
      },
      reread: "/choices",
    });
    seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
    await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 PATCH"]);
  } finally {
    for (const hid of made) {
      const gone = await request.delete(`./api/v1/choices/${hid}`, { headers });
      expect(gone.status(), await gone.text()).toBe(204);
    }
  }
});

// A move gives the list a new order, and sends a change of each value whose place number then
// differs. The value below is sent first when one moves down.
test("Down, refused because somebody else changed the value below, moves the value after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = "replacement_reason";
  const listed = `/choices?list=${list}`;
  const after = (await read<Array<{ sort: number }>>(request, headers, listed)).reduce(
    (highest, choice) => Math.max(highest, choice.sort),
    0,
  );
  // Two values of one place number stay in the order of their values: the upper one first.
  const values = [`move_a_${id.replace(/-/g, "_")}`, `move_b_${id.replace(/-/g, "_")}`];
  const made: string[] = [];
  for (const [place, value] of values.entries()) {
    const choice = await make(request, headers, "/choices", {
      list,
      value,
      label: `Label ${place + 1} ${id}`,
      sort: after + 10 * (place + 1),
      active: false,
    });
    made.push(choice.hid);
  }
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const rowOf = (value: string) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name: value, exact: true }) });
    const [upper, lower] = [values[0] ?? "", values[1] ?? ""];
    const row = rowOf(upper);
    const down = row.getByRole("button", { name: `Move ${upper} down` });
    await expect(down).toBeEnabled();
    await settled();
    const below = `/choices/${made[1]}`;
    await changeIt(request, headers, below, listed, { label: `Theirs ${id}` });
    const refused = answer(page, "PATCH", below);
    await down.click();
    expect((await refused).status()).toBe(409);
    await expect(row.locator(".alert > p").first()).toContainText("Record changed.");
    const reread = answer(page, "GET", "/choices");
    await row.getByRole("button", { name: "Reload", exact: true }).click();
    expect((await reread).status()).toBe(200);
    await expect(rowOf(lower).getByLabel(`Label of ${lower}`)).toHaveValue(`Theirs ${id}`);

    // The list as it is now: the move is sent, and the value goes below the other.
    const moved = answer(page, "PATCH", below);
    await down.click();
    expect((await moved).status()).toBe(200);
    await expect(page.getByText(`${upper} moved.`)).toBeVisible();
    await expect(row.locator(".alert")).toHaveCount(0);
    const order = await read<Array<{ value: string }>>(request, headers, listed);
    const places = order.map((choice) => choice.value);
    expect(places.indexOf(upper)).toBeGreaterThan(places.indexOf(lower));
    await expectClean(page, seen, ["409 PATCH"]);
  } finally {
    for (const hid of made) {
      const gone = await request.delete(`./api/v1/choices/${hid}`, { headers });
      expect(gone.status(), await gone.text()).toBe(204);
    }
  }
});

// Review of round 3, pages-1: a value moved up to the first place, numbered 10 already, keeps
// its number. The move sends only the values whose number changes, so the stale refusal is of
// the value above, and Reload leaves the value pressed at the version it had.
test("Up of a value that keeps its place number, refused because somebody else changed the value above, moves the value after Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = "replacement_reason";
  const listed = `/choices?list=${list}`;
  // The value above is first of all, and the value pressed second, numbered 10: before every
  // value of the list numbered 10 too, as its value comes first.
  const [above, pressed] = [`b_${id.replace(/-/g, "_")}`, `a_${id.replace(/-/g, "_")}`];
  const made: string[] = [];
  for (const [value, sort] of [
    [above, -10],
    [pressed, 10],
  ] as const) {
    const choice = await make(request, headers, "/choices", {
      list,
      value,
      label: `Label ${value}`,
      sort,
      active: false,
    });
    made.push(choice.hid);
  }
  try {
    const first = await read<Array<{ value: string }>>(request, headers, listed);
    expect(first.slice(0, 2).map((choice) => choice.value)).toEqual([above, pressed]);
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const rowOf = (value: string) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name: value, exact: true }) });
    const row = rowOf(pressed);
    const up = row.getByRole("button", { name: `Move ${pressed} up` });
    await expect(up).toBeEnabled();
    await settled();
    const upper = `/choices/${made[0]}`;
    await changeIt(request, headers, upper, listed, { label: `Theirs ${id}` });
    const refused = answer(page, "PATCH", upper);
    await up.click();
    expect((await refused).status()).toBe(409);
    await expect(row.locator(".alert > p").first()).toContainText("Record changed.");
    const reread = answer(page, "GET", "/choices");
    await row.getByRole("button", { name: "Reload", exact: true }).click();
    expect((await reread).status()).toBe(200);
    await expect(rowOf(above).getByLabel(`Label of ${above}`)).toHaveValue(`Theirs ${id}`);

    // The list as it is now: the move is sent, and the value goes above the other.
    const moved = answer(page, "PATCH", upper);
    await up.click();
    expect((await moved).status()).toBe(200);
    await expect(page.getByText(`${pressed} moved.`)).toBeVisible();
    await expect(row.locator(".alert")).toHaveCount(0);
    const order = await read<Array<{ value: string }>>(request, headers, listed);
    expect(order.slice(0, 2).map((choice) => choice.value)).toEqual([pressed, above]);
    await expectClean(page, seen, ["409 PATCH"]);
  } finally {
    for (const hid of made) {
      const gone = await request.delete(`./api/v1/choices/${hid}`, { headers });
      expect(gone.status(), await gone.text()).toBe(204);
    }
  }
});

// A person's own second change: the list read again after the first comes late, and the second
// was sent at the versions before it, and refused as someone else's change (P-386).
test("Down pressed twice moves the value once until the list is read again, says that it is still loading, and then moves it again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = "replacement_reason";
  const listed = `/choices?list=${list}`;
  const after = (await read<Array<{ sort: number }>>(request, headers, listed)).reduce(
    (highest, choice) => Math.max(highest, choice.sort),
    0,
  );
  const values = ["a", "b", "c"].map((name) => `twice_${name}_${id.replace(/-/g, "_")}`);
  const made: string[] = [];
  for (const [place, value] of values.entries()) {
    const choice = await make(request, headers, "/choices", {
      list,
      value,
      label: `Label ${place + 1} ${id}`,
      sort: after + 10 * (place + 1),
      active: false,
    });
    made.push(choice.hid);
  }
  const order = async () =>
    (await read<Array<{ value: string }>>(request, headers, listed))
      .map((choice) => choice.value)
      .filter((value) => values.includes(value));
  const [first, second, third] = values as [string, string, string];
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const row = page
      .locator("tr")
      .filter({ has: page.getByRole("rowheader", { name: first, exact: true }) });
    const down = row.getByRole("button", { name: `Move ${first} down` });
    await expect(down).toBeEnabled();
    await settled();
    const reading = await hold(page, "GET", ofPath("/choices"));
    await down.click();
    await expect(page.getByText(`${first} moved.`)).toBeVisible();
    await expect.poll(reading.asked).toBeGreaterThan(0);
    expect(await order()).toEqual([second, first, third]);

    let sent = 0;
    page.on("request", (one) => {
      if (one.method() === "PATCH") sent += 1;
    });
    await down.click();
    await expect(refusal(row)).toHaveText(NOT_SENT);
    await expect(row.getByRole("button", { name: "Reload", exact: true })).toBeVisible();
    expect(sent).toBe(0);

    // The list is read: the words stay, as the value was not moved, until the next press.
    const reread = answer(page, "GET", "/choices");
    reading();
    expect((await reread).status()).toBe(200);
    await expect(page.locator("tbody tr").last().getByRole("rowheader")).toHaveText(third);
    await expect(row).toHaveCount(1);
    await expect(refusal(row)).toHaveText(NOT_SENT);
    const moved = answer(page, "PATCH", `/choices/${made[0]}`);
    await down.click();
    expect((await moved).status()).toBe(200);
    await expect(page.getByText(`${first} moved.`)).toBeVisible();
    await expect(row.locator(".alert")).toHaveCount(0);
    expect(await order()).toEqual([second, third, first]);
    await page.unrouteAll({ behavior: "wait" });
    await expectClean(page, seen);
  } finally {
    for (const hid of made) {
      const gone = await request.delete(`./api/v1/choices/${hid}`, { headers });
      expect(gone.status(), await gone.text()).toBe(204);
    }
  }
});

test("a box of the external systems says its stale refusal above the boxes, which goes once the registration is read newer, sends nothing after Reload until it is read, and says when its answer before was lost", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const maker = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EN-48P-${id}`,
    type: "switch",
  });
  const poller = `Poller ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
    vendor_hid: maker.hid,
    shows_on: ["items"],
  });
  const item = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-switch`,
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: item.hid,
    status: "pending",
  });
  const { seen, settled } = await open(page, account);
  const itemPath = `/items/${item.hid}`;
  await page.goto(`.${itemPath}`);
  const part = region(page, "External systems");
  const box = part
    .getByRole("group", { name: "Registered with" })
    .getByRole("checkbox", { name: poller, exact: true });
  await expect(box).toBeVisible();
  await settled();
  const path = `/registrations/${registration.hid}`;
  let turn = 0;
  await sharedActionSteps(page, {
    // The box is ticked as the registration is pending: a press clears it.
    button: box,
    key: "Space",
    said: part.locator(".system-boxes"),
    method: "PATCH",
    path,
    change: () => {
      turn += 1;
      return changeIt(request, headers, path, path, { external_id: `R-${turn}` });
    },
    // The item's Details are saved: the page reads the registrations again.
    nudge: async () => {
      const details = (await openDetails(page)).locator("form");
      const saved = answer(page, "PATCH", itemPath);
      const reread = answer(page, "GET", "/registrations");
      await details.getByLabel("Comments", { exact: true }).fill(`Changed here ${id}`);
      await details.getByRole("button", { name: "Save", exact: true }).click();
      expect((await saved).status()).toBe(200);
      expect((await reread).status()).toBe(200);
    },
    reread: "/registrations",
  });
  // The press whose answer was lost was stored: the item is no longer registered with it.
  await expect(box).not.toBeChecked();
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_RESET/.test(line));
  await expectClean(page, seen, ["409 PATCH", "409 PATCH", "409 PATCH"]);
});

/** A row of a table, and the record its button changes, under /api/v1. */
interface Pressed {
  row: Locator;
  path: string;
}

/**
 * A button of a row pressed by the keyboard while the same button of another row has its change
 * under way: it is not sent, and the row says so until it is pressed again, which takes from
 * the first row what it was given.
 */
async function notSentMeanwhile(
  page: Page,
  settled: () => Promise<void>,
  c: { name: RegExp; first: Pressed; second: Pressed; reread: string },
): Promise<void> {
  const buttonOf = ({ row }: Pressed) => row.getByRole("button", { name: c.name });
  const [first, second] = [buttonOf(c.first), buttonOf(c.second)];
  await expect(second).toBeVisible();
  await settled();
  let sent = 0;
  page.on("request", (one) => {
    if (one.method() === "PATCH" && ofPath(c.second.path).test(one.url())) sent += 1;
  });
  const changing = await hold(page, "PATCH", ofPath(c.first.path));
  await first.click();
  await expect.poll(changing.asked).toBe(1);

  // Pressed by the keyboard, the other row says so in orange, and its button keeps the keyboard.
  const told = c.second.row.locator(".alert-warn");
  await second.focus();
  await page.keyboard.press("Enter");
  await expect(told).toHaveText("Not sent: another change is under way. Try again.");
  await expect(second).toBeFocused();
  await expect(c.first.row.locator(".alert")).toHaveCount(0);
  expect(sent).toBe(0);

  // The change under way is made, and the words stay, as the press was not.
  const reread = answer(page, "GET", c.reread);
  changing();
  expect((await reread).status()).toBe(200);
  await expect(first).toHaveCount(0);
  await expect(told).toHaveCount(1);
  const saved = answer(page, "PATCH", c.second.path);
  await page.keyboard.press("Enter");
  expect((await saved).status()).toBe(200);
  await expect(second).toHaveCount(0);
  await expect(page.locator("table .alert")).toHaveCount(0);
  expect(sent).toBe(1);
  await page.unrouteAll({ behavior: "wait" });
}

// 0.9.27, the owner's answer of 2026-12-18: one change of a table at a time. The button of
// another row stays enabled, as it holds the keyboard, and a press of it meanwhile was lost
// without a word (P-386).
test("Make primary on an address's row while another row's change is under way is not sent, and the row says so until it is pressed again", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const item = await make(request, headers, "/items", {
    hostname: `${id}-pressed`,
    lifecycle_state: "Delivered",
  });
  const [first, second] = ["192.0.2.61", "2001:db8:6::61"];
  const made: Record<string, string> = {};
  for (const address of [first, second]) {
    const data = { item_hid: item.hid, address, role: "management" };
    made[address] = (await make(request, headers, "/addresses", data)).hid;
  }
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${item.hid}`);
  const part = region(page, "Addresses");
  const rowOf = (address: string) => ({
    row: part.locator(`tr[data-address="${address}"]`),
    path: `/addresses/${made[address]}`,
  });
  await notSentMeanwhile(page, settled, {
    name: /^Make .* primary/,
    first: rowOf(first),
    second: rowOf(second),
    reread: "/addresses",
  });
  await expectClean(page, seen);
});

test("Make primary of a person of an owner, and Mark as intended master of a member of a stack, while another row has it under way, are not sent, and the row says so until it is pressed again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const owner = await make(request, headers, "/owners", { label: `Owner ${id}` });
  // The first one added is the primary.
  for (const name of ["Kim", "Ada", "Sam"]) {
    const person = await make(request, headers, "/contacts", { name: `${name} Example ${id}` });
    await make(request, headers, `/owners/${owner.hid}/members`, { contact_hid: person.hid });
  }
  const { members } = await read<{
    members: Array<{ hid: string; contact: { name: string } }>;
  }>(request, headers, `/owners/${owner.hid}`);
  const { seen, settled } = await open(page, account);
  await page.goto(`./owners/${owner.hid}`);
  const personOf = (name: string) => {
    const hid = members.find((one) => one.contact.name === `${name} Example ${id}`)?.hid;
    return {
      row: region(page, "People").locator(`tr[data-member="${hid}"]`),
      path: `/owners/${owner.hid}/members/${hid}`,
    };
  };
  await notSentMeanwhile(page, settled, {
    name: /^Make primary: /,
    first: personOf("Ada"),
    second: personOf("Sam"),
    reread: `/owners/${owner.hid}`,
  });

  const items: string[] = [];
  for (const name of ["one", "two"]) {
    items.push((await make(request, headers, "/items", { hostname: `${id}-${name}` })).hid);
  }
  const stack = await make(request, headers, "/device-groups", {
    name: `${id}-stack`,
    type: "stack",
    members: items.map((item_hid) => ({ item_hid })),
  });
  const list = `/device-groups/${stack.hid}/members`;
  const given = await read<{ items: Array<{ hid: string; item_hid: string }> }>(
    request,
    headers,
    list,
  );
  await page.goto(`./groups/${stack.hid}`);
  const memberOf = (hid = "") => ({
    row: page.getByTestId("members").locator(`tr[data-item="${hid}"]`),
    path: `${list}/${given.items.find((one) => one.item_hid === hid)?.hid}`,
  });
  await notSentMeanwhile(page, settled, {
    name: /^Mark .* as the intended master$/,
    first: memberOf(items[0]),
    second: memberOf(items[1]),
    reread: list,
  });
  await expectClean(page, seen);
});

/** Somebody else removes a record through the API. */
async function removeIt(request: APIRequestContext, headers: Headers, path: string) {
  const gone = await request.delete(`./api/v1${path}`, { headers });
  expect(gone.status(), `delete ${path}: ${await gone.text()}`).toBe(204);
}

// 0.9.27, the owner's answer of 2026-12-18: a button of a row pressed on a record that somebody
// else removed meanwhile says so above its table, in orange, and the rows are read again, so
// that the row goes (P-386).
test("a button that one action serves for the rows of a table, pressed on a record that somebody else removed meanwhile, says so above the table, and the row goes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const words = "Not saved: someone else removed it.";
  const { seen, settled } = await open(page, account);

  // Up of a value of a list of choices, and Save of the label of another in its row.
  const list = "replacement_reason";
  const listed = `/choices?list=${list}`;
  const after = (await read<Array<{ sort: number }>>(request, headers, listed)).reduce(
    (highest, choice) => Math.max(highest, choice.sort),
    0,
  );
  const values = ["a", "b", "c"].map((one) => `gone_${one}_${id.replace(/-/g, "_")}`);
  const made: string[] = [];
  for (const [place, value] of values.entries()) {
    const choice = await make(request, headers, "/choices", {
      list,
      value,
      label: `Label ${place + 1} ${id}`,
      sort: after + 10 * (place + 1),
      active: false,
    });
    made.push(choice.hid);
  }
  try {
    await page.goto(`./admin/choices?list=${list}`);
    const rowOf = (value: string) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name: value, exact: true }) });
    const [, moved, saved] = [values[0] ?? "", values[1] ?? "", values[2] ?? ""];
    const up = rowOf(moved).getByRole("button", { name: `Move ${moved} up` });
    await expect(up).toBeEnabled();
    await settled();
    await removeIt(request, headers, `/choices/${made[1]}`);
    let refused = answer(page, "PATCH", `/choices/${made[1]}`);
    let reread = answer(page, "GET", "/choices");
    await up.click();
    expect((await refused).status()).toBe(404);
    expect((await reread).status()).toBe(200);
    const told = page.locator(".alert-warn", { hasText: words });
    await expect(told).toHaveText(words);
    await expect(rowOf(moved)).toHaveCount(0);
    await expect(page.locator("table .alert")).toHaveCount(0);

    await removeIt(request, headers, `/choices/${made[2]}`);
    await rowOf(saved).getByLabel(`Label of ${saved}`).fill(`Mine ${id}`);
    refused = answer(page, "PATCH", `/choices/${made[2]}`);
    reread = answer(page, "GET", "/choices");
    await rowOf(saved).getByRole("button", { name: "Save", exact: true }).click();
    expect((await refused).status()).toBe(404);
    expect((await reread).status()).toBe(200);
    await expect(told).toHaveText(words);
    await expect(rowOf(saved)).toHaveCount(0);
    await expect(page.locator("table .alert")).toHaveCount(0);
  } finally {
    const gone = await request.delete(`./api/v1/choices/${made[0]}`, { headers });
    expect(gone.status(), await gone.text()).toBe(204);
  }

  // Make primary of an address.
  const item = await make(request, headers, "/items", {
    hostname: `${id}-gone`,
    lifecycle_state: "Delivered",
  });
  const [first, second] = ["2001:db8:7::1", "2001:db8:7::2"];
  await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: first,
    role: "management",
    is_primary: true,
  });
  const address = await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: second,
    role: "management",
  });
  await page.goto(`./items/${item.hid}`);
  const addresses = region(page, "Addresses");
  const row = addresses.locator(`tr[data-address="${second}"]`);
  const primary = row.getByRole("button", { name: /^Make .* primary/ });
  await expect(primary).toBeVisible();
  await settled();
  await removeIt(request, headers, `/addresses/${address.hid}`);
  const refused = answer(page, "PATCH", `/addresses/${address.hid}`);
  const reread = answer(page, "GET", "/addresses");
  await primary.click();
  expect((await refused).status()).toBe(404);
  expect((await reread).status()).toBe(200);
  await expect(addresses.locator(".alert-warn")).toHaveText(words);
  await expect(row).toHaveCount(0);
  await expect(addresses.locator("table .alert")).toHaveCount(0);
  await expect(addresses.locator(`tr[data-address="${first}"]`)).toBeVisible();

  // A box of the external systems an item is registered with.
  const maker = await make(request, headers, "/vendors", { name: `Example Networks ${id}` });
  const model = await make(request, headers, "/catalog-entries", {
    vendor_hid: maker.hid,
    pid: `EN-48P-${id}`,
    type: "switch",
  });
  const poller = `Poller ${id}`;
  const system = await make(request, headers, "/external-systems", {
    name: poller,
    integration: "registered",
    vendor_hid: maker.hid,
    shows_on: ["items"],
  });
  const registered = await make(request, headers, "/items", {
    catalog_entry_hid: model.hid,
    hostname: `${id}-registered`,
  });
  const registration = await make(request, headers, "/registrations", {
    system_hid: system.hid,
    item_hid: registered.hid,
    status: "pending",
  });
  await page.goto(`./items/${registered.hid}`);
  const part = region(page, "External systems");
  const box = part
    .getByRole("group", { name: "Registered with" })
    .getByRole("checkbox", { name: poller, exact: true });
  await expect(box).toBeChecked();
  await settled();
  await removeIt(request, headers, `/registrations/${registration.hid}`);
  const unticked = answer(page, "PATCH", `/registrations/${registration.hid}`);
  const again = answer(page, "GET", "/registrations");
  await box.press("Space");
  expect((await unticked).status()).toBe(404);
  expect((await again).status()).toBe(200);
  await expect(part.locator(".alert-warn")).toHaveText(words);
  await expect(part.getByTestId("registrations")).toHaveCount(0);
  await expect(box).not.toBeChecked();

  await expectClean(page, seen, ["404 PATCH", "404 PATCH", "404 PATCH", "404 PATCH"]);
});

// 0.9.33: Up went on to say that the value moved was removed, where it was its neighbour (P-397).
test("Up of a value whose neighbour somebody else removed moves the value, and says which was removed", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const list = "replacement_reason";
  const values = ["a", "b"].map((one) => `up_${one}_${id.replace(/-/g, "_")}`);
  const [above = "", pressed = ""] = values;
  const listed = `/choices?list=${list}`;
  const others = await read<Array<{ sort: number }>>(request, headers, listed);
  const last = Math.max(0, ...others.map((choice) => choice.sort));
  const made: string[] = [];
  for (const [place, value] of values.entries()) {
    const data = { list, value, label: value, sort: last + 7 * (place + 1), active: false };
    made.push((await make(request, headers, "/choices", data)).hid);
  }
  try {
    const { seen, settled } = await open(page, account);
    await page.goto(`./admin/choices?list=${list}`);
    const rowOf = (value: string) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name: value, exact: true }) });
    await expect(rowOf(pressed)).toBeVisible();
    await settled();
    await removeIt(request, headers, `/choices/${made[0]}`);
    await rowOf(pressed)
      .getByRole("button", { name: `Move ${pressed} up` })
      .click();
    await expect(page.locator(".alert-ok")).toHaveText(
      `${pressed} moved. Someone else removed ${above}.`,
    );
    await expect(rowOf(above)).toHaveCount(0);
    await expect(rowOf(pressed)).toHaveCount(1);
    await expect(page.locator(".alert-warn, .alert-error")).toHaveCount(0);
    // The value itself removed: that is said, as before.
    await removeIt(request, headers, `/choices/${made[1]}`);
    await rowOf(pressed)
      .getByRole("button", { name: `Move ${pressed} up` })
      .click();
    await expect(page.locator(".alert-warn")).toHaveText("Not saved: someone else removed it.");
    await expect(rowOf(pressed)).toHaveCount(0);
    await expectClean(page, seen, ["404 PATCH", "404 PATCH"]);
  } finally {
    for (const hid of made) await request.delete(`./api/v1/choices/${hid}`, { headers });
  }
});
