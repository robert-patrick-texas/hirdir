import { describe, expect, it } from "vitest";
import {
  buildMembers,
  defaultRole,
  groupTypeLabel,
  HOST_ALONE_ROW,
  isGroupType,
  MANAGED_AS,
  managedAsText,
  memberSpecs,
  membershipText,
  nextPosition,
  ownerDisputed,
  type PendingMember,
  roleLabel,
  roleOptions,
  rolesOf,
  serialSourceText,
  stackProblem,
  takesTheMark,
} from "./groups";
import { buildPatch, formOf } from "./patch";

const ONE = "0193a1f4-0000-7000-8000-000000000001";
const TWO = "0193a1f4-0000-7000-8000-000000000002";

function pending(item_hid: string, role: string, position = ""): PendingMember {
  return { item_hid, name: `site2-sw-${item_hid.slice(-1)}`, role, position };
}

describe("types and roles", () => {
  it("names the four types, and shows one it does not know as sent", () => {
    expect(groupTypeLabel("controller_domain")).toBe("Controller domain");
    expect(groupTypeLabel("fabric")).toBe("fabric");
    expect(isGroupType("stack")).toBe(true);
    expect(isGroupType("fabric")).toBe(false);
  });

  it("offers each type its own roles, the usual one first", () => {
    expect([...rolesOf("stack")]).toEqual(["member", "master"]);
    expect([...rolesOf("cluster")]).toEqual(["member", "active", "standby"]);
    expect([...rolesOf("controller_domain")]).toEqual(["endpoint", "controller"]);
    expect([...rolesOf("custom")]).toEqual(["member"]);
    expect(defaultRole("controller_domain")).toBe("endpoint");
    expect(defaultRole("stack")).toBe("member");
    expect(roleOptions("stack")).toEqual([
      { value: "member", label: "Member" },
      { value: "master", label: "Intended master" },
    ]);
  });

  it("writes a role and a membership for people", () => {
    expect(roleLabel("standby")).toBe("Standby");
    expect(roleLabel("witness")).toBe("witness");
    expect(roleLabel("master")).toBe("Intended master");
    expect(membershipText({ role: "master", position: 1 })).toBe("Intended master, position 1");
    expect(membershipText({ role: "endpoint", position: null })).toBe("Endpoint");
    expect(membershipText({ role: "member", position: 0 })).toBe("Member, position 0");
  });
});

describe("ownerDisputed", () => {
  it("is true only when a member has another owner in force", () => {
    expect(ownerDisputed({ members_disagree: ["owner_hid"] })).toBe(true);
    expect(ownerDisputed({ members_disagree: [] })).toBe(false);
    expect(ownerDisputed({ members_disagree: ["location_hid"] })).toBe(false);
  });
});

// 0.9.27: the server refuses a membership's blank day it joined, so the form refuses it at
// the field before anything is sent, of a current membership and of one that has ended.
describe("memberSpecs", () => {
  it("need the day a membership joined", () => {
    const member = {
      row_version: 3,
      role: "member",
      position: 2,
      joined_on: "2026-01-05",
      left_on: null,
    } as Record<string, unknown> & { row_version: number };
    for (const [type, ended] of [
      ["stack", false],
      ["cluster", true],
    ] as const) {
      const specs = memberSpecs(type, ended);
      const values = { ...formOf(specs, member), joined_on: "" };
      expect(buildPatch(specs, member, values).errors).toEqual({ joined_on: "Must not be blank." });
    }
  });
});

describe("nextPosition", () => {
  it("is one past the highest, and 1 for a group with none", () => {
    expect(nextPosition([1, 2, 3])).toBe(4);
    expect(nextPosition([4, null, 2])).toBe(5);
    expect(nextPosition([])).toBe(1);
    expect(nextPosition([null, undefined])).toBe(1);
  });
});

