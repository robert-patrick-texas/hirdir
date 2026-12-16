// The browser scenarios of the Import page in 0.9.24, on a slow server:
//
//   A preview in the background with nothing ahead of it says at once that it has begun,
//   Previewing 0 of 120 rows, and never that it waits its turn. One with a job ahead of it
//   says that it waits, until the background work takes it up (P-366).
//
// Every answer of the API comes 150 to 500 ms late here, as a busy server's (`late`). How
// many jobs are ahead of a preview is the server's to count, and the imports of other files
// change it, as the moment the background work takes the preview up does. So the
// scenario answers the page's reads of its job as the server answers them, but with the
// count and the state it needs, as preview-background.spec.ts answers how far a preview
// has got.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every file it makes.

import type { Page, Route } from "@playwright/test";
import { expect } from "@playwright/test";
import { answer } from "./answers";
import { heardOn, listen, said } from "./heard";
import { late } from "./keyboardSteps";
import { expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const suffix = mark("import-waiting");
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
  as.set(behind, { status: "previewing", rows_previewed: 0, ahead: 0, ...NOTHING });
  await expect(state).toHaveText("Being previewed.");
  await expect(progress.getByTestId("preview-progress-text")).toHaveText(
    `Previewing 0 of ${MANY} rows`,
  );
  await expect(heardSay).toHaveText("Being previewed.");
  as.delete(behind);
  await expect(job).toHaveAttribute("data-status", "previewed", { timeout: 120_000 });
  await expectClean(page, seen);
});
