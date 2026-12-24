import { describe, expect, it } from "vitest";
import type { Schemas } from "../api/client";
import {
  contactRows,
  costText,
  countsText,
  datesText,
  devicesAt,
  devicesText,
  retiredDesk,
  retiredSideContact,
  roomOf,
  segmentsText,
  sideContact,
  supportDesk,
} from "./circuitPage";
import type { Circuit } from "./circuits";
import { nameOf, type PlaceEffective } from "./places";

type Named = Schemas["NamedContact"];

function named(name: string, more: Partial<Schemas["ContactRef"]> = {}, role = "x"): Named {
  const contact = {
    hid: `hid-${name}`,
    name,
    organization: null,
    email: null,
    phone: null,
    phone2: null,
    record_status: "active" as const,
    ...more,
  };
  return { hid: `naming-${name}`, contact, contact_hid: contact.hid, priority: 1, role };
}

const none = { value: null, source: "none", source_hid: null } as Schemas["EffectiveValue"];
const at: Schemas["CircuitSide"] = {
  location_hid: "room",
  name: "Room 102",
  path: "Americas > Central > Site-2 > Building 1 > Room 102",
  record_status: "active",
  region_hid: "region",
  site_hid: "site",
  site_path: "Americas > Central > Site-2",
};

function circuit(more: object = {}, effective: object = {}): Circuit {
  return {
    a_side: at,
    a_note: null,
    z_side: null,
    z_note: "carrier network",
    z_group: null,
    cost_side: "a",
    carrier: { hid: "telecom", name: "Example Telecom" },
    contacts: [],
    devices: [],
    carriers: [],
    a_installed_on: null,
    a_activated_on: null,
    a_disconnected_on: null,
    effective: {
      z_installed_on: none,
      z_activated_on: none,
      z_disconnected_on: none,
      ...effective,
    },
    ...more,
  } as unknown as Circuit;
}

