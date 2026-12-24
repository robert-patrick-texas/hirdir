// What was changed on one record, as its page lists it at its end (P-399, P-402): each event of
// the audit trail with who, when, what was and what is.

import { type ReactNode, useState } from "react";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { formatValue, plural } from "../lib/format";
import { useLoad } from "../lib/hooks";
import { allows } from "../lib/roles";
import { HISTORY_SORT } from "../lib/tableSorts";
import { useServerSort } from "../lib/useServerSort";
import { LOADING } from "../lib/words";
import { Actor } from "./Actor";
import { Pager } from "./Pager";
import { Part, unreadText } from "./Part";
import { Problem } from "./Problem";
import { SortTh } from "./SortTh";
import { Time } from "./Time";
import { UnderWay } from "./UnderWay";

const HISTORY_PAGE = 50;

interface HistoryProps {
  /** An item has a history of its own to read; a circuit's is read from the audit trail. */
  of: "item" | "circuit";
  hid: string;
  /** The version of the record: the history is read again after every change. */
  version: number;
  /** What is said above the table. */
  children?: ReactNode;
}

/** Every change made to a record, newest first until a header is clicked. */
export function History({ of, hid, version, children }: HistoryProps) {
  const { user } = useAuth();
  // 0.9.8: the user who made a change opens the user's page, for an Admin (P-240).
  const admin = allows(user.role, "admin");
  const [offset, setOffset] = useState(0);
  // The server sorts the events, over the whole history, each with its rows kept
  // together: another order starts at its first page.
  const sort = useServerSort<Schemas["AuditEventOut"]>({
    fields: HISTORY_SORT,
    onChange: () => setOffset(0),
  });
  const history = sort.held(
    useLoad(`history ${of} ${hid} ${version} ${offset} ${sort.param ?? ""}`, (signal) => {
      // The contract has the sort as a list: this is a list of the one.
      const query = { limit: HISTORY_PAGE, offset, ...sort.query };
      return of === "item"
        ? api.request("get", "/api/v1/items/{hid}/history", { path: { hid }, query, signal })
        : api.request("get", "/api/v1/audit-events", {
            query: { ...query, record_type: of, record_hid: hid },
            signal,
          });
    }),
  );
  const events = history.data?.items ?? [];
  const holdsAll = history.data !== undefined && history.data.total <= events.length;

  return (
    <Part
      id="history"
      title="History"
      unread={unreadText(history)}
      value={history.data && plural(history.data.total, "event")}
    >
      {children}
      <Problem error={history.error} />
      {history.loading && !history.data && <UnderWay words={LOADING} />}
      {history.data && (
        <>
          <div className="scroll">
            <table className="history">
              <caption className="visually-hidden">
                Changes to this {of}, newest first until a header is pressed
              </caption>
              <thead>
                <tr>
                  <SortTh sort={sort.header("at", holdsAll)} column="at">
                    When
                  </SortTh>
                  <SortTh sort={sort.header("actor_name", holdsAll)} column="actor_name">
                    Who
                  </SortTh>
                  <SortTh sort={sort.header("action", holdsAll)} column="action">
                    Action
                  </SortTh>
                  <th scope="col">Field</th>
                  <th scope="col">Was</th>
                  <th scope="col">Is</th>
                </tr>
              </thead>
              {sort.arrange(events, holdsAll).map((event) => {
                const changes = event.changes.length > 0 ? event.changes : [{}];
                return (
                  <tbody key={event.hid} data-action={event.action}>
                    {changes.map((change, place) => {
                      const field = typeof change.field === "string" ? change.field : "";
                      return (
                        <tr key={`${event.hid} ${field || place}`}>
                          {place === 0 && (
                            <>
                              <td className="nowrap" rowSpan={changes.length}>
                                <Time at={event.at} />
                              </td>
                              <td rowSpan={changes.length}>
                                {/* 0.9.17: an agent's change, for its person (P-316). */}
                                {event.actor_name ? (
                                  <Actor event={event} admin={admin} />
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td rowSpan={changes.length}>{event.action}</td>
                            </>
                          )}
                          <td>{field}</td>
                          <td>{field && formatValue(change.old)}</td>
                          <td>{field && formatValue(change.new)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
              {events.length === 0 && (
                <tbody>
                  <tr>
                    <td colSpan={6} className="muted">
                      No changes on record.
                    </td>
                  </tr>
                </tbody>
              )}
            </table>
          </div>
          <Pager
            total={history.data.total}
            limit={HISTORY_PAGE}
            offset={offset}
            noun="events"
            onChange={setOffset}
          />
        </>
      )}
    </Part>
  );
}
