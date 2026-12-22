// 0.9.18: Admin › Choices › Countries and States: the lists an address takes its country
// and its state from, read by every role and changed by an Admin alone (P-318, P-321);
// and the addresses that hold a country or a state that no list holds, each a link to its
// place, where a person chooses the value.
//
// Every rule is the server's: the order of the lists, the United States first, the codes
// kept in capitals, and what is not changed or removed while an address holds it. A
// refusal is shown in its words. What the page keeps of its own is that the United
// States' code is not offered to change, nor the United States to remove, since neither
// is ever taken.

import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { api, type Schemas } from "../api";
import { ConfirmButton } from "../components/ConfirmButton";
import { SelectField } from "../components/Field";
import { Pager } from "../components/Pager";
import { Notice, Problem } from "../components/Problem";
import { CreateForm, EditForm } from "../components/RecordForm";
import { FormRow, useOpeners } from "../components/RowForm";
import { SortTh } from "../components/SortTh";
import { CountriesExport } from "../components/TableExports";
import { UnderWay } from "../components/UnderWay";
import {
  type Country,
  countryName,
  type State,
  stateCounts,
  statesOf,
  UNLISTED_ID,
  type UnlistedAddress,
  US,
  unlistedFieldLabel,
  unlistedSetLabel,
} from "../lib/countries";
import { plural } from "../lib/format";
import { type Removed, useAction, useLoad, useReloadOn, useRemoved } from "../lib/hooks";
import { useCountries, useStates } from "../lib/lists";
import { optionLabel, RECORD_STATUSES } from "../lib/options";
import type { FieldSpec } from "../lib/patch";
import { levelLabel, placePath } from "../lib/places";
import { useSorting } from "../lib/useSorting";
import { LOADING, saved } from "../lib/words";

/** The address of the list of one country's states, on this page. */
export function statesPath(country: string): string {
  return `/admin/choices?${new URLSearchParams({ list: "states", country }).toString()}`;
}

// A refusal on the code of a row names no input: its words stand as a sentence.
const ROW_LABELS = { code: "", name: "" } as const;

/** The hint of the name of a country or a state. */
const NAME_HINT = "As the forms of an address offer it, and as an address shows it";

/** Said in the hint of the code of a country and of a state. */
const CODE_HELD = "A code that an address holds cannot change.";

/** The fields of a country, in its form. The United States' code is shown, and kept. */
function countrySpecs(country: Country | null): FieldSpec[] {
  return [
    {
      name: "code",
      label: "Code",
      kind: "text",
      required: true,
      maxLength: 2,
      hint: `Its ISO 3166-1 alpha-2 code, two letters, such as MX, kept in capitals. ${CODE_HELD}`,
      ...(country?.code === US
        ? { shownAs: () => "US, which the United States keeps: it can be renamed" }
        : {}),
    },
    {
      name: "name",
      label: "Name",
      kind: "text",
      required: true,
      maxLength: 100,
      hint: NAME_HINT,
    },
  ];
}

/** The fields of a state, in its form. */
const STATE_SPECS: FieldSpec[] = [
  {
    name: "code",
    label: "Code",
    kind: "text",
    required: true,
    maxLength: 3,
    hint: `The part of its ISO 3166-2 code after the hyphen, 1 to 3 letters and digits, such as TX of US-TX, kept in capitals. ${CODE_HELD}`,
  },
  {
    name: "name",
    label: "Name",
    kind: "text",
    required: true,
    maxLength: 100,
    hint: NAME_HINT,
  },
];

interface ListProps {
  mayEdit: boolean;
}

