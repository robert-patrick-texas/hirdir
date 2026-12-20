import { describe, expect, it } from "vitest";
import type { Schemas } from "../api/client";
import { ITEM_WORDS, parseFilter } from "./filter";
import { CHOICE_LISTS, choiceLabel, choiceOptions } from "./options";
import {
  asksBeforeClearing,
  boxed,
  goingOn,
  goLabel,
  holderFilter,
  leftOutHint,
  linked,
  linkHint,
  notReportedBy,
  notReportedPath,
  notTaken,
  OWN_STATES,
  ownStatesText,
  passText,
  REGISTRATION_STATUSES,
  type RecordSystem,
  type RegistrationRef,
  registeredPath,
  registeredRecord,
  registeredWith,
  registrationStatus,
  SHOWS_ON,
  SYSTEM_KIND_LIST,
  showsOnHint,
  startingKind,
  stayText,
  systemPath,
  takers,
  tickedOf,
  wentText,
  withRegisteredKinds,
} from "./systems";

const ref = (name: string, status: string): RegistrationRef =>
  ({
    hid: `reg-${name}`,
    system_hid: `sys-${name}`,
    system: { hid: `sys-${name}`, name, kind: "monitoring" },
    external_id: null,
    status,
    confirmed_at: null,
  }) as RegistrationRef;

describe("what a record is registered with", () => {
  it("names the systems, and leaves out a registration that was removed", () => {
    expect(
      registeredWith([
        ref("NetWatch", "registered"),
        ref("ConfigVault", "removed"),
        ref("FabricController", "pending"),
      ]),
    ).toBe("NetWatch, FabricController");
    expect(registeredWith([])).toBe("");
  });

  it("names for an item also what its stack or cluster is registered with, each system once", () => {
    // What the filter of the item list finds an item by: its own, and its group's.
    expect(
      registeredWith(
        [ref("ConfigVault", "registered")],
        [
          ref("NetWatch", "registered"),
          ref("ConfigVault", "registered"),
          ref("Old poller", "removed"),
        ],
      ),
    ).toBe("ConfigVault, NetWatch");
    expect(registeredWith([], [ref("NetWatch", "registered")])).toBe("NetWatch");
  });

  it("is listed by the record: an item by item_hid, a group by group_hid", () => {
    expect(holderFilter({ item_hid: "i-1" })).toBe("item_hid:eq:i-1");
    expect(holderFilter({ group_hid: "g-1" })).toBe("group_hid:eq:g-1");
  });
});

// 0.9.27: what people set in the tool, in vakr's words, named with its system (P-389).
describe("the state that people set in a system", () => {
  const set = (name: string, own_admin_state: string | null) =>
    ({ ...ref(name, "registered"), own_admin_state }) as RegistrationRef;

  it("is named with its system, each once, in the order the list sorts by, and nothing where none is given", () => {
    expect(ownStatesText([set("Example Monitor", "maintenance")])).toBe(
      "Example Monitor: Maintenance",
    );
    // An item and its stack may both be there: the same state of one system is said once.
    expect(
      ownStatesText([
        set("Poller", "ping"),
        set("Example Monitor", "enabled"),
        set("ConfigVault", null),
        set("Poller", "ping"),
      ]),
    ).toBe("Example Monitor: Active; Poller: Ping");
    expect(ownStatesText([set("ConfigVault", null)])).toBe("");
  });

  it("is in the words of the tool", () => {
    expect(OWN_STATES.map(({ label }) => label)).toEqual([
      "Active",
      "Maintenance",
      "Ping",
      "Disabled",
      "Retired",
    ]);
  });
});

describe("the record a registration is of", () => {
  it("is the group for a registration of a stack, with the page of the group", () => {
    expect(
      registeredRecord({
        group: { hid: "g-1", name: "site2-sw-stack1", type: "stack" } as never,
        group_hid: "g-1",
        item: null,
        item_hid: null,
      }),
    ).toEqual({ name: "site2-sw-stack1", path: "/groups/g-1", kind: "Device group" });
  });

  it("is the item otherwise, by the name it is shown by", () => {
    expect(
      registeredRecord({
        group: null,
        group_hid: null,
        item: {
          hid: "i-1",
          name: "FCW0000X001",
          serial_number: "FCW0000X001",
          asset_tag: null,
          catalog_entry_hid: null,
          pid: null,
        },
        item_hid: "i-1",
      }),
    ).toEqual({ name: "FCW0000X001", path: "/items/i-1", kind: "Item" });
  });

  it("is nothing when the answer names neither", () => {
    expect(
      registeredRecord({ group: null, group_hid: null, item: null, item_hid: null }),
    ).toBeNull();
  });
});

