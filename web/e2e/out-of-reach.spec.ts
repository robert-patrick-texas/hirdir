// The browser scenarios of a server out of reach while a job is followed, of 0.9.23
// (P-360):
//
//   1. A job under way on the Import page whose reads fail: its own part says that it
//      could not be read and that the page goes on trying, and shows it as last read. The
//      past imports say nothing of it, though their own reads fail too, and first. It is
//      heard once, however many reads fail, and is gone at the next answer, with the job
//      shown to its end.
//   2. The server goes as Apply is pressed, with no job of the list under way yet: the
//      job's part alone says it, and the list is read again once the server is back.
//   3. The past imports alone: with no job open, they say it, once; with a job open that
//      can be read, they say nothing of it, and go on trying (0.9.25, P-374). Asked for
//      another list while the server is away, they leave it to the job's part all the same,
//      and are read again as soon as the job is; where no job is followed and no list ever
//      came, they say why, and not that the page goes on trying, since it does not.
//   4. A busy server keeps its own words and its wait, with Try again, and the keyboard that
//      pressed it goes to the heading as the button goes, unless it was put elsewhere. A job
//      that the server has no more, and a session that ended, are not tried again.
//   5. The panel of a bulk edit says it as the Import page does.
//
// And of 0.9.24 (P-366):
//
//   6. A job opened while the server is away says so in its own part, once, and that the
//      page goes on trying; it is read by itself once the server answers, and the past
//      imports with it.
//
// The reads fail here by the page's requests being let go. The job is one of this file's
// own, applied through the API; its reads are answered as being applied until the page has
// been looked at, and the past imports hold it alone, so that no job of another file is
// followed there.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark is
// in the name of every file and record it makes.

import { type APIRequestContext, expect as expects, type Page, type Route } from "@playwright/test";
import { region, whenApplied } from "./structure";
import { type Account, expectClean, mark, signIn, test, type Watch, watch } from "./support";

// What the page says comes with a later read, or with the second one after it: on a slow
// host that is longer than the 5 seconds an expectation waits by default.
const expect = expects.configure({ timeout: 20_000 });

const suffix = mark("out-of-reach");
const trying = (what: string, shown = true) =>
  `The ${what} could not be read. The server could not be reached. This page goes on trying${shown ? ", and shows it as last read" : ""}.`;
const BUSY = "The server is busy and did not answer this. Try again in 60 seconds.";

type Headers = { Authorization: string };
type Job = { hid: string; status: string; file_name: string | null; source: string };

async function session(request: APIRequestContext, account: Account): Promise<Headers> {
  const answer = await request.post("./api/v1/auth/sign-in", {
    data: { username: account.username, access_code: account.accessCode },
  });
  expect(answer.status(), "the account of the file signs in through the API").toBe(200);
  const { token } = (await answer.json()) as { token: string };
  return { Authorization: `Bearer ${token}` };
}

/** Preview a file of two contacts through the API: few enough to be answered at once. */
async function previewed(
  request: APIRequestContext,
  headers: Headers,
  part: string,
): Promise<{ hid: string; file: string }> {
  const file = `contacts-${suffix}-${part}.csv`;
  const query = new URLSearchParams({ entity: "contacts", mode: "upsert", file_name: file });
  const rows = [1, 2].map(
    (at) => `Reach ${suffix} ${part} ${at},reach-${suffix}-${part}-${at}@example.org`,
  );
  const answer = await request.post(`./api/v1/imports/preview?${query.toString()}`, {
    headers: { ...headers, "Content-Type": "text/csv" },
    data: Buffer.from(`${["name,email", ...rows].join("\n")}\n`, "utf8"),
  });
  expect(answer.status(), await answer.text()).toBe(201);
  return { hid: ((await answer.json()) as { job: Job }).job.hid, file };
}

