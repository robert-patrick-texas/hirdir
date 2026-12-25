// Health on a page: a mark in its colour with its word, never the colour alone, and the
// reasons the server gave. And the form that says what is seen of an item or of a group:
// set it, state it again with the present moment, or clear it.

import { useRef } from "react";
import { Link } from "react-router";
import type { ApiError } from "../api";
import { plural } from "../lib/format";
import {
  type Health,
  type HealthCount,
  healthCounts,
  healthLabel,
  healthTone,
  OBSERVED_CHOICES,
  type ObservationPatch,
  observationPatch,
  observedLabel,
  observedWhen,
} from "../lib/health";
import { useHeld, useTaken } from "../lib/hooks";
import { keepKeyboardAt } from "../lib/keyboard";
import { optionLabel } from "../lib/options";
import { withNote } from "../lib/patch";
import { countText } from "../lib/summary";
import { CloseButton, Unsaved } from "./Closing";
import { SelectField } from "./Field";
import { Problem } from "./Problem";
import { ChangedMeanwhile } from "./RecordForm";
import { Time } from "./Time";

/**
 * A health as a mark in its colour, green, orange, red or grey, with its word beside it:
 * the word is what a screen reader says, and what is read by somebody who does not see
 * the colour.
 */
export function HealthMark({ value, testId }: { value: string; testId?: string }) {
  return (
    <span className={`health health-${healthTone(value)}`} data-health={value} data-testid={testId}>
      <span className="health-dot" aria-hidden="true" />
      {healthLabel(value)}
    </span>
  );
}

/** A health with its reasons written out beneath it, as a record's own page shows it. */
export function HealthWithReasons({ health, testId }: { health: Health; testId?: string }) {
  return (
    <div data-testid={testId} data-health={health.value}>
      <HealthMark value={health.value} />
      {health.reasons.length > 0 && (
        <ul className="plain-list health-reasons">
          {health.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The components of each health, each count beside the mark of its health. With `href`,
 * a count is a link to the items it counts, where there is a list that holds exactly
 * them (P-195); a count of none is no link.
 */
export function HealthCounts({
  counts,
  href,
}: {
  counts: HealthCount;
  href?: (health: string) => string | null;
}) {
  return (
    <dl className="totals health-counts" data-testid="totals-by-health">
      {healthCounts(counts).map((health) => {
        const to = health.count > 0 && href ? href(health.value) : null;
        return (
          <div key={health.value} data-health={health.value}>
            <dt>
              <HealthMark value={health.value} />
            </dt>
            <dd data-testid={`total-health-${health.value}`}>
              {to === null ? (
                countText(health.count)
              ) : (
                <Link
                  to={to}
                  aria-label={`${plural(health.count, "component")}, ${healthLabel(health.value).toLowerCase()}`}
                >
                  {countText(health.count)}
                </Link>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** What is seen, in words: the status, who saw it when that is a person, and the moment. */
export function ObservedText({
  status,
  at,
}: {
  status: string | null | undefined;
  at: string | null | undefined;
}) {
  if (!status) return <span className="muted">Nobody has looked</span>;
  return (
    <>
      {observedLabel(status)}
      {status === "present" && (
        <span className="muted"> · a person saw it, in place and in order</span>
      )}
      <span className="muted"> · {observedWhen(status)} </span>
      <Time at={at} />
    </>
  );
}

interface ObservationProps {
  /** What it is that is seen, in a sentence: "this item", the name of a group. */
  whose: string;
  status: string | null;
  busy: boolean;
  error: ApiError | null;
  /** Send the change. The page reads the record again when it was taken, and answers so. */
  onChange: (patch: ObservationPatch, done: string) => Promise<boolean>;
  onReload: () => void;
}

/**
 * Say what is seen: choose a status and record it, state the one on record again with
 * the present moment, or clear it. `present` is what a person saw of something that is
 * never on the network, and the form says so. 0.9.25: the status chosen follows the record
 * read again until it is changed here, so that it says what is seen after a save, and Reload
 * drops it (P-374 (1)). A button pressed by the keyboard leaves it at the buttons' foot.
 */
export function Observation({ whose, status, busy, error, onChange, onReload }: ObservationProps) {
  // 0.9.27: kept over another's change, it says so (P-384).
  const [chosen, setChosen, undoChosen, meanwhile] = useHeld(
    status ?? "",
    optionLabel(OBSERVED_CHOICES, status),
  );
  const [taken, take] = useTaken(status ?? "");
  const set = observationPatch("set", chosen);
  const again = observationPatch("again", status);
  const foot = useRef<HTMLParagraphElement>(null);

  /**
   * Send a change. Once it is taken, the status held is the one sent, which the record now
   * has: a status chosen and not recorded goes with Seen now and Clear, and the field does
   * not show the old status while the page reads the record again (P-384).
   */
  async function send(patch: ObservationPatch, done: string) {
    keepKeyboardAt(foot.current);
    if (!(await onChange(patch, done))) return;
    const now = patch.observed_status ?? "";
    setChosen(now);
    take(now);
  }

  return (
    <form
      className="stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (set) send(set, `Observed status of ${whose} recorded.`);
      }}
    >
      <Problem
        error={error}
        shown={["observed_status"]}
        onReload={() => {
          undoChosen();
          onReload();
        }}
      />
      <ChangedMeanwhile told={[["Observed status", meanwhile]]} />
      <div className="inline">
        <SelectField
          label="Observed status"
          name="observed_status"
          value={chosen}
          onChange={setChosen}
          disabled={busy}
          hint={withNote(
            meanwhile,
            "Online, Degraded and Unreachable are seen on the network. Present is for a thing never on the network: a fibre tester, a power unit with no management connection, a spare on a shelf. A person saw it in place and in order. The time says when they last checked.",
          )}
        >
          <option value="">Choose what is seen</option>
          {OBSERVED_CHOICES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      </div>
      <p className="actions" ref={foot} tabIndex={-1}>
        <button type="submit" className="t-primary" disabled={busy || !set || chosen === status}>
          Record what is seen
        </button>
        {again && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              // Read as the button is pressed: the moment is this one.
              const now = observationPatch("again", status);
              if (now) send(now, `${observedLabel(status)} was seen again, now.`);
            }}
          >
            Seen now
          </button>
        )}
        {status && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const clear = observationPatch("clear", status);
              if (clear) send(clear, `Observed status of ${whose} cleared.`);
            }}
          >
            Clear what is seen
          </button>
        )}
        <CloseButton />
        <Unsaved holds={chosen !== taken} saving={busy} />
      </p>
    </form>
  );
}
