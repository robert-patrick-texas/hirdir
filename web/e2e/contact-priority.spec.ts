// The browser scenario of release 0.9.20 of the priority of a contact, changed on its row:
// of a circuit, its carrier, an agreement and a site. What is no number is said beneath the
// box once Enter or Set priority is pressed, nothing is sent, and the box has the keyboard;
// a number is taken.
//
// 0.9.27 (P-386): on the same pages and on a contract's, a priority refused because somebody
// else changed the naming says so in the words of every form, with Reload, which shows what
// the naming now has and leaves the keyboard in the box; and a priority typed stays while
// another form's save reads the record again, saying what somebody else changed it to.
//
// 0.9.27: a priority set by Enter in the box, or by Set priority pressed by the keyboard, leaves
// the keyboard in the box (review of round 3, pages-2, P-386 (5)).
//
// 0.9.27: a priority set at once after another is the person's own second change: it is sent at
// the version the first was answered with, and what is typed meanwhile stays (P-386).
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { type APIRequestContext, expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";
import { ofPath } from "./tableActionSteps";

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
    await expect(box).toBeFocused();
    // At once, and not only when the page has read the naming again.
    await box.fill("3");
    await box.press("Tab");
    await expect(set).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator(".alert-ok")).toContainText("is now 3.");
    await expect(set).toBeDisabled();
    await expect(box).toBeFocused();
  }
  await expectClean(page, seen, ["422 PATCH", "422 PATCH", "422 PATCH", "422 PATCH"]);
});

/** What a form says of a save refused as stale. */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/** A naming as the API answers it: what a change of it is sent with. */
interface Naming {
  hid: string;
  row_version: number;
}

/** A page with a priority box: where it is, what reads it again, and the naming in it. */
interface Box {
  page: string;
  /** The record of the page, which Details saves. */
  record: string;
  /** What the page reads again for the naming, once Details is saved. */
  reread: string;
  /** Where the naming is changed. */
  naming: string;
  made: Naming;
}

/** The pages with a priority box, each with a naming of its own in it, for the scenario named. */
async function boxes(
  request: APIRequestContext,
  headers: Headers,
  scenario: string,
): Promise<Box[]> {
  const add = async (path: string, data: Record<string, unknown>) =>
    (await make(request, headers, path, data)) as unknown as Naming;
  const named = (name: string) => `${name} ${id} ${scenario}`;
  const region = await add("/regions", { name: named("Priority Works") });
  const site = await add("/sites", { name: named("Campus"), region_hid: region.hid });
  const room = await add("/locations", { name: named("Room"), site_hid: site.hid });
  const carrier = await add("/vendors", { name: named("Example Carrier") });
  const person = await add("/contacts", { name: named("Ada Example") });
  const circuit = await add("/circuits", {
    name: named("Uplink"),
    carrier_hid: carrier.hid,
    a_location_hid: room.hid,
    z_note: "elsewhere",
  });
  const agreement = await add("/agreements", { name: named("Support"), vendor_hid: carrier.hid });
  const contract = await add("/contracts", {
    number: named("CON").replaceAll(" ", "-"),
    vendor_hid: carrier.hid,
  });
  const naming = { contact_hid: person.hid, role: "account_manager" };
  const of = async (
    record: string,
    path: string,
    data: Record<string, unknown> = naming,
  ): Promise<Box> => {
    const made = await add(path, data);
    const base = path.startsWith("/contact-assignments") ? path : `${path}/${made.hid}`;
    return {
      page: record,
      record: `/${record.replace(/^geography\/site\//, "sites/")}`,
      reread: path.startsWith("/contact-assignments") ? "/contact-assignments" : `/${record}`,
      naming: path.startsWith("/contact-assignments") ? `${base}/${made.hid}` : base,
      made,
    };
  };
  return [
    await of(`circuits/${circuit.hid}`, `/circuits/${circuit.hid}/contacts`),
    await of(`vendors/${carrier.hid}`, `/vendors/${carrier.hid}/contacts`),
    await of(`agreements/${agreement.hid}`, `/agreements/${agreement.hid}/contacts`),
    await of(`contracts/${contract.hid}`, `/contracts/${contract.hid}/contacts`),
    await of(`geography/site/${site.hid}`, "/contact-assignments", {
      site_hid: site.hid,
      contact_hid: person.hid,
      role: "technical",
    }),
  ];
}

/** Somebody else sets the priority of the naming, at the version it has now. */
async function setElsewhere(
  request: APIRequestContext,
  headers: Headers,
  box: Box,
  version: number,
  priority: number,
): Promise<number> {
  const made = await request.patch(`./api/v1${box.naming}`, {
    headers,
    data: { row_version: version, priority },
  });
  expect(made.status(), await made.text()).toBe(200);
  return ((await made.json()) as Naming).row_version;
}

/** Save the notes of Details, which reads the record of the page again. */
async function saveDetails(page: Page, box: Box, text: string) {
  const details = region(page, "Details").locator("form");
  const saved = answer(page, "PATCH", box.record);
  const reread = answer(page, "GET", box.reread);
  await details.getByLabel("Notes", { exact: true }).fill(text);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  expect((await reread).status()).toBe(200);
}

