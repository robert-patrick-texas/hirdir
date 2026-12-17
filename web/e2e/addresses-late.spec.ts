// The addresses on a record's page while the server is slow (0.9.25). Add an address is
// offered once the page has read the addresses. Before that, the form knew of no primary
// address, so a new address was offered, and sent, as the primary of its family, and took
// the mark off the one that had it. The package's browser pass saw this once in S23.
//
// The file keeps the rules of support.ts: it signs in as an Admin of its own, and its mark
// is in the name of every record it makes.

import { expect } from "@playwright/test";
import { make, session } from "./referenceSteps";
import { hold } from "./slow";
import { openItem, region } from "./structure";
import { expectClean, mark, signIn, test, watch } from "./support";

const suffix = mark("addresses-late");

test("Add an address waits until the addresses are read, so a new one is not made the primary of its family by mistake", async ({
  page,
  request,
  account,
}) => {
  const seen = await watch(page.context());
  const headers = await session(request, account);
  const hostname = `addresses-late-${suffix}`;
  const item = await make(request, headers, "/items", { hostname, lifecycle_state: "Delivered" });
  await make(request, headers, "/addresses", {
    item_hid: item.hid,
    address: "2001:db8:a1::10",
    role: "management",
    is_primary: true,
  });
  await signIn(page, account);
  const release = await hold(page, "GET", /\/api\/v1\/addresses\?/);
  await openItem(page, hostname);
  const addresses = region(page, "Addresses");
  // While the addresses are being read, nothing is offered to add.
  await expect(addresses.getByRole("button", { name: "Add an address" })).toHaveCount(0);
  release();
  await expect(addresses.getByTestId("addresses")).toContainText("2001:db8:a1::10");
  await addresses.getByRole("button", { name: "Add an address" }).click();
  const form = region(page, "New address");
  await form.getByLabel("Address (required)").fill("2001:db8:a1::20");
  // The record has a primary IPv6 management address: the new one is not offered as one.
  await expect(form.getByLabel("The primary IPv6 management address")).not.toBeChecked();
  await expectClean(page, seen);
});
