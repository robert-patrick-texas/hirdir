// The browser scenarios of where the keyboard is after an action that takes its own button
// or form away, release 0.9.23 (P-360):
//
//   Save in the form of details of an item, a device group, a site, a circuit, a contract
//   or a model: the keyboard stays in the field that Enter was pressed in, also where the
//   page makes the form anew, and follows whoever moves on to another field meanwhile;
//   pressed on the button Save, it stays at the foot of the form. Replace this item opens
//   its form with the keyboard in it. A device chosen to connect to a circuit leaves it in
//   the box it was found by, for the next. Apply, and Resume of an apply that stopped, put
//   it on the job; one that is refused leaves it on its button. A bulk edit that closes
//   gives it back to the button Bulk edit. A preview that is refused leaves it on the
//   button that asked, or in the field that was refused.
//   Whoever has gone elsewhere meanwhile, or scrolled away, is left there, and a pointer
//   gets no ring where none was.
//
// Each is done by the keyboard alone, and looked at once the page has read all that it
// reads after it, not in the next frame: a form that is made anew a moment later loses
// the keyboard again. What has it must be on show too, and not beneath a bar that stays at
// the edge of the window.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and every
// record and file has its mark in its name. Each scenario makes what it needs, so that one
// that fails says nothing of the next.

import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { answer } from "./answers";
import { type Headers, make, session } from "./referenceSteps";
import { region, whenApplied } from "./structure";
import { type Account, expectClean, mark, signIn, test, watch } from "./support";

const suffix = mark("keyboard-focus");
/** More than a hundred: the server previews it in the background. */
const MANY = 120;

type Job = { hid: string; status: string; file_name: string | null };

/** Sign in on a page that is watched, and know when it has read all that it reads. */
async function open(page: Page, account: Account) {
  const seen = await watch(page.context());
  let asked = 0;
  let last = Date.now();
  page.on("request", () => {
    asked += 1;
    last = Date.now();
  });
  const ended = () => {
    asked -= 1;
    last = Date.now();
  };
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  await signIn(page, account);
  /** The page waits for no answer, and has asked for nothing for half a second. */
  const settled = () =>
    expect
      .poll(() => asked === 0 && Date.now() - last > 500, {
        message: "the page has read all that it reads",
        timeout: 30_000,
      })
      .toBe(true);
  return { seen, settled };
}

/** What has the keyboard, by its role and its name: null where nothing on the page has it. */
async function keyboardOn(page: Page): Promise<string | null> {
  const at = page.locator(":focus");
  if ((await at.count()) === 0) return null;
  return (await at.ariaSnapshot()).split("\n")[0] ?? "";
}

/**
 * The keyboard is on what it is expected on, now that the page has settled, and that is
 * on show: in the window, with nothing over it.
 */
async function expectKeyboardOn(page: Page, settled: () => Promise<void>, where: Locator) {
  await settled();
  expect(await keyboardOn(page), "the keyboard is lost to the page").not.toBeNull();
  await expect(where).toBeFocused();
  await expect(where).toBeInViewport();
  const covered = await where.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(
      Math.min(box.left + box.width / 2, window.innerWidth - 1),
      box.top + box.height / 2,
    );
    return !node.contains(top);
  });
  expect(covered, "what has the keyboard is beneath something else").toBe(false);
}

/**
 * The keyboard is on the heading of a job, or on the sentence that opens the preview of a
 * bulk edit, now that the page has settled. The window stays where it was, at what the job
 * came to, which is on show: the heading may be above it.
 */
async function expectKeyboardOnJob(
  page: Page,
  settled: () => Promise<void>,
  heading: Locator,
  cameTo: Locator,
) {
  await settled();
  expect(await keyboardOn(page), "the keyboard is lost to the page").not.toBeNull();
  await expect(heading).toBeFocused();
  await expect(cameTo).toBeInViewport();
}

/** Press a key on a control, as whoever came to it with the Tab key does. */
async function press(control: Locator, key = "Enter") {
  await control.focus();
  await control.page().keyboard.press(key);
}