describe("systems as words and links", () => {
  it("has the statuses of a registration", () => {
    expect(REGISTRATION_STATUSES.map((status) => status.value)).toEqual([
      "registered",
      "pending",
      "removed",
      "not_reported",
    ]);
  });

  it("leads to a system by its HID", () => {
    expect(systemPath("s-1")).toBe("/systems/s-1");
  });

  it("finds the items and the groups registered with a system by its name", () => {
    const items = new URL(registeredPath("items", "NetWatch"), "http://localhost");
    expect(items.pathname).toBe("/items");
    expect(items.searchParams.get("filter")).toBe("registration.system:eq:NetWatch");
    expect(items.searchParams.get("minor")).toBe("1");
    const groups = new URL(registeredPath("groups", "NetWatch"), "http://localhost");
    expect(groups.pathname).toBe("/groups");
    expect(groups.searchParams.get("minor")).toBeNull();
  });

  it("finds what a system does not report now, with every record an import can mark (P-359)", () => {
    const items = new URL(notReportedPath("items", "Example NMS"), "http://localhost");
    expect(items.pathname).toBe("/items");
    expect(Object.fromEntries(items.searchParams)).toEqual({
      filter: "registration.system:eq:Example NMS registration.status:eq:not_reported",
      minor: "1",
      archived: "1",
      drafts: "1",
    });
    const groups = new URL(notReportedPath("groups", "Example NMS"), "http://localhost");
    expect(groups.pathname).toBe("/groups");
    expect(Object.fromEntries(groups.searchParams)).toEqual({
      filter: "registration.system:eq:Example NMS registration.status:eq:not_reported",
      archived: "1",
      drafts: "1",
    });
  });

  it.each(['The "core" NMS', "NMS a:eq:b", " NMS, east ", "NMS & co #1?"])(
    "keeps the two conditions on a system named %j",
    (name) => {
      const path = new URL(notReportedPath("items", name), "http://localhost");
      const read = parseFilter(path.searchParams.get("filter") ?? "", ITEM_WORDS);
      expect(read).toEqual({
        ok: true,
        filter: {
          and: [
            { field: "registration.system", op: "eq", value: name },
            { field: "registration.status", op: "eq", value: "not_reported" },
          ],
        },
      });
    },
  );

  it("writes a name the short form cannot hold as a filter tree, which the grid reads too", () => {
    const awkward = new URL(registeredPath("items", "NetWatch a:eq:b"), "http://localhost");
    const filter = awkward.searchParams.get("filter") ?? "";
    expect(filter.startsWith("{")).toBe(true);
    expect(parseFilter(filter)).toEqual({
      ok: true,
      filter: { field: "registration.system", op: "eq", value: "NetWatch a:eq:b" },
    });
  });
});

type Choice = Schemas["ChoiceOut"];

/** A value of the list of the kinds of external system. */
const kind = (value: string, label: string, active = true, list = SYSTEM_KIND_LIST): Choice =>
  ({ hid: `ch-${value}`, list, value, label, active, sort: 0, row_version: 1 }) as Choice;