/** Admin › Choices › Countries: every country, the United States first, then by name. */
export function CountriesList({ mayEdit }: ListProps) {
  const countries = useCountries();
  const states = useStates();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState("");
  const [done, setDone] = useState("");
  // Counts the changes made here, so that the addresses not in the lists are read again.
  const [turn, setTurn] = useState(0);
  // 0.9.27: a country that someone else removed meanwhile is said above the table, and the lists
  // are read again, so that its row goes, and its form (P-386).
  const removed = useRemoved(readAgain);
  const action = useAction(undefined, undefined, removed.heard);
  const rows = countries.data ?? [];
  // Null until the states are read: a country is then not said to have none.
  const counts = states.data ? stateCounts(states.data) : null;
  const sorting = useSorting(rows, {
    code: (country) => country.code,
    name: (country) => country.name,
    states: (country) => counts?.get(country.code) ?? 0,
  });
  const openers = useOpeners(countries);
  const columns = mayEdit ? 4 : 3;

  function close(hid: string, reading = false) {
    setEditing("");
    openers.closed(hid, reading);
  }

  function readAgain() {
    setTurn((count) => count + 1);
    countries.reload();
    states.reload();
  }

  function changed(text: string) {
    setDone(text);
    readAgain();
  }

  async function remove(country: Country) {
    setDone("");
    const result = await action.run(() =>
      api.request("delete", "/api/v1/countries/{hid}", { path: { hid: country.hid } }),
    );
    if (result.ok) {
      const gone = counts?.get(country.code) ?? 0;
      changed(
        gone > 0
          ? `${country.name} removed, with its ${plural(gone, "state")}.`
          : `${country.name} removed.`,
      );
    }
  }

  return (
    <>
      {mayEdit && !adding && (
        <p className="actions">
          <button
            type="button"
            className="t-primary"
            onClick={() => {
              setDone("");
              setAdding(true);
            }}
          >
            New country
          </button>
        </p>
      )}
      {adding && (
        <CreateForm<Schemas["CountryCreate"], Country>
          title="New country"
          specs={countrySpecs(null)}
          create={(body) => api.request("post", "/api/v1/countries", { body })}
          onCreated={(country) => {
            setAdding(false);
            // The form is gone: the keyboard goes to the new row's Edit, once the list
            // is read again and the row is there (review of the web, finding 10).
            openers.closed(country.hid, true);
            changed(`${country.name} added, as ${country.code}.`);
          }}
          onCancel={() => setAdding(false)}
          submitLabel="Add country"
        />
      )}
      <Problem error={countries.error} />
      <Problem error={states.error} />
      <Problem error={action.error} labels={ROW_LABELS} />
      <Problem error={removed.error} />
      <Notice text={done} />
      {countries.loading && !countries.data && <UnderWay words={LOADING} />}
      {countries.data && sorting.state !== null && (
        <p className="actions">
          <button type="button" onClick={sorting.reset}>
            Back to the order of the list
          </button>
        </p>
      )}
      {countries.data && (
        <div className="scroll">
          <table data-testid="countries" className="country-list">
            <caption className="visually-hidden">
              The countries, the United States first, then by name
            </caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="code">
                  Code
                </SortTh>
                <SortTh sort={sorting} column="name">
                  Name
                </SortTh>
                <SortTh sort={sorting} column="states">
                  States
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((country) => {
                const count = counts && (counts.get(country.code) ?? 0);
                const said = count === null ? "" : count === 0 ? "none" : plural(count, "state");
                return (
                  <Fragment key={country.hid}>
                    <tr data-country={country.code}>
                      <th scope="row" className="mono">
                        {country.code}
                      </th>
                      <td>{country.name}</td>
                      <td>
                        <Link
                          className="value-link"
                          to={statesPath(country.code)}
                          aria-label={`The states of ${country.name}${said && `: ${said}`}`}
                        >
                          {count === null ? "…" : count === 0 ? "None" : said}
                        </Link>
                      </td>
                      {mayEdit && (
                        <td className="row-actions">
                          <button
                            type="button"
                            ref={openers.opener(country.hid)}
                            onClick={() => {
                              setDone("");
                              action.clear();
                              openers.forget();
                              setEditing(country.hid);
                            }}
                            aria-label={`Edit ${country.name}`}
                            aria-expanded={editing === country.hid}
                          >
                            Edit
                          </button>
                          {country.code === US ? (
                            // No wider than Remove, so that a narrow window keeps the
                            // buttons of every row in view (review of the web, finding 15).
                            <span className="muted row-note" data-testid="us-stays">
                              Not removed
                              <span className="visually-hidden">
                                : the United States is always first in the list
                              </span>
                            </span>
                          ) : (
                            <ConfirmButton
                              label="Remove"
                              hiddenLabel={country.name}
                              title={`Remove ${country.name}?`}
                              confirmLabel="Remove country"
                              onConfirm={() => remove(country)}
                              confirmDisabled={count === null}
                              disabled={action.busy}
                            >
                              {count === null ? (
                                <p role="status">
                                  {states.error ? (
                                    "Could not count its states, so it cannot be removed here. Close this, then load the page again."
                                  ) : (
                                    <UnderWay words="Reading its states…" inline live={false} />
                                  )}
                                </p>
                              ) : (
                                <p>
                                  {count === 0
                                    ? "It has no states."
                                    : count === 1
                                      ? "Its one state is removed with it, in the same change."
                                      : `Its ${plural(count, "state")} are removed with it, in the same change.`}{" "}
                                  The server refuses to remove a country that an address holds, or
                                  whose state an address holds. It names the first place that holds
                                  it.
                                </p>
                              )}
                            </ConfirmButton>
                          )}
                        </td>
                      )}
                    </tr>
                    {mayEdit && editing === country.hid && (
                      <FormRow of={country.code} columns={columns}>
                        <RowEdit
                          title={`The country ${country.name}`}
                          testId="country-form"
                          specs={countrySpecs(country)}
                          record={country}
                          save={(body) =>
                            api.request("patch", "/api/v1/countries/{hid}", {
                              path: { hid: country.hid },
                              body,
                            })
                          }
                          onSaved={(now) => {
                            close(country.hid, true);
                            changed(saved(now.name));
                          }}
                          onClose={() => close(country.hid)}
                          onReload={countries.reload}
                          onRemoved={removed.heard}
                        />
                      </FormRow>
                    )}
                  </Fragment>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns} className="muted">
                    No countries.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <CountriesExport mayEdit={mayEdit} />
      <UnlistedAddresses
        turn={turn}
        ready={countries.data !== undefined && states.data !== undefined}
      />
    </>
  );
}

interface StatesListProps extends ListProps {
  /** The code of the country whose states are shown; blank is the United States. */
  country: string;
  onCountry: (code: string) => void;
}

/** Admin › Choices › States: the states of one country, by name, the United States' at first. */
export function StatesList({ mayEdit, country, onCountry }: StatesListProps) {
  const countries = useCountries();
  const states = useStates();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState("");
  const [done, setDone] = useState("");
  const [turn, setTurn] = useState(0);
  // 0.9.27: as a country of the list of countries (P-386).
  const removed = useRemoved(readAgain);
  const action = useAction(undefined, undefined, removed.heard);
  const known = countries.data ?? [];
  // A country the list does not hold, as one removed meanwhile, is the United States.
  const code = known.some((one) => one.code === country) ? country : US;
  const name = countryName(known, code);
  const rows = statesOf(states.data ?? [], code);
  const sorting = useSorting(rows, {
    code: (state) => state.code,
    name: (state) => state.name,
  });
  const openers = useOpeners(states);
  const columns = mayEdit ? 3 : 2;

  function close(hid: string, reading = false) {
    setEditing("");
    openers.closed(hid, reading);
  }

  function readAgain() {
    setTurn((count) => count + 1);
    states.reload();
  }

  function changed(text: string) {
    setDone(text);
    readAgain();
  }

  async function remove(state: State) {
    setDone("");
    const result = await action.run(() =>
      api.request("delete", "/api/v1/states/{hid}", { path: { hid: state.hid } }),
    );
    if (result.ok) changed(`${state.name} removed.`);
  }

  return (
    <>
      <div className="inline">
        <SelectField
          label="Country"
          name="country"
          value={code}
          onChange={(next) => {
            setDone("");
            setAdding(false);
            setEditing("");
            action.clear();
            onCountry(next);
          }}
        >
          {known.length === 0 && <option value={code}>{code}</option>}
          {known.map((one) => (
            <option key={one.hid} value={one.code}>
              {one.name}
            </option>
          ))}
        </SelectField>
      </div>
      {mayEdit && !adding && countries.data && (
        <p className="actions">
          <button
            type="button"
            className="t-primary"
            onClick={() => {
              setDone("");
              setAdding(true);
            }}
          >
            New state of {name}
          </button>
        </p>
      )}
      {adding && (
        <CreateForm<Omit<Schemas["StateCreate"], "country">, State>
          key={code}
          title={`New state of ${name}`}
          specs={STATE_SPECS}
          create={(body) =>
            api.request("post", "/api/v1/states", { body: { ...body, country: code } })
          }
          onCreated={(state) => {
            setAdding(false);
            // The keyboard goes to the new row's Edit, as for a new country (finding 10).
            openers.closed(state.hid, true);
            changed(`${state.name} added to ${name}, as ${state.code}.`);
          }}
          onCancel={() => setAdding(false)}
          submitLabel="Add state"
          labels={{ country: "Country" }}
        />
      )}
      <Problem error={countries.error} />
      <Problem error={states.error} />
      <Problem error={action.error} labels={ROW_LABELS} />
      <Problem error={removed.error} />
      <Notice text={done} />
      {states.loading && !states.data && <UnderWay words={LOADING} />}
      {states.data && (
        <div className="scroll">
          <table data-testid="states" data-country={code} className="country-list">
            <caption className="visually-hidden">The states of {name}, by name</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="code">
                  Code
                </SortTh>
                <SortTh sort={sorting} column="name">
                  Name
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((state) => (
                <Fragment key={state.hid}>
                  <tr data-state={state.code}>
                    <th scope="row" className="mono">
                      {state.code}
                    </th>
                    <td>{state.name}</td>
                    {mayEdit && (
                      <td className="row-actions">
                        <button
                          type="button"
                          ref={openers.opener(state.hid)}
                          onClick={() => {
                            setDone("");
                            action.clear();
                            openers.forget();
                            setEditing(state.hid);
                          }}
                          aria-label={`Edit ${state.name}`}
                          aria-expanded={editing === state.hid}
                        >
                          Edit
                        </button>
                        <ConfirmButton
                          label="Remove"
                          hiddenLabel={state.name}
                          title={`Remove ${state.name}?`}
                          confirmLabel="Remove state"
                          onConfirm={() => remove(state)}
                          disabled={action.busy}
                        >
                          <p>
                            The server refuses to remove a state that an address holds. It names the
                            first place that holds it.
                          </p>
                        </ConfirmButton>
                      </td>
                    )}
                  </tr>
                  {mayEdit && editing === state.hid && (
                    <FormRow of={state.code} columns={columns}>
                      <RowEdit
                        title={`The state ${state.name} of ${name}`}
                        testId="state-form"
                        specs={STATE_SPECS}
                        record={state}
                        save={(body) =>
                          api.request("patch", "/api/v1/states/{hid}", {
                            path: { hid: state.hid },
                            body,
                          })
                        }
                        onSaved={(now) => {
                          close(state.hid, true);
                          changed(saved(now.name));
                        }}
                        onClose={() => close(state.hid)}
                        onReload={states.reload}
                        onRemoved={removed.heard}
                      />
                    </FormRow>
                  )}
                </Fragment>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns} className="muted" data-testid="no-states">
                    {name} has no states listed: type the state of an address there as text.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <CountriesExport mayEdit={mayEdit} />
      <UnlistedAddresses
        turn={turn}
        ready={countries.data !== undefined && states.data !== undefined}
      />
    </>
  );
}

interface RowEditProps<R extends { hid: string; row_version: number }> {
  title: string;
  testId: string;
  specs: readonly FieldSpec[];
  record: R;
  save: (body: { row_version: number; code?: string; name?: string }) => Promise<R>;
  /** Given the record as it was saved: it is said by its new name (P-397). */
  onSaved: (now: R) => void;
  onClose: () => void;
  onReload: () => void;
  onRemoved: Removed["heard"];
}

/**
 * The form of one country or one state, beneath its row: its code and its name. 0.9.27: it
 * stays, with what was typed, while the list is read again, and takes the record read
 * again; Reload drops what was typed (P-386).
 */
function RowEdit<R extends { hid: string; row_version: number }>(props: RowEditProps<R>) {
  const { title, testId, specs, record, save, onSaved, onClose, onReload, onRemoved } = props;
  const heading = `edit-${testId}`;
  return (
    <section className="panel t-panel" aria-labelledby={heading} data-testid={testId}>
      <h2 id={heading}>{title}</h2>
      <EditForm<R, { row_version: number; code?: string; name?: string }>
        closes
        specs={specs}
        record={record}
        save={save}
        onSaved={onSaved}
        onReload={onReload}
        onRemoved={onRemoved}
      />
      <p className="actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </p>
    </section>
  );
}

// The addresses not in the lists are read a hundred to a page, as the server pages them.
const UNLISTED_PAGE = 100;

/**
 * Where the address names the addresses not in the lists, as the link of the Import page
 * does, the window is brought to their heading and the keyboard put on it: once for each
 * address, when the page above it and the list itself have come, so that rows drawn
 * above do not move it away again.
 */
function useToUnlisted(ready: boolean) {
  const { hash, key } = useLocation();
  const done = useRef("");
  useEffect(() => {
    if (!ready || done.current === key || hash !== `#${UNLISTED_ID}`) return;
    const heading = document.getElementById(UNLISTED_ID);
    if (!heading) return;
    done.current = key;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }, [hash, key, ready]);
}

/**
 * The addresses that hold a country or a state that no list holds, as the upgrade to
 * 0.9.18 kept them: each a link to its place, whose Details offer the lists to choose
 * from (P-321 (7)). Read again whenever `turn` changes, as after a change of the lists.
 * `ready` says that what stands above it on the page has come.
 */
export function UnlistedAddresses({ turn, ready }: { turn: number; ready: boolean }) {
  const [offset, setOffset] = useState(0);
  const unlisted = useLoad(`unlisted addresses ${offset}`, (signal) =>
    api.request("get", "/api/v1/places/unlisted-addresses", {
      query: { limit: UNLISTED_PAGE, offset },
      signal,
    }),
  );
  useReloadOn(turn, unlisted.reload);
  const page = unlisted.data;
  useToUnlisted(ready && page !== undefined);
  return (
    <section aria-labelledby={UNLISTED_ID} data-testid="unlisted-addresses">
      <h2 id={UNLISTED_ID} tabIndex={-1}>
        Addresses not in the lists
      </h2>
      <p className="hint">
        Each country and state of an address that no list holds. Some were typed before the lists
        were kept. Others are states typed for a country with no states listed, which show here once
        an Admin adds its first state. The retired places and the drafts are among them. Open a
        place, and choose its country or state from the lists in its Details. A value also leaves
        this list once a list holds it.
      </p>
      <Problem error={unlisted.error} />
      {unlisted.loading && !page && <UnderWay words={LOADING} />}
      {page && page.total === 0 && (
        <p className="muted" data-testid="unlisted-none">
          Every address holds a country and a state of the lists.
        </p>
      )}
      {page && page.total > 0 && (
        <>
          <div className="scroll">
            <table>
              <caption className="visually-hidden">
                The countries and states of addresses that no list holds, by the path of the place
              </caption>
              <thead>
                <tr>
                  <th scope="col">Place</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Address</th>
                  <th scope="col">Field</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((row: UnlistedAddress) => (
                  <tr
                    key={`${row.hid} ${row.field}`}
                    data-hid={row.hid}
                    data-field={row.field}
                    data-testid="unlisted-row"
                  >
                    <th scope="row">
                      <Link to={placePath(row.level, row.hid)}>{row.path}</Link>
                      {row.record_status !== "active" && (
                        <span className="badge t-badge t-attention">
                          {optionLabel(RECORD_STATUSES, row.record_status)}
                        </span>
                      )}
                    </th>
                    <td>{levelLabel(row.level)}</td>
                    <td>{unlistedSetLabel(row.set)}</td>
                    <td>{unlistedFieldLabel(row.field)}</td>
                    <td data-testid="unlisted-value">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* 0.9.33: past the end, the Pager goes to the last page (P-397). */}
          {(page.total > UNLISTED_PAGE || offset > 0) && (
            <Pager
              total={page.total}
              limit={UNLISTED_PAGE}
              offset={offset}
              noun="values not in the lists"
              onChange={setOffset}
            />
          )}
        </>
      )}
    </section>
  );
}
