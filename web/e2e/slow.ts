// The server as the browser scenarios make it slow (0.9.25, P-376): every answer late, a
// request held back until it is let go, and the import jobs held as they would be at a
// moment that passes too quickly to see. The scenarios of the keyboard (P-360), of the
// forms on a slow server (P-366) and of a preview in the background (P-325) share them.

import type { BrowserContext, Page, Request } from "@playwright/test";

/** Every answer of the API comes late, from 150 to 500 ms, as a busy server's. */
export async function late(page: Page): Promise<void> {
  let turn = 0;
  await page.route("**/api/v1/**", async (route) => {
    turn += 1;
    await new Promise((resolve) => setTimeout(resolve, 150 + ((turn * 113) % 351)));
    await route.fallback();
  });
}

/** Requests held back: call it to let them go; `asked` says how many came meanwhile. */
export type Held = (() => void) & { asked: () => number };

/**
 * Hold the page's requests of one method to a path, as a busy server answers late: those
 * that `sent` takes, where it is given.
 */
export async function hold(
  page: Page,
  method: string,
  path: string | RegExp,
  sent?: (request: Request) => boolean,
): Promise<Held> {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  let asked = 0;
  await page.route(path, async (route) => {
    const request = route.request();
    if (request.method() === method && (sent === undefined || sent(request))) {
      asked += 1;
      await held;
    }
    // A request the page has given up meanwhile, as a read replaced by a newer one, is gone.
    await route.fallback().catch(() => {});
  });
  return Object.assign(() => letGo(), { asked: () => asked });
}

/** An import job, or a bulk edit, as the API answers it. */
type Job = Record<string, unknown>;

/**
 * Answer the reads of the import jobs, of a job and of the past imports, as the server
 * answers them, but with each job changed by what `as` gives for it: the job as it would
 * be at this moment, or as it is where `as` gives null. With `previews`, the answer of a
 * preview, which holds its job, is changed too. On one page, or on every page of a
 * context. Taken away by `unrouteAll`, which waits for a read in flight.
 */
export async function holdJobs(
  on: Page | BrowserContext,
  as: (job: Job) => Job | null,
  { previews = false } = {},
): Promise<void> {
  const changed = (job: Job) => ({ ...job, ...as(job) });
  await on.route(
    (url) => /\/api\/v1\/imports(\/[^/]+)?$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== "GET" && !previews) return route.fallback();
      const response = await route.fetch();
      if (response.status() >= 300) return route.fulfill({ response });
      const read = (await response.json()) as Job & { items?: Job[]; job?: Job };
      const json = read.items
        ? { ...read, items: read.items.map(changed) }
        : read.job
          ? { ...read, job: changed(read.job) }
          : changed(read);
      await route.fulfill({ response, json });
    },
  );
}
