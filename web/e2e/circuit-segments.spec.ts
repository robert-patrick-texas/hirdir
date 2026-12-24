// The browser scenario of the segments of a circuit and the interfaces it lands on, of
// 0.9.20 (P-330, P-331, P-347, P-351, scenario S71 in the web page):
//
//   A circuit has a last mile by one local carrier at both ends, each with its ID, and a
//   cross-connect by a data center at the Z side: the carrier that has a segment already is
//   offered again, and a new segment is the primary carrier's unless another is chosen. A
//   twin, alike in carrier, role and side, with no ID is refused under Carrier circuit ID,
//   which takes the focus; given one it is recorded, and removed. Two routers are connected,
//   each on its side, one with its interface and one without, which is then given in the
//   form beneath its row; the page of each router shows the circuit with its side and its
//   interface. The interface given again in another spelling, in a file, changes nothing.
//   What is typed into a device's form stays when the device is moved to the other side.
//   Refused when somebody else changed it meanwhile, Reload drops it. A priority that is no whole
//   number is said so as Save is pressed, and a blank one is refused. The filter box of the
//   list of circuits finds a circuit by the ID of a segment.
//   After each change the focus is where the next one begins: a form closed gives it back
//   to the button that opened it, and a row removed to the heading of its part. A View-only
//   person reads all of it and has no control.
//
// It keeps to the rules of support.ts: an account of its own and a View-only one, names of
// its own, and nothing changed that another file reads.

import { expect, type Locator, type Page } from "@playwright/test";
import { queried } from "./answers";
import { openCircuitForm } from "./itemSteps";
import { make, session } from "./referenceSteps";
import { count, openItem, region } from "./structure";
import { createAccount, expectClean, mark, signIn, test, watch } from "./support";

test.describe.configure({ mode: "serial" });

const suffix = mark("circuit-segments");
const telecom = `Example Telecom ${suffix}`;
const local = `Example Local Exchange ${suffix}`;
const center = `Example Data Center ${suffix}`;
const link = `East to West ${suffix}`;
const east = `${suffix}-rtr-east`;
const west = `${suffix}-rtr-west`;
const lecA = `LEC-${suffix}-A`;
const lecZ = `LEC-${suffix}-Z`;
const cross = `XC-${suffix}-1`;

const made = { circuit: "" };

/** A segment as the page names it, by its carrier, its role, its side and its ID. */
const lastMile = (side: "A" | "Z", id: string) => `${local}, Last mile, ${side} side, ${id}`;
const crossed = `${center}, Cross-connect provider, Z side, ${cross}`;

function segments(page: Page): Locator {
  return page.getByTestId("segments");
}

/** Open the form that adds a segment, which has the focus in its first field. */
async function adding(page: Page): Promise<Locator> {
  await segments(page).getByRole("button", { name: "Add a segment" }).click();
  const form = region(page, "Add a segment");
  await expect(form.getByLabel("Carrier (required)")).toBeFocused();
  return form;
}

/** Add a segment, and see the focus back on the button that adds the next one. */
async function add(page: Page, carrier: string, role: string, side: string, id: string) {
  const form = await adding(page);
  await form.getByLabel("Carrier (required)").selectOption({ label: carrier });
  await form.getByLabel("Role (required)").selectOption({ label: role });
  await form.getByLabel("Side", { exact: true }).selectOption({ label: side });
  await form.getByLabel("Carrier circuit ID").fill(id);
  await form.getByRole("button", { name: "Add the segment" }).click();
  await expect(page.getByText(`Segment ${carrier}, ${role}, ${side}, ${id} added.`)).toBeVisible();
  await expect(segments(page).getByRole("button", { name: "Add a segment" })).toBeFocused();
}

