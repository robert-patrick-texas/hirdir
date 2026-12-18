import { describe, expect, it } from "vitest";
import {
  asked,
  buildCreate,
  buildPatch,
  canonicalDecimal,
  carryTyped,
  changedMeanwhile,
  changedValues,
  type FieldSpec,
  type FormValues,
  formOf,
  hintOf,
  hintParts,
  holdsChange,
  meanwhileNote,
  meanwhileSaid,
  savedRecord,
  touched,
  withNote,
} from "./patch";

const SPECS: FieldSpec[] = [
  { name: "name", label: "Name", kind: "text" },
  { name: "comments", label: "Comments", kind: "longtext" },
  { name: "quantity", label: "Quantity", kind: "integer" },
  { name: "ldos", label: "LDoS", kind: "date" },
  { name: "est_value", label: "Estimated value", kind: "decimal", places: 2 },
  { name: "support_weight", label: "Support weight", kind: "decimal", places: 2 },
  { name: "is_external", label: "External", kind: "boolean" },
  { name: "expected_online", label: "Expected online", kind: "tristate" },
  { name: "owner_hid", label: "Owner", kind: "choice", blank: "No owner" },
  { name: "aliases", label: "Also known as", kind: "lines" },
  { name: "tags", label: "Tags", kind: "set" },
];

const ITEM = {
  row_version: 7,
  name: "site2-sw-access-01",
  comments: null,
  quantity: 1,
  ldos: null,
  est_value: null,
  support_weight: "1.5",
  is_external: false,
  expected_online: true,
  owner_hid: "0193a1f4-0000-7000-8000-00000000000a",
  aliases: ["Cisco Systems"],
  tags: ["core", "refresh-2030"],
  // A field the form does not show is never sent.
  serial_number: "FCW0000X001",
};

describe("formOf", () => {
  it("fills a form from a record, each field in the form its input takes", () => {
    expect(formOf(SPECS, ITEM)).toEqual({
      name: "site2-sw-access-01",
      comments: "",
      quantity: "1",
      ldos: "",
      est_value: "",
      support_weight: "1.5",
      is_external: false,
      expected_online: "true",
      owner_hid: "0193a1f4-0000-7000-8000-00000000000a",
      aliases: "Cisco Systems",
      tags: ["core", "refresh-2030"],
    });
  });

  it("starts every field blank when there is no record", () => {
    const blank = formOf(SPECS);
    expect(blank.name).toBe("");
    expect(blank.is_external).toBe(false);
    expect(blank.expected_online).toBe("");
    expect(blank.tags).toEqual([]);
  });
});