/** The items of these hostnames, through the API, and their HIDs. */
async function items(request: APIRequestContext, headers: Headers, ...hostnames: string[]) {
  const made: string[] = [];
  for (const hostname of hostnames) {
    made.push((await make(request, headers, "/items", { hostname })).hid);
  }
  return made;
}

/** A circuit, with the place its A side is at. */
async function circuit(request: APIRequestContext, headers: Headers, name: string) {
  const { hid: region_hid } = await make(request, headers, "/regions", {
    name: `Focus Region ${name}`,
  });
  const { hid: site_hid } = await make(request, headers, "/sites", {
    name: `Focus Site ${name}`,
    region_hid,
  });
  const { hid: a_location_hid } = await make(request, headers, "/locations", {
    name: `Focus Room ${name}`,
    site_hid,
  });
  const made = await make(request, headers, "/circuits", {
    name,
    a_location_hid,
    z_note: "carrier network",
  });
  return made.hid;
}

/** The form of details of each kind of record: a record made, its page, and a field of text. */
const DETAILS: ReadonlyArray<{
  what: string;
  field: string;
  make: (request: APIRequestContext, headers: Headers) => Promise<string>;
}> = [
  {
    what: "item",
    field: "asset_tag",
    make: async (request, headers) =>
      `./items/${(await items(request, headers, `${suffix}-details`)).join()}`,
  },
  {
    what: "device group",
    field: "fqdn",
    make: async (request, headers) => {
      const name = `${suffix}-group`;
      const made = await make(request, headers, "/device-groups", { name, type: "cluster" });
      return `./groups/${made.hid}`;
    },
  },
  {
    what: "site",
    field: "time_zone",
    make: async (request, headers) => {
      const top = await make(request, headers, "/regions", { name: `Region ${suffix}` });
      const made = await make(request, headers, "/sites", {
        name: `Site ${suffix}`,
        region_hid: top.hid,
      });
      return `./geography/site/${made.hid}`;
    },
  },
  {
    what: "circuit",
    field: "billing_account",
    make: async (request, headers) =>
      `./circuits/${await circuit(request, headers, `${suffix} details`)}`,
  },
  {
    what: "contract",
    field: "support_level",
    make: async (request, headers) => {
      const vendor = await make(request, headers, "/vendors", { name: `${suffix} Support` });
      const made = await make(request, headers, "/contracts", {
        number: `CON-${suffix}`,
        vendor_hid: vendor.hid,
      });
      return `./contracts/${made.hid}`;
    },
  },
  {
    what: "model",
    field: "model_name",
    make: async (request, headers) => {
      const vendor = await make(request, headers, "/vendors", { name: `${suffix} Maker` });
      const made = await make(request, headers, "/catalog-entries", {
        vendor_hid: vendor.hid,
        pid: `PID-${suffix}`,
      });
      return `./catalog/${made.hid}`;
    },
  },
];

for (const kind of DETAILS) {
  test(`Save by Enter in the details of one ${kind.what} leaves the keyboard in the field`, async ({
    page,
    account,
    request,
  }) => {
    test.setTimeout(120_000);
    const at = await kind.make(request, await session(request, account));
    const { seen, settled } = await open(page, account);
    await page.goto(at);
    const form = region(page, "Details").locator("form");
    const field = form.locator(`[name="${kind.field}"]`);
    const value = kind.field === "time_zone" ? "America/Chicago" : `${suffix}-one`;
    await field.fill(value);
    const saved = answer(page, "PATCH", /./);
    await press(field);
    expect((await saved).status()).toBe(200);
    await expectKeyboardOn(page, settled, field);
    await expect(field).toHaveValue(value);
    await expect(form.getByRole("button", { name: "Undo changes" })).toBeDisabled();
    // The next change is typed at once.
    await page.keyboard.type("x");
    await expect(field).toHaveValue(`${value}x`);
    await expectClean(page, seen);
  });
}

/** Hold what the page reads of an item again, as a busy server does, until it is let go. */
async function holdReads(page: Page, hid: string): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(`**/api/v1/items/${hid}`, async (route) => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  return letGo;
}

