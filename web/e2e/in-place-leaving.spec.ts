// The browser scenarios of 0.9.34 of leaving a page while a value is open where it stands
// (P-401). The box saves as it is left, and the way to the next page waits for the answer.
//
//   Saved, the next page opens. Refused, the page stays, with what was typed and the words of the
//   refusal at the box, and the person may leave without saving. So for a link, Back and Sign
//   out. A server that does not answer is said, and the person may leave. A press on something
//   else of the page is not lost, though the box that it leaves closes and moves the page.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name.

import { expect, type Page } from "@playwright/test";
import { answer } from "./answers";
import { facts, type Room, room } from "./inPlaceSteps";
import { open, press } from "./keyboardSteps";
import { make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { type Account, expectClean, mark, test } from "./support";
import { ofPath, STALE } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("in-place-leaving");
});

/** What stands at the box while its page waits, and the links that lead away. */
function ways(page: Page) {
  const { part, notes, kind } = facts(page);
  return {
    part,
    notes,
    kind,
    away: part.getByRole("link", { name: /Campus/ }),
    waits: part.getByTestId("page-waits").filter({ hasText: /\S/ }),
    without: part.getByRole("button", { name: "Leave without saving" }),
  };
}

/** A page of a room, read, with its notes open and "Mine" typed in them. */
async function typed(page: Page, account: Account, hid: string) {
  const opened = await open(page, account);
  await page.goto(`./geography/location/${hid}`);
  const at = ways(page);
  await expect(at.notes.value).toContainText("By the door");
  await opened.settled();
  await press(at.notes.open);
  await at.notes.box.fill("Mine");
  return { ...opened, at };
}

const ROOM = /\/geography\/location\//;
const SITE = /\/geography\/site\//;

test("a link pressed from the box waits for the save, and the next page opens once it is stored", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, at } = await typed(page, account, hid);
  const path = `/locations/${hid}`;
  const saving = await hold(page, "PATCH", ofPath(path));
  await at.away.click();
  await expect.poll(saving.asked).toBe(1);
  await expect(at.waits).toContainText("Saving…");
  await expect(page).toHaveURL(ROOM);
  saving();
  await expect(page).toHaveURL(SITE);
  expect((await read<Room>(request, headers, path)).notes).toBe("Mine");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen);
});

test("a link pressed from the box stays on the page where the save is refused, with the text and why, until the person leaves without saving", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, at } = await typed(page, account, hid);
  const path = `/locations/${hid}`;
  const theirs = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: 1, notes: "Theirs" },
  });
  expect(theirs.status()).toBe(200);
  const refused = answer(page, "PATCH", path);
  await at.away.click();
  expect((await refused).status()).toBe(409);
  await expect(at.part.locator(".alert-warn > p").first()).toHaveText(STALE);
  await expect(page).toHaveURL(ROOM);
  await expect(at.notes.box).toHaveValue("Mine");
  await expect(at.notes.box).toBeFocused();
  await expect(at.notes.box).toBeInViewport();

  // Reload drops the text. Then one that the server refuses at the field.
  await at.part.getByRole("button", { name: "Reload" }).click();
  await expect(at.notes.box).toHaveValue("Theirs");
  const unseen = `On the${String.fromCodePoint(0x200b)} right`;
  await at.notes.box.fill(unseen);
  const again = answer(page, "PATCH", path);
  await at.away.click();
  expect((await again).status()).toBe(422);
  await expect(at.part.getByText("holds a character that cannot be seen")).toBeVisible();
  await expect(at.notes.box).toHaveValue(unseen);
  await expect(page).toHaveURL(ROOM);
  await at.without.click();
  await expect(page).toHaveURL(SITE);
  expect((await read<Room>(request, headers, path)).notes).toBe("Theirs");
  await expectClean(page, seen, ["409 PATCH", "422 PATCH"]);
});