describe("buildPatch", () => {
  const form = () => formOf(SPECS, ITEM);

  it("sends the version alone when nothing was changed", () => {
    expect(buildPatch(SPECS, ITEM, form())).toEqual({
      body: { row_version: 7 },
      changed: [],
      errors: {},
    });
  });

  it("sends only the fields that were changed, with the version they were read at", () => {
    const built = buildPatch(SPECS, ITEM, {
      ...form(),
      name: "site2-sw-access-01a",
      ldos: "2034-04-30",
    });
    expect(built.body).toEqual({ row_version: 7, name: "site2-sw-access-01a", ldos: "2034-04-30" });
    expect(built.changed).toEqual(["name", "ldos"]);
  });

  it("sends an amount as the text that was typed, never as a number", () => {
    const built = buildPatch(SPECS, ITEM, { ...form(), est_value: "18000.10" });
    expect(built.body).toEqual({ row_version: 7, est_value: "18000.10" });
    expect(typeof (built.body as Record<string, unknown>).est_value).toBe("string");
    // More digits than a JavaScript number holds arrive whole.
    const large = buildPatch(SPECS, ITEM, { ...form(), est_value: "9007199254740993.07" });
    expect((large.body as Record<string, unknown>).est_value).toBe("9007199254740993.07");
  });

  it("creates an override by a value, and clears it with null so that it inherits again", () => {
    const overridden = { ...ITEM, est_value: "21000.50" };
    expect(buildPatch(SPECS, ITEM, { ...form(), est_value: "21000.50" }).body).toEqual({
      row_version: 7,
      est_value: "21000.50",
    });
    expect(
      buildPatch(SPECS, overridden, { ...formOf(SPECS, overridden), est_value: "" }).body,
    ).toEqual({ row_version: 7, est_value: null });
  });

  it("does not call an amount changed for zeros that say nothing", () => {
    const record = { ...ITEM, est_value: "18000.00" };
    for (const typed of ["18000", "18000.0", "18000.00", "018000.00", " 18000.00 "]) {
      expect(
        buildPatch(SPECS, record, { ...formOf(SPECS, record), est_value: typed }).changed,
        typed,
      ).toEqual([]);
    }
    expect(
      buildPatch(SPECS, record, { ...formOf(SPECS, record), est_value: "18000.01" }).changed,
    ).toEqual(["est_value"]);
  });

  it("clears text with null, and trims what was typed", () => {
    expect(buildPatch(SPECS, ITEM, { ...form(), name: "  " }).body).toEqual({
      row_version: 7,
      name: null,
    });
    expect(buildPatch(SPECS, ITEM, { ...form(), name: " site2-sw-access-01 " }).changed).toEqual(
      [],
    );
    expect(buildPatch(SPECS, ITEM, { ...form(), owner_hid: "" }).body).toEqual({
      row_version: 7,
      owner_hid: null,
    });
  });

  it("sends a whole number as a number, yes and no as booleans, and a blank intent as null", () => {
    expect(buildPatch(SPECS, ITEM, { ...form(), quantity: "25" }).body).toEqual({
      row_version: 7,
      quantity: 25,
    });
    expect(buildPatch(SPECS, ITEM, { ...form(), is_external: true }).body).toEqual({
      row_version: 7,
      is_external: true,
    });
    expect(buildPatch(SPECS, ITEM, { ...form(), expected_online: "false" }).body).toEqual({
      row_version: 7,
      expected_online: false,
    });
    expect(buildPatch(SPECS, ITEM, { ...form(), expected_online: "" }).body).toEqual({
      row_version: 7,
      expected_online: null,
    });
  });

  it("compares tags as a set and other names as a list", () => {
    expect(buildPatch(SPECS, ITEM, { ...form(), tags: ["refresh-2030", "core"] }).changed).toEqual(
      [],
    );
    expect(buildPatch(SPECS, ITEM, { ...form(), tags: ["core"] }).body).toEqual({
      row_version: 7,
      tags: ["core"],
    });
    expect(buildPatch(SPECS, ITEM, { ...form(), tags: [] }).body).toEqual({
      row_version: 7,
      tags: [],
    });
    expect(
      buildPatch(SPECS, ITEM, { ...form(), aliases: "Cisco Systems\n\n Cisco Systems, Inc. \n" })
        .body,
    ).toEqual({ row_version: 7, aliases: ["Cisco Systems", "Cisco Systems, Inc."] });
  });

  it("finds what cannot be sent before sending anything, and leaves it out", () => {
    const built = buildPatch(SPECS, ITEM, {
      ...form(),
      quantity: "many",
      est_value: "18,000",
      support_weight: "1.2345",
      ldos: "next year",
      name: "site2-sw-access-01b",
    });
    expect(Object.keys(built.errors).sort()).toEqual([
      "est_value",
      "ldos",
      "quantity",
      "support_weight",
    ]);
    expect(built.errors.support_weight).toContain("at most 2 digits after the point");
    expect(built.body).toEqual({ row_version: 7, name: "site2-sw-access-01b" });
  });

  it("holds a change where only what cannot be sent was typed, so that a press of Save says why", () => {
    const of = (more: FormValues, record = ITEM) =>
      holdsChange(buildPatch(SPECS, record, { ...formOf(SPECS, record), ...more }));
    expect(of({})).toBe(false);
    expect(of({ quantity: "1" })).toBe(false);
    expect(of({ quantity: " 1 ", est_value: " " })).toBe(false);
    expect(of({ quantity: "2" })).toBe(true);
    for (const quantity of ["abc", "1.5", "-1"]) expect(of({ quantity }), quantity).toBe(true);
    // What the record holds and the form could not send is no change of the person's.
    expect(of({}, { ...ITEM, support_weight: "1.2345" })).toBe(false);
  });

  it("refuses a negative amount and an exponent", () => {
    for (const typed of ["-1", "1e3", "+5", ".5", "5."]) {
      expect(
        buildPatch(SPECS, ITEM, { ...form(), est_value: typed }).errors.est_value,
        typed,
      ).toBeDefined();
    }
  });

  it("refuses a required field made blank before sending anything, as a new record does (P-366)", () => {
    const specs: FieldSpec[] = [
      { name: "username", label: "Username", kind: "text", required: true },
      { name: "notes", label: "Notes", kind: "longtext" },
    ];
    const user = { row_version: 3, username: "kim-lee", notes: "Night shift" };
    const built = buildPatch(specs, user, { username: "  ", notes: "" });
    expect(built.errors).toEqual({ username: "Must not be blank." });
    expect(built.body).toEqual({ row_version: 3, notes: null });
    expect(holdsChange(built)).toBe(true);
    // A record that holds none is no change while the field is left blank.
    const none = { ...user, username: null };
    expect(buildPatch(specs, none, formOf(specs, none)).errors).toEqual({});
  });
});

