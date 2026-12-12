// What the browser scenarios of external systems share (release 0.9.20, P-341). A
// registered system puts a box on the page of every item and device group of the
// inventory, and a linked one a link on every record of its kinds. So each spec file that
// makes one finds it by its own name, and retires it when it is done.

import { type APIRequestContext, expect } from "@playwright/test";
import { session } from "./referenceSteps";
import type { Account } from "./support";

/** Retire systems through the API, each by its HID or the address of its page. */
export async function retireSystems(
  request: APIRequestContext,
  account: Account,
  systems: readonly string[],
): Promise<void> {
  const headers = await session(request, account);
  for (const system of systems) {
    const hid = system.split("/").at(-1) ?? "";
    const read = await request.get(`./api/v1/external-systems/${hid}`, { headers });
    const { row_version } = (await read.json()) as { row_version: number };
    const answer = await request.post(`./api/v1/external-systems/${hid}/retire`, {
      headers,
      data: { row_version },
    });
    expect(answer.status(), `retire ${system}`).toBe(200);
  }
}
