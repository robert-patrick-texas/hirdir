import { describe, expect, it } from "vitest";
import { buildBulk, HOST } from "./bulk";
import { knownAbove, ownerSource } from "./descent";
import {
  bulkHost,
  contextSerial,
  GROUP_REVIEW_REASONS,
  type HostRef,
  hostClearedHint,
  hostedRows,
  hostFields,
  hostHint,
  hostIsGone,
  hostItemOption,
  hostMadeText,
  hostPath,
  hostSpecs,
  hostValue,
  hostWhat,
  mayHost,
  parentAsHostBody,
  REVIEW_REASONS,
  reviewsText,
  runsOnHost,
  sentHost,
} from "./hosting";
import { operatorSource } from "./operators";
import { CATALOG_KINDS, optionLabel } from "./options";
import {
  asked,
  atFields,
  buildCreate,
  buildPatch,
  changedValues,
  formOf,
  localMoment,
} from "./patch";

const server: HostRef = {
  item_hid: "srv-1",
  group_hid: null,
  name: "site2-esx-01",
  pid: "EX-SRV-1",
  lifecycle_state: "Prod",
  record_status: "active",
  type: null,
};
const cluster: HostRef = {
  item_hid: null,
  group_hid: "cl-1",
  name: "site2-esx-cluster",
  pid: null,
  lifecycle_state: null,
  record_status: "active",
  type: "cluster",
};

describe("the kinds", () => {
  it("runs on a host for a virtual machine, a virtual context and a container alone", () => {
    expect(["virtual_machine", "virtual_context", "container"].every(runsOnHost)).toBe(true);
    expect(runsOnHost("hardware")).toBe(false);
    expect(runsOnHost(null)).toBe(false);
  });

  it("labels each of the six kinds", () => {
    expect(CATALOG_KINDS.map((kind) => optionLabel(CATALOG_KINDS, kind.value))).toEqual([
      "Hardware",
      "Virtual machine",
      "Virtual context",
      "Container",
      "Software",
      "Service",
    ]);
  });

  it("hosts on hardware, a virtual machine, or an item of no model", () => {
    expect(mayHost("hardware")).toBe(true);
    expect(mayHost("virtual_machine")).toBe(true);
    expect(mayHost(null)).toBe(true);
    expect(mayHost("container")).toBe(false);
    expect(mayHost("virtual_context")).toBe(false);
    expect(mayHost("software")).toBe(false);
  });
});

describe("a host as a link", () => {
  it("leads to an item's page or a group's", () => {
    expect(hostPath(server)).toBe("/items/srv-1");
    expect(hostPath(cluster)).toBe("/groups/cl-1");
  });

  it("says which record it is", () => {
    expect(hostWhat(server)).toBe("an item");
    expect(hostWhat(cluster)).toBe("a cluster");
    expect(hostWhat({ type: "stack" })).toBe("a stack");
    expect(hostHint(server)).toBe("An item, EX-SRV-1");
  });

  it("is gone when retired or out of the team's hands", () => {
    expect(hostIsGone(server)).toBe(false);
    expect(hostIsGone({ ...server, record_status: "retired" })).toBe(true);
    expect(hostIsGone({ ...server, lifecycle_state: "Released" })).toBe(true);
    expect(hostHint({ ...server, lifecycle_state: "Archived" })).toContain(
      "out of the team's hands",
    );
  });

  it("says a value from an item it runs on is from the host, a link to the item", () => {
    expect(
      operatorSource({ source: "host", source_hid: "srv-1", source_label: "site2-esx-01" }),
    ).toEqual({ text: "the host site2-esx-01", path: "/items/srv-1" });
    // An item above the host, as a chassis of a blade, is an item too.
    expect(
      operatorSource({ source: "host", source_hid: "chassis-1", source_label: "site2-ch-01" }),
    ).toEqual({ text: "the host site2-ch-01", path: "/items/chassis-1" });
    const known = knownAbove({ parent: null, groups: [], host: server });
    expect(ownerSource({ value: "own-1", source: "host", source_hid: "srv-1" }, known)).toEqual({
      text: "the host site2-esx-01",
      path: "/items/srv-1",
    });
  });

  it("names the record an owner came from by the label the server sends", () => {
    // A container two levels down: the server above holds it, which the item does not name.
    const known = knownAbove({ parent: null, groups: [], host: server });
    expect(
      ownerSource(
        { value: "own-1", source: "host", source_hid: "srv-0", source_label: "site2-esx-00" },
        known,
      ),
    ).toEqual({ text: "the host site2-esx-00", path: "/items/srv-0" });
    expect(
      ownerSource(
        { value: "own-1", source: "device_group", source_hid: "cl-9", source_label: "site2-c9" },
        [],
      ),
    ).toEqual({ text: "the group site2-c9", path: "/groups/cl-9" });
  });

  it("says a value from a cluster it runs on is from the group, a link to the group", () => {
    // A container in a virtual machine on a cluster: the cluster holds it, a group.
    expect(
      operatorSource({
        source: "device_group",
        source_hid: "cl-1",
        source_label: "site2-esx-cluster",
      }),
    ).toEqual({ text: "the group site2-esx-cluster", path: "/groups/cl-1" });
    const known = knownAbove({ parent: null, groups: [], host: cluster });
    expect(
      ownerSource({ value: "own-1", source: "device_group", source_hid: "cl-1" }, known),
    ).toEqual({ text: "the group site2-esx-cluster", path: "/groups/cl-1" });
  });
});