describe("buildCreate", () => {
  it("sends the fields that were given a value, and leaves a blank to the server", () => {
    const built = buildCreate(SPECS, {
      ...formOf(SPECS),
      name: "site2-sw-access-02",
      est_value: "18000",
      tags: ["core"],
    });
    // 0.9.25: No is a value, never a blank (P-373 (7)).
    expect(built.body).toEqual({
      name: "site2-sw-access-02",
      est_value: "18000",
      is_external: false,
      tags: ["core"],
    });
    expect(built.errors).toEqual({});
  });

  it("asks for a required field before sending", () => {
    const specs: FieldSpec[] = [{ name: "label", label: "Label", kind: "text", required: true }];
    expect(buildCreate(specs, formOf(specs)).errors).toEqual({ label: "Must not be blank." });
    expect(buildCreate(specs, { label: "Network Engineering" }).errors).toEqual({});
  });

  it("finds an amount that cannot be sent", () => {
    expect(
      buildCreate(SPECS, { ...formOf(SPECS), est_value: "a lot" }).errors.est_value,
    ).toBeDefined();
  });

  // 0.9.18: a paste is taken whole, and what is longer than the field takes is said (P-293).
  it("says a value longer than its field takes before sending it", () => {
    const specs: FieldSpec[] = [{ name: "phone", label: "Phone", kind: "text", maxLength: 10 }];
    expect(buildCreate(specs, { phone: "555-010-0123" }).errors).toEqual({
      phone: "At most 10 characters: this has 12.",
    });
    expect(buildCreate(specs, { phone: " 5550100123 " }).errors).toEqual({});
  });
});

describe("a value held longer than its field takes", () => {
  it("is no change while it is left as it was", () => {
    const specs: FieldSpec[] = [{ name: "name", label: "Name", kind: "text", maxLength: 4 }];
    const built = buildPatch(
      specs,
      { row_version: 1, name: "Ada Example" },
      { name: "Ada Example" },
    );
    expect(built.errors).toEqual({});
    expect(built.changed).toEqual([]);
  });
});

describe("what is said beneath a field", () => {
  const note = "This owner is outside the operations team.";
  const owner: FieldSpec = {
    name: "owner_hid",
    label: "Owner",
    kind: "choice",
    hint: "Who answers for it",
    options: [
      { value: "o-engineering", label: "Network Engineering" },
      { value: "o-facilities", label: "Campus Facilities", note },
    ],
  };
  const { hint: _, ...plain } = owner;

  it("is the field's own hint, or the one the record gives it", () => {
    expect(hintOf(owner, "")).toBe("Who answers for it");
    expect(hintOf(owner, "o-engineering")).toBe("Who answers for it");
    expect(hintOf(owner, "", "Blank has the owner of the item it is in.")).toBe(
      "Blank has the owner of the item it is in.",
    );
    expect(hintOf({ name: "name", label: "Name", kind: "text" }, "x")).toBeUndefined();
  });

  it("adds what the option that is chosen says of itself", () => {
    expect(hintOf(owner, "o-facilities")).toBe(`Who answers for it ${note}`);
    expect(hintOf(plain, "o-facilities")).toBe(note);
    // Only a choice has options that speak, and only the one that is chosen does.
    expect(hintOf({ ...owner, kind: "text" }, "o-facilities")).toBe("Who answers for it");
  });
});

