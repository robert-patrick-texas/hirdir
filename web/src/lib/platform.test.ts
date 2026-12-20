import { describe, expect, it } from "vitest";
import type { Schemas } from "../api/client";
import { PLATFORM_LIST, platformHint, platformLabel, platformText } from "./platform";

type InForce = Schemas["EffectiveValue"];

const MODEL = "0193a1f4-0000-7000-8000-0000000000e1";
const ITEM = "0193a1f4-0000-7000-8000-0000000000a1";

function choice(value: string, label: string, active = true): Schemas["ChoiceOut"] {
  return {
    hid: `hid-${value}`,
    list: PLATFORM_LIST,
    value,
    label,
    sort: 0,
    active,
    row_version: 1,
    created_at: "2026-03-01T12:00:00Z",
    updated_at: "2026-03-01T12:00:00Z",
  };
}

const CHOICES = [
  choice("cisco_ios", "Cisco IOS and IOS XE"),
  choice("cisco_nxos", "Cisco NX-OS"),
  choice("vendor_os", "Vendor OS", false),
];

const fromModel: InForce = { value: "cisco_ios", source: "catalog", source_hid: MODEL };
const own: InForce = { value: "cisco_nxos", source: "own", source_hid: ITEM };
const none: InForce = { value: null, source: "none", source_hid: null };

describe("the platform in words", () => {
  it("names a platform by the label of its list, an inactive one too", () => {
    expect(platformLabel(CHOICES, "cisco_ios")).toBe("Cisco IOS and IOS XE");
    expect(platformLabel(CHOICES, "vendor_os")).toBe("Vendor OS");
    // One the list does not know is shown as it is, and none is blank.
    expect(platformLabel(CHOICES, "linux")).toBe("linux");
    expect(platformLabel(CHOICES, null)).toBe("");
    expect(platformLabel(undefined, "cisco_ios")).toBe("cisco_ios");
  });

  it("gives the platform in force by its label, its own or its model's, and blank for none", () => {
    expect(platformText(CHOICES, fromModel)).toBe("Cisco IOS and IOS XE");
    expect(platformText(CHOICES, own)).toBe("Cisco NX-OS");
    expect(platformText(CHOICES, none)).toBe("");
    expect(platformText(CHOICES, undefined)).toBe("");
  });
});

describe("what the form of an item says under Platform", () => {
  it("says that its own is set here, and how to have its model's again", () => {
    expect(platformHint("cisco_nxos", own, CHOICES, true)).toBe(
      'Set here. "As its model says" has its model\'s again.',
    );
  });

  it("names its model's, which a blank has", () => {
    expect(platformHint(null, fromModel, CHOICES, true)).toBe(
      "Blank has its model's: Cisco IOS and IOS XE.",
    );
  });

  it("says that a blank has none where its model has none", () => {
    expect(platformHint(null, none, CHOICES, true)).toBe("Blank, and its model has none.");
    expect(platformHint("", undefined, CHOICES, true)).toBe("Blank, and its model has none.");
  });

  it("says that there is nothing to inherit where it has no model, as the other fields do", () => {
    expect(platformHint(null, none, CHOICES, false)).toBe("Blank, and nothing to inherit.");
    expect(platformHint("", undefined, CHOICES, false)).toBe("Blank, and nothing to inherit.");
  });
});