describe("the one field of a form for an item or a group", () => {
  it("holds which and the HID", () => {
    expect(hostValue({ host_item_hid: "srv-1", host_group_hid: null })).toBe("item:srv-1");
    expect(hostValue({ host_item_hid: null, host_group_hid: "cl-1" })).toBe("group:cl-1");
    expect(hostValue({})).toBe("");
  });

  it("is sent as one field set and the other cleared", () => {
    expect(hostFields("group:cl-1")).toEqual({ host_item_hid: null, host_group_hid: "cl-1" });
    expect(sentHost({ row_version: 3, host_hid: "item:srv-1" })).toEqual({
      row_version: 3,
      host_item_hid: "srv-1",
      host_group_hid: null,
    });
    expect(sentHost({ row_version: 3, host_hid: null })).toEqual({
      row_version: 3,
      host_item_hid: null,
      host_group_hid: null,
    });
    // A new item sends only the one given, and a body without it is sent as it is.
    expect(sentHost({ hostname: "a", host_hid: "group:cl-1" }, true)).toEqual({
      hostname: "a",
      host_group_hid: "cl-1",
    });
    expect(sentHost({ hostname: "a" })).toEqual({ hostname: "a" });
  });

  it("is asked for while the model chosen is of a kind that runs on a host", () => {
    const kinds: Record<string, string> = { vm: "virtual_machine", sw: "hardware" };
    const specs = hostSpecs({ kindOf: (hid) => kinds[hid] });
    const host = specs.find((spec) => spec.name === "host_hid");
    expect(host?.when?.({ catalog_entry_hid: "vm" })).toBe(true);
    expect(host?.when?.({ catalog_entry_hid: "sw" })).toBe(false);
    expect(host?.when?.({ catalog_entry_hid: "" })).toBe(false);
    // The moment seen is asked for once an item seen is chosen.
    const at = specs.find((spec) => spec.name === "host_observed_at");
    expect(at?.when?.({ catalog_entry_hid: "vm", observed_host_hid: "" })).toBe(false);
    expect(at?.when?.({ catalog_entry_hid: "vm", observed_host_hid: "srv-1" })).toBe(true);
  });

  it("fills the moment seen with now as the item seen is chosen, and clears it with it", () => {
    const specs = hostSpecs({ kindOf: () => "virtual_machine" });
    const values = formOf(specs);
    const chosen = changedValues(specs, values, "observed_host_hid", "srv-1");
    expect(chosen.observed_host_hid).toBe("srv-1");
    expect(chosen.host_observed_at).toBe(localMoment(new Date()));
    expect(changedValues(specs, chosen, "observed_host_hid", "").host_observed_at).toBe("");
  });

  it("clears the host of an item whose model is made of a kind that runs on none", () => {
    const kinds: Record<string, string> = { vm: "virtual_machine", sw: "hardware" };
    const specs = [
      { name: "catalog_entry_hid", label: "Catalog entry", kind: "entry" as const },
      ...hostSpecs({ kindOf: (hid) => kinds[hid] }),
    ];
    const record = {
      row_version: 4,
      catalog_entry_hid: "vm",
      host_hid: "item:srv-1",
      observed_host_hid: null,
      host_observed_at: null,
    };
    const built = buildPatch(specs, record, { ...formOf(specs, record), catalog_entry_hid: "sw" });
    expect(built.body).toEqual({ row_version: 4, catalog_entry_hid: "sw", host_hid: null });
  });

  it("clears what it was seen on with the host, and says so beneath the model first", () => {
    const kinds: Record<string, string> = { vm: "virtual_machine", sw: "hardware" };
    const facts = {
      kindOf: (hid: string) => kinds[hid],
      host: server,
      observed: { hid: "srv-1", label: "site2-esx-01" },
    };
    const specs = [
      { name: "catalog_entry_hid", label: "Catalog entry", kind: "entry" as const },
      ...hostSpecs(facts),
    ];
    const record = {
      row_version: 4,
      catalog_entry_hid: "vm",
      host_hid: "item:srv-1",
      observed_host_hid: "srv-1",
      host_observed_at: "2026-11-18T09:30:00Z",
    };
    const values = { ...formOf(specs, record), catalog_entry_hid: "sw" };
    const built = buildPatch(specs, record, values);
    expect(sentHost(built.body)).toEqual({
      row_version: 4,
      catalog_entry_hid: "sw",
      host_item_hid: null,
      host_group_hid: null,
      observed_host_hid: null,
      host_observed_at: null,
    });
    expect(hostClearedHint(facts, values)).toMatch(/saving clears what the item runs on/);
    expect(hostClearedHint(facts, { catalog_entry_hid: "vm" })).toBeUndefined();
    // An item that names no host and was seen on none is told nothing.
    expect(hostClearedHint({ kindOf: facts.kindOf }, values)).toBeUndefined();
  });

  it("puts a refusal of either field of the server at the one field", () => {
    const specs = hostSpecs({ kindOf: () => "virtual_machine" });
    expect(atFields(specs, { host_group_hid: "is retired", name: "x" })).toEqual({
      host_hid: "is retired",
      name: "x",
    });
  });

  it("sends a moment with its zone, and takes one to the minute", () => {
    const specs = hostSpecs({ kindOf: () => "virtual_machine" });
    const values = {
      catalog_entry_hid: "vm",
      host_hid: "",
      observed_host_hid: "srv-1",
      host_observed_at: "2026-11-18T09:30",
    };
    const built = buildCreate(specs, values);
    expect(built.body).toEqual({
      observed_host_hid: "srv-1",
      host_observed_at: new Date("2026-11-18T09:30").toISOString(),
    });
    expect(buildCreate(specs, { ...values, host_observed_at: "soon" }).errors).toHaveProperty(
      "host_observed_at",
    );
    expect(localMoment("2026-11-18T09:30:41.5Z")).toBe(
      localMoment(new Date("2026-11-18T09:30:00Z")),
    );
  });
});

