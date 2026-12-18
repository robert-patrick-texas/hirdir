// The browser scenarios of 0.9.27 (P-386): the forms of the parts of a record follow the one
// rule of a form, as the forms of a record's own page do since P-384.
//
//   A form is keyed by its part's HID alone, so that what is typed in it stays while the
//   page reads the record again for another form's save; a value typed that somebody else
//   changed meanwhile says so. A form gives the action the version and the HID of the part
//   it sends a change with, and a stale refusal says so in the words of every form, with
//   Reload, which drops what was typed for what the part now has.
//
//   Record the master that is seen of a stack, pressed by the keyboard, leaves it at the
//   foot of its buttons while the members are read again, as Record what is seen does.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in the name of every record it makes, through the API as that Admin. It makes no
// account.

import { expect } from "@playwright/test";
import { answer } from "./answers";
import { expectKeyboardOn, open, press } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

let id: string;
test.beforeEach(() => {
  id = mark("part-forms");
});

test("Record the master that is seen, pressed with the keyboard, leaves it at the foot of its buttons while the members are read again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const members = [`${id}-member-1`, `${id}-member-2`];
  const made = [];
  for (const hostname of members) {
    made.push(await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" }));
  }
  const name = `${id}-stack`;
  const stack = await make(request, headers, "/device-groups", {
    name,
    type: "stack",
    members: made.map((member) => ({ item_hid: member.hid })),
  });
  const path = `/device-groups/${stack.hid}`;
  const { seen, settled } = await open(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`./groups/${stack.hid}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await settled();
  const part = region(page, "The master that is seen");
  const foot = part.locator(".actions");
  // The first master seen, then another: each by the keyboard, and each time the members
  // are read again beneath the form.
  for (const [at, hostname] of members.entries()) {
    await part
      .getByLabel("Member seen as master")
      .selectOption({ label: `${at + 1}: ${hostname}` });
    const recorded = answer(page, "PATCH", path);
    const reread = answer(page, "GET", `${path}/members`);
    await press(part.getByRole("button", { name: "Record the master that is seen" }));
    expect((await recorded).status()).toBe(200);
    expect((await reread).status()).toBe(200);
    await expectKeyboardOn(page, settled, foot);
    await expect(page.getByTestId("group-observed-master")).toContainText(hostname);
  }
  const again = answer(page, "PATCH", path);
  await press(part.getByRole("button", { name: "Seen now" }));
  expect((await again).status()).toBe(200);
  await expectKeyboardOn(page, settled, foot);
  await expectClean(page, seen);
});
