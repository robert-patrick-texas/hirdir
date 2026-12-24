// The browser scenarios of 0.9.26, P-380 on the circuit page: Retire refuses a circuit
// whose cost side is disconnected on a day still to come, and a retired circuit's cost side
// is not moved to a day to come. The page shows each refusal whole, once, beside the button
// or the field it is for, and the keyboard stays there:
//
//   Retire this circuit is refused at `record_status` for a disconnection to come; the
//   Details of a circuit offer no Retired, so Retire is the one way to it on the page. A
//   retired circuit's disconnection moved to a day to come is refused at its date, and its
//   cost moved to a side disconnected later is refused at `cost_side`. These two reach the
//   page only where somebody else retired the circuit after the page read it: a retired
//   circuit's page has no form for either. So the circuit is retired through the API
//   meanwhile.
//
// The refusals are the server's words of P-380, given by a route of the page in the shape
// the API gives a 422, so that these scenarios read the page alone. The server's own
// refusals are scenario S76 of the acceptance tests.
//
// 0.9.27 (P-384): the server itself now answers such a page with the 409 of a stale page,
// as it looks at the version first. The last three scenarios hold that against the server:
// Details, Retire and Where it counts, each sent from a page that read the circuit before
// somebody else retired it, say that the circuit has changed and offer Reload. Once Reload
// has read it, the page shows the circuit retired, with Bring back.
//
// The file keeps the rules of support.ts. It signs in as an Admin of its own, and its mark
// is in every name it gives a record: the region, the site, the room and the circuits, made
// through the API as that Admin. It changes no setting, no list of choices and no account
// but its own, and reads only its own records.

import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { answer } from "./answers";
import { openDetails } from "./itemSteps";
import { type Headers, make, session } from "./referenceSteps";
import { change } from "./retiredSteps";
import { region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

const id = mark("circuit-retire");

/** A day to come in every time zone: forty days after today by the clock of the world. */
const later = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);

/** The refusal of Retire for a cost side disconnected on a day to come (P-380). */
const NOT_YET = `the circuit is disconnected on ${later}: retire it on that day or after`;
/** The refusal of a retired circuit's disconnection, or cost side, moved to a day to come. */
const RETIRED = "the circuit is retired: bring it back first";

/** As the page writes a refusal: a capital first letter and a full stop. */
function said(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

/** The room the circuits of this file have at their A side, made once. */
let room: string | undefined;

/** A circuit of this file's own, from its room at the A side to a carrier network at the Z side. */
async function newCircuit(
  request: APIRequestContext,
  headers: Headers,
  key: string,
  dates: Record<string, string> = {},
) {
  if (room === undefined) {
    const top = await make(request, headers, "/regions", { name: `Retire ${id}` });
    const site = await make(request, headers, "/sites", {
      name: `Retire ${id}`,
      region_hid: top.hid,
    });
    room = (
      await make(request, headers, "/locations", { name: `Retire ${id}`, site_hid: site.hid })
    ).hid;
  }
  const name = `${id} ${key}`;
  const circuit = await make(request, headers, "/circuits", {
    name,
    a_location_hid: room,
    z_note: "carrier network",
    ...dates,
  });
  return { name, path: `/circuits/${circuit.hid}` };
}

/**
 * The server's refusal of `method` on `path`, a 422 at `field` in the words of P-380, as
 * the API gives it; any other request of the path goes on to the server.
 */
async function refuse(page: Page, method: string, path: string, field: string, words: string) {
  await page.route(`**/api/v1${path}`, (route) =>
    route.request().method() === method
      ? route.fulfill({
          status: 422,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "about:blank",
            title: "Invalid input",
            status: 422,
            detail: words,
            errors: [{ field, message: words }],
          }),
        })
      : route.continue(),
  );
}

async function openCircuit(page: Page, circuit: { name: string; path: string }) {
  const read = answer(page, "GET", circuit.path);
  await page.goto(`.${circuit.path}`);
  await read;
  await expect(page.getByRole("heading", { level: 1, name: circuit.name })).toBeVisible();
}

test("Retire this circuit, refused for a disconnection to come, says so whole beside its button, which keeps the keyboard (P-380)", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const circuit = await newCircuit(request, headers, "not-yet", { a_disconnected_on: later });
  await refuse(page, "POST", `${circuit.path}/retire`, "record_status", NOT_YET);
  await openCircuit(page, circuit);
  const part = region(page, "Retire");
  const retire = part.getByRole("button", { name: "Retire this circuit" });

  // By the keyboard: the button, then Retire in the question it asks.
  await retire.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Retire", exact: true }).focus();
  const refused = answer(page, "POST", `${circuit.path}/retire`);
  await page.keyboard.press("Enter");
  expect((await refused).status()).toBe(422);
  await expect(part.locator(".alert-error")).toHaveText(`Invalid input. ${said(NOT_YET)}`);
  await expect(retire).toBeFocused();
  await expect(page.getByTestId("circuit-status")).toHaveCount(0);
  await expectClean(page, seen, ["422 POST"]);
});

