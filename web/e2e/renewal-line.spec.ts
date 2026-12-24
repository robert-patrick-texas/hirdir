// The browser scenarios of the words and the keyboard of the renewal alert (P-398):
//
//   The one line has its counts in few words. A screen reader hears each in a whole
//   sentence, each state once, and that the date is the day the counts are of.
//   A Dismiss that the server refuses says so, and the keyboard stays on its button. One
//   that it takes puts the keyboard in the content of the page.
//
// How this file keeps to the rules of support.ts: it signs in as an Admin of its own and
// changes nothing on the server. The alert is of the whole inventory, so this file writes the
// answers to its own pages, and renewal-alert.spec.ts, which runs alone, has the server's.

import { expect, type Page } from "@playwright/test";
import { signIn, test } from "./support";

const alert = (page: Page) => page.getByTestId("renewal-alert");

// An answer that is still being written as a test ends is no fault of it.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** The alert with every list, until `gone()` says that it is dismissed. */
async function withAlert(page: Page, gone: () => boolean = () => false): Promise<void> {
  await page.route("**/api/v1/renewals/alert", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: {
        ...(await answer.json()),
        show: !gone(),
        as_of: "2026-03-02",
        within_days: 90,
        lapsed: { section: "lapsed", count: 3, new: 2 },
        renewal_pending: { section: "renewal_pending", count: 1200, new: 1100 },
        overdue: 4,
        ending: { section: "ending", count: 1, new: 0 },
        agreements: { lapsed: 1, renewal_pending: 1, ending: 0 },
      },
    });
  });
}

test("a screen reader hears each count of the alert in a sentence, each state once, and what the date is", async ({
  page,
  account,
}) => {
  await withAlert(page);
  await signIn(page, account);
  await expect(alert(page)).toBeVisible();
  // What is on show, in few words.
  await expect(alert(page)).toContainText("3 contracts2 new, 1 agreement lapsed");
  await expect(alert(page)).toContainText(
    "1,200 contracts, 4 overdue1,100 new, 1 agreement pending",
  );
  await expect(alert(page)).toContainText("1 contract ends within 90 days");
  await expect(alert(page)).toMatchAriaSnapshot(`
    - region "Renewals to act on":
      - paragraph:
        - strong: Renewals
        - text: as of 2026-03-02
      - list:
        - listitem:
          - link "3 contracts have lapsed"
          - text: 2 new,
          - link "1 agreement has lapsed"
        - listitem:
          - link "1,200 contracts have their renewal pending"
          - text: ","
          - link "4 overdue among them"
          - text: 1,100 new,
          - link "1 agreement has its renewal pending"
        - listitem:
          - link "1 contract ends within 90 days"
      - button "Dismiss for today"
  `);
  // Of the links, their words and not their addresses.
  const heard = (await alert(page).ariaSnapshot()).replace(/^.*\/url:.*$/gm, "");
  expect(heard.match(/lapsed/g), "lapsed, of the contracts and of the agreement").toHaveLength(2);
  expect(heard.match(/pending/g), "pending, of the same").toHaveLength(2);
  expect(heard.match(/within 90 days/g), "the period, of the one contract").toHaveLength(1);
});

test("a Dismiss that is refused says so and keeps the keyboard, and one that is taken puts it in the page", async ({
  page,
  account,
}) => {
  let taken = false;
  let sent = 0;
  await withAlert(page, () => taken);
  await page.route("**/api/v1/renewals/alert/seen", async (route) => {
    sent += 1;
    if (taken) return route.fulfill({ status: 200, json: {} });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return route.abort();
  });
  await signIn(page, account);
  const dismiss = alert(page).getByRole("button", { name: "Dismiss for today" });
  await expect(dismiss).toBeVisible();

  // Pressed twice while the server is asked, it is sent once.
  await dismiss.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(alert(page)).toContainText("Not dismissed: the server could not be reached.");
  await expect(alert(page).getByRole("alert")).toContainText("Not dismissed");
  expect(sent, "how often it was sent").toBe(1);
  await expect(dismiss).toBeFocused();

  // Asked again and taken, the alert goes, and the keyboard is in the page.
  taken = true;
  await page.keyboard.press("Enter");
  await expect(alert(page)).toHaveCount(0);
  await expect(page.locator("main")).toBeFocused();
});
