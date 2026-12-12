// The browser scenarios of 0.9.20, lane W3, P-336 and P-350: the hardware a tool sees,
// beside what the record says.
//
//   1. A file says what was seen of five switches. One is as recorded; the mark of the
//      second, whose serial number is another, is found from the first page and the list,
//      and one press takes the serial number into the record.
//   2. A model the catalog has is taken into the record; one it has not is named as text,
//      with no press for it. A serial number that is another item's is refused, and the
//      item is replaced by that one, which takes the mark away.
//   3. By hand: what was seen is recorded, seen again and cleared.
//   4. A stack: what was seen at each member number, in words in the preview, and a row for
//      each on its page, beside the member on record. Two members that changed numbers are
//      said to be that, and are put right as the page says; what was seen is cleared.
//
// A View-only account of the file's own sees each mark without the buttons that change it.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in every name it gives a record. It changes no setting and no account but its own. The
// counts of the first page are of the whole inventory: each is looked at as a link and a
// number above none. The scenarios run in order, on what the first makes.

import type { APIRequestContext, Browser, Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { count, openGroup, openItem, whenApplied } from "./structure";
import { type Account, createAccount, expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const id = mark("hardware-seen");
/** A host name of this file, which begins with its mark. */
const host = (name: string) => `${id}-${name}`;
/** A serial number of this file, which ends with its mark. */
const serial = (name: string) => `EXN${name}-${id}`.toUpperCase();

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

const vendorName = `Example Networks ${id}`;
const pid = `SW-48-${id}`;
const otherPid = `SW-24-${id}`;
const unknownPid = `SW-NEW-${id}`;
const same = host("same");
const swapped = host("swapped");
const remodelled = host("remodelled");
const unlisted = host("unlisted");
const gone = host("gone");
const spare = host("spare");
const byHand = host("by-hand");
const stack = host("stack");
const elsewhere = host("elsewhere");
const otherStack = host("other-stack");
const members = [host("m-1"), host("m-2"), host("m-3")] as const;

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
  const model = (named: string) =>
    make(request, headers, "/catalog-entries", { vendor_hid: vendor, pid: named });
  const entry = await model(pid);
  await model(otherPid);
  for (const name of [
    ...[same, swapped, remodelled, unlisted, gone, spare, byHand, elsewhere],
    ...members,
  ]) {
    made.hids[name] = await make(request, headers, "/items", {
      catalog_entry_hid: entry,
      hostname: name,
      serial_number: serial(name.slice(id.length + 1)),
    });
  }
  made.hids[stack] = await make(request, headers, "/device-groups", {
    type: "stack",
    name: stack,
    members: members.map((name, at) => ({ item_hid: hidOf(name), position: at + 1 })),
  });
  made.hids[otherStack] = await make(request, headers, "/device-groups", {
    type: "stack",
    name: otherStack,
    members: [{ item_hid: hidOf(elsewhere), position: 1 }],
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

/** One cell of a CSV file, in quotes, since what was seen of a stack is JSON text. */
const cell = (text: string) => `"${text.replaceAll('"', '""')}"`;

/** Preview a file as a tool wrote it, changing only what is there, and apply it. */
async function report(page: Page, file: string, rows: string[][], said?: string) {
  await page.goto("./import");
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: file,
    mimeType: "text/csv",
    buffer: Buffer.from(rows.map((row) => `${row.map(cell).join(",")}\n`).join(""), "utf8"),
  });
  await page.getByLabel("Mode").selectOption({ label: "Update only" });
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByTestId("import-job")).toHaveAttribute("data-status", "previewed", {
    timeout: 20_000,
  });
  const expected = rows.length - 1;
  await expect(count(page, "updated")).toHaveText(String(expected));
  if (said) await expect(page.getByTestId("preview-rows")).toContainText(said);
  await page
    .getByRole("button", { name: `Apply ${expected} ${expected === 1 ? "row" : "rows"}` })
    .click();
  await whenApplied(page, expected);
}

/** The section of an item's page on what was seen of its hardware. */
function hardware(page: Page): Locator {
  return page.getByTestId("hardware-seen");
}

test("what a file says was seen is marked where it is not the record's, and one press takes the serial number in (P-336)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(180_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  await report(page, `items-${id}-seen.csv`, [
    ["hostname", "observed_vendor", "observed_pid", "observed_serial_number"],
    [same, vendorName, pid, serial("same")],
    [swapped, vendorName, pid, serial("new-1")],
    [remodelled, vendorName, otherPid, serial("remodelled")],
    [unlisted, vendorName, unknownPid, serial("new-2")],
    [gone, vendorName, pid, serial("spare")],
  ]);

  // As recorded: what was seen is shown, with no mark.
  await openItem(page, same);
  await expect(hardware(page)).toHaveAttribute("data-differs", "false");
  await expect(hardware(page).getByTestId("hardware-differs")).toHaveCount(0);
  await expect(hardware(page).locator('[data-field="serial_number"]')).toContainText(
    serial("same"),
  );

  // The first page says why, a link to the list filtered by it.
  await page.goto("./");
  const why = page
    .getByTestId("home-review-reasons")
    .locator('[data-reason="hardware_differs"]')
    .getByRole("link");
  await expect(why).toHaveText(/^[\d,]+ (is|are) not the hardware on record$/, {
    timeout: 20_000,
  });
  await why.click();
  const filter = page.getByLabel("Filter", { exact: true });
  await expect(filter).toHaveValue("review:eq:hardware_differs");
  await filter.fill(`hostname:prefix:${id} hardware_differs:eq:true`);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("grid-total")).toHaveText("4 items");

  // View-only: the mark and both sides, and no button.
  const viewer = await signInAs(browser, made.viewer as Account);
  await openItem(viewer.page, swapped);
  const viewed = hardware(viewer.page);
  await expect(viewed.getByTestId("hardware-differs")).toContainText("To be looked at");
  await expect(viewed).toContainText("The Inventory role takes what was seen into the record");
  await expect(viewed.getByRole("button")).toHaveCount(0);
  // Where nothing was seen, there is nothing to say to a person who changes nothing.
  await openItem(viewer.page, byHand);
  await expect(hardware(viewer.page)).toHaveCount(0);
  await expectClean(viewer.page, viewer.seen);
  await viewer.context.close();

  await openItem(page, swapped);
  const row = hardware(page).locator('[data-field="serial_number"]');
  await expect(row.locator("td")).toHaveText([serial("swapped"), serial("new-1")]);
  await expect(hardware(page).getByTestId("hardware-differs")).toContainText("To be looked at");
  await hardware(page)
    .getByRole("button", { name: "Take the serial number into the record" })
    .click();
  await expect(page.locator(".alert-ok")).toHaveText(
    `The record has the serial number ${serial("new-1")} now, as it was seen.`,
  );
  await expect(row.locator("td")).toHaveText([serial("new-1"), serial("new-1")]);
  await expect(hardware(page)).toHaveAttribute("data-differs", "false");
  // The button is gone with the mark: the focus is on the heading of the section.
  await expect(page.getByRole("heading", { name: "Hardware seen" })).toBeFocused();
  await expectClean(page, seen);
});

