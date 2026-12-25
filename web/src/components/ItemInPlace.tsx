// The plain facts of an item, each changed where it stands (P-401): its name, its texts, its
// condition, how it is watched, and its owner, operator and location, which it may have from a
// record above it. A person who may not change the item reads the same value, with no button.

import { type ReactNode, useRef } from "react";
import { api, type Schemas } from "../api";
import {
  aboveItem,
  isFromAbove,
  knownAbove,
  ownerSource,
  placeSource,
  type SourceRecord,
} from "../lib/descent";
import { effectiveLabel } from "../lib/effective";
import { itemName } from "../lib/format";
import { CONDITION_LIST } from "../lib/health";
import { matching } from "../lib/inPlace";
import { WATCH_HINT, WATCHES, watchLabel } from "../lib/lifecycle";
import { everyOwner } from "../lib/lists";
import { markOf, operatorOptionLabel, operatorSource } from "../lib/operators";
import { choiceLabel, choiceOptions } from "../lib/options";
import { ownerOption } from "../lib/owners";
import type { Option } from "../lib/patch";
import { ListInPlace, TextInPlace } from "./InPlace";
import { findLocations } from "./LocationField";
import { findOperators } from "./OperatorField";

type Item = Schemas["ItemOut"];

interface ValueProps {
  item: Item;
  /** Whether the person may change the item. */
  mayChange: boolean;
  /** Read the item again. */
  reload: () => void;
}

/** What each box is given: the field, what it is called, and the change that the form sends. */
function boxOf({ item, reload }: ValueProps, name: string, label: string) {
  return {
    name,
    label: `${label} of ${itemName(item)}`,
    record: item,
    reload,
    save: (value: string | null, version: number) =>
      api.request("patch", "/api/v1/items/{hid}", {
        path: { hid: item.hid },
        body: { row_version: version, [name]: value },
      }),
  };
}

const TEXTS = {
  name: {
    label: "Name",
    maxLength: 200,
    hint: "Imports find an item by its name where a file has no serial number or asset tag. Change it there too.",
  },
  asset_tag: { label: "Asset tag", maxLength: 100 },
  description: { label: "Description", maxLength: 10000, lines: true },
  comments: { label: "Comments", maxLength: 10000, lines: true },
} as const;

/** A free text of the item: its name, its asset tag, its description or its comments. */
export function ItemText({ field, ...props }: ValueProps & { field: keyof typeof TEXTS }) {
  const { item, mayChange } = props;
  const value = item[field] ?? "";
  if (!mayChange) return value && <span className="in-place-text">{value}</span>;
  const { label, ...box } = TEXTS[field];
  return <TextInPlace {...boxOf(props, field, label)} {...box} value={value} />;
}

/** The condition of the hardware, as a person knows it. */
export function ItemCondition(
  props: ValueProps & { choices: readonly Schemas["ChoiceOut"][] | undefined },
) {
  const { item, choices, mayChange } = props;
  const nobody = <span className="muted">Nobody has said</span>;
  if (!mayChange) return choiceLabel(choices, CONDITION_LIST, item.condition) || nobody;
  return (
    <ListInPlace
      {...boxOf(props, "condition", "Condition")}
      value={item.condition ?? ""}
      options={[
        { value: "", label: "Nobody has said" },
        ...choiceOptions(choices, CONDITION_LIST, item.condition),
      ]}
    >
      {!item.condition && nobody}
    </ListInPlace>
  );
}

/** How a monitor watches it while it is expected online: never blank (P-408). */
export function ItemWatch(props: ValueProps) {
  const { item, mayChange } = props;
  if (!mayChange) return watchLabel(item.watch);
  return (
    <ListInPlace
      {...boxOf(props, "watch", "Watch")}
      value={item.watch}
      options={WATCHES}
      hint={WATCH_HINT}
    />
  );
}

/** What a value in force from above is called, and where it comes from. */
function fromAbove(value: string, from: SourceRecord | null) {
  return { value, from: from?.text ?? "above" };
}

/** The value that clears the field: the item then has what the record above it has. */
function noneOf(item: Item, none: string): Option[] {
  return [{ value: "", label: aboveItem(item) ? "None of its own" : none }];
}

/** A record that the item names: its owner, operator or location. Read, it is a link. */
type RecordProps = ValueProps & {
  /** How the one in force reads, with where it comes from, or nothing where there is none. */
  children: ReactNode;
};

export function ItemOwner({ children, ...props }: RecordProps) {
  const { item, mayChange } = props;
  const { owner } = item;
  const { owner_hid: inForce } = item.effective;
  // Every owner is read as the box opens, which looks for no text at first.
  const read = useRef<Promise<Option[]> | null>(null);
  if (!mayChange) return children;
  return (
    <ListInPlace
      {...boxOf(props, "owner_hid", "Owner")}
      value={item.owner_hid ?? ""}
      inherited={
        isFromAbove(inForce)
          ? fromAbove(effectiveLabel(inForce), ownerSource(inForce, knownAbove(item)))
          : undefined
      }
      options={noneOf(item, "No owner")}
      search={{
        noun: ["owner", "owners"],
        how: "Type a part of its label.",
        find: async (typed) => {
          if (typed === "" || !read.current) read.current = everyOwner();
          const owners = read.current;
          try {
            const options = matching(await owners, typed);
            return { options, total: options.length };
          } catch (error) {
            read.current = null;
            throw error;
          }
        },
        present: owner && ownerOption({ ...owner, exception_reason: item.owner_exception_reason }),
      }}
    >
      {children}
    </ListInPlace>
  );
}

export function ItemOperator({ children, ...props }: RecordProps) {
  const { item, mayChange } = props;
  const { operator } = item;
  const { operator_hid: inForce } = item.effective;
  if (!mayChange) return children;
  return (
    <ListInPlace
      {...boxOf(props, "operator_hid", "Operator")}
      value={item.operator_hid ?? ""}
      inherited={
        isFromAbove(inForce)
          ? fromAbove(markOf(inForce)?.label ?? "", operatorSource(inForce))
          : undefined
      }
      // A place gives one too, so there is always something above it.
      options={[{ value: "", label: "None of its own" }]}
      search={{
        noun: ["operator", "operators"],
        how: "Type a part of its label, or of the name of its person.",
        find: findOperators,
        present: operator && {
          value: operator.hid,
          label: operatorOptionLabel(operator),
          name: operator.label,
        },
      }}
    >
      {children}
    </ListInPlace>
  );
}

export function ItemLocation({ children, ...props }: RecordProps) {
  const { item, mayChange } = props;
  const { location } = item;
  const { location_hid: inForce } = item.effective;
  if (!mayChange) return children;
  return (
    <ListInPlace
      {...boxOf(props, "location_hid", "Location")}
      value={item.location_hid ?? ""}
      inherited={
        isFromAbove(inForce) ? fromAbove(effectiveLabel(inForce), placeSource(inForce)) : undefined
      }
      options={noneOf(item, "No location")}
      search={{
        noun: ["location", "locations"],
        how: "Type a part of its name or code, or of a place above it.",
        find: (typed, signal) => findLocations(typed, undefined, signal),
        present: location && { value: location.hid, label: location.path },
      }}
    >
      {children}
    </ListInPlace>
  );
}