describe("whom to call", () => {
  it("is the first support contact with a number, and never a retired one", () => {
    const value = [
      named("Gone", { phone: "+1 555 0100", record_status: "retired" }),
      named("Mail alone", { email: "desk@example.org" }),
      named("Desk", { phone2: "+1 555 0161" }),
    ];
    const contacts = { value, source: "vendor", source_hid: "telecom" };
    expect(supportDesk(circuit({}, { support_contacts: contacts }))?.name).toBe("Desk");
    expect(
      supportDesk(circuit({}, { support_contacts: { ...contacts, value: value.slice(0, 2) } }))
        ?.name,
    ).toBe("Mail alone");
    expect(supportDesk(circuit())).toBeNull();
  });

  const role = (name: string, value: Named[], source = "site", source_hid = "site") => ({
    role: name,
    source,
    source_hid,
    value,
  });
  const shipping = role("shipping", [named("Dock", { phone: "+1 555 0110" })]);
  const technical = role("technical", [named("Dana", { phone: "+1 555 0100" })]);
  const side = (...a: object[]) => circuit({}, { site_contacts: { a, z: [] } });

  it("at a side is the technical contact before the others, where it has a number", () => {
    const silent = role("technical", [named("Dana", { email: "dana@example.net" })]);
    expect(sideContact(side(shipping, technical), "a", [])?.contact.name).toBe("Dana");
    expect(sideContact(side(shipping, silent), "a", [])).toMatchObject({
      role: "shipping",
      contact: { name: "Dock" },
    });
    expect(sideContact(side(silent), "a", [])?.contact.name).toBe("Dana");
    expect(sideContact(side(shipping), "z", [])).toBeNull();
  });

  it("at a side is of the nearest place that has a number, whatever the role", () => {
    const quiet = (name: string) => named(name, { email: "x@example.net" });
    const tech = role("technical", [named("Region tech", { phone: "1" })], "region", "region");
    const ops = role("operational", [named("Site ops", { phone: "2" })]);
    const hall = role("shipping", [quiet("Hall dock")], "location", "room");
    const own = role("escalation", [named("Own", { phone: "3" })], "own", "circuit");
    const who = (...all: object[]) => sideContact(side(...all), "a", [])?.contact.name;
    expect(who(tech, ops)).toBe("Site ops");
    // One with no number does not hold back a number further up, until there is none at all.
    expect(who(tech, ops, hall)).toBe("Site ops");
    expect(who(hall, role("technical", [quiet("Far")], "region", "region"))).toBe("Hall dock");
    expect(who(tech, ops, own)).toBe("Own");
    // Of one place, the role decides.
    expect(who(role("shipping", [named("Dock", { phone: "4" })]), ops)).toBe("Site ops");
  });

  it("is said to be retired where every one on record is", () => {
    const old = named("Old desk", { phone: "1", record_status: "retired" });
    const desk = (...value: Named[]) =>
      circuit({}, { support_contacts: { value, source: "own", source_hid: null } });
    expect(supportDesk(desk(old))).toBeNull();
    expect(retiredDesk(desk(old))?.name).toBe("Old desk");
    expect(retiredDesk(desk(old, named("Desk")))).toBeNull();
    expect(retiredDesk(circuit())).toBeNull();
    expect(retiredSideContact(side(role("technical", [old])), "a")?.name).toBe("Old desk");
    expect(retiredSideContact(side(role("technical", [old]), shipping), "a")).toBeNull();
  });

  it("at a side says which place the contact comes from, and none for one named here", () => {
    const from = (source: string, hid: string, place?: object) =>
      sideContact(
        side(role("technical", [named("Dana", { phone: "+1 555 0100" })], source, hid)),
        "a",
        [],
        place as PlaceEffective | undefined,
      )?.from;
    expect(from("site", "site")).toEqual({ level: "site", hid: "site", name: "Site-2" });
    expect(from("region", "region")).toEqual({ level: "region", hid: "region", name: "Central" });
    expect(from("location", "room")).toMatchObject({ name: "Room 102" });
    expect(from("own", "circuit")).toBeNull();
    // A place further up has its name from what the location has in force, once that is read.
    expect(from("region", "top")).toEqual({ level: "region", hid: "top", name: "" });
    const read = { contacts: [{ source_hid: "top", source_path: "Americas" }] };
    expect(from("region", "top", read)).toMatchObject({ name: "Americas" });
  });
});

describe("the one table of contacts", () => {
  it("has the desk first, then the account team and each side, each with its source", () => {
    const own = { ...named("Kai"), side: "a", role: "technical", row_version: 3 };
    const rows = contactRows(
      circuit(
        { contacts: [own] },
        {
          account_managers: { value: [named("Morgan")], source: "vendor", source_hid: "telecom" },
          support_contacts: { value: [named("Desk")], source: "vendor", source_hid: "telecom" },
          site_contacts: {
            a: [
              { role: "technical", source: "own", source_hid: "circuit", value: [named("Kai")] },
              { role: "shipping", source: "site", source_hid: "site", value: [named("Dock")] },
            ],
            z: [],
          },
        },
      ),
      [],
    );
    expect(rows.map((row) => [row.side, row.naming.contact.name, row.from, row.fromPath])).toEqual([
      [null, "Desk", "From the carrier Example Telecom", "/vendors/telecom"],
      [null, "Morgan", "From the carrier Example Telecom", "/vendors/telecom"],
      ["a", "Kai", "Named here", null],
      ["a", "Dock", "From its site, Americas > Central > Site-2", expect.stringContaining("site")],
    ]);
    // Only the one that the circuit names is changed here.
    expect(rows.map((row) => row.own?.row_version)).toEqual([undefined, undefined, 3, undefined]);
  });

  it("lists those that the circuit names in the order that they have, with their numbers", () => {
    const own = (name: string, priority: number) => ({
      ...named(name),
      side: null,
      role: "support_contact",
      row_version: 1,
      priority,
    });
    // As a move leaves them at once: what is in force is read again a moment later.
    const rows = contactRows(
      circuit(
        { contacts: [own("Bo", 1), own("Ada", 2)] },
        {
          support_contacts: {
            value: [named("Ada"), named("Bo")],
            source: "own",
            source_hid: "circuit",
          },
        },
      ),
      [],
    );
    expect(rows.map(({ naming }) => [naming.contact.name, naming.priority])).toEqual([
      ["Bo", 1],
      ["Ada", 2],
    ]);
  });

  it("lists one that the circuit names also where it is not in force", () => {
    const own = { ...named("Kai"), side: null, role: "support_contact", row_version: 1 };
    const rows = contactRows(circuit({ contacts: [own] }), []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "own", from: "Named here", own: { row_version: 1 } });
  });
});