describe("a machine entered as installed in its server", () => {
  it("is made to run on it, out of its parent, in one request", () => {
    expect(parentAsHostBody({ row_version: 2, parent_item_hid: "srv-1", position: null })).toEqual({
      row_version: 2,
      host_item_hid: "srv-1",
      parent_item_hid: null,
    });
    expect(
      parentAsHostBody({ row_version: 2, parent_item_hid: "srv-1", position: "Bay 3" }),
    ).toHaveProperty("position", null);
  });
});

describe("what a press that names a host says after (P-252)", () => {
  const stackRef: HostRef = { ...cluster, group_hid: "stk-1", name: "site2-stk-1", type: "stack" };

  it("names the host the server answered, the stack for a member sent, and the member seen", () => {
    const answer = {
      hostname: "site2-n7k-01-vdc2",
      host: stackRef,
      observed_host: { hid: "sw-2", name: "site2-sw-02" },
    };
    expect(hostMadeText(answer, "sw-2")).toBe(
      "site2-stk-1 is now the host of site2-n7k-01-vdc2, a stack; it was seen on site2-sw-02, a member of it.",
    );
  });

  it("names the item sent where the server kept it", () => {
    const answer = { hostname: "site2-n7k-01-vdc2", host: server, observed_host: null };
    expect(hostMadeText(answer, "srv-1")).toBe(
      "site2-esx-01 is now the host of site2-n7k-01-vdc2.",
    );
  });
});

describe("a member of a stack offered as a host (P-252)", () => {
  it("says it is in the stack, at its position, and that it names the stack", () => {
    const member = hostItemOption({
      hid: "sw-2",
      hostname: "site2-sw-02",
      groups: [{ type: "stack", name: "site2-stk-1", position: 2 }],
    });
    expect(member.value).toBe("item:sw-2");
    expect(member.label).toBe(
      "site2-sw-02 · in the stack site2-stk-1, position 2: names the stack site2-stk-1 as the host",
    );
    // A member of a cluster is a host itself.
    expect(
      hostItemOption({
        hid: "esx-1",
        hostname: "site2-esx-01",
        groups: [{ type: "cluster", name: "site2-esx-cluster", position: null }],
      }).label,
    ).toBe("site2-esx-01 · an item");
  });
});

