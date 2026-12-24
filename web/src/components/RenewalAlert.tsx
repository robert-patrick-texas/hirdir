// The renewal alert: a banner of one line under the header of every page (P-398), after
// signing in, while the server says to show it. It says how many contracts have lapsed, have
// a renewal pending, of which overdue, and end within the warning period, each leading to its
// list of the worklist, and beside them how many agreements are on the same lists. It is
// shown while the server says so, which is once a day to each person: dismissed, it is not
// shown again that day, and what was dismissed is kept on the server, so another browser does
// not show it again. A View-only person is never
// shown it, and is not asked for it.

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { toApiError, useReloadOn, useReloadOnReturn } from "../lib/hooks";
import { sentence } from "../lib/problems";
import {
  AGREEMENTS_PATH,
  type RenewalAlert as Alert,
  alertLines,
  alertShown,
  asksForAlert,
  freshText,
  renewalsPath,
} from "../lib/renewals";

export function RenewalAlert({
  content,
}: {
  /** The content of the page, which takes the keyboard once the alert is dismissed. */
  content: RefObject<HTMLElement | null>;
}) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const asks = asksForAlert(user.role);
  const [alert, setAlert] = useState<Alert | undefined>(undefined);
  // Dismissed: hidden at once, until the server answers again whether to show it.
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Why the server did not take a Dismiss, until the next press or the next answer.
  const [refused, setRefused] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const reading = useRef<AbortController | null>(null);

  const read = useCallback(() => {
    reading.current?.abort();
    if (!asks) {
      setAlert(undefined);
      return;
    }
    const controller = new AbortController();
    reading.current = controller;
    api.request("get", "/api/v1/renewals/alert", { signal: controller.signal }).then(
      (answer) => {
        if (controller.signal.aborted) return;
        setAlert(answer);
        setDismissed(false);
        setRefused("");
      },
      () => {
        // The alert is no part of the page: one that cannot be read is not shown.
      },
    );
  }, [asks]);

  // Read after signing in, and again on every page: an answer that nothing could have
  // changed is given again by the server as it was kept.
  useEffect(() => {
    read();
    return () => reading.current?.abort();
  }, [read]);
  useReloadOn(pathname, read);

  // And again when the person comes back to the tab.
  useReloadOnReturn(read, asks);

  if (!alert || !alertShown(alert, user.role) || dismissed) return null;
  const lines = alertLines(alert);
  if (lines.length === 0) return null;
  const shown = alert;

  // The button is never disabled, which would take the keyboard from it: a press made while
  // the last one is under way is not sent.
  async function dismiss() {
    if (busy) return;
    setBusy(true);
    setRefused("");
    try {
      await api.request("post", "/api/v1/renewals/alert/seen", {
        body: { version: shown.version },
      });
      if (document.activeElement === button.current) {
        content.current?.focus({ preventScroll: true });
      }
      setDismissed(true);
      read();
    } catch (failure) {
      // Not kept: the banner stays as it was, to be dismissed again, and says why.
      const why = sentence(toApiError(failure).message);
      setRefused(`Not dismissed: ${why.charAt(0).toLowerCase()}${why.slice(1)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="renewal-alert t-message t-warning"
      aria-label="Renewals to act on"
      data-testid="renewal-alert"
      data-version={shown.version}
    >
      <p className="renewal-alert-lead">
        <strong>Renewals</strong>{" "}
        <span className="muted">
          <span className="visually-hidden">as of </span>
          {shown.as_of}
        </span>
      </p>
      <ul className="renewal-alert-counts">
        {lines.map((line) => (
          <li
            key={line.section}
            data-section={line.section}
            data-count={line.count}
            data-new={line.fresh}
          >
            {line.text && (
              <Link to={renewalsPath({ section: line.section })} aria-label={line.text}>
                {line.brief}
              </Link>
            )}
            {line.overdue && (
              <>
                {", "}
                <Link
                  to={renewalsPath({ section: "overdue" })}
                  aria-label={line.overdue.text}
                  data-section="overdue"
                  data-count={line.overdue.count}
                >
                  {line.overdue.brief}
                </Link>
              </>
            )}
            {line.fresh > 0 && (
              <span className="badge t-badge t-attention" data-mark="new">
                {freshText(line.fresh)}
              </span>
            )}
            {line.agreements && (
              <>
                {line.text ? ", " : ""}
                <Link
                  to={AGREEMENTS_PATH}
                  aria-label={line.agreements.text}
                  data-agreements={line.agreements.count}
                  data-testid={`alert-agreements-${line.section}`}
                >
                  {line.agreements.brief}
                </Link>
              </>
            )}
            {/* A screen reader hears it in the sentence of each count. */}
            <span aria-hidden="true"> {line.state}</span>
          </li>
        ))}
      </ul>
      {/* Dismissed, it is not shown again that day: the button says so. */}
      <button type="button" ref={button} onClick={dismiss} aria-disabled={busy}>
        Dismiss for today
      </button>
      {refused && (
        <p className="renewal-alert-refused field-error t-message t-error" role="alert">
          {refused}
        </p>
      )}
    </section>
  );
}
