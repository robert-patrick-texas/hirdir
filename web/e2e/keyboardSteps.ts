// What the scenarios of where the keyboard is share (0.9.23, P-360): a page that is watched
// and known to have read all that it reads, what has the keyboard and whether that is on
// show, a request held back, what each save sent, and a press of a control by the keyboard.
// 0.9.24: the scenarios of the forms on a slow server share them too, and with the Import
// page every answer made late (P-366).

import { expect, type Locator, type Page } from "@playwright/test";
import { type Account, signIn, watch } from "./support";

/** Sign in on a page that is watched, and know when it has read all that it reads. */
export async function open(page: Page, account: Account) {
  const seen = await watch(page.context());
  let asked = 0;
  let last = Date.now();
  page.on("request", () => {
    asked += 1;
    last = Date.now();
  });
  const ended = () => {
    asked -= 1;
    last = Date.now();
  };
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  await signIn(page, account);
  /** The page waits for no answer, and has asked for nothing for half a second. */
  const settled = () =>
    expect
      .poll(() => asked === 0 && Date.now() - last > 500, {
        message: "the page has read all that it reads",
        timeout: 30_000,
      })
      .toBe(true);
  return { seen, settled };
}

/** What has the keyboard, by its role and its name: null where nothing on the page has it. */
export async function keyboardOn(page: Page): Promise<string | null> {
  const at = page.locator(":focus");
  if ((await at.count()) === 0) return null;
  return (await at.ariaSnapshot()).split("\n")[0] ?? "";
}

/**
 * The keyboard is on what it is expected on, now that the page has settled, and that is
 * on show: in the window, with nothing over it.
 */
export async function expectKeyboardOn(page: Page, settled: () => Promise<void>, where: Locator) {
  await settled();
  expect(await keyboardOn(page), "the keyboard is lost to the page").not.toBeNull();
  await expect(where).toBeFocused();
  await expect(where).toBeInViewport();
  const covered = await where.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(
      Math.min(box.left + box.width / 2, window.innerWidth - 1),
      box.top + box.height / 2,
    );
    return !node.contains(top);
  });
  expect(covered, "what has the keyboard is beneath something else").toBe(false);
}

/** Hold the page's requests of one method to a path, until they are let go. */
export async function hold(page: Page, method: string, path: string | RegExp): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(path, async (route) => {
    if (route.request().method() === method) await held;
    await route.fallback();
  });
  return letGo;
}

/** What each save of a record sent, as it is sent. */
export function saves(page: Page, path: string): Array<Record<string, unknown>> {
  const sent: Array<Record<string, unknown>> = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname.endsWith(path)) {
      sent.push(request.postDataJSON());
    }
  });
  return sent;
}

/** Every answer of the API comes late, from 150 to 500 ms, as a busy server's. */
export async function late(page: Page): Promise<void> {
  let turn = 0;
  await page.route("**/api/v1/**", async (route) => {
    turn += 1;
    await new Promise((resolve) => setTimeout(resolve, 150 + ((turn * 113) % 351)));
    await route.fallback();
  });
}

/** Press a key on a control, as whoever came to it with the Tab key does. */
export async function press(control: Locator, key = "Enter") {
  await control.focus();
  await control.page().keyboard.press(key);
}
