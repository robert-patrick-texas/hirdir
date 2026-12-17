// The browser scenarios of the Import page in 0.9.24, on a slow server:
//
//   1. A preview in the background with nothing ahead of it says at once that it has
//      begun, Previewing 0 of 120 rows, and never that it waits its turn. One with a job
//      ahead of it says that it waits, until the background work takes it up (P-366). The
//      status of the job and its row among the past imports say the same (P-371).
//   2. A tool's file whose rows find no record names the first ten of them, and then the
//      rows further on that have a note, each with its note: the note that matters is
//      shown wherever its row is in the file (P-364).
//   3. Reading the file… is heard: its live region is on the page, empty, before the words
//      come, as Saving… of a form's (P-366).
//
// Every answer of the API comes 150 to 500 ms late here, as a busy server's (`late`). How
// many jobs are ahead of a preview is the server's to count, and the imports of other files
// change it, as the moment the background work takes the preview up does. So the first
// scenario answers the page's reads of its job as the server answers them, but with the
// count and the state it needs, as preview-background.spec.ts answers how far a preview
// has got.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record and file it makes. The system of the second scenario is
// registered, so it shows a box on every item and group: it is retired at its end.

import type { APIRequestContext, Page, Route } from "@playwright/test";
import { expect } from "@playwright/test";
import { answer } from "./answers";
import { heardOn, listen, said } from "./heard";
import { hold, late } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const suffix = mark("import-waiting");

// The routes of a scenario go with it: a read still in flight through one when it ends
// fails, and the failure is laid on the scenario that runs next.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
/** More than a hundred: the server previews the file in the background. */
const MANY = 120;
const NOTHING = { created: 0, updated: 0, unchanged: 0, rejected: 0 };

type Job = { hid: string; status: string; file_name: string | null; ahead: number };

/** A file of new contacts, named by its `part` and the mark: none of another file's. */
function contacts(name: string, part: string) {
  const lines = Array.from(
    { length: MANY },
    (_, at) =>
      `Import Waiting ${suffix} ${part} ${at + 1},iw-${suffix}-${part}-${at + 1}@example.org`,
  );
  return {
    name,
    mimeType: "text/csv",
    buffer: Buffer.from(`${["name,email", ...lines].join("\n")}\n`, "utf8"),
  };
}

/** The answer of a preview, a read of a job, or of the past imports. */
function holdsJobs(url: URL): boolean {
  return /\/api\/v1\/imports(\/[^/]+)?$/.test(url.pathname);
}

/**
 * Answer the page's preview of a file, its reads of the job and of the past imports, as the
 * server answers them, but changed by what `as` gives for the file: the job as it would be
 * at that moment. Nothing is changed where `as` gives null.
 */
async function holdJob(
  page: Page,
  as: (file: string | null) => Record<string, unknown> | null,
): Promise<void> {
  const changed = (job: Job) => ({ ...job, ...as(job.file_name) });
  await page.route(holdsJobs, async (route: Route) => {
    const response = await route.fetch();
    if (response.status() >= 300) return route.fulfill({ response });
    const read = (await response.json()) as Job | { items: Job[] } | { job: Job };
    const json =
      "items" in read
        ? { ...read, items: read.items.map(changed) }
        : "job" in read
          ? { ...read, job: changed(read.job) }
          : changed(read);
    await route.fulfill({ response, json });
  });
}

/** Choose a file on the Import page and press Preview: the answer is the job, at once. */
async function send(page: Page, file: ReturnType<typeof contacts>): Promise<Job> {
  await page.goto("./import");
  await expect(page.getByRole("heading", { level: 1, name: "Import" })).toBeVisible();
  await page.getByLabel("File", { exact: true }).setInputFiles(file);
  await expect(page.getByLabel("Records", { exact: true })).toHaveValue("contacts");
  const previewed = answer(page, "POST", "/imports/preview");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const answered = await previewed;
  expect(answered.status(), "a file of more than a hundred rows is answered at once").toBe(202);
  return ((await answered.json()) as { job: Job }).job;
}