describe("a field that is asked for only sometimes", () => {
  // Only a cluster says how it is managed: the form asks while the type is a cluster.
  const specs: FieldSpec[] = [
    { name: "type", label: "Type", kind: "choice" },
    {
      name: "managed_as",
      label: "Managed as",
      kind: "choice",
      required: true,
      when: (values) => values.type === "cluster",
    },
  ];
  const group = { row_version: 4, type: "stack", managed_as: null };

  it("is asked for when the form holds what it depends on, and not otherwise", () => {
    const [, managed] = specs;
    expect(managed && asked(managed, { type: "cluster" })).toBe(true);
    expect(managed && asked(managed, { type: "stack" })).toBe(false);
    expect(specs[0] && asked(specs[0], {})).toBe(true);
  });

  it("is sent with a change while it is asked for", () => {
    const built = buildPatch(specs, group, { type: "cluster", managed_as: "members" });
    expect(built.body).toEqual({ row_version: 4, type: "cluster", managed_as: "members" });
  });

  it("is left out of a change while it is not, whatever the form still holds of it", () => {
    const built = buildPatch(
      specs,
      { row_version: 4, type: "cluster", managed_as: "members" },
      { type: "stack", managed_as: "one" },
    );
    expect(built.body).toEqual({ row_version: 4, type: "stack" });
    expect(built.changed).toEqual(["type"]);
  });

  it("is required of a new record only while it is asked for", () => {
    expect(buildCreate(specs, { type: "cluster", managed_as: "" }).errors).toEqual({
      managed_as: "Must not be blank.",
    });
    const stack = buildCreate(specs, { type: "stack", managed_as: "" });
    expect(stack.errors).toEqual({});
    expect(stack.body).toEqual({ type: "stack" });
  });
});

describe("a field that is cleared while it is not asked for", () => {
  // Deliveries go to the street address: the shipping address is then not asked for,
  // and one the record holds is cleared with the tick, which the server would refuse
  // beside it.
  const typed = (values: Record<string, unknown>) => values.ship_same_as_address !== true;
  const specs: FieldSpec[] = [
    { name: "ship_same_as_address", label: "Deliveries go to the street address", kind: "boolean" },
    {
      name: "ship_address1",
      label: "Shipping address line 1",
      kind: "text",
      when: typed,
      clearedWhenNotAsked: true,
    },
    {
      name: "ship_city",
      label: "Shipping city",
      kind: "text",
      when: typed,
      clearedWhenNotAsked: true,
    },
    { name: "ship_instructions", label: "Shipping instructions", kind: "longtext" },
  ];
  const site = {
    row_version: 3,
    ship_same_as_address: false,
    ship_address1: "100 Example Way",
    ship_city: null,
    ship_instructions: "Dock B",
  };

  it("clears what the record holds of it, in the same change as the tick", () => {
    const built = buildPatch(specs, site, { ...formOf(specs, site), ship_same_as_address: true });
    expect(built.body).toEqual({ row_version: 3, ship_same_as_address: true, ship_address1: null });
    expect(built.changed).toEqual(["ship_same_as_address", "ship_address1"]);
  });

  it("sends nothing of a field the record does not hold, and leaves the others alone", () => {
    const empty = { ...site, ship_address1: null };
    const built = buildPatch(specs, empty, { ...formOf(specs, empty), ship_same_as_address: true });
    expect(built.body).toEqual({ row_version: 3, ship_same_as_address: true });
  });

  it("asks for the address again when the tick is taken off, and sends what is typed", () => {
    const ticked = { ...site, ship_same_as_address: true, ship_address1: null };
    const built = buildPatch(specs, ticked, {
      ...formOf(specs, ticked),
      ship_same_as_address: false,
      ship_address1: "300 Example Avenue",
    });
    expect(built.body).toEqual({
      row_version: 3,
      ship_same_as_address: false,
      ship_address1: "300 Example Avenue",
    });
  });

  it("sends nothing of it for a new record, where there is nothing to clear", () => {
    const built = buildCreate(specs, {
      ...formOf(specs),
      ship_same_as_address: true,
      ship_address1: "typed before the tick",
    });
    expect(built.body).toEqual({ ship_same_as_address: true });
  });
});

