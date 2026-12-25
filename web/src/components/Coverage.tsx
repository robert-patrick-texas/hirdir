// Coverage: which items are under which contract, and for which days. It is shown and
// changed from three places: the page of a contract, as a grid of the items it covers;
// the page of an item, as the contracts that cover it; and the item grid, where the rows
// selected are put under a contract in one request. A coverage is ended with a date and
// is never removed.

import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { type ApiError, api, type Schemas } from "../api";
import {
  CONTRACT_STATUSES,
  COUNTED_NOTE,
  COVER_MOST,
  type Contract,
  type Coverage,
  contractLabel,
  contractPath,
  coverageDay,
  coverageEndProblem,
  coverBatches,
  coverBody,
  endable,
  endedText,
  followsOnEnd,
  LEAVE_OUT_NOTE,
  pieceSize,
  RENEWAL_PENDING,
  RENEWAL_PENDING_NOTE,
  renewalPending,
} from "../lib/contracts";
import { effectiveText } from "../lib/effective";
import { formatTime, itemName, plural, today } from "../lib/format";
import { queryBody } from "../lib/gridQuery";
import {
  hearChanges,
  removedElsewhere,
  useAction,
  useLoad,
  useReloadOn,
  useRemoved,
} from "../lib/hooks";
import { coveredFrom, coveredText } from "../lib/itemPage";
import { EVERY, useSettings } from "../lib/lists";
import { NOTICE } from "../lib/notice";
import { optionLabel, RECORD_STATUSES } from "../lib/options";
import { fieldErrors } from "../lib/problems";
import { missedText, nothingYet, sendEach } from "../lib/several";
import { dateValue } from "../lib/sort";
import { type Chosen, chosenCount, type GridView } from "../lib/transfer";
import { useSorting } from "../lib/useSorting";
import { oneLink, page } from "../lib/valueLinks";
import { LOADING } from "../lib/words";
import { BeforeRefusal } from "./BeforeRefusal";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { ContractField } from "./ContractField";
import { TextField } from "./Field";
import type { GridColumn } from "./grid/columns";
import { DataGrid } from "./grid/DataGrid";
import { ItemPicker } from "./ItemPicker";
import { Part, unreadText } from "./Part";
import { Notice, Problem } from "./Problem";
import { useShownRefusal } from "./RecordForm";
import { SortTh } from "./SortTh";
import { UnderWay } from "./UnderWay";
import { ValueLink } from "./ValueLink";

type Item = Schemas["ItemOut"];

/** What is said of a coverage that hirdir ended on the day its item left service. */
const LEFT_SERVICE_NOTE =
  "Ended on the day the item was retired, released or archived. The vendor still counts it until told. Say so here once the vendor knows.";

/** The states that end the coverage of an item on the day it is moved to them. */
const LEAVING_STATES: readonly string[] = ["Released", "Archived"];

/** What is said before a coverage is removed outright. */
const REMOVE_NOTE =
  "Remove a coverage only if it was a mistake, such as an item under the wrong contract. The audit trail keeps what it was. To stop a true coverage, end it with a date: it stays on record.";

/** What the page says of the dates of a coverage, wherever they are asked for. */
const DATES_HINT = "Left blank: the contract's own period, which follows each renewal.";

interface DatesProps {
  starts: string;
  ends: string;
  onStarts: (value: string) => void;
  onEnds: (value: string) => void;
  errors: Readonly<Record<string, string>>;
  disabled: boolean;
}

function Dates({ starts, ends, onStarts, onEnds, errors, disabled }: DatesProps) {
  return (
    <>
      <TextField
        label="Covered from"
        name="starts_on"
        type="date"
        value={starts}
        onChange={onStarts}
        disabled={disabled}
        error={errors.starts_on}
        hint={DATES_HINT}
      />
      <TextField
        label="Covered until"
        name="ends_on"
        type="date"
        value={ends}
        onChange={onEnds}
        disabled={disabled}
        error={errors.ends_on}
      />
    </>
  );
}

/**
 * 0.9.35 (P-404): the end typed, held against the first day of the contract. Gives what to
 * say at the box, and `refuse`, asked as the form is sent: whether nothing is to be sent. The
 * words go once the end or the contract is another.
 */
function useEarlyEnd(
  ends: string,
  contract: Contract | null,
): [said: Record<string, string>, refuse: () => boolean] {
  const [refused, setRefused] = useState("");
  const problem = coverageEndProblem(ends, effectiveText(contract?.effective.starts_on));
  const now = `${ends} ${contract?.hid}`;
  return [
    problem && refused === now ? { ends_on: problem } : {},
    () => {
      setRefused(now);
      return problem !== "";
    },
  ];
}

/** What the page calls the coverage, or the item, of an HID: the name of the item. */
function namedBy(coverages: readonly Coverage[]): (hid: string) => string {
  return (hid) => {
    const found = coverages.find((one) => one.hid === hid || one.item_hid === hid);
    return found ? itemName(found.item) : hid;
  };
}

interface EndCoverageProps {
  /** The coverages to end, as they were read: each goes with its own version. */
  coverages: readonly Coverage[];
  /** `missed` names those of several that someone else removed or changed first (P-397). */
  onEnded: (text: string, missed: string) => void;
  onClose: () => void;
  /**
   * Read the coverages again, as when one of them has changed since. 0.9.27: the form
   * stays, with the day chosen, for the coverage read again; a page that gives it copies
   * closes it too (P-386).
   */
  onReload: () => void;
  /** 0.9.27: the one coverage to end was removed meanwhile: its table says so (P-386). */
  onRemoved: (error: ApiError) => void;
  /**
   * The contract, once the page has it: an end on its last day changes nothing (P-213,
   * D-156), and one before its first day is refused (P-404).
   */
  contract: Contract | null;
  /** The contract is being read: nothing is sent until its first day is known. */
  reading?: boolean;
}

/**
 * End coverage: give each coverage chosen its last day. Nothing is removed, so last
 * year's answer stays on record. Each coverage is one change of its own. Of several, one
 * that someone else removed or changed meanwhile is named, and the rest are ended (P-397);
 * any other refusal stops the rest, and the page says how many were ended.
 */
