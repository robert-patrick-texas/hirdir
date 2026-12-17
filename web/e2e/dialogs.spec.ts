// The browser scenarios of 0.9.26's dialogs in a window 360 pixels wide (P-381 (5)). The
// question before a removal keeps a margin within the window. A word longer than a line of
// the dialog, as an IPv6 address, breaks where it must, so the end of the address and the
// button that goes ahead are whole. Before, such a word made the dialog wider than the
// window, and the window cut both. A word that holds a hyphen, as a contract's number,
// stays whole on one line where it fits, where it broke at its hyphen.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in every name it gives a record, made through the API as that Admin.

import { expect, type Locator } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { openItem, region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

const id = mark("dialogs");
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
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Remove the address ${address}?` });
  await expect(dialog).toBeVisible();
  await keepsToWindow(dialog);
  await expect(dialog.getByRole("button", { name: "Remove address" })).toBeInViewport({
    ratio: 1,
  });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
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
