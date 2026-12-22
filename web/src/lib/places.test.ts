import { describe, expect, it } from "vitest";
import type { Schemas } from "../api/client";
import {
  addressLines,
  addressOf,
  clearedShipAddress,
  contactLine,
  countRows,
  DEEPEST_DRAWN,
  drawnDepth,
  isLevel,
  itemsNowhere,
  itemsWithin,
  levelLabel,
  locationSearch,
  locationsToMoveTo,
  mapLink,
  NOT_IN_USE,
  nameOf,
  noContactText,
  openedText,
  openingText,
  overriddenLevel,
  ownRoles,
  placePath,
  plannedGroupsWithin,
  plannedText,
  plannedWithin,
  planSearch,
  regionsToMoveTo,
  shippingNoteField,
  siteSearch,
  standingOf,
  type TreeNode,
  treeQuery,
  treeRows,
} from "./places";

const AMERICAS = "0193a1f4-0000-7000-8000-0000000000a1";
const CENTRAL = "0193a1f4-0000-7000-8000-0000000000a2";
const SITE = "0193a1f4-0000-7000-8000-0000000000a3";
const BUILDING = "0193a1f4-0000-7000-8000-0000000000a4";
const ROOM = "0193a1f4-0000-7000-8000-0000000000a5";
const EAST = "0193a1f4-0000-7000-8000-0000000000a6";

function node(
  level: TreeNode["level"],
  hid: string,
  path: string,
  items: number,
  children: TreeNode[] = [],
): TreeNode {
  return {
    level,
    hid,
    name: path.split(" > ").at(-1) ?? "",
    code: null,
    kind: null,
    path,
    record_status: "active",
    planned: 0,
    planned_groups: 0,
    items,
    component_count: items,
    children,
  };
}

/** Americas, with Central and its site opened to the room, and East with nothing in it. */
const TREE: TreeNode[] = [
  node("region", AMERICAS, "Americas", 4, [
    node("region", CENTRAL, "Americas > Central", 4, [
      node("site", SITE, "Americas > Central > Site-2", 4, [
        node("location", BUILDING, "Americas > Central > Site-2 > Building 1", 4, [
          node("location", ROOM, "Americas > Central > Site-2 > Building 1 > Room 102", 3),
        ]),
      ]),
    ]),
    node("region", EAST, "Americas > East", 0),
  ]),
];

describe("levels and paths", () => {
  it("knows the three levels by name", () => {
    expect(isLevel("region")).toBe(true);
    expect(isLevel("location")).toBe(true);
    expect(isLevel("rack")).toBe(false);
    expect(isLevel(undefined)).toBe(false);
    expect(levelLabel("site")).toBe("Site");
    expect(levelLabel("rack")).toBe("rack");
  });

  it("names the page of a place and the grid of the items within it", () => {
    expect(placePath("site", SITE)).toBe(`/geography/site/${SITE}`);
    expect(itemsWithin(ROOM)).toBe(
      `/items?filter=${encodeURIComponent(`location:within:${ROOM}`)}&minor=1`,
    );
  });

  it("reads the name of a place off its path", () => {
    expect(nameOf("Americas > Central > Site-2 > Building 1 > Room 102")).toBe("Room 102");
    expect(nameOf("Americas")).toBe("Americas");
    expect(nameOf(null)).toBe("");
  });
});

describe("locationSearch", () => {
  // The name of the region the site is in is among them, so that a path that is
  // pasted, from that region down, finds its location.
  const fields = ["name", "parent.name", "site.name", "code", "site.code", "region.name"];

  it("asks for nothing when nothing is typed", () => {
    expect(locationSearch("")).toBeNull();
    expect(locationSearch("  >  ")).toBeNull();
  });

  it("looks for one word in the names and codes the list of locations is filtered by", () => {
    expect(locationSearch("102")).toEqual({
      or: fields.map((field) => ({ field, op: "contains", value: "102" })),
    });
  });

  it("wants every word found, and reads the separator of a path as a space", () => {
    const found = locationSearch("Site-2 > Building  102");
    expect(found).toEqual({
      and: ["Site-2", "Building", "102"].map((value) => ({
        or: fields.map((field) => ({ field, op: "contains", value })),
      })),
    });
  });

  it("sends no more words than a filter may hold conditions for", () => {
    const found = locationSearch("a b c d e f g h i j k l");
    expect(found && "and" in found ? found.and : []).toHaveLength(8);
  });
});

