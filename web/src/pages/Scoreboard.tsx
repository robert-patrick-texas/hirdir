import { useEffect, useRef } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useFirstRows } from "../components/FirstRows";
import { saveFile } from "../components/grid/save";
import { HealthSplit } from "../components/HealthSplit";
import { OperatorMark } from "../components/Operator";
import { Problem } from "../components/Problem";
import { Bar, Counted, RankCell, RankHead, RankNote } from "../components/Ranked";
import { ReportsNav } from "../components/ReportsNav";
import { SortTh } from "../components/SortTh";
import { UnderWay } from "../components/UnderWay";
import { type ItemView, ItemViewForm, paramsOfView, viewOfParams } from "../components/ViewForm";
import { itemsPath, sentFilter } from "../lib/filter";
import { plural } from "../lib/format";
import { groupTypeLabel } from "../lib/groups";
import { type Shown, useLoad, useShown, useTitle } from "../lib/hooks";
import { markOf } from "../lib/operators";
import { placePath } from "../lib/places";
import { namedFile, useSite } from "../lib/product";
import { type Ranking, ranking } from "../lib/rank";
import {
  BY_WEIGHT,
  board,
  groupCondition,
  groupsCsv,
  operatorCondition,
  operatorOfRow,
  operatorsCsv,
  rowItemsPath,
  rowName,
  type ScoreRow,
  SPLIT,
  scoreColumns,
  scoreCounts,
  share,
  shareText,
  siteCondition,
  sitesCsv,
  splitCsv,
  splitPath,
  underOpenLabels,
} from "../lib/scoreboard";
import type { SortState } from "../lib/sort";
import { amountText } from "../lib/summary";
import { useSorting } from "../lib/useSorting";
import { COUNTING, NO_ITEM_IN_VIEW, NOBODY_ASSIGNED } from "../lib/words";

// The health of a row sorts by what failed, then what is degraded: the worst first at once.
const WORST_FIRST = ["health"] as const;

// How each operator has its items opens with the most given it first.
const MOST_GIVEN = { column: "own", descending: true } as const;

// What is said of the column of health, beneath each table that has one.
const HEALTH_HINT =
  "Health shows the components of a row that are good, degraded, failed and unknown, in that order. A bar has four parts, each as long as its share of the row's components, with the four numbers beneath it. Health sorts the worst first: by what failed, then by what is degraded. The saved file has the four as columns of their own.";

// The tables of the page, as its links name them.
const TABLES = [
  { id: "score-operators", name: "Operators" },
  { id: "score-split", name: "How each operator has its items" },
  { id: "score-groups", name: "Groups" },
  { id: "score-sites", name: "Sites" },
] as const;

/**
 * Links to the tables of the page (P-196). The router writes the address, which keeps
 * the view, the path prefix with it, and names the table; `useToTable` brings the window
 * to it, and the keyboard with it.
 */
