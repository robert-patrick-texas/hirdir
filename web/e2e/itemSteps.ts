// The page of an item (P-399): each part of it is a line that opens, and its forms open by a
// button. The scenarios of other subjects read the page with every part open, as `signIn`
// leaves it, and open a form here before they use it. item-page.spec.ts looks at the page as a
// person finds it, with every part closed.

import { expect, type Locator, type Page } from "@playwright/test";

/** The forms of the page, each by its heading. */
export type ItemForm =
  | "Details"
  | "Record the condition"
  | "Record what is seen"
  | "Move to another state"
  | "Change the disposition, Expected online or Watch";

/** The forms that a scenario has opened, by the stay on the page that it opened them in. */
const opened = new WeakMap<Page, Map<string, Set<ItemForm>>>();

/** The forms opened in this stay: a page loaded again, or come to again, begins with none. */
async function openedHere(page: Page): Promise<Set<ItemForm>> {
  const stay = await page.evaluate(
    () => `${performance.timeOrigin} ${window.history.state?.key} ${window.location.pathname}`,
  );
  const stays = opened.get(page) ?? new Map<string, Set<ItemForm>>();
  opened.set(page, stays);
  const forms = stays.get(stay) ?? new Set<ItemForm>();
  stays.set(stay, forms);
  return forms;
}

/**
 * The region of a form of the item on show. The first time in a stay on the page it is opened:
 * the form of details by Edit, any other by the button of its own name in its part. From then
 * on it must be there: a form stays open through a save until a person presses Close, so one
 * that is gone is a fault, and is not opened again here.
 */
export async function openItemForm(page: Page, name: ItemForm): Promise<Locator> {
  const form = page.getByRole("region", { name, exact: true });
  const forms = await openedHere(page);
  if (forms.has(name)) {
    await expect(form, `the form ${name} is open still`).toBeVisible();
    return form;
  }
  if (!(await form.isVisible())) {
    const opens = name === "Details" ? "Edit" : name;
    await page.getByRole("button", { name: opens, exact: true }).click();
  }
  await expect(form).toBeVisible();
  forms.add(name);
  return form;
}

/** The region of the form of details of the item on show, opened as `openItemForm` says. */
export function openDetails(page: Page): Promise<Locator> {
  return openItemForm(page, "Details");
}

/** The part of the page under a heading, with its line. */
export function part(page: Page, name: string): Locator {
  return page.getByRole("region", { name, exact: true });
}

/** Open a part by its line, unless it is open, and answer its region. */
export async function openPart(page: Page, name: string): Promise<Locator> {
  const region = part(page, name);
  const line = region.locator("> details");
  if ((await line.getAttribute("open")) === null) await line.locator("> summary").click();
  await expect(line).toHaveAttribute("open", "");
  return region;
}

/** Whether a part of the page is open. */
export function isOpen(page: Page, name: string): Promise<boolean> {
  return part(page, name)
    .locator("> details")
    .evaluate((line) => (line as HTMLDetailsElement).open);
}

/** One fact at the top of the page of an item, by its name there. */
export function fact(page: Page, of: string): Locator {
  return page.getByTestId("item-facts").locator(`[data-fact="${of}"]`);
}

/** What the line of a part says beside its name. */
export function lineOf(page: Page, name: string): Locator {
  return part(page, name).locator("> details > summary .part-value");
}