test("a model the catalog has is taken in, one it has not is named, and the item is replaced by the one that was seen (P-336)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  await openItem(page, remodelled);
  const model = hardware(page).locator('[data-field="model"]');
  await expect(model.getByRole("link")).toHaveText([
    `${vendorName} ${pid}`,
    `${vendorName} ${otherPid}`,
  ]);
  await hardware(page).getByRole("button", { name: "Take the model into the record" }).click();
  await expect(page.locator(".alert-ok")).toHaveText(
    `The record has the model ${vendorName} ${otherPid} now, as it was seen.`,
  );
  await expect(hardware(page)).toHaveAttribute("data-differs", "false");

  await openItem(page, unlisted);
  // Its PID is text: the catalog has no such model, and adds none by what is seen.
  await expect(model.locator("td").nth(1)).toHaveText(`${vendorName} ${unknownPid}`);
  await expect(model.locator("td").nth(1).getByRole("link")).toHaveCount(0);
  await expect(hardware(page).getByTestId("model-unknown")).toContainText(
    `The catalog does not know the model ${vendorName} ${unknownPid}.`,
  );
  // The likeliest way on: another spelling of the model on record, added on its page.
  await expect(hardware(page).getByTestId("model-unknown").getByRole("link").first()).toHaveText(
    pid,
  );
  await expect(hardware(page).getByTestId("model-unknown")).toContainText("under Also known as");
  // Another serial number was seen with it, and is not offered alone: it would stand on the
  // record with the model of another device.
  await expect(hardware(page).getByRole("button", { name: /^Take/ })).toHaveCount(0);
  await expect(hardware(page)).not.toContainText("take what was seen into it");
  await expect(hardware(page).getByRole("button", { name: "Replace this item" })).toBeVisible();

  // The serial number is another item's: the press is refused, naming it.
  await openItem(page, gone);
  const take = hardware(page).getByRole("button", {
    name: "Take the serial number into the record",
  });
  await take.click();
  const refusal = hardware(page).locator(".alert-error");
  await expect(refusal.getByRole("link")).toHaveText(new RegExp(spare));
  // In the words of a person: no HID, and no name of a field of the API.
  await expect(refusal).not.toContainText(hidOf(spare));
  await expect(refusal).not.toContainText("serial_number");
  await expect(take).toBeFocused();

  // The second way on opens the form that replaces it, with the keyboard in it.
  await hardware(page).getByRole("button", { name: "Replace this item" }).click();
  const form = page.getByRole("region", { name: `Replace ${gone}` });
  const how = form.getByLabel("What takes its place");
  await expect(how).toBeFocused();
  // A new item would start with what was seen.
  await how.selectOption({ label: "A new item, created now" });
  await expect(form.getByTestId("starts-with-seen")).toBeVisible();
  await expect(form.getByLabel("Serial number")).toHaveValue(serial("spare"));
  await how.selectOption({ label: "An item that is in the inventory" });
  await form.getByLabel("The item that takes its place", { exact: true }).fill(spare);
  await form
    .getByRole("list", { name: "Items that match" })
    .getByRole("button", { name: new RegExp(`^${spare}`) })
    .click();
  await form.getByLabel("Reason").selectOption({ label: "RMA" });
  await form.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.locator(".alert-ok")).toContainText(spare);
  // The record says now that the one that was seen took its place: the mark is gone, and
  // the page says why two serial numbers stand beside each other.
  await expect(hardware(page)).toHaveAttribute("data-differs", "false");
  await expect(hardware(page).getByTestId("took-its-place")).toHaveText(
    `What was seen is the item that took its place, ${spare}.`,
  );
  await expect(hardware(page).getByTestId("took-its-place").getByRole("link")).toHaveAttribute(
    "href",
    new RegExp(`/items/${hidOf(spare)}$`),
  );
  await expectClean(page, seen, ["409 PATCH"]);
});

