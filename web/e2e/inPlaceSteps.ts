// What the scenarios of a value changed where it stands share (P-401): a room with notes and a
// kind, and the finders of its values among the facts of its page.

import type { APIRequestContext, Page } from "@playwright/test";
import { type Headers, make } from "./referenceSteps";

export interface Room {
  hid: string;
  row_version: number;
  kind: string | null;
  notes: string | null;
}

/** Make a room of the scenario named by its mark. */
export async function room(
  request: APIRequestContext,
  headers: Headers,
  id: string,
): Promise<string> {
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
export function facts(page: Page) {
  const part = page.getByTestId("place-facts");
  const at = (label: string) => ({
    value: part.getByTestId(`in-place-${label.toLowerCase()}`),
    open: part.getByRole("button", { name: new RegExp(`^Change ${label} of Room`) }),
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
