// The browser scenarios of 0.9.34 of a value changed where it stands (P-401): the notes of a
// place, a text of several lines, and the kind of a location, a value from a list.
//
//   Enter saves, and so does leaving the box, each with Undo. Shift and Enter begin a line. Escape
//   puts back what was there. Leaving never chooses for the person: half a word is not saved, and
//   the box says so. A refusal stays at the box with what was typed, and a stale record says
//   "Record changed." with Reload. View-only reads the values as text.
//
// The file keeps the rules of support.ts: an Admin of its own, and its mark in every name. It
// reads the list `location_kind` and changes none of it.

import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { answer } from "./answers";
import { open, press, saves } from "./keyboardSteps";
import { type Headers, make, session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { region } from "./structure";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";
import { STALE } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("in-place");
});

interface Room {
  hid: string;
  row_version: number;
  kind: string | null;
  notes: string | null;
}

async function room(request: APIRequestContext, headers: Headers): Promise<string> {
  const region = await make(request, headers, "/regions", { name: `Works ${id}` });
  const site = await make(request, headers, "/sites", {
    name: `Campus ${id}`,
    region_hid: region.hid,
  });
  const made = await make(request, headers, "/locations", {
    name: `Room ${id}`,
    site_hid: site.hid,
    kind: "room",
    notes: "By the door",
  });
  return made.hid;
}

/** The facts of a place, with the value of each kind and its box. */
function facts(page: Page) {
  const part = page.getByTestId("place-facts");
  const at = (label: string) => ({
    value: part.getByRole("button", { name: new RegExp(`Change ${label} of Room`) }),
    box: part.getByLabel(new RegExp(`^${label} of Room`)).and(page.locator("input, textarea")),
  });
  return {
    part,
    notes: at("Notes"),
    kind: at("Kind"),
    undo: part.getByRole("button", { name: "Undo", exact: true }),
    options: part.getByRole("option"),
  };
}

test("notes are saved on Enter and on leaving the box, with Undo, and Escape puts them back", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  const now = () => read<Room>(request, headers, path);
  await page.goto(`./geography/location/${hid}`);
  const { part, notes, undo } = facts(page);
  await expect(notes.value).toContainText("By the door");
  await settled();
  const details = region(page, "Details");
  await details.getByLabel("Code", { exact: true }).fill("R1");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Location saved.")).toBeVisible();
  await settled();
  const sent = saves(page, path);

  // Escape: nothing is sent, and the value has the keyboard.
  await press(notes.value);
  await expect(notes.box).toBeFocused();
  await notes.box.fill("Thrown away");
  await page.keyboard.press("Escape");
  await expect(notes.box).toHaveCount(0);
  await expect(notes.value).toContainText("By the door");
  await expect(notes.value).toBeFocused();

  // Left as it was, it closes and sends nothing.
  await page.keyboard.press("Enter");
  await expect(notes.box).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(notes.box).toHaveCount(0);
  expect(sent).toEqual([]);

  // Shift and Enter begin a line, and Enter saves.
  await press(notes.value);
  await expect(notes.box).toBeFocused();
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Key at the desk");
  let saved = answer(page, "PATCH", path);
  await page.keyboard.press("Enter");
  expect((await saved).status()).toBe(200);
  await expect(part.getByText("Saved.")).toBeVisible();
  // What the page said of the change before is not said again.
  await settled();
  await expect(page.getByText("Location saved.")).toHaveCount(0);
  await expect(notes.value).toBeFocused();
  expect((await now()).notes).toBe("By the door\nKey at the desk");
  await settled();

  await press(undo);
  await expect(part.getByText("Put back.")).toBeVisible();
  await expect(notes.value).toHaveText(/^By the door\. Change/);
  expect((await now()).notes).toBe("By the door");
  await settled();

  // Leaving the box saves, by a press elsewhere and by Tab.
  await notes.value.click();
  await notes.box.fill("On the left");
  saved = answer(page, "PATCH", path);
  await page.getByTestId("place-path").click();
  expect((await saved).status()).toBe(200);
  await expect(notes.value).toContainText("On the left");
  await settled();
  // Emptied, the notes are blank; Undo gives them back.
  await press(notes.value);
  await notes.box.fill("");
  saved = answer(page, "PATCH", path);
  await page.keyboard.press("Tab");
  expect((await saved).status()).toBe(200);
  await expect(notes.value).toContainText("Blank");
  expect((await now()).notes).toBeNull();
  await settled();
  await undo.click();
  await expect(notes.value).toContainText("On the left");
  expect(sent.map((one) => one.notes)).toEqual([
    "By the door\nKey at the desk",
    "By the door",
    "On the left",
    null,
    "On the left",
  ]);
  await expectClean(page, seen);
});

