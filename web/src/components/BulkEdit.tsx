// Bulk edit: one change to many items, shown before it is made.
//
// The form names the fields to change. The server works out what that does to each item
// and stores it as a preview, with before and after for every row. Nothing changes
// until the preview is applied. The apply goes on in the background, as an import's
// does: an item that somebody has changed in the meantime is left as it is, and named,
// and the rest are changed. 0.9.19: a bulk edit of more than a hundred items is
// previewed in the background too, and followed here until its preview has come (P-325).

import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ApiError, api, type Schemas } from "../api";
import {
  type BulkField,
  type BulkLine,
  buildBulk,
  bulkIdentity,
  bulkRows,
  CATALOG_ENTRY,
  type EntryRef,
  HOST,
  LIFECYCLE_STATE,
} from "../lib/bulk";
import { plural } from "../lib/format";
import { CONDITION_LIST, OBSERVED_CHOICES } from "../lib/health";
import { toApiError } from "../lib/hooks";
import { hostSeen } from "../lib/hosting";
import { Keys, withKey } from "../lib/idempotency";
import { keyboardLost } from "../lib/keyboard";
import { WATCH_HINT, WATCHES } from "../lib/lifecycle";
import { useOwnerOptions, useSystems, useTags } from "../lib/lists";
import { NOTICE } from "../lib/notice";
import { choiceOptions, SETTABLE_STATUSES } from "../lib/options";
import type { FormValue, Option } from "../lib/patch";
import { entrySeen } from "../lib/pick";
import { PLATFORM_LIST } from "../lib/platform";
import { applyBegun, bulkIntro, isPreviewing, type Preview } from "../lib/preview";
import { fieldErrors } from "../lib/problems";
import { takers } from "../lib/systems";
import { type Chosen, chosenCount, type GridView } from "../lib/transfer";
import { POLL_MS, useJob } from "../lib/useJob";
import { Unsaved } from "./Closing";
import { CheckField, CheckGroupField, SelectField } from "./Field";
import { FormFields } from "./FormFields";
import { GoesOnTrying } from "./GoesOnTrying";
import { ApplyCounts, ApplyPreview, JobCounts, LeftOutOf, PreviewRows } from "./Preview";
import { Problem } from "./Problem";
import { useShownRefusal } from "./RecordForm";
import { firstField } from "./RowForm";

type Choice = Schemas["ChoiceOut"];

const DISPOSITIONS: readonly Option[] = ["Staging", "Production", "Spare", "Excess"].map(
  (value) => ({ value, label: value }),
);
const DAYS: ReadonlyArray<[name: string, label: string]> = [
  ["procured_on", "Procured"],
  ["delivered_on", "Delivered"],
  ["in_service_on", "In service"],
  ["warranty_start", "Warranty start"],
  ["warranty_end", "Warranty end"],
];
const AMOUNTS: ReadonlyArray<[name: string, label: string]> = [
  ["est_value", "Estimated value"],
  ["support_weight", "Support weight"],
  ["annual_support_cost", "Annual support cost"],
];
const LAST_DAYS: ReadonlyArray<[name: string, label: string]> = [
  ["end_of_sale", "End of sale"],
  ["end_of_sw_support", "End of software support"],
  ["end_of_hw_support", "End of hardware support"],
  ["ldos", "Last day of support (LDoS)"],
];
const INHERITS = "Cleared, it inherits from the catalog entry again";

/**
 * The fields a bulk edit may change: what an import may set, less the fields that tell
 * one item from another. Each is named as a column of an import.
 */
