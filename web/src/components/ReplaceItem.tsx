// 0.9.8: Replace, one press (P-242). One form, on the row of a member of a group and on
// the page of an item (Replace this item): the item that takes the place, found by the
// picker of members that says where each candidate stands (P-221); the reason and a
// reference; in a stack, the box of the stack's name and place for the one that comes
// (P-217); and What becomes of it for the one that leaves (P-218), with its condition
// (P-245); and, 0.9.8, whether what runs on it goes to the one that comes (P-247), and,
// 0.9.20, whether its registrations with external systems do (P-332). One
// request does all of it, `POST /items/{hid}/replace`, or nothing: a refusal
// is said beside its field, and nothing typed is lost.

import { type FormEvent, useMemo, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { itemName, today } from "../lib/format";
import type { PendingMember } from "../lib/groups";
import { CONDITION_LIST } from "../lib/health";
import { useAction, useLoad } from "../lib/hooks";
import { fewNames, handedOverText, handOverLabel, hostsNothingHint } from "../lib/hostFollows";
import { hostedListPath, mayHost } from "../lib/hosting";
import { takeKeyboard } from "../lib/keyboard";
import { useChoices, useRules, useSystemsOf } from "../lib/lists";
import { newItemFrom, type SeenInPlace } from "../lib/observedHardware";
import { choiceLabel, choiceOptions } from "../lib/options";
import {
  buildCreate,
  type FieldSpec,
  type FormValue,
  type FormValues,
  formOf,
  touched,
} from "../lib/patch";
import { MAJOR_ONLY, memberOffer, pickLabel, SPARES } from "../lib/pick";
import { fieldErrors } from "../lib/problems";
import { inFormWords, newItemJoining, replaceWaits } from "../lib/replacing";
import { type LeavingBody, replacedText, type SaidPart, stackOf, toldApart } from "../lib/stacks";
import { goingOn, goLabel, stayText, systemPath, wentText } from "../lib/systems";
import { Unsaved } from "./Closing";
import { CheckField, SelectField, TextField } from "./Field";
import { FormFields } from "./FormFields";
import { ItemPicker } from "./ItemPicker";
import { leavingFields, WhatBecomesOfIt } from "./LeaveStack";
import { JoinBox, joining } from "./MemberPicker";
import { Problem } from "./Problem";
import { useShownRefusal } from "./RecordForm";
import { UnderWay } from "./UnderWay";

type Item = Schemas["ItemOut"];

const WITH_NEW = "new";
const WITH_EXISTING = "existing";

// What the server names of the item that comes, beside its own fields.
const COMING_FIELDS = ["drop_identity", "disposition", "expected_online"];
const LEAVING = leavingFields("old_item");

function itemPath(hid: string): string {
  return `/items/${encodeURIComponent(hid)}`;
}

const NEW_ITEM_SPECS: FieldSpec[] = [
  {
    name: "catalog_entry_hid",
    label: "Catalog entry",
    // 0.9.6: searched for, not a list of every model, as in New item (P-200).
    kind: "entry",
    blank: "No catalog entry",
    hint: "The vendor and PID. A serial number needs one.",
  },
  { name: "serial_number", label: "Serial number", kind: "text", maxLength: 100 },
  { name: "asset_tag", label: "Asset tag", kind: "text", maxLength: 100 },
  { name: "name", label: "Name", kind: "text", maxLength: 200 },
  { name: "hostname", label: "Hostname", kind: "text", maxLength: 255 },
];

interface ReplaceItemProps {
  /** The item that leaves, as it was read. */
  item: Item;
  /**
   * 0.9.20: what was seen at its number in the stack, where that is other hardware: the new
   * item starts with it, or else with what was seen of the item itself (P-336).
   */
  seen?: SeenInPlace | null;
  /** Says what was done, both items as links, and the page reads again. */
  onReplaced: (parts: SaidPart[]) => void;
  onCancel: () => void;
  onReload: () => void;
}

/** The form of Replace, for an item that has been read. */
export function ReplaceItem({
  item,
  seen = null,
  onReplaced,
  onCancel,
  onReload,
}: ReplaceItemProps) {
  const choices = useChoices();
  const rules = useRules();
  const stack = stackOf(item.groups) ?? null;
  const [how, setHow] = useState(WITH_EXISTING);
  const [chosen, setChosen] = useState<Item | null>(null);
  // The box and the standing of the one that comes, as changed: null until they are.
  const [change, setChange] = useState<Partial<PendingMember> | null>(null);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [day, setDay] = useState("");
  const [leaving, setLeaving] = useState<LeavingBody | null>(null);
  const specs = useMemo(() => NEW_ITEM_SPECS, []);
  const [values, setValues] = useState<FormValues>(() => ({
    ...formOf(specs),
    // The same model, more often than not, or what was seen.
    ...newItemFrom(item, seen),
  }));
  const [first] = useState(values);
  const startedWithSeen = seen !== null || item.hardware_differs === true;
  const [found, setFound] = useState<Record<string, string>>({});
  // 0.9.8: what runs on the item that leaves goes to the one that comes, unless the box
  // is unticked (P-247). Ticked from the start; unticked when an item that hosts nothing,
  // by its kind, is chosen, which the person may tick again.
  const runsOnIt = item.hosted_count;
  const [handOver, setHandOver] = useState(true);
  const [handHint, setHandHint] = useState("");
  // 0.9.20: its registrations with the systems that know the node go to the one that comes,
  // unless the box is unticked (P-332).
  const systems = useSystemsOf("items", item.hid);
  const { goes, stays } = goingOn(systems.data);
  const [registrationsGo, setRegistrationsGo] = useState(true);
  const action = useAction(item.row_version, item.hid);
  const refusal = inFormWords(action.error);
  const reasons = choiceOptions(choices.data, "replacement_reason");
  const names = specs.map((spec) => spec.name);
  const known = [
    "reason",
    "reference",
    "replaced_on",
    "new_item_hid",
    // Beside the box where it is shown; above the form where only retired items run on
    // it, which are handed over too and are not counted.
    ...(runsOnIt > 0 ? ["hand_over_hosted"] : []),
    ...(goes.length > 0 ? ["keep_registrations"] : []),
    ...COMING_FIELDS,
  ];
  const shown = [...known, ...names, ...LEAVING];
  // A refusal of a field is taken away once the person changes that field, or what it
  // depends on: the item chosen, an item that exists or a new one, the day (review).
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  const refused = Object.fromEntries(
    Object.entries(fieldErrors(refusal, shown).shown).filter(([field]) => !cleared.has(field)),
  );
  const fieldsRefused = Object.keys(refusal?.fields ?? {});
  // Where every field it was about has changed, the refusal is said no more.
  const outdated = fieldsRefused.length > 0 && fieldsRefused.every((field) => cleared.has(field));
  // After a refusal the first field refused has the focus, as in the form of an item.
  const [form, refusedNow] = useShownRefusal();

  function clear(...fields: string[]) {
    setCleared((was) => {
      if (fields.every((field) => was.has(field))) return was;
      return new Set([...was, ...fields]);
    });
  }
  /** What the item that comes is said to be by: chosen, or made, and what it is given. */
  const COMING = ["new_item_hid", "hand_over_hosted", "keep_registrations", ...COMING_FIELDS];
  const name = itemName(item);
  const ruled = rules.data ?? [];

  // The one that comes, as the box of a member that joins a stack holds it.
  const coming: PendingMember | null =
    how === WITH_EXISTING
      ? chosen && {
          item_hid: chosen.hid,
          name: itemName(chosen),
          role: "member",
          position: "",
          ...joining(chosen, ruled),
          ...change,
        }
      : {
          item_hid: "new",
          name: "The new item",
          role: "member",
          position: "",
          // What it is known by, as typed, so that the box says whether the stack would
          // leave it nothing (review).
          joining: newItemJoining(values),
          drop: true,
          ...change,
        };

  function changeNew(field: string, value: FormValue) {
    setValues((was) => ({ ...was, [field]: value }));
    clear(field, ...(field === "catalog_entry_hid" ? ["hand_over_hosted"] : []));
    setFound((was) => {
      const { [field]: _, ...rest } = was;
      return rest;
    });
  }

  function choose(next: Item | null) {
    setChosen(next);
    setChange(null);
    clear(...COMING);
    if (runsOnIt > 0 && next) {
      const kind = next.catalog?.kind ?? null;
      const hosts = mayHost(kind);
      setHandOver(hosts);
      setHandHint(hosts || kind === null ? "" : hostsNothingHint(itemName(next), kind));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Schemas["Replace"] = { row_version: item.row_version, reason };
    if (reference.trim()) body.reference = reference.trim();
    if (day) body.replaced_on = day;
    if (how === WITH_EXISTING) {
      if (!chosen) return;
      body.new_item_hid = chosen.hid;
    } else {
      const built = buildCreate<Schemas["ItemCreate"]>(specs, values);
      setFound(built.errors);
      if (Object.keys(built.errors).length > 0) return;
      body.new_item = built.body;
    }
    // In a stack, the one that comes takes the stack's name and place, as a member that
    // joins it does, and a spare is put in production (P-217).
    const drops = stack !== null && coming?.drop === true;
    if (drops) {
      body.drop_identity = true;
      if (coming?.disposition) body.disposition = coming.disposition;
      if (coming?.online === "true") body.expected_online = true;
      if (coming?.online === "false") body.expected_online = false;
    }
    const old = leaving && Object.keys(leaving).length > 0 ? leaving : null;
    if (old) body.old_item = old;
    // Said only where something runs on it: left out, the server hands it over.
    if (runsOnIt > 0) body.hand_over_hosted = handOver;
    if (goes.length > 0) body.keep_registrations = !registrationsGo;
    setCleared(new Set());
    const result = await action.run(() =>
      api.request("post", "/api/v1/items/{hid}/replace", { path: { hid: item.hid }, body }),
    );
    if (!result.ok) {
      refusedNow();
      return;
    }
    const made = result.value;
    const [left, came] = toldApart(made.old_item, made.new_item, old?.hostname);
    const handed = handedOverText(runsOnIt, handOver, came);
    const went = wentText(
      goes.map((system) => system.name),
      registrationsGo,
      came,
    );
    onReplaced([
      ...replacedText({
        old: { text: left, to: itemPath(made.old_item_hid) },
        came: { text: came, to: itemPath(made.new_item_hid) },
        group: stack?.name ?? null,
        position: stack?.position ?? null,
        sent: body,
        joining: drops ? coming?.joining : undefined,
        leaving: old,
        conditionLabel: (value) => choiceLabel(choices.data, CONDITION_LIST, value) || value,
      }),
      ...(handed ? [handed] : []),
      ...(went ? [went] : []),
    ]);
  }

  // In a stack, an item known by its host name alone that takes the stack's name is
  // refused: the box says so beneath it, and Replace waits (P-243).
  const waits = replaceWaits(stack !== null, coming);
  const ready = reason !== "" && (how === WITH_NEW || chosen !== null) && !waits;
  const comingRefused = COMING_FIELDS.map((field) => refused[field]).filter(Boolean);
  return (
    <section className="panel t-panel replace-item" aria-labelledby={`replace-${item.hid}`}>
      <h3 id={`replace-${item.hid}`}>Replace {name}</h3>
      <p className="hint">
        Both records stay, linked by the replacement. The item that takes the place gets the current
        memberships of {name}, with the same role and position, and its circuits. This holds from
        the day of the replacement. No rule changes either record: each gets what this form says, in
        the same change.
      </p>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem error={outdated ? null : refusal} shown={shown} onReload={onReload} />
        <Problem error={choices.error ?? rules.error ?? systems.error} />
        <div className="fields">
          <SelectField
            label="What takes its place"
            name="how"
            value={how}
            onChange={(next) => {
              setHow(next === WITH_NEW ? WITH_NEW : WITH_EXISTING);
              setChange(null);
              clear(...COMING, ...names);
            }}
          >
            <option value={WITH_EXISTING}>An item that is in the inventory</option>
            <option value={WITH_NEW}>A new item, created now</option>
          </SelectField>
        </div>
        {how === WITH_EXISTING &&
          (chosen ? (
            <p data-testid="chosen-replacement">
              <strong>{pickLabel(chosen)}</strong> takes its place.{" "}
              <button
                type="button"
                ref={takeKeyboard}
                onClick={() => choose(null)}
                disabled={action.busy}
                // It stands for the field, and takes the focus where the item is refused.
                {...(refused.new_item_hid ? { "data-refused": "" } : {})}
              >
                Choose another
              </button>
            </p>
          ) : (
            <ItemPicker
              label="The item that takes its place"
              hint="Type a part of its name, serial number or asset tag. The spares come first."
              taken={[item.hid]}
              onPick={choose}
              // 0.9.6: the spares first, each with where it stands (P-221); in a stack, a
              // major item that is in no other stack.
              first={SPARES}
              only={stack ? MAJOR_ONLY : null}
              standing={(offer) =>
                stack ? memberOffer(offer, "stack") : { ...memberOffer(offer, ""), refused: "" }
              }
              // A switch picked before the lifecycle rules are read would not be offered
              // Production: in a stack the picker waits for them.
              disabled={action.busy || (stack !== null && rules.data === undefined)}
            />
          ))}
        {how === WITH_EXISTING && refused.new_item_hid && (
          <p className="field-error">{refused.new_item_hid}</p>
        )}
        {how === WITH_NEW && (
          <fieldset className="plain">
            <legend>The new item</legend>
            {startedWithSeen && (
              <p className="hint" data-testid="starts-with-seen">
                It starts with the hardware that was seen.
              </p>
            )}
            <FormFields
              specs={specs}
              values={values}
              onChange={changeNew}
              errors={{ ...refused, ...found }}
              disabled={action.busy}
            />
            <p className="hint">
              It needs something to know it by: a serial number with a catalog entry, an asset tag,
              a name or a hostname. The rest is filled in on its own page.
            </p>
          </fieldset>
        )}
        {stack && coming && (
          <>
            <JoinBox
              row={coming}
              rules={ruled}
              onChange={(changed) => {
                setChange((was) => ({ ...was, ...changed }));
                clear(...COMING_FIELDS);
              }}
              disabled={action.busy}
            />
            {comingRefused.length > 0 && (
              <p className="field-error" data-testid="coming-error">
                {comingRefused.join(" ")}
              </p>
            )}
          </>
        )}
        <div className="fields">
          <SelectField
            label="Reason"
            name="reason"
            value={reason}
            onChange={(next) => {
              setReason(next);
              clear("reason");
            }}
            required
            error={refused.reason}
          >
            <option value="">Choose a reason</option>
            {reasons.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Reference"
            name="reference"
            value={reference}
            onChange={(next) => {
              setReference(next);
              clear("reference");
            }}
            maxLength={200}
            autoComplete="off"
            error={refused.reference}
            hint="An RMA, service request or ticket number"
          />
          <TextField
            label="Replaced on"
            name="replaced_on"
            type="date"
            value={day}
            onChange={(next) => {
              setDay(next);
              // A day to come hands nothing over: the box is refused on the day.
              clear("replaced_on", "hand_over_hosted", "keep_registrations");
            }}
            error={refused.replaced_on}
            hint={`Left blank, today: ${today()}. To set what becomes of ${name}, give today or a day before.`}
          />
        </div>
        {runsOnIt > 0 && (
          <div className="hand-over" data-testid="hand-over">
            <CheckField
              label={handOverLabel(runsOnIt)}
              name="hand_over_hosted"
              checked={handOver}
              onChange={(next) => {
                setHandOver(next);
                setHandHint("");
                clear("hand_over_hosted");
              }}
              disabled={action.busy}
              error={refused.hand_over_hosted}
              hint={
                handHint ||
                (handOver
                  ? "Each names the item that takes the place as its host, from the replacement on. Not selected, each stays on this one."
                  : "Each stays on this one. This is no fault: give it another host on its own page.")
              }
            />
            <HostedNames hid={item.hid} />
          </div>
        )}
        {goes.length > 0 && (
          <div className="hand-over" data-testid="registrations-go">
            <CheckField
              label={goLabel(goes.length)}
              name="keep_registrations"
              checked={registrationsGo}
              onChange={(next) => {
                setRegistrationsGo(next);
                // The item that comes or the day may have been refused for them.
                clear("keep_registrations", "new_item_hid", "replaced_on");
              }}
              disabled={action.busy}
              error={refused.keep_registrations}
              hint={
                registrationsGo
                  ? "Each system knows the new one in its place, under the same ID. Not selected, each stays with this one."
                  : "Each stays with this one. The new one is registered on its own page."
              }
            />
            <ul className="hand-over-names" data-testid="registrations-go-names">
              {goes.map((system) => (
                <li key={system.hid}>
                  <Link to={systemPath(system.hid)}>{system.name}</Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {stays.length > 0 && (
          <p className="hint" data-testid="registrations-stay">
            {stayText(stays.map((system) => system.name))}
          </p>
        )}
        <WhatBecomesOfIt
          itemHid={item.hid}
          prefix="old_item"
          condition
          errors={refused}
          onChange={(next) => {
            setLeaving(next);
            clear(...LEAVING);
          }}
          disabled={action.busy}
        />
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || !ready}>
            Replace
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={
              [reason, reference, day].some((one) => one !== "") ||
              [chosen, change, leaving].some((one) => one !== null) ||
              touched(specs, first, values).length > 0
            }
            saving={action.busy}
          />
        </p>
      </form>
    </section>
  );
}

/** The names of what runs on the item that leaves, beneath the box, where they are few. */
function HostedNames({ hid }: { hid: string }) {
  const hosted = useLoad(`hosted ${hid}`, (signal) =>
    api.request("get", "/api/v1/items/{hid}/hosted", { path: { hid }, signal }),
  );
  // What is handed over is what names it as its host; what runs on those stays on them.
  const rows = (hosted.data?.items ?? []).filter((row) => row.depth === 1);
  const few = fewNames(rows.map((row) => row.item.hid));
  // Where they are more, the item list of what names it as its host leads to them (review).
  if (few.length === 0) {
    return (
      <>
        <Problem error={hosted.error} />
        {hosted.data && rows.length > 0 && (
          <p className="hand-over-names" data-testid="hand-over-list">
            <Link to={hostedListPath("item", hid)}>
              The {rows.length.toLocaleString("en-US")} that run on it in the item list
            </Link>
          </p>
        )}
      </>
    );
  }
  return (
    <ul className="hand-over-names" data-testid="hand-over-names">
      {rows.map((row) => (
        <li key={row.item.hid}>
          <Link to={itemPath(row.item.hid)}>{itemName(row.item)}</Link>
        </li>
      ))}
    </ul>
  );
}

interface ReplaceMemberProps {
  /** The item that leaves, by its HID: it is read when the form opens. */
  itemHid: string;
  /** What was seen at its number, where that is other hardware. */
  seen: SeenInPlace | null;
  onReplaced: (parts: SaidPart[]) => void;
  onCancel: () => void;
}

/** Replace on a member's row: the item is read, for its version and its groups, then the form. */
export function ReplaceMember({ itemHid, seen, onReplaced, onCancel }: ReplaceMemberProps) {
  const item = useLoad(`replace ${itemHid}`, (signal) =>
    api.request("get", "/api/v1/items/{hid}", { path: { hid: itemHid }, signal }),
  );
  if (!item.data) {
    return (
      <section className="panel t-panel replace-item">
        <Problem error={item.error} />
        {!item.error && <UnderWay words="Reading the item…" />}
        <p className="actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </p>
      </section>
    );
  }
  return (
    <ReplaceItem
      item={item.data}
      seen={seen}
      onReplaced={onReplaced}
      onCancel={onCancel}
      onReload={item.reload}
    />
  );
}