/** The same, applied to its end. */
async function applied(request: APIRequestContext, headers: Headers, part: string) {
  const job = await previewed(request, headers, part);
  const path = `./api/v1/imports/${job.hid}`;
  expect((await request.post(`${path}/apply`, { headers })).status()).toBe(202);
  await expect
    .poll(async () => ((await (await request.get(path, { headers })).json()) as Job).status, {
      timeout: 60_000,
    })
    .toBe("applied");
  return job;
}

/** A problem document, as the server answers a request that it does not take. */
interface Refusal {
  status: number;
  title: string;
  detail?: string;
  headers?: Record<string, string>;
  busy?: object;
}

/** How a read of the page is answered: as the server does, as under way, not at all, or refused. */
type Answer = "as it is" | "under way" | "out of reach" | Refusal;

/** An answer, or what gives it once a read has come: at once, or after something else. */
type Answering = Answer | (() => Answer | Promise<Answer>);

/** What the page is answered of its reads of one job and of the past imports, and how many it sent. */
class Reads {
  job: Answering = "under way";
  list: Answering = "under way";
  sent = { job: 0, list: 0 };

  constructor(
    private readonly page: Page,
    private readonly mine: (job: Job) => boolean,
  ) {}

  /** Answer the reads from here on. */
  async hold(): Promise<void> {
    await this.page.route(
      (url) => /\/api\/v1\/imports(\/[^/]+)?$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const which = /imports$/.test(new URL(route.request().url()).pathname) ? "list" : "job";
        this.sent[which] += 1;
        const how = this[which];
        await this.answer(route, typeof how === "function" ? await how() : how);
      },
    );
  }

  private async answer(route: Route, how: Answer): Promise<void> {
    if (how === "out of reach") return route.abort("connectionrefused");
    if (typeof how === "object") {
      const { headers = {}, ...problem } = how;
      const contentType = "application/problem+json";
      return route.fulfill({ status: how.status, headers, contentType, json: problem });
    }
    const response = await route.fetch();
    const read = (await response.json()) as Job | { items: Job[] };
    const changed = (job: Job) =>
      how === "under way" ? { ...job, status: "applying", rows_done: 1, applied: 1 } : job;
    if (!("items" in read)) return route.fulfill({ response, json: changed(read) });
    const items = read.items.filter(this.mine).map(changed);
    return route.fulfill({ response, json: { ...read, items, total: items.length } });
  }

  /** Wait until the page has read either so many times more. */
  async more(which: "job" | "list", times: number): Promise<void> {
    const from = this.sent[which];
    await expect
      .poll(() => this.sent[which] - from, { message: `${which} read again`, timeout: 30_000 })
      .toBeGreaterThanOrEqual(times);
  }
}

const jobPart = (page: Page) => page.getByTestId("import-job");
const pastImports = (page: Page) => region(page, "Past imports");

/** A server past its ceiling, which asks to be left alone for a minute. */
const busy: Refusal = {
  status: 503,
  title: "Busy",
  detail: "the server is busy",
  headers: { "Retry-After": "60" },
  busy: { health: "busy", because: ["response_ms"], refusing: "reads", retry_after: 60 },
};