describe("the kinds of external system, an editable list (P-170)", () => {
  const kinds = [
    kind("monitoring", "Monitoring"),
    kind("ipam", "Address management"),
    kind("discovery", "Discovery", false),
    kind("other", "Something else"),
    kind("other", "Other", true, "location_kind"),
  ];

  it("is a list of Admin › Choices, named for people", () => {
    expect(CHOICE_LISTS).toContainEqual({ value: "system_kind", label: "External system kind" });
  });

  it("offers the active values with their labels, and the one a system holds even if not", () => {
    expect(choiceOptions(kinds, SYSTEM_KIND_LIST)).toEqual([
      { value: "monitoring", label: "Monitoring" },
      { value: "ipam", label: "Address management" },
      { value: "other", label: "Something else" },
    ]);
    expect(choiceOptions(kinds, SYSTEM_KIND_LIST, "discovery")).toContainEqual({
      value: "discovery",
      label: "Discovery (inactive)",
    });
  });

  it("shows a kind by its label, one no longer offered as well, and an unknown one as it is", () => {
    expect(choiceLabel(kinds, SYSTEM_KIND_LIST, "ipam")).toBe("Address management");
    expect(choiceLabel(kinds, SYSTEM_KIND_LIST, "discovery")).toBe("Discovery");
    expect(choiceLabel(kinds, SYSTEM_KIND_LIST, "sdn_controller")).toBe("sdn_controller");
  });

  it("starts a new system on other while the list offers it, and on no kind when not", () => {
    expect(startingKind(kinds)).toBe("other");
    expect(leftOutHint(kinds)).toBe("Left out, it is Something else.");
    const otherOff = kinds.map((one) =>
      one.list === SYSTEM_KIND_LIST && one.value === "other" ? { ...one, active: false } : one,
    );
    expect(startingKind(otherOff)).toBe("");
    expect(leftOutHint(otherOff)).toMatch(/^Choose a kind\./);
    // Other of another list is not the kind of a system.
    expect(startingKind(kinds.filter((one) => one.list !== SYSTEM_KIND_LIST))).toBe("");
    expect(startingKind(undefined)).toBe("");
  });
});

describe("a registration whose system reports the item no more (P-248, P-249)", () => {
  it("reads Not reported", () => {
    expect(REGISTRATION_STATUSES.find((one) => one.value === "not_reported")?.label).toBe(
      "Not reported",
    );
  });

  it("is to be looked at where the item's review says so, by the system it is about", () => {
    const review = [
      {
        reason: "not_reported",
        about: { hid: "sys-1", label: "Example vCenter", record_type: "external_system" },
      },
      { reason: "host_gone", about: { hid: "item-1", label: "site2-esx-01", record_type: "item" } },
      { reason: "no_host", about: null },
    ];
    expect([...notReportedBy(review)]).toEqual(["sys-1"]);
    expect(notReportedBy([]).size).toBe(0);
  });
});

// --- 0.9.20: how far hirdir works with a system (P-341, P-349) ---

/** A system as it shows on one record: a linked one, unless the test says more. */
const shown = (name: string, more: Partial<RecordSystem> = {}): RecordSystem => ({
  system: {
    hid: `sys-${name}`,
    name,
    short_name: name.toLowerCase(),
    kind: "other",
    integration: more.box || more.no_box ? "registered" : "linked",
    identifies: "node",
  },
  links: [],
  no_link: null,
  takes_external_id: false,
  external_id: null,
  registration: null,
  box: false,
  no_box: null,
  ...more,
});

const registration = (name: string, status: string, confirmed: string | null = null) =>
  ({ ...ref(name, status), confirmed_at: confirmed }) as RegistrationRef;

const isRetired = { reason: "retired", message: "this external system is retired", group: null };
const ofStack = {
  reason: "member",
  message:
    "it is a member of the stack site2-sw-stack1, which the system takes in its place: register the stack",
  group: { hid: "g-1", name: "site2-sw-stack1", type: "stack" },
};

