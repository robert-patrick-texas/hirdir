// 0.8.0: Try, the what-if of the capacity report (P-141, P-156). Other defaults and
// minimums, another weight one engineer carries, another stack discount, and staff lines
// changed, left out and added, worked out by the server beside the balance in force.
// Nothing is saved and nothing is audited; an Admin who agrees the estimate saves the
// settings tried, one audited change each. A staff line tried is never saved.

import { type FormEvent, useMemo, useState } from "react";
import { api, type Schemas } from "../api";
import type { ApiError } from "../api/client";
import { STAFF } from "../lib/capacity";
import {
  type AddedLine,
  FIGURE_KEYS,
  type FigureKey,
  type Figures,
  figureHint,
  figureLabel,
  figuresOf,
  type StaffLineTry,
  settingsToSave,
  staffFields,
  staffLinesOf,
  type TryAnswer,
  type TryRequest,
  triedText,
  tryRequest,
} from "../lib/capacityTry";
import { toApiError, useAction, useLoad } from "../lib/hooks";
import { EVERY } from "../lib/lists";
import { NOTICE } from "../lib/notice";
import { fieldErrors, sentence } from "../lib/problems";
import { decimalValue } from "../lib/sort";
import { useSorting } from "../lib/useSorting";
import { LOADING } from "../lib/words";
import { TriedBeside } from "./CapacityParts";
import { CheckField, TextField } from "./Field";
import { Notice, Problem } from "./Problem";
import { useShownRefusal } from "./RecordForm";
import { SortTh } from "./SortTh";
import { UnderWay } from "./UnderWay";

type Setting = Schemas["SettingOut"];

/** Said beside the saving of the settings tried, to whoever may save them and to the rest. */
const STAFF_NOT_SAVED = "Try never saves a staff line: add it under Lines to keep it.";

/** The staff lines that add and are there, drafts among them: what a Try may change. */
function useTriedLines() {
  return useLoad("capacity-try-staff-lines", async (signal) => {
    const page = await api.request("get", "/api/v1/capacity-lines", {
      query: {
        filter: `side:eq:supply category:eq:${STAFF} effect:eq:add`,
        include_drafts: true,
        sort: ["name"],
        limit: EVERY,
      },
      signal,
    });
    return page.items;
  });
}

/** What became of one setting an Admin saved from a Try. */
interface Saved {
  key: FigureKey;
  value: string | null;
  ok: boolean;
  message: string;
  /** Refused as changed after this Try: a warning (P-387 (2)). */
  stale?: boolean;
}

interface CapacityTryProps {
  /** The settings in force, as `GET /settings` gives them. */
  settings: readonly Setting[];
  /** Whether the person may save the settings tried: an Admin. */
  maySave: boolean;
  /** Settings were saved, or refused: the balance in force and the settings are read again. */
  onSaved: () => void;
}

/**
 * The Try panel: each figure prefilled with the one in force, the staff lines with their
 * quantities to change and a box to leave each out, rows to add, and the balance tried
 * beside the one in force once it is tried.
 */
export function CapacityTry({ settings, maySave, onSaved }: CapacityTryProps) {
  const inForce = useMemo(() => figuresOf(settings), [settings]);
  const lines = useTriedLines();
  // What the last save did: it outlives the form, which starts again from the settings
  // once they are saved and read again.
  const [saved, setSaved] = useState<Saved[]>([]);
  return (
    <section aria-labelledby="capacity-try" data-testid="capacity-try" className="panel t-panel">
      <h2 id="capacity-try">Try</h2>
      <p>
        What would other figures give? Change the defaults and minimums of the support weight, the
        weight one engineer carries or the stack discount. Change, leave out or add staff lines.
        Then press Try to see their balance beside the balance in force. Try saves nothing, and
        writes nothing to the audit trail.
      </p>
      <Problem error={lines.error} />
      <SavedList saved={saved} />
      {lines.loading && !lines.data && <UnderWay words={LOADING} />}
      {lines.data && (
        <TryForm
          key={JSON.stringify(inForce)}
          inForce={inForce}
          settings={settings}
          staff={staffLinesOf(lines.data)}
          maySave={maySave}
          onSaving={() => setSaved([])}
          // The settings are read again after every save, so that a Try again starts from
          // those that someone else saved meanwhile.
          onSaved={(done) => {
            setSaved(done);
            onSaved();
          }}
        />
      )}
    </section>
  );
}