describe("Find a place (P-188)", () => {
  it("narrows a location by the site named with it, as the Location field does", () => {
    // Each word of "S077 floor 2" is in one field or another: the site's code, the
    // location's name. A path pasted is its words.
    const found = locationSearch("S077 floor 2");
    const words = found && "and" in found ? found.and : [];
    expect(words).toHaveLength(3);
    expect(words[0]).toEqual(
      expect.objectContaining({
        or: expect.arrayContaining([
          { field: "site.code", op: "contains", value: "S077" },
          { field: "site.name", op: "contains", value: "S077" },
          { field: "parent.name", op: "contains", value: "S077" },
        ]),
      }),
    );
    expect(locationSearch("Americas > Site 001 > Floor 2")).toEqual(
      locationSearch("Americas Site 001 Floor 2"),
    );
  });
});

describe("treeQuery", () => {
  const view = { filter: "", includeArchived: false, includeDrafts: false };

  it("asks for the regions and sites first, and leaves out what is blank or off", () => {
    expect(treeQuery(view, { locations: false })).toEqual({ locations: false });
    expect(treeQuery(view)).toEqual({});
  });

  it("asks for the inside of one site with that site as the root, in the same view", () => {
    const narrowed = {
      filter: " tags:has:refresh-2030 ",
      includeArchived: true,
      includeDrafts: true,
    };
    expect(treeQuery(narrowed, { root: SITE })).toEqual({
      filter: "tags:has:refresh-2030",
      root: SITE,
      include_archived: true,
      include_drafts: true,
    });
  });
});

describe("treeRows", () => {
  it("lists each place before what is in it, with how far in it stands", () => {
    const rows = treeRows(TREE);
    expect(rows.map((row) => [row.node.name, row.depth])).toEqual([
      ["Americas", 0],
      ["Central", 1],
      ["Site-2", 2],
      ["Building 1", 3],
      ["Room 102", 4],
      ["East", 1],
    ]);
    expect(rows[0]?.hasChildren).toBe(true);
    expect(rows.at(-1)?.hasChildren).toBe(false);
  });

  it("leaves out what is in a place that is closed, and keeps the place", () => {
    const rows = treeRows(TREE, new Set([CENTRAL]));
    expect(rows.map((row) => row.node.name)).toEqual(["Americas", "Central", "East"]);
    expect(rows[1]?.open).toBe(false);
    expect(treeRows(TREE, new Set([AMERICAS])).map((row) => row.node.name)).toEqual(["Americas"]);
  });

  it("starts deeper for the inside of a site", () => {
    const site = TREE[0]?.children[0]?.children[0];
    expect(site?.hid).toBe(SITE);
    expect(treeRows(site?.children ?? [], new Set(), 3).map((row) => row.depth)).toEqual([3, 4]);
  });

  it("draws no row further in than the page has room for", () => {
    expect(drawnDepth(3)).toBe(3);
    expect(drawnDepth(40)).toBe(DEEPEST_DRAWN);
    expect(drawnDepth(-1)).toBe(0);
  });
});

describe("countRows", () => {
  const counts = (items: number) => ({ items, component_count: items });

  it("shows the items that are nowhere and the whole view, so that the numbers add up", () => {
    const rows = countRows({ unplaced: counts(1), hidden: counts(0), totals: counts(5) });
    expect(rows.map((row) => [row.key, row.count.items])).toEqual([
      ["unplaced", 1],
      ["totals", 5],
    ]);
  });

  it("shows the items in places the view leaves out when there are any", () => {
    const rows = countRows({ unplaced: counts(0), hidden: counts(2), totals: counts(6) });
    expect(rows.map((row) => row.key)).toEqual(["unplaced", "hidden", "totals"]);
    // The row of the items that are nowhere is always there, also at nought.
    expect(rows[0]?.count.items).toBe(0);
  });
});

describe("itemsNowhere", () => {
  const view = { filter: "", includeArchived: false, includeDrafts: false };
  const plain = `/items?filter=${encodeURIComponent("location:empty:true")}&minor=1`;

  it("opens the items that the number beside it counts, by the switches of the view (P-397)", () => {
    expect(itemsNowhere(view)).toBe(plain);
    expect(itemsNowhere({ ...view, includeArchived: true })).toBe(`${plain}&archived=1`);
    expect(itemsNowhere({ ...view, includeArchived: true, includeDrafts: true })).toBe(
      `${plain}&archived=1&drafts=1`,
    );
  });

  it("is no link where nothing can be added to the filter", () => {
    expect(itemsNowhere({ ...view, filter: '{"field":"tags","op":"has","value":"x"}' })).toBeNull();
  });
});

