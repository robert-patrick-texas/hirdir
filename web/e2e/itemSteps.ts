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

/** Those of the page of a circuit. */
export type CircuitForm = "Details" | "Add a cost line" | "Connect devices" | "Name a contact";

/**
 * Open a form of the item on show, unless it is open, and answer its region: the form of
 * details by Edit, any other by the button of its own name in its part.
 */
export function openItemForm(page: Page, name: ItemForm): Promise<Locator> {
  return openForm(page, name);
}

/** The same for the page of a circuit (P-402), which has its forms in the same way. */
export function openCircuitForm(page: Page, name: CircuitForm): Promise<Locator> {
  return openForm(page, name);
}

async function openForm(page: Page, name: string): Promise<Locator> {
  const form = page.getByRole("region", { name, exact: true });
  if (!(await form.isVisible())) {
    const opens = name === "Details" ? "Edit" : name;
    await page.getByRole("button", { name: opens, exact: true }).click();
  }
  await expect(form).toBeVisible();
  return form;
}

/** Open the form of details of the item or the circuit on show, unless it is open. */
export function openDetails(page: Page): Promise<Locator> {
  return openItemForm(page, "Details");
}

/**
 * The form of details of the record at an address: opened first on the page of an item or of a
 * circuit, and always there on the page of any other record.
 */
export function detailsAt(page: Page, address: string): Promise<Locator> {
  return /(^|\/)(items|circuits)\//.test(address)
    ? openDetails(page)
    : Promise.resolve(part(page, "Details"));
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
