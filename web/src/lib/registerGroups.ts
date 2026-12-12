// 0.9.20: the device groups ticked in their list, registered with external systems or taken
// from them at once (P-349): what is asked first, and what the page says was done. The
// groups are named, so that nobody finds out afterwards which they were.

import type { Schemas } from "../api/client";
import { listed, plural } from "./format";
import type { DeviceGroup } from "./groups";
import { FEW } from "./hostFollows";
import type { Option } from "./patch";
import { asksBeforeClearing, REMOVED } from "./systems";

export type ForMany = "register" | "leave";

/** The names of groups, ten at most, and how many more there are. */
export function namesText(names: readonly string[]): string {
  if (names.length <= FEW) return listed(names);
  return `${names.slice(0, FEW).join(", ")} and ${plural(names.length - FEW, "more", "more")}`;
}

/** The same after a count, where they are several: "2 groups: site2-a and site2-b". */
function countedNames(names: readonly string[]): string {
  return names.length === 1
    ? namesText(names)
    : `${plural(names.length, "group")}: ${namesText(names)}`;
}

/**
 * What was done, a line for each system and answer: the groups it is asked to take or that
 * left it, and those that stood so already. What was refused is said apart.
 */
export function registeredLines(
  what: ForMany,
  systems: readonly Option[],
  answer: Pick<Schemas["GroupsRegistered"], "changed" | "already">,
): string[] {
  return systems.flatMap(({ value, label }) => {
    const changed = answer.changed.filter((one) => one.systems.includes(value));
    const stood = [
      ...answer.changed.filter((one) => !one.systems.includes(value)),
      ...answer.already,
    ];
    const names = changed.map((one) => one.label);
    const others = stood.map((one) => one.label);
    const were = `${namesText(others)} ${others.length === 1 ? "was" : "were"}`;
    const done =
      what === "register"
        ? `${label} is asked to take ${countedNames(names)}.`
        : names.length === 1
          ? `${names[0]} left ${label}.`
          : `${plural(names.length, "group")} left ${label}: ${namesText(names)}.`;
    return [
      ...(names.length > 0 ? [done] : []),
      ...(others.length > 0
        ? [
            what === "register"
              ? `${were} registered with ${label} already.`
              : `${were} not registered with ${label}.`,
          ]
        : []),
    ];
  });
}

/** What the panel reads of a group ticked. */
export type TickedGroup = Pick<DeviceGroup, "hid" | "name" | "registrations">;

/**
 * The systems that have some of the groups, or had them, with the names of those: Leave
 * asks first, as the box of a record does. `since` holds the groups registered since the
 * list was read, whose registration was removed as it was read.
 */
export function askedToLetGo(
  rows: readonly TickedGroup[],
  systems: readonly Option[],
  since: ReadonlySet<string> = new Set(),
): { system: string; groups: string[] }[] {
  return systems
    .map(({ value, label }) => ({
      system: label,
      groups: rows
        .filter((row) => {
          const held = row.registrations.find((one) => one.system_hid === value) ?? null;
          if (held?.status === REMOVED && !since.has(row.hid)) return false;
          return asksBeforeClearing(held);
        })
        .map((row) => row.name),
    }))
    .filter((one) => one.groups.length > 0);
}