describe("where what is in force came from", () => {
  it("tells what is inherited, what is the place's own, and what overrides a level above", () => {
    expect(standingOf({ source: "none", overrides_hid: null })).toBe("none");
    expect(standingOf({ source: "region", overrides_hid: null })).toBe("inherited");
    expect(standingOf({ source: "site", overrides_hid: AMERICAS })).toBe("inherited");
    expect(standingOf({ source: "location", overrides_hid: null })).toBe("inherited");
    expect(standingOf({ source: "own", overrides_hid: null })).toBe("own");
    expect(standingOf({ source: "own" })).toBe("own");
    // The place's own where a level above has one too: an override.
    expect(standingOf({ source: "own", overrides_hid: CENTRAL })).toBe("override");
  });

  it("works out the level of what is overridden from the two paths", () => {
    const sitePath = "Americas > Central > Site-2";
    // Above a region and above a site there are only regions.
    expect(overriddenLevel("region", null, "Americas")).toBe("region");
    expect(overriddenLevel("site", null, "Americas > Central")).toBe("region");
    // Above a location: the locations it is in, its site, then regions.
    expect(overriddenLevel("location", sitePath, `${sitePath} > Building 1`)).toBe("location");
    expect(overriddenLevel("location", sitePath, sitePath)).toBe("site");
    expect(overriddenLevel("location", sitePath, "Americas > Central")).toBe("region");
    // A site whose name only begins the same is not the site.
    expect(overriddenLevel("location", sitePath, "Americas > Central > Site-20")).toBe("region");
  });

  it("gives an override of the shipping address up with one change", () => {
    const cleared = {
      ship_address1: null,
      ship_address2: null,
      ship_city: null,
      ship_state: null,
      ship_postal_code: null,
      ship_country: null,
    };
    // A region has no word that deliveries go to the street address: it has no street address.
    expect(clearedShipAddress("region")).toEqual(cleared);
    expect(clearedShipAddress("site")).toEqual({ ...cleared, ship_same_as_address: false });
    expect(clearedShipAddress("location")).toEqual({ ...cleared, ship_same_as_address: false });
  });

  it("puts the note on the shipping address above the first input of its group", () => {
    expect(shippingNoteField("region")).toBe("ship_address1");
    expect(shippingNoteField("site")).toBe("ship_same_as_address");
    expect(shippingNoteField("location")).toBe("ship_same_as_address");
  });

  it("says of a role nobody is in whether a level stopped the looking further up", () => {
    expect(noContactText({ source: "none", source_path: null, stopped: false })).toBe("Nobody");
    expect(noContactText({ source: "own", source_path: "Americas", stopped: true })).toBe(
      "None here, and nothing further up is looked at",
    );
    expect(
      noContactText({
        source: "location",
        source_path: "Americas > Central > Site-2 > Building 2",
        stopped: true,
      }),
    ).toBe(
      "None: the location Americas > Central > Site-2 > Building 2 says so, and nothing further up is looked at",
    );
  });
});