test("what a person saw is recorded by hand, seen again and cleared (P-336)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  await openItem(page, byHand);
  await expect(hardware(page)).toContainText("Nobody has looked.");
  const open = hardware(page).getByRole("button", { name: "Record the hardware seen" });
  await open.click();
  const form = page.getByRole("region", { name: "Record the hardware seen" });
  await expect(form.getByLabel("Vendor seen")).toBeFocused();
  // Nothing is recorded until something is said.
  await expect(form.getByRole("button", { name: "Record", exact: true })).toBeDisabled();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await form.getByLabel("Serial number seen").fill(serial("by-hand-2"));
  await page.keyboard.press("Enter");
  await expect(page.locator(".alert-ok")).toHaveText("The hardware that was seen was recorded.");
  await expect(hardware(page)).toHaveAttribute("data-differs", "true");
  await expect(open).toBeFocused();
  // A blank model is no difference: only the serial number is offered.
  await expect(hardware(page).getByTestId("model-unknown")).toHaveCount(0);
  // Taken in while the form is open, what is typed in the form stays.
  await open.click();
  await form.getByLabel("Vendor seen").fill("Typed and not sent");
  await hardware(page)
    .getByRole("button", { name: "Take the serial number into the record" })
    .click();
  await expect(hardware(page)).toHaveAttribute("data-differs", "false");
  await expect(form.getByLabel("Vendor seen")).toHaveValue("Typed and not sent");
  await form.getByRole("button", { name: "Cancel" }).click();

  const again = hardware(page).getByRole("button", { name: "Hardware seen now" });
  await again.click();
  await expect(page.locator(".alert-ok")).toHaveText("The hardware was seen again, now.");
  await expect(again).toBeFocused();
  await hardware(page).getByRole("button", { name: "Clear the hardware seen" }).click();
  await expect(page.locator(".alert-ok")).toHaveText("What was seen of the hardware was cleared.");
  await expect(hardware(page)).toContainText("Nobody has looked.");
  await expect(page.getByRole("heading", { name: "Hardware seen" })).toBeFocused();
  await expectClean(page, seen);
});

