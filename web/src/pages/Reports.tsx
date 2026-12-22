import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { CheckField, SelectField, TextField } from "../components/Field";
import { HealthMark } from "../components/Health";
import { OperatorMark } from "../components/Operator";
import { Pager, toOffset } from "../components/Pager";
import { Problem } from "../components/Problem";
import { Counted, RankCell, RankHead, RankNote } from "../components/Ranked";
import { ReportsNav } from "../components/ReportsNav";
import { SortTh } from "../components/SortTh";
import { ConditionTotals, HeadlineTotals, ManagementTotals } from "../components/Totals";
import { UnderWay } from "../components/UnderWay";
import { addressRoleLabel, holderKind, holderPath, networkText } from "../lib/addresses";
import { contractPath } from "../lib/contracts";
import { ITEM_WORDS, parseFilter } from "../lib/filter";
import { plural } from "../lib/format";
import { HEALTHS } from "../lib/health";
import { useLoad, useShown, useTitle } from "../lib/hooks";
import { useRefusedBox } from "../lib/keyboard";
import { useChoices, useOperatorMarks, useSettings } from "../lib/lists";
import { type Mark, operatorPath } from "../lib/operators";
import type { Option } from "../lib/patch";
import { ranking } from "../lib/rank";
import { settingText } from "../lib/settings";
import { decimalValue, type SortColumns } from "../lib/sort";
import {
  type By,
  byLabel,
  type CountHref,
  countHref,
  isBy,
  isByPlace,
  isManagementBy,
  MANAGEMENT_BY,
  MANAGEMENT_COUNTS,
  type ManagementBy,
  type ReportView,
  rowDetail,
  rowLabel,
  rowRecordPath,
  SUMMARY_BY,
  SUMMARY_COUNTS,
  type SummaryRow,
  settingList,
  summaryQuery,
} from "../lib/summary";
import { DUPLICATES_SORT } from "../lib/tableSorts";
import { useServerSort } from "../lib/useServerSort";
import { useSorting } from "../lib/useSorting";
import { COUNTING, LOADING, NO_ITEM_IN_VIEW, SHOW_ARCHIVED, SHOW_DRAFTS } from "../lib/words";

const DUPLICATES_PAGE = 50;

// What to say beneath a report whose rows are places.
const PLACE_ROWS = {
  site: "Each site is named by its path. Its row holds the items whose location in force is in it. Items that are nowhere have a row of their own.",
  region:
    "Each region is named by its path. Its row holds everything at or under it: an item is in the row of each region above it, and the totals count it once. Items that are nowhere have a row of their own.",
} as const;

// What to say beneath a report whose rows are contracts.
const CONTRACT_ROWS =
  "An item is in the row of each contract that covers it today, and the totals count it once. Items that no contract covers have a row of their own.";

// 0.9.4: what to say beneath a report by group and by model (P-178, P-180).
const OTHER_ROWS = {
  group:
    "A group's row holds its current members, the members of each group in it at any depth, and all their minor items. An item in several groups is in the row of each, and the totals count it once. Items in no group have a row of their own.",
  model:
    "A model is a vendor's product, named by its vendor and its PID, so the models of all vendors rank together. By type counts the items of one type, whatever the vendor. Items with no catalog entry have a row of their own.",
} as const;

function otherRows(by: string): string | null {
  return by === "group" || by === "model" ? OTHER_ROWS[by] : null;
}

type NamedRow = Parameters<typeof rowDetail>[1] & { label: string | null };

/**
 * What a row of a report is called. A row of an operator is that operator's mark: the
 * label in its colour, as a link to its page, with the person behind it on hover. The
 * report names the operator by its HID and its label; the colour and the person come
 * from the list of operators, and until that is read the label is the link. A row of a
 * group or of a model leads to its page, with what it is beneath its name.
 */
function RowName(props: {
  by: By | ManagementBy;
  row: NamedRow;
  choices: Parameters<typeof rowLabel>[2];
  operators: ReadonlyMap<string, Mark> | undefined;
}) {
  const { by, row, choices, operators } = props;
  if (by === "operator" && row.key !== null) {
    const mark = operators?.get(row.key);
    if (mark) return <OperatorMark mark={mark} withPerson />;
    return <Link to={operatorPath(row.key)}>{row.label ?? row.key}</Link>;
  }
  // A row of a contract is that contract, by its number and its vendor: a link to it.
  if (by === "contract" && row.key !== null) {
    return <Link to={contractPath(row.key)}>{row.label ?? row.key}</Link>;
  }
  const path = rowRecordPath(by, row.key);
  if (path) {
    const detail = rowDetail(by, row, choices);
    return (
      <>
        <Link to={path}>{rowLabel(by, row, choices)}</Link>
        {detail && (
          <span className="row-detail" data-testid="row-detail">
            {detail}
          </span>
        )}
      </>
    );
  }
  return rowLabel(by, row, choices);
}