describe("addresses", () => {
  const address = {
    address1: "100 Example Way",
    address2: null,
    city: "Springfield",
    state: "IL",
    postal_code: "00000",
    country: "US",
  };

  it("writes an address as lines, leaving out what is blank", () => {
    expect(addressLines(address)).toEqual(["100 Example Way", "Springfield, IL 00000", "US"]);
    expect(addressLines({ ...address, state: null, postal_code: null })).toEqual([
      "100 Example Way",
      "Springfield",
      "US",
    ]);
    expect(addressLines(null)).toEqual([]);
    expect(addressLines({})).toEqual([]);
  });

  it("reads the street address and the shipping address of a place apart", () => {
    const place = {
      address1: "1 Example Plaza",
      city: "Springfield",
      ship_address1: "100 Example Way",
      ship_city: "",
      ship_country: "US",
    };
    expect(addressLines(addressOf(place))).toEqual(["1 Example Plaza", "Springfield"]);
    expect(addressLines(addressOf(place, "ship_"))).toEqual(["100 Example Way", "US"]);
  });

  it("writes the state and the country by the names the server reads from the lists (P-321)", () => {
    const named = { ...address, country_name: "United States", state_name: "Illinois" };
    expect(addressLines(named)).toEqual([
      "100 Example Way",
      "Springfield, Illinois 00000",
      "United States",
    ]);
    // A blank country beside another field is the United States, by the server's name.
    expect(addressLines({ ...named, country: null })).toEqual([
      "100 Example Way",
      "Springfield, Illinois 00000",
      "United States",
    ]);
    // Where no name comes, as for a value no list holds, the value as it is held.
    expect(
      addressLines({
        ...address,
        state: "Ilinois",
        country: "Untied States",
        state_name: null,
        country_name: null,
      }),
    ).toEqual(["100 Example Way", "Springfield, Ilinois 00000", "Untied States"]);
  });

  it("reads the names of the state and the country of each address of a place apart", () => {
    const place = {
      city: "Monterrey",
      state: "NLE",
      country: "MX",
      country_name: "Mexico",
      state_name: "Nuevo León",
      ship_city: "Laredo",
      ship_state: "TX",
      ship_country: null,
      ship_country_name: "United States",
      ship_state_name: "Texas",
    };
    expect(addressLines(addressOf(place))).toEqual(["Monterrey, Nuevo León", "Mexico"]);
    expect(addressLines(addressOf(place, "ship_"))).toEqual(["Laredo, Texas", "United States"]);
  });
});

describe("ownRoles", () => {
  const role = (
    value: string,
    label: string,
    sort: number,
    active = true,
  ): Schemas["ChoiceOut"] => ({
    hid: `c-${value}`,
    list: "contact_role",
    value,
    label,
    sort,
    active,
    row_version: 1,
    created_at: "2026-01-31T19:05:09Z",
    updated_at: "2026-01-31T19:05:09Z",
  });
  const CHOICES = [
    role("shipping", "Shipping", 1),
    role("technical", "Technical", 2),
    role("legacy", "Legacy", 3, false),
    { ...role("room", "Room", 1), list: "location_kind" },
  ];
  const assignment = (
    hid: string,
    roleOf: string,
    priority: number,
    name: string | null,
  ): Schemas["AssignmentOut"] => ({
    hid,
    role: roleOf,
    priority,
    contact_hid: name ? `k-${hid}` : null,
    contact: name
      ? {
          hid: `k-${hid}`,
          name,
          organization: null,
          email: null,
          phone: null,
          phone2: null,
          record_status: "active",
        }
      : null,
    stop_inheritance: name === null,
    region_hid: AMERICAS,
    site_hid: null,
    location_hid: null,
    place: { hid: AMERICAS, level: "region", name: "Americas", path: "Americas" },
    row_version: 1,
    created_at: "2026-01-31T19:05:09Z",
    updated_at: "2026-01-31T19:05:09Z",
  });

  it("lists every active role, in the order of the list, also with nobody in it", () => {
    const roles = ownRoles([], CHOICES);
    expect(roles.map((one) => [one.role, one.label])).toEqual([
      ["shipping", "Shipping"],
      ["technical", "Technical"],
    ]);
    expect(roles.every((one) => one.assigned.length === 0 && one.stop === null)).toBe(true);
  });

  it("puts the contacts of a role in the order of their priority", () => {
    const roles = ownRoles(
      [
        assignment("a-1", "technical", 3, "Dana Whitfield"),
        assignment("a-2", "technical", 2, "Priya Raman"),
      ],
      CHOICES,
    );
    const technical = roles.find((one) => one.role === "technical");
    expect(technical?.assigned.map((one) => one.contact?.name)).toEqual([
      "Priya Raman",
      "Dana Whitfield",
    ]);
  });

  it("keeps the word that a place has none apart from its contacts", () => {
    const roles = ownRoles([assignment("a-3", "shipping", 1, null)], CHOICES);
    const shipping = roles.find((one) => one.role === "shipping");
    expect(shipping?.stop?.hid).toBe("a-3");
    expect(shipping?.assigned).toEqual([]);
  });

  it("still shows a role that is no longer active, or not in the list, while it is used", () => {
    const roles = ownRoles(
      [
        assignment("a-4", "legacy", 1, "Lee Okafor"),
        assignment("a-5", "facilities", 1, "Site-2 Receiving"),
      ],
      CHOICES,
    );
    expect(roles.map((one) => one.label)).toEqual([
      "Shipping",
      "Technical",
      "Legacy",
      "facilities",
    ]);
  });
});