describe("the serial number of a virtual context in its form (P-251)", () => {
  const kinds: Record<string, string> = { vdc: "virtual_context", vm: "virtual_machine" };
  const serial = {
    name: "serial_number",
    label: "Serial number",
    kind: "text" as const,
    ...contextSerial({
      kindOf: (hid) => kinds[hid],
      hostThen: "item:n7k",
      hostSerial: "EXN7K0001",
    }),
  };

  it("is its host's, shown and not sent, where it has a host", () => {
    const values = { catalog_entry_hid: "vdc", host_hid: "item:n7k", serial_number: "" };
    expect(serial.shownAs?.(values)).toMatch(/^EXN7K0001, the serial number of its host/);
    expect(asked(serial, values)).toBe(false);
    // Another host chosen: its serial number is known once saved.
    expect(serial.shownAs?.({ ...values, host_hid: "item:other" })).toMatch(
      /shown once it is saved/,
    );
  });

  it("may be typed where it has none, and says it names its host", () => {
    const values = { catalog_entry_hid: "vdc", host_hid: "", serial_number: "EXN7K0001" };
    expect(serial.shownAs?.(values)).toBeUndefined();
    expect(asked(serial, values)).toBe(true);
    expect(serial.hintFrom?.(values)).toMatch(/names its host/);
    // A virtual machine keeps a serial number of its own.
    expect(serial.hintFrom?.({ ...values, catalog_entry_hid: "vm" })).toBeUndefined();
  });
});

describe("what runs on a record", () => {
  it("is listed each once, in the order sent, with its depth", () => {
    const item = (hid: string) => ({ hid }) as never;
    const rows = hostedRows([
      { depth: 1, host_hid: "srv-1", item: item("vm-1") },
      { depth: 2, host_hid: "vm-1", item: item("ctr-1") },
      { depth: 1, host_hid: "srv-1", item: item("vm-1") },
    ]);
    expect(rows.map((row) => [(row.item as { hid: string }).hid, row.depth])).toEqual([
      ["vm-1", 1],
      ["ctr-1", 2],
    ]);
  });
});

describe("what is to be looked at", () => {
  it("is said in words, with what each is about", () => {
    expect(reviewsText([])).toBe("");
    // 0.9.20: what was seen is not the hardware on record (P-336).
    expect(reviewsText([{ reason: "hardware_differs", about: null }])).toBe("Other hardware seen");
    expect(REVIEW_REASONS.map((one) => one.value)).toEqual([
      "no_host",
      "host_gone",
      "not_reported",
      "hardware_differs",
    ]);
    expect(
      reviewsText([
        { reason: "no_host", about: null },
        {
          reason: "not_reported",
          about: { hid: "sys", record_type: "external_system", label: "Example vCenter" },
        },
      ]),
    ).toBe("Names no host; Not reported: Example vCenter");
  });

  it("is said of a device group in the same words, with the reasons it may have (P-350)", () => {
    expect(GROUP_REVIEW_REASONS.map((one) => one.value)).toEqual([
      "not_reported",
      "members_differ",
    ]);
    expect(reviewsText([{ reason: "members_differ", about: null }])).toBe("Other members seen");
    expect(
      reviewsText([
        {
          reason: "not_reported",
          about: { hid: "sys", record_type: "external_system", label: "Example NMS" },
        },
      ]),
    ).toBe("Not reported: Example NMS");
  });
});

describe("a bulk edit of the host", () => {
  const fields = [{ name: HOST, label: "Host", kind: "host" as const, clearable: true }];
  const rows = { hids: ["vm-1", "vm-2"] };
  const draft = (value: string, clear = false) => ({
    lines: [{ name: HOST, clear, value }],
    reason: "",
    addTags: [],
    removeTags: [],
  });

  it("sets an item by its HID, and a stack or a cluster by its name", () => {
    expect(buildBulk(fields, draft("item:srv-1"), rows).body.set).toEqual({ host: "srv-1" });
    expect(
      buildBulk(fields, draft("group:cl-1"), rows, {}, { "group:cl-1": "site2-esx-cluster" }).body
        .set,
    ).toEqual({ host_group: "site2-esx-cluster" });
    expect(bulkHost("group:cl-1", undefined)).toBeNull();
    expect(buildBulk(fields, draft("group:cl-1"), rows).errors).toHaveProperty(HOST);
  });

  it("clears both where it is cleared", () => {
    expect(buildBulk(fields, draft("", true), rows).body.set).toEqual({
      host: null,
      host_group: null,
    });
  });
});