/** Note every change of the live region of a part from here on: what a screen reader hears. */
async function hear(page: Page, part: "job" | "list"): Promise<() => Promise<string[]>> {
  const within = part === "job" ? '[data-testid="import-job"]' : '[aria-labelledby="import-jobs"]';
  const region = page.locator(`${within} [data-testid="trying-said"]`);
  await region.evaluate((element, name) => {
    const changes: string[] = [];
    (window as unknown as Record<string, string[]>)[name] = changes;
    new MutationObserver(() => changes.push(element.textContent ?? "")).observe(element, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, `__${part}`);
  return () =>
    page.evaluate(
      (name) => (window as unknown as Record<string, string[]>)[name] ?? [],
      `__${part}`,
    );
}

/** Nothing else went wrong: the reads let go, or answered by a proxy, are no fault. */
async function cleanButForReach(page: Page, seen: Watch, refusals: string[] = []): Promise<void> {
  // A read still on its way is let go: its answer would come after the page has gone.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  seen.console = seen.console.filter((line) => !/ERR_CONNECTION_REFUSED|status of 502/.test(line));
  seen.failures = seen.failures.filter((line) => !line.startsWith("502 "));
  await expectClean(page, seen, refusals);
}

test("a job whose reads fail says so in its own part, once, and the past imports do not; it goes at the next answer", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await applied(request, await session(request, account), "job");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  await reads.hold();
  await page.goto(`./import/${hid}`);
  const job = jobPart(page);
  const past = pastImports(page);
  await expect(job).toHaveAttribute("data-status", "applying");
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  const heardOfJob = await hear(page, "job");
  const heardOfList = await hear(page, "list");

  // The list is the first to find the server gone, and the job's next read the second: the
  // list has waited for it, however long the answers take.
  const before = reads.sent.list;
  reads.job = () => (reads.sent.list > before ? "out of reach" : "under way");
  reads.list = "out of reach";
  const words = job.getByTestId("trying");
  await expect(words).toHaveText(trying("import"));
  await reads.more("job", 3);
  // While the server starts again, a proxy before it answers: shown, and not heard anew.
  reads.job = { status: 502, title: "Bad gateway" };
  await expect(words).toContainText("The import could not be read. Bad gateway.");
  await reads.more("list", 2);
  reads.job = "out of reach";

  // Said in the job's part and not in the list, heard once, and the job as it was last read.
  await expect(words).toHaveText(trying("import"));
  await expect(past.getByTestId("trying")).toHaveCount(0);
  await expect(page.locator("main .alert-error")).toHaveCount(0);
  await expect(job).toHaveAttribute("data-status", "applying");
  await expect(page.getByTestId("apply-progress-text")).toHaveText("1 of 2 rows worked");
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  expect(await heardOfJob()).toEqual([trying("import")]);
  expect(await heardOfList()).toEqual([]);

  // The job is the first to be read again: the list's own last failure does not come out.
  let back = 0;
  reads.job = () => {
    back += 1;
    return "under way";
  };
  reads.list = () => (back > 0 ? "under way" : "out of reach");
  await expect(words).toHaveCount(0);
  await reads.more("list", 2);
  reads.job = "as it is";
  reads.list = "as it is";
  await whenApplied(page, 2);
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applied");
  await expect(page.getByTestId("trying")).toHaveCount(0);
  expect(await heardOfJob()).toEqual([trying("import"), ""]);
  expect(await heardOfList()).toEqual([]);
  await cleanButForReach(page, seen);
});

test("a server that goes as Apply is pressed is said by the job alone, and the list is read again once it is back", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await previewed(request, await session(request, account), "apply");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  reads.job = "as it is";
  reads.list = "as it is";
  await reads.hold();
  await page.goto(`./import/${hid}`);
  const job = jobPart(page);
  const past = pastImports(page);
  await expect(job).toHaveAttribute("data-status", "previewed");
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "previewed");
  const heardOfList = await hear(page, "list");

  reads.job = "out of reach";
  reads.list = "out of reach";
  await page.getByRole("button", { name: "Apply 2 rows" }).click();
  await expect(job.getByTestId("trying")).toHaveText(trying("import"));
  await reads.more("list", 2);
  await expect(past.getByTestId("trying")).toHaveCount(0);
  await expect(page.locator("main .alert-error")).toHaveCount(0);

  reads.job = "as it is";
  reads.list = "as it is";
  await whenApplied(page, 2);
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applied");
  await expect(page.getByTestId("trying")).toHaveCount(0);
  expect(await heardOfList()).toEqual([]);
  await cleanButForReach(page, seen);
});