describe("where a place may be moved to", () => {
  const regions = [
    [AMERICAS, "Americas"],
    [CENTRAL, "Americas > Central"],
    [EAST, "Americas > East"],
    ["r-4", "Americas > Central > Lakes"],
    ["r-5", "Americas > Central Plains"],
  ].map(([hid = "", path = ""]) => ({ hid, path, record_status: "active" as const }));

  it("offers a region every region but itself and the ones within it", () => {
    const central = { hid: CENTRAL, path: "Americas > Central", record_status: "active" } as const;
    expect(regionsToMoveTo(regions, central).map((option) => option.label)).toEqual([
      "Americas",
      "Americas > East",
      // A region whose name only begins the same is not within it.
      "Americas > Central Plains",
    ]);
  });

  it("offers a location the other locations of its site, but not those within it", () => {
    const at = (hid: string, name: string, record_status: "active" | "draft" = "active") => ({
      hid,
      path: `Americas > Central > Site-2 > ${name}`,
      record_status,
    });
    const first = at(BUILDING, "Building 1");
    const locations = [
      first,
      at(ROOM, "Building 1 > Room 102"),
      at("l-3", "Building 2"),
      // What is moved into a draft place is out of use until that is made active (P-397).
      at("l-4", "Building 3", "draft"),
    ];
    expect(locationsToMoveTo(locations, first)).toEqual([
      { value: "l-3", label: "Americas > Central > Site-2 > Building 2" },
      { value: "l-4", label: "Americas > Central > Site-2 > Building 3 (draft)" },
    ]);
  });
});

describe("contactLine", () => {
  it("writes a contact on one line, leaving out what it does not have", () => {
    expect(
      contactLine({
        name: "Dana Whitfield",
        organization: null,
        email: "dana.whitfield@example.net",
        phone: "+1 555 0100",
      }),
    ).toBe("Dana Whitfield · dana.whitfield@example.net · +1 555 0100");
    expect(contactLine({ name: "", organization: null, email: null, phone: null })).toBe("");
  });
});

