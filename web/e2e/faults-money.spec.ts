// Faults on the pages of agreements, contracts, purchases, renewals, capacity, circuits and
// the reports, each with the scenario that holds its mend (P-397). Every record is made
// through the API, under this file's mark, and nothing here writes a setting, a choice or a
// capacity line, so the file runs beside the others.

import { expect, type Page } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { expectClean, mark, signIn, test, watch } from "./support";

test.use({ viewport: { width: 1280, height: 900 } });

const BUDGET = 120_000;
const suffix = mark("faults-money");
const name = (one: string) => `${one} ${suffix}`;

/** Every refusal of a read that a scenario made on purpose, as `expectClean` takes them. */
async function refusedReads(seen: Awaited<ReturnType<typeof watch>>, status = "422 GET") {
  await Promise.all(seen.pending);
  return seen.failures.filter((one) => one.startsWith(status)).map(() => status);
}

/** What the box of a list says of its filter, and that nothing else on the page says it. */
async function saysOnce(page: Page, wrong: RegExp) {
  const box = page.getByLabel("Filter", { exact: true });
  await expect(box).toHaveAttribute("aria-invalid", "true");
  await expect(box).toHaveAccessibleDescription(wrong);
  await expect(page.getByRole("main").getByText(wrong)).toHaveCount(1);
  await expect(page.getByRole("main").locator(".alert-error")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
}

test("a list says a filter that the server refuses at its box, and goes back to the filter before it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(BUDGET);
  const headers = await session(request, account);
  for (const one of ["Example Cables", "Example Racks"]) {
    await make(request, headers, "/vendors", { name: name(one) });
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto("./vendors");
  const box = page.getByLabel("Filter", { exact: true });
  const total = page.getByTestId("grid-total");
  const good = `name:contains:${suffix}`;
  await box.fill(good);
  await box.press("Enter");
  await expect(total).toHaveText("2 vendors");

  // The text stays in the box to be mended, and the rows are those of the filter before it.
  const wrong = `${good} colour:eq:red`;
  await box.fill(wrong);
  await box.press("Enter");
  await saysOnce(page, /colour is not a field/);
  await expect(box).toHaveValue(wrong);
  await expect(box).toBeFocused();
  await expect(total).toHaveText("2 vendors");
  await expect(page.getByTestId("grid-vendors").getByText(name("Example Racks"))).toBeVisible();

  // What the list is remembered by is what it shows, and not what was refused.
  await page.reload();
  await expect(total).toHaveText("2 vendors");
  await expect(box).toHaveValue(good);
  await expect(box).not.toHaveAttribute("aria-invalid", "true");

  // A link has no filter before it: no row is asked for until the box holds another.
  await page.goto(`./vendors?filter=${encodeURIComponent("colour:eq:red")}`);
  await saysOnce(page, /colour is not a field/);
  await expect(total).toHaveText("No vendors shown: the filter in force cannot be read");
  await box.fill(good);
  await box.press("Enter");
  await expect(total).toHaveText("2 vendors");
  await expect(box).not.toHaveAttribute("aria-invalid", "true");
  await expectClean(page, seen, await refusedReads(seen));
});