test("a preview with nothing ahead of it says at once that it has begun, and one with a job ahead that it waits (P-366)", async ({
  page,
  account,
}) => {
  test.setTimeout(240_000);
  const seen = await watch(page.context());
  await listen(page.context());
  await signIn(page, account);
  const begun = `contacts-${suffix}-begun.csv`;
  const behind = `contacts-${suffix}-behind.csv`;
  // Each file's job as it is at this moment, until it is let go.
  const as = new Map<string, Record<string, unknown>>();
  await holdJob(page, (file) => as.get(file ?? "") ?? null);
  // Late before it is changed: the route made last is asked first.
  await late(page);
  const job = page.getByTestId("import-job");
  const progress = page.getByTestId("preview-progress");
  const state = progress.getByTestId("preview-progress-state");
  const heardSay = page.getByTestId("job-said");

  // Nothing ahead of it: begun from the first answer, with none of its rows counted yet.
  as.set(begun, { status: "previewing", rows_previewed: 0, ahead: 0, ...NOTHING });
  const first = await send(page, contacts(begun, "begun"));
  expect(first.ahead).toBe(0);
  await expect(state).toHaveText("Being previewed.");
  await expect(progress.getByTestId("preview-progress-text")).toHaveText(
    `Previewing 0 of ${MANY} rows`,
  );
  await expect(progress.getByTestId("worker-note")).toHaveCount(0);
  await expectStatus(page, begun, "Being previewed", `Previewing 0 of ${MANY} rows`);
  await expect(heardSay).toHaveText("Being previewed.");
  // Read again, it is still said to have begun.
  for (let reads = 0; reads < 2; reads += 1) {
    await answer(page, "GET", `/imports/${first.hid}`);
  }
  await expect(state).toHaveText("Being previewed.");
  as.delete(begun);
  await expect(job).toHaveAttribute("data-status", "previewed", { timeout: 120_000 });
  const heard = said((await heardOn(page)).heard, "job-said");
  expect(heard, "what was heard of the job").toContain("Being previewed.");
  expect(heard.filter((words) => words.startsWith("Waiting"))).toEqual([]);

  // A job ahead of it: it waits its turn, with no count of rows, until it is taken up.
  as.set(behind, { status: "previewing", rows_previewed: 0, ahead: 1, ...NOTHING });
  const second = await send(page, contacts(behind, "behind"));
  expect(second.ahead).toBe(1);
  await expect(state).toHaveText("Waiting to be previewed, in its turn.");
  await expect(progress.getByTestId("preview-progress-text")).toHaveCount(0);
  await expect(heardSay).toHaveText("Waiting to be previewed, in its turn.");
  await expectStatus(page, behind, "Waiting to be previewed", null);
  as.set(behind, { status: "previewing", rows_previewed: 0, ahead: 0, ...NOTHING });
  await expect(state).toHaveText("Being previewed.");
  await expect(progress.getByTestId("preview-progress-text")).toHaveText(
    `Previewing 0 of ${MANY} rows`,
  );
  await expectStatus(page, behind, "Being previewed", `Previewing 0 of ${MANY} rows`);
  await expect(heardSay).toHaveText("Being previewed.");
  as.delete(behind);
  await expect(job).toHaveAttribute("data-status", "previewed", { timeout: 120_000 });
  await expectClean(page, seen);
});

/**
 * The status of the job on the page, and of its row among the past imports, with how far
 * its preview has got, in the bar and in the rows as previewed: nothing while it waits.
 */
async function expectStatus(
  page: Page,
  file: string,
  status: string,
  progress: string | null,
): Promise<void> {
  await expect(page.getByTestId("import-job").getByTestId("import-status")).toHaveText(status);
  const row = page.getByTestId("import-jobs").getByRole("row").filter({ hasText: file });
  await expect(row.getByTestId("job-status")).toHaveText(status);
  const bar = row.getByRole("progressbar");
  const rows = row.getByTestId("job-rows");
  if (progress === null) {
    await expect(bar).toHaveCount(0);
    await expect(rows).toHaveText("—");
  } else {
    await expect(bar).toHaveAccessibleName(progress);
    await expect(rows).toHaveText(progress);
  }
}

/** Retire the system of a scenario, so that its box shows on no page of another file. */
async function retire(request: APIRequestContext, headers: Headers, hid: string): Promise<void> {
  const found = await request.get(`./api/v1/external-systems/${hid}`, { headers });
  const { row_version } = (await found.json()) as { row_version: number };
  const retired = await request.post(`./api/v1/external-systems/${hid}/retire`, {
    headers,
    data: { row_version },
  });
  expect(retired.status(), await retired.text()).toBe(200);
}

