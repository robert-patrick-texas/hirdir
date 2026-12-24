import { describe, expect, it } from "vitest";
import {
  coveredFrom,
  coveredText,
  coveringToday,
  firstToCall,
  ON_CALL,
  otherSystems,
  SITE_CONTACT,
  vendorsDesk,
  watcherNote,
  watchers,
  withinSite,
  withNumbers,
} from "./itemPage";
import type { PlaceEffective, RoleContacts } from "./places";

type Contact = RoleContacts["contacts"][number];

function contact(name: string, record_status: Contact["record_status"] = "active"): Contact {
  return {
    assignment_hid: `a-${name}`,
    contact_hid: `c-${name}`,
    email: null,
    hid: `a-${name}`,
    name,
    organization: null,
    phone: "+1 555 0100",
    phone2: null,
    priority: 1,
    record_status,
  };
}

function role(value: string, label: string, contacts: Contact[]): RoleContacts {
  return {
    role: value,
    label,
    contacts,
    source: "site",
    source_hid: null,
    source_path: null,
    overrides_hid: null,
    overrides_path: null,
    stopped: false,
  };
}

const NETWATCH = {
  hid: "s1",
  name: "NetWatch",
  short_name: "netwatch",
  kind: "monitoring",
  identifies: "node",
  integration: "registered",
} as const;
const VAULT = { ...NETWATCH, hid: "s2", name: "Config Vault", kind: "config_backup" };

function registration(
  system: typeof NETWATCH | typeof VAULT,
  status: string,
  own_admin_state: string | null = null,
) {
  return {
    hid: `r-${system.hid}`,
    system,
    system_hid: system.hid,
    status,
    external_id: null,
    confirmed_at: null,
    own_admin_state,
  };
}

/** What is in force at a room, whose contacts are of the site unless a role says otherwise. */
function room(...contacts: RoleContacts[]): PlaceEffective {
  return {
    level: "location",
    hid: "l1",
    path: "Central > Site-2 > Room 102",
    contacts,
  } as unknown as PlaceEffective;
}

describe("where an item is within its site", () => {
  it("is the path beneath the site", () => {
    const path = "Americas > Central > Site-2 > Building 1 > Room 102";
    expect(withinSite(path, "Site-2", "Central")).toBe("Building 1 > Room 102");
  });

  it("is not cut at a region of the same name as the site", () => {
    const path = "Site-2 > Central > Site-2 > Room 1";
    expect(withinSite(path, "Site-2", "Central")).toBe("Room 1");
  });

  it("is the whole path where the site is not told", () => {
    expect(withinSite("Americas > Room 1", null, null)).toBe("Americas > Room 1");
    expect(withinSite(null, null, null)).toBe("");
  });
});

describe("whom to call where an item is", () => {
  it("is the first contact in force of the role, and names no role", () => {
    const place = room(role("technical", "Technical", [contact("Dana"), contact("Robin")]));
    expect(firstToCall(place, SITE_CONTACT)).toMatchObject({
      contact: { name: "Dana" },
      otherRole: "",
    });
  });

  it("passes over a retired contact, and names the role it falls back to", () => {
    const place = room(
      role("operational", "Operational", [contact("Sam", "retired")]),
      role("escalation", "Escalation", [contact("Robin")]),
    );
    expect(firstToCall(place, ON_CALL)).toMatchObject({
      contact: { name: "Robin" },
      otherRole: "Escalation",
    });
  });

  it("is nobody where no role has a contact, or nothing was read", () => {
    expect(firstToCall(room(role("technical", "Technical", [])), SITE_CONTACT)).toBeNull();
    expect(firstToCall(undefined, ON_CALL)).toBeNull();
  });

  it("names the place that the contact comes from, the location itself or one above it", () => {
    const technical = role("technical", "Technical", [contact("Dana")]);
    const above = { ...technical, source_hid: "s1", source_path: "Central > Site-2" };
    expect(firstToCall(room(above), SITE_CONTACT)?.from).toEqual({
      level: "site",
      hid: "s1",
      name: "Site-2",
    });
    expect(firstToCall(room({ ...technical, source: "own" }), SITE_CONTACT)?.from).toEqual({
      level: "location",
      hid: "l1",
      name: "Room 102",
    });
  });
});