test("the past imports say it, once, where no job is open and one of them is under way, and nothing of it beside a job that can be read", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await applied(request, await session(request, account), "list");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  await reads.hold();
  const past = pastImports(page);
  reads.list = "under way";
  await page.goto("./import");
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  const heard = await hear(page, "list");
  reads.list = "out of reach";
  await expect(past.getByTestId("trying")).toHaveText(trying("list"));
  await reads.more("list", 3);
  await expect(past.getByTestId("trying")).toHaveText(trying("list"));
  await expect(page.getByTestId("trying")).toHaveCount(1);
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  expect(await heard()).toEqual([trying("list")]);
  reads.list = "under way";
  await expect(page.getByTestId("trying")).toHaveCount(0);
  expect(await heard()).toEqual([trying("list"), ""]);

  // 0.9.25: beside a job that is followed and read, the job's part speaks, and the past
  // imports say nothing of their own failure: they go on trying, and keep their rows on
  // show (P-374).
  await page.goto(`./import/${hid}`);
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  const beside = await hear(page, "list");
  reads.list = "out of reach";
  await reads.more("list", 3);
  await expect(page.getByTestId("trying")).toHaveCount(0);
  await expect(page.locator("main .alert-error")).toHaveCount(0);
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  reads.list = "under way";
  await reads.more("list", 1);
  await expect(page.getByTestId("trying")).toHaveCount(0);
  expect(await beside()).toEqual([]);
  await cleanButForReach(page, seen);
});

test("another list asked for while the server is away is left to the job's part, and is read as soon as the job is, not at its end", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await applied(request, await session(request, account), "other");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  await reads.hold();
  await page.goto(`./import/${hid}`);
  const job = jobPart(page);
  const past = pastImports(page);
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
  reads.job = "out of reach";
  reads.list = "out of reach";
  await expect(job.getByTestId("trying")).toHaveText(trying("import"));

  // Nothing of it is here: neither an error beside the job's, nor rows of the other list.
  await past.getByLabel("Show", { exact: true }).selectOption("bulk");
  await reads.more("list", 3);
  await expect(page.locator("main .alert-error")).toHaveCount(0);
  await expect(page.getByTestId("trying")).toHaveCount(1);
  await expect(past.getByTestId("import-jobs")).toHaveCount(0);
  // 0.9.25: nor Loading… for as long as the server is away (P-377).
  await expect(past).not.toContainText("Loading…");

  // The server is back, and the job is still under way: the list is there.
  reads.job = "under way";
  reads.list = "under way";
  await expect(past).toContainText("No bulk edit has been previewed.");
  await expect(past).not.toContainText("Loading…");
  await expect(page.getByTestId("trying")).toHaveCount(0);
  await expect(page.locator("main .alert-error")).toHaveCount(0);
  await expect(job).toHaveAttribute("data-status", "applying");
  await cleanButForReach(page, seen);
});

test("0.9.24: a job opened while the server is away says so, once, and is read by itself once the server answers (P-366)", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await applied(request, await session(request, account), "opened");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  reads.job = "out of reach";
  reads.list = "out of reach";
  await reads.hold();
  await page.goto(`./import/${hid}`);
  const job = jobPart(page);
  const past = pastImports(page);

  // Said in the job's part, with nothing of the job to show, and heard once.
  const words = job.getByTestId("trying");
  await expect(words).toHaveText(trying("import", false));
  await expect(job.getByTestId("trying-said")).toHaveText(trying("import", false));
  const heard = await hear(page, "job");
  await reads.more("job", 2);
  await expect(words).toHaveText(trying("import", false));
  await expect(page.getByTestId("trying")).toHaveCount(1);
  await expect(page.locator("main .alert-error")).toHaveCount(0);
  // 0.9.25: the past imports say no Loading… for as long as the server is away (P-377).
  await expect(past).not.toContainText("Loading…");
  expect(await heard()).toEqual([]);

  // The server answers: the past imports, which were tried again too, and then the job.
  reads.list = "as it is";
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applied");
  reads.job = "as it is";
  await expect(job).toHaveAttribute("data-status", "applied");
  await expect(page.getByTestId("import-status")).toHaveText(/^Applied/);
  await expect(page.getByTestId("trying")).toHaveCount(0);
  await expect(page.locator("main .alert-error")).toHaveCount(0);
  expect(await heard()).toEqual([""]);
  await cleanButForReach(page, seen);
});