export function EndCoverage({
  coverages,
  onEnded,
  onClose,
  onReload,
  onRemoved,
  contract,
  reading = false,
}: EndCoverageProps) {
  const [day, setDay] = useState(() => today());
  // What the server kept of each, and the day it was sent, over every press of the button.
  const [each] = useState(() => nothingYet<{ day: string; answer: Coverage }>());
  const [stopped, setStopped] = useState({ done: "", missed: "" });
  // 0.9.27: one coverage is the record of the change; several are each their own (P-386).
  const [only] = coverages.length === 1 ? coverages : [];
  const action = useAction(only?.row_version, only?.hid, only && onRemoved);
  const [early, refuseEarly] = useEarlyEnd(day, contract);
  const refused = { ...fieldErrors(action.error, ["ends_on"]).shown, ...early };
  const [form, refusedNow] = useShownRefusal();

  async function submit(event: FormEvent) {
    event.preventDefault();
    // An end that every coverage has already is left as it is.
    if (coverages.some((coverage) => coverage.ends_on !== day) && refuseEarly()) {
      refusedNow();
      return;
    }
    const end = (coverage: Coverage) =>
      api.request("patch", "/api/v1/contracts/{hid}/coverage/{coverage_hid}", {
        path: { hid: coverage.contract_hid, coverage_hid: coverage.hid },
        body: { row_version: coverage.row_version, ends_on: day },
      });
    if (only) {
      const result = await action.run(() => end(only));
      if (result.ok) onEnded(endedText(day, [result.value]), "");
      else refusedNow();
      return;
    }
    const result = await action.run(() =>
      sendEach(
        coverages,
        each,
        async (coverage, was) => ({ day, answer: await end(was?.answer ?? coverage) }),
        (was) => was.day !== day,
      ),
    );
    // What the server kept of each: the page says what it did, not what was asked.
    const answers = [...each.answers.values()].map((one) => one.answer);
    const missed = missedText(each, namedBy(coverages));
    if (result.ok) {
      onEnded(answers.length > 0 ? endedText(day, answers) : "", missed);
      return;
    }
    const count = answers.filter((answer) => answer.ends_on !== null).length;
    setStopped({
      done: count > 0 ? `${plural(count, "coverage was", "coverages were")} ended` : "",
      missed,
    });
    refusedNow();
  }

  // 0.9.6 (P-213): an end on the contract's own last day is kept as blank by the
  // server, and the coverage follows a renewal: said before anything is sent.
  const contractEnds = effectiveText(contract?.effective.ends_on);
  const follow = coverages.filter((coverage) => followsOnEnd(coverage, day, contractEnds)).length;

  const [first] = coverages;
  const what =
    coverages.length === 1 && first
      ? `the coverage of ${itemName(first.item)} under ${first.contract.number}`
      : `${coverages.length} coverages`;
  return (
    <section className="panel t-panel" aria-labelledby="end-coverage" data-testid="end-coverage">
      <h3 id="end-coverage">End {what}</h3>
      <p className="hint">
        The last day of cover. The coverage is in force until that day ends, and stays on record.
        Ending never removes it.
      </p>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem error={action.error} shown={["ends_on"]} onReload={onReload} />
        {action.error && <BeforeRefusal {...stopped} />}
        <div className="fields">
          <TextField
            label="Last day"
            name="ends_on"
            type="date"
            value={day}
            onChange={setDay}
            disabled={action.busy}
            error={refused.ends_on}
            required
          />
        </div>
        {follow > 0 && (
          <div
            className="warning t-message t-warning coverage-follows"
            role="status"
            data-testid="end-follows"
          >
            <p>
              {day} is the contract&apos;s own last day:{" "}
              {follow === coverages.length
                ? coverages.length === 1
                  ? "ending on it changes nothing."
                  : `ending on it changes nothing for any of the ${coverages.length.toLocaleString("en-US")}.`
                : `ending on it changes nothing for ${follow.toLocaleString("en-US")} of the ${coverages.length.toLocaleString("en-US")}.`}{" "}
              Such a coverage keeps the contract&apos;s period, and follows the contract into a
              renewal.
            </p>
            <p>{LEAVE_OUT_NOTE}</p>
          </div>
        )}
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || reading || day === ""}
          >
            End {coverages.length === 1 ? "coverage" : `${coverages.length} coverages`}
          </button>
          <button
            type="button"
            disabled={action.busy}
            onClick={() => {
              // Some may have been ended before a refusal: the rows are read again.
              if (each.answers.size + each.missed.size > 0) onReload();
              onClose();
            }}
          >
            Cancel
          </button>
          <Unsaved holds={day !== today()} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

// --- the page of an item ---------------------------------------------------------------

interface ItemCoverageProps {
  item: Item;
  mayEdit: boolean;
  /** Something of the coverage changed: the item is read again, and says so. */
  onChanged: (text: string) => void;
}

/**
 * The contracts that cover an item, now and before: each with its days in force. The
 * item holds nothing of a contract but the link, so the number, the period and the
 * status shown are the contract's, read as the page is.
 */
export function ItemCoverage({ item, mayEdit, onChanged }: ItemCoverageProps) {
  const [turn, setTurn] = useState(0);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  // Read again when the item itself changed: a move to Released or to Archived, or a
  // retirement, ends its coverage on that day, and the rows here are then other rows.
  // 0.9.27: with the rows on show meanwhile, so that a form open beneath them stays, with
  // what was typed in it (P-386).
  const standing = `${item.row_version} ${item.lifecycle_state ?? ""} ${item.record_status}`;
  const found = useLoad(`item-coverage ${item.hid} ${turn}`, (signal) =>
    api.request("get", "/api/v1/contract-coverage", {
      query: { filter: `item_hid:eq:${item.hid}`, limit: EVERY, sort: ["-in_force"] },
      signal,
    }),
  );
  useReloadOn(standing, found.refresh);
  const rows = found.data?.items ?? [];
  const sorting = useSorting(rows, {
    contract: (row) => row.contract.number,
    vendor: (row) => row.contract.vendor,
    status: (row) => optionLabel(CONTRACT_STATUSES, row.contract.status),
    starts: (row) => dateValue(row.effective_starts_on),
    ends: (row) => dateValue(row.effective_ends_on),
    in_force: (row) => row.in_force,
  });
  const day = today();
  const open = rows.find((row) => row.hid === ending) ?? null;
  // The contract of the coverage to end: a row holds only its number and its vendor. Where
  // it could not be read, the form goes without it.
  const contract = useLoad(`contract ${open?.contract_hid}`, async (signal) =>
    open
      ? api.request("get", "/api/v1/contracts/{hid}", { path: { hid: open.contract_hid }, signal })
      : null,
  );
  // 0.9.27: a coverage that someone else removed meanwhile is said above the table, and the
  // coverage is read again, so that its row goes, and the form that ends it (P-386).
  const removed = useRemoved(found.reload);
  const removing = useAction(undefined, undefined, removed.heard);
  const pending = renewalPending(item.coverage);
  // Out of service, the contracts that still count it, each once: the list to send the vendor.
  const counting = item.out_of_service_contracts.filter(
    (contract, at, all) => all.findIndex((one) => one.hid === contract.hid) === at,
  );
  // Brought back after it left: neither retired, nor in a state that ends coverage. Its
  // coverage does not come back by itself, and is opened again here.
  const backInService =
    item.record_status === "active" &&
    !LEAVING_STATES.includes(String(item.effective.lifecycle_state.value ?? ""));

  function changed(text: string) {
    setAdding(false);
    setEnding(null);
    setTurn((count) => count + 1);
    onChanged(text);
  }

  /** Remove a coverage that was a mistake. What it was is in the audit trail. */
  async function remove(row: Coverage) {
    const result = await removing.run(() =>
      api.request("delete", "/api/v1/contracts/{hid}/coverage/{coverage_hid}", {
        path: { hid: row.contract_hid, coverage_hid: row.hid },
      }),
    );
    if (result.ok) {
      changed(`Coverage of ${itemName(item)} under ${row.contract.number} removed.`);
    }
  }

  return (
    <Part
      id="coverage"
      title="Coverage"
      unread={unreadText(found, "contracts")}
      value={
        <>
          {coveredText(item, coveredFrom(rows, day))}
          {pending && <span className="badge t-badge t-attention">Renewal pending</span>}
          {counting.length > 0 && (
            <span className="badge t-badge t-attention">Still counted by its contract</span>
          )}
        </>
      }
    >
      <dl className="facts" data-testid="item-coverage-facts">
        <dt>Covered today</dt>
        <dd data-testid="item-covered" data-covered={item.covered ? "true" : "false"}>
          {item.covered ? "Yes" : "No: no contract covers it today"}
          {pending && (
            <span className="badge t-badge t-attention" data-testid="item-renewal-pending">
              {RENEWAL_PENDING_NOTE}
            </span>
          )}
        </dd>
        <dt>Contracts that cover it today</dt>
        <dd data-testid="item-contract-count" data-count={item.contract_count}>
          {item.contract_count}
          {item.contract_count > 1 && (
            <span className="muted">
              {" "}
              · more than one: check before a renewal, as one device seldom needs two contracts
            </span>
          )}
        </dd>
        <dt>Covered until</dt>
        <dd data-testid="item-covered-until">
          {item.covered_until ??
            (pending ? (
              <span className="muted">Unknown: the renewal is pending</span>
            ) : item.covered ? (
              <span className="muted">No end date</span>
            ) : (
              <span className="muted">—</span>
            ))}
        </dd>
        {counting.length > 0 && (
          <>
            <dt>Still counted under</dt>
            <dd data-testid="item-counted-under" title={COUNTED_NOTE}>
              {counting.map((contract, at) => (
                <span key={contract.hid} data-contract={contract.number}>
                  {at > 0 && ", "}
                  <Link to={contractPath(contract.hid)}>{contract.number}</Link>
                  <span className="muted"> of {contract.vendor}</span>
                </span>
              ))}
              <span className="muted">
                {" "}
                · it is out of service, and {counting.length === 1 ? "this contract" : "these"}{" "}
                still {counting.length === 1 ? "counts" : "count"} it: the list to send the vendor
              </span>
            </dd>
          </>
        )}
      </dl>
      <Problem error={found.error} />
      <Problem error={removing.error} />
      <Problem error={removed.error} />
      {found.loading && !found.data && <UnderWay words={LOADING} />}
      {found.data && rows.length === 0 && <p className="muted">Never under a contract.</p>}
      {rows.length > 0 && (
        <div className="scroll">
          <table data-testid="item-coverage">
            <caption className="visually-hidden">
              The coverage of {itemName(item)} under contracts, what is in force today first
            </caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="contract">
                  Contract
                </SortTh>
                <SortTh sort={sorting} column="vendor">
                  Vendor
                </SortTh>
                <SortTh sort={sorting} column="status">
                  Status of the contract
                </SortTh>
                <SortTh sort={sorting} column="starts">
                  Covered from
                </SortTh>
                <SortTh sort={sorting} column="ends">
                  Covered until
                </SortTh>
                <SortTh sort={sorting} column="in_force">
                  In force today
                </SortTh>
                {mayEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((row) => {
                const starts = coverageDay(row.starts_on, row.effective_starts_on);
                const ends = coverageDay(row.ends_on, row.effective_ends_on);
                return (
                  <tr
                    key={row.hid}
                    data-contract={row.contract.number}
                    data-in-force={row.in_force ? "true" : "false"}
                    data-left-service={row.left_service ? "true" : "false"}
                    className={row.in_force ? undefined : "muted"}
                  >
                    <th scope="row">
                      <Link to={contractPath(row.contract_hid)}>{row.contract.number}</Link>
                      {row.contract.record_status !== "active" && (
                        <span className="badge t-badge t-attention">
                          {optionLabel(RECORD_STATUSES, row.contract.record_status)}
                        </span>
                      )}
                    </th>
                    <td>
                      <ValueLink kind="vendor" hid={row.contract.vendor_hid}>
                        {row.contract.vendor}
                      </ValueLink>
                    </td>
                    <td
                      title={
                        row.contract.status === RENEWAL_PENDING ? RENEWAL_PENDING_NOTE : undefined
                      }
                    >
                      {optionLabel(CONTRACT_STATUSES, row.contract.status)}
                    </td>
                    <CoverageDay day={starts} blank="From the beginning" />
                    <CoverageDay day={ends} blank="Until further notice" />
                    <td>
                      {row.in_force ? "Yes" : "No"}
                      {row.left_service && (
                        <span
                          className="badge t-badge t-attention"
                          data-testid="left-service"
                          title={LEFT_SERVICE_NOTE}
                        >
                          Ended: it left service
                        </span>
                      )}
                    </td>
                    {mayEdit && (
                      <td className="row-actions">
                        <LeftService
                          item={item}
                          row={row}
                          backInService={backInService}
                          disabled={removing.busy}
                          onChanged={changed}
                          onReload={found.reload}
                          onRemoved={removed.heard}
                        >
                          {endable(row, day) && row.contract.record_status !== "retired" && (
                            <button
                              type="button"
                              disabled={removing.busy}
                              aria-label={`End the coverage under ${row.contract.number}`}
                              onClick={() => {
                                setAdding(false);
                                setEnding(row.hid);
                              }}
                            >
                              End
                            </button>
                          )}
                          <ConfirmButton
                            label="Remove"
                            title={`Remove the coverage under ${row.contract.number}?`}
                            confirmLabel="Remove the coverage"
                            onConfirm={() => remove(row)}
                            disabled={removing.busy}
                          >
                            <p>{REMOVE_NOTE}</p>
                          </ConfirmButton>
                        </LeftService>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && (
        <p className="hint">
          A day shown lighter is the contract&apos;s: the coverage has none of its own, and follows
          the contract when it is renewed. A coverage that was ended because the item left service
          is marked until the vendor has been told. Where the item has been brought back, the
          coverage is opened again here, or the item is covered anew. End is for cover that was true
          for a time; Remove is for one that was a mistake.
        </p>
      )}
      {mayEdit && open && (
        <EndCoverage
          key={open.hid}
          coverages={[open]}
          contract={contract.data ?? null}
          reading={contract.loading}
          onEnded={changed}
          onClose={() => setEnding(null)}
          onReload={found.reload}
          onRemoved={removed.heard}
        />
      )}
      {mayEdit && !adding && (
        <p className="actions">
          <button
            type="button"
            onClick={() => {
              setEnding(null);
              setAdding(true);
            }}
          >
            Cover with a contract
          </button>
        </p>
      )}
      {mayEdit && adding && (
        <CoverItems
          rows={{ kind: "rows", hids: [item.hid] }}
          view={null}
          what={itemName(item)}
          onCovered={(text) => changed(text)}
          onClose={() => setAdding(false)}
        />
      )}
    </Part>
  );
}

/**
 * The buttons of a coverage that ended because its item left: Vendor told clears the mark,
 * and Reopen, for an item brought back, clears its end too; then the buttons after them
 * in the row. 0.9.27: each is sent with the coverage's version, so that its stale refusal
 * says so in the row, with Reload, and goes once the coverage is read newer (P-386). The
 * button pressed is not disabled meanwhile, which would take the keyboard off it: a press
 * then is not sent, and says so.
 */
function LeftService(props: {
  item: Item;
  row: Coverage;
  backInService: boolean;
  disabled: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
  /** The coverage was removed meanwhile: its table says so. */
  onRemoved: (error: ApiError) => void;
  children: ReactNode;
}) {
  const { item, row, backInService, disabled, onChanged, onReload, children } = props;
  const action = useAction(row.row_version, row.hid, props.onRemoved);

  async function send(body: Omit<Schemas["CoveragePatch"], "row_version">, done: string) {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/contracts/{hid}/coverage/{coverage_hid}", {
        path: { hid: row.contract_hid, coverage_hid: row.hid },
        body: { row_version: row.row_version, ...body },
      }),
    );
    if (result.ok) onChanged(done);
  }

  return (
    <>
      {row.left_service && (
        <button
          type="button"
          disabled={disabled}
          aria-label={`Vendor told, for ${row.contract.number}`}
          onClick={() =>
            send(
              { left_service: false },
              `${row.contract.vendor} told: ${itemName(item)} left service.`,
            )
          }
        >
          Vendor told
        </button>
      )}
      {row.left_service && backInService && row.contract.record_status !== "retired" && (
        <button
          type="button"
          disabled={disabled}
          aria-label={`Reopen the coverage under ${row.contract.number}`}
          onClick={() =>
            send(
              { ends_on: null, left_service: false },
              `Coverage of ${itemName(item)} under ${row.contract.number} reopened, with the contract's period.`,
            )
          }
        >
          Reopen
        </button>
      )}
      {children}
      <Problem error={action.error} onReload={onReload} />
    </>
  );
}

function CoverageDay({ day, blank }: { day: { text: string; inherited: boolean }; blank: string }) {
  if (day.text === "") return <td className="muted">{blank}</td>;
  return (
    <td
      className={day.inherited ? "nowrap inherited" : "nowrap"}
      title={day.inherited ? "The contract's: the coverage has none of its own" : undefined}
    >
      {day.text}
    </td>
  );
}

// --- the item grid: cover the rows selected --------------------------------------------

interface CoverItemsProps {
  /** The items to cover: particular ones by their HIDs, or all that a filter keeps. */
  rows: Chosen;
  /** The view of the grid the rows were chosen in: what "all that match" means. */
  view: GridView | null;
  /** What is covered, when it is one thing with a name: the name of the item. */
  what?: string;
  onCovered: (text: string) => void;
  onClose: () => void;
}

/** Every HID a view keeps, read a page at a time. More than the page takes in one go is refused. */
async function hidsOf(view: GridView, count: number): Promise<string[]> {
  if (count > COVER_MOST) {
    throw new Error(
      `${count} items are more than ${COVER_MOST}, the most covered in one go. Narrow the filter.`,
    );
  }
  const hids: string[] = [];
  for (let offset = 0; offset < count; offset += EVERY) {
    const page = await api.request("post", "/api/v1/items/query", {
      body: {
        ...queryBody({
          filter: view.filter,
          // By HID, so that the pages hold every item once whatever else changes meanwhile.
          sort: ["hid"],
          limit: EVERY,
          offset,
          include_archived: view.include_archived,
          include_drafts: view.include_drafts,
        }),
        fields: ["hid"],
      },
    });
    hids.push(...page.items.map((item) => item.hid));
    if (page.items.length < EVERY) break;
  }
  return hids;
}

/**
 * Put items under a contract: the rows selected in the item grid, or one item from its
 * own page. A request takes a thousand items, and either all of its items are covered or
 * none is; more than a thousand go as one request after another, and should one of them
 * be refused the page says how many were covered before it. A contract is one record
 * applied to many items: nothing is written to any of them.
 */
export function CoverItems({ rows, view, what, onCovered, onClose }: CoverItemsProps) {
  const [contract, setContract] = useState<Contract | null>(null);
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [covered, setCovered] = useState(0);
  const action = useAction();
  const known = ["contract_hid", "starts_on", "ends_on"];
  const [early, refuseEarly] = useEarlyEnd(ends, contract);
  const refused = { ...fieldErrors(action.error, known).shown, ...early };
  const [form, refusedNow] = useShownRefusal();
  const count = chosenCount(rows);
  const whom = what ?? plural(count, "item");
  // The piece one request takes is the setting the server holds to.
  const settings = useSettings();
  const piece = pieceSize(settings.data);
  const several = count > piece;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!contract) return;
    if (refuseEarly()) {
      refusedNow();
      return;
    }
    setCovered(0);
    const result = await action.run(async () => {
      const hids = rows.kind === "rows" ? rows.hids : view ? await hidsOf(view, rows.count) : [];
      let done = 0;
      let number = "the contract";
      for (const batch of coverBatches(hids, piece)) {
        const made = await api.request("post", "/api/v1/contracts/{hid}/coverage", {
          path: { hid: contract.hid },
          body: coverBody(batch, starts, ends),
        });
        done += made.length;
        number = made[0]?.contract.number ?? number;
        setCovered(done);
      }
      return { done, number };
    });
    if (!result.ok) {
      refusedNow();
      return;
    }
    const { done, number } = result.value;
    onCovered(
      `${plural(done, "item is", "items are")} now under ${number}. Nothing was written to ${done === 1 ? "it" : "any of them"}.`,
    );
  }

  return (
    <section className="panel t-panel" aria-labelledby="cover-items" data-testid="cover-items">
      <h2 id="cover-items">Cover {whom} with a contract</h2>
      <p className="hint">
        {rows.kind === "all" && `All ${plural(count, "item")} that match the filter. `}
        {several
          ? `They go ${piece.toLocaleString("en-US")} to a request, one after another. Each request covers all its items, or none (the setting max_items_per_request).`
          : "In one request: all of them, or none."}{" "}
        An item under a contract holds only the link: the number, the period and the support level
        it shows are the contract&apos;s.
      </p>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem error={action.error} shown={known} labels={{ items: "The items" }} />
        {action.error && covered > 0 && (
          <p className="warning t-message t-warning">
            {plural(covered, "item was", "items were")} put under the contract before this was
            refused, and {covered === 1 ? "is" : "are"} covered.
          </p>
        )}
        <div className="fields">
          <ContractField
            label="Contract"
            name="contract_hid"
            value={contract?.hid ?? ""}
            onChange={setContract}
            blank="No contract chosen"
            disabled={action.busy}
            error={refused.contract_hid}
          />
          <Dates
            starts={starts}
            ends={ends}
            onStarts={setStarts}
            onEnds={setEnds}
            errors={refused}
            disabled={action.busy}
          />
        </div>
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || !contract || count === 0}
          >
            Cover {whom}
          </button>
          <button type="button" onClick={onClose} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={[contract, starts, ends].some((one) => one !== "")}
            saving={action.busy}
          />
        </p>
      </form>
    </section>
  );
}

// --- the page of a contract ------------------------------------------------------------

const COVERAGE_COLUMNS: GridColumn<Coverage>[] = [
  {
    id: "item.name",
    header: "Item",
    kind: "text",
    column: "item",
    value: (row) => itemName(row.item),
    link: true,
    width: 220,
  },
  {
    id: "item.pid",
    header: "PID",
    kind: "text",
    column: null,
    value: (row) => row.item.pid,
    links: (row) => oneLink(row.item.pid, page("catalog_entry", row.item.catalog_entry_hid)),
    width: 150,
  },
  {
    id: "item.serial_number",
    header: "Serial number",
    kind: "text",
    column: null,
    value: (row) => row.item.serial_number,
    mono: true,
    width: 150,
  },
  {
    id: "item.asset_tag",
    header: "Asset tag",
    kind: "text",
    column: null,
    value: (row) => row.item.asset_tag,
    hide: true,
  },
  {
    // The item's own lifecycle state: an item that has left service may still be covered.
    id: "item.lifecycle_state",
    header: "State of the item",
    kind: "choice",
    column: null,
    value: (row) => row.item_lifecycle_state,
    width: 150,
  },
  {
    id: "item.record_status",
    header: "Record status of the item",
    kind: "choice",
    column: null,
    value: (row) => optionLabel(RECORD_STATUSES, row.item_record_status),
    choices: RECORD_STATUSES,
    hide: true,
    width: 200,
  },
  {
    // The day in force: the coverage's own, or the contract's where it has none.
    id: "effective.starts_on",
    header: "Covered from",
    kind: "date",
    column: "effective_starts_on",
    value: (row) => row.effective_starts_on,
    inherited: (row) => !row.starts_on && Boolean(row.effective_starts_on),
    hint: (row) =>
      !row.starts_on && row.effective_starts_on
        ? "The contract's: the coverage has no start of its own"
        : "",
    width: 140,
  },
  {
    id: "effective.ends_on",
    header: "Covered until",
    kind: "date",
    column: "effective_ends_on",
    value: (row) => row.effective_ends_on,
    inherited: (row) => !row.ends_on && Boolean(row.effective_ends_on),
    hint: (row) =>
      !row.ends_on && row.effective_ends_on
        ? "The contract's: the coverage has no end of its own, and follows a renewal"
        : "",
    width: 140,
  },
  {
    id: "in_force",
    header: "In force today",
    kind: "boolean",
    value: (row) => (row.in_force ? "Yes" : "No"),
    width: 140,
  },
  {
    // hirdir ended it on the day its item left service; cleared once the vendor is told.
    id: "left_service",
    header: "Left service",
    kind: "boolean",
    value: (row) => (row.left_service ? "Ended: it left service" : ""),
    hint: (row) => (row.left_service ? LEFT_SERVICE_NOTE : ""),
    choices: [
      { value: "true", label: "Ended because the item left: the vendor is still to be told" },
      { value: "false", label: "Not so" },
    ],
    width: 180,
  },
  {
    id: "starts_on",
    header: "Its own start",
    kind: "date",
    value: (row) => row.starts_on,
    hide: true,
  },
  {
    id: "ends_on",
    header: "Its own end",
    kind: "date",
    value: (row) => row.ends_on,
    hide: true,
  },
  {
    id: "updated_at",
    header: "Changed",
    kind: "timestamp",
    column: null,
    value: (row) => formatTime(row.updated_at),
    hide: true,
  },
  { id: "hid", header: "HID", kind: "reference", value: (row) => row.hid, mono: true, hide: true },
];

/** 0.9.6 (P-213): the fields of a coverage that plain words in the filter box look in. */
const COVERAGE_QUICK_FIELDS = ["item.name", "item.serial_number", "item.asset_tag"] as const;

interface ContractCoverageProps {
  contract: Contract;
  mayEdit: boolean;
  /** The coverage changed: the contract is read again, for its counts. */
  onChanged: (text: string) => void;
}

/**
 * The items a contract covers, as a grid: sorted, filtered and paged by the server, and
 * exported like any other. Items are added several at a time, and the coverage of the
 * rows selected is ended with a date.
 */
export function ContractCoverage({ contract, mayEdit, onChanged }: ContractCoverageProps) {
  const [reloads, setReloads] = useState(0);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<Coverage[] | null>(null);
  const [settling, setSettling] = useState<{ what: Settle; rows: Coverage[] } | null>(null);
  const [renewing, setRenewing] = useState<{ what: Renewing; rows: Coverage[] } | null>(null);
  const [done, setDone] = useState("");
  // 0.9.33: what a change of several had missed, until the next change is sent (P-397).
  const [missed, setMissed] = useState("");
  useEffect(
    () =>
      hearChanges((heard) => {
        if (heard === "sent") setMissed("");
      }),
    [],
  );
  const within = useMemo(
    () => ({ filter: { field: "contract_hid", op: "eq" as const, value: contract.hid } }),
    [contract.hid],
  );
  const day = today();
  const open = mayEdit && contract.record_status !== "retired";
  // 0.9.27: the one coverage chosen, where someone else removed it meanwhile, is said above the
  // grid, and the grid is read again. The form holds a copy of it, and closes (P-386).
  const removed = useRemoved(() => {
    setEnding(null);
    setSettling(null);
    setReloads((count) => count + 1);
  });

  /**
   * Reload under a refusal reads the grid again. The form holds copies of its rows, and closes.
   * 0.9.33: where the one coverage chosen is gone since, the section says so, as it goes (P-397).
   */
  async function readAgain(chosen: readonly Coverage[]) {
    setEnding(null);
    setSettling(null);
    setReloads((count) => count + 1);
    const [only] = chosen.length === 1 ? chosen : [];
    if (!only) return;
    try {
      const found = await api.request("get", "/api/v1/contracts/{hid}/coverage", {
        path: { hid: contract.hid },
        query: { filter: `hid:eq:${only.hid}`, limit: 1 },
      });
      if (found.total === 0) removed.heard(removedElsewhere());
    } catch {
      // Not read: the grid says what went wrong with its own reading.
    }
  }

  function changed(text: string, missedToo = "") {
    setAdding(false);
    setEnding(null);
    setSettling(null);
    setRenewing(null);
    setReloads((count) => count + 1);
    setDone("");
    setMissed(missedToo);
    onChanged(text);
  }

  return (
    <section aria-labelledby="contract-coverage">
      <h2 id="contract-coverage">Items it covers</h2>
      <p>
        Each item under the contract, with its days. A day shown lighter is the contract&apos;s own:
        such a coverage follows the contract when it is renewed. Filter{" "}
        <span className="mono">In force today</span> to what it covers now. The server ends a
        coverage on the day its item is retired, released or archived, and marks it Left service
        until the vendor is told.
      </p>
      <Problem error={removed.error} />
      <div className="live" aria-live="assertive" aria-atomic="true">
        {missed && (
          <p className={NOTICE.warn} data-testid="coverage-missed">
            {missed}
          </p>
        )}
      </div>
      <Notice text={done} />
      {open && settling && (
        <SettleCoverage
          key={`${settling.what} ${settling.rows.map((one) => one.hid).join(" ")}`}
          what={settling.what}
          coverages={settling.rows}
          onDone={changed}
          onClose={() => setSettling(null)}
          onReload={() => void readAgain(settling.rows)}
          onRemoved={removed.heard}
        />
      )}
      {open && renewing && (
        <MarkRenewal
          key={`${renewing.what} ${renewing.rows.map((one) => one.hid).join(" ")}`}
          what={renewing.what}
          coverages={renewing.rows}
          onDone={changed}
          onClose={() => setRenewing(null)}
        />
      )}
      {open && adding && (
        <AddCoverage
          contract={contract}
          onCancel={() => setAdding(false)}
          onAdded={(count) =>
            changed(
              `${plural(count, "item was", "items were")} put under ${contract.number}. Nothing was written to ${count === 1 ? "it" : "any of them"}.`,
            )
          }
        />
      )}
      {open && ending && (
        <EndCoverage
          key={ending.map((one) => one.hid).join(" ")}
          coverages={ending}
          contract={contract}
          onEnded={changed}
          onClose={() => setEnding(null)}
          onReload={() => void readAgain(ending)}
          onRemoved={removed.heard}
        />
      )}
      <DataGrid<Coverage>
        id="contract-coverage"
        noun={["coverage", "coverages"]}
        entity="contract_coverage"
        columns={COVERAGE_COLUMNS}
        within={within}
        // 0.9.6 (P-213): plain words find an item by its name, serial number or asset tag.
        shortFilter="in_force:eq:true item.lifecycle_state:eq:Prod"
        quickFields={COVERAGE_QUICK_FIELDS}
        // Read again when a coverage changed here, and when the contract did: a renewal
        // or a change of its period changes the days in force of every row. Neither
        // number goes down, so the sum changes with either.
        reloadKey={reloads + contract.row_version}
        load={(request, signal) =>
          api.request("get", "/api/v1/contracts/{hid}/coverage", {
            path: { hid: contract.hid },
            query: {
              ...(request.filter ? { filter: JSON.stringify(request.filter) } : {}),
              ...(request.sort.length > 0 ? { sort: request.sort } : {}),
              limit: request.limit,
              offset: request.offset,
            },
            signal,
          })
        }
        rowId={(row) => row.hid}
        rowLink={(row) => `/items/${encodeURIComponent(row.item_hid)}`}
        dimmed={(row) => !row.in_force}
        {...(open
          ? {
              actions: [
                {
                  label: "End coverage",
                  rowsOnly: true,
                  run: (_chosen, _view, rows) => {
                    const still = rows.filter((row) => endable(row, day));
                    setAdding(false);
                    setSettling(null);
                    setRenewing(null);
                    if (still.length === 0) {
                      setEnding(null);
                      setDone("The coverage selected has ended already.");
                    } else {
                      setDone("");
                      setEnding(still);
                    }
                  },
                },
                {
                  label: "Vendor told",
                  rowsOnly: true,
                  run: (_chosen, _view, rows) => {
                    const left = rows.filter((row) => row.left_service);
                    setAdding(false);
                    setEnding(null);
                    setRenewing(null);
                    if (left.length === 0) {
                      setSettling(null);
                      setDone("None of the coverage selected is marked Left service.");
                    } else {
                      setDone("");
                      setSettling({ what: "told", rows: left });
                    }
                  },
                },
                {
                  label: "Remove coverage",
                  rowsOnly: true,
                  run: (_chosen, _view, rows) => {
                    setAdding(false);
                    setEnding(null);
                    setRenewing(null);
                    setDone("");
                    setSettling({ what: "remove", rows });
                  },
                },
                // 0.9.6 (P-224): the items' own mark, from the contract's page.
                ...(["leave", "renew"] as const).map((what) => ({
                  label: what === "leave" ? "Leave out of the renewal" : "Renew after all",
                  rowsOnly: true,
                  run: (_chosen: Chosen, _view: GridView, rows: Coverage[]) => {
                    setAdding(false);
                    setEnding(null);
                    setSettling(null);
                    setDone("");
                    setRenewing({ what, rows });
                  },
                })),
              ],
            }
          : {})}
      >
        {open && !adding && (
          <button
            type="button"
            className="t-primary"
            onClick={() => {
              setEnding(null);
              setAdding(true);
            }}
          >
            Add items
          </button>
        )}
      </DataGrid>
    </section>
  );
}

/** What is done with the coverage selected: the vendor was told, or it was a mistake. */
type Settle = "told" | "remove";

interface SettleCoverageProps {
  what: Settle;
  /** The coverages, as they were read: each goes with its own version. */
  coverages: readonly Coverage[];
  /** `missed` names those of several that someone else removed or changed first (P-397). */
  onDone: (text: string, missed: string) => void;
  onClose: () => void;
  onReload: () => void;
  /** 0.9.27: the one coverage chosen was removed meanwhile: the section says so (P-386). */
  onRemoved: (error: ApiError) => void;
}

/**
 * Say that the vendor has been told that the items of the coverage selected left
 * service, which clears the mark; or remove the coverage selected, which was a mistake.
 * Each coverage is one change of its own. Of several, one that someone else removed or
 * changed meanwhile is named, and the rest are done (P-397); any other refusal stops the rest.
 */
function SettleCoverage(props: SettleCoverageProps) {
  const { what, coverages, onDone, onClose, onReload, onRemoved } = props;
  // What was done and what was missed, over every press of the button.
  const [each] = useState(() => nothingYet<unknown>());
  const [stopped, setStopped] = useState({ done: "", missed: "" });
  // 0.9.27: one coverage is the record of the change; several are each their own (P-386).
  const [only] = coverages.length === 1 ? coverages : [];
  const action = useAction(only?.row_version, only?.hid, only && onRemoved);
  const remove = what === "remove";
  const count = coverages.length;

  async function run() {
    const send = (coverage: Coverage): Promise<unknown> => {
      const path = { hid: coverage.contract_hid, coverage_hid: coverage.hid };
      return remove
        ? api.request("delete", "/api/v1/contracts/{hid}/coverage/{coverage_hid}", { path })
        : api.request("patch", "/api/v1/contracts/{hid}/coverage/{coverage_hid}", {
            path,
            body: { row_version: coverage.row_version, left_service: false },
          });
    };
    const result = await action.run(async () => {
      if (only) await send(only);
      else await sendEach(coverages, each, send);
    });
    const made = only ? 1 : each.answers.size;
    const missed = missedText(each, namedBy(coverages), remove);
    if (!result.ok) {
      if (!only) {
        setStopped({
          done: made > 0 ? `${plural(made, "coverage was", "coverages were")} done` : "",
          missed,
        });
      }
      return;
    }
    const text =
      made === 0
        ? ""
        : remove
          ? `${plural(made, "coverage")} removed. The audit trail keeps what ${made === 1 ? "it was" : "they were"}.`
          : `Vendor told of ${plural(made, "item")} that left service.`;
    // One that was removed already is as it was asked to be: said with what was done (P-386).
    if (remove) onDone([text, missed].filter(Boolean).join(" "), "");
    else onDone(text, missed);
  }

  return (
    <section
      className="panel t-panel"
      aria-labelledby="settle-coverage"
      data-testid="settle-coverage"
    >
      <h3 id="settle-coverage">
        {remove ? `Remove ${plural(count, "coverage")}` : `Vendor told: ${plural(count, "item")}`}
      </h3>
      <p className="hint">{remove ? REMOVE_NOTE : LEFT_SERVICE_NOTE}</p>
      <ul className="plain-list">
        {coverages.map((coverage) => (
          <li key={coverage.hid}>
            {itemName(coverage.item)}
            <span className="muted">
              {" "}
              · {coverage.effective_starts_on ?? "from the beginning"} to{" "}
              {coverage.effective_ends_on ?? "further notice"}
            </span>
          </li>
        ))}
      </ul>
      <Problem
        error={action.error}
        onReload={() => {
          onReload();
          onClose();
        }}
      />
      {action.error && <BeforeRefusal {...stopped} />}
      <p className="actions">
        <button
          type="button"
          className={remove ? "t-danger" : "t-primary"}
          disabled={action.busy}
          onClick={run}
        >
          {remove ? `Remove ${count === 1 ? "the coverage" : `${count} coverages`}` : "Vendor told"}
        </button>
        <button
          type="button"
          disabled={action.busy}
          onClick={() => {
            if (each.answers.size + each.missed.size > 0) onReload();
            onClose();
          }}
        >
          Cancel
        </button>
      </p>
    </section>
  );
}

/** Whether the items selected are left out of the renewal, or renewed after all (P-224). */
type Renewing = "leave" | "renew";

interface MarkRenewalProps {
  what: Renewing;
  /** The coverages selected: their items, each once, are what is changed. */
  coverages: readonly Coverage[];
  /** `missed` names the items of several that someone else removed or changed first (P-397). */
  onDone: (text: string, missed: string) => void;
  onClose: () => void;
}

/**
 * 0.9.6 (P-224): Leave out of the renewal sets the item's own mark Not to be renewed on
 * the items of the rows selected, and Renew after all takes it off, so that each has what
 * its model says, as a blank in the item's details does. The mark is the item's, for
 * every contract that covers it: that is said before anything is sent. Each item is read
 * for its version and changed by itself, as on its page. Of several, one that someone else
 * removed or changed meanwhile is named, and the rest are done (P-397); any other refusal
 * stops the rest, and the page says how many were done.
 */
function MarkRenewal({ what, coverages, onDone, onClose }: MarkRenewalProps) {
  const [each] = useState(() => nothingYet<unknown>());
  const [stopped, setStopped] = useState({ done: "", missed: "" });
  const action = useAction();
  const leave = what === "leave";
  const items = [...new Set(coverages.map((coverage) => coverage.item_hid))];
  const count = items.length;
  const doneText = (done: number) =>
    leave
      ? `${plural(done, "item")} marked not to be renewed: the renewal leaves ${done === 1 ? "it" : "them"} behind.`
      : `Mark Not to be renewed removed from ${plural(done, "item")}: ${done === 1 ? "it has" : "each has"} what its model says.`;

  async function run() {
    const mark = async ({ hid }: { hid: string }) => {
      const item = await api.request("get", "/api/v1/items/{hid}", { path: { hid } });
      return api.request("patch", "/api/v1/items/{hid}", {
        path: { hid },
        body: { row_version: item.row_version, do_not_renew: leave ? true : null },
      });
    };
    const [only] = items.length === 1 ? items : [];
    const result = await action.run(async () => {
      if (only) each.answers.set(only, await mark({ hid: only }));
      else
        await sendEach(
          items.map((hid) => ({ hid })),
          each,
          mark,
        );
    });
    const done = each.answers.size;
    if (result.ok) {
      onDone(done > 0 ? doneText(done) : "", missedText(each, namedBy(coverages)));
      return;
    }
    setStopped({
      done: done > 0 ? `${plural(done, "item was", "items were")} done` : "",
      missed: missedText(each, namedBy(coverages)),
    });
  }

  return (
    <section className="panel t-panel" aria-labelledby="mark-renewal" data-testid="mark-renewal">
      <h3 id="mark-renewal">
        {leave
          ? `Leave ${plural(count, "item")} out of the renewal`
          : `Renew ${plural(count, "item")} after all`}
      </h3>
      <p className="warning t-message t-warning" data-testid="mark-renewal-note">
        {leave
          ? "Not to be renewed is a mark on the item, not on this contract. It holds for every contract that covers the item, until someone removes it."
          : "This removes the mark Not to be renewed from the item, for every contract that covers it. Each then has what its model says."}
      </p>
      <ul className="plain-list">
        {coverages
          .filter(
            (coverage, place) =>
              coverages.findIndex((other) => other.item_hid === coverage.item_hid) === place,
          )
          .map((coverage) => (
            <li key={coverage.item_hid}>{itemName(coverage.item)}</li>
          ))}
      </ul>
      <Problem error={action.error} />
      {action.error && <BeforeRefusal {...stopped} />}
      <p className="actions">
        <button type="button" className="t-primary" disabled={action.busy} onClick={run}>
          {leave
            ? `Mark ${plural(count, "item")} not to be renewed`
            : `Take the mark off ${plural(count, "item")}`}
        </button>
        <button
          type="button"
          disabled={action.busy}
          onClick={() => {
            // Some may have been done before a refusal: the counts are read again.
            const done = each.answers.size;
            if (done + each.missed.size > 0) {
              onDone(done > 0 ? doneText(done) : "", missedText(each, namedBy(coverages)));
            } else onClose();
          }}
        >
          Cancel
        </button>
      </p>
    </section>
  );
}

interface AddCoverageProps {
  contract: Contract;
  onCancel: () => void;
  onAdded: (count: number) => void;
}

/** Put several items under the contract at once: found one by one, sent together. */
function AddCoverage({ contract, onCancel, onAdded }: AddCoverageProps) {
  const [pending, setPending] = useState<Array<{ hid: string; name: string }>>([]);
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const action = useAction();
  const [early, refuseEarly] = useEarlyEnd(ends, contract);
  const refused = { ...fieldErrors(action.error, ["starts_on", "ends_on"]).shown, ...early };
  const [form, refusedNow] = useShownRefusal();
  // The server names an item it refuses by its place in the request.
  const labels: Record<string, string> = { items: "The items" };
  for (const [place, item] of pending.entries()) {
    labels[`items.${place}.item_hid`] = item.name;
    labels[`items.${place}`] = item.name;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (refuseEarly()) {
      refusedNow();
      return;
    }
    const result = await action.run(() =>
      api.request("post", "/api/v1/contracts/{hid}/coverage", {
        path: { hid: contract.hid },
        body: coverBody(
          pending.map((item) => item.hid),
          starts,
          ends,
        ),
      }),
    );
    if (result.ok) onAdded(result.value.length);
    else refusedNow();
  }

  return (
    <section className="panel t-panel" aria-labelledby="add-coverage" data-testid="add-coverage">
      <h3 id="add-coverage">Add items to {contractLabel(contract)}</h3>
      <p className="hint">
        Find each item and add it to the list. One request then covers all of them, or none. To
        cover many items at once, use the item grid: select the rows, or all that match a filter,
        then press Cover with a contract.
      </p>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem error={action.error} shown={["starts_on", "ends_on"]} labels={labels} />
        <ItemPicker
          label="Add an item"
          taken={pending.map((item) => item.hid)}
          disabled={action.busy}
          onPick={(item) => setPending((was) => [...was, { hid: item.hid, name: itemName(item) }])}
        />
        {pending.length > 0 ? (
          <ul className="plain-list" data-testid="coverage-pending">
            {pending.map((item) => (
              <li key={item.hid}>
                {item.name}{" "}
                <button
                  type="button"
                  disabled={action.busy}
                  aria-label={`Remove ${item.name} from the list`}
                  onClick={() => setPending((was) => was.filter((one) => one.hid !== item.hid))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No item on the list yet.</p>
        )}
        <div className="fields">
          <Dates
            starts={starts}
            ends={ends}
            onStarts={setStarts}
            onEnds={setEnds}
            errors={refused}
            disabled={action.busy}
          />
        </div>
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || pending.length === 0}
          >
            Cover {plural(pending.length, "item")}
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={pending.length > 0 || starts !== "" || ends !== ""}
            saving={action.busy}
          />
        </p>
      </form>
    </section>
  );
}