function bulkFields(
  states: readonly string[],
  owners: readonly Option[],
  conditions: readonly Option[],
  platforms: readonly Option[],
): BulkField[] {
  return [
    {
      name: CATALOG_ENTRY,
      label: "Catalog entry",
      // 0.9.6: searched for, not a list of every model (P-200).
      kind: "entry",
      blank: "None chosen yet",
    },
    {
      // 0.9.8: another host for the rows ticked, searched for as in an item's form (P-250).
      name: HOST,
      label: "Host",
      kind: "host",
      blank: "None chosen yet",
      clearable: true,
      hint: "What each item runs on: an item, or a stack or a cluster. Only an item of a kind that runs on a host takes one; another is rejected. Cleared, an item names no host and is marked to be looked at.",
    },
    {
      name: "owner",
      label: "Owner",
      kind: "choice",
      blank: "Choose an owner",
      options: owners,
      clearable: true,
    },
    {
      name: "operator",
      label: "Operator",
      kind: "operator",
      blank: "None chosen",
      clearable: true,
      hint: "Who of the team looks after each item. Cleared, an item takes its operator from above again: the item it is in, its group or its place.",
    },
    {
      name: "location",
      label: "Location",
      kind: "location",
      blank: "None chosen",
      clearable: true,
      hint: "Cleared, an item takes the location of the item it is in, or of its group, or none.",
    },
    {
      name: "planned_location",
      label: "Planned location",
      kind: "planned_location",
      blank: "None chosen",
      clearable: true,
      hint: "Where the items go once that place is active. Until then they stay where they are. Cleared, an item takes the plan of the item it is in, or of its group.",
    },
    {
      name: LIFECYCLE_STATE,
      label: "Lifecycle state",
      kind: "choice",
      blank: "Choose a state",
      options: states.map((state) => ({ value: state, label: state })),
      hint: "Each item moves as the lifecycle rules allow. The preview refuses one that may not.",
    },
    {
      name: "disposition",
      label: "Disposition",
      kind: "choice",
      blank: "Choose a disposition",
      options: DISPOSITIONS,
      clearable: true,
    },
    {
      name: "expected_online",
      label: "Expected online",
      kind: "tristate",
      blank: "Choose yes or no",
      clearable: true,
    },
    {
      // 0.9.27: how a monitor watches each item while it is expected online (P-389).
      name: "watch",
      label: "Watch",
      kind: "choice",
      blank: "Choose how it is watched",
      options: WATCHES,
      hint: WATCH_HINT,
    },
    {
      name: "condition",
      label: "Condition",
      kind: "choice",
      blank: "Choose a condition",
      options: conditions,
      clearable: true,
      hint: "The state of the hardware, as a person knows it. It moves no item in the lifecycle.",
    },
    {
      name: "observed_status",
      label: "Observed status",
      kind: "choice",
      blank: "Choose what is seen",
      options: OBSERVED_CHOICES,
      clearable: true,
      hint: "What was seen of each item. Cleared, the moment it was seen is cleared with it.",
    },
    { name: "quantity", label: "Quantity", kind: "integer" },
    { name: "description", label: "Description", kind: "longtext", clearable: true },
    { name: "comments", label: "Comments", kind: "longtext", clearable: true },
    ...DAYS.map(([name, label]): BulkField => ({ name, label, kind: "date", clearable: true })),
    ...AMOUNTS.map(
      ([name, label]): BulkField => ({
        name,
        label,
        kind: "decimal",
        places: 2,
        clearable: true,
        hint: INHERITS,
      }),
    ),
    ...LAST_DAYS.map(
      ([name, label]): BulkField => ({
        name,
        label,
        kind: "date",
        clearable: true,
        hint: INHERITS,
      }),
    ),
    {
      // Its own word on renewing its support (D-182): cleared, it has its model's again.
      name: "do_not_renew",
      label: "Not to be renewed",
      kind: "tristate",
      blank: "Choose yes or no",
      clearable: true,
      hint: "Yes leaves each item out when its contract is renewed: its coverage ends with the present term. Cleared, an item takes its model's value again.",
    },
    {
      // 0.9.30: its platform, from the list, set as a file sets it: one that its model has
      // leaves an item inheriting it. Cleared, it has its model's again (P-393).
      name: "platform",
      label: "Platform",
      kind: "choice",
      blank: "Choose a platform",
      options: platforms,
      clearable: true,
      hint: "Sets each item's platform. An item whose model has that platform keeps its model's. Cleared, an item takes its model's platform again.",
    },
    {
      name: "record_status",
      label: "Record status",
      kind: "choice",
      blank: "Choose a status",
      options: SETTABLE_STATUSES,
      hint: "To retire items, press Retire on the list or on an item's page.",
    },
  ];
}

/**
 * How a file names the catalog entry a line sets, by its vendor and its PID: the entry
 * was chosen by searching for it (P-200), and the search noted what it offered.
 */
function entryRefs(lines: readonly BulkLine[]): Record<string, EntryRef> {
  const refs: Record<string, EntryRef> = {};
  for (const line of lines) {
    if (line.name !== CATALOG_ENTRY || typeof line.value !== "string") continue;
    const entry = entrySeen(line.value);
    if (entry) refs[entry.hid] = { vendor: entry.vendor.hid, pid: entry.pid };
  }
  return refs;
}