describe("the box of a system on a record (P-349)", () => {
  it("shows for the systems the server says take the record, and for no other", () => {
    const rows = [
      shown("NetWatch", { box: true }),
      shown("Config Vault", { no_box: ofStack as never }),
      shown("Building Desk"),
    ];
    expect(boxed(rows).map((row) => row.system.name)).toEqual(["NetWatch"]);
    // With no registered system there is no box at all.
    expect(boxed([shown("Building Desk")])).toEqual([]);
  });

  it("shows ticked, to be cleared alone, where a registration stands and it is taken no more", () => {
    // A switch that joined a stack with its registration, and one that had ended before.
    const joined = shown("NetWatch", {
      no_box: ofStack as never,
      registration: registration("NetWatch", "pending"),
    });
    const ended = shown("Config Vault", {
      no_box: ofStack as never,
      registration: registration("Config Vault", "removed"),
    });
    expect(boxed([joined, ended]).map((row) => row.system.name)).toEqual(["NetWatch"]);
    expect(tickedOf([joined])).toEqual(["sys-NetWatch"]);
    expect(notTaken([joined, ended])).toEqual([
      {
        lead: "NetWatch no longer takes it: it is a member of the stack ",
        group: ofStack.group,
        after:
          ", which the system takes in its place: register the stack. Its registration stays until a person clears the box.",
      },
      {
        lead: "Config Vault does not take it: it is a member of the stack ",
        group: ofStack.group,
        after: ", which the system takes in its place: register the stack.",
      },
    ]);
    // And its row waits for nobody.
    expect(registrationStatus("pending", "NetWatch", false)).toBe("Pending");
  });

  it("is ticked while the record has a registration that has not ended", () => {
    const rows = ["registered", "pending", "not_reported", "removed"].map((status) =>
      shown(status, { box: true, registration: registration(status, status) }),
    );
    expect(tickedOf([...rows, shown("None", { box: true })])).toEqual([
      "sys-registered",
      "sys-pending",
      "sys-not_reported",
    ]);
  });

  it("asks before it is cleared where the system has the record, and not where it waits", () => {
    expect(asksBeforeClearing(registration("a", "registered"))).toBe(true);
    expect(asksBeforeClearing(registration("a", "not_reported", "2026-11-26T10:00:00Z"))).toBe(
      true,
    );
    expect(asksBeforeClearing(registration("a", "pending"))).toBe(false);
    expect(asksBeforeClearing(null)).toBe(false);
  });

  it("says once, for the systems together, why one has none, in the words of the server", () => {
    expect(
      notTaken([
        shown("Config Vault", { no_box: ofStack as never }),
        shown("NetWatch", { no_box: ofStack as never }),
        shown("Old Poller", { no_box: isRetired as never }),
        shown("Cloud Dash", { box: true }),
        shown("Building Desk"),
      ]),
    ).toEqual([
      {
        lead: "Config Vault and NetWatch do not take it: it is a member of the stack ",
        group: ofStack.group,
        after: ", which the system takes in its place: register the stack.",
      },
      {
        lead: "Old Poller does not take it: this external system is retired.",
        group: null,
        after: "",
      },
    ]);
  });

  it("says of a pending registration what it waits for", () => {
    expect(registrationStatus("pending", "NetWatch")).toBe(
      "Pending: waits for NetWatch to take it",
    );
    expect(registrationStatus("not_reported", "NetWatch")).toBe("Not reported");
  });
});

describe("the systems a record shows a link into (P-341)", () => {
  const link = { url: "https://building.example/detail/B-1042", label: null };
  const id = { hid: "x-1", row_version: 1, external_id: "B-1042" };

  it("are those with a link or an ID, and for who may enter an ID those that take one", () => {
    const rows = [
      shown("Building Desk", { links: [link], takes_external_id: true, external_id: id }),
      shown("Badge Office", { takes_external_id: true, no_link: "it needs its ID there" }),
      shown("Carrier Portal", { no_link: "it needs the carrier circuit ID" }),
      shown("Old Desk", { external_id: id }),
      shown("Nothing"),
      shown("NetWatch", { box: true }),
    ];
    const names = (mayEdit: boolean) => linked(rows, mayEdit).map((row) => row.system.name);
    // Who may put it right is told what a link needs; another sees what there is.
    expect(names(true)).toEqual(["Building Desk", "Badge Office", "Carrier Portal", "Old Desk"]);
    expect(names(false)).toEqual(["Building Desk", "Old Desk"]);
  });

  it("holds a registered system on a record that is not registered with it, as a site", () => {
    const one = shown("NetWatch", { links: [link] });
    one.system.integration = "registered";
    expect(linked([one], false)).toHaveLength(1);
  });
});

describe("what follows the node (P-332)", () => {
  const rows = [
    shown("NetWatch", { box: true, registration: registration("NetWatch", "registered") }),
    shown("Config Vault", { box: true, registration: registration("Config Vault", "pending") }),
    shown("Done With", { box: true, registration: registration("Done With", "removed") }),
    shown("Old Poller", {
      no_box: isRetired as never,
      registration: registration("Old Poller", "registered"),
    }),
    shown("Building Desk"),
  ];
  const dash = shown("Cloud Dash", {
    box: true,
    registration: registration("Cloud Dash", "registered"),
  });
  dash.system.identifies = "hardware";

  it("goes on with it: what has not ended, with a system that takes records", () => {
    const { goes, stays } = goingOn([...rows, dash]);
    expect(goes.map((one) => one.name)).toEqual(["NetWatch", "Config Vault"]);
    expect(stays.map((one) => one.name)).toEqual(["Cloud Dash"]);
    expect(goingOn(undefined)).toEqual({ goes: [], stays: [] });
  });

  it("is said by the box of Replace, and by what the page says after", () => {
    expect(goLabel(1)).toBe("Its registration goes to the new one");
    expect(goLabel(2)).toBe("Its 2 registrations go to the new one");
    expect(stayText(["Cloud Dash"])).toBe(
      "Its registration with Cloud Dash stays with this one: that system knows the hardware.",
    );
    expect(stayText(["Cloud Dash", "Fabric"])).toBe(
      "Its registrations with Cloud Dash and Fabric stay with this one: those systems know the hardware.",
    );
    expect(wentText([], true, "sw-2")).toBe("");
    expect(wentText(["NetWatch"], true, "sw-2")).toBe(
      " Its registration with NetWatch went to sw-2.",
    );
    expect(wentText(["NetWatch", "Config Vault"], false, "sw-2")).toBe(
      " Its registrations with NetWatch and Config Vault stay on it.",
    );
  });
});

