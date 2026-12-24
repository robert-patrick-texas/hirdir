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

import { expect } from "@playwright/test";
import { answer } from "./answers";
import { facts, type Room, room } from "./inPlaceSteps";
import { open, press, saves } from "./keyboardSteps";
import { session } from "./referenceSteps";
import { read } from "./retiredSteps";
import { hold } from "./slow";
import { region } from "./structure";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";
import { ofPath, STALE } from "./tableActionSteps";

let id: string;
test.beforeEach(() => {
  id = mark("in-place");
});

test("notes are saved on Enter and on leaving the box, with Undo, and Escape puts them back", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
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
  await press(notes.open);
  await expect(notes.box).toBeFocused();
  await notes.box.fill("Thrown away");
  await page.keyboard.press("Escape");
  await expect(notes.box).toHaveCount(0);
  await expect(notes.value).toContainText("By the door");
  await expect(notes.open).toBeFocused();

  // Left as it was, it closes and sends nothing.
  await page.keyboard.press("Enter");
  await expect(notes.box).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(notes.box).toHaveCount(0);
  expect(sent).toEqual([]);

  // Shift and Enter begin a line, and Enter saves.
  await press(notes.open);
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
  await expect(notes.open).toBeFocused();
  expect((await now()).notes).toBe("By the door\nKey at the desk");
  await settled();

  await press(undo);
  await expect(part.getByText("Put back.")).toBeVisible();
  await expect(notes.value).toHaveText(/^By the door ✎/);
  expect((await now()).notes).toBe("By the door");
  await settled();

  // Leaving the box saves, by a press elsewhere and by Tab.
  await notes.open.click();
  await notes.box.fill("On the left");
  saved = answer(page, "PATCH", path);
  await page.getByTestId("place-path").click();
  expect((await saved).status()).toBe(200);
  await expect(notes.value).toContainText("On the left");
  await settled();
  // Emptied, the notes are blank; Undo gives them back.
  await press(notes.open);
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
  const hid = await room(request, headers, id);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  await page.goto(`./geography/location/${hid}`);
  const { part, notes, kind } = facts(page);
  await expect(notes.value).toBeVisible();
  await settled();

  // A character that cannot be seen is refused at the field, on leaving too, and once.
  const unseen = `On the${String.fromCodePoint(0x200b)} right`;
  const sent = saves(page, path);
  await press(notes.open);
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
  await press(notes.open);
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
  // Reload belongs to the box: it stays open, with the keyboard in it.
  await expect(notes.box).toBeFocused();
  await expect(part.locator(".alert")).toHaveCount(0);
  await notes.box.fill("Mine");
  await page.keyboard.press("Enter");
  await expect(notes.value).toHaveText(/^Mine ✎/);
  await settled();

  // The same of a value from a list, whose other values cover neither the words nor Reload.
  const once = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: 3, notes: "Theirs again" },
  });
  expect(once.status()).toBe(200);
  await press(kind.open);
  await kind.box.pressSequentially("o");
  await page.keyboard.press("Enter");
  await expect(part.locator(".alert-warn > p").first()).toHaveText(STALE);
  await part.getByRole("button", { name: "Reload" }).click();
  await expect(notes.value).toContainText("Theirs again");
  await expect(part.locator(".alert")).toHaveCount(0);
  await expectClean(page, seen, ["422 PATCH", "409 PATCH", "409 PATCH"]);
});