/** The names of the stacks and clusters a host line names, as the search noted them. */
function hostNames(lines: readonly BulkLine[]): Record<string, string> {
  const names: Record<string, string> = {};
  for (const line of lines) {
    if (line.name !== HOST || typeof line.value !== "string") continue;
    const name = hostSeen(line.value);
    if (name) names[line.value] = name;
  }
  return names;
}

interface BulkEditProps {
  /** The rows to change: the ones selected, or all that the filter keeps. */
  rows: Chosen;
  /** The filter and the switches of the grid the rows were chosen in. */
  view: GridView;
  states: readonly string[];
  choices: readonly Choice[] | undefined;
  /** The change was applied: the grid is out of date. */
  onApplied: () => void;
  onClose: () => void;
}

export function BulkEdit({ rows, view, states, choices, onApplied, onClose }: BulkEditProps) {
  const owners = useOwnerOptions();
  const tags = useTags();
  // 0.9.20: the external systems whose boxes a bulk edit ticks and clears (P-349).
  const systems = useSystems();
  const { register, leave } = takers(systems.data);
  const keys = useRef(new Keys());
  const fields = useMemo(
    () =>
      bulkFields(
        states,
        owners.data ?? [],
        choiceOptions(choices, CONDITION_LIST),
        choiceOptions(choices, PLATFORM_LIST),
      ),
    [states, owners.data, choices],
  );
  const labels = (tags.data ?? []).map((tag) => ({ value: tag.label, label: tag.label }));
  const reasons = choiceOptions(choices, "state_reason");

  const [lines, setLines] = useState<BulkLine[]>([]);
  const [adding, setAdding] = useState("");
  const [reason, setReason] = useState("");
  const [addTags, setAddTags] = useState<string[]>([]);
  const [removeTags, setRemoveTags] = useState<string[]>([]);
  const [registerWith, setRegisterWith] = useState<string[]>([]);
  const [unregisterFrom, setUnregisterFrom] = useState<string[]>([]);
  const [found, setFound] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  // 0.9.19: the form back in the place of the preview, by Change the edit, takes the
  // keyboard on its first field, which was on the button that went (review R3).
  // 0.9.20: and after a refusal the field that was refused does.
  const [form, refusedNow] = useShownRefusal();
  const [back, setBack] = useState(0);
  useEffect(() => {
    if (back === 0 || preview !== null || !form.current) return;
    firstField(form.current)?.focus();
  }, [back, preview, form]);

  // 0.9.23: as the panel closes, by a button in it, the keyboard goes back to the button
  // that opened it; or, where no row is ticked any more, as after an apply, to the first
  // of those beside it, which tick the rows of the next (P-360).
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const opener = document.activeElement;
    const shown = panel.current;
    return () => {
      const closed = document.activeElement;
      if (!(opener instanceof HTMLButtonElement) || !shown?.contains(closed)) return;
      requestAnimationFrame(() => {
        if (!keyboardLost()) return;
        const next = opener.disabled
          ? opener.parentElement?.querySelector<HTMLElement>("button:not(:disabled)")
          : opener;
        (next ?? opener.closest("main"))?.focus({ preventScroll: true });
      });
    };
  }, []);

  const count = chosenCount(rows);
  // Every item the list shows: the reader set no filter, whatever a switch of the grid adds.
  const whole = rows.kind === "all" && (view.filter === null || view.unfiltered === true);
  const built = buildBulk(
    fields,
    { lines, reason, addTags, removeTags, registerWith, unregisterFrom },
    bulkRows(rows, view),
    entryRefs(lines),
    hostNames(lines),
  );
  const names = [
    ...lines.map((line) => line.name),
    "vendor",
    "pid",
    "host_group",
    "add_tags",
    "remove_tags",
    "register_with",
    "unregister_from",
  ];
  const refused = fieldErrors(error, names).shown;
  const said: Record<string, string> = { ...refused, ...found };
  const entryError = [said[CATALOG_ENTRY], refused.vendor, refused.pid].filter(Boolean).join("; ");
  if (entryError) said[CATALOG_ENTRY] = entryError;
  // 0.9.8: a host is sent as `host` or `host_group`; either is refused at its line.
  const hostError = [said[HOST], refused.host_group].filter(Boolean).join("; ");
  if (hostError) said[HOST] = hostError;
  const unused = fields.filter((field) => !lines.some((line) => line.name === field.name));

  function forget(name: string) {
    setFound((was) => {
      const { [name]: _, ...rest } = was;
      return rest;
    });
  }

  function add() {
    const field = fields.find((candidate) => candidate.name === adding);
    if (!field) return;
    setLines((was) => [...was, { name: field.name, clear: false, value: "" }]);
    setAdding("");
  }

  function change(name: string, next: Partial<BulkLine>) {
    setLines((was) => was.map((line) => (line.name === name ? { ...line, ...next } : line)));
    forget(name);
  }

  function remove(name: string) {
    setLines((was) => was.filter((line) => line.name !== name));
    forget(name);
  }

  /** Ask the server what the change would do, and show that. */
  async function makePreview() {
    setFound(built.errors);
    if (Object.keys(built.errors).length > 0) {
      setError(null);
      refusedNow();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const made = await withKey(keys.current, bulkIdentity(built.body), (idempotencyKey) =>
        api.request("post", "/api/v1/items/bulk-update", { body: built.body, idempotencyKey }),
      );
      setPreview(made);
    } catch (thrown) {
      setError(toApiError(thrown));
      refusedNow();
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    makePreview();
  }

  const what =
    rows.kind === "rows"
      ? `the ${plural(count, "item")} selected`
      : `all ${plural(count, "item")} that match the filter`;

  return (
    <section
      className="panel t-panel"
      aria-labelledby="bulk-edit"
      data-testid="bulk-edit"
      ref={panel}
    >
      <h2 id="bulk-edit">Bulk edit</h2>
      <Problem error={owners.error ?? tags.error ?? systems.error} />
      {!preview && (
        <form onSubmit={submit} className="stack" noValidate ref={form}>
          <p>
            This changes <strong>{what}</strong>. Add each field to change. Fields not added stay as
            they are.
          </p>
          {whole && (
            <p className={NOTICE.info}>No filter is set, so this is every item the grid shows.</p>
          )}
          <Problem error={error} shown={names} />
          <div className="inline">
            <SelectField
              label="Field to change"
              name="bulk-field"
              value={adding}
              onChange={setAdding}
              disabled={busy}
            >
              <option value="">Choose a field</option>
              {unused.map((field) => (
                <option key={field.name} value={field.name}>
                  {field.label}
                </option>
              ))}
            </SelectField>
            <button type="button" onClick={add} disabled={busy || adding === ""}>
              Add
            </button>
          </div>
          {lines.map((line) => {
            const field = fields.find((candidate) => candidate.name === line.name);
            if (!field) return null;
            return (
              <fieldset className="bulk-line" key={line.name} data-field={line.name}>
                <legend>{field.label}</legend>
                <div className="fields">
                  <FormFields
                    specs={[{ ...field, label: "Set to" }]}
                    values={{ [line.name]: line.clear ? "" : line.value }}
                    onChange={(_, value: FormValue) => change(line.name, { value })}
                    errors={said}
                    disabled={busy || line.clear}
                  />
                  {line.name === LIFECYCLE_STATE && (
                    <SelectField
                      label="Reason"
                      name="state_reason"
                      value={reason}
                      onChange={setReason}
                      disabled={busy}
                      hint="Recorded with each move"
                    >
                      <option value="">No reason given</option>
                      {reasons.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SelectField>
                  )}
                </div>
                <p className="actions">
                  {field.clearable && (
                    <CheckField
                      label="Clear it instead"
                      name={`clear-${line.name}`}
                      checked={line.clear}
                      disabled={busy}
                      onChange={(clear) => change(line.name, { clear })}
                    />
                  )}
                  <button type="button" onClick={() => remove(line.name)} disabled={busy}>
                    Remove
                  </button>
                </p>
              </fieldset>
            );
          })}
          <div className="fields">
            <CheckGroupField
              label="Add tags"
              name="add_tags"
              options={labels}
              value={addTags}
              onChange={(next) => {
                setAddTags(next);
                forget("remove_tags");
              }}
              disabled={busy}
              error={said.add_tags}
              empty="No tag yet."
            />
            <CheckGroupField
              label="Remove tags"
              name="remove_tags"
              options={labels}
              value={removeTags}
              onChange={(next) => {
                setRemoveTags(next);
                forget("remove_tags");
              }}
              disabled={busy}
              error={said.remove_tags}
              empty="No tag yet."
            />
            {register.length > 0 && (
              <CheckGroupField
                label="Register with"
                name="register_with"
                options={register}
                value={registerWith}
                onChange={setRegisterWith}
                disabled={busy}
                error={said.register_with}
                hint="Asks each system selected to take the items. The preview rejects an item that a system does not take, and says why."
              />
            )}
            {leave.length > 0 && (
              <CheckGroupField
                label="Leave"
                name="unregister_from"
                options={leave}
                value={unregisterFrom}
                onChange={setUnregisterFrom}
                disabled={busy}
                error={said.unregister_from}
                hint="Removes the items from each system selected. Their registrations stay on record, with the status Removed."
              />
            )}
          </div>
          <p className="actions">
            <button type="submit" className="t-primary" disabled={busy || built.empty}>
              Preview the change
            </button>
            <button type="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <Unsaved holds={!built.empty} saving={busy} />
          </p>
          <p className="hint">
            Serial number, asset tag, MAC address, name, hostname and FQDN tell one item from
            another, and are changed on an item&apos;s own page.
          </p>
        </form>
      )}
      {preview && (
        <BulkPreview
          key={preview.job.hid}
          preview={preview}
          what={what}
          busy={busy}
          error={error}
          again={makePreview}
          onApplied={onApplied}
          onChange={() => {
            setPreview(null);
            setBack((was) => was + 1);
          }}
          onClose={onClose}
        />
      )}
    </section>
  );
}

interface BulkPreviewProps {
  preview: Preview;
  /** The rows it changes, in words. */
  what: string;
  busy: boolean;
  error: ApiError | null;
  /** Make the same edit again, against the items as they are now. */
  again: () => void;
  /** The apply ended: the grid is out of date. */
  onApplied: () => void;
  /** Go back to the form, to change the edit. */
  onChange: () => void;
  onClose: () => void;
}

/**
 * A bulk edit, previewed: what it would do to each item, and the apply. The apply goes on
 * in the background and is followed here, and on its page among the imports, which the
 * panel may be closed for. 0.9.19: so does a preview of more than a hundred items, until
 * it is shown as one answered at once is (P-325).
 */
function BulkPreview(props: BulkPreviewProps) {
  const { preview, what, busy, error, again, onApplied, onChange, onClose } = props;
  const [turn, setTurn] = useState(0);
  const followed = useJob(preview.job.hid, {
    first: preview.job,
    onEnded: () => {
      setTurn((was) => was + 1);
      onApplied();
    },
  });
  const job = followed.job ?? preview.job;
  const previewed = job.status === "previewed";
  // Not applied yet: being previewed, previewed, or a preview that failed.
  const unchanged = !applyBegun(job);
  const intro = bulkIntro(job);

  // 0.9.19: the preview takes the place of the form, whose button the keyboard was on:
  // the keyboard is put on the sentence that opens the preview, which says what it is,
  // and not lost to the page (P-325, review R8).
  const opening = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const now = document.activeElement;
    if (now === null || now === document.body) opening.current?.focus({ preventScroll: true });
  }, []);

  // 0.9.23: the server has the job no more: nothing that was shown of it holds (P-360).
  if (!followed.job) {
    return (
      <div className="bulk-preview" data-testid="bulk-preview">
        <Problem error={error ?? followed.error} />
        <p className="actions">
          <button type="button" onClick={onChange} disabled={busy}>
            Change the edit
          </button>
          <button type="button" onClick={onClose} disabled={busy}>
            Close
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="bulk-preview" data-testid="bulk-preview" data-status={job.status}>
      <p ref={opening} tabIndex={-1} data-job-home="" data-testid="bulk-intro">
        {intro.before}
        <strong>{what}</strong>
        {intro.after}
      </p>
      <JobCounts job={job} />
      <ApplyCounts job={job} />
      <ApplyPreview
        job={job}
        noun={["item", "items"]}
        busy={busy}
        onStarted={followed.started}
        again={again}
        againHint=""
        followAt={`/import/${encodeURIComponent(job.hid)}`}
      />
      <Problem error={error} />
      <GoesOnTrying what="bulk edit" every={POLL_MS} error={followed.error} />
      <p className="actions">
        {unchanged && (
          <button type="button" onClick={onChange} disabled={busy}>
            Change the edit
          </button>
        )}
        <button type="button" onClick={onClose} disabled={busy}>
          {previewed ? "Cancel" : "Close"}
        </button>
      </p>
      {/* 0.9.19: what a change of the edit leaves behind it while this one is previewed
          (review R6). */}
      {isPreviewing(job) && (
        <p className="hint" data-testid="bulk-change-hint">
          If you change the edit now, this preview still runs to its end. It stays among the
          imports, not applied, and the new edit is previewed next.
        </p>
      )}
      <LeftOutOf job={job} turn={turn} />
      <PreviewRows job={job} preview={preview} turn={turn} />
    </div>
  );
}
