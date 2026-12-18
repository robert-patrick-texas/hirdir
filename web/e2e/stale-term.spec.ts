// The browser scenario of an edit that went stale when a term began, in release 0.6.1,
// for what only the tests of the API held before:
//
//   D-140  A renewal entered early is the next term of the contract. From the day it
//          begins, the contract is read with the version it will have once the term is
//          written down ("The row_version of a contract" in docs/data-model.md): an edit
//          that was read before that day and is sent after it is refused as stale, is not
//          made to a term it was not meant for, and the page says why it may be stale.
//
// No clock writes anything, and no test can wait for a day to come. The day is made to
// come by the `time_zone` setting, which says what today is: first the zone twelve hours
// behind UTC, in which the next term begins tomorrow, then the zone fourteen hours ahead
// of it, in which tomorrow has come, whatever the time of day. That changes what every
// other file reads, so this file runs in a project of its own, when the others have ended
// (playwright.config.ts), and puts the setting back as it found it.
//
// 0.9.27: the page names the term only from the day it begins, as the page has today (review
// of round 3, pages-3). A page learns the zone as it signs in, so it signs in where tomorrow
// has come, as a page left open past midnight has it, and opens the contract from within, as
// a link does, which keeps what it learned. The contract is made and renewed through the API,
// where the server has today.