test("a link pressed from the box says where the server is out of reach or does not answer, and the person may leave", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, at } = await typed(page, account, hid);
  const path = `/locations/${hid}`;
  await page.route(ofPath(path), (route) =>
    route.request().method() === "PATCH" ? route.abort("connectionrefused") : route.fallback(),
  );
  await at.away.click();
  await expect(at.part.locator(".alert-error")).toContainText("The server could not be reached.");
  await expect(at.notes.box).toHaveValue("Mine");
  await expect(at.without).toBeVisible();
  await expect(page).toHaveURL(ROOM);
  await page.unrouteAll({ behavior: "wait" });

  // Reached again, and with no answer: what is typed goes, and nothing comes back.
  const saving = await hold(page, "PATCH", ofPath(path));
  await at.notes.box.fill("Mine, again");
  await at.away.click();
  await expect.poll(saving.asked).toBe(1);
  await expect(at.waits).toContainText("The server has not answered yet.", { timeout: 10_000 });
  await expect(page).toHaveURL(ROOM);
  await at.part.getByRole("button", { name: "Leave now" }).click();
  await expect(page).toHaveURL(SITE);
  saving();
  await page.unrouteAll({ behavior: "wait" });
  seen.console = seen.console.filter((line) => !/net::ERR_CONNECTION_REFUSED/.test(line));
  await expectClean(page, seen);
});

test("Back waits for the box too, and so does half a word of a list, and Sign out", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const path = `/locations/${hid}`;
  const { seen, settled } = await open(page, account);
  // From the page of the site to the room, by the link in the tree.
  await page.goto(`./geography/location/${hid}`);
  const at = ways(page);
  await at.away.click();
  await expect(page).toHaveURL(SITE);
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(ROOM);
  await page.evaluate(() => window.history.forward());
  await expect(page).toHaveURL(SITE);
  await page.evaluate(() => window.history.back());
  await expect(at.kind.value).toHaveText(/^Room ✎/);
  await settled();

  // Half a word that many values hold: Forward stays, says so, and goes once the person says
  // so. The list covers neither.
  await press(at.kind.open);
  await at.kind.box.fill("o");
  await page.evaluate(() => window.history.forward());
  await expect(at.part.getByText("Not saved: choose a value from the list")).toBeVisible();
  await expect(page).toHaveURL(ROOM);
  await expect(at.kind.box).toHaveValue("o");
  await at.without.click();
  await expect(page).toHaveURL(SITE);
  await page.evaluate(() => window.history.back());
  await expect(at.kind.value).toHaveText(/^Room ✎/);
  await settled();

  // What is certain is saved on the way.
  await press(at.kind.open);
  await at.kind.box.fill("building");
  const saved = answer(page, "PATCH", path);
  await page.evaluate(() => window.history.forward());
  expect((await saved).status()).toBe(200);
  await expect(page).toHaveURL(SITE);
  await page.evaluate(() => window.history.back());
  await expect(at.kind.value).toHaveText(/^Building ✎/);
  await settled();

  await press(at.notes.open);
  await at.notes.box.fill(`On the${String.fromCodePoint(0x200b)} right`);
  const refused = answer(page, "PATCH", path);
  await page.getByRole("button", { name: "Sign out" }).click();
  expect((await refused).status()).toBe(422);
  await expect(at.without).toBeVisible();
  await at.without.click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expectClean(page, seen, ["422 PATCH"]);
});

test("a press on something beneath an open box is not lost as the box closes", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  for (const name of ["Ada", "Bo"]) {
    const person = await make(request, headers, "/contacts", { name: `${name} Example ${id}` });
    const data = { location_hid: hid, contact_hid: person.hid, role: "technical" };
    await make(request, headers, "/contact-assignments", data);
  }
  const { seen, settled, at } = await typed(page, account, hid);
  const table = page.getByTestId("own-contacts");
  const header = table.getByRole("columnheader", { name: "Contact" });
  // A press takes a moment, as a finger's or a hand's does.
  const pressed = async () => {
    const button = header.getByRole("button");
    await button.evaluate((node) => node.scrollIntoView({ block: "center" }));
    const box = await button.boundingBox();
    if (!box) throw new Error("not on show");
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(90);
    // Nothing has moved beneath the pointer, and the box is there until the release.
    await expect(at.notes.box).toHaveCount(1);
    expect((await button.boundingBox())?.y).toBe(box.y);
    await page.mouse.up();
  };
  const path = `/locations/${hid}`;
  const saved = answer(page, "PATCH", path);
  await pressed();
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  expect((await saved).status()).toBe(200);
  await expect(at.notes.value).toContainText("Mine");
  await settled();
  // With nothing typed, the box closes too, after the press.
  await press(at.notes.open);
  await pressed();
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect(at.notes.box).toHaveCount(0);
  await expectClean(page, seen);
});