test("a stack shows what was seen at each member number beside the member on record, and is marked where they differ (P-336)", async ({
  page,
  account,
  request,
  browser,
}) => {
  test.setTimeout(180_000);
  await records(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const at = (position: number, name: string, role: string) => ({
    position,
    serial_number: serial(name),
    vendor: vendorName,
    pid,
    role,
  });
  // The first is as recorded, the second another, the third is not there, a fourth is.
  await report(
    page,
    `device_groups-${id}-seen.csv`,
    [
      ["name", "observed_members"],
      [
        stack,
        JSON.stringify([at(1, "m-1", "master"), at(2, "x-2", "member"), at(4, "x-4", "member")]),
      ],
    ],
    // The preview says what was seen in words, and not as a list of objects.
    `observed_members: (blank) → 1: ${vendorName} ${pid}, ${serial("m-1")} (master); 2: ${vendorName} ${pid}, ${serial("x-2")} (member)`,
  );

  await openGroup(page, stack);
  const part = page.getByTestId("members-seen");
  await expect(part.getByTestId("members-differ")).toContainText("To be looked at");
  const rows = part.getByTestId("members-seen-rows").locator("tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("The same");
  await expect(rows.nth(0)).toContainText("master");
  await expect(rows.nth(1)).toHaveAttribute("data-reason", "other");
  await expect(rows.nth(1)).toContainText(serial("x-2"));
  await expect(rows.nth(1).getByRole("link")).toHaveText(members[1]);
  await expect(rows.nth(1)).toContainText("Other hardware seen");
  // On record, then seen, as on the page of an item.
  await expect(rows.nth(2).locator("td")).toHaveText([
    "3",
    `${members[2]} · ${pid}, ${serial("m-3")}`,
    "—",
    "Not seen",
  ]);
  await expect(rows.nth(3).locator("td").nth(3)).toHaveText("No member of this stack");

  // Replace on the row of the second starts a new item with what was seen at its number.
  await page.getByRole("button", { name: `Replace ${members[1]}` }).click();
  const replacing = page.getByRole("region", { name: `Replace ${members[1]}` });
  await replacing
    .getByLabel("What takes its place")
    .selectOption({ label: "A new item, created now" });
  await expect(replacing.getByLabel("Serial number")).toHaveValue(serial("x-2"));
  await replacing.getByRole("button", { name: "Cancel" }).click();

  // Its members on record are as they were: what is seen changes none.
  await expect(page.getByTestId("members").locator("tbody tr")).toHaveCount(3);

  // The first page and the list name the reason.
  await page.goto("./");
  const why = page
    .getByTestId("home-review-groups")
    .locator('[data-reason="members_differ"]')
    .getByRole("link");
  await expect(why).toHaveText(/^[\d,]+ (has|have) other members than on record$/, {
    timeout: 20_000,
  });
  await why.click();
  const filter = page.getByLabel("Filter", { exact: true });
  await expect(filter).toHaveValue("review:eq:members_differ");
  await filter.fill(`name:prefix:${id} members_differ:eq:true`);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("grid-total")).toHaveText("1 group");

  const viewer = await signInAs(browser, made.viewer as Account);
  await openGroup(viewer.page, stack);
  const viewed = viewer.page.getByTestId("members-seen");
  await expect(viewed.getByTestId("members-differ")).toBeVisible();
  await expect(viewed).toContainText("The Inventory role puts the members right.");
  await expect(viewed.getByRole("button", { name: "Clear the members seen" })).toHaveCount(0);
  await expectClean(viewer.page, viewer.seen);
  await viewer.context.close();

  // Two members that only changed numbers are no other hardware: the page says which member
  // was seen at each, and how that is recorded. A switch that is an item by itself is named,
  // and so is the other stack that one is in, which it leaves before it is added here.
  await report(page, `device_groups-${id}-moved.csv`, [
    ["name", "observed_members"],
    [
      stack,
      JSON.stringify([
        at(1, "m-2", "member"),
        at(2, "m-1", "master"),
        at(3, "m-3", "member"),
        at(4, "same", "member"),
        at(5, "elsewhere", "member"),
      ]),
    ],
  ]);
  await openGroup(page, stack);
  await expect(rows.nth(0).locator("td").nth(3)).toHaveText("Member 2 on record");
  await expect(rows.nth(1).locator("td").nth(3)).toHaveText("Member 1 on record");
  await expect(rows.nth(3).locator("td").nth(3)).toHaveText("No member of this stack");
  await expect(rows.nth(3).getByRole("link")).toHaveText(same);
  await expect(rows.nth(4).getByRole("link")).toHaveText([elsewhere, otherStack]);
  const advice = part.getByTestId("member-advice");
  await expect(advice).toContainText("clear its position. Then set the position of both.");
  await expect(advice).not.toContainText("Replace");
  await expect(advice).toContainText(
    `${elsewhere} is a member of the stack ${otherStack}. Press End on its row there first.`,
  );
  // As it says: one position is cleared, then both are set, and the mark of the two is gone.
  const move = async (name: string, position: string) => {
    await page.getByRole("button", { name: `Change the membership of ${name}` }).click();
    const change = page.getByRole("region", { name: `The membership of ${name}` });
    await change.getByLabel("Position").fill(position);
    await change.getByRole("button", { name: /^Save/ }).click();
    await expect(page.locator(".alert-ok")).toHaveText(`The membership of ${name} was saved.`);
    await expect(change).toHaveCount(0);
  };
  await move(members[0], "");
  await move(members[1], "1");
  await move(members[0], "2");
  await expect(rows.nth(0)).toContainText("The same");
  await expect(rows.nth(1)).toContainText("The same");

  await part.getByRole("button", { name: "Clear the members seen" }).click();
  await expect(page.locator(".alert-ok")).toHaveText("What was seen of the members was cleared.");
  await expect(part).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Members", exact: true })).toBeFocused();
  await expectClean(page, seen);
});