import { type APIRequestContext, expect } from "@playwright/test";
import { dayAfter, openContract } from "./contractSteps";
import { type Headers, make, session } from "./referenceSteps";
import { region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const suffix = mark("stale-term");
const vendor = `Example Networks ${suffix}`;
const number = `CON-${suffix}-1`;
const renewed = `CON-${suffix}-2`;
const note = "Checked with the vendor on the telephone";
// The zone where it is the earliest day on Earth, and the one where it is the latest.
const BEHIND = "Etc/GMT+12";
const AHEAD = "Etc/GMT-14";

interface Zone {
  value: string;
  is_default: boolean;
  row_version: number;
}

async function zoneSetting(request: APIRequestContext, headers: Headers): Promise<Zone> {
  const answer = await request.get("./api/v1/settings", { headers });
  expect(answer.status()).toBe(200);
  const settings = (await answer.json()) as Array<Zone & { key: string }>;
  const found = settings.find((setting) => setting.key === "time_zone");
  if (!found) throw new Error("there is no time_zone setting");
  return found;
}

/** Give the installation another time zone, or its default for null. */
async function setZone(request: APIRequestContext, headers: Headers, zone: string | null) {
  const { row_version } = await zoneSetting(request, headers);
  const answer = await request.put("./api/v1/settings/time_zone", {
    headers,
    data: { row_version, value: zone },
  });
  expect(answer.status(), await answer.text()).toBe(200);
}

/** Today, as the server has it: the day its coverage report is of. */
async function today(request: APIRequestContext, headers: Headers): Promise<string> {
  const answer = await request.get("./api/v1/reports/coverage", {
    headers,
    params: { filter: `hostname:eq:${suffix}` },
  });
  expect(answer.status()).toBe(200);
  return ((await answer.json()) as { as_of: string }).as_of;
}

/**
 * A contract of a vendor of its own, made and renewed through the API with a next term that
 * is still to begin. Answers its HID.
 */
async function renewedLater(
  request: APIRequestContext,
  headers: Headers,
  contract: {
    number: string;
    starts_on: string;
    ends_on: string;
    next: { number: string; starts_on: string; ends_on: string };
  },
): Promise<string> {
  const { next, ...present } = contract;
  const maker = await make(request, headers, "/vendors", { name: `${vendor} ${contract.number}` });
  const made = await request.post("./api/v1/contracts", {
    headers,
    data: { ...present, vendor_hid: maker.hid },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { hid, row_version } = (await made.json()) as { hid: string; row_version: number };
  const renewal = await request.post(`./api/v1/contracts/${hid}/renew`, {
    headers,
    data: { row_version, ...next },
  });
  expect(renewal.status(), await renewal.text()).toBe(200);
  expect(((await renewal.json()) as { next_term: unknown }).next_term).not.toBeNull();
  return hid;
}

test("an edit read before the next term began is refused once it has, and says why", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const was = await zoneSetting(request, headers);
  try {
    await setZone(request, headers, AHEAD);
    const seen = await watch(page.context());
    await signIn(page, account);
    await setZone(request, headers, BEHIND);
    const day = await today(request, headers);
    const tomorrow = dayAfter(day, 1);

    // A contract whose present term ends today, renewed early: the next term begins
    // tomorrow.
    const contract = await renewedLater(request, headers, {
      number,
      starts_on: dayAfter(day, -300),
      ends_on: day,
      next: { number: renewed, starts_on: tomorrow, ends_on: dayAfter(day, 366) },
    });
    await page.evaluate(
      (to) => {
        window.history.pushState(null, "", to);
        window.dispatchEvent(new PopStateEvent("popstate"));
      },
      new URL(`contracts/${contract}`, page.url()).pathname,
    );
    await expect(page.getByTestId("contract-next-term")).toContainText(
      `Renews as ${renewed} on ${tomorrow}`,
    );

    // A change is begun, and before it is sent the next term begins.
    const details = region(page, "Details");
    await details.getByLabel("Notes").fill(note);
    await setZone(request, headers, AHEAD);
    expect((await today(request, headers)) >= tomorrow).toBe(true);
    await details.getByRole("button", { name: "Save" }).click();

    // It is refused as stale, and the page says that the term may be why.
    const refusal = details.locator('.alert-warn[data-status="409"]');
    await expect(refusal.locator("p").first()).toHaveText(
      `Record changed. Not saved: someone else changed it, or its next term began ${tomorrow}. Reload, then try again.`,
    );
    await refusal.getByRole("button", { name: "Reload" }).click();

    // Read again, it has the new term, and the one before is its history. The change was
    // made to neither.
    await expect(page.getByRole("heading", { level: 1, name: renewed })).toBeVisible();
    await expect(page.getByTestId("contract-number")).toHaveText(renewed);
    await expect(page.getByTestId("contract-next-term")).toHaveCount(0);
    const before = page.getByTestId("contract-terms").locator(`tr[data-term="${number}"]`);
    await expect(before.locator("td").nth(0)).toHaveText(dayAfter(day, -300));
    await expect(before.locator("td").nth(1)).toHaveText(day);
    await expect(page.getByTestId("contract-facts")).not.toContainText(note);

    // Made again, now that it is read with the term it is meant for, it is saved.
    await region(page, "Details").getByLabel("Notes").fill(note);
    await region(page, "Details").getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("The contract was saved.")).toBeVisible();
    await expect(page.getByTestId("contract-facts")).toContainText(note);
    await openContract(page, renewed);
    await expect(page.getByTestId("contract-terms").locator("tbody tr")).toHaveCount(1);

    await expectClean(page, seen, ["409 PATCH"]);
  } finally {
    // The setting as it was, for every file that runs after.
    await setZone(request, headers, was.is_default ? null : was.value);
  }
});

// 0.9.27: a term still to come is not named, as it has not begun (review of round 3, pages-3).
test("a stale save of a contract whose next term is still to come says only that someone else changed it", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const day = await today(request, headers);
  const later = dayAfter(day, 400);
  const hid = await renewedLater(request, headers, {
    number: `CON-${suffix}-3`,
    starts_on: dayAfter(day, -300),
    ends_on: dayAfter(day, 30),
    next: { number: `CON-${suffix}-4`, starts_on: later, ends_on: dayAfter(day, 700) },
  });
  await page.goto(`./contracts/${hid}`);
  await expect(page.getByTestId("contract-next-term")).toContainText(` on ${later}`);
  const details = region(page, "Details");
  await details.getByLabel("Notes").fill(note);

  // Somebody else changes the contract meanwhile.
  const read = await request.get(`./api/v1/contracts/${hid}`, { headers });
  const { row_version } = (await read.json()) as { row_version: number };
  const changed = await request.patch(`./api/v1/contracts/${hid}`, {
    headers,
    data: { row_version, purchase_reference: `PO-${suffix}` },
  });
  expect(changed.status(), await changed.text()).toBe(200);
  await details.getByRole("button", { name: "Save" }).click();
  const refusal = details.locator('.alert-warn[data-status="409"]');
  await expect(refusal.locator("p").first()).toHaveText(
    "Record changed. Not saved: someone else changed it first. Reload, then try again.",
  );
  await expectClean(page, seen, ["409 PATCH"]);
});