test("whoever moves on to another field while the page reads the record again stays in it, where they type", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const [hid = ""] = await items(request, headers, `${suffix}-moved-on`);
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${hid}`);
  const form = region(page, "Details").locator("form");
  const tag = form.locator('[name="asset_tag"]');
  await tag.fill(`AT-${suffix}`);
  const letGo = await holdReads(page, hid);
  await press(tag);
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await expect(tag).toBeFocused();
  await page.keyboard.press("Tab");
  const name = form.locator('[name="name"]');
  await expect(name).toBeFocused();
  await page.keyboard.type("Core 1");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  letGo();
  await expectKeyboardOn(page, settled, name);
  await page.keyboard.type(" Switch");
  await expect(name).toHaveValue("Core Switch 1");
  await expectClean(page, seen);
});

test("whoever scrolls away from the form while the page reads the record again is not brought back", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const [hid = ""] = await items(request, headers, `${suffix}-scrolled`);
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${hid}`);
  const tag = region(page, "Details").locator('[name="asset_tag"]');
  await tag.fill(`SC-${suffix}`);
  const letGo = await holdReads(page, hid);
  await press(tag);
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await expect(tag).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0));
  letGo();
  await settled();
  await expect(tag).toBeFocused();
  expect(await page.evaluate(() => window.scrollY), "the window stays at its top").toBe(0);
  await expectClean(page, seen);
});

test("the button Save, pressed with the keyboard, leaves it at the foot of the form", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const [hid = ""] = await items(request, headers, `${suffix}-button`);
  const { seen, settled } = await open(page, account);
  await page.goto(`./items/${hid}`);
  const form = region(page, "Details").locator("form");
  await form.locator('[name="asset_tag"]').fill(`BT-${suffix}`);
  const saved = answer(page, "PATCH", `/items/${hid}`);
  await press(form.getByRole("button", { name: "Save", exact: true }), "Space");
  expect((await saved).status()).toBe(200);
  await expectKeyboardOn(page, settled, form.locator(".form-foot"));
  await expectClean(page, seen);
});

test("whoever goes elsewhere while a save or an apply is answered is left there", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const [hid = ""] = await items(request, headers, `${suffix}-elsewhere`);
  const { seen, settled } = await open(page, account);
  let letGo = () => {};
  const hold = async (route: Route) => {
    if (route.request().method() !== "GET") {
      await new Promise<void>((resolve) => {
        letGo = resolve;
      });
    }
    await route.fallback();
  };
  const find = page.getByRole("searchbox", { name: "Find an item" });

  await page.goto(`./items/${hid}`);
  const tag = region(page, "Details").locator('[name="asset_tag"]');
  await tag.fill(`ET-${suffix}`);
  await page.route(`**/api/v1/items/${hid}`, hold);
  await press(tag);
  await expect(tag).toBeDisabled();
  await find.focus();
  letGo();
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await settled();
  await expect(find).toBeFocused();

  const job = await previewed(page, contacts("elsewhere", 2));
  await page.route(`**/api/v1/imports/${job.hid}/apply`, hold);
  const apply = page.getByRole("button", { name: "Apply 2 rows" });
  await press(apply);
  await expect(apply).toBeDisabled();
  await find.focus();
  letGo();
  await whenApplied(page, 2);
  await settled();
  await expect(find).toBeFocused();
  await expectClean(page, seen);
});

test("a pointer gets no ring where none was: Save, a device chosen, Apply and Close", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const pointed = `${suffix}-pointed`;
  const [hid = ""] = await items(request, headers, `${pointed}-1`, `${pointed}-2`);
  const link = await circuit(request, headers, `${pointed} link`);
  const { seen, settled } = await open(page, account);
  const ring = page.locator(":focus-visible");

  await page.goto(`./items/${hid}`);
  const details = region(page, "Details");
  await details.locator('[name="asset_tag"]').fill(`PT-${suffix}`);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The item was saved.")).toBeVisible();
  await settled();
  await expect(ring).toHaveCount(0);

  await page.goto(`./circuits/${link}`);
  const connect = region(page, "Connect devices");
  await connect.getByLabel("Add an item").fill(`${pointed}-2`);
  await connect.getByRole("button", { name: new RegExp(`^${pointed}-2`) }).click();
  await expect(page.getByTestId("devices-to-connect").locator("tbody tr")).toHaveCount(1);
  await settled();
  await expect(ring).toHaveCount(0);

  await previewed(page, contacts("pointed", 2));
  await page.getByRole("button", { name: "Apply 2 rows" }).click();
  await whenApplied(page, 2);
  await settled();
  await expect(ring).toHaveCount(0);

  const { panel } = await bulkEdit(page, `hostname:prefix:${pointed}-`, 2);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toHaveCount(0);
  await settled();
  await expect(ring).toHaveCount(0);
  await expectClean(page, seen);
});

