// The browser scenarios of 0.9.26's dialogs in a window 360 pixels wide (P-381 (5)). The
// question before a removal keeps a margin within the window. A word longer than a line of
// the dialog, as an IPv6 address, breaks where it must, so the end of the address and the
// button that goes ahead are whole. Before, such a word made the dialog wider than the
// window, and the window cut both. A word that holds a hyphen, as a contract's number,
// stays whole on one line where it fits, where it broke at its hyphen.
//
// 0.9.27 (P-385 (2)): so do the dialogs that draw their own question, a group's box that
// takes the last role from an account and the retirement of a person. A username with
// hyphens stays on one line where it fits, from 320 to 480 pixels and at 1280. One longer
// than a line at 360 pixels breaks there. Neither makes the dialog scroll at either width.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in every name it gives a record, made through the API as that Admin. The accounts it
// makes are put away at its end.

import { expect, type Locator, type Page } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { openUser, putAway } from "./retiredSteps";
import { openItem, region } from "./structure";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";

const id = mark("dialogs");
const madeAccounts: string[] = [];

test.afterAll(async ({ request, accounts }) => {
  await putAway(request, await session(request, await accounts.of("dialogs")), madeAccounts);
});
const random = id.slice(-6);
/**
 * An address of all eight groups, too long for a line of the dialog at 360 pixels, and
 * written as the server writes it: no group begins with a zero.
 */
const address = `2001:db8:a${random.slice(0, 3)}:b${random.slice(3)}:3333:4444:5555:6666`;

/**
 * The dialog keeps a margin within the window, and nothing in it runs past its edge: its
 * question, its words and its buttons.
 */
async function keepsToWindow(dialog: Locator): Promise<void> {
  const found = await dialog.evaluate((box) => {
    const edge = box.getBoundingClientRect();
    return {
      left: edge.left,
      right: window.innerWidth - edge.right,
      cut: [...box.querySelectorAll("h2, p, button")]
        .filter(
          (one) =>
            one.scrollWidth > one.clientWidth ||
            one.getBoundingClientRect().right > edge.right ||
            one.getBoundingClientRect().left < edge.left,
        )
        .map((one) => one.textContent),
    };
  });
  expect(found.cut, "what runs past the edge of the dialog").toEqual([]);
  expect(found.right, "the margin at the right of the dialog").toBeGreaterThanOrEqual(8);
  expect(found.left, "the margin at the left of the dialog").toBeGreaterThanOrEqual(8);
}

/** How many lines of the question hold some of the words given. */
async function linesOf(question: Locator, words: string): Promise<number> {
  return question.evaluate((heading, wanted) => {
    const at = (heading.textContent ?? "").indexOf(wanted);
    if (at < 0) return 0;
    const range = document.createRange();
    const texts = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    const tops = new Set<number>();
    let begins = 0;
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const ends = begins + (text.textContent ?? "").length;
      const from = Math.max(at, begins);
      const to = Math.min(at + wanted.length, ends);
      if (from < to) {
        range.setStart(text, from - begins);
        range.setEnd(text, to - begins);
        for (const box of range.getClientRects()) if (box.width > 0) tops.add(Math.round(box.top));
      }
      begins = ends;
    }
    return tops.size;
  }, words);
}

test("the question before an IPv6 address is removed keeps to a window 360 pixels wide", async ({
  page,
  request,
  account,
}) => {
  const seen = await watch(page.context());
  const headers = await session(request, account);
  const hostname = `${id}-address`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address,
    role: "management",
    is_primary: true,
  });
  await signIn(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  await openItem(page, hostname);
  const row = region(page, "Addresses").getByRole("row").filter({ hasText: address });
  // 0.9.36: no dialog stands in a paragraph, where HTML allows none (P-411).
  await expect(page.locator("dialog").first()).toBeAttached();
  await expect(page.locator("p dialog")).toHaveCount(0);
  const remove = row.getByRole("button", { name: "Remove", exact: true });
  await remove.click();
  const dialog = page.getByRole("dialog", { name: `Remove the address ${address}?` });
  await expect(dialog).toBeVisible();
  await keepsToWindow(dialog);
  await expect(dialog.getByRole("button", { name: "Remove address" })).toBeInViewport({
    ratio: 1,
  });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  await expectClean(page, seen);
});