test("a priority refused over another's change offers Reload, and a priority typed stays while Details reads the record again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const all = await boxes(request, headers, "stale");
  const { seen, settled } = await open(page, account);
  for (const box of all) {
    await page.goto(`./${box.page}`);
    const field = page.getByLabel(/^Priority of /);
    const form: Locator = page.locator("form", { has: field });
    const set = form.getByRole("button", { name: "Set priority" });
    await expect(field).toHaveValue("1");
    await settled();

    // Somebody else gives it 3: the 2 typed here is refused, and Reload shows the 3.
    let version = await setElsewhere(request, headers, box, box.made.row_version, 3);
    await field.fill("2");
    const refused = answer(page, "PATCH", box.naming);
    await set.click();
    expect((await refused).status()).toBe(409);
    await expect(form.locator(".alert-warn > p").first()).toHaveText(STALE);
    const reload = form.getByRole("button", { name: "Reload" });
    await expect(reload).toBeFocused();
    const reread = answer(page, "GET", box.reread);
    await page.keyboard.press("Enter");
    expect((await reread).status()).toBe(200);
    await expect(form.locator(".alert-warn")).toHaveCount(0);
    await expect(field).toHaveValue("3");
    await expect(field).toBeFocused();
    await field.fill("2");
    await field.press("Enter");
    await expect(page.locator(".alert-ok")).toContainText("is now 2.");
    await expect(field).toHaveValue("2");
    version += 1;

    // A 5 typed here stays while Details reads the record again, which somebody else has
    // meanwhile given 4: the box says so, and saving puts the 5 in its place.
    await field.fill("5");
    await setElsewhere(request, headers, box, version, 4);
    await saveDetails(page, box, `Changed here ${id}`);
    await expect(field).toHaveValue("5");
    await expect(form).toContainText("Changed, now “4”. Save replaces it.");
    // The page reads the record again after the save, and has read it before somebody else
    // changes it next: it would read that change, and no version would be stale.
    const after = answer(page, "GET", box.reread);
    await set.click();
    await expect(page.locator(".alert-ok")).toContainText("is now 5.");
    expect((await after).status()).toBe(200);
    await expect(form).not.toContainText("Changed, now");
    version += 2;

    // Refused again over somebody else's 6, the refusal goes once Details reads the record
    // again, with no Reload, and the 7 typed is then saved.
    await setElsewhere(request, headers, box, version, 6);
    await field.fill("7");
    const stale = answer(page, "PATCH", box.naming);
    await set.click();
    expect((await stale).status()).toBe(409);
    await expect(form.locator(".alert-warn > p").first()).toHaveText(STALE);
    await saveDetails(page, box, `Changed once more ${id}`);
    await expect(form.locator(".alert-warn")).toHaveCount(0);
    await expect(field).toHaveValue("7");
    await set.click();
    await expect(page.locator(".alert-ok")).toContainText("is now 7.");
  }
  await expectClean(page, seen, Array(all.length * 2).fill("409 PATCH"));
});

test("a priority set again before the page has read the first is saved, wherever a contact has one, and what is typed while a change is out stays", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const all = await boxes(request, headers, "twice");
  const { seen, settled } = await open(page, account);
  for (const box of all) {
    await page.goto(`./${box.page}`);
    const field = page.getByLabel(/^Priority of /);
    const form: Locator = page.locator("form", { has: field });
    const set = form.getByRole("button", { name: "Set priority" });
    await expect(field).toHaveValue("1");
    await settled();
    // A slow server: the naming is not read again until it is let go.
    const reading = await hold(page, "GET", ofPath(box.reread));
    const save = async (priority: string) => {
      const saved = answer(page, "PATCH", box.naming);
      await field.fill(priority);
      await field.press("Enter");
      expect((await saved).status()).toBe(200);
      await expect(page.locator(".alert-ok")).toContainText(`is now ${priority}.`);
      await expect(field).toHaveValue(priority);
    };
    await save("2");
    await expect.poll(reading.asked).toBeGreaterThan(0);
    // As the naming now is, there is nothing to set; and back to 1 is a change.
    await expect(set).toBeDisabled();
    await save("3");
    await save("1");

    // The 5 typed while the 4 is out stays, and nobody else has changed it.
    const saving = await hold(page, "PATCH", ofPath(box.naming));
    const saved = answer(page, "PATCH", box.naming);
    await field.fill("4");
    await field.press("Enter");
    await expect.poll(saving.asked).toBe(1);
    await field.fill("5");
    saving();
    expect((await saved).status()).toBe(200);
    await expect(page.locator(".alert-ok")).toContainText("is now 4.");
    await expect(field).toHaveValue("5");
    await expect(form).not.toContainText("Changed, now");
    // The page reads the naming: the 5 stays, still with no such words, and is saved.
    const reread = answer(page, "GET", box.reread);
    reading();
    expect((await reread).status()).toBe(200);
    await page.unrouteAll({ behavior: "wait" });
    await expect(field).toHaveValue("5");
    await expect(form).not.toContainText("Changed, now");
    await set.click();
    await expect(page.locator(".alert-ok")).toContainText("is now 5.");
    await expect(page.locator(".alert-warn")).toHaveCount(0);
  }
  await expectClean(page, seen);
});
