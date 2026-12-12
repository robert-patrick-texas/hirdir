// The browser scenario of how a model is recognized, of 0.9.20 (P-337, P-351, scenario S70
// in the web page):
//
//   A vendor is given its enterprise number, and a model of it two other spellings of its
//   PID and an SNMP identifier; an identifier outside the vendor's number is refused, at its
//   field. The vendor and the model show them. Typed in New item, a spelling finds the
//   model, and so it does in the filter box of the catalog; and it finds the line of a
//   purchase request for that model, in the list of lines and where an item is put on the
//   line it arrived on, since the name on the box may be that spelling. Added all the same as another
//   model, the spelling is refused, naming the model that has it, which Use it then
//   chooses. Another model given the same spelling is refused, and so is another vendor
//   given the same number, each with a link to the record that has it.
//
// It keeps to the rules of support.ts: an account of its own and names of its own, and
// nothing changed that another file reads. The enterprise number is a random one of seven
// digits, above those that are given out, so that no other file and no real vendor has it.

import { randomInt } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { answer, listed, queried } from "./answers";
import { make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const suffix = mark("recognized-models");
const maker = `Example Networks ${suffix}`;
const other = `Other Networks ${suffix}`;
const pid = `EN-48P-${suffix}`;
const spelled = `EN48P/A-${suffix}`;
const short = `EN48-${suffix}`;
const twin = `EN-24P-${suffix}`;
const number = randomInt(1_000_000, 10_000_000);
const identifier = `1.3.6.1.4.1.${number}.1.208`;

const made = { vendor: "", other: "", entry: "", twin: "" };

/** Type into the search for a catalog entry of New item, and wait for the server's answer. */
async function searched(page: Page, typed: string) {
  const found = listed(page, "/catalog-entries", typed);
  await region(page, "New item").getByLabel("Catalog entry").fill(typed);
  await found;
}

test("S70: a vendor is given its enterprise number, and a model its other spellings and its identifier", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const headers = await session(request, account);
  made.vendor = (await make(request, headers, "/vendors", { name: maker })).hid;
  made.other = (await make(request, headers, "/vendors", { name: other })).hid;
  const entry = (name: string) =>
    make(request, headers, "/catalog-entries", {
      vendor_hid: made.vendor,
      pid: name,
      model_name: `Model ${name}`,
    });
  made.entry = (await entry(pid)).hid;
  made.twin = (await entry(twin)).hid;
  const seen = await watch(page.context());
  await signIn(page, account);

  // The vendor's number.
  await page.goto(`./vendors/${made.vendor}`);
  await expect(page.getByTestId("enterprise-number")).toHaveText("—");
  const vendor = region(page, "Details");
  // One that is no whole number is said so as Save is pressed.
  await vendor.getByLabel("Enterprise number").fill("nine");
  await vendor.getByRole("button", { name: "Save" }).click();
  await expect(vendor.getByText("A whole number, with digits only.")).toBeVisible();
  await expect(vendor.getByLabel("Enterprise number")).toBeFocused();
  await vendor.getByLabel("Enterprise number").fill(String(number));
  await vendor.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The vendor was saved.")).toBeVisible();
  await expect(page.getByTestId("enterprise-number")).toHaveText(String(number));

  // Another vendor is refused the same number, with a link to the one that has it.
  await page.goto(`./vendors/${made.other}`);
  await vendor.getByLabel("Enterprise number").fill(String(number));
  await vendor.getByRole("button", { name: "Save" }).click();
  await expect(vendor.getByLabel("Enterprise number")).toHaveAttribute("aria-invalid", "true");
  await expect(vendor.locator(".alert-error").getByRole("link", { name: maker })).toBeVisible();

  // The model's other spellings, one to a line, and an identifier outside the number.
  await page.goto(`./catalog/${made.entry}`);
  const details = region(page, "Details");
  await details.getByLabel("Also known as").fill(`${spelled}\n${short}`);
  await details.getByLabel("SNMP identifiers").fill("1.3.6.1.4.1.1.1.208");
  await details.getByRole("button", { name: "Save" }).click();
  const box = details.getByLabel("SNMP identifiers");
  await expect(box).toHaveAttribute("aria-invalid", "true");
  await expect(box).toBeFocused();
  await expect(details.getByText(`the number of ${maker}`, { exact: false })).toBeVisible();
  await box.fill(`.${identifier}`);
  await details.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The catalog entry was saved.")).toBeVisible();
  const facts = region(page, "Catalog entry");
  await expect(facts.getByText(`${spelled}, ${short}`, { exact: true })).toBeVisible();
  await expect(facts.getByText(identifier, { exact: true })).toBeVisible();

  // Another model of the vendor is refused the spelling, with a link to the model.
  await page.goto(`./catalog/${made.twin}`);
  await details.getByLabel("Also known as").fill(spelled.toLowerCase());
  await details.getByRole("button", { name: "Save" }).click();
  await expect(details.getByLabel("Also known as")).toHaveAttribute("aria-invalid", "true");
  await expect(
    details.locator(".alert-error").getByRole("link", { name: `${maker} ${pid}` }),
  ).toBeVisible();

  await expectClean(page, seen, ["409 PATCH", "422 PATCH", "409 PATCH"]);
});