test("a refusal stays at the box with what was typed, and a record that somebody else changed says so and offers Reload", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  await page.goto(`./geography/location/${hid}`);
  const { part, notes } = facts(page);
  await expect(notes.value).toBeVisible();
  await settled();

  // A character that cannot be seen is refused at the field, on leaving too, and once.
  const unseen = `On the${String.fromCodePoint(0x200b)} right`;
  const sent = saves(page, path);
  await press(notes.value);
  await notes.box.fill(unseen);
  const refused = answer(page, "PATCH", path);
  await page.keyboard.press("Tab");
  expect((await refused).status()).toBe(422);
  await expect(notes.box).toHaveValue(unseen);
  await expect(notes.box).toHaveAttribute("aria-invalid", "true");
  await expect(part.getByText("holds a character that cannot be seen")).toBeVisible();
  await notes.box.focus();
  await page.keyboard.press("Tab");
  expect(sent).toHaveLength(1);
  await notes.box.press("Escape");
  await expect(notes.value).toContainText("By the door");

  const changed = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: 1, notes: "Theirs" },
  });
  expect(changed.status()).toBe(200);
  await press(notes.value);
  await notes.box.fill("Mine");
  const stale = answer(page, "PATCH", path);
  await page.keyboard.press("Enter");
  expect((await stale).status()).toBe(409);
  await expect(part.locator(".alert-warn > p").first()).toHaveText(STALE);
  await expect(notes.box).toHaveValue("Mine");
  const reread = answer(page, "GET", path);
  await part.getByRole("button", { name: "Reload" }).click();
  expect((await reread).status()).toBe(200);
  await expect(notes.box).toHaveValue("Theirs");
  await expect(part.locator(".alert")).toHaveCount(0);
  await notes.box.fill("Mine");
  await page.keyboard.press("Enter");
  await expect(notes.value).toHaveText(/^Mine\. Change/);
  await expectClean(page, seen, ["422 PATCH", "409 PATCH"]);
});

test("a value from a list takes its own values alone, and leaving the box never chooses one", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  const now = async () => (await read<Room>(request, headers, path)).kind;
  await page.goto(`./geography/location/${hid}`);
  const { part, kind, undo, options } = facts(page);
  await expect(kind.value).toHaveText(/^Room\. Change/);
  await settled();
  const sent = saves(page, path);
  const NOT_CHOSEN = "Not saved: choose a value from the list, or press Escape.";

  // Every value is listed at first, the present one marked.
  await press(kind.value);
  await expect(kind.box).toBeFocused();
  await expect(options.filter({ hasText: "Not said" })).toHaveCount(1);
  await expect(part.locator('[role="option"][aria-selected="true"]')).toHaveText("Room");

  // Half a word that one value fits, and a word that none does: left, neither is saved.
  for (const typed of ["Buil", "Nowhere"]) {
    await kind.box.fill(typed);
    await page.keyboard.press("Tab");
    await expect(part.getByText(NOT_CHOSEN)).toBeVisible();
    await expect(kind.box).toHaveValue(typed);
    await kind.box.focus();
  }
  expect(sent).toEqual([]);
  // Typed in full, in any case, it is certain: leaving saves it.
  await kind.box.fill("building");
  let saved = answer(page, "PATCH", path);
  await page.keyboard.press("Tab");
  expect((await saved).status()).toBe(200);
  await expect(kind.value).toHaveText(/^Building\. Change/);
  expect(await now()).toBe("building");
  await settled();
  await undo.click();
  await expect(kind.value).toHaveText(/^Room\. Change/);
  expect(await now()).toBe("room");
  await settled();

  // Enter takes the value marked, and the arrows go through them.
  await press(kind.value);
  await kind.box.pressSequentially("buil");
  await expect(options).toHaveText(["Building"]);
  await page.keyboard.press("Enter");
  await expect(kind.value).toHaveText(/^Building\. Change/);
  await expect(kind.value).toBeFocused();
  await settled();
  await page.keyboard.press("Enter");
  await expect(kind.box).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(part.locator('[role="option"][aria-selected="true"]')).not.toHaveText("Building");
  // Marked and not entered: leaving does not save it either.
  await page.keyboard.press("Tab");
  await expect(part.getByText(NOT_CHOSEN)).toBeVisible();
  await kind.box.press("Escape");
  await expect(kind.value).toHaveText(/^Building\. Change/);

  // A press on a value takes it, and one that the list offers for none clears the field.
  await kind.value.click();
  saved = answer(page, "PATCH", path);
  await options.filter({ hasText: "Not said" }).click();
  expect((await saved).status()).toBe(200);
  await expect(kind.value).toContainText("Blank");
  expect(await now()).toBeNull();
  await expectClean(page, seen);
});

test("View-only reads the notes and the kind as text, and on a laptop the open boxes scroll nothing sideways", async ({
  page,
  account,
  browser,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers);
  const { seen } = await open(page, account);
  for (const width of [1351, 1265]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto(`./geography/location/${hid}`);
    for (const { value, box } of [facts(page).notes, facts(page).kind]) {
      await value.click();
      await expect(box).toBeFocused();
      const wide = await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      });
      expect(wide, `at ${width}`).toBeLessThanOrEqual(0);
      await box.press("Escape");
    }
  }
  await expectClean(page, seen);

  const viewer = await createAccount(request, `e2e-${id}-viewer`, "viewer");
  const context = await browser.newContext();
  try {
    const own = await context.newPage();
    const watched = await watch(context);
    await signIn(own, viewer);
    await own.goto(`./geography/location/${hid}`);
    const { part } = facts(own);
    await expect(part).toContainText("By the door");
    await expect(part.getByRole("button")).toHaveCount(0);
    await expectClean(own, watched);
  } finally {
    await context.close();
  }
});