describe("where a side is", () => {
  it("is the site by its name, and the room within the site", () => {
    expect(nameOf(at.site_path)).toBe("Site-2");
    expect(roomOf(at)).toBe("Building 1 > Room 102");
    expect(roomOf({ path: "East > Site-1 > Comms Room", site_path: "East > Site-1" })).toBe(
      "Comms Room",
    );
  });
});

describe("what a part says while it is closed", () => {
  const device = (name: string, side: "a" | "z", record_status = "active") => ({
    name,
    side,
    record_status,
  });

  it("of devices: how many, at which side, a retired one last", () => {
    expect(devicesText([])).toBe("none");
    expect(devicesText([{ side: "a" }, { side: "a" }])).toBe("2 at the A side");
    expect(devicesText([{ side: "a" }, { side: "z" }, { side: "z" }])).toBe(
      "3: 1 at the A side, 2 at the Z side",
    );
    const devices = [device("old", "a", "retired"), device("new", "a"), device("far", "z")];
    expect(devicesAt(circuit({ devices }), "a").map(({ name }) => name)).toEqual(["new", "old"]);
  });

  it("of segments: how many and whose, or that the carrier has it all", () => {
    expect(segmentsText(circuit())).toBe("none: Example Telecom carries it from end to end");
    expect(segmentsText(circuit({ carrier: null }))).toBe("none");
    const carriers = [{ vendor: "LEC" }, { vendor: "LEC" }, { vendor: "Colo" }];
    expect(segmentsText(circuit({ carriers }))).toBe("3: LEC, Colo");
  });

  it("of the dates: the last that happened, once where both sides are alike", () => {
    const now = "2026-12-24";
    expect(datesText(circuit(), now)).toBe("no date");
    const day = (value: string, source = "a_side") => ({ ...none, value, source });
    const a = { a_activated_on: "2025-08-18" };
    expect(datesText(circuit(a, { z_activated_on: day("2025-08-18") }), now)).toBe(
      "activated 2025-08-18",
    );
    expect(datesText(circuit(a, { z_disconnected_on: day("2026-01-31", "own") }), now)).toBe(
      "A side activated 2025-08-18, Z side disconnected 2026-01-31",
    );
  });

  it("of a day that is still to come, that it is; the last day in service is today's still", () => {
    const now = "2026-12-24";
    const only = (more: object) => datesText(circuit(more), now);
    expect(only({ a_disconnected_on: "2027-06-30" })).toBe("A side to be disconnected 2027-06-30");
    expect(only({ a_disconnected_on: now })).toBe(`A side to be disconnected ${now}`);
    expect(only({ a_activated_on: "2027-03-01" })).toBe("A side to be activated 2027-03-01");
    expect(only({ a_activated_on: now })).toBe(`A side activated ${now}`);
    expect(only({ a_installed_on: "2027-01-05" })).toBe("A side to be installed 2027-01-05");
  });

  it("of where it counts and of the cost", () => {
    expect(countsText(circuit())).toBe("A side, Site-2");
    expect(countsText(circuit({ a_side: null }))).toBe("Z side, at no site");
    expect(costText("0.00", 0)).toBe("no cost line");
    expect(costText("520.00", 2)).toBe("520.00 a month, 2 lines");
  });
});