test("a retired circuit's disconnection moved to a day to come, after the page read it, is refused whole at its date, which keeps the keyboard (P-380)", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const circuit = await newCircuit(request, headers, "date");
  await refuse(page, "PATCH", circuit.path, "a_disconnected_on", RETIRED);
  await openCircuit(page, circuit);
  // Somebody else retires it.
  await change(request, headers, "post", `${circuit.path}/retire`);
  const details = await openDetails(page);
  const date = details.getByLabel("A side: disconnected on");
  await date.fill(later);
  const refused = answer(page, "PATCH", circuit.path);
  await date.press("Enter");
  expect((await refused).status()).toBe(422);
  await expect(date).toHaveAttribute("aria-invalid", "true");
  // A field says the server's words as they are, as in every form.
  await expect(date).toHaveAccessibleDescription(new RegExp(`${RETIRED}$`));
  await expect(details.locator(".alert-error")).toHaveText(`Invalid input. ${said(RETIRED)}`);
  await expect(date).toBeFocused();
  await expectClean(page, seen, ["422 PATCH"]);
});

test("a retired circuit's cost moved to a side disconnected later, after the page read it, is refused whole under Where it counts, which keeps the keyboard (P-380)", async ({
  page,
  account,
  request,
}) => {
  const headers = await session(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  const circuit = await newCircuit(request, headers, "side", { z_disconnected_on: later });
  await refuse(page, "PATCH", circuit.path, "cost_side", RETIRED);
  await openCircuit(page, circuit);
  // Somebody else retires it.
  await change(request, headers, "post", `${circuit.path}/retire`);
  const part = region(page, "Where it counts");
  const counts = part.getByRole("button", { name: "Count it at the Z side" });
  await counts.focus();
  const refused = answer(page, "PATCH", circuit.path);
  await page.keyboard.press("Enter");
  expect((await refused).status()).toBe(422);
  await expect(part.locator(".alert-error")).toHaveText(`Invalid input. ${said(RETIRED)}`);
  // The button is disabled while the change is sent: the keyboard waits at its foot.
  await expect(part.getByTestId("switch-side")).toBeFocused();
  await expect(page.getByTestId("counts-at")).toHaveAttribute("data-side", "a");
  await expectClean(page, seen, ["422 PATCH"]);
});

/** What a form says of a save refused as stale (P-374 (1)). */
const STALE = "Record changed. Not saved: someone else changed it first. Reload, then try again.";

for (const form of ["Details", "Retire", "Where it counts"] as const) {
  test(`${form}, sent from a page that read the circuit before somebody else retired it, offers Reload, and the page then shows it retired (P-384)`, async ({
    page,
    account,
    request,
  }) => {
    const headers = await session(request, account);
    const seen = await watch(page.context());
    await signIn(page, account);
    // Its Z side is disconnected on a day to come, which does not hold back Retire.
    const key = `stale-${form.toLowerCase().replaceAll(" ", "-")}`;
    const circuit = await newCircuit(request, headers, key, { z_disconnected_on: later });
    await openCircuit(page, circuit);
    // Somebody else retires it.
    await change(request, headers, "post", `${circuit.path}/retire`);
    const part = form === "Details" ? await openDetails(page) : region(page, form);
    const method = form === "Retire" ? "POST" : "PATCH";
    const sent = answer(page, method, form === "Retire" ? `${circuit.path}/retire` : circuit.path);
    if (form === "Details") {
      const date = part.getByLabel("A side: disconnected on");
      await date.fill(later);
      await date.press("Enter");
    } else if (form === "Retire") {
      await part.getByRole("button", { name: "Retire this circuit" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Retire", exact: true }).click();
    } else {
      await part.getByRole("button", { name: "Count it at the Z side" }).click();
    }
    expect((await sent).status()).toBe(409);
    await expect(part.locator(".alert-warn > p").first()).toHaveText(STALE);

    const reread = answer(page, "GET", circuit.path);
    await part.getByRole("button", { name: "Reload" }).click();
    expect((await reread).status()).toBe(200);
    await expect(page.getByTestId("circuit-status")).toHaveText("Retired");
    await expect(region(page, "Retired").getByRole("button", { name: "Bring back" })).toBeVisible();
    await expect(page.locator(".alert-warn")).toHaveCount(0);
    await expectClean(page, seen, [`409 ${method}`]);
  });
}