describe("a blank shown as what it stands for: the country of an address (P-321 (8))", () => {
  const typed = (values: Record<string, unknown>) => values.ship_same_as_address !== true;
  const set = ["ship_address1", "ship_city", "ship_state"];
  const specs: FieldSpec[] = [
    { name: "ship_same_as_address", label: "Deliveries go to the street address", kind: "boolean" },
    ...set.map(
      (name): FieldSpec => ({
        name,
        label: name,
        kind: "text",
        when: typed,
        clearedWhenNotAsked: true,
      }),
    ),
    {
      name: "ship_country",
      label: "Shipping country",
      kind: "text",
      when: typed,
      clearedWhenNotAsked: true,
      optionsFrom: () => [
        { value: "US", label: "United States" },
        { value: "CA", label: "Canada" },
      ],
      blankAs: { value: "US", with: set },
      // The state follows the country: here, cleared as it changes.
      fills: (value, before): FormValues =>
        value === before.ship_country ? {} : { ship_state: "" },
    },
    { name: "notes", label: "Notes", kind: "longtext" },
  ];
  const none = {
    row_version: 4,
    ship_same_as_address: false,
    ship_address1: null,
    ship_city: null,
    ship_state: null,
    ship_country: null,
    notes: null,
  };

  it("sends nothing of the default for a new record with no other field of the address", () => {
    // A shipping country alone would give the place a shipping address of its own, and
    // stop what it inherits.
    // 0.9.25: No is a value, never a blank, and is sent (P-373 (7)).
    const no = { ship_same_as_address: false };
    const built = buildCreate(specs, { ...formOf(specs), notes: "made" });
    expect(built.body).toEqual({ ...no, notes: "made" });
    // Chosen with nothing beside it, it is no address either.
    expect(buildCreate(specs, { ...formOf(specs), ship_country: "US" }).body).toEqual(no);
  });

  it("sends the default beside another field of the address of a new record", () => {
    const no = { ship_same_as_address: false };
    const built = buildCreate(specs, { ...formOf(specs), ship_city: "Springfield" });
    expect(built.body).toEqual({ ...no, ship_city: "Springfield", ship_country: "US" });
    // Another country chosen is sent as any value is.
    const chosen = buildCreate(specs, {
      ...formOf(specs),
      ship_city: "Toronto",
      ship_country: "CA",
    });
    expect(chosen.body).toEqual({ ...no, ship_city: "Toronto", ship_country: "CA" });
  });

  it("changes nothing of a record that holds no address, and is no change when the form opens", () => {
    expect(buildPatch(specs, none, formOf(specs, none)).changed).toEqual([]);
    const notes = buildPatch(specs, none, { ...formOf(specs, none), notes: "Dock B" });
    expect(notes.body).toEqual({ row_version: 4, notes: "Dock B" });
  });

  it("sends the default beside the first fields of an address a record did not have", () => {
    const built = buildPatch(specs, none, { ...formOf(specs, none), ship_city: "Springfield" });
    expect(built.body).toEqual({ row_version: 4, ship_city: "Springfield", ship_country: "US" });
  });

  it("leaves a blank country of an address a record holds as it is, read as the default", () => {
    // Sending it would have the server check the state held from before, which a change
    // of anything else of the address lets be (P-321 (5)).
    const held = { ...none, ship_city: "Springfield", ship_state: "Ilinois" };
    expect(buildPatch(specs, held, formOf(specs, held)).changed).toEqual([]);
    const city = buildPatch(specs, held, { ...formOf(specs, held), ship_city: "Shelbyville" });
    expect(city.body).toEqual({ row_version: 4, ship_city: "Shelbyville" });
    // The default chosen again after another is no change of a blank country.
    const back = buildPatch(specs, held, { ...formOf(specs, held), ship_country: "US" });
    expect(back.changed).toEqual([]);
  });

  it("sends the default chosen in place of another country, and blank where no other field is left", () => {
    const canada = { ...none, ship_city: "Toronto", ship_country: "CA" };
    const us = buildPatch(specs, canada, { ...formOf(specs, canada), ship_country: "US" });
    expect(us.body).toEqual({ row_version: 4, ship_country: "US" });
    // The address emptied, the United States chosen alone is no address: it is cleared.
    const emptied = buildPatch(specs, canada, {
      ...formOf(specs, canada),
      ship_city: "",
      ship_country: "US",
    });
    expect(emptied.body).toEqual({ row_version: 4, ship_city: null, ship_country: null });
    // Held so alone from before, and left as it was, it is no change.
    const alone = { ...none, ship_country: "US" };
    expect(buildPatch(specs, alone, formOf(specs, alone)).changed).toEqual([]);
  });

  it("is cleared with the rest of the address as the tick is ticked, and not sent while it is", () => {
    const own = { ...none, ship_city: "Toronto", ship_country: "CA" };
    const ticked = buildPatch(specs, own, { ...formOf(specs, own), ship_same_as_address: true });
    expect(ticked.body).toEqual({
      row_version: 4,
      ship_same_as_address: true,
      ship_city: null,
      ship_country: null,
    });
    const made = buildCreate(specs, {
      ...formOf(specs),
      ship_same_as_address: true,
      ship_city: "typed before the tick",
    });
    expect(made.body).toEqual({ ship_same_as_address: true });
  });

  it("fills what follows it, given what the form held before the change", () => {
    const values = { ...formOf(specs, none), ship_state: "TX" };
    expect(changedValues(specs, values, "ship_country", "CA").ship_state).toBe("");
    expect(changedValues(specs, values, "ship_country", "").ship_state).toBe("TX");
  });
});