for (const section of ["Replacement", "Hardware seen"]) {
  test(`Replace this item under ${section} opens its form with the keyboard in it`, async ({
    page,
    account,
    request,
  }) => {
    test.setTimeout(120_000);
    const headers = await session(request, account);
    const id = `${suffix}-${section.slice(0, 4).toLowerCase()}`;
    const vendor = await make(request, headers, "/vendors", { name: `${id} Maker` });
    const model = await make(request, headers, "/catalog-entries", {
      vendor_hid: vendor.hid,
      pid: `PID-${id}`,
    });
    // What was seen there is other hardware: the second button stands beside it.
    const made = await make(request, headers, "/items", {
      hostname: id,
      catalog_entry_hid: model.hid,
      serial_number: `SN-${id}`,
      observed_serial_number: `SEEN-${id}`,
    });
    const { seen, settled } = await open(page, account);
    await page.goto(`./items/${made.hid}`);
    await press(region(page, section).getByRole("button", { name: "Replace this item" }));
    await expectKeyboardOn(page, settled, page.getByLabel("What takes its place"));
    await expectClean(page, seen);
  });
}

for (const { what, box, path, type } of [
  { what: "an item", box: "Add an item", path: "/items", type: undefined },
  { what: "a device group", box: "Add a device group", path: "/device-groups", type: "cluster" },
]) {
  test(`${what} chosen to connect to a circuit leaves the keyboard in the box it was found by`, async ({
    page,
    account,
    request,
  }) => {
    test.setTimeout(120_000);
    const headers = await session(request, account);
    const id = `${suffix}-${type ?? "router"}`;
    const hid = await circuit(request, headers, `${id} link`);
    for (const name of [`${id}-1`, `${id}-2`]) {
      await make(request, headers, path, type ? { name, type } : { hostname: name });
    }
    const { seen, settled } = await open(page, account);
    await page.goto(`./circuits/${hid}`);
    const connect = region(page, "Connect devices");
    const pending = page.getByTestId("devices-to-connect").locator("tbody tr");
    const search = connect.getByLabel(box);
    await search.focus();
    // One after the other, the second typed where the keyboard is already.
    for (const [at, name] of [`${id}-1`, `${id}-2`].entries()) {
      await page.keyboard.type(name);
      await press(connect.getByRole("button", { name: new RegExp(`^${name}`) }));
      await expect(pending).toHaveCount(at + 1);
      await expectKeyboardOn(page, settled, search);
      await expect(search).toHaveValue("");
    }
    await expectClean(page, seen);
  });
}

