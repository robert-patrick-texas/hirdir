import { describe, expect, it } from "vitest";
import {
  coveredText,
  coveringToday,
  firstToCall,
  ON_CALL,
  SITE_CONTACT,
  vendorsDesk,
  watcherNote,
  watchers,
  withinSite,
  withNumbers,
} from "./itemPage";
import type { RoleContacts } from "./places";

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

function registration(system: typeof NETWATCH | typeof VAULT, status: string) {
  return {
    hid: `r-${system.hid}`,
    system,
    system_hid: system.hid,
    status,
    external_id: null,
    confirmed_at: null,
    own_admin_state: null,
  };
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

describe("whom to call at the site", () => {
  it("is the first contact in force of the role, and names no role", () => {
    const contacts = [role("technical", "Technical", [contact("Dana"), contact("Robin")])];
    expect(firstToCall(contacts, SITE_CONTACT)).toMatchObject({
      contact: { name: "Dana" },
      otherRole: "",
    });
  });

  it("passes over a retired contact, and names the role it falls back to", () => {
    const contacts = [
      role("operational", "Operational", [contact("Sam", "retired")]),
      role("escalation", "Escalation", [contact("Robin")]),
    ];
    expect(firstToCall(contacts, ON_CALL)).toMatchObject({
      contact: { name: "Robin" },
      otherRole: "Escalation",
    });
  });

  it("is nobody where no role has a contact, or nothing was read", () => {
    expect(firstToCall([role("technical", "Technical", [])], SITE_CONTACT)).toBeNull();
    expect(firstToCall(undefined, ON_CALL)).toBeNull();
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