/**
 * What a row of a report is sorted by under its name: what it is called on the page, an
 * operator by its label. The row of the items that have none is a row like the others,
 * and sorts by what it is called.
 */
function rowName(
  by: By | ManagementBy | "",
  row: { key: string | null; label: string | null },
  choices: Parameters<typeof rowLabel>[2],
  operators: ReadonlyMap<string, Mark> | undefined,
): string | null {
  if (by === "") return null;
  if (by === "operator" && row.key !== null) {
    return operators?.get(row.key)?.label ?? row.label ?? row.key;
  }
  return rowLabel(by, row, choices);
}

// The blank row of a report, as `rowLabel` names it.
const NO_ROW = { key: null, label: null } as const;

/**
 * The order of the rows of both reports at first: the most items first, as the scoreboard
 * opens by its weight, and the blank row last in every order (P-181). The answer of the
 * server, which the command line prints and a file holds, keeps its own order.
 */
const MOST_FIRST = {
  initial: { column: "items", descending: true },
  last: (row: { key: string | null }) => row.key === null,
} as const;

// The four columns of health of the summary: each is sorted by the count it shows.
const BY_HEALTH: SortColumns<SummaryRow> = Object.fromEntries(
  HEALTHS.map((health) => [
    `health.${health.value}`,
    (row: SummaryRow) => row.by_health[health.value],
  ]),
);

/** What the address of the page asks a report for. `known` says what that report can be by. */
function viewOf<B extends string>(
  params: URLSearchParams,
  known: (value: string) => value is B,
): ReportView<B> {
  const by = params.get("by") ?? "";
  return {
    filter: params.get("filter") ?? "",
    by: known(by) ? by : "",
    includeArchived: params.get("archived") === "1",
    includeDrafts: params.get("drafts") === "1",
  };
}

/** The boxes of both reports, by the names the server has for what they hold. */
const BOXES = ["filter"] as const;

/**
 * Where each count of a report on show leads (P-206): by the conditions of its answer and
 * the switches of its view, and nowhere while the answer is being read, since the one on
 * show may then be of the view before.
 */
function viewHref(
  conditions: Parameters<typeof countHref>[0],
  view: ReportView<string>,
  loading: boolean,
): CountHref {
  if (loading || !conditions) return () => null;
  return countHref(conditions, view);
}

function paramsOf(view: ReportView<string>): Record<string, string> {
  return {
    ...(view.filter.trim() ? { filter: view.filter.trim() } : {}),
    ...(view.by ? { by: view.by } : {}),
    ...(view.includeArchived ? { archived: "1" } : {}),
    ...(view.includeDrafts ? { drafts: "1" } : {}),
  };
}

interface ViewFormProps<B extends string> {
  view: ReportView<B>;
  /** What the report can be by. */
  by: ReadonlyArray<Option & { value: B }>;
  /**
   * What the report is by when the view names nothing. Left out, the totals only, which
   * the form then offers; the management report is by site, and has no such view.
   */
  unasked?: B;
  known: (value: string) => value is B;
  /** What the server said of the filter, if it refused it. */
  filterRefused: string | undefined;
  onShow: (view: ReportView<B>) => void;
}

/**
 * The view a report is of: the filter of the item list, what the report is by, and the
 * switches of the list. Both reports take the same.
 */
