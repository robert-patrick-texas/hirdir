import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import type { ApiError } from "../api/client";
import { useAuth } from "../auth";
import { ConfirmButton } from "../components/ConfirmButton";
import { CheckField, SelectField, TextField } from "../components/Field";
import { Notice, Problem } from "../components/Problem";
import { ChangedMeanwhile } from "../components/RecordForm";
import { AdminNav } from "../components/Shell";
import { SortTh } from "../components/SortTh";
import { UnderWay } from "../components/UnderWay";
import {
  sendFor,
  toApiError,
  useAction,
  useHeld,
  useLoad,
  useRemoved,
  useTitle,
} from "../lib/hooks";
import { CHOICE_LISTS, optionLabel } from "../lib/options";
import type { Option } from "../lib/patch";
import { reordered } from "../lib/reorder";
import { allows } from "../lib/roles";
import { useSorting } from "../lib/useSorting";
import { LOADING, saved } from "../lib/words";
import { CountriesList, StatesList } from "./CountryLists";

type Choice = Schemas["ChoiceOut"];

/**
 * 0.9.18: the lists an address takes its country and its state from, beside the lists of
 * choices: every role reads them and an Admin alone changes them (P-321).
 */
const ADDRESS_LISTS: readonly Option[] = [
  { value: "countries", label: "Countries" },
  { value: "states", label: "States" },
];

/**
 * Admin → Choices: the editable lists that some fields take their values from, and
 * since 0.9.18 the lists of countries and states, an Admin's (P-321).
 */
export function Choices() {
  useTitle("Choices");
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const wanted = params.get("list") ?? "";
  const list = [...CHOICE_LISTS, ...ADDRESS_LISTS].some((known) => known.value === wanted)
    ? wanted
    : "catalog_type";
  const country = params.get("country") ?? "";
  const ofAddresses = ADDRESS_LISTS.some((known) => known.value === list);

  return (
    <>
      <AdminNav />
      <h1>Choices</h1>
      {ofAddresses ? (
        <p data-testid="countries-intro">
          The countries and states that every address takes its own from, as ISO 3166 has them. A
          list shows each by its name, and the address keeps its code. Every role reads them; an
          Admin changes them. The United States is always first, and is the country of an address
          that names none. It may be renamed, but is neither removed nor given another code. A code
          that an address holds is not changed, nor removed.
        </p>
      ) : (
        <p>
          The values a field offers. A value is what is stored on a record; its label is what people
          read. A value in use cannot be removed, only made inactive: it is then no longer offered,
          and the records that hold it keep it.
        </p>
      )}
      <div className="inline">
        <SelectField
          label="List"
          name="list"
          value={list}
          onChange={(next) => setParams(next === "catalog_type" ? {} : { list: next })}
        >
          {CHOICE_LISTS.map((known) => (
            <option key={known.value} value={known.value}>
              {known.label}
            </option>
          ))}
          <optgroup label="Kept by an Admin">
            {ADDRESS_LISTS.map((known) => (
              <option key={known.value} value={known.value}>
                {known.label}
              </option>
            ))}
          </optgroup>
        </SelectField>
      </div>
      {list === "countries" ? (
        <CountriesList mayEdit={allows(user.role, "admin")} />
      ) : list === "states" ? (
        <StatesList
          mayEdit={allows(user.role, "admin")}
          country={country}
          onCountry={(code) => setParams({ list: "states", country: code })}
        />
      ) : (
        <ChoiceValues key={list} list={list} mayEdit={allows(user.role, "inventory")} />
      )}
    </>
  );
}