describe("an operator and a contact in a form", () => {
  it("holds the person behind an operator as the HID of a contact, and blank as nobody", () => {
    const behind: FieldSpec[] = [{ name: "contact_hid", label: "Person", kind: "contact" }];
    const label = { row_version: 2, contact_hid: "k-lee" };
    // Another person hands the label over; a blank leaves it open.
    expect(buildPatch(behind, label, { contact_hid: "k-priya" }).body).toEqual({
      row_version: 2,
      contact_hid: "k-priya",
    });
    expect(buildPatch(behind, label, { contact_hid: "" }).body).toEqual({
      row_version: 2,
      contact_hid: null,
    });
  });

  // The operator of an item: a label, found by searching, held as its HID.
  const specs: FieldSpec[] = [{ name: "operator_hid", label: "Operator", kind: "operator" }];
  const item = { row_version: 5, operator_hid: "k-lee" };

  it("is held as the HID of the operator, and blank as none", () => {
    expect(formOf(specs, item)).toEqual({ operator_hid: "k-lee" });
    expect(formOf(specs, { operator_hid: null })).toEqual({ operator_hid: "" });
  });

  it("is sent as that HID, and cleared with null, so that the one from above is in force again", () => {
    expect(buildPatch(specs, item, { operator_hid: "k-priya" }).body).toEqual({
      row_version: 5,
      operator_hid: "k-priya",
    });
    expect(buildPatch(specs, item, { operator_hid: "" }).body).toEqual({
      row_version: 5,
      operator_hid: null,
    });
    expect(buildPatch(specs, item, { operator_hid: "k-lee" }).changed).toEqual([]);
    expect(buildCreate(specs, { operator_hid: "" }).body).toEqual({});
  });
});

