// The browser scenario of release 0.9.20 of the priority of a contact, changed on its row:
// of a circuit, its carrier, an agreement and a site. What is no number is said beneath the
// box once Enter or Set priority is pressed, nothing is sent, and the box has the keyboard;
// a number is taken.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { expectClean, mark, signIn, test, watch } from "./support";

const id = mark("contact-priority");
const named = (name: string) => `${name} ${id}`;

test("a priority that is no number is said under its box, wherever a contact has one, and a number is set", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const add = async (path: string, data: Record<string, unknown>) =>
    (await make(request, headers, path, data)).hid;
  const region = await add("/regions", { name: named("Priority Works") });
  const site = await add("/sites", { name: named("Campus"), region_hid: region });
  const room = await add("/locations", { name: named("Room"), site_hid: site });
  const carrier = await add("/vendors", { name: named("Example Carrier") });
  const person = await add("/contacts", { name: named("Ada Example") });
  const circuit = await add("/circuits", {
    name: named("Uplink"),
    carrier_hid: carrier,
    a_location_hid: room,
    z_note: "elsewhere",
  });
  const agreement = await add("/agreements", {
    name: named("Support"),
    vendor_hid: carrier,
  });
  const naming = { contact_hid: person, role: "account_manager" };
  await add(`/circuits/${circuit}/contacts`, naming);
  await add(`/vendors/${carrier}/contacts`, naming);
  await add(`/agreements/${agreement}/contacts`, naming);
  await add("/contact-assignments", { site_hid: site, contact_hid: person, role: "technical" });

  const seen = await watch(page.context());
  await signIn(page, account);
  for (const path of [
    `circuits/${circuit}`,
    `vendors/${carrier}`,
    `agreements/${agreement}`,
    `geography/site/${site}`,
  ]) {
    await page.goto(`./${path}`);
    const box = page.getByLabel(/^Priority of /);
    const set = page.getByRole("button", { name: "Set priority" });
    const form = page.locator("form", { has: set });
    // As it is, there is nothing to set.
    await expect(box).toHaveValue("1");
    await expect(set).toBeDisabled();
    await box.fill("abc");
    await set.click();
    await expect(form).toContainText("A whole number, with digits only.");
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toBeFocused();
    // Typed again, it is said no more, until Enter asks again.
    await box.fill("");
    await expect(form).not.toContainText("A whole number");
    await box.press("Enter");
    await expect(form).toContainText("Must not be blank.");
    await expect(box).toBeFocused();
    // The server's refusal is said there too.
    await box.fill("0");
    await box.press("Enter");
    await expect(form).toContainText("greater than or equal to 1");
    await expect(box).toBeFocused();
    await box.fill("2");
    await box.press("Enter");
    await expect(page.locator(".alert-ok")).toContainText("is now 2.");
    await expect(box).toHaveValue("2");
  }
  await expectClean(page, seen, ["422 PATCH", "422 PATCH", "422 PATCH", "422 PATCH"]);
});