test("a tool's file names its first unmatched rows, and then those further on that have a note (P-364)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const known = `${suffix}-sw-1`;
  const item = await make(request, headers, "/items", { hostname: known });
  const systemName = `Example NMS ${suffix}`;
  const system = await make(request, headers, "/external-systems", {
    name: systemName,
    kind: "monitoring",
    integration: "registered",
  });
  try {
    await make(request, headers, "/registrations", {
      system_hid: system.hid,
      item_hid: item.hid,
      external_id: `n-${known}`,
      status: "registered",
    });
    const seen = await watch(page.context());
    await signIn(page, account);
    await late(page);
    // Seventeen groups the tool sees and hirdir does not hold. The fifteenth gives the
    // identifier of an item: only it has a note.
    const groups = Array.from({ length: 17 }, (_, at) => `${suffix}-stack-${at + 1}`);
    const rows = [
      "name,external_id,observed_status",
      ...groups.map((name, at) => `${name},${at === 14 ? `n-${known}` : ""},online`),
    ];
    await page.goto("./import");
    await page.getByLabel("File", { exact: true }).setInputFiles({
      name: `device_groups-${suffix}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(`${rows.join("\n")}\n`, "utf8"),
    });
    await expect(page.getByLabel("Records")).toHaveValue("device_groups");
    await page.getByLabel("Mode").selectOption({ label: "Update only" });
    await page.getByLabel("Read from").selectOption({ label: systemName });
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const job = page.getByTestId("import-job");
    await expect(job).toHaveAttribute("data-status", "previewed", { timeout: 30_000 });

    const gap = job.getByTestId("import-unmatched");
    await expect(gap.locator("p").first()).toHaveText(
      "17 rows find no device group here. They are left out, and nothing is added:",
    );
    await expect(gap.locator("ul").first().locator("li[data-row]")).toHaveCount(10);
    const noted = gap.getByTestId("import-unmatched-noted");
    await expect(gap.locator("p").nth(1)).toHaveText("Further on, rows with a note:");
    await expect(noted.locator("li[data-row]")).toHaveCount(1);
    const fifteenth = noted.locator('li[data-row="15"]');
    await expect(fifteenth).toContainText(`${groups[14]} · row 15 · `);
    await expect(fifteenth).toContainText(`${known} is registered with the system under this`);
    await expect(noted.locator("li").last()).toHaveText(
      "and 6 more: choose Not found here under Rows to see every one",
    );
    // 0.9.25: With a note under Rows shows the rows with a note at once, of any outcome (P-377).
    await job.getByLabel("Show", { exact: true }).selectOption({ label: "With a note" });
    const shown = job.getByTestId("preview-rows").locator("tbody tr");
    await expect(shown).toHaveCount(1);
    await expect(shown).toHaveAttribute("data-row", "15");
    await expectClean(page, seen);
  } finally {
    await retire(request, headers, system.hid);
  }
});

test("Reading the file… is heard: its region is on the page, empty, before the words come (P-366)", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const seen = await watch(page.context());
  await listen(page.context());
  await signIn(page, account);
  await late(page);
  await page.goto("./import");
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: `contacts-${suffix}-reading.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      `name,email\nImport Waiting ${suffix} Reading,iw-${suffix}-reading@example.org\n`,
    ),
  });
  await expect(page.getByLabel("Records", { exact: true })).toHaveValue("contacts");
  const letGo = await hold(page, "POST", "**/api/v1/imports/preview**");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const reading = page.getByText("Reading the file…", { exact: true });
  await expect(reading).toBeVisible();
  letGo();
  await expect(page.getByTestId("import-job")).toHaveAttribute("data-status", "previewed", {
    timeout: 30_000,
  });
  await expect(reading).toHaveCount(0);
  const saying = (await heardOn(page)).heard.filter((one) => one.text === "Reading the file…");
  expect(saying, "Reading the file… was on the page").not.toEqual([]);
  expect(
    saying.filter((one) => one.came),
    "Reading the file… came onto the page with its words, which nobody hears",
  ).toEqual([]);
  await expectClean(page, seen);
});