function ViewForm<B extends string>(props: ViewFormProps<B>) {
  const { view, by, unasked, known, filterRefused, onShow } = props;
  const form = useRefusedBox(filterRefused !== undefined);
  const [draft, setDraft] = useState(view.filter);
  const [filterError, setFilterError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    const typed = draft.trim();
    // The short form is read here as the server reads it. A filter tree as JSON is the
    // server's to judge.
    const parsed = typed.startsWith("{") ? null : parseFilter(typed, ITEM_WORDS);
    if (parsed && !parsed.ok) {
      setFilterError(parsed.error);
      return;
    }
    setFilterError("");
    onShow({ ...view, filter: typed });
  }

  return (
    <form onSubmit={submit} className="stack" noValidate ref={form}>
      <div className="fields">
        <TextField
          label="Filter"
          name="filter"
          type="search"
          value={draft}
          onChange={setDraft}
          autoComplete="off"
          hint="Words, as in a host name, or the filter of the item list: field:op:value, as in tags:has:refresh-2030"
          error={filterError || filterRefused}
        />
        <SelectField
          label="By"
          name="by"
          value={view.by || (unasked ?? "")}
          onChange={(next) => onShow({ ...view, by: known(next) ? next : "" })}
          hint="One row for each value. An item with no value is in a row of its own."
        >
          {unasked === undefined && <option value="">The totals only</option>}
          {by.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="inline">
        <CheckField
          label={SHOW_ARCHIVED}
          name="include_archived"
          checked={view.includeArchived}
          onChange={(on) => onShow({ ...view, includeArchived: on })}
        />
        <CheckField
          label={SHOW_DRAFTS}
          name="include_drafts"
          checked={view.includeDrafts}
          onChange={(on) => onShow({ ...view, includeDrafts: on })}
        />
      </div>
      <p className="actions">
        <button type="submit" className="t-primary">
          Apply
        </button>
        <button
          type="button"
          disabled={!view.filter && !draft}
          onClick={() => {
            setDraft("");
            setFilterError("");
            onShow({ ...view, filter: "" });
          }}
        >
          Clear
        </button>
      </p>
    </form>
  );
}

/**
 * Reports → Summary, for the people who run the network: the components beside the
 * managed nodes, the support weight, and the components by health and by condition, for
 * a view of the items, with one row for each value of what the view is taken by. It
 * holds no money. The view is in the address of the page, so a summary can be linked to
 * and come back to.
 */
export function Summary() {
  useTitle("Summary");
  const [params, setParams] = useSearchParams();
  const view = viewOf(params, isBy);
  const settings = useSettings();
  const choices = useChoices();
  const query = summaryQuery(view);
  const summary = useLoad(`summary ${JSON.stringify(query)}`, (signal) =>
    api.request("get", "/api/v1/reports/summary", { query, signal }),
  );
  const shown = useShown(summary, view, BOXES);
  const data = shown.data;
  const by = data?.by ?? "";
  const operators = useOperatorMarks(by === "operator");
  // 0.9.6: each count leads to the items it counts, by the filter the server gave with it
  // and the condition it gave for the count (P-206), once the answer on show is the one
  // of this view, whose switches the item list is sent with.
  const hrefOf = viewHref(data?.conditions, shown.view, summary.loading);
  const sorting = useSorting(
    data?.rows,
    {
      name: (row) => rowName(by, row, choices.data, operators.data),
      items: (row) => row.items,
      component_count: (row) => row.component_count,
      managed_node_count: (row) => row.managed_node_count,
      support_weight: (row) => decimalValue(row.support_weight),
      ...BY_HEALTH,
    },
    MOST_FIRST,
  );
  // The rank follows the count the table is sorted by, and is by items at first (P-180).
  const ranked = ranking(sorting.rows, sorting.state, SUMMARY_COUNTS, {
    fallback: "items",
    blank: (row) => row.key === null,
  });

  return (
    <>
      <ReportsNav />
      <h1>Summary</h1>
      <p>
        The counts of components and managed nodes, the support weight, and the components by health
        and by condition. They cover the items in view: every item the filter keeps, major and
        minor. The estimated value and the annual support cost are in the{" "}
        <Link to="/reports/management">management report</Link>.
      </p>
      <ViewForm
        key={view.filter}
        view={view}
        by={SUMMARY_BY}
        known={isBy}
        filterRefused={shown.atBox.filter}
        onShow={(next) => setParams(paramsOf(next))}
      />
      <Problem error={shown.error} shown={BOXES} />
      <Problem error={choices.error} />
      {summary.loading && !data && <UnderWay words={COUNTING} />}
      {data && (
        <>
          <section aria-labelledby="summary-totals">
            <h2 id="summary-totals">Totals</h2>
            <HeadlineTotals
              totals={data.totals}
              countKinds={settingList(settings.data, "count_kinds")}
              ranked
              countHref={hrefOf}
            />
            <ConditionTotals
              conditions={data.totals.by_condition}
              choices={choices.data}
              countHref={hrefOf}
            />
            <p className="hint">
              Health comes from an item's condition, what is observed of it, and whether it is
              expected online. The counts by health and by condition cover the components: the major
              items in hand.
            </p>
          </section>
          {by !== "" && (
            <section aria-labelledby="summary-rows">
              <h2 id="summary-rows">By {byLabel(by).toLowerCase()}</h2>
              <div className="scroll">
                <table data-testid="summary-rows">
                  <caption className="visually-hidden">
                    The measures of the items in view, one row for each {byLabel(by).toLowerCase()}
                  </caption>
                  <thead>
                    <tr>
                      <RankHead ranking={ranked} />
                      <SortTh sort={sorting} column="name">
                        {byLabel(by)}
                      </SortTh>
                      <SortTh sort={sorting} column="items" className="number">
                        Items
                      </SortTh>
                      <SortTh sort={sorting} column="component_count" className="number">
                        Components
                      </SortTh>
                      <SortTh sort={sorting} column="managed_node_count" className="number">
                        Managed nodes
                      </SortTh>
                      <SortTh sort={sorting} column="support_weight" className="number">
                        Support weight
                      </SortTh>
                      {HEALTHS.map((health) => (
                        <SortTh
                          sort={sorting}
                          column={`health.${health.value}`}
                          className="number"
                          key={health.value}
                        >
                          <HealthMark value={health.value} />
                        </SortTh>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sorting.rows.map((row) => (
                      <tr key={row.key ?? ""} data-key={row.key ?? ""}>
                        <RankCell ranking={ranked} row={row} />
                        <th scope="row" className={row.key === null ? "muted" : undefined}>
                          <RowName
                            by={by}
                            row={row}
                            choices={choices.data}
                            operators={operators.data}
                          />
                        </th>
                        <td className="number" data-measure="items">
                          <Counted
                            ranking={ranked}
                            column="items"
                            row={row}
                            href={hrefOf(row, "items", row.items)}
                          />
                        </td>
                        <td className="number" data-measure="components">
                          <Counted
                            ranking={ranked}
                            column="component_count"
                            row={row}
                            href={hrefOf(row, "component_count", row.component_count)}
                          />
                        </td>
                        <td className="number" data-measure="nodes">
                          <Counted ranking={ranked} column="managed_node_count" row={row} />
                        </td>
                        <td className="number" data-measure="weight">
                          <Counted ranking={ranked} column="support_weight" row={row} />
                        </td>
                        {HEALTHS.map((health) => (
                          <td className="number" key={health.value} data-health={health.value}>
                            <Counted
                              ranking={ranked}
                              column={`health.${health.value}`}
                              row={row}
                              href={hrefOf(
                                row,
                                `health.${health.value}`,
                                row.by_health[health.value],
                              )}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                    {data.rows.length === 0 && (
                      <tr>
                        <td colSpan={10} className="muted">
                          {NO_ITEM_IN_VIEW}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <RankNote ranking={ranked} fallback="items" blank={rowLabel(by, NO_ROW)} />
              <p className="hint">
                The four columns of health count the components of the row. A minor item is in the
                row of the owner, state and disposition in force for it.
                {by === "tag" &&
                  " An item with several tags is in the row of each, and the totals count it once."}
                {by === "contract" && ` ${CONTRACT_ROWS}`} A stack whose members fall in two rows is
                a managed node in both, and one in the totals.
                {isByPlace(by) && ` ${PLACE_ROWS[by]}`}
                {otherRows(by) && ` ${otherRows(by)}`}
              </p>
            </section>
          )}
        </>
      )}
    </>
  );
}

/**
 * Reports → Management, for the people who pay for the network: the estimated value and
 * the annual support cost of a view of the items, whole and with one row for each value
 * of what the view is taken by. It holds neither condition nor health. It is by site
 * unless asked otherwise: the whole inventory, and each site beneath it.
 */
export function ManagementReport() {
  useTitle("Management report");
  const [params, setParams] = useSearchParams();
  const view = viewOf(params, isManagementBy);
  const settings = useSettings();
  const choices = useChoices();
  const query = summaryQuery(view);
  const report = useLoad(`management ${JSON.stringify(query)}`, (signal) =>
    api.request("get", "/api/v1/reports/management", { query, signal }),
  );
  const currency = settingText(settings.data?.find((one) => one.key === "currency")?.value);
  const money = currency ? ` (${currency})` : "";
  const shown = useShown(report, view, BOXES);
  const data = shown.data;
  const by = data?.by ?? "";
  const operators = useOperatorMarks(by === "operator");
  // 0.9.6: the counts lead to what they count, the sums of money nowhere (P-206).
  const hrefOf = viewHref(data?.conditions, shown.view, report.loading);
  const sorting = useSorting(
    data?.rows,
    {
      name: (row) => rowName(by, row, choices.data, operators.data),
      items: (row) => row.items,
      component_count: (row) => row.component_count,
      est_value: (row) => decimalValue(row.est_value),
      annual_support_cost: (row) => decimalValue(row.annual_support_cost),
    },
    MOST_FIRST,
  );
  // The rank follows the count the table is sorted by, and is by items at first (P-180).
  const ranked = ranking(sorting.rows, sorting.state, MANAGEMENT_COUNTS, {
    fallback: "items",
    blank: (row) => row.key === null,
  });

  return (
    <>
      <ReportsNav />
      <h1>Management report</h1>
      <p>
        The estimated value and the annual support cost of the items in view: every item the filter
        keeps, major and minor. An estimated value is a planning estimate. The annual support cost
        of a stack is that of its switches: the stack discount never applies to it. Components,
        managed nodes, support weight and health are in the <Link to="/reports">summary</Link>.
      </p>
      <ViewForm
        key={view.filter}
        view={view}
        by={MANAGEMENT_BY}
        unasked="site"
        known={isManagementBy}
        filterRefused={shown.atBox.filter}
        onShow={(next) => setParams(paramsOf(next))}
      />
      <Problem error={shown.error} shown={BOXES} />
      <Problem error={choices.error} />
      {report.loading && !data && <UnderWay words={COUNTING} />}
      {data && (
        <>
          <section aria-labelledby="management-totals">
            <h2 id="management-totals">Totals</h2>
            <ManagementTotals totals={data.totals} currency={currency} countHref={hrefOf} />
          </section>
          {by !== "" && (
            <section aria-labelledby="management-rows">
              <h2 id="management-rows">By {byLabel(by).toLowerCase()}</h2>
              <div className="scroll">
                <table data-testid="management-rows">
                  <caption className="visually-hidden">
                    The value and the cost of the items in view, one row for each{" "}
                    {byLabel(by).toLowerCase()}
                  </caption>
                  <thead>
                    <tr>
                      <RankHead ranking={ranked} />
                      <SortTh sort={sorting} column="name">
                        {byLabel(by)}
                      </SortTh>
                      <SortTh sort={sorting} column="items" className="number">
                        Items
                      </SortTh>
                      <SortTh sort={sorting} column="component_count" className="number">
                        Components
                      </SortTh>
                      <SortTh sort={sorting} column="est_value" className="number">
                        Estimated value{money}
                      </SortTh>
                      <SortTh sort={sorting} column="annual_support_cost" className="number">
                        Annual support cost{money}
                      </SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {sorting.rows.map((row) => (
                      <tr key={row.key ?? ""} data-key={row.key ?? ""}>
                        <RankCell ranking={ranked} row={row} />
                        <th scope="row" className={row.key === null ? "muted" : undefined}>
                          <RowName
                            by={by}
                            row={row}
                            choices={choices.data}
                            operators={operators.data}
                          />
                        </th>
                        <td className="number" data-measure="items">
                          <Counted
                            ranking={ranked}
                            column="items"
                            row={row}
                            href={hrefOf(row, "items", row.items)}
                          />
                        </td>
                        <td className="number" data-measure="components">
                          <Counted
                            ranking={ranked}
                            column="component_count"
                            row={row}
                            href={hrefOf(row, "component_count", row.component_count)}
                          />
                        </td>
                        <td className="number" data-measure="value">
                          <Counted ranking={ranked} column="est_value" row={row} />
                        </td>
                        <td className="number" data-measure="cost">
                          <Counted ranking={ranked} column="annual_support_cost" row={row} />
                        </td>
                      </tr>
                    ))}
                    {data.rows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="muted">
                          {NO_ITEM_IN_VIEW}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <RankNote ranking={ranked} fallback="items" blank={rowLabel(by, NO_ROW)} />
              {by === "tag" && (
                <p className="hint">
                  An item with several tags is in the row of each, and the totals count it once.
                </p>
              )}
              {by === "contract" && <p className="hint">{CONTRACT_ROWS}</p>}
              {isByPlace(by) && <p className="hint">{PLACE_ROWS[by]}</p>}
              {otherRows(by) && <p className="hint">{otherRows(by)}</p>}
            </section>
          )}
        </>
      )}
    </>
  );
}

/**
 * Reports → Addresses held more than once: each address that two or more items or
 * groups hold under one network, the unlabelled address space counting as one network.
 * The same address under two networks is two addresses, and is not here.
 */
export function Duplicates() {
  useTitle("Addresses held more than once");
  const [params, setParams] = useSearchParams();
  const offset = toOffset(params.get("offset"));
  const includeArchived = params.get("archived") === "1";
  const includeDrafts = params.get("drafts") === "1";
  // The server sorts the list, over all of it: another order starts at its first page.
  const sort = useServerSort<Schemas["DuplicateOut"]>({
    fields: DUPLICATES_SORT,
    onChange: () => {
      if (offset > 0) show({});
    },
  });
  const found = sort.held(
    useLoad(
      `duplicates ${offset} ${includeArchived} ${includeDrafts} ${sort.param ?? ""}`,
      (signal) =>
        api.request("get", "/api/v1/reports/duplicates", {
          query: {
            limit: DUPLICATES_PAGE,
            offset,
            ...(includeArchived ? { include_archived: true } : {}),
            ...(includeDrafts ? { include_drafts: true } : {}),
            // The contract has the sort as a list: this is a list of the one.
            ...sort.query,
          },
          signal,
        }),
    ),
  );
  const rows = found.data?.items ?? [];
  const holdsAll = found.data !== undefined && found.data.total <= rows.length;

  function show(next: { offset?: number; archived?: boolean; drafts?: boolean }) {
    const archived = next.archived ?? includeArchived;
    const drafts = next.drafts ?? includeDrafts;
    const at = next.offset ?? 0;
    setParams({
      ...(archived ? { archived: "1" } : {}),
      ...(drafts ? { drafts: "1" } : {}),
      ...(at > 0 ? { offset: String(at) } : {}),
    });
  }

  return (
    <>
      <ReportsNav />
      <h1>Addresses held more than once</h1>
      <p>
        One network may hold the same address twice, as shared and virtual addresses are real. This
        report lists each such address. Addresses with no network share one address space of their
        own. The same address under two networks is two addresses, and is not listed.
      </p>
      <div className="inline">
        <CheckField
          label="Show archived and retired"
          name="include_archived"
          checked={includeArchived}
          onChange={(on) => show({ archived: on })}
        />
        <CheckField
          label={SHOW_DRAFTS}
          name="include_drafts"
          checked={includeDrafts}
          onChange={(on) => show({ drafts: on })}
        />
      </div>
      <Problem error={found.error} />
      {found.loading && !found.data && <UnderWay words={LOADING} />}
      {found.data && (
        <>
          <div className="scroll">
            <table data-testid="duplicates">
              <caption className="visually-hidden">
                Addresses held more than once under one network, with who holds each
              </caption>
              <thead>
                <tr>
                  <SortTh sort={sort.header("address", holdsAll)} column="address">
                    Address
                  </SortTh>
                  <SortTh sort={sort.header("network", holdsAll)} column="network">
                    Network
                  </SortTh>
                  <SortTh sort={sort.header("count", holdsAll)} column="count">
                    Held
                  </SortTh>
                  <SortTh sort={sort.header("holders", holdsAll)} column="holders">
                    By
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {sort.arrange(rows, holdsAll).map((row) => (
                  <tr
                    key={`${row.network_hid ?? ""} ${row.address}`}
                    data-address={row.address}
                    data-network={row.network ?? ""}
                  >
                    <th scope="row" className="mono">
                      {row.address}
                    </th>
                    <td className={row.network ? undefined : "muted"}>
                      {networkText(row.network)}
                    </td>
                    <td className="nowrap">{plural(row.count, "time")}</td>
                    <td>
                      <ul className="plain-list">
                        {row.holders.map((holder) => {
                          const path = holderPath(holder);
                          const name = holder.name || "(no name)";
                          return (
                            <li key={holder.address_hid}>
                              {path ? (
                                <Link className="value-link" to={path}>
                                  {name}
                                </Link>
                              ) : (
                                name
                              )}
                              <span className="muted">
                                {" "}
                                · {holderKind(holder)} · {addressRoleLabel(holder.role)}
                                {holder.is_primary ? " · primary" : ""}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      No address is held more than once under one network.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager
            total={found.data.total}
            limit={DUPLICATES_PAGE}
            offset={offset}
            noun="addresses"
            onChange={(at) => show({ offset: at })}
          />
        </>
      )}
    </>
  );
}