function TablesNav() {
  const { pathname, search } = useLocation();
  return (
    <nav aria-label="The tables of the scoreboard" className="page-tables">
      <ul>
        {TABLES.map((table) => (
          <li key={table.id}>
            <Link to={{ pathname, search, hash: table.id }} replace>
              {table.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * When the address names a table of the page, by a link above or as the page is opened,
 * the window is brought to its heading and the keyboard put on it: once for each address,
 * when every table has come, so that the rows drawn above do not move it away again.
 */
function useToTable(ready: boolean) {
  const { hash, key } = useLocation();
  const done = useRef("");
  useEffect(() => {
    const id = decodeURIComponent(hash.replace(/^#/, ""));
    if (!ready || done.current === key || !TABLES.some((table) => table.id === id)) return;
    const heading = document.getElementById(id);
    if (!heading) return;
    done.current = key;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }, [hash, key, ready]);
}

// What the blank row of each table is called: it is a row like the others.
const NOWHERE = "Nowhere: no location";
const NO_GROUP = "In no group";
// How each table is sorted, as its caption says.
const BY_HEADER = "A header sorts by its column.";
const SORTED = `Sorted by support weight first. ${BY_HEADER}`;

/** The query of the summary for a view, by one thing, with the operators of each row. */
function scoreQuery(view: ItemView, by: "operator" | "site" | "group") {
  // Words are sent as the tree of them (P-187).
  const filter = sentFilter(view.filter);
  return {
    by,
    operators: true,
    ...(filter === "" ? {} : { filter }),
    ...(view.includeArchived ? { include_archived: true } : {}),
    ...(view.includeDrafts ? { include_drafts: true } : {}),
  };
}

/** Have the browser save a table as a CSV file, made from what the page holds. */
function saveCsv(text: string, name: string) {
  saveFile(new Blob([text], { type: "text/csv;charset=utf-8" }), name);
}

/**
 * The measures every row of the scoreboard has, as cells, each with its bar. `items`, where
 * given, is where the count of items leads: the list of exactly those items.
 */
function Measures({
  row,
  ranked,
  items,
}: {
  row: ScoreRow;
  ranked: Ranking<ScoreRow>;
  items?: string | null;
}) {
  return (
    <>
      <td className="number" data-measure="components">
        <Counted ranking={ranked} column="components" row={row} />
      </td>
      <td className="number" data-measure="nodes">
        <Counted ranking={ranked} column="nodes" row={row} />
      </td>
      <td className="number" data-measure="items">
        <Counted ranking={ranked} column="items" row={row} href={items} />
      </td>
      <td className="number" data-measure="weight">
        <Counted ranking={ranked} column="weight" row={row} />
      </td>
    </>
  );
}

/** Rank a scoreboard by the count it is sorted by, and by support weight at first. */
function rankBoard(sorting: { rows: ScoreRow[]; state: SortState | null }, whole: string) {
  return ranking(sorting.rows, sorting.state, scoreCounts(whole), {
    fallback: "weight",
    blank: (row) => row.key === null,
  });
}

/** A link to the items of a row in the grid, or nothing when the view cannot be added to. */
function ItemsLink({ view, condition }: { view: ItemView; condition: string }) {
  const path = rowItemsPath(view.filter, condition);
  return path ? <Link to={path}>items</Link> : null;
}

/** The boxes of the page, by the names the server has for what they hold. */
const BOXES = ["filter"] as const;

/**
 * Reports → Scoreboard: who looks after how much, and where. The operators, each with
 * what it is in force for, the most support weight first, with what nobody is assigned
 * to and what is under an open label; and the sites likewise, each with the operators
 * involved there. It is the summary by operator and by site, for a view of the items,
 * which is in the address of the page. It holds no money.
 */
export function Scoreboard() {
  useTitle("Scoreboard");
  const [params, setParams] = useSearchParams();
  const view = viewOfParams(params);
  const operatorsQuery = scoreQuery(view, "operator");
  const sitesQuery = scoreQuery(view, "site");
  const operators = useLoad(`score ${JSON.stringify(operatorsQuery)}`, (signal) =>
    api.request("get", "/api/v1/reports/summary", { query: operatorsQuery, signal }),
  );
  const sites = useLoad(`score ${JSON.stringify(sitesQuery)}`, (signal) =>
    api.request("get", "/api/v1/reports/summary", { query: sitesQuery, signal }),
  );
  // 0.9.4: the device groups, ranked as the operators are (P-178).
  const groupsQuery = scoreQuery(view, "group");
  const groups = useLoad(`score ${JSON.stringify(groupsQuery)}`, (signal) =>
    api.request("get", "/api/v1/reports/summary", { query: groupsQuery, signal }),
  );
  useToTable([operators, sites, groups].every((one) => !one.loading));
  // The three are of one filter: where it is refused, its box says so once (P-396).
  const byOperator = useShown(operators, view, BOXES);
  const byGroup = useShown(groups, view, BOXES);
  const bySite = useShown(sites, view, BOXES);
  const atBox = { ...bySite.atBox, ...byGroup.atBox, ...byOperator.atBox };

  return (
    <>
      <ReportsNav />
      <h1>Scoreboard</h1>
      <TablesNav />
      <p>
        Who looks after how much, and where. Operators: those in force for the items in view, the
        most support weight first. Each has its components, managed nodes and support weight, and
        how its items have it. Groups: the device groups in the same way, each with what is under
        it. Sites: each site, with the operators involved there. Each table is ranked, and its
        headers sort it by any column of counts. A saved file follows the order on show. The page
        counts every item the filter keeps, major and minor. The counts by owner, state and the rest
        are in the <Link to="/reports">summary</Link>.
      </p>
      <ItemViewForm
        key={view.filter}
        view={view}
        onShow={(next) => setParams(paramsOfView(next))}
        refused={atBox.filter}
        label="Filter"
        hint="Words, as in a host name, or the filter of the item list: field:op:value, as in tags:has:refresh-2030. Blank is every item."
      />
      <OperatorsBoard summary={byOperator} />
      <GroupsBoard summary={byGroup} />
      <SitesBoard summary={bySite} />
    </>
  );
}

type Summary = Shown<Schemas["SummaryOut"], ItemView>;

/** The operators, the one with the most support weight first, and what nobody is assigned to. */
function OperatorsBoard({ summary }: { summary: Summary }) {
  const { data, view } = summary;
  const { productName } = useSite();
  // Every row, what nobody is assigned to among them, by support weight at first: the
  // headers sort them by any column, and the file that is saved follows the order on show.
  const sorting = useSorting(board(data?.rows), scoreColumns(NOBODY_ASSIGNED), {
    initial: BY_WEIGHT,
    descendingFirst: WORST_FIRST,
  });
  const rows = sorting.rows;
  const whole = data?.totals.support_weight ?? "0";
  const ranked = rankBoard(sorting, whole);
  const open = underOpenLabels(rows.filter((row) => row.key !== null));
  const openItems = rowItemsPath(view.filter, "operator.is_open:eq:true");
  const first = useFirstRows(rows, "operators");

  return (
    <section aria-labelledby="score-operators">
      <h2 id="score-operators" tabIndex={-1}>
        Operators
      </h2>
      <Problem error={summary.error} />
      {summary.loading && !data && <UnderWay words={COUNTING} />}
      {data && (
        <>
          <div className="scroll">
            <table data-testid="score-operators">
              <caption className="visually-hidden">
                Operators in force for the items in view, and the items with nobody assigned. Each
                has its components, managed nodes, items, support weight and share. {SORTED}
              </caption>
              <thead>
                <tr>
                  <RankHead ranking={ranked} />
                  <SortTh sort={sorting} column="name">
                    Operator
                  </SortTh>
                  <SortTh sort={sorting} column="components" className="number">
                    Components
                  </SortTh>
                  <SortTh sort={sorting} column="nodes" className="number">
                    Managed nodes
                  </SortTh>
                  <SortTh sort={sorting} column="items" className="number">
                    Items
                  </SortTh>
                  <SortTh sort={sorting} column="weight" className="number">
                    Support weight
                  </SortTh>
                  <SortTh sort={sorting} column="share">
                    Share of the weight
                  </SortTh>
                  <SortTh sort={sorting} column="health">
                    Health
                  </SortTh>
                  <th scope="col">In the grid</th>
                </tr>
              </thead>
              <tbody>
                {first.shown.map((row) => {
                  const mark = operatorOfRow(row);
                  return (
                    <tr
                      key={row.key ?? ""}
                      data-operator={row.key ?? ""}
                      data-label={mark?.label ?? ""}
                      {...(row.key === null ? { "data-testid": "score-nobody" } : {})}
                    >
                      <RankCell ranking={ranked} row={row} />
                      <th scope="row">
                        {mark ? (
                          <OperatorMark mark={mark} withPerson />
                        ) : (
                          rowName(row, NOBODY_ASSIGNED)
                        )}
                      </th>
                      <Measures row={row} ranked={ranked} />
                      <ShareCell
                        part={row.support_weight}
                        whole={whole}
                        figure={ranked.figure("share")}
                      />
                      <td data-measure="health">
                        <HealthSplit counts={row.by_health} />
                      </td>
                      <td>
                        <ItemsLink view={view} condition={operatorCondition(row.key)} />
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="muted">
                      {NO_ITEM_IN_VIEW}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {first.more}
          <RankNote ranking={ranked} fallback="support weight" blank={NOBODY_ASSIGNED} />
          <p data-testid="score-open" data-labels={open.labels}>
            {open.labels > 0 ? (
              <>
                Under {plural(open.labels, "label")} that nobody is behind for now:{" "}
                {plural(open.components, "component")}, {plural(open.items, "item")} and a support
                weight of {amountText(open.support_weight)}
                {openItems && (
                  <>
                    {" · "}
                    <Link to={openItems}>these items in the grid</Link>
                  </>
                )}
                .
              </>
            ) : (
              <span className="muted">No label in view is open.</span>
            )}
          </p>
          <p className="actions">
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={() =>
                saveCsv(
                  operatorsCsv(rows, whole),
                  namedFile(productName, "scoreboard-operators.csv"),
                )
              }
            >
              Export CSV
              <span className="visually-hidden"> of the operators</span>
            </button>
          </p>
          <p className="hint">
            An item has an operator when it is given one, or takes it from the item it is in, its
            group or its place. The share is of the support weight of all items in view,{" "}
            {amountText(whole)}. A stack whose members have two operators is a managed node of both.{" "}
            {HEALTH_HINT}
          </p>
          <SplitBoard view={view} rows={data.rows} whole={whole} />
        </>
      )}
    </section>
  );
}

/**
 * How each operator has its items (P-178): beneath the leaderboard, a row for each
 * operator, with how many of its items it is given, has from the item they are in, from a
 * group and from a place, which add up to its items, and how many groups and places are
 * given it. Ranked and sorted as every table of the scoreboard is, the most given it
 * first; each count of items leads to exactly those items, and the groups to the list of
 * them. The places given it are no one list.
 */
function SplitBoard({ view, rows, whole }: { view: ItemView; rows: ScoreRow[]; whole: string }) {
  const { productName } = useSite();
  const operators = rows.filter((row) => row.key !== null);
  const sorting = useSorting(board(operators), scoreColumns(NOBODY_ASSIGNED), {
    initial: MOST_GIVEN,
  });
  const ranked = ranking(sorting.rows, sorting.state, scoreCounts(whole), {
    fallback: "own",
    blank: (row) => row.key === null,
  });
  const first = useFirstRows(sorting.rows, "operators");
  return (
    <>
      <h3 id="score-split" tabIndex={-1}>
        How each operator has its items
      </h3>
      <div className="scroll">
        <table data-testid="score-split">
          <caption className="visually-hidden">
            How each operator in force for the items in view has them. Its items are given it, or
            have it from the item they are in, a group or a place. It also has the groups and places
            given it. Sorted by the most given it first. {BY_HEADER}
          </caption>
          <thead>
            <tr>
              <RankHead ranking={ranked} />
              <SortTh sort={sorting} column="name">
                Operator
              </SortTh>
              {SPLIT.map((part) => (
                <SortTh sort={sorting} column={part.column} className="number" key={part.column}>
                  {part.header}
                </SortTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {first.shown.map((row) => {
              const mark = operatorOfRow(row);
              return (
                <tr
                  key={row.key ?? ""}
                  data-operator={row.key ?? ""}
                  data-label={mark?.label ?? ""}
                >
                  <RankCell ranking={ranked} row={row} />
                  <th scope="row">
                    {mark ? <OperatorMark mark={mark} withPerson /> : rowName(row, NOBODY_ASSIGNED)}
                  </th>
                  {SPLIT.map((part) => (
                    <td className="number" key={part.column} data-measure={part.column}>
                      <Counted
                        ranking={ranked}
                        column={part.column}
                        row={row}
                        href={splitPath(view, row.key, part.column)}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
            {sorting.rows.length === 0 && (
              <tr>
                <td colSpan={2 + SPLIT.length} className="muted">
                  No operator is in force for an item in view.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {first.more}
      <RankNote ranking={ranked} fallback="items given it" />
      <p className="actions">
        <button
          type="button"
          disabled={sorting.rows.length === 0}
          onClick={() =>
            saveCsv(
              splitCsv(sorting.rows),
              namedFile(productName, "scoreboard-operators-split.csv"),
            )
          }
        >
          Export CSV
          <span className="visually-hidden"> of how each operator has its items</span>
        </button>
      </p>
      <p className="hint">
        Own, From item, From group and From place say how many of an operator&apos;s items have it
        each way. They add up to its items, and each leads to those items. Groups given and Places
        given count the groups and places given it as their own. Groups given leads to the groups.
        Places given leads nowhere: the places are in no one list. What nobody is assigned to has
        none of these.
      </p>
    </>
  );
}

/**
 * A share of the view's support weight: the number, and a bar beside it that says the
 * same, as long as the share is of the whole. The number is read, and the bar is not.
 */
function ShareCell({ part, whole, figure }: { part: string; whole: string; figure: number }) {
  return (
    <td data-measure="share" className="number share">
      <Bar
        share={share(part, whole) / 10000}
        text={shareText(part, whole)}
        figure={figure}
        figureClass="share-text"
      />
    </td>
  );
}

/**
 * The device groups, the one with the most support weight under it first, ranked as the
 * operators are, and the items under no group (P-178). A group holds its members, those of
 * every group nested in it at any depth and the minor items of all of them; each count of
 * its items leads to exactly those items, and its members to its own members.
 */
function GroupsBoard({ summary }: { summary: Summary }) {
  const { data, view } = summary;
  const { productName } = useSite();
  const sorting = useSorting(board(data?.rows), scoreColumns(NO_GROUP), {
    initial: BY_WEIGHT,
    descendingFirst: WORST_FIRST,
  });
  const rows = sorting.rows;
  const ranked = rankBoard(sorting, data?.totals.support_weight ?? "0");
  const first = useFirstRows(rows, "groups");

  return (
    <section aria-labelledby="score-groups">
      <h2 id="score-groups" tabIndex={-1}>
        Groups
      </h2>
      <Problem error={summary.error} />
      {summary.loading && !data && <UnderWay words={COUNTING} />}
      {data && (
        <>
          <div className="scroll">
            <table data-testid="score-groups" className="wrap-heads">
              <caption className="visually-hidden">
                Device groups of the items in view, and the items in no group. Each has its type,
                members and nested groups. It has the items, components, managed nodes, support
                weight and health under it, and the operators involved. {SORTED}
              </caption>
              <thead>
                <tr>
                  <RankHead ranking={ranked} />
                  <SortTh sort={sorting} column="name">
                    Group
                  </SortTh>
                  <SortTh sort={sorting} column="members" className="number">
                    Members
                  </SortTh>
                  <SortTh sort={sorting} column="nested" className="number">
                    Nested groups
                  </SortTh>
                  <SortTh sort={sorting} column="components" className="number">
                    Components
                  </SortTh>
                  <SortTh sort={sorting} column="nodes" className="number">
                    Managed nodes
                  </SortTh>
                  <SortTh sort={sorting} column="items" className="number">
                    Items
                  </SortTh>
                  <SortTh sort={sorting} column="weight" className="number">
                    Support weight
                  </SortTh>
                  <SortTh sort={sorting} column="health">
                    Health
                  </SortTh>
                  <SortTh sort={sorting} column="involved">
                    Operators involved
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {first.shown.map((row) => {
                  const detail = row.type ? groupTypeLabel(row.type) : null;
                  return (
                    <tr
                      key={row.key ?? ""}
                      data-group={row.key ?? ""}
                      data-label={row.key === null ? "" : (row.label ?? "")}
                      {...(row.key === null ? { "data-testid": "score-no-group" } : {})}
                    >
                      <RankCell ranking={ranked} row={row} />
                      <th scope="row">
                        {row.key ? (
                          <>
                            <Link to={`/groups/${encodeURIComponent(row.key)}`}>
                              {row.label ?? row.key}
                            </Link>
                            {detail && <span className="row-detail">{detail}</span>}
                          </>
                        ) : (
                          rowName(row, NO_GROUP)
                        )}
                      </th>
                      <td className="number" data-measure="members">
                        <Counted
                          ranking={ranked}
                          column="members"
                          row={row}
                          href={row.key ? itemsPath(`group.hid:eq:${row.key}`) : null}
                        />
                      </td>
                      <td className="number" data-measure="nested">
                        <Counted ranking={ranked} column="nested" row={row} />
                      </td>
                      <Measures
                        row={row}
                        ranked={ranked}
                        items={rowItemsPath(view.filter, groupCondition(row.key))}
                      />
                      <td data-measure="health">
                        <HealthSplit counts={row.by_health} />
                      </td>
                      <td>
                        <Involved row={row} />
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="muted">
                      {NO_ITEM_IN_VIEW}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {first.more}
          <RankNote ranking={ranked} fallback="support weight" blank={NO_GROUP} />
          <p className="actions">
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={() =>
                saveCsv(groupsCsv(rows), namedFile(productName, "scoreboard-groups.csv"))
              }
            >
              Export CSV
              <span className="visually-hidden"> of the groups</span>
            </button>
          </p>
          <p className="hint">
            A group holds its current members, those of every group nested in it at any depth, and
            the minor items of all of them. An item in several groups counts under each, but once in
            the totals of the view. The count of items leads to exactly those items. The count of
            members leads to the group&apos;s own members, whatever the view. {HEALTH_HINT}
          </p>
        </>
      )}
    </section>
  );
}

/**
 * The operators involved in a row, the one with the most support weight first: how many,
 * with the list behind it, each operator still a link (P-196).
 */
function Involved({ row }: { row: ScoreRow }) {
  const operators = row.operators ?? [];
  if (operators.length === 0) return <span className="muted">—</span>;
  // What nobody is assigned to is in the list, and is no operator.
  const named = operators.filter((operator) => markOf(operator) !== null).length;
  const nobody = named < operators.length;
  const count =
    named === 0
      ? NOBODY_ASSIGNED
      : `${plural(named, "operator")}${nobody ? ", and nobody for some" : ""}`;
  return (
    <details className="involved-of">
      <summary data-testid="involved-count">{count}</summary>
      <InvolvedList row={row} />
    </details>
  );
}

/** The list of the operators involved in a row. */
function InvolvedList({ row }: { row: ScoreRow }) {
  return (
    <ul className="plain-list involved" data-testid="involved">
      {(row.operators ?? []).map((operator) => {
        const mark = markOf(operator);
        return (
          <li key={operator.hid ?? ""} data-operator={operator.hid ?? ""}>
            {mark ? <OperatorMark mark={mark} /> : <span className="muted">{NOBODY_ASSIGNED}</span>}
            <span className={mark ? undefined : "muted"}>
              {" "}
              · {plural(operator.component_count, "component")}, weight{" "}
              {amountText(operator.support_weight)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The sites, the one with the most support weight first, each with the operators involved. */
function SitesBoard({ summary }: { summary: Summary }) {
  const { data, view } = summary;
  const { productName } = useSite();
  // Every row, the items that are nowhere among them, by support weight at first.
  const sorting = useSorting(board(data?.rows), scoreColumns(NOWHERE), { initial: BY_WEIGHT });
  const rows = sorting.rows;
  const ranked = rankBoard(sorting, data?.totals.support_weight ?? "0");
  const first = useFirstRows(rows, "sites");

  return (
    <section aria-labelledby="score-sites">
      <h2 id="score-sites" tabIndex={-1}>
        Sites
      </h2>
      <Problem error={summary.error} />
      {summary.loading && !data && <UnderWay words={COUNTING} />}
      {data && (
        <>
          <div className="scroll">
            <table data-testid="score-sites">
              <caption className="visually-hidden">
                Sites of the items in view, and the items that are nowhere. Each has its components,
                managed nodes, items, support weight and the operators involved. {SORTED}
              </caption>
              <thead>
                <tr>
                  <RankHead ranking={ranked} />
                  <SortTh sort={sorting} column="name">
                    Site
                  </SortTh>
                  <SortTh sort={sorting} column="components" className="number">
                    Components
                  </SortTh>
                  <SortTh sort={sorting} column="nodes" className="number">
                    Managed nodes
                  </SortTh>
                  <SortTh sort={sorting} column="items" className="number">
                    Items
                  </SortTh>
                  <SortTh sort={sorting} column="weight" className="number">
                    Support weight
                  </SortTh>
                  <SortTh sort={sorting} column="involved">
                    Operators involved
                  </SortTh>
                  <th scope="col">In the grid</th>
                </tr>
              </thead>
              <tbody>
                {first.shown.map((row) => (
                  <tr
                    key={row.key ?? ""}
                    data-site={row.key ?? ""}
                    data-path={row.key === null ? "" : (row.label ?? "")}
                    {...(row.key === null ? { "data-testid": "score-nowhere" } : {})}
                  >
                    <RankCell ranking={ranked} row={row} />
                    <th scope="row">
                      {row.key ? (
                        <Link to={placePath("site", row.key)}>{row.label ?? row.key}</Link>
                      ) : (
                        rowName(row, NOWHERE)
                      )}
                    </th>
                    <Measures row={row} ranked={ranked} />
                    <td>
                      <Involved row={row} />
                    </td>
                    <td>
                      <ItemsLink view={view} condition={siteCondition(row.key)} />
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="muted">
                      {NO_ITEM_IN_VIEW}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {first.more}
          <RankNote ranking={ranked} fallback="support weight" blank={NOWHERE} />
          <p className="actions">
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={() =>
                saveCsv(sitesCsv(rows), namedFile(productName, "scoreboard-sites.csv"))
              }
            >
              Export CSV
              <span className="visually-hidden"> of the sites</span>
            </button>
          </p>
          <p className="hint">
            Each site shows its path, and links to its place under Geography. The operators involved
            are those in force for its items: the most support weight first, and the row “
            {NOBODY_ASSIGNED}” last.
          </p>
        </>
      )}
    </section>
  );
}