/** The values of one list of choices, which the Inventory role edits. */
function ChoiceValues({ list, mayEdit }: { list: string; mayEdit: boolean }) {
  const choices = useLoad(`choices ${list}`, (signal) =>
    api.request("get", "/api/v1/choices", { query: { list }, signal }),
  );
  const [done, setDone] = useState("");
  const rows = choices.data ?? [];
  // 0.9.27: a value that someone else removed meanwhile is said above the table, and the
  // list is read again, so that its row goes (P-386).
  const removed = useRemoved(choices.reload);
  // 0.9.27: one action for the rows, which takes the version of the value pressed: its stale
  // refusal stands in its row (P-386 (2)).
  const action = useAction(
    (hid) => rows.find((one) => one.hid === hid)?.row_version,
    undefined,
    removed.heard,
  );
  const sorting = useSorting(rows, {
    value: (choice) => choice.value,
    label: (choice) => choice.label,
    offered: (choice) => choice.active,
  });
  // The list has an order of its own, and Up and Down move a value in that order: the
  // place of a value is its place in the list, not in the table as a header has sorted it.
  const places = new Map(rows.map((choice, place) => [choice.hid, place]));
  const sorted = sorting.state !== null;

  function changed(text: string) {
    setDone(text);
    choices.reload();
  }

  /** Move one value a place up or down, by giving the list an order with room in it. */
  async function move(choice: Choice, by: -1 | 1) {
    // 0.9.27: the button stays enabled while its change is out, so that pressed by the keyboard
    // it keeps it when refused; a press meanwhile is not sent, and says so (P-386 (5)).
    setDone("");
    const changes = reordered(rows, choice.hid, by).map(({ hid, row_version, sort }) => ({
      row: { version: row_version, hid },
      sort,
    }));
    const gone: string[] = [];
    const result = await action.run(
      async () => {
        // Each value is named as it is sent: a stale refusal is of that value, which may not
        // be the value moved, as that keeps its place number where it has the new one already.
        for (const { row, sort } of changes) {
          try {
            await sendFor(row, () =>
              api.request("patch", "/api/v1/choices/{hid}", {
                path: { hid: row.hid },
                body: { row_version: row.version, sort },
              }),
            );
          } catch (thrown) {
            // 0.9.33: another value that someone else removed needs no place: the value moves
            // without it, and is not said to be removed itself (P-397).
            if (row.hid === choice.hid || toApiError(thrown).status !== 404) throw thrown;
            gone.push(rows.find((one) => one.hid === row.hid)?.value ?? "");
          }
        }
      },
      { version: choice.row_version, hid: choice.hid },
      changes.map((change) => change.row),
    );
    if (!result.ok) return;
    // 0.9.27: read again once the value has moved. A refusal stays to be read, as of any
    // other button: a stale one offers Reload, and the list read at once would take it away
    // (P-386 (2)).
    choices.reload();
    setDone(
      [`${choice.value} moved.`, ...gone.map((value) => `Someone else removed ${value}.`)].join(
        " ",
      ),
    );
  }

  async function remove(choice: Choice) {
    setDone("");
    const result = await action.run(() =>
      api.request("delete", "/api/v1/choices/{hid}", { path: { hid: choice.hid } }),
    );
    if (result.ok) changed(`${choice.value} removed.`);
  }

  return (
    <>
      {list === "item_condition" && (
        <p className="hint">
          The condition of an item: the state of its hardware, as a person knows it. Health comes
          from the first six values: good is good; degraded and suspect are degraded; failed and
          dead are failed; untested is unknown. A value added here is a condition like any other,
          but says nothing about health.
        </p>
      )}

      <Problem error={choices.error} />
      {/* A removal's refusal: it sends no version. */}
      <Problem error={action.refusal(null)} />
      <Problem error={removed.error} />
      <Notice text={done} />
      {choices.loading && !choices.data && <UnderWay words={LOADING} />}
      {choices.data && sorted && (
        <p className="actions">
          <button type="button" onClick={sorting.reset}>
            Back to their own order
          </button>
        </p>
      )}
      {choices.data && (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">
              The values of {optionLabel(CHOICE_LISTS, list)}, in their order
            </caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="value">
                  Value
                </SortTh>
                <SortTh sort={sorting} column="label">
                  Label
                </SortTh>
                <SortTh sort={sorting} column="offered">
                  Offered
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((choice) => (
                <tr key={choice.hid} className={choice.active ? undefined : "dim"}>
                  <th scope="row" className="mono">
                    {choice.value}
                  </th>
                  {mayEdit ? (
                    <ChoiceRow
                      key={choice.hid}
                      choice={choice}
                      onChanged={changed}
                      onReload={choices.reload}
                      onRemoved={removed.heard}
                    />
                  ) : (
                    <>
                      <td>{choice.label}</td>
                      <td>{choice.active ? "Yes" : "No"}</td>
                    </>
                  )}
                  {mayEdit && (
                    <td className="row-actions">
                      <button
                        type="button"
                        disabled={sorted || places.get(choice.hid) === 0}
                        onClick={() => move(choice, -1)}
                        aria-label={`Move ${choice.value} up`}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        disabled={sorted || places.get(choice.hid) === rows.length - 1}
                        onClick={() => move(choice, 1)}
                        aria-label={`Move ${choice.value} down`}
                      >
                        Down
                      </button>
                      <ConfirmButton
                        label="Remove"
                        title={`Remove ${choice.value}?`}
                        confirmLabel="Remove value"
                        onConfirm={() => remove(choice)}
                        disabled={action.busy}
                      >
                        <p>
                          The server refuses to remove a value that a record still holds. Stop
                          offering it instead.
                        </p>
                      </ConfirmButton>
                      <Problem error={action.refusal(choice.hid)} onReload={choices.reload} />
                    </td>
                  )}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={mayEdit ? 4 : 3} className="muted">
                    No value in this list.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {mayEdit && (
        <NewChoice
          key={list}
          list={list}
          after={rows.reduce((highest, choice) => Math.max(highest, choice.sort), 0)}
          onCreated={(choice) => changed(`${choice.value} added.`)}
        />
      )}
    </>
  );
}

interface ChoiceRowProps {
  choice: Choice;
  onChanged: (text: string) => void;
  onReload: () => void;
  /** The value was removed meanwhile: its table says so. */
  onRemoved: (error: ApiError) => void;
}

/**
 * The cells of one value that can be changed: its label, and whether it is offered.
 *
 * 0.9.27: keyed by the value alone, the row keeps what was typed while the list is read
 * again, and is sent with the value's version. What is typed or ticked follows the value
 * read again until it is changed here, and says so where somebody else changed it
 * meanwhile. Reload drops it (P-386).
 */
function ChoiceRow({ choice, onChanged, onReload, onRemoved }: ChoiceRowProps) {
  const [label, setLabel, undoLabel, labelMeanwhile] = useHeld(choice.label, choice.label);
  const [active, setActive, undoActive, activeMeanwhile] = useHeld(
    choice.active,
    choice.active ? "Yes" : "No",
  );
  const action = useAction(choice.row_version, choice.hid, onRemoved);
  const dirty = label.trim() !== choice.label || active !== choice.active;

  async function save() {
    // Only what changed is sent, with the version this row was read at.
    const body: Schemas["ChoicePatch"] = { row_version: choice.row_version };
    if (label.trim() !== choice.label) body.label = label.trim();
    if (active !== choice.active) body.active = active;
    const result = await action.run(() =>
      api.request("patch", "/api/v1/choices/{hid}", { path: { hid: choice.hid }, body }),
    );
    if (!result.ok) return;
    // The label is held as it was sent, which the value read again has: no change made
    // meanwhile by somebody else.
    setLabel(label.trim());
    onChanged(saved(choice.value));
  }

  return (
    <>
      <td>
        <Problem
          error={action.error}
          shown={["label", "active"]}
          onReload={() => {
            undoLabel();
            undoActive();
            onReload();
          }}
        />
        <ChangedMeanwhile
          told={[
            [`Label of ${choice.value}`, labelMeanwhile],
            [`Offer ${choice.value}`, activeMeanwhile],
          ]}
        />
        <div className="cell-form">
          <TextField
            label={`Label of ${choice.value}`}
            name={`label-${choice.hid}`}
            value={label}
            onChange={setLabel}
            maxLength={100}
            autoComplete="off"
            error={action.error?.fields.label}
            hint={labelMeanwhile}
          />
          <button type="button" onClick={save} disabled={action.busy || !dirty}>
            Save
          </button>
        </div>
      </td>
      <td>
        <CheckField
          label={`Offer ${choice.value}`}
          name={`active-${choice.hid}`}
          checked={active}
          onChange={setActive}
          error={action.error?.fields.active}
          hint={activeMeanwhile}
        />
      </td>
    </>
  );
}

interface NewChoiceProps {
  list: string;
  /** The highest place in the order so far: a new value goes after it. */
  after: number;
  onCreated: (choice: Choice) => void;
}

function NewChoice({ list, after, onCreated }: NewChoiceProps) {
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  const action = useAction();
  const fields = action.error?.fields ?? {};

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Schemas["ChoiceCreate"] = {
      list,
      value: value.trim(),
      label: label.trim(),
      sort: after + 10,
    };
    const result = await action.run(() => api.request("post", "/api/v1/choices", { body }));
    if (!result.ok) return;
    setValue("");
    setLabel("");
    onCreated(result.value);
  }

  return (
    <section className="panel t-panel" aria-labelledby="new-choice">
      <h2 id="new-choice">New value</h2>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={["value", "label", "list"]} />
        <div className="fields">
          <TextField
            label="Value"
            name="value"
            value={value}
            onChange={setValue}
            required
            maxLength={40}
            autoComplete="off"
            hint="Lower-case letters, digits, hyphens and underscores. It cannot be changed later."
            error={fields.value ?? fields.list}
          />
          <TextField
            label="Label"
            name="label"
            value={label}
            onChange={setLabel}
            maxLength={100}
            autoComplete="off"
            hint="What people read. Left blank, the value itself."
            error={fields.label}
          />
        </div>
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || value.trim() === ""}>
            Add value
          </button>
        </p>
      </form>
    </section>
  );
}