interface TryFormProps {
  inForce: Figures;
  /** The settings as the page read them, with their versions. */
  settings: readonly Setting[];
  staff: StaffLineTry[];
  maySave: boolean;
  onSaving: () => void;
  /** What became of each setting that was to be saved. */
  onSaved: (saved: Saved[]) => void;
}

/** A Try's answer, with the version of each setting that the Try was worked out from. */
interface Answer {
  value: TryAnswer;
  /** The request it answers, as JSON: a Try changed since is to be tried again. */
  sent: string;
  versions: ReadonlyMap<string, number>;
}

function TryForm({ inForce, settings, staff, maySave, onSaving, onSaved }: TryFormProps) {
  const [figures, setFigures] = useState<Figures>(inForce);
  const [lines, setLines] = useState<StaffLineTry[]>(staff);
  const [added, setAdded] = useState<AddedLine[]>([]);
  const [nextId, setNextId] = useState(1);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asked, setAsked] = useState<TryRequest | null>(null);
  const trying = useAction();
  // The button is under every figure: the box refused is brought to the reader (P-396).
  const [form, refusedNow] = useShownRefusal();
  const [saving, setSaving] = useState(false);
  const request = tryRequest(figures, inForce, lines, added);
  const sentNow = JSON.stringify(request.body);

  // The server's message of each input, by the field it names: a figure by its key, a
  // staff line by its place in the request that was refused. What it says of a line left
  // out, which has no input of its own, is listed above the form.
  const known = useMemo(() => {
    const names: string[] = [...FIGURE_KEYS];
    for (let place = 0; place < (asked?.changed.length ?? 0); place += 1) {
      names.push(`staff.change.${place}.quantity`, `staff.change.${place}.units_each`);
      names.push(`staff.change.${place}`);
    }
    for (let place = 0; place < (asked?.added.length ?? 0); place += 1) {
      names.push(`staff.add.${place}.name`, `staff.add.${place}.quantity`);
      names.push(`staff.add.${place}.units_each`);
    }
    return names;
  }, [asked]);
  const refused = fieldErrors(trying.error, known).shown;
  const where = asked ? staffFields(asked) : null;
  // What is said of a changed line as a whole, that it is retired, is said by its quantity.
  const changeError = (hid: string, field: "quantity" | "units_each") => {
    const place = where?.change.get(hid);
    if (place === undefined) return undefined;
    const whole = field === "quantity" ? refused[`staff.change.${place}`] : undefined;
    return refused[`staff.change.${place}.${field}`] ?? whole;
  };
  const addError = (id: number, field: "name" | "quantity" | "units_each") => {
    const place = where?.add.get(id);
    return place === undefined ? undefined : refused[`staff.add.${place}.${field}`];
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    onSaving();
    setAsked(request);
    // Save sends these versions, so that a setting someone else changes after this Try is
    // refused as stale rather than written over.
    const versions = new Map(settings.map((one) => [one.key, one.row_version]));
    const result = await trying.run(() =>
      api.request("post", "/api/v1/reports/capacity/try", { body: request.body }),
    );
    if (result.ok) setAnswer({ value: result.value, sent: sentNow, versions });
    else refusedNow();
  }

  function startAgain() {
    setFigures(inForce);
    setLines(staff);
    setAdded([]);
    setAnswer(null);
    setAsked(null);
    onSaving();
    trying.clear();
  }

  /**
   * Save each setting the Try changed, one after another, at the value tried, with the
   * version the Try was worked out from. 0.9.25: then with the version each save answers,
   * so that Save pressed again before the page reads the settings again saves again, and is
   * not refused against the save before it.
   */
  async function save({ value, versions }: Answer) {
    const wanted = settingsToSave(value.parameters);
    setSaving(true);
    onSaving();
    const done: Saved[] = [];
    const after = new Map(versions);
    for (const one of wanted) {
      try {
        const saved = await api.request("put", "/api/v1/settings/{key}", {
          path: { key: one.key },
          body: { row_version: after.get(one.key) ?? 0, value: one.value },
        });
        after.set(one.key, saved.row_version);
        done.push({ ...one, ok: true, message: "" });
      } catch (thrown) {
        const error = toApiError(thrown);
        done.push({ ...one, ok: false, message: refusalText(error), stale: error.stale });
      }
    }
    setAnswer((was) => (was === null ? was : { ...was, versions: after }));
    setSaving(false);
    onSaved(done);
  }

  const stale = answer !== null && answer.sent !== sentNow;
  const toSave = answer ? settingsToSave(answer.value.parameters) : [];
  const busy = trying.busy || saving;

  return (
    <>
      <form onSubmit={submit} className="stack" noValidate data-testid="try-form" ref={form}>
        <Problem
          error={trying.error}
          shown={Object.keys(refused)}
          labels={{
            staff: "Staff lines",
            // A line left out is named by the message itself.
            ...Object.fromEntries(lines.map((_, place) => [`staff.leave_out.${place}`, ""])),
          }}
        />
        <fieldset>
          <legend>The figures</legend>
          <div className="fields">
            {FIGURE_KEYS.map((key) => (
              <TextField
                key={key}
                label={figureLabel(key)}
                name={key}
                value={figures[key]}
                onChange={(next) => setFigures((was) => ({ ...was, [key]: next }))}
                inputMode="decimal"
                autoComplete="off"
                disabled={busy}
                hint={`${figureHint(key)} In force: ${inForce[key] || "blank"}.`}
                error={refused[key]}
              />
            ))}
          </div>
        </fieldset>
        <StaffLines lines={lines} busy={busy} onChange={setLines} error={changeError} />
        <AddedLines
          added={added}
          busy={busy}
          onChange={setAdded}
          onAdd={() => {
            setAdded((was) => [...was, { id: nextId, name: "", quantity: "1", unitsEach: "1" }]);
            setNextId((id) => id + 1);
          }}
          error={addError}
        />
        <p className="actions">
          <button type="submit" className="t-primary" disabled={busy}>
            Try
          </button>
          <button type="button" disabled={busy} onClick={startAgain}>
            Start again from what is in force
          </button>
        </p>
      </form>
      {trying.busy && <UnderWay words="Working it out…" />}
      {answer && (
        <section aria-labelledby="capacity-tried" data-testid="try-answer">
          <h3 id="capacity-tried">The balance tried</h3>
          {stale && (
            <p className="warning t-message t-warning" data-testid="try-stale">
              Figures or staff lines changed since this Try. Try again to see what they give.
            </p>
          )}
          <TriedBeside inForce={answer.value.in_force} tried={answer.value.tried} />
          <TriedStaff value={answer.value} />
          <section aria-labelledby="capacity-save" data-testid="try-save">
            <h4 id="capacity-save">Saving the settings tried</h4>
            {toSave.length === 0 ? (
              <p className="muted">Every setting tried is the one in force: nothing to save.</p>
            ) : (
              <p>
                The settings tried that are not the ones in force:{" "}
                <span data-testid="try-changed">
                  {toSave.map((one) => `${one.key} at ${triedText(one.key, one.value)}`).join(", ")}
                </span>
                .
              </p>
            )}
            {maySave && toSave.length > 0 && (
              <p className="actions">
                <button
                  type="button"
                  className="t-primary"
                  disabled={busy || stale}
                  onClick={() => save(answer)}
                >
                  Save these settings
                </button>
                <span className="hint">
                  Each is saved as a change of its own, and audited. {STAFF_NOT_SAVED}
                </span>
              </p>
            )}
            {!maySave && (
              <p className="hint">
                An Admin saves the settings once the team agrees an estimate. {STAFF_NOT_SAVED}
              </p>
            )}
            {/* 0.9.24: heard, as the Saving… of a record's form is (P-366). */}
            {saving && <UnderWay words="Saving…" />}
          </section>
        </section>
      )}
    </>
  );
}

