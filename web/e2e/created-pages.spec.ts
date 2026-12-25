// The browser scenarios of 0.9.35 for the page that a create opens (P-405): each kind of
// record is made with the form of its list, and its page says "<Kind> <name> created.",
// once, by the name the page itself has for it. Back and Forward bring the words again, and
// a page reached another way says nothing. 0.9.36: the page has one live region for the words,
// from before the record is read, so that they are heard once (P-411).
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes. The capacity line is a draft, so that it is in no
// balance another file reads.

import { expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { chooseLocation } from "./geographySteps";
import { expectHeard, heardOn, listen } from "./heard";
import { make, session } from "./referenceSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

const id = mark("created-pages");
const vendor = `Example Networks ${id}`;
const room = `Room ${id}`;
const roomPath = `Region ${id} > Site ${id} > ${room}`;
const agreement = `Agreement ${id}`;
let vendorHid = "";

interface Create {
  /** The list, or the page, that has the form. */
  at: string;
  /** The button that opens the form, its title, and the button that sends it. */
  open: string;
  form: string;
  send: string;
  /** What the page says was made. */
  kind: string;
  name: string;
  fill: (form: Locator) => Promise<void>;
}

const named = (label: string, name: string) => (form: Locator) => form.getByLabel(label).fill(name);

const CREATES: Create[] = [
  {
    at: "./items",
    open: "New item",
    form: "New item",
    send: "Create item",
    kind: "Item",
    // With no name, the item is called by its host name.
    name: `sw-${id}`,
    fill: named("Hostname", `sw-${id}`),
  },
  {
    at: "./groups",
    open: "New group",
    form: "New group",
    send: "Create group",
    kind: "Group",
    name: `Group ${id}`,
    fill: named("Name (required)", `Group ${id}`),
  },
  {
    at: "./circuits",
    open: "New circuit",
    form: "New circuit",
    send: "Create circuit",
    kind: "Circuit",
    name: `Circuit ${id}`,
    fill: async (form) => {
      await form.getByLabel("Name (required)").fill(`Circuit ${id}`);
      await chooseLocation(form, room, roomPath, "A side: location");
      await form.getByLabel("Z side: note").fill("The carrier's network");
    },
  },
  {
    at: "./circuit-groups",
    open: "New circuit group",
    form: "New circuit group",
    send: "Create group",
    kind: "Circuit group",
    name: `Circuits ${id}`,
    fill: named("Name (required)", `Circuits ${id}`),
  },
  {
    at: "./contracts",
    open: "New contract",
    form: "New contract",
    send: "Create contract",
    kind: "Contract",
    name: `CN-${id}`,
    fill: async (form) => {
      await form.getByLabel("Number (required)").fill(`CN-${id}`);
      await form.getByLabel("Vendor", { exact: true }).selectOption({ label: vendor });
    },
  },
  {
    at: "./agreements",
    open: "New agreement",
    form: "New support agreement",
    send: "Create agreement",
    kind: "Support agreement",
    name: agreement,
    fill: async (form) => {
      await form.getByLabel("Name (required)").fill(agreement);
      await form.getByLabel("Vendor (required)").selectOption({ label: vendor });
    },
  },
  {
    at: "./owners",
    open: "New owner",
    form: "New owner",
    send: "Create owner",
    kind: "Owner",
    name: `Owner ${id}`,
    fill: named("Label (required)", `Owner ${id}`),
  },
  {
    at: "./operators",
    open: "New operator",
    form: "New operator",
    send: "Create operator",
    kind: "Operator",
    name: `Op ${id}`,
    fill: async (form) => {
      await form.getByLabel("Label (required)").fill(`Op ${id}`);
      await form.getByRole("radio", { name: "Nobody: an open assignment", exact: true }).check();
    },
  },
  {
    at: "./vendors",
    open: "New vendor",
    form: "New vendor",
    send: "Create vendor",
    kind: "Vendor",
    name: `Sample Systems ${id}`,
    fill: named("Name", `Sample Systems ${id}`),
  },
  {
    at: "./capacity",
    open: "New line",
    form: "New capacity line",
    send: "Create line",
    kind: "Capacity line",
    name: `Line ${id}`,
    fill: async (form) => {
      await form.getByLabel("Side (required)").selectOption({ label: "Demand" });
      await form.getByLabel("Name (required)").fill(`Line ${id}`);
      await form.getByLabel("Units each (required)").fill("1");
      await form.getByLabel("Record status").selectOption({ label: "Draft" });
    },
  },
  {
    at: "./purchases",
    open: "New request",
    form: "New purchase request",
    send: "Create request",
    kind: "Purchase request",
    name: `RITM-${id}`,
    fill: named("Reference (required)", `RITM-${id}`),
  },
  {
    at: "./systems",
    open: "New system",
    form: "New external system",
    send: "Create system",
    kind: "External system",
    name: `System ${id}`,
    fill: named("Name (required)", `System ${id}`),
  },
];

/** What the page says of a record just made. */
function said(page: Page): Locator {
  return page.getByRole("status").filter({ hasText: /\bcreated\b/i });
}

/** Make the record with its form, and see its page say so, once and by its own name. */
async function create(page: Page, one: Create): Promise<void> {
  await page.getByRole("button", { name: one.open, exact: true }).click();
  const form = region(page, one.form);
  await one.fill(form);
  const made = answer(page, "POST", /\/api\/v1\/[a-z-]+$/);
  await form.getByRole("button", { name: one.send, exact: true }).click();
  expect((await made).status(), `${one.kind} is made`).toBe(201);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(one.name);
  await expect(said(page)).toHaveText(`${one.kind} ${one.name} created.`);
  const path = new URL(page.url()).pathname;
  await expect(said(page).getByRole("link", { name: one.name, exact: true })).toHaveAttribute(
    "href",
    path,
  );
}

/** The words were said once, by a region that was on the page before them. */
async function saidOnce(page: Page, words: string): Promise<void> {
  await expectHeard(page, words);
  const times = (await heardOn(page)).heard.filter(({ text }) => text === words);
  expect(times, "how often it is said").toHaveLength(1);
}

test.beforeAll(async ({ request, account }) => {
  const headers = await session(request, account);
  vendorHid = (await make(request, headers, "/vendors", { name: vendor })).hid;
  const top = await make(request, headers, "/regions", { name: `Region ${id}` });
  const site = await make(request, headers, "/sites", {
    name: `Site ${id}`,
    region_hid: top.hid,
  });
  await make(request, headers, "/locations", { name: room, site_hid: site.hid });
});

for (const one of CREATES) {
  test(`P-405: the page of a new ${one.kind.toLowerCase()} says it was created, again on Forward, and not when it is opened by its address`, async ({
    page,
    account,
  }) => {
    const seen = await watch(page.context());
    await listen(page.context());
    await signIn(page, account);
    await page.goto(one.at);
    await create(page, one);
    await saidOnce(page, `${one.kind} ${one.name} created.`);
    const address = page.url();

    await page.goBack();
    await expect(page.getByRole("button", { name: one.open, exact: true })).toBeVisible();
    await expect(said(page)).toHaveCount(0);
    await page.goForward();
    await expect(said(page)).toHaveText(`${one.kind} ${one.name} created.`);

    // Opened by its address, as from a link, it says nothing of the create.
    await page.goto(one.at);
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(one.name);
    await expect(said(page)).toHaveCount(0);
    await expectClean(page, seen);
  });
}

for (const kind of ["Item", "Circuit"]) {
  test(`P-411: the page of a new ${kind.toLowerCase()} says it was created in one region, which stays as the record is read`, async ({
    page,
    account,
  }) => {
    const one = CREATES.find((each) => each.kind === kind) as Create;
    const seen = await watch(page.context());
    await listen(page.context());
    await signIn(page, account);
    await page.goto(one.at);
    await page.getByRole("button", { name: one.open, exact: true }).click();
    const form = region(page, one.form);
    await one.fill(form);
    const reading = await hold(page, "GET", /\/api\/v1\/(items|circuits)\/[^/?]+$/);
    await form.getByRole("button", { name: one.send, exact: true }).click();
    const words = `${kind} ${one.name} created.`;
    await expect(said(page)).toHaveText(words);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(kind);
    await said(page).evaluate((region) => region.setAttribute("data-seen", ""));
    reading();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(one.name);
    await expect(said(page)).toHaveText(words);
    await expect(said(page)).toHaveAttribute("data-seen", "");
    await saidOnce(page, words);
    await page.unrouteAll({ behavior: "wait" });
    await expectClean(page, seen);
  });
}

test("P-405: a contract made in an agreement says so on its own page, and a change takes the words away", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const within = `Agreement of contracts ${id}`;
  const parent = await make(request, headers, "/agreements", {
    name: within,
    vendor_hid: vendorHid,
  });
  const seen = await watch(page.context());
  await listen(page.context());
  await signIn(page, account);
  await page.goto(`./agreements/${parent.hid}`);
  const number = `CN-IN-${id}`;
  await create(page, {
    at: "",
    open: "New contract in this agreement",
    form: `New contract in ${within}`,
    send: "Create contract",
    kind: "Contract",
    name: number,
    fill: named("Number (required)", number),
  });
  await saidOnce(page, `Contract ${number} created.`);

  const details = region(page, "Details");
  await details.getByLabel("Support level").fill("8x5");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Contract saved.")).toBeVisible();
  await expect(said(page)).toHaveCount(0);
  await expectClean(page, seen);
});

test("P-411: a site made in a region is said to be created once, by one of the two pages", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const parent = await make(request, headers, "/regions", { name: `Region of sites ${id}` });
  const seen = await watch(page.context());
  await listen(page.context());
  await signIn(page, account);
  await page.goto(`./geography/region/${parent.hid}`);
  const name = `Site in it ${id}`;
  await page.getByRole("button", { name: "New site in it", exact: true }).click();
  const form = region(page, "New site");
  await form.getByLabel(/^Name/).fill(name);
  await form.getByRole("button", { name: /^Create/ }).click();
  await expect(page).toHaveURL(/\/geography\/site\//);
  await expect(said(page)).toHaveText(`Site ${name} created.`);
  await saidOnce(page, `Site ${name} created.`);
  await expectClean(page, seen);
});