/** A file of new contacts of this file's own. */
function contacts(part: string, rows: number) {
  const lines = Array.from(
    { length: rows },
    (_, at) =>
      `Keyboard Focus ${suffix} ${part} ${at + 1},kf-${suffix}-${part}-${at + 1}@example.org`,
  );
  return {
    name: `contacts-${suffix}-${part}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(`${["name,email", ...lines].join("\n")}\n`, "utf8"),
  };
}

/** The heading of the job on the Import page, which the keyboard is put on as it comes. */
function jobHeading(page: Page, file: string): Locator {
  return page.getByRole("heading", { level: 2, name: `Preview of ${file}` });
}

/** Choose a file on the Import page and press Preview with the keyboard: the job, previewed. */
async function previewed(page: Page, file: ReturnType<typeof contacts>): Promise<Job> {
  await page.goto("./import");
  await page.getByLabel("File", { exact: true }).setInputFiles(file);
  await expect(page.getByLabel("Records", { exact: true })).toHaveValue("contacts");
  const answered = answer(page, "POST", "/imports/preview");
  await press(page.getByRole("button", { name: "Preview", exact: true }));
  const { job } = (await (await answered).json()) as { job: Job };
  await expect(page.getByTestId("import-job")).toHaveAttribute("data-status", "previewed", {
    timeout: 120_000,
  });
  return job;
}

/** The server answers that it could not do it, which nothing the browser does can cause. */
const cannot = (route: Route) =>
  route.fulfill({
    status: 503,
    contentType: "application/problem+json",
    json: {
      type: "about:blank",
      title: "Service unavailable",
      status: 503,
      detail: "another change is being written; try again",
    },
  });

for (const rows of [3, MANY]) {
  test(`Apply of a file of ${rows} rows puts the keyboard on the job`, async ({
    page,
    account,
  }) => {
    test.setTimeout(240_000);
    const { seen, settled } = await open(page, account);
    const file = contacts(`apply-${rows}`, rows);
    await previewed(page, file);
    await expectKeyboardOn(page, settled, jobHeading(page, file.name));
    await press(page.getByRole("button", { name: `Apply ${rows} rows` }));
    // While it is applied, and once it has ended.
    await expect(jobHeading(page, file.name)).toBeFocused();
    await whenApplied(page, rows, { timeout: 120_000 });
    const applied = page.getByTestId("preview-applied");
    await expectKeyboardOnJob(page, settled, jobHeading(page, file.name), applied);
    await expectClean(page, seen);
  });
}

test("an Apply that is refused leaves the keyboard on its button", async ({ page, account }) => {
  test.setTimeout(120_000);
  const { seen, settled } = await open(page, account);
  const job = await previewed(page, contacts("not-applied", 3));
  await page.route(`**/api/v1/imports/${job.hid}/apply`, cannot);
  const apply = page.getByRole("button", { name: "Apply 3 rows" });
  await press(apply);
  await expect(page.getByTestId("apply").getByText("try again")).toBeVisible();
  await expectKeyboardOn(page, settled, apply);
  await expectClean(page, seen, ["503 POST"]);
});

test("Resume of an apply that stopped puts the keyboard on the job", async ({ page, account }) => {
  test.setTimeout(120_000);
  const { seen, settled } = await open(page, account);
  const file = contacts("resume", 3);
  const job = await previewed(page, file);
  // The page reads the job as stopped until the apply is asked for, which is then the
  // first: a real stop takes an account that loses its role while its job waits.
  let stopped = true;
  await page.route(`**/api/v1/imports/${job.hid}`, async (route) => {
    const response = await route.fetch();
    const read = (await response.json()) as Job;
    const failure = "the service was stopped";
    await route.fulfill({
      response,
      json: stopped ? { ...read, status: "stopped", rows_done: 1, applied: 1, failure } : read,
    });
  });
  await page.goto(`./import/${job.hid}`);
  await expect(page.getByTestId("import-job")).toHaveAttribute("data-status", "stopped");
  await settled();
  stopped = false;
  await press(page.getByRole("button", { name: "Resume the apply" }));
  await whenApplied(page, 3);
  const applied = page.getByTestId("preview-applied");
  await expectKeyboardOnJob(page, settled, jobHeading(page, file.name), applied);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

for (const { why, name, says, refusals } of [
  // The page refuses it itself, by its name.
  { why: "of the wrong kind", name: "txt", says: "Choose a CSV file", refusals: [] },
  // The server refuses it: its column is none of its table's.
  { why: "that the server refuses", name: "csv", says: "nonsense", refusals: ["422 POST"] },
]) {
  test(`a file ${why} leaves the keyboard on the button Preview`, async ({ page, account }) => {
    test.setTimeout(120_000);
    const { seen, settled } = await open(page, account);
    await page.goto("./import");
    await page.getByLabel("File", { exact: true }).setInputFiles({
      name: `contacts-${suffix}-refused.${name}`,
      mimeType: "text/plain",
      buffer: Buffer.from("nonsense\n1\n", "utf8"),
    });
    const send = page.getByRole("button", { name: "Preview", exact: true });
    await press(send);
    const refusal = region(page, "Preview a file").locator(".alert-error");
    await expect(refusal).toContainText(says);
    await expectKeyboardOn(page, settled, send);
    await expectClean(page, seen, refusals);
  });
}

/** Open the bulk edit of these items, chosen in the grid with the keyboard. */
async function bulkEdit(page: Page, filter: string, count: number) {
  await page.goto(`./items?filter=${encodeURIComponent(filter)}`);
  await expect(page.getByTestId("grid-total")).toHaveText(`${count} items`);
  await press(page.getByRole("button", { name: "Select all that match" }));
  const opener = page.getByRole("button", { name: /^Bulk edit/ });
  await press(opener);
  const panel = page.getByTestId("bulk-edit");
  await expect(panel).toBeVisible();
  return { opener, panel };
}

/** Add a field to a bulk edit, and fill it. */
async function setField(panel: Locator, field: string, value: string) {
  await panel.getByLabel("Field to change").selectOption({ label: field });
  await press(panel.getByRole("button", { name: "Add", exact: true }));
  await panel.getByRole("group", { name: field }).getByLabel("Set to").fill(value);
}

test("a bulk edit that is cancelled gives the keyboard back to the button that opened it", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const cancelled = `${suffix}-cancelled`;
  await items(request, await session(request, account), `${cancelled}-1`, `${cancelled}-2`);
  const { seen, settled } = await open(page, account);
  const { opener, panel } = await bulkEdit(page, `hostname:prefix:${cancelled}-`, 2);
  await press(panel.getByRole("button", { name: "Cancel" }));
  await expect(panel).toHaveCount(0);
  await expectKeyboardOn(page, settled, opener);
  await expectClean(page, seen);
});

test("a bulk edit that was applied puts the keyboard on its preview, and gives it back as it closes", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const few = `${suffix}-few`;
  await items(request, await session(request, account), `${few}-1`, `${few}-2`, `${few}-3`);
  const { seen, settled } = await open(page, account);
  const { opener, panel } = await bulkEdit(page, `hostname:prefix:${few}-`, 3);
  await setField(panel, "Comments", `Edited ${suffix}`);
  await press(panel.getByRole("button", { name: "Preview the change" }));
  await press(panel.getByRole("button", { name: "Apply 3 items" }));
  await whenApplied(panel, 3);
  const intro = panel.getByTestId("bulk-intro");
  await expectKeyboardOnJob(page, settled, intro, panel.getByTestId("preview-applied"));
  // The list was read again, which unticks its rows: the button that opened the panel is
  // disabled, and the keyboard goes to the first beside it, which ticks them.
  await press(panel.getByRole("button", { name: "Close" }));
  await expect(panel).toHaveCount(0);
  await expect(opener).toBeDisabled();
  await expectKeyboardOn(
    page,
    settled,
    page.getByRole("button", { name: "Select all that match" }),
  );
  await expectClean(page, seen);
});

test("a bulk edit closed while it is previewed in the background gives the keyboard back", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(240_000);
  const headers = await session(request, account);
  const many = `${suffix}-many`;
  const hostnames = Array.from({ length: MANY }, (_, at) => `${many}-${at + 1}`);
  // By a file through the API: a hundred and more requests would take longer.
  const sent = await request.post(
    `./api/v1/imports/preview?entity=items&file_name=items-${suffix}.csv`,
    {
      headers: { ...headers, "Content-Type": "text/csv" },
      data: Buffer.from(`${["hostname", ...hostnames].join("\n")}\n`, "utf8"),
    },
  );
  expect(sent.status(), await sent.text()).toBe(202);
  const path = `./api/v1/imports/${((await sent.json()) as { job: Job }).job.hid}`;
  const becomes = (status: string) =>
    expect
      .poll(async () => ((await (await request.get(path, { headers })).json()) as Job).status, {
        timeout: 120_000,
      })
      .toBe(status);
  await becomes("previewed");
  expect((await request.post(`${path}/apply`, { headers })).status()).toBe(202);
  await becomes("applied");

  const { seen, settled } = await open(page, account);
  const { opener, panel } = await bulkEdit(page, `hostname:prefix:${many}-`, MANY);
  await setField(panel, "Comments", `Edited ${suffix}`);
  await press(panel.getByRole("button", { name: "Preview the change" }));
  await expect(panel.getByTestId("bulk-intro")).toBeFocused();
  // Close, or Cancel once it is previewed: the button is the same.
  await press(panel.getByRole("button", { name: /^(Close|Cancel)$/ }));
  await expect(panel).toHaveCount(0);
  await expectKeyboardOn(page, settled, opener);
  await expectClean(page, seen);
});

test("a preview of a bulk edit that is refused puts the keyboard in the field, or leaves it on the button", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const headers = await session(request, account);
  const refused = `${suffix}-refused`;
  await items(request, headers, `${refused}-1`, `${refused}-2`);
  const { seen, settled } = await open(page, account);
  const { panel } = await bulkEdit(page, `hostname:prefix:${refused}-`, 2);
  await setField(panel, "Quantity", "some");
  const quantity = panel.getByRole("group", { name: "Quantity" }).getByLabel("Set to");
  const send = panel.getByRole("button", { name: "Preview the change" });

  // No value that the field takes: the page says so beneath it.
  await press(send);
  await expect(panel.locator(".field-error")).toBeVisible();
  await expectKeyboardOn(page, settled, quantity);

  // Refused by the server for no field.
  await quantity.fill("2");
  await page.route("**/api/v1/items/bulk-update", cannot);
  await press(send);
  await expect(panel.locator(".alert-error")).toContainText("try again");
  await expectKeyboardOn(page, settled, send);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["503 POST"]);
});

/** What has a preview, which the page is told failed in the background. */
async function previewFails(page: Page) {
  await page.route(PREVIEWS, async (route) => {
    const response = await route.fetch();
    const { job, ...rest } = (await response.json()) as { job: Job };
    const failure = "an error nobody foresaw ended it";
    await route.fulfill({
      response,
      json: { ...rest, job: { ...job, status: "failed", failure } },
    });
  });
}
const PREVIEWS = /\/api\/v1\/(imports\/preview|items\/bulk-update)(\?|$)/;

/** Preview again, under a preview that failed, pressed and refused. */
async function againRefused(page: Page, settled: () => Promise<void>) {
  const button = page.getByTestId("preview-failed").getByRole("button", { name: "Preview again" });
  await expect(button).toBeVisible();
  await settled();
  await page.unroute(PREVIEWS);
  await page.route(PREVIEWS, cannot);
  await press(button);
  await expect(page.locator(".alert-error").getByText("try again")).toBeVisible();
  await expectKeyboardOn(page, settled, button);
}

test("Preview again of a file that is refused leaves the keyboard on its button", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const { seen, settled } = await open(page, account);
  await previewFails(page);
  // The page reads the job once more as it comes: failed too.
  await page.route(/\/api\/v1\/imports\/[0-9a-f-]+$/, async (route) => {
    const response = await route.fetch();
    const read = (await response.json()) as Job;
    await route.fulfill({ response, json: { ...read, status: "failed", failure: "it ended" } });
  });
  await page.goto("./import");
  await page.getByLabel("File", { exact: true }).setInputFiles(contacts("again", 2));
  await press(page.getByRole("button", { name: "Preview", exact: true }));
  await againRefused(page, settled);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["503 POST"]);
});

test("Preview again of a bulk edit that is refused leaves the keyboard on its button", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(120_000);
  const again = `${suffix}-again`;
  await items(request, await session(request, account), `${again}-1`, `${again}-2`);
  const { seen, settled } = await open(page, account);
  await previewFails(page);
  const { panel } = await bulkEdit(page, `hostname:prefix:${again}-`, 2);
  await setField(panel, "Comments", `Edited ${suffix}`);
  await press(panel.getByRole("button", { name: "Preview the change" }));
  await againRefused(page, settled);
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["503 POST"]);
});