describe("buildMembers", () => {
  it("sends no member known by its host name alone with the box ticked, and says why by its row (P-243)", () => {
    const alone = {
      ...pending(ONE, "member", "1"),
      drop: true,
      joining: { hostname: "vm-app-06" },
    };
    const built = buildMembers("stack", [alone]);
    expect(built.members).toEqual([]);
    expect(built.errors[ONE]).toBe(HOST_ALONE_ROW);
    // Unticked, it keeps its host name, and is sent.
    expect(buildMembers("stack", [{ ...alone, drop: false }]).members).toHaveLength(1);
    // Known by its serial number with its model, it is sent with the box.
    const known = {
      ...alone,
      joining: { ...alone.joining, serial_number: "S1", catalog_entry_hid: "c" },
    };
    expect(buildMembers("stack", [known]).errors).toEqual({});
  });

  it("sends every item chosen, with its role and its position, in one list", () => {
    const built = buildMembers("stack", [pending(ONE, "master", "1"), pending(TWO, "member", "2")]);
    expect(built.errors).toEqual({});
    expect(built.members).toEqual([
      { item_hid: ONE, role: "master", position: 1 },
      { item_hid: TWO, role: "member", position: 2 },
    ]);
  });

  it("sends the stack's name and place, and the standing, only for a member of a stack ticked (P-217)", () => {
    const spare = {
      ...pending(ONE, "member", "5"),
      drop: true,
      disposition: "Production",
      online: "true",
    };
    expect(buildMembers("stack", [spare]).members).toEqual([
      {
        item_hid: ONE,
        role: "member",
        position: 5,
        drop_identity: true,
        disposition: "Production",
        expected_online: true,
      },
    ]);
    // Unticked, nothing of the item is sent; and a cluster has no box.
    expect(buildMembers("stack", [{ ...spare, drop: false }]).members).toEqual([
      { item_hid: ONE, role: "member", position: 5 },
    ]);
    expect(buildMembers("cluster", [{ ...spare, position: "" }]).members).toEqual([
      { item_hid: ONE, role: "member" },
    ]);
    // Blank is as it is.
    expect(buildMembers("stack", [{ ...spare, disposition: "", online: "" }]).members).toEqual([
      { item_hid: ONE, role: "member", position: 5, drop_identity: true },
    ]);
  });

  it("leaves a blank position out, and names the day when one was given", () => {
    const built = buildMembers("controller_domain", [pending(ONE, "endpoint")], "2026-11-02");
    expect(built.members).toEqual([{ item_hid: ONE, role: "endpoint", joined_on: "2026-11-02" }]);
  });

  it("refuses a position that is no whole number, by the item it was typed for", () => {
    const built = buildMembers("stack", [
      pending(ONE, "master", "1"),
      pending(TWO, "member", "two"),
    ]);
    expect(built.members).toEqual([{ item_hid: ONE, role: "master", position: 1 }]);
    expect(built.errors).toEqual({ [TWO]: "A whole number from 0 to 10000, or blank." });
    expect(buildMembers("stack", [pending(ONE, "member", "10001")]).errors[ONE]).toBeDefined();
    expect(buildMembers("stack", [pending(ONE, "member", "-1")]).errors[ONE]).toBeDefined();
  });

  it("refuses a role the type of group does not have", () => {
    const built = buildMembers("cluster", [pending(ONE, "master")]);
    expect(built.members).toEqual([]);
    expect(built.errors).toEqual({ [ONE]: "One of Member, Active, Standby." });
  });
});

describe("stackProblem", () => {
  it("has nothing to say of another type of group, nor of a stack with no member", () => {
    expect(stackProblem("cluster", ["member"])).toBe("");
    expect(stackProblem("cluster", ["master", "master"])).toBe("");
    expect(stackProblem("stack", [])).toBe("");
  });

  it("lets a stack stand with no master: the intended master is optional", () => {
    expect(stackProblem("stack", ["member"])).toBe("");
    expect(stackProblem("stack", ["member", "member", "member"])).toBe("");
  });

  it("lets a stack be one switch alone, with a master or without", () => {
    expect(stackProblem("stack", ["master"])).toBe("");
    expect(stackProblem("stack", ["member"])).toBe("");
  });

  it("lets one of the members be marked as the intended master", () => {
    expect(stackProblem("stack", ["master", "member"])).toBe("");
    expect(stackProblem("stack", ["member", "member", "master", "member"])).toBe("");
  });

  it("says that one request names at most one intended master", () => {
    expect(stackProblem("stack", ["master", "master"])).toMatch(/at most one intended master/);
    expect(stackProblem("stack", ["master", "member", "master"])).toMatch(
      /at most one intended master/,
    );
  });
});

describe("takesTheMark", () => {
  it("is true when a new intended master joins a stack that has one", () => {
    expect(takesTheMark("stack", ["master", "member"], ["master"])).toBe(true);
  });

  it("is false when the stack has none, when none is added, and for another type", () => {
    expect(takesTheMark("stack", ["member"], ["master"])).toBe(false);
    expect(takesTheMark("stack", ["master"], ["member"])).toBe(false);
    expect(takesTheMark("stack", [], [])).toBe(false);
    expect(takesTheMark("cluster", ["master"], ["master"])).toBe(false);
  });
});

describe("how a cluster is managed", () => {
  it("offers the three ways, each with a short name and an explanation", () => {
    expect(MANAGED_AS.map((way) => way.value)).toEqual(["one", "members", "members_and_cluster"]);
    expect(MANAGED_AS.map((way) => way.label)).toEqual([
      "One managed node",
      "One for each member",
      "Its members and a node of its own",
    ]);
    for (const way of MANAGED_AS) expect(way.explained, way.value).toMatch(/manage/);
    expect(MANAGED_AS[0]?.explained).toMatch(/one device on the network/);
    expect(MANAGED_AS[1]?.explained).toMatch(/managed at its own address/);
    expect(MANAGED_AS[2]?.explained).toMatch(/one more managed node/);
  });

  it("says in a few words how many managed nodes each is", () => {
    expect(managedAsText("one")).toBe("One managed node");
    expect(managedAsText("members")).toBe("One managed node for each member");
    expect(managedAsText("members_and_cluster")).toBe(
      "One managed node for each member, and one more for the cluster itself",
    );
    expect(managedAsText(null)).toBe("");
    expect(managedAsText("mesh")).toBe("mesh");
  });
});

describe("serialSourceText", () => {
  it("says which master the serial number of a stack is read from", () => {
    expect(serialSourceText("observed")).toBe("read from the master that is seen");
    expect(serialSourceText("intended")).toBe("read from the intended master");
    expect(serialSourceText(null)).toBe("");
  });
});