function refusalText(error: ApiError): string {
  const fields = Object.values(error.fields);
  if (error.stale) return "Not saved: settings changed after this Try. Try again.";
  return sentence([error.message, ...fields].filter(Boolean).join(": "));
}

/**
 * Which settings were saved and which were refused, each with why. 0.9.24: both regions are
 * on the page before the words come, so that a screen reader says them (P-366).
 */
export function SavedList({ saved }: { saved: readonly Saved[] }) {
  const good = saved.filter((one) => one.ok);
  // 0.9.27: a warning, in orange, of those changed after this Try, each in its own words,
  // which begin "Not saved:"; an error, in red, of any other refused, under "Not saved:"
  // (P-387 (2)). Each in a notice of its own, where both are (review of round 3, pages-7).
  const stale = saved.filter((one) => !one.ok && one.stale);
  const refused = saved.filter((one) => !one.ok && !one.stale);
  return (
    <div data-testid="try-saved">
      <Notice
        text={
          good.length > 0
            ? `Saved: ${good.map((one) => `${one.key} at ${triedText(one.key, one.value)}`).join(", ")}.`
            : ""
        }
      />
      <div aria-live="assertive" aria-atomic="true">
        {stale.length > 0 && (
          <div className={NOTICE.warn} data-testid="try-stale">
            <NotSaved settings={stale} />
          </div>
        )}
        {refused.length > 0 && (
          <div className={NOTICE.error} data-testid="try-refused">
            <p>
              <strong>Not saved:</strong>
            </p>
            <NotSaved settings={refused} />
          </div>
        )}
      </div>
    </div>
  );
}