test("where no job is followed and no list ever came, the past imports say why, and not that the page goes on trying", async ({
  page,
  account,
}) => {
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, () => true);
  reads.list = "out of reach";
  await reads.hold();
  await page.goto("./import");
  const past = pastImports(page);
  await expect(past.locator(".alert-error")).toHaveText(
    "The server could not be reached. Check the connection and try again.",
  );
  // It is not read again by itself, and nothing says that it is.
  const sent = reads.sent.list;
  await page.waitForTimeout(3_000);
  expect(reads.sent.list, "reads of a list that never came").toBe(sent);
  await expect(past.locator(".alert-error")).toHaveCount(1);
  await expect(page.getByTestId("trying")).toHaveCount(0);
  await expect(past).not.toContainText("Loading…");
  await cleanButForReach(page, seen);
});

test("the keyboard that pressed Try again is on the heading once the button goes, the job's or the list's, unless it was put elsewhere", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await applied(request, await session(request, account), "keys");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  await reads.hold();
  const past = pastImports(page);
  const refusals: string[] = [];
  for (const [where, part, heading] of [
    [`./import/${hid}`, jobPart(page), `Preview of ${file}`],
    ["./import", past, "Past imports"],
  ] as const) {
    for (const elsewhere of [false, true]) {
      reads.job = "under way";
      reads.list = "under way";
      await page.goto(where);
      await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");
      reads.job = busy;
      reads.list = busy;
      const again = part.getByRole("button", { name: "Try again" });
      await expect(again).toBeVisible();
      refusals.push(...(part === past ? ["503 GET"] : ["503 GET", "503 GET"]));
      await expect.poll(() => seen.failures.length).toBe(refusals.length);
      // The answer waits until the keyboard has been looked at.
      let answer = () => {};
      const held = new Promise<void>((resolve) => {
        answer = resolve;
      });
      reads.job = () => held.then(() => "under way");
      reads.list = () => held.then(() => "under way");
      await again.focus();
      await page.keyboard.press("Enter");
      await expect(again, "while the server is asked").toBeFocused();
      const show = past.getByLabel("Show", { exact: true });
      if (elsewhere) await show.focus();
      answer();
      await expect(again).toHaveCount(0);
      await expect(
        elsewhere ? show : part.getByRole("heading", { level: 2, name: heading }),
      ).toBeFocused();
    }
  }
  await cleanButForReach(page, seen, refusals);
});

test("a busy server keeps its words and its wait, and Try again asks at once; a job that is gone and a session that ended are not tried again", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const { hid, file } = await applied(request, await session(request, account), "busy");
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.file_name === file);
  await reads.hold();
  await page.goto(`./import/${hid}`);
  const job = jobPart(page);
  const past = pastImports(page);
  await expect(job).toHaveAttribute("data-status", "applying");
  await expect(past.locator("tbody tr")).toHaveAttribute("data-status", "applying");

  reads.job = busy;
  reads.list = busy;
  const words = job.getByTestId("trying");
  await expect(words.locator("p").first()).toHaveText(BUSY);
  // Left alone for as long as it says, where a job is read every second.
  await expect.poll(() => seen.failures.length).toBe(2);
  const sent = { ...reads.sent };
  await page.waitForTimeout(4_000);
  expect(reads.sent, "reads of a busy server that asked for a minute").toEqual(sent);
  await expect(past.getByTestId("trying")).toHaveCount(0);
  // Busy no more, but out of reach: that is shown, and heard too.
  const heard = job.getByTestId("trying-said");
  await expect(heard).toHaveText(BUSY);
  const again = words.getByRole("button", { name: "Try again" });
  reads.job = "out of reach";
  reads.list = "under way";
  await again.click();
  await expect(words).toHaveText(trying("import"));
  await expect(heard).toHaveText(trying("import"));
  reads.job = "under way";
  await expect(page.getByTestId("trying")).toHaveCount(0);
  await reads.more("list", 1);

  // Gone, as where a backup from before it was put back: the server's words, and no more reads.
  reads.job = { status: 404, title: "Not found", detail: `there is no import ${hid}` };
  await expect(job.locator(".alert-error")).toHaveText(`Not found. There is no import ${hid}.`);
  await expect(page.getByTestId("trying")).toHaveCount(0);
  await expect(page.getByTestId("apply-progress")).toHaveCount(0);
  const asked = reads.sent.job;
  await reads.more("list", 2);
  expect(reads.sent.job, "reads of a job that is gone").toBe(asked);

  // A session that ended: the sign-in page says so.
  reads.list = { status: 401, title: "Not signed in", detail: "the session has ended" };
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to hirdir" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Your session has ended.");
  await cleanButForReach(page, seen, ["503 GET", "503 GET", "404 GET", "401 GET"]);
});