test("the question before a coverage is removed keeps the contract's number whole on one line", async ({
  page,
  request,
  account,
}) => {
  const seen = await watch(page.context());
  const headers = await session(request, account);
  const vendor = await make(request, headers, "/vendors", { name: `Example Support ${id}` });
  const number = `CON-${id}`;
  const contract = await make(request, headers, "/contracts", {
    number,
    vendor_hid: vendor.hid,
    starts_on: "2025-01-01",
    ends_on: "2030-12-31",
  });
  const hostname = `${id}-covered`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  const covered = await request.post(`./api/v1/contracts/${contract.hid}/coverage`, {
    headers,
    data: { items: [{ item_hid: item.hid }] },
  });
  expect(covered.ok(), `cover: ${await covered.text()}`).toBe(true);
  await signIn(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  await openItem(page, hostname);
  const row = region(page, "Coverage").getByRole("row").filter({ hasText: number });
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Remove the coverage under ${number}?` });
  await expect(dialog).toBeVisible();
  // Where the line ends falls elsewhere in the question at each width of the window.
  const question = dialog.getByRole("heading");
  for (let width = 320; width <= 480; width += 8) {
    await page.setViewportSize({ width, height: 740 });
    expect(await linesOf(question, number), `the lines of the number at ${width} pixels`).toBe(1);
  }
  await page.setViewportSize({ width: 360, height: 740 });
  await keepsToWindow(dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expectClean(page, seen);
});

/**
 * Each of the words is on one line of the question at each width of the window from 320 to
 * 480 pixels, where the line ends fall elsewhere in it, and at 1280 pixels; the dialog
 * keeps to the window at 360 pixels.
 */
async function wholeAtEachWidth(page: Page, dialog: Locator, words: string[]): Promise<void> {
  const question = dialog.getByRole("heading");
  for (const width of [...Array.from({ length: 21 }, (_, step) => 320 + step * 8), 1280]) {
    await page.setViewportSize({ width, height: 740 });
    for (const word of words) {
      expect(await linesOf(question, word), `the lines of ${word} at ${width} pixels`).toBe(1);
    }
  }
  await page.setViewportSize({ width: 360, height: 740 });
  await keepsToWindow(dialog);
}

/**
 * The words, longer than a line of the question at 360 pixels, break over more lines there,
 * and the dialog does not scroll sideways, at 360 pixels nor at 1280.
 */
async function breaksWithin(page: Page, dialog: Locator, words: string): Promise<void> {
  const question = dialog.getByRole("heading");
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const sideways = await dialog.evaluate((box) => box.scrollWidth - box.clientWidth);
    expect(sideways, `how far the dialog scrolls sideways at ${width} pixels`).toBe(0);
    await keepsToWindow(dialog);
  }
  expect(await linesOf(question, words), "the lines of the words at 360 pixels").toBeGreaterThan(1);
}

test("the questions a dialog draws itself keep a word with hyphens whole where it fits, and break one longer than a line", async ({
  page,
  request,
  account,
}) => {
  const seen = await watch(page.context());
  const headers = await session(request, account);
  // Each word with hyphens has a letter after one of them, where a line may end.
  const team = `${id}-north`;
  const group = `Team ${team}`;
  const only = await make(request, headers, "/user-groups", { name: group });
  await make(request, headers, "/role-grants", { group_hid: only.hid, role: "viewer" });
  // Each holds its one role through the group, so that its box asks first.
  const kim = await createAccount(request, `e2e-${id}-kim`, null, undefined, [only.hid]);
  const rex = await createAccount(
    request,
    `rex-example-${id}-whose-username-runs-past-a-line`,
    null,
    undefined,
    [only.hid],
  );
  madeAccounts.push(kim.hid, rex.hid);
  // A name whose surname with hyphens comes after a lead long enough for a line to end in it.
  const surname = `Lee-${id}`;
  const contact = await make(request, headers, "/contacts", {
    name: `Ada Maria Example ${surname}`,
  });
  await signIn(page, account);

  // Kim's username fits on a line, and stays whole; Rex's does not, and breaks.
  for (const [user, kept] of [
    [kim, (dialog: Locator, words: string[]) => wholeAtEachWidth(page, dialog, words)],
    [rex, (dialog: Locator) => breaksWithin(page, dialog, rex.username)],
  ] as const) {
    await page.setViewportSize({ width: 360, height: 740 });
    await openUser(page, user);
    // The box of the group asks first (AskFirst).
    await region(page, "Groups").getByRole("checkbox", { name: group }).click();
    const leave = page.getByRole("dialog", { name: `Remove ${user.username} from ${group}?` });
    await expect(leave).toBeVisible();
    await kept(leave, [user.username, team]);
    await leave.getByRole("button", { name: "Cancel" }).click();
    await expect(leave).toBeHidden();
    // The retirement of the account asks first too (RetirePerson).
    await page.setViewportSize({ width: 360, height: 740 });
    await region(page, "Retire").getByRole("button", { name: "Retire account" }).click();
    const retire = page.getByRole("dialog", { name: `Retire ${user.username}?` });
    await expect(retire.getByTestId("retire-go")).toBeVisible();
    await kept(retire, [user.username]);
    await retire.getByRole("button", { name: "Cancel" }).click();
    await expect(retire).toBeHidden();
  }

  // The retirement of a contact (RetirePerson).
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`./contacts/${encodeURIComponent(contact.hid)}`);
  await region(page, "Retire").getByRole("button", { name: "Retire contact" }).click();
  const retire = page.getByRole("dialog", { name: `Retire Ada Maria Example ${surname}?` });
  await expect(retire.getByTestId("retire-go")).toBeVisible();
  await wholeAtEachWidth(page, retire, [surname]);
  await retire.getByRole("button", { name: "Cancel" }).click();
  await expect(retire).toBeHidden();
  await expectClean(page, seen);
});