describe("a colour in a form", () => {
  // 0.9.13: the picker's value, chosen from the grid, by the slider or typed (P-285).
  const specs: FieldSpec[] = [{ name: "colour", label: "Colour", kind: "colour" }];
  const tag = { row_version: 3, colour: "#eeaa00" };

  it("is sent in lower case, as the server keeps it, and blank clears it", () => {
    expect(buildCreate(specs, { colour: " #EEAA00 " }).body).toEqual({ colour: "#eeaa00" });
    expect(buildCreate(specs, { colour: "" }).body).toEqual({});
    expect(buildPatch(specs, tag, { colour: "#1F6FEB" }).body).toEqual({
      row_version: 3,
      colour: "#1f6feb",
    });
    expect(buildPatch(specs, tag, { colour: "" }).body).toEqual({ row_version: 3, colour: null });
    // The same colour in capitals is no change.
    expect(buildPatch(specs, tag, { colour: "#EEAA00" }).changed).toEqual([]);
  });

  it("is refused at the field before anything is sent where it is not #rrggbb", () => {
    expect(buildCreate(specs, { colour: "orange" }).errors.colour).toMatch(/^In the form #1f6feb/);
    expect(buildPatch(specs, tag, { colour: "#eeaa0" }).errors.colour).toMatch(/#1f6feb/);
  });
});

describe("a planned location in a form", () => {
  const specs: FieldSpec[] = [
    { name: "planned_location_hid", label: "Planned location", kind: "planned_location" },
  ];
  const item = { row_version: 3, planned_location_hid: "l-9" };

  it("is held and sent as the HID of the place, and given up with null", () => {
    expect(formOf(specs, item)).toEqual({ planned_location_hid: "l-9" });
    expect(buildPatch(specs, item, { planned_location_hid: "l-10" }).body).toEqual({
      row_version: 3,
      planned_location_hid: "l-10",
    });
    expect(buildPatch(specs, item, { planned_location_hid: "" }).body).toEqual({
      row_version: 3,
      planned_location_hid: null,
    });
    expect(buildCreate(specs, { planned_location_hid: "" }).body).toEqual({});
  });
});

describe("a location in a form", () => {
  const specs: FieldSpec[] = [{ name: "location_hid", label: "Location", kind: "location" }];

  it("is held as the HID of the location, and blank as none", () => {
    expect(formOf(specs, { location_hid: "l-102" })).toEqual({ location_hid: "l-102" });
    expect(formOf(specs, { location_hid: null })).toEqual({ location_hid: "" });
  });

  it("is sent as that HID, and cleared with null, so that a minor item inherits again", () => {
    const item = { row_version: 2, location_hid: "l-102" };
    expect(buildPatch(specs, item, { location_hid: "l-201" }).body).toEqual({
      row_version: 2,
      location_hid: "l-201",
    });
    expect(buildPatch(specs, item, { location_hid: "" }).body).toEqual({
      row_version: 2,
      location_hid: null,
    });
    expect(buildPatch(specs, item, { location_hid: "l-102" }).changed).toEqual([]);
    expect(buildCreate(specs, { location_hid: "" }).body).toEqual({});
  });
});

describe("canonicalDecimal", () => {
  it("drops the zeros that say nothing, by text alone", () => {
    expect(canonicalDecimal("18000.00")).toBe("18000");
    expect(canonicalDecimal("018000.50")).toBe("18000.5");
    expect(canonicalDecimal("0.50")).toBe("0.5");
    expect(canonicalDecimal("0")).toBe("0");
    expect(canonicalDecimal("9007199254740993.070")).toBe("9007199254740993.07");
  });
});

// --- 0.9.25: the rules of a form of details, from what was typedAfterSave.ts (P-374 (2)) ---

const KEPT_SPECS: FieldSpec[] = [
  { name: "name", label: "Name", kind: "text" },
  { name: "comments", label: "Comments", kind: "longtext" },
  { name: "tags", label: "Tags", kind: "set" },
  { name: "is_external", label: "External", kind: "boolean" },
];

const KEPT_RECORD = {
  hid: "ITM-000001",
  row_version: 4,
  name: "edge-a.example.net",
  comments: "first words",
  tags: ["lab"],
  is_external: false,
};

describe("touched", () => {
  it("names the fields that differ from what the form took", () => {
    const taken = formOf(KEPT_SPECS, KEPT_RECORD);
    expect(touched(KEPT_SPECS, taken, taken)).toEqual([]);
    expect(
      touched(KEPT_SPECS, taken, { ...taken, comments: "more", tags: ["lab", "core"] }),
    ).toEqual(["comments", "tags"]);
  });
});

describe("carryTyped", () => {
  it("keeps what was typed after the save and takes the rest from the record read again", () => {
    const taken = formOf(KEPT_SPECS, KEPT_RECORD);
    const typed = { ...taken, comments: "typed after the save" };
    // Someone, or the server, changed the name meanwhile; the person did not.
    const read = { ...KEPT_RECORD, row_version: 5, name: "edge-b.example.net" };
    const values = carryTyped(KEPT_SPECS, taken, typed, read);
    expect(values.comments).toBe("typed after the save");
    expect(values.name).toBe("edge-b.example.net");
  });

  it("is the record read again when nothing was typed", () => {
    const taken = formOf(KEPT_SPECS, KEPT_RECORD);
    const read = { ...KEPT_RECORD, row_version: 5, tags: ["lab", "core"] };
    expect(carryTyped(KEPT_SPECS, taken, taken, read)).toEqual(formOf(KEPT_SPECS, read));
  });
});

describe("changedMeanwhile", () => {
  const taken = formOf(KEPT_SPECS, KEPT_RECORD);
  const typed = { ...taken, name: "edge-mine.example.net", comments: "mine" };

  it("names a kept field that someone else changed meanwhile to something else", () => {
    // Someone saved the name and the tags; the person typed the name and the comments.
    const read = { ...KEPT_RECORD, row_version: 5, name: "edge-theirs.example.net", tags: [] };
    expect(changedMeanwhile(KEPT_SPECS, taken, typed, read)).toEqual(["name"]);
  });

  it("names nothing when the record kept the field, or took what was typed", () => {
    expect(changedMeanwhile(KEPT_SPECS, taken, typed, { ...KEPT_RECORD, row_version: 5 })).toEqual(
      [],
    );
    const same = { ...KEPT_RECORD, row_version: 5, name: "edge-mine.example.net" };
    expect(changedMeanwhile(KEPT_SPECS, taken, typed, same)).toEqual([]);
  });
});

describe("meanwhileNote", () => {
  it("says what the record now has, a choice by its label", () => {
    const choice: FieldSpec = {
      name: "status",
      label: "Status",
      kind: "choice",
      options: [{ value: "in_service", label: "In service" }],
    };
    expect(meanwhileNote(KEPT_SPECS[0] as FieldSpec, "edge-b.example.net")).toBe(
      "Changed, now “edge-b.example.net”. Save replaces it.",
    );
    expect(meanwhileNote(choice, "in_service")).toBe(
      "Changed, now “In service”. Save replaces it.",
    );
    expect(meanwhileNote(KEPT_SPECS[3] as FieldSpec, true)).toBe(
      "Changed, now “Yes”. Save replaces it.",
    );
    expect(meanwhileNote(KEPT_SPECS[0] as FieldSpec, "")).toBe(
      "Changed, now blank. Save replaces it.",
    );
  });
});

// 0.9.27: the page shows the note as a warning, apart from the hint after it (P-387 (2)).
describe("hintParts", () => {
  it("parts the note that withNote puts first from the rest of the hint", () => {
    expect(hintParts(withNote(meanwhileSaid("Room 5"), "Where it stands."))).toEqual([
      "Changed, now “Room 5”. Save replaces it.",
      "Where it stands.",
    ]);
    expect(hintParts(withNote(meanwhileSaid(""), undefined))).toEqual([
      "Changed, now blank. Save replaces it.",
      "",
    ]);
    // A value whose own words end as the note does is named whole.
    expect(hintParts(meanwhileSaid("A. Save replaces it. B"))).toEqual([
      "Changed, now “A. Save replaces it. B”. Save replaces it.",
      "",
    ]);
  });

  it("finds no note in a hint that has none", () => {
    expect(hintParts("Changed, now and then.")).toEqual(["", "Changed, now and then."]);
    expect(hintParts("Below zero for a credit.")).toEqual(["", "Below zero for a credit."]);
  });
});

describe("savedRecord", () => {
  it("is what was sent over the record, with the version the server answered", () => {
    const before = { ...KEPT_RECORD, comments: null };
    const after = savedRecord(before, { row_version: 4, comments: "first words" }, KEPT_RECORD);
    expect(after.row_version).toBe(4);
    expect(after.comments).toBe("first words");
    // The next change goes with that version, and holds only what is new.
    const next = buildPatch<{ row_version: number }>(KEPT_SPECS, after, {
      ...formOf(KEPT_SPECS, after),
      name: "edge-c.example.net",
    });
    expect(next.body).toEqual({ row_version: 4, name: "edge-c.example.net" });
  });

  it("leaves the record as it was when the answer has no version", () => {
    expect(savedRecord(KEPT_RECORD, { row_version: 4, name: "x" }, null)).toBe(KEPT_RECORD);
    expect(savedRecord(KEPT_RECORD, { row_version: 4, name: "x" }, { ok: true })).toBe(KEPT_RECORD);
  });
});