describe("the form of a system (P-341)", () => {
  it("names the eight kinds of record it may show on", () => {
    expect(SHOWS_ON.map((kind) => kind.value)).toEqual([
      "items",
      "device_groups",
      "regions",
      "sites",
      "locations",
      "circuits",
      "circuit_groups",
      "vendors",
    ]);
  });

  it("ticks items and device groups as a system is made registered, and takes nothing away", () => {
    expect(withRegisteredKinds("registered", ["sites"])).toEqual([
      "items",
      "device_groups",
      "sites",
    ]);
    expect(withRegisteredKinds("linked", ["sites"])).toEqual(["sites"]);
  });

  it("names what the address of a link takes from the kinds ticked", () => {
    expect(linkHint(["sites"])).toContain("{hid}, {name}, {external_id} or {code}.");
    expect(linkHint(["sites"])).not.toContain("{serial_number}");
    expect(linkHint(["items"])).toContain("{serial_number}");
    expect(linkHint(["device_groups"])).toContain("{hostname}");
    expect(linkHint(["device_groups"])).not.toContain("{pid}");
    expect(linkHint(["circuits"])).toContain("{carrier_circuit_id}");
    expect(linkHint([])).toContain("{hid}, {name} or {external_id}.");
  });

  it("shows how each device links to its own page, where items or groups are ticked", () => {
    const own =
      "The site may be the device's own: https://{fqdn}/ or https://{hostname}.mgmt.example.net:8443/.";
    expect(linkHint(["items"])).toContain(own);
    expect(linkHint(["device_groups", "sites"])).toContain(own);
    expect(linkHint(["sites", "circuits"])).not.toContain("https://{fqdn}");
  });

  it("says where a vendor's system shows on nothing that is ticked", () => {
    expect(showsOnHint("linked", "", ["sites"])).toBeUndefined();
    expect(showsOnHint("linked", "v-1", ["circuits"])).toBeUndefined();
    expect(showsOnHint("linked", "v-1", ["sites", "circuits"])).toBe(
      "A vendor's system shows on no region, site or location.",
    );
    expect(showsOnHint("registered", "", [])).toBe(
      "A registered system always shows on items and device groups.",
    );
  });
});

describe("a linked system made registered (P-349)", () => {
  it("says how many IDs are held, and what becomes of them", () => {
    expect(passText(0)).toBeUndefined();
    expect(passText(1)).toBe(
      "1 item or device group has an ID there. It passes to its registration when its box is selected, and is not shown until then.",
    );
    expect(passText(1200)).toBe(
      "1,200 items and device groups have an ID there. Each passes to its registration when its box is selected, and is not shown until then.",
    );
  });
});

describe("the systems that may be asked to take many records (P-349)", () => {
  const system = (name: string, integration: string, record_status = "active") =>
    ({ hid: `sys-${name}`, name, integration, record_status }) as never;
  const all = [
    system("NetWatch", "registered"),
    system("Building Desk", "linked"),
    system("Old Poller", "registered", "retired"),
    system("Pilot", "registered", "draft"),
  ];

  it("are the registered ones in use; one that is retired is still left", () => {
    expect(takers(all).register).toEqual([{ value: "sys-NetWatch", label: "NetWatch" }]);
    expect(takers(all).leave).toEqual([
      { value: "sys-NetWatch", label: "NetWatch" },
      { value: "sys-Old Poller", label: "Old Poller (retired)" },
      { value: "sys-Pilot", label: "Pilot (draft)" },
    ]);
    expect(takers(undefined)).toEqual({ register: [], leave: [] });
  });
});
