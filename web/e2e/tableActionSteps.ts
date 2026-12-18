// 0.9.27: the steps of a button that one action of its table serves, for every row (P-386
// (2)): Make primary of an address, Return to its default of a setting, Up and Down of a
// value of a list of choices, and the boxes of the external systems a record is registered
// with. table-action.spec.ts and settings.spec.ts share them; reload-drops.spec.ts takes
// its words and finders.
//
// The action takes the version and the HID of the row pressed, at the press. So a stale
// refusal stands in that row, next to the button, and goes once the page reads that row
// newer by another way. A press after Reload, before the row read again has come, is not
// sent. A stale refusal after a press whose answer was lost says so. Pressed by the keyboard
// and refused, the button keeps the keyboard, as every button of a row does.

import { expect, type Locator, type Page } from "@playwright/test";
import { answer } from "./answers";
import { hold } from "./slow";

/** What a refusal says of a press refused because somebody else changed the row. */
export const STALE =
  "Record changed. Not saved: someone else changed it first. Reload, then try again.";

/** What a refusal says of a press after Reload, before the row read again has come. */
export const NOT_SENT = "Not sent: record still loading. Check it, then try again.";

/** What a refusal says of a press refused as stale after a press whose answer was lost. */
export const UNANSWERED =
  "Record changed. Not saved: your last save got no answer but may be stored. Reload, then try again.";

/** The first paragraph of the notice that stands in a part. */
export function refusal(part: Locator): Locator {
  return part.locator(".alert > p").first();
}

/** The requests of the page to one path under /api/v1, with or without a query. */
export function ofPath(path: string): RegExp {
  return new RegExp(`/api/v1${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\?.*)?$`);
}

/** A button of a row that one action of its table serves, and how a scenario works it. */
export interface RowButton {
  /** The button, or the box, and the key that presses it. */
  button: Locator;
  key: "Enter" | "Space";
  /** Where its refusal stands: the cell of its row, or the part of the boxes. */
  said: Locator;
  /** The change it sends: its method, and its path under /api/v1. */
  method: string;
  path: string;
  /** Somebody else changes the row's record, through the API, at the version it has now. */
  change: () => Promise<void>;
  /** Another change of the page, which reads the row again. */
  nudge: () => Promise<void>;
  /** What Reload reads again, under /api/v1. */
  reread: string;
}

/**
 * Refused over another's change, the button says so where it stands, with Reload, and the
 * refusal goes once the page reads the row newer by another way. Pressed after Reload,
 * before the row read again has come, it sends nothing and says so. Pressed again after a
 * press that was stored and whose answer was lost, it says that the answer was lost; Reload
 * then shows what is so. Whatever the press does is done once, by that lost press.
 */
export async function sharedActionSteps(page: Page, c: RowButton): Promise<void> {
  const reload = c.said.getByRole("button", { name: "Reload", exact: true });
  const press = () => c.button.click();
  await c.change();
  const refused = answer(page, c.method, c.path);
  await c.button.focus();
  await page.keyboard.press(c.key);
  expect((await refused).status()).toBe(409);
  await expect(refusal(c.said)).toHaveText(STALE);
  await expect(reload).toBeVisible();
  await expect(c.button).toBeFocused();
  await c.nudge();
  await expect(c.said.locator(".alert")).toHaveCount(0);

  // Refused again; the row read again by Reload comes late, and a press meanwhile is not sent.
  await c.change();
  const again = answer(page, c.method, c.path);
  await press();
  expect((await again).status()).toBe(409);
  let sent = 0;
  const count = (one: { method: () => string; url: () => string }) => {
    if (one.method() === c.method && ofPath(c.path).test(one.url())) sent += 1;
  };
  page.on("request", count);
  const reading = await hold(page, "GET", ofPath(c.reread));
  await reload.click();
  await expect.poll(reading.asked).toBeGreaterThan(0);
  await press();
  await expect(refusal(c.said)).toHaveText(NOT_SENT);
  expect(sent).toBe(0);
  const reread = answer(page, "GET", c.reread);
  reading();
  expect((await reread).status()).toBe(200);
  page.off("request", count);
  await page.unrouteAll({ behavior: "wait" });

  // The press is stored and its answer lost: the next press is refused, and says why.
  let lost = false;
  await page.route(ofPath(c.path), async (route) => {
    if (lost || route.request().method() !== c.method) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  // The page holds the row read again a moment after its answer: a press before that is still
  // not sent, and is made again.
  await expect
    .poll(async () => {
      if (!lost) await press();
      return lost;
    })
    .toBe(true);
  await expect(refusal(c.said)).toContainText("The server could not be reached.");
  const late = answer(page, c.method, c.path);
  await press();
  expect((await late).status()).toBe(409);
  await expect(refusal(c.said)).toHaveText(UNANSWERED);
  await page.unrouteAll({ behavior: "wait" });
  const last = answer(page, "GET", c.reread);
  await reload.click();
  expect((await last).status()).toBe(200);
  await expect(c.said.locator(".alert")).toHaveCount(0);
}