test("the panel of a bulk edit says it as the Import page does, once, and lets go of a job that is gone", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(150_000);
  const headers = await session(request, account);
  const make = async (path: string, data: object) => {
    const answer = await request.post(`./api/v1${path}`, { headers, data });
    expect(answer.status(), await answer.text()).toBe(201);
    return ((await answer.json()) as { hid: string }).hid;
  };
  const vendor = await make("/vendors", { name: `Example Networks ${suffix}` });
  const model = await make("/catalog-entries", { vendor_hid: vendor, pid: `SW-${suffix}` });
  for (const at of [1, 2]) {
    await make("/items", { catalog_entry_hid: model, hostname: `${suffix}-sw-${at}` });
  }
  const seen = await watch(page.context());
  await signIn(page, account);
  const reads = new Reads(page, (job) => job.source === "bulk");
  await reads.hold();
  await page.goto(`./items?filter=${encodeURIComponent(`hostname:prefix:${suffix}-sw-`)}`);
  await expect(page.getByTestId("grid-total")).toHaveText("2 items");
  const bulk = page.getByTestId("bulk-edit");
  const shown = bulk.getByTestId("bulk-preview");
  const words = shown.getByTestId("trying");
  const heard = shown.getByTestId("trying-said");

  for (const end of ["applied", "gone"]) {
    reads.job = "under way";
    await page.getByRole("button", { name: "Select all that match" }).click();
    await page.getByRole("button", { name: "Bulk edit" }).click();
    await bulk.getByLabel("Field to change").selectOption({ label: "Comments" });
    await bulk.getByRole("button", { name: "Add", exact: true }).click();
    const comments = bulk.getByRole("group", { name: "Comments" }).getByLabel("Set to");
    await comments.fill(`Edited ${suffix} ${end}`);
    await bulk.getByRole("button", { name: "Preview the change" }).click();
    await shown.getByRole("button", { name: "Apply 2 items" }).click();
    await expect(page.getByTestId("apply-progress-text")).toHaveText("1 of 2 items worked");
    await expect(heard).toHaveText("");
    reads.job = "out of reach";
    await expect(words).toHaveText(trying("bulk edit"));
    await expect(heard).toHaveText(trying("bulk edit"));
    await reads.more("job", 3);
    await expect(words).toHaveText(trying("bulk edit"));
    await expect(shown).toHaveAttribute("data-status", "applying");
    if (end === "applied") {
      reads.job = "as it is";
      await whenApplied(shown, 2);
      await expect(words).toHaveCount(0);
      await expect(heard).toHaveText("");
      await shown.getByRole("button", { name: "Close" }).click();
    }
  }
  // Gone from the server: its words, the two ways on, and nothing of the job.
  reads.job = { status: 404, title: "Not found", detail: "there is no import" };
  await expect(shown.locator(".alert-error")).toHaveText("Not found. There is no import.");
  await expect(words).toHaveCount(0);
  await expect(page.getByTestId("apply-progress")).toHaveCount(0);
  await expect(shown.getByRole("button")).toHaveText(["Change the edit", "Close"]);
  await cleanButForReach(page, seen, ["404 GET"]);
});