test("a value from a list takes its own values alone, and leaving the box never chooses one", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  const now = async () => (await read<Room>(request, headers, path)).kind;
  await page.goto(`./geography/location/${hid}`);
  const { part, kind, undo, options } = facts(page);
  await expect(kind.value).toHaveText(/^Room ✎/);
  await settled();
  const sent = saves(page, path);
  const NOT_CHOSEN = "Not saved: choose a value from the list, or press Escape.";

  // Every value is listed at first, the present one marked.
  await press(kind.open);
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
  await expect(kind.value).toHaveText(/^Building ✎/);
  expect(await now()).toBe("building");
  await settled();
  await undo.click();
  await expect(kind.value).toHaveText(/^Room ✎/);
  expect(await now()).toBe("room");
  await settled();

  // Enter takes the value marked, and the arrows go through them.
  await press(kind.open);
  await kind.box.pressSequentially("buil");
  await expect(options).toHaveText(["Building"]);
  await page.keyboard.press("Enter");
  await expect(kind.value).toHaveText(/^Building ✎/);
  await expect(kind.open).toBeFocused();
  await settled();
  await page.keyboard.press("Enter");
  await expect(kind.box).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(part.locator('[role="option"][aria-selected="true"]')).not.toHaveText("Building");
  // Marked and not entered: leaving does not save it either.
  await page.keyboard.press("Tab");
  await expect(part.getByText(NOT_CHOSEN)).toBeVisible();
  await kind.box.press("Escape");
  await expect(kind.value).toHaveText(/^Building ✎/);

  // A press on a value takes it, and one that the list offers for none clears the field.
  await kind.open.click();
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
  const hid = await room(request, headers, id);
  const { seen } = await open(page, account);
  for (const width of [1351, 1265]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto(`./geography/location/${hid}`);
    for (const { open: button, box } of [facts(page).notes, facts(page).kind]) {
      await button.click();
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

test("a part of a word and Enter takes the value that begins with it, and never clears the field", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  const now = async () => (await read<Room>(request, headers, path)).kind;
  await page.goto(`./geography/location/${hid}`);
  const { part, kind, options } = facts(page);
  await expect(kind.value).toHaveText(/^Room ✎/);
  await settled();
  // "Not said" holds the text too, and stands first in the list.
  await press(kind.open);
  await kind.box.pressSequentially("ot");
  await expect(options).toHaveText(["Other", "Not said"]);
  await page.keyboard.press("Enter");
  await expect(kind.value).toHaveText(/^Other ✎/);
  expect(await now()).toBe("other");
  await settled();
  // The blank one alone holds the text: a part of its name is not enough, the whole of it is.
  await page.keyboard.press("Enter");
  await kind.box.pressSequentially("no");
  await expect(options).toHaveText(["Not said"]);
  await page.keyboard.press("Enter");
  await expect(part.getByText("Not saved: choose a value from the list")).toBeVisible();
  expect(await now()).toBe("other");
  await kind.box.pressSequentially("t said");
  await page.keyboard.press("Enter");
  await expect(kind.value).toContainText("Blank");
  expect(await now()).toBeNull();
  await expectClean(page, seen);
});

test("Undo is refused where somebody else changed the record since, though the page has read their change", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, settled } = await open(page, account);
  const path = `/locations/${hid}`;
  await page.goto(`./geography/location/${hid}`);
  const { part, notes, undo } = facts(page);
  await expect(notes.value).toContainText("By the door");
  await settled();
  // The page reads the room again once somebody else has changed it after the save.
  const reading = await hold(page, "GET", ofPath(path));
  await press(notes.open);
  await notes.box.fill("Mine");
  await page.keyboard.press("Enter");
  await expect(undo).toBeVisible();
  await expect.poll(reading.asked).toBeGreaterThan(0);
  const theirs = await request.patch(`./api/v1${path}`, {
    headers,
    data: { row_version: 2, notes: "Theirs" },
  });
  expect(theirs.status()).toBe(200);
  reading();
  await expect(notes.value).toContainText("Theirs");
  await settled();
  const refused = answer(page, "PATCH", path);
  await undo.click();
  expect((await refused).status()).toBe(409);
  await expect(part.locator(".alert-warn > p").first()).toHaveText(STALE);
  expect((await read<Room>(request, headers, path)).notes).toBe("Theirs");
  // The page has their change already: what is typed after Reload is sent.
  await part.getByRole("button", { name: "Reload" }).click();
  await settled();
  await press(notes.open);
  await notes.box.fill("Mine again");
  await page.keyboard.press("Enter");
  await expect(notes.value).toContainText("Mine again");
  await page.unrouteAll({ behavior: "wait" });
  await expectClean(page, seen, ["409 PATCH"]);
});

test("the list of values covers none of its help, and a press beside a value leaves the keys with the box", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/location/${hid}`);
  const { part, kind } = facts(page);
  await expect(kind.value).toBeVisible();
  await settled();
  const covered = (text: string) =>
    part.getByText(text).evaluate((words) => {
      const box = words.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + 20, box.top + box.height / 2);
      return !(top !== null && (words.contains(top) || top.contains(words)));
    });
  await press(kind.open);
  const list = part.getByRole("listbox");
  await expect(list).toBeVisible();
  expect(await covered("Type to match. Enter saves.")).toBe(false);
  // The edge of the list, where its bar is, is no value.
  const edge = await list.boundingBox();
  if (!edge) throw new Error("not on show");
  await page.mouse.click(edge.x + edge.width - 3, edge.y + edge.height / 2);
  await expect(kind.box).toBeFocused();
  await kind.box.fill("Nowhere");
  await expect(part.getByText("No value matches.")).toBeVisible();
  expect(await covered("No value matches.")).toBe(false);
  await page.keyboard.press("Escape");
  await expect(kind.box).toHaveCount(0);
  await expect(kind.value).toHaveText(/^Room ✎/);
  await expectClean(page, seen);
});

test("a part of the notes is selected without opening them, a press opens them, and the box is as tall as they are", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const hid = await room(request, headers, id);
  const { seen, settled } = await open(page, account);
  await page.goto(`./geography/location/${hid}`);
  const { notes } = facts(page);
  await expect(notes.value).toContainText("By the door");
  await settled();
  const text = notes.value.getByText("By the door");
  await text.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const at = await text.boundingBox();
  if (!at) throw new Error("not on show");
  await page.mouse.move(at.x + 1, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 4 });
  await page.mouse.up();
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selected.length).toBeGreaterThan(2);
  expect("By the door").toContain(selected);
  await expect(notes.box).toHaveCount(0);
  await text.click();
  await expect(notes.box).toBeFocused();

  // Eight lines are all in view. Of thirty, the box shows the last, where the cursor is.
  const shape = () =>
    notes.box.evaluate((box) => ({
      hidden: box.scrollHeight - box.clientHeight,
      below: box.scrollHeight - box.clientHeight - box.scrollTop,
      tall: box.clientHeight,
    }));
  const lines = (count: number) =>
    Array.from({ length: count }, (_, line) => `Line ${line + 1}`).join("\n");
  await notes.box.fill(lines(8));
  expect((await shape()).hidden).toBeLessThanOrEqual(1);
  await notes.box.fill(lines(30));
  await page.keyboard.press("Enter");
  await expect(notes.value).toContainText("Line 30");
  await settled();
  await page.setViewportSize({ width: 1265, height: 640 });
  await press(notes.open);
  const { hidden, below, tall } = await shape();
  expect(hidden).toBeGreaterThan(0);
  expect(below).toBeLessThanOrEqual(1);
  expect(tall).toBeGreaterThan(250);
  expect(tall).toBeLessThan(500);
  await expectClean(page, seen);
});
