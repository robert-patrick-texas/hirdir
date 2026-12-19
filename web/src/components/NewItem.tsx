import { useMemo } from "react";
import { api, type Schemas } from "../api";
import { itemName } from "../lib/format";
import { contextSerial, HOST_FIELD, hostSpecs, sentHost } from "../lib/hosting";
import { WATCH_HINT, WATCHES } from "../lib/lifecycle";
import { useOwnerOptions, useTags } from "../lib/lists";
import type { FieldSpec } from "../lib/patch";
import { entrySeen } from "../lib/pick";
import { OffersNewModel } from "./AddModel";
import { Problem } from "./Problem";
import { CreateForm } from "./RecordForm";

type Item = Schemas["ItemOut"];

interface NewItemProps {
  states: readonly string[];
  /** The item the new one is in. Given, the new item is a minor item of it. */
  within?: { hid: string; name: string };
  onCancel: () => void;
  onCreated: (item: Item) => void;
  /** Given, the form has Create and add another like it, which calls this (P-192). */
  onAnother?: (item: Item) => void;
}

/**
 * What a new item shares with the one made before it by Create and add another like it:
 * its model, who owns it and looks after it, where it is and is going, its state, how it is
 * watched and its tags. Its serial number, asset tag, name, host name and MAC address are its own.
 */
export const SHARED_WITH_THE_NEXT = [
  "catalog_entry_hid",
  // 0.9.8: a run of virtual machines on one host (P-250).
  HOST_FIELD,
  "owner_hid",
  "operator_hid",
  "location_hid",
  "planned_location_hid",
  "lifecycle_state",
  "watch",
  "tags",
] as const;

/** What an operator is, beneath its field here and on the item's page. */
export const OPERATOR_HINT = "The label of who in the team looks after it.";

/** What a planned location is, beneath its field here and on the item's page. */
export const PLAN_HINT =
  "Where it is going, to a place not yet in use. It stays where it is until the place is made active, then moves there.";

/** The item just made, as the notice of the page names it: a link to it. */
export function madeLink(item: Item): { to: string; text: string } {
  return { to: `/items/${encodeURIComponent(item.hid)}`, text: itemName(item) };
}

/**
 * The form for a new item. Within another item it makes a minor item: one with a
 * position there, which has the owner and the standing of the item it is in until it is
 * given its own.
 */
export function NewItem({ states, within, onCancel, onCreated, onAnother }: NewItemProps) {
  const owners = useOwnerOptions();
  const tags = useTags();
  const minor = within !== undefined;
  const specs = useMemo<FieldSpec[]>(() => {
    return [
      {
        name: "catalog_entry_hid",
        label: "Catalog entry",
        // 0.9.6: searched for, not a list of every model (P-200).
        kind: "entry",
        blank: "No catalog entry",
        hint: "The vendor and PID. A serial number needs one.",
      },
      {
        name: "serial_number",
        label: "Serial number",
        kind: "text",
        maxLength: 100,
        // 0.9.8: a virtual context's names its host (P-251).
        ...(minor ? {} : contextSerial({ kindOf: (hid) => entrySeen(hid)?.kind })),
      },
      { name: "asset_tag", label: "Asset tag", kind: "text", maxLength: 100 },
      {
        name: "name",
        label: "Name",
        kind: "text",
        maxLength: 200,
        hint: "Left blank, the hostname is shown",
      },
      { name: "hostname", label: "Hostname", kind: "text", maxLength: 255 },
      ...(minor
        ? [
            {
              name: "position",
              label: "Position",
              kind: "text",
              maxLength: 100,
              hint: "Where in the item it is: PS-A, Slot 3, Bay 7",
            } satisfies FieldSpec,
          ]
        : []),
      {
        name: "mac_address",
        label: "MAC address",
        kind: "text",
        maxLength: 40,
        hint: "In any common notation",
      },
      // 0.9.8: what it runs on, where its model is of a kind that does (P-250).
      ...(minor ? [] : hostSpecs({ kindOf: (hid) => entrySeen(hid)?.kind })),
      {
        name: "owner_hid",
        label: "Owner",
        kind: "choice",
        blank: minor ? "The owner of the item it is in" : "No owner",
        options: owners.data ?? [],
      },
      {
        name: "operator_hid",
        label: "Operator",
        kind: "operator",
        blank: "None of its own: the one it has from above, if any",
        hint: `${OPERATOR_HINT} Left blank, it takes the operator of the item it is in, of a group it joins, or of where it is.`,
      },
      {
        name: "location_hid",
        label: "Location",
        kind: "location",
        blank: minor ? "Where the item it is in is" : "No location",
        hint: "Left blank, it takes the location of the item it is in, or of a group it joins.",
      },
      {
        name: "planned_location_hid",
        label: "Planned location",
        kind: "planned_location",
        blank: "No plan",
        hint: `${PLAN_HINT} Left blank, it takes the plan of the item it is in, or of a group it joins.`,
      },
      {
        name: "lifecycle_state",
        label: "Lifecycle state",
        kind: "choice",
        blank: minor ? "The standing of the item it is in" : "No state yet",
        options: states.map((state) => ({ value: state, label: state })),
        hint: "The state sets the disposition and intent on entry",
      },
      // 0.9.27: how a monitor watches it while it is expected online (P-389). A part is given
      // it on its own page, once it has a state of its own.
      ...(minor
        ? []
        : [
            {
              name: "watch",
              label: "Watch",
              kind: "choice",
              options: WATCHES,
              hint: WATCH_HINT,
            } satisfies FieldSpec,
          ]),
      {
        name: "tags",
        label: "Tags",
        kind: "set",
        options: (tags.data ?? []).map((tag) => ({ value: tag.label, label: tag.label })),
      },
    ];
  }, [owners.data, tags.data, states, minor]);

  // 0.9.6: a model the catalog does not have is added here, within the page (P-201).
  return (
    <OffersNewModel.Provider value={true}>
      <CreateForm<Schemas["ItemCreate"], Item>
        title={minor ? "New minor item" : "New item"}
        specs={specs}
        start={{ watch: "full" }}
        create={(body) =>
          api.request("post", "/api/v1/items", {
            body: within ? { ...body, parent_item_hid: within.hid } : sentHost(body, true),
          })
        }
        onCreated={onCreated}
        onCancel={onCancel}
        submitLabel={minor ? "Create minor item" : "Create item"}
        {...(onAnother
          ? {
              another: {
                label: "Create and add another like it",
                keep: SHARED_WITH_THE_NEXT,
                focus: "serial_number",
                onCreated: onAnother,
              },
            }
          : {})}
      >
        <Problem error={owners.error ?? tags.error} />
        {within ? (
          <p className="hint">
            A minor item of {within.name}: a power supply, a module, a transceiver. Left blank, its
            owner, location and lifecycle state follow the item it is in. It needs something to know
            it by: a serial number with a catalog entry, an asset tag, a name or a hostname.
          </p>
        ) : (
          <p className="hint">
            An item needs something to know it by: a serial number with a catalog entry, an asset
            tag, a name or a hostname. Leave the rest blank to fill in later.
          </p>
        )}
      </CreateForm>
    </OffersNewModel.Provider>
  );
}
