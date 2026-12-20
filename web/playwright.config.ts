import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

// Where the app under test is served: at the root of the development server by default,
// or under a prefix behind nginx, as in https://localhost:8443/hirdir/.
const given = process.env.E2E_BASE_URL || "http://127.0.0.1:8715/";
const baseURL = given.endsWith("/") ? given : `${given}/`;

/**
 * The most spec files that one server takes at once, whatever the host has. With 12 at
 * once, 16 scenarios of 344 waited longer for the server than they allow, and with 6
 * none did (0.9.20, `scripts/browser.sh`). With 62 at once, on a host of 64 cores, the
 * server was busy and refused reads, as P-265 has it, and 102 scenarios failed (0.9.24).
 */
const MOST_AT_ONCE = 6;

/**
 * How many spec files run at once. E2E_WORKERS sets the number outright. Left unset, it
 * is one fewer than scripts/test_load.py says of the host as it is at this moment: the
 * cores that are not busy, and no more than the free memory allows, less the one that
 * the server under test needs for itself, and MOST_AT_ONCE at the most. So a run beside
 * other work, as in the package test with its three passes at once, starts fewer. One at
 * a time where the script cannot be asked.
 */
function workers(): number {
  const wanted = (process.env.E2E_WORKERS ?? "").trim();
  if (/^[1-9]\d*$/.test(wanted)) return Number(wanted);
  // A worker reads this file too, and has no use for the number.
  if (process.env.TEST_WORKER_INDEX !== undefined) return 1;
  try {
    const script = fileURLToPath(new URL("../scripts/test_load.py", import.meta.url));
    const said = execFileSync("python3", [script], {
      encoding: "utf8",
      // What the script says of the host, on its standard error, is shown.
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
    // One fewer than the host has free: the server that the browsers drive is one
    // process and needs a processor of its own (see docs/architecture.md).
    return /^[1-9]\d*$/.test(said) ? Math.min(MOST_AT_ONCE, Math.max(1, Number(said) - 1)) : 1;
  } catch {
    return 1;
  }
}

/**
 * The spec files that cannot run beside the others, and so run when the others have
 * ended, one project after another. cover-many.spec.ts loads a thousand switches from
 * one file and covers a thousand at once: each is one change that holds the database's
 * one writer for seconds, and a sign-in or a save of another file that waits longer
 * than the server's `busy_timeout` is answered Busy. stale-term.spec.ts then changes
 * the `time_zone` setting, which every file reads. system-kinds.spec.ts makes the kind
 * `other` inactive for a moment, and a system that another file makes with no kind is
 * then refused. See rule 5 at the top of e2e/support.ts.
 */
const HOLDS_THE_WRITER = /cover-many\.spec\.ts$/;
const AFTER_THE_OTHERS = /(stale-term|system-kinds)\.spec\.ts$/;
/**
 * 0.7.0: the renewal alert is of the whole inventory, so what renewal-alert.spec.ts sees
 * depends on every contract that any file makes. It runs by itself, once every other
 * project has ended. See the note under the rules at the top of e2e/support.ts.
 */
const THE_ALERT_ALONE = /renewal-alert\.spec\.ts$/;
/**
 * 0.8.0: weights.spec.ts sets the defaults and minimums of support weight, which every
 * count of a weight reads, writes staff lines and reads the capacity report, and checks
 * the kept reports, which a change of any other file sets aside. It runs by itself, last.
 * See the note under the rules at the top of e2e/support.ts.
 */
const THE_WEIGHTS_ALONE = /weights\.spec\.ts$/;
/**
 * 0.9.2: product.spec.ts names the product, which the title of every page, the sign-in
 * page and the name of every download read, and sets whom to ask, which the sign-in page
 * lists. It runs by itself, after the weights. See the note under the rules at the top of
 * e2e/support.ts.
 */
const THE_NAME_ALONE = /product\.spec\.ts$/;
/**
 * 0.9.10: busy.spec.ts sets the ceiling past which the server answers that it is busy to
 * the smallest values it takes and keeps the server past them (P-265), which every
 * request of every other file would feel. It runs by itself, after the name. See the note
 * under the rules at the top of e2e/support.ts.
 */
const THE_CEILING_ALONE = /busy\.spec\.ts$/;
/**
 * 0.9.18: formats.spec.ts sets `phone_formats`, which every telephone number that every
 * other file saves is written in, and turns `title_case_names` off for a moment, which
 * every name another file types follows (P-322). It runs by itself, after the ceiling.
 * See the note under the rules at the top of e2e/support.ts.
 */
const THE_FORMATS_ALONE = /formats\.spec\.ts$/;

/**
 * Chromium as every project uses it. Behind the test container's nginx, whose certificate
 * is a throwaway, it takes any certificate from its start: `ignoreHTTPSErrors` alone
 * answers the error of each new connection as it comes, and a style sheet that opened one
 * after another so was given up after ten rounds with `net::ERR_TOO_MANY_RETRIES` (0.9.24,
 * read in Chromium's network log). The package test's browser server is started with
 * `--unsafe`, or it would drop the argument.
 */
const chrome = {
  ...devices["Desktop Chrome"],
  ...(baseURL.startsWith("https:")
    ? { launchOptions: { args: ["--ignore-certificate-errors"] } }
    : {}),
};

const browsers = [
  { name: "chromium", use: chrome },
  // Asked for by name: npm run e2e -- --project=firefox
  ...(process.env.E2E_FIREFOX ? [{ name: "firefox", use: { ...devices["Desktop Firefox"] } }] : []),
];

export default defineConfig({
  testDir: "e2e",
  // The spec files run side by side, each in a worker of its own and with accounts and
  // names of its own, as e2e/support.ts describes. The tests of one file run in order.
  workers: workers(),
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    baseURL,
    // The test container's nginx site has a throwaway certificate.
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
  projects: [
    ...browsers.map((project) => ({
      ...project,
      testIgnore: [
        HOLDS_THE_WRITER,
        AFTER_THE_OTHERS,
        THE_ALERT_ALONE,
        THE_WEIGHTS_ALONE,
        THE_NAME_ALONE,
        THE_CEILING_ALONE,
        THE_FORMATS_ALONE,
      ],
    })),
    {
      name: "the writer alone",
      testMatch: HOLDS_THE_WRITER,
      dependencies: browsers.map((project) => project.name),
      use: chrome,
    },
    {
      name: "after the others",
      testMatch: AFTER_THE_OTHERS,
      dependencies: ["the writer alone"],
      use: chrome,
    },
    // 0.7.0: the renewal alert, one file at a time, when nothing else changes a contract.
    {
      name: "the alert alone",
      testMatch: THE_ALERT_ALONE,
      dependencies: ["after the others"],
      workers: 1,
      use: chrome,
    },
    // 0.8.0: the weights of places, a default and a minimum, Try and the kept reports,
    // one file by itself, when every other project has ended.
    {
      name: "the weights alone",
      testMatch: THE_WEIGHTS_ALONE,
      dependencies: ["the alert alone"],
      workers: 1,
      use: chrome,
    },
    // 0.9.2: the product name and whom to ask, one file by itself, after the weights.
    {
      name: "the name alone",
      testMatch: THE_NAME_ALONE,
      dependencies: ["the weights alone"],
      workers: 1,
      use: chrome,
    },
    // 0.9.10: the ceiling and the words of a busy server, one file by itself, after the name.
    {
      name: "the ceiling alone",
      testMatch: THE_CEILING_ALONE,
      dependencies: ["the name alone"],
      workers: 1,
      use: chrome,
    },
    // 0.9.18: the formats of what is typed or pasted, one file by itself, after the ceiling.
    {
      name: "the formats alone",
      testMatch: THE_FORMATS_ALONE,
      dependencies: ["the ceiling alone"],
      workers: 1,
      use: chrome,
    },
  ],
});