describe("a planned location", () => {
  it("is searched for by what is typed, among the locations that are not in use", () => {
    expect(planSearch("")).toBeNull();
    expect(planSearch("   ")).toBeNull();
    const found = planSearch("102");
    expect(found && "and" in found ? found.and.at(-1) : null).toEqual({
      field: "in_use",
      op: "eq",
      value: false,
    });
    expect(NOT_IN_USE).toEqual({ field: "in_use", op: "eq", value: false });
  });

  it("is the way to the items planned for a place or beneath it, drafts too, as counted", () => {
    expect(plannedWithin(SITE)).toBe(
      `/items?filter=${encodeURIComponent(`planned_location:within:${SITE}`)}&minor=1&drafts=1`,
    );
  });

  it("is the way to the device groups planned for a place or beneath it, drafts too", () => {
    expect(plannedGroupsWithin(SITE)).toBe(
      `/groups?filter=${encodeURIComponent(`planned_location:within:${SITE}`)}&drafts=1`,
    );
  });

  it("counts what is planned in words: items, device groups, or both", () => {
    expect(plannedText({ items: 2, groups: 0 })).toBe("2 items");
    expect(plannedText({ items: 1, groups: 0 })).toBe("1 item");
    expect(plannedText({ items: 0, groups: 1 })).toBe("1 device group");
    expect(plannedText({ items: 2, groups: 3 })).toBe("2 items and 3 device groups");
    expect(plannedText({ items: 0, groups: 0 })).toBe("");
  });

  const opening = (more: Partial<Parameters<typeof openingText>[1]> = {}) => ({
    moves_now: true,
    waits_for: null,
    items: 0,
    device_groups: 0,
    records_changed: 0,
    ...more,
  });
  /** What is planned for the place and all within it, as its page counts it. */
  const planned = (items: number, groups = 0) => ({ items, groups });
  const SITE_ABOVE = { hid: SITE, name: "Site-9", path: "Americas > East > Site-9" };

  it("says what making a draft place active moves and how many records it writes to, from the server's numbers", () => {
    expect(
      openingText(
        "Site-9",
        opening({ items: 4, device_groups: 1, records_changed: 4 }),
        planned(4, 1),
      ),
    ).toBe(
      "Making Site-9 active moves 4 items and 1 device group that are planned for it into it. 4 records are changed, each with the move in its history; what has no location of its own goes with its group and is not written to.",
    );
    expect(openingText("Site-9", opening({ items: 1, records_changed: 1 }), planned(1))).toBe(
      "Making Site-9 active moves 1 item that is planned for it into it. 1 record is changed, with the move in its history; what has no location of its own goes with its group and is not written to.",
    );
    // The two numbers are said apart, and no sum of them anywhere.
    expect(
      openingText(
        "Site-9",
        opening({ items: 4, device_groups: 1, records_changed: 3 }),
        planned(4, 1),
      ),
    ).not.toContain("5");
  });

  it("says that nothing moves now while a place above is not active, and which place that is", () => {
    expect(
      openingText(
        "Room 1",
        opening({ moves_now: false, waits_for: SITE_ABOVE, items: 2, device_groups: 1 }),
        planned(2, 1),
      ),
    ).toBe(
      "2 items and 1 device group are planned for Room 1. They move in once Americas > East > Site-9 is active too: making Room 1 active now moves nothing.",
    );
    expect(
      openingText(
        "Room 1",
        opening({ moves_now: false, waits_for: SITE_ABOVE, items: 1 }),
        planned(1),
      ),
    ).toBe(
      "1 item is planned for Room 1. It moves in once Americas > East > Site-9 is active too: making Room 1 active now moves nothing.",
    );
  });

  it("says that nothing is planned, and is still a question", () => {
    expect(openingText("Site-9", opening(), planned(0))).toBe(
      "Nothing is planned for Site-9: making it active moves nothing.",
    );
    expect(
      openingText("Room 1", opening({ moves_now: false, waits_for: SITE_ABOVE }), planned(0)),
    ).toBe(
      "Nothing is planned for Room 1. It is in use once Americas > East > Site-9 is active too.",
    );
  });

  it("says that something is planned for a draft place within, though nothing moves now", () => {
    // Planned for a draft room of the site: the server counts only what this change moves.
    expect(openingText("Site-9", opening(), planned(1))).toBe(
      "1 item is planned for a draft place within Site-9, and stays where it is: making Site-9 active moves nothing.",
    );
    expect(openingText("Site-9", opening(), planned(2, 1))).toBe(
      "2 items and 1 device group are planned for a draft place within Site-9, and stay where they are: making Site-9 active moves nothing.",
    );
    expect(
      openingText("Floor 1", opening({ moves_now: false, waits_for: SITE_ABOVE }), planned(1)),
    ).toBe(
      "1 item is planned for a draft place within Floor 1, and stays where it is. Floor 1 is in use once Americas > East > Site-9 is active too.",
    );
  });

  it("does not say that nothing is planned where what is planned could not be read", () => {
    expect(openingText("Site-9", opening(), null)).toBe("Making Site-9 active moves nothing.");
    expect(openingText("Room 1", opening({ moves_now: false, waits_for: SITE_ABOVE }), null)).toBe(
      "Room 1 is in use once Americas > East > Site-9 is active too.",
    );
  });

  it("says afterwards what is there now, if anything moved", () => {
    expect(openedText("Site-9", opening({ items: 4, device_groups: 1, records_changed: 4 }))).toBe(
      "Site-9 is active. What was planned for it is there now: 4 items and 1 device group.",
    );
    expect(openedText("Site-9", opening())).toBe("Site-9 is active.");
    expect(
      openedText("Room 1", opening({ moves_now: false, waits_for: SITE_ABOVE, items: 2 })),
    ).toBe("Room 1 is active.");
  });
});

describe("siteSearch", () => {
  const fields = ["name", "code", "region.name"];

  it("asks for nothing when nothing is typed", () => {
    expect(siteSearch("")).toBeNull();
    expect(siteSearch(" > ")).toBeNull();
  });

  it("looks for each word in the name and code of a site and the name of its region", () => {
    expect(siteSearch("harbour")).toEqual({
      or: fields.map((field) => ({ field, op: "contains", value: "harbour" })),
    });
    expect(siteSearch("north > harbour")).toEqual({
      and: ["north", "harbour"].map((value) => ({
        or: fields.map((field) => ({ field, op: "contains", value })),
      })),
    });
  });
});

describe("the map of a place (P-229)", () => {
  it("is the address the server made, where it is one on the web", () => {
    const url = "https://www.google.com/maps/search/?api=1&query=41.878100,-87.629800";
    expect(mapLink(url)).toBe(url);
    expect(mapLink(null)).toBeNull();
    expect(mapLink("")).toBeNull();
    expect(mapLink("javascript:alert(1)")).toBeNull();
  });
});