/** The settings a Save did not save, each with why. */
function NotSaved({ settings }: { settings: readonly Saved[] }) {
  return (
    <ul>
      {settings.map((one) => (
        <li key={one.key} data-setting={one.key}>
          <span className="mono">{one.key}</span>: {one.message}
        </li>
      ))}
    </ul>
  );
}

/** The staff lines as they were tried: added, changed and left out, by name. */
function TriedStaff({ value }: { value: TryAnswer }) {
  const { add, change, leave_out: leftOut } = value.parameters.staff;
  if (add.length + change.length + leftOut.length === 0) return null;
  return (
    <div data-testid="tried-staff">
      <h4>The staff lines tried</h4>
      <ul className="plain-list">
        {add.map((line) => (
          <li key={`add ${line.name}`} data-tried="add">
            Added: {line.name}, {line.quantity} × {line.units_each} = {line.units} units
          </li>
        ))}
        {change.map((line) => (
          <li key={`change ${line.hid}`} data-tried="change">
            Changed: {line.name}, {line.quantity} × {line.units_each} = {line.units} units
          </li>
        ))}
        {leftOut.map((line) => (
          <li key={`out ${line.hid}`} data-tried="leave_out">
            Left out: {line.name}
          </li>
        ))}
      </ul>
      <p className="hint">
        A staff line tried, changed or added, counts as active and in date in both views. A line
        that multiplies works on a changed line as tried. It skips a line left out, and every added
        line, since it names the lines it works on.
      </p>
    </div>
  );
}

interface StaffLinesProps {
  lines: StaffLineTry[];
  busy: boolean;
  onChange: (lines: StaffLineTry[]) => void;
  error: (hid: string, field: "quantity" | "units_each") => string | undefined;
}

