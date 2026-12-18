// The browser scenarios of 0.9.26, P-381 (2): the forms among the first facts of an item's
// page offer Reload after a stale refusal, as the other forms of the page do. Each is
// refused as stale over another's change, offers Reload, and is done once the item is read
// again:
//
//   Make <item> its host, of an item entered as installed in another; Make it its host, of a
//   virtual context that holds the serial number of an item; and Make it a stack, of a
//   switch that stands alone.
//
// Join a stack, beside them, sends no version of the item: the server does not refuse it as
// stale, and it has no scenario here. Make it a stack keeps to a window 360 pixels wide, with
// its stale refusal and Reload, where its fields held the page wider (0.9.26).
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in every name it gives a record: the vendor, the models and the items, made through
// the API as that Admin. It changes no setting, no list of choices, no lifecycle rule and no
// account but its own, and reads only its own records.

import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { answer } from "./answers";
import { open } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change } from "./retiredSteps";
import { noSidewaysScroll } from "./structure";
import { expectClean, mark, test } from "./support";

const id = mark("item-reload");
/** A host name of this file, which begins with its mark. */
const host = (name: string) => `${id}-${name}`;
/** A serial number of this file: its mark's random part, in capitals, after a word. */
const serial = (name: string) => `${name}${id.slice(-6).toUpperCase()}`;

/** What a form says of a save refused as stale (P-374 (1)). */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/** The models the scenarios make their items of, made once. */
let models: { box: string; vm: string; vdc: string; switch: string } | undefined;

async function modelsOf(request: APIRequestContext, headers: Headers) {
  if (models) return models;
  const vendor = (await make(request, headers, "/vendors", { name: `Example Systems ${id}` })).hid;
  const entry = async (pid: string, more: Record<string, string>) =>
    (await make(request, headers, "/catalog-entries", { vendor_hid: vendor, pid, ...more })).hid;
  models = {
    box: await entry(`SRV-${id}`, { model_name: `Example Server ${id}` }),
    vm: await entry(`VM-${id}`, { kind: "virtual_machine" }),
    vdc: await entry(`VDC-${id}`, { kind: "virtual_context" }),
    switch: await entry(`SW-${id}`, { model_name: `Edge Switch ${id}`, type: "switch" }),
  };
  return models;
}

/**
 * The refusal a form shows: the first paragraph of its notice. A stale save is a warning,
 * in orange; the server out of reach is an error, in red (P-387 (2)).
 */
function refusal(part: Locator, kind: "warn" | "error" = "warn"): Locator {
  return part.locator(`.alert-${kind} > p`).first();
}

/** An item's page, opened, with its name as its heading. */
async function openItem(page: Page, hid: string, name: string): Promise<string> {
  await page.goto(`./items/${hid}`);
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  return `/items/${hid}`;
}

/** Somebody else changes the item's comments, which no form here shows. */
async function changeItem(request: APIRequestContext, headers: Headers, path: string) {
  await change(request, headers, "patch", path, { comments: `Changed by another admin ${id}` });
}

/**
 * Press Reload under a stale refusal, and wait until the form has taken the item read
 * again: the refusal is gone then.
 */
async function reload(page: Page, part: Locator, path: string): Promise<void> {
  const reread = answer(page, "GET", path);
  await part.getByRole("button", { name: "Reload", exact: true }).click();
  expect((await reread).status()).toBe(200);
  await expect(refusal(part)).toHaveCount(0);
}

test("Make <server> its host, of an item installed in it, offers Reload after a stale refusal, and is done after it (P-381 (2))", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const made = await modelsOf(request, headers);
  const server = host("esx-01");
  const serverHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.box,
      hostname: server,
      lifecycle_state: "Prod",
    })
  ).hid;
  const vm = host("vm-legacy");
  const vmHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.vm,
      hostname: vm,
      parent_item_hid: serverHid,
    })
  ).hid;
  const path = await openItem(page, vmHid, vm);
  const installed = page.getByTestId("installed-in");
  const press = installed.getByRole("button", { name: `Make ${server} its host` });
  await expect(press).toBeVisible();
  await settled();

  await changeItem(request, headers, path);
  const refused = answer(page, "PATCH", path);
  await press.click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(installed)).toHaveText(STALE);

  await reload(page, installed, path);
  const saved = answer(page, "PATCH", path);
  await press.click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("runs-on").getByTestId("host-link")).toHaveText(server);
  await expect(page.getByTestId("installed-in")).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH"]);
});