test("S70: a spelling of its PID finds the model wherever a model is searched for", async ({
  page,
  account,
}) => {
  test.setTimeout(150_000);
  const seen = await watch(page.context());
  await signIn(page, account);

  // The filter box of the catalog.
  await page.goto("./catalog");
  await page.getByLabel("Filter", { exact: true }).fill(spelled);
  const entries = queried(page, "/catalog-entries/query", spelled);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await entries;
  await expect(page.getByTestId("grid-total")).toHaveText("1 catalog entry");
  await expect(page.getByTestId("grid-catalog").getByRole("link", { name: pid })).toBeVisible();

  // New item: the spelling finds the model, which is offered by its PID.
  await page.goto("./items");
  await page.getByRole("button", { name: "New item" }).click();
  const form = region(page, "New item");
  await searched(page, spelled);
  const found = form.getByRole("list", { name: "Catalog entries that match" });
  await expect(found.getByRole("button")).toHaveText([`${pid} · ${maker} · Model ${pid}`]);

  // Added as a model of its own all the same, the spelling is refused, naming the model
  // that has it, which is then chosen.
  await form.getByRole("button", { name: "Add a model to the catalog" }).click();
  const add = form.getByRole("group", { name: "Add a model to the catalog" });
  await add.getByLabel("Vendor").selectOption({ label: maker });
  await expect(add.getByLabel("PID")).toHaveValue(spelled);
  const refused = answer(page, "POST", "/catalog-entries");
  await add.getByRole("button", { name: "Add to the catalog" }).click();
  expect((await refused).status(), "the spelling another model has is refused").toBe(409);
  await expect(add.locator(".field-error")).toContainText(`is an alias of ${maker} ${pid}`);
  await add.getByRole("button", { name: "Use it" }).click();
  await expect(form.getByTestId("chosen-catalog_entry_hid")).toHaveText(
    `${pid} · ${maker} · Model ${pid}`,
  );

  await expectClean(page, seen, ["409 POST"]);
});

test("P-337: a purchase line is found by the spelling on the box that arrived", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const reference = `REQ-${suffix}`;
  await make(request, headers, "/purchase-requests", {
    reference,
    lines: [
      { catalog_entry_hid: made.twin, quantity: 1 },
      { catalog_entry_hid: made.entry, quantity: 2 },
    ],
  });
  const item = await make(request, headers, "/items", { hostname: `${suffix}-sw-01` });
  const seen = await watch(page.context());
  await signIn(page, account);

  // The list of purchase lines.
  await page.goto("./purchases/lines");
  await page.getByLabel("Filter", { exact: true }).fill(short);
  const filtered = listed(page, "/purchase-lines", short);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await filtered;
  await expect(page.getByTestId("grid-total")).toHaveText("1 line");
  await expect(page.getByTestId("grid-purchase-lines")).toContainText(pid);

  // Name the line it arrived on, on the page of an item.
  await page.goto(`./items/${item.hid}`);
  await page.getByRole("button", { name: "Name the line it arrived on" }).click();
  const lines = listed(page, "/purchase-lines", short);
  await page.getByTestId("set-purchase-line").getByRole("searchbox").fill(short);
  await lines;
  await expect(page.getByRole("list", { name: "Lines that match" }).getByRole("button")).toHaveText(
    [`${reference}/2 · ${maker} ${pid} · 2 of 2 still to come`],
  );

  await expectClean(page, seen);
});