/** The staff lines that are there: each with its quantity and units to change, and a box to leave it out. */
function StaffLines({ lines, busy, onChange, error }: StaffLinesProps) {
  const sorting = useSorting(lines, {
    name: (line) => line.name,
    standing: (line) => line.standing,
    quantity: (line) => decimalValue(line.triedQuantity),
    units_each: (line) => decimalValue(line.triedUnitsEach),
    leave_out: (line) => (line.leaveOut ? "Left out" : null),
  });
  const put = (hid: string, change: Partial<StaffLineTry>) =>
    onChange(lines.map((line) => (line.hid === hid ? { ...line, ...change } : line)));
  return (
    <fieldset>
      <legend>The staff lines</legend>
      {lines.length === 0 ? (
        <p className="muted">No staff line that adds. Add one to try below.</p>
      ) : (
        <div className="scroll">
          <table data-testid="try-staff">
            <caption className="visually-hidden">
              The staff lines, each with its quantity and units of one to try, and whether to leave
              it out
            </caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="name">
                  Line
                </SortTh>
                <SortTh sort={sorting} column="standing">
                  Counts now
                </SortTh>
                <SortTh sort={sorting} column="quantity">
                  Quantity
                </SortTh>
                <SortTh sort={sorting} column="units_each">
                  Units each
                </SortTh>
                <SortTh sort={sorting} column="leave_out">
                  Leave out
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((line) => (
                <tr key={line.hid} data-line={line.name}>
                  <th scope="row">{line.name}</th>
                  <td>
                    {line.standing === "active"
                      ? "Yes"
                      : line.standing === "draft"
                        ? "With the drafts: a draft"
                        : "No: out of date"}
                  </td>
                  <td>
                    <TextField
                      label={`Quantity of ${line.name}`}
                      name={`quantity-${line.hid}`}
                      value={line.triedQuantity}
                      onChange={(next) => put(line.hid, { triedQuantity: next })}
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={busy || line.leaveOut}
                      error={error(line.hid, "quantity")}
                    />
                  </td>
                  <td>
                    <TextField
                      label={`Units each of ${line.name}`}
                      name={`units-${line.hid}`}
                      value={line.triedUnitsEach}
                      onChange={(next) => put(line.hid, { triedUnitsEach: next })}
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={busy || line.leaveOut}
                      error={error(line.hid, "units_each")}
                    />
                  </td>
                  <td>
                    <CheckField
                      label={`Leave out ${line.name}`}
                      name={`leave-out-${line.hid}`}
                      checked={line.leaveOut}
                      onChange={(on) => put(line.hid, { leaveOut: on })}
                      disabled={busy}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </fieldset>
  );
}

interface AddedLinesProps {
  added: AddedLine[];
  busy: boolean;
  onChange: (added: AddedLine[]) => void;
  onAdd: () => void;
  error: (id: number, field: "name" | "quantity" | "units_each") => string | undefined;
}

/** Staff lines that are not there, tried as if they were: a name, a quantity and the units of one. */
function AddedLines({ added, busy, onChange, onAdd, error }: AddedLinesProps) {
  const sorting = useSorting(added, {
    name: (row) => row.name,
    quantity: (row) => decimalValue(row.quantity),
    units_each: (row) => decimalValue(row.unitsEach),
  });
  const put = (id: number, change: Partial<AddedLine>) =>
    onChange(added.map((row) => (row.id === id ? { ...row, ...change } : row)));
  return (
    <fieldset>
      <legend>Staff lines to add</legend>
      {added.length > 0 && (
        <div className="scroll">
          <table data-testid="try-added">
            <caption className="visually-hidden">Staff lines to try as if they were there</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="name">
                  Name
                </SortTh>
                <SortTh sort={sorting} column="quantity">
                  Quantity
                </SortTh>
                <SortTh sort={sorting} column="units_each">
                  Units each
                </SortTh>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((row) => (
                <tr key={row.id} data-added={row.id}>
                  <td>
                    <TextField
                      label={`Name of added line ${row.id}`}
                      name={`added-name-${row.id}`}
                      value={row.name}
                      onChange={(next) => put(row.id, { name: next })}
                      autoComplete="off"
                      maxLength={200}
                      disabled={busy}
                      error={error(row.id, "name")}
                    />
                  </td>
                  <td>
                    <TextField
                      label={`Quantity of added line ${row.id}`}
                      name={`added-quantity-${row.id}`}
                      value={row.quantity}
                      onChange={(next) => put(row.id, { quantity: next })}
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={busy}
                      error={error(row.id, "quantity")}
                    />
                  </td>
                  <td>
                    <TextField
                      label={`Units each of added line ${row.id}`}
                      name={`added-units-${row.id}`}
                      value={row.unitsEach}
                      onChange={(next) => put(row.id, { unitsEach: next })}
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={busy}
                      error={error(row.id, "units_each")}
                    />
                  </td>
                  <td className="row-actions">
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Remove added line ${row.id}`}
                      onClick={() => onChange(added.filter((one) => one.id !== row.id))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="actions">
        <button type="button" disabled={busy} onClick={onAdd}>
          Add a staff line to try
        </button>
        <span className="hint">
          Try never saves a line added here. To keep a line, add it under Lines.
        </span>
      </p>
    </fieldset>
  );
}
