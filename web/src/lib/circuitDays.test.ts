import { describe, expect, it } from "vitest";
// The one table of cases the server's copies of the rule answer too (P-370).
import table from "../../../tests/pins/circuit-days.json" with { type: "json" };
import type { Schemas } from "../api/client";
import { type CircuitDates, costedBy, inServiceBy, type Side } from "./circuits";

type Case = (typeof table.cases)[number];
const SIDE_DATES = ["installed_on", "activated_on", "disconnected_on"] as const;

/** The circuit of a case as the server answers it: the Z side's dates in force beside its own. */
function circuitOf(one: Case): CircuitDates & { record_status: "draft" | "active" | "retired" } {
  const z = (name: (typeof SIDE_DATES)[number]): Schemas["EffectiveValue"] => {
    const own = one[`z_${name}`];
    const a = one[`a_${name}`];
    return {
      value: own ?? a ?? null,
      source: own ? "own" : a ? "a_side" : "none",
      source_hid: null,
    };
  };
  return {
    record_status: one.record_status as "draft" | "active" | "retired",
    a_installed_on: one.a_installed_on,
    a_activated_on: one.a_activated_on,
    a_disconnected_on: one.a_disconnected_on,
    z_installed_on: one.z_installed_on,
    z_activated_on: one.z_activated_on,
    z_disconnected_on: one.z_disconnected_on,
    effective: {
      z_installed_on: z("installed_on"),
      z_activated_on: z("activated_on"),
      z_disconnected_on: z("disconnected_on"),
    },
  };
}

// Pins today's answer for 0.9.25 (P-370).
describe("costedBy and inServiceBy answer each case of tests/pins/circuit-days.json", () => {
  for (const one of table.cases) {
    it(one.name, () => {
      const circuit = circuitOf(one);
      const side = one.cost_side as Side;
      const other: Side = side === "a" ? "z" : "a";
      expect({
        costed: costedBy(circuit, side, table.day),
        in_service: inServiceBy(circuit, side, table.day),
        costed_at_other_side: costedBy(circuit, other, table.day),
        in_service_at_other_side: inServiceBy(circuit, other, table.day),
      }).toEqual({
        costed: one.costed,
        in_service: one.in_service,
        costed_at_other_side: one.costed_at_other_side,
        in_service_at_other_side: one.in_service_at_other_side,
      });
    });
  }
});
