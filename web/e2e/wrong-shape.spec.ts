// The browser scenarios of a request of the wrong shape, release 0.9.29 (P-392):
//
//   A field of the wrong shape, as a latitude past 90, is said beside its input in the
//   field's own words, and nothing is said above the form. Where the refusal names a field
//   that the form does not show, or no field, the form says "Not saved: a value is not
//   valid.", with each field it names under it.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in the name of
// every place, which are made through the API. The coordinates are invented.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { region } from "./structure";
import { type Account, expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const suffix = mark("wrong-shape");
const regionName = `Example Region ${suffix}`;
const NOT_VALID = "Not saved: a value is not valid.";

/** Make a site with coordinates, sign in, and open the site's page. */
async function openSite(page: Page, request: APIRequestContext, account: Account, name: string) {
  const headers = await session(request, account);
  const area = await make(request, headers, "/regions", { name: `${regionName} ${name}` });
  const site = await make(request, headers, "/sites", {
    name,
    region_hid: area.hid,
    latitude: "41.878100",
    longitude: "-87.629800",
  });
  await signIn(page, account);
  await page.goto(`./geography/site/${encodeURIComponent(site.hid)}`);
  await expect(page.getByTestId("place-path")).toHaveText(`${regionName} ${name} > ${name}`);
  return site.hid;
}

/** Type a latitude in the site's Details, and press Save. */
async function saveLatitude(page: Page, latitude: string) {
  const details = region(page, "Details");
  await details.getByLabel("Latitude", { exact: true }).fill(latitude);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  return details;
}

test("a field of the wrong shape is said beside its input alone", async ({
  page,
  account,
  request,
}) => {
  const seen = await watch(page.context());
  const hid = await openSite(page, request, account, `Site-W1 ${suffix}`);
  const answered = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/sites/${hid}`) && response.request().method() === "PATCH",
  );
  const details = await saveLatitude(page, "91");
  expect((await answered).status()).toBe(422);

  const latitude = details.getByLabel("Latitude", { exact: true });
  await expect(latitude).toHaveAttribute("aria-invalid", "true");
  await expect(latitude).toHaveAccessibleDescription(/at most 90/);
  await expect(latitude).toBeFocused();
  await expect(details.locator(".alert")).toHaveCount(0);
  await expect(page.getByText(/wrong shape|Invalid input/)).toHaveCount(0);
  await expectClean(page, seen, ["422 PATCH"]);
});

test("a refusal of the wrong shape that names no field of the form says it is not saved, with the field under it", async ({
  page,
  account,
  request,
}) => {
  const seen = await watch(page.context());
  const hid = await openSite(page, request, account, `Site-W2 ${suffix}`);
  // A field the form has no input for, as a page that sends one wrongly would be told.
  let errors = [{ field: "row_version", message: "required" }];
  await page.route(`**/api/v1/sites/${hid}`, (route) =>
    route.request().method() !== "PATCH"
      ? route.fallback()
      : route.fulfill({
          status: 422,
          contentType: "application/problem+json",
          json: {
            type: "about:blank",
            title: "Invalid input",
            status: 422,
            detail: "the request has the wrong shape",
            errors,
          },
        }),
  );
  const details = await saveLatitude(page, "42.000000");
  const said = details.locator(".alert-error");
  await expect(said.locator("p").first()).toHaveText(NOT_VALID);
  await expect(said.getByRole("listitem")).toHaveText(["row_version: required"]);
  await expect(page.getByText(/wrong shape|Invalid input/)).toHaveCount(0);

  // One that names no field at all says so alone.
  errors = [];
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said).toHaveText(NOT_VALID);
  await expect(page.getByText(/wrong shape|Invalid input/)).toHaveCount(0);
  await expectClean(page, seen, ["422 PATCH", "422 PATCH"]);
});