test("Make it its host, of a virtual context that holds a switch's serial number, offers Reload after a stale refusal, and is done after it (P-381 (2))", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const made = await modelsOf(request, headers);
  const number = serial("N7K");
  const context = host("n7k-01-vdc2");
  const contextHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.vdc,
      hostname: context,
      serial_number: number,
    })
  ).hid;
  const chassis = host("n7k-01");
  await make(request, headers, "/items", {
    catalog_entry_hid: made.box,
    hostname: chassis,
    serial_number: number,
    lifecycle_state: "Prod",
  });
  const path = await openItem(page, contextHid, context);
  const of = page.getByTestId("serial-of");
  await expect(of).toContainText(`${number} is the serial number of ${chassis}`);
  const press = of.getByRole("button", { name: "Make it its host" });
  await settled();

  await changeItem(request, headers, path);
  const refused = answer(page, "PATCH", path);
  await press.click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(of)).toHaveText(STALE);

  await reload(page, of, path);
  const saved = answer(page, "PATCH", path);
  await press.click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("runs-on").getByTestId("host-link")).toHaveText(chassis);
  await expect(page.getByTestId("serial-of")).toHaveCount(0);
  await expectClean(page, seen, ["409 PATCH"]);
});

test("Make it a stack, of a switch that stands alone, offers Reload after a stale refusal, and is done after it (P-381 (2))", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  const made = await modelsOf(request, headers);
  const name = host("lab-sw1");
  const switchHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.switch,
      hostname: name,
      serial_number: serial("LAB"),
      lifecycle_state: "Prod",
    })
  ).hid;
  const path = await openItem(page, switchHid, name);
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  const form = page.getByRole("region", { name: "Make it a stack" });
  const stackName = host("lab-stk1");
  await form.getByLabel("Name of the stack").fill(stackName);
  await settled();

  await changeItem(request, headers, path);
  const refused = answer(page, "POST", `${path}/make-stack`);
  await form.getByRole("button", { name: "Make the stack" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);

  // Reload reads the item again; the form stays open, with the name typed.
  await reload(page, form, path);
  await expect(form.getByLabel("Name of the stack")).toHaveValue(stackName);
  const done = answer(page, "POST", `${path}/make-stack`);
  await form.getByRole("button", { name: "Make the stack" }).click();
  expect((await done).status()).toBe(201);
  await expect(page.getByRole("heading", { level: 1, name: stackName })).toBeVisible();
  await expectClean(page, seen, ["409 POST"]);
});

// 0.9.26: the fields of the form held the item's page 103 pixels wider than the window.
test("Make it a stack, opened at 360 pixels, scrolls the item's page nowhere sideways, with its stale refusal too", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const { seen, settled } = await open(page, account);
  await page.setViewportSize({ width: 360, height: 740 });
  const made = await modelsOf(request, headers);
  const name = host("narrow-sw1");
  const switchHid = (
    await make(request, headers, "/items", {
      catalog_entry_hid: made.switch,
      hostname: name,
      serial_number: serial("NAR"),
      lifecycle_state: "Prod",
    })
  ).hid;
  const path = await openItem(page, switchHid, name);
  await noSidewaysScroll(page);
  await page.getByTestId("stack-member").getByRole("button", { name: "Make it a stack" }).click();
  const form = page.getByRole("region", { name: "Make it a stack" });
  await expect(form.getByLabel("Name of the stack")).toBeVisible();
  await settled();
  await noSidewaysScroll(page);

  await changeItem(request, headers, path);
  const refused = answer(page, "POST", `${path}/make-stack`);
  await form.getByRole("button", { name: "Make the stack" }).click();
  expect((await refused).status()).toBe(409);
  await expect(refusal(form)).toHaveText(STALE);
  await noSidewaysScroll(page);
  await reload(page, form, path);
  await noSidewaysScroll(page);
  await expectClean(page, seen, ["409 POST"]);
});