describe("who watches an item", () => {
  it("is each monitoring system, by its own registration and by its group's", () => {
    const group = { hid: "g1", name: "core", type: "stack" };
    const found = watchers({
      registrations: [registration(NETWATCH, "registered"), registration(VAULT, "registered")],
      group_registrations: [{ ...registration(NETWATCH, "pending"), group }],
    } as unknown as Parameters<typeof watchers>[0]);
    expect(found.map((one) => [one.system.name, one.status, one.group?.name ?? null])).toEqual([
      ["NetWatch", "registered", null],
      ["NetWatch", "pending", "core"],
    ]);
  });

  it("is nobody where the registration is removed", () => {
    expect(
      watchers({
        registrations: [registration(NETWATCH, "removed")],
        group_registrations: [],
      } as unknown as Parameters<typeof watchers>[0]),
    ).toEqual([]);
  });

  it("gives the state that people set there where it is not Active, and the time on record", () => {
    const confirmed_at = "2026-11-02T15:00:00Z";
    const found = watchers({
      registrations: [
        { ...registration(NETWATCH, "registered", "disabled"), confirmed_at },
        registration({ ...NETWATCH, hid: "s3" }, "registered", "enabled"),
        registration({ ...NETWATCH, hid: "s4" }, "registered"),
      ],
      group_registrations: [],
    } as unknown as Parameters<typeof watchers>[0]);
    expect(found.map((one) => [one.ownState, one.confirmedAt])).toEqual([
      ["Disabled", confirmed_at],
      ["", null],
      ["", null],
    ]);
  });

  it("is not said to be nobody without the other systems, registered or linked", () => {
    const item = {
      registrations: [registration(VAULT, "registered"), registration(NETWATCH, "removed")],
      group_registrations: [registration(VAULT, "registered")],
    } as unknown as Parameters<typeof otherSystems>[0];
    const shown = [
      { system: NETWATCH, links: [{ url: "https://netwatch.example.net/1", label: null }] },
      { system: { ...NETWATCH, hid: "s3" }, links: [] },
    ] as unknown as Parameters<typeof otherSystems>[1];
    const names = (systems: ReadonlyArray<{ name: string }>) => systems.map((one) => one.name);
    const found = otherSystems(item, shown);
    expect(names(found.registered)).toEqual(["Config Vault"]);
    expect(names(found.linked)).toEqual(["NetWatch"]);
    expect(otherSystems(item, undefined).linked).toEqual([]);
  });

  it("says of one that has not taken it, or reports it no more, that it is so", () => {
    expect(watcherNote("pending")).toBe("asked, has not taken it");
    expect(watcherNote("not_reported")).toBe("reports it no more");
    expect(watcherNote("registered")).toBe("");
  });
});

describe("the cover of an item", () => {
  it("is said as one phrase", () => {
    expect(coveredText({ covered: true, covered_until: "2027-12-31" })).toBe("until 2027-12-31");
    expect(coveredText({ covered: true, covered_until: null })).toBe("covered, with no end date");
    expect(coveredText({ covered: false, covered_until: null })).toBe("not covered today");
    // The day that cover to come ends is no day that it is covered until.
    expect(coveredText({ covered: false, covered_until: "2028-06-30" }, "2027-02-01")).toBe(
      "not covered today, covered from 2027-02-01",
    );
  });

  it("begins, where it is to come, on the first day after today", () => {
    const row = (effective_starts_on: string | null, in_force = false) => ({
      effective_starts_on,
      in_force,
    });
    const rows = [row("2020-01-01"), row("2027-06-01"), row("2027-02-01"), row(null)];
    expect(coveredFrom(rows, "2026-12-24")).toBe("2027-02-01");
    expect(coveredFrom([row("2020-01-01"), row(null)], "2026-12-24")).toBe("");
    expect(coveredFrom([], "2026-12-24")).toBe("");
  });

  it("names each contract in force once", () => {
    const one = { hid: "k1", number: "CON-1" };
    const row = (contract: { hid: string; number: string }, in_force: boolean) => ({
      contract,
      in_force,
    });
    const found = coveringToday({
      coverage: [row(one, true), row(one, true), row({ hid: "k2", number: "CON-2" }, false)],
    } as unknown as Parameters<typeof coveringToday>[0]);
    expect(found.map((contract) => contract.number)).toEqual(["CON-1"]);
  });

  it("has the desk of its vendor: a contact on record, or else the contract's own text", () => {
    const named = (value: unknown[], text: string | null) =>
      ({
        effective: { support_contacts: { value }, support_contact: { value: text } },
      }) as unknown as Parameters<typeof vendorsDesk>[0];
    const casey = { contact: { name: "Casey", record_status: "active" } };
    expect(vendorsDesk(named([casey], "the desk"))).toMatchObject({
      contact: { name: "Casey" },
      text: "",
    });
    expect(vendorsDesk(named([], "the desk"))).toEqual({ contact: null, text: "the desk" });
    expect(vendorsDesk(null)).toEqual({ contact: null, text: "" });
  });
});

describe("a telephone number within free text", () => {
  const numbers = (text: string) =>
    withNumbers(text)
      .filter((piece) => piece.number)
      .map((piece) => piece.text);

  it("is found, and the words around it stay", () => {
    const text = "Enterprise support desk, +1 555 0100. Quote the contract number.";
    expect(numbers(text)).toEqual(["+1 555 0100"]);
    expect(
      withNumbers(text)
        .map((piece) => piece.text)
        .join(""),
    ).toBe(text);
    expect(numbers("Call 212-555-0100 or (212) 555-0101")).toEqual([
      "212-555-0100",
      "(212) 555-0101",
    ]);
  });

  it("is not a date, a contract's number or an address", () => {
    expect(numbers("since 2026-12-24, CON-2025-0001, 192.0.2.25")).toEqual([]);
  });
});
