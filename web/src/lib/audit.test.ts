import { describe, expect, it } from "vitest";
import { actorLabel, actorWords, changesWords, deletedRecords, isDeleted } from "./audit";

const GROUP = "01a1f0e8-0000-7000-8000-000000000001";
const ITEM = "01a1f0e8-0000-7000-8000-000000000002";

describe("the records the audit trail on show says were deleted", () => {
  const events = [
    { action: "delete", record_type: "device_group", record_hid: GROUP },
    { action: "update", record_type: "device_group", record_hid: GROUP },
    { action: "create", record_type: "device_group", record_hid: GROUP },
    { action: "create", record_type: "item", record_hid: ITEM },
    { action: "sign_in", record_type: "user", record_hid: null },
  ];
  const gone = deletedRecords(events);

  it("are those of an event of the action delete, and every event of them", () => {
    for (const event of events.slice(0, 3)) expect(isDeleted(gone, event)).toBe(true);
  });

  it("are not a record that no event held deletes, nor an event that names none", () => {
    for (const event of events.slice(3)) expect(isDeleted(gone, event)).toBe(false);
  });

  it("are told apart by their kind as well as their HID", () => {
    expect(isDeleted(gone, { action: "create", record_type: "item", record_hid: GROUP })).toBe(
      false,
    );
  });
});

describe("who acted, as the Audit page offers them (P-296)", () => {
  it("still offers a retired account, marked", () => {
    expect(actorLabel({ username: "klee", record_status: "retired" })).toBe("klee (retired)");
    expect(actorLabel({ username: "klee", record_status: "active" })).toBe("klee");
    expect(actorLabel({ username: "sokafor" })).toBe("sokafor");
  });

  it("marks an agent with the person answerable for it (P-316)", () => {
    const sam = { username: "sam" };
    expect(actorLabel({ username: "agent-reconcile", kind: "agent", answerable: sam })).toBe(
      "agent-reconcile (agent, for sam)",
    );
    expect(
      actorLabel({
        username: "agent-reconcile",
        kind: "agent",
        answerable: sam,
        record_status: "retired",
      }),
    ).toBe("agent-reconcile (retired agent, for sam)");
    // Review 11: whoever is retired is said so.
    expect(
      actorLabel({
        username: "agent-reconcile",
        kind: "agent",
        answerable: { username: "rex", record_status: "retired" },
      }),
    ).toBe("agent-reconcile (agent, for rex, who is retired)");
    expect(actorLabel({ username: "svc-sync", kind: "service", answerable: null })).toBe(
      "svc-sync",
    );
  });
});

describe("who made a change, as a history writes it (P-316)", () => {
  const event = { actor_hid: "U1", actor_name: "agent-reconcile", for_hid: "U2" };
  it("writes an agent's change with the person it was for", () => {
    expect(actorWords({ ...event, actor_kind: "agent", for_name: "sam" })).toBe(
      "agent-reconcile for sam",
    );
  });

  it("writes anybody else's by the username alone, and the system's as nobody", () => {
    expect(actorWords({ ...event, actor_name: "klee", actor_kind: "person", for_name: null })).toBe(
      "klee",
    );
    // An agent's event of before 0.9.17 has no person: the username alone.
    expect(actorWords({ ...event, actor_kind: "agent", for_name: null })).toBe("agent-reconcile");
    expect(actorWords({ actor_hid: null, actor_name: null, actor_kind: null })).toBeNull();
  });
});

describe("changesWords", () => {
  const made = (field: string, value: unknown) => ({ field, old: null, new: value });
  const gone = (field: string, value: unknown) => ({ field, old: value, new: null });
  const HID = "01a2aa08-abc8-72b9-9fe0-1d9cb551caa7";

  it("says what a value was and what it is, also one that was set or cleared", () => {
    expect(changesWords([{ field: "record_status", old: "active", new: "retired" }])).toBe(
      "record status: active → retired",
    );
    expect(changesWords([made("asset_tag", "ATa1")])).toBe("asset tag: (none) → ATa1");
    expect(changesWords([gone("asset_tag", "ATa1")])).toBe("asset tag: ATa1 → (none)");
  });

  it("gives what a removed record was, its name first, and counts no field that was blank", () => {
    expect(
      changesWords([
        gone("circuit_hid", HID),
        gone("description", "Port"),
        gone("monthly_cost", "1250"),
      ]),
    ).toBe("description: Port → (none), monthly cost: 1250 → (none) and 1 more");
    expect(
      changesWords([
        { field: "comments", old: null, new: null },
        gone("hostname", "core-1"),
        { field: "tags", old: [], new: [] },
        { field: "notes", old: "", new: null },
      ]),
    ).toBe("hostname: core-1 → (none)");
    expect(changesWords([{ field: "comments", old: null, new: null }])).toBe("no value");
  });

  it("says what was put into a list and what was taken out", () => {
    expect(changesWords([{ field: "tags", old: ["core"], new: ["core", "lab"] }])).toBe(
      "tags: + lab",
    );
    expect(changesWords([{ field: "tags", old: ["core", "lab"], new: ["wan"] }])).toBe(
      "tags: + wan, − core, − lab",
    );
    expect(changesWords([{ field: "tags", old: ["lab"], new: [] }])).toBe("tags: − lab");
  });

  it("tells a value that is no words for a person as set, cleared or changed", () => {
    expect(changesWords([made("location_hid", HID)])).toBe("location set");
    expect(changesWords([gone("location_hid", HID)])).toBe("location cleared");
    expect(changesWords([{ field: "notes", old: "a", new: "x".repeat(41) }])).toBe("notes changed");
    expect(changesWords([{ field: "active", old: { demand: "1" }, new: { demand: "2" } }])).toBe(
      "active changed",
    );
  });

  it("gives the values of a record that was made, its name first, as many as a line holds", () => {
    expect(
      changesWords([
        made("a_location_hid", HID),
        made("z_note", "demarc"),
        made("notes", "x".repeat(41)),
        made("name", "Site-1 MPLS"),
      ]),
    ).toBe("name Site-1 MPLS, z note demarc, a location, notes");
    expect(
      changesWords([
        made("name", "n".repeat(40)),
        made("z_note", "z".repeat(40)),
        made("speed", 1),
      ]),
    ).toBe(`name ${"n".repeat(40)} and 2 more`);
    expect(changesWords([{ created: 3, with_errors: 0 }])).toBe("created 3, with errors 0");
  });

  it("says nothing of an event that changed nothing", () => {
    expect(changesWords([])).toBe("");
    expect(changesWords(null)).toBe("");
  });
});
