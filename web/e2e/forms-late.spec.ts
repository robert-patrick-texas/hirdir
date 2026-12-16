// The browser scenarios of the forms of a record's page on a slow server, release 0.9.24
// (P-366):
//
//   1. Reload reads again what a place has in force, as well as the place: the note above
//      its shipping address says what the place has now.
//
// Every answer of the API comes 150 to 500 ms late here, as a busy server's: each fault of
// the forms of 0.9.23 showed only so (`late`).
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark is
// in the name of every record it makes. Each scenario makes what it needs.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, test } from "./support";

const suffix = mark("forms-late");

/** Every answer of the API comes late, from 150 to 500 ms, as a busy server's. */
async function late(page: Page): Promise<void> {
  let turn = 0;
  await page.route("**/api/v1/**", async (route) => {
    turn += 1;
    await new Promise((resolve) => setTimeout(resolve, 150 + ((turn * 113) % 351)));
    await route.fallback();
  });
}

/** A record as it is stored now. */
async function stored(request: APIRequestContext, headers: Headers, path: string) {
  const answered = await request.get(`./api/v1${path}`, { headers });
  return (await answered.json()) as Record<string, unknown> & { row_version: number };
}

/** Somebody else changes a record, through the API. */
async function changedElsewhere(
  request: APIRequestContext,
  headers: Headers,
  path: string,
  data: Record<string, unknown>,
) {
  const now = await stored(request, headers, path);
  const answered = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: now.row_version, ...data },
  });
  expect(answered.status(), await answered.text()).toBe(200);
}

test("Reload reads again what a place has in force: the note above its shipping address says what it has now", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const top = await make(request, headers, "/regions", {
    name: `Region ${suffix}`,
    ship_address1: "100 Example Way",
    ship_city: "Springfield",
    ship_country: "US",
  });
  const site = await make(request, headers, "/sites", {
    name: `Depot ${suffix}`,
    region_hid: top.hid,
  });
  const { seen, settled } = await open(page, account);
  await late(page);
  await page.goto(`./geography/site/${site.hid}`);
  await settled();
  const details = region(page, "Details").locator("form");
  const note = details.getByTestId("shipping-note");
  await expect(note).toHaveAttribute("data-standing", "inherited");
  await expect(note).toContainText("100 Example Way");

  // Somebody else gives the site a shipping address of its own; a save here is stale.
  await changedElsewhere(request, headers, `/sites/${site.hid}`, {
    ship_address1: "200 Sample Street",
    ship_city: "Riverton",
    ship_country: "US",
  });
  await details.locator('[name="notes"]').fill(`Dock at the back ${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details.getByText("This record has changed.")).toBeVisible();
  const readAgain = answer(page, "GET", `/sites/${site.hid}`);
  await details.getByRole("button", { name: "Reload" }).click();
  await readAgain;
  await settled();
  await expect(details.locator('[name="ship_address1"]')).toHaveValue("200 Sample Street");
  await expect(note).toHaveAttribute("data-standing", "override");
  await expect(note).not.toContainText("100 Example Way");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});