test("S71: one carrier has the last mile at both ends, and a twin with no ID is refused", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const carrier = await make(request, headers, "/vendors", { name: telecom });
  for (const name of [local, center]) await make(request, headers, "/vendors", { name });
  for (const hostname of [east, west]) await make(request, headers, "/items", { hostname });
  const { hid: region_hid } = await make(request, headers, "/regions", {
    name: `Segments Region ${suffix}`,
  });
  const { hid: site_hid } = await make(request, headers, "/sites", {
    name: `Segments Site ${suffix}`,
    region_hid,
  });
  const room = await make(request, headers, "/locations", { name: `East ${suffix}`, site_hid });
  const circuit = await make(request, headers, "/circuits", {
    name: link,
    carrier_hid: carrier.hid,
    carrier_circuit_id: `EXT-${suffix}`,
    port_mbps: "1000",
    a_location_hid: room.hid,
    z_note: "the west room",
  });
  made.circuit = `./circuits/${circuit.hid}`;
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(made.circuit);
  await expect(page.getByTestId("speed")).toContainText(
    "Down is what each end receives, up what it sends.",
  );

  // Its carrier is the circuit's primary one until another is chosen.
  const form = await adding(page);
  const chosen = form.getByLabel("Carrier (required)");
  await expect(chosen.locator("option:checked")).toHaveText(`${telecom} (primary)`);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(segments(page).getByRole("button", { name: "Add a segment" })).toBeFocused();

  // The local carrier at the A side, and once more at the Z side; then the data center.
  await add(page, local, "Last mile", "A side", lecA);
  await add(page, local, "Last mile", "Z side", lecZ);
  await add(page, center, "Cross-connect provider", "Z side", cross);
  await expect(segments(page).locator("tr[data-segment]")).toHaveCount(3);

  // A twin with no ID is refused, at the field that tells the two apart.
  const twin = await adding(page);
  await twin.getByLabel("Carrier (required)").selectOption({ label: center });
  await twin.getByLabel("Role (required)").selectOption({ label: "Cross-connect provider" });
  await twin.getByLabel("Side", { exact: true }).selectOption({ label: "Z side" });
  await twin.getByRole("button", { name: "Add the segment" }).click();
  const id = twin.getByLabel("Carrier circuit ID");
  await expect(id).toHaveAttribute("aria-invalid", "true");
  await expect(id).toBeFocused();
  await expect(
    twin.getByText("give the ID that tells this segment from the other", { exact: false }),
  ).toBeVisible();
  // With an ID of its own it is another segment; recorded by mistake, it is removed.
  await id.fill(`${cross}-B`);
  await twin.getByRole("button", { name: "Add the segment" }).click();
  await expect(page.getByText(`Segment ${crossed}-B added.`)).toBeVisible();
  await expect(segments(page).locator("tr[data-segment]")).toHaveCount(4);
  await segments(page)
    .getByRole("button", { name: `Remove the segment ${crossed}-B`, exact: true })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove the segment" }).click();
  await expect(page.getByText(`Segment ${crossed}-B removed.`)).toBeVisible();
  await expect(segments(page).locator("tr[data-segment]")).toHaveCount(3);
  await expect(segments(page).getByRole("heading", { name: "Segments" })).toBeFocused();

  // A segment is changed in the form beneath its row: one that is at neither side.
  const change = (name: string) =>
    segments(page).getByRole("button", { name: `Change the segment ${name}`, exact: true });
  await change(crossed).click();
  const changed = region(page, `Change the segment ${crossed}`);
  await expect(changed.getByLabel("Carrier (required)")).toBeFocused();
  await changed.getByLabel("Side", { exact: true }).selectOption({ label: "Neither" });
  await changed.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Segment saved.")).toBeVisible();
  const aside = `${center}, Cross-connect provider, ${cross}`;
  await expect(change(aside)).toBeFocused();
  await change(aside).press("Enter");
  const back = region(page, `Change the segment ${aside}`);
  await back.getByLabel("Side", { exact: true }).selectOption({ label: "Z side" });
  await back.getByRole("button", { name: "Save" }).click();
  await expect(change(crossed)).toBeFocused();

  // A priority that is no whole number: Save can be pressed, and says what is wrong.
  await change(crossed).click();
  const order = region(page, `Change the segment ${crossed}`);
  const save = order.getByRole("button", { name: "Save" });
  const undo = order.getByRole("button", { name: "Undo changes" });
  const priority = order.getByLabel("Priority");
  await expect(save).toBeDisabled();
  for (const typed of ["abc", "1.5", "-1"]) {
    await priority.fill(typed);
    await save.click();
    await expect(order.getByText("A whole number.")).toBeVisible();
    await expect(priority).toBeFocused();
    await undo.click();
    await expect(priority).toHaveValue("3");
    await expect(priority).not.toHaveAttribute("aria-invalid", "true");
    await expect(save).toBeDisabled();
  }
  // A blank one is refused at the field, and the segment keeps its place. 0.9.27: in the
  // page, before anything is sent, as a field marked required is (P-383 (1)).
  await priority.fill("");
  await save.click();
  await expect(order.getByText("Required.")).toBeVisible();
  await expect(priority).toHaveAttribute("aria-invalid", "true");
  // Close asks first, as something typed is not saved (P-402).
  await order.getByRole("button", { name: "Close" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close without saving" }).click();
  await expect(order).toHaveCount(0);

  // The filter box of the list finds the circuit by a segment's ID, as a search does.
  await page.goto("./circuits");
  await page.getByLabel("Filter", { exact: true }).fill(lecZ);
  const found = queried(page, "/circuits/query", lecZ);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await found;
  await expect(page.getByTestId("grid-total")).toHaveText("1 circuit");
  await expect(page.getByTestId("grid-circuits").getByRole("link", { name: link })).toBeVisible();

  await expectClean(page, seen, ["409 POST"]);
});

test("S71: each device has the interface the circuit lands on, whichever way it is spelled", async ({
  page,
  account,
  request,
}) => {
  test.setTimeout(180_000);
  const headers = await session(request, account);
  const seen = await watch(page.context());
  await signIn(page, account);
  await page.goto(made.circuit);

  // Two routers, each on its side: the interface of one is known, the other's is not yet.
  const connect = await openCircuitForm(page, "Connect devices");
  for (const [side, hostname] of [
    ["a", east],
    ["z", west],
  ] as const) {
    await connect.getByLabel("Side of what is chosen next").selectOption(side);
    await connect.getByLabel("Add an item").fill(hostname);
    await connect
      .getByRole("list", { name: "Items that match" })
      .getByRole("button", { name: new RegExp(`^${hostname}`) })
      .click();
  }
  await connect.getByLabel(`Interface of ${east}`).fill("Gi0/0/1");
  await connect.getByRole("button", { name: "Connect 2 devices" }).click();
  await expect(page.getByText(`2 devices are now connected to ${link}.`)).toBeVisible();
  const devices = page.getByTestId("devices");
  await expect(devices.getByRole("heading", { name: "Devices", exact: true })).toBeFocused();
  const interfaceOf = (hostname: string) =>
    devices.locator(`tr[data-device="${hostname}"]`).getByTestId("device-interface");
  await expect(interfaceOf(east)).toHaveText("Gi0/0/1");
  await expect(interfaceOf(west)).toHaveText("—");

  // The other's is given in the form beneath its row, and stays as it is typed.
  const change = devices.getByRole("button", { name: `Change the connection of ${west}` });
  await change.click();
  const form = region(page, `The connection of ${west}`);
  await expect(form.getByLabel("Interface")).toBeFocused();
  await form.getByLabel("Interface").fill("TenGigabitEthernet1/1/1");
  await form.getByLabel("Notes").fill("Patched through the west room");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Connection of ${west} saved.`)).toBeVisible();
  await expect(interfaceOf(west)).toHaveText("TenGigabitEthernet1/1/1");
  await expect(change).toBeFocused();

  // Moved to the other side and back, the button that moves it keeps the focus.
  const mover = devices
    .locator(`tr[data-device="${west}"]`)
    .getByRole("button", { name: /^To the [AZ] side$/ });
  for (const side of ["A side", "Z side"]) {
    await mover.press("Enter");
    await expect(page.getByText(`${west} is now on the ${side} of ${link}.`)).toBeVisible();
    await expect(mover).toBeFocused();
  }

  // Moved while its form is open, what was typed there stays, and is saved.
  await change.click();
  await form.getByLabel("Interface").fill("Te1/1/2");
  await mover.click();
  await expect(page.getByText(`${west} is now on the A side of ${link}.`)).toBeVisible();
  await expect(form.getByLabel("Interface")).toHaveValue("Te1/1/2");
  // Somebody else changed the notes meanwhile: refused as stale, it is read again, the word
  // to reload it goes, and Reload drops what was typed, which is typed again.
  const at = `./api/v1/circuits/${made.circuit.split("/").at(-1)}`;
  const circuit = (await (await request.get(at, { headers })).json()) as {
    devices: Array<{ hid: string; name: string; row_version: number }>;
  };
  const held = circuit.devices.find((device) => device.name === west);
  const theirs = await request.patch(`${at}/devices/${held?.hid}`, {
    headers,
    data: { row_version: held?.row_version, notes: "Patched again" },
  });
  expect(theirs.status()).toBe(200);
  await form.getByRole("button", { name: "Save" }).click();
  const stale = form.getByText("Record changed.");
  await expect(stale).toBeVisible();
  await form.getByRole("button", { name: "Reload" }).click();
  await expect(form.getByLabel("Notes")).toHaveValue("Patched again");
  await expect(stale).toHaveCount(0);
  await expect(form.getByLabel("Interface")).toHaveValue("TenGigabitEthernet1/1/1");
  await form.getByLabel("Interface").fill("Te1/1/2");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Connection of ${west} saved.`)).toBeVisible();
  await expect(interfaceOf(west)).toHaveText("Te1/1/2");
  await mover.click();
  await expect(page.getByText(`${west} is now on the Z side of ${link}.`)).toBeVisible();

  // Another spelling of the same port, in a file, changes nothing.
  await page.goto("./import");
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: `circuit-devices-${suffix}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      `circuit,item,side,interface\n${link},${east},a,GigabitEthernet0/0/1\n`,
      "utf8",
    ),
  });
  await page
    .getByRole("combobox", { name: "Records", exact: true })
    .selectOption("circuit_devices");
  await page.getByLabel("Mode").selectOption("upsert");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByTestId("import-job")).toHaveAttribute("data-status", "previewed", {
    timeout: 20_000,
  });
  await expect(count(page, "unchanged")).toHaveText("1");
  await expect(count(page, "rejected")).toHaveText("0");

  // Each router shows the circuit, with its side and its interface.
  for (const [hostname, side, name] of [
    [east, "A side", "Gi0/0/1"],
    [west, "Z side", "Te1/1/2"],
  ] as const) {
    await openItem(page, hostname);
    const row = page.getByTestId("connected-circuits").locator(`tr[data-circuit="${link}"]`);
    await expect(row.getByTestId("circuit-side")).toHaveText(side);
    await expect(row.getByTestId("circuit-interface")).toHaveText(name);
  }

  await expectClean(page, seen, ["409 PATCH"]);
});

test("S71: a View-only person reads the segments and the interfaces, and changes nothing", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const viewer = await createAccount(request, `e2e-${suffix}-viewer`, "viewer");
  const seen = await watch(page.context());
  await signIn(page, viewer);
  await page.goto(made.circuit);
  for (const name of [lastMile("A", lecA), lastMile("Z", lecZ), crossed]) {
    await expect(segments(page).locator(`tr[data-segment="${name}"]`)).toBeVisible();
  }
  await expect(page.getByTestId("devices")).toContainText("Te1/1/2");
  // The headers sort, for everybody: no other button is in either part.
  for (const part of ["segments", "devices"]) {
    await expect(page.getByTestId(part).locator("button:not(.sort-header)")).toHaveCount(0);
  }
  await expectClean(page, seen);
});
