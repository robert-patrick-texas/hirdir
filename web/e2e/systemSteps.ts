// What the browser scenarios of external systems share (release 0.9.20, P-341). A
// registered system puts a box on the page of every item and device group of the
// inventory, and a linked one a link on every record of its kinds. So each spec file that
// makes one finds it by its own name, and retires it when it is done.

import { type APIRequestContext, expect } from "@playwright/test";
import { type Headers, session } from "./referenceSteps";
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

/**
 * A file that a system sends of what it has, applied through the API: `file` names it, and each
 * row gives the HID of a record, the system's ID for it, what was seen, and the state that
 * people set there.
 */
export async function report(
  request: APIRequestContext,
  headers: Headers,
  entity: "items" | "device_groups",
  system: string,
  file: string,
  rows: string[],
): Promise<void> {
  const query = new URLSearchParams({ entity, mode: "update", system, file_name: file });
  const previewed = await request.post(`./api/v1/imports/preview?${query.toString()}`, {
    headers: { ...headers, "Content-Type": "text/csv" },
    data: Buffer.from(
      `${["hid,external_id,observed_status,own_admin_state", ...rows].join("\n")}\n`,
      "utf8",
    ),
  });
  expect(previewed.status(), await previewed.text()).toBe(201);
  const { job } = (await previewed.json()) as { job: { hid: string; rejected: number } };
  expect(job.rejected, await previewed.text()).toBe(0);
  const applied = await request.post(`./api/v1/imports/${job.hid}/apply`, { headers });
  expect(applied.status(), await applied.text()).toBeLessThan(300);
  await expect
    .poll(async () => {
      const now = await request.get(`./api/v1/imports/${job.hid}`, { headers });
      return ((await now.json()) as { status: string }).status;
    })
    .toBe("applied");
}
