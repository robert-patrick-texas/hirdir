// 0.9.20: the device groups ticked in their list are registered with external systems, or
// leave them, at once (P-349): the systems are ticked, and one of two buttons pressed. It
// acts on the rows ticked as the button is pressed, and names them. Each group goes by
// itself: one that a system takes not is named with why, and the others are done. A list has
// no preview of it, as it has none of Retire; Leave asks first where a system has a group.

import { useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { listed, plural } from "../lib/format";
import { useAction } from "../lib/hooks";
import { useSystems } from "../lib/lists";
import { NOTICE } from "../lib/notice";
import { fieldErrors } from "../lib/problems";
import {
  askedToLetGo,
  type ForMany,
  namesText,
  registeredLines,
  type TickedGroup,
} from "../lib/registerGroups";
import { MOST_AT_ONCE } from "../lib/removal";
import { takers } from "../lib/systems";
import { LOADING } from "../lib/words";
import { AskFirst } from "./AskFirst";
import { CheckGroupField } from "./Field";
import { Problem } from "./Problem";
import { useOpenedIntoView } from "./RecordForm";
import { UnderWay } from "./UnderWay";

interface RegisterGroupsProps {
  /** The groups ticked now, with what the list read of each: they may change meanwhile. */
  rows: readonly TickedGroup[];
  /** The person is done with it, whatever was changed: the list is read again. */
  onDone: () => void;
}

/** What the last press did. */
interface Outcome {
  lines: string[];
  answer: Schemas["GroupsRegistered"];
}

const SENT = ["register_with", "unregister_from"];

/** What is said where more groups are ticked than one request takes. */
export function tooManyGroups(ticked: number): string | null {
  return ticked <= MOST_AT_ONCE
    ? null
    : `External systems takes at most ${MOST_AT_ONCE.toLocaleString("en-US")} groups at a time: select fewer first.`;
}

export function RegisterGroups({ rows, onDone }: RegisterGroupsProps) {
  const systems = useSystems();
  if (systems.data) return <Panel rows={rows} onDone={onDone} systems={systems.data} />;
  return (
    <section className="panel t-panel" data-testid="register-groups">
      <Problem error={systems.error} />
      {!systems.error && <UnderWay words={LOADING} />}
      <p className="actions">
        <button type="button" onClick={onDone}>
          Close
        </button>
      </p>
    </section>
  );
}

interface PanelProps extends RegisterGroupsProps {
  systems: readonly Schemas["ExternalSystemOut"][];
}

function Panel({ rows, onDone, systems }: PanelProps) {
  const { register, leave } = takers(systems);
  const [ticked, setTicked] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [asking, setAsking] = useState(false);
  // The groups registered here, which the list has not read again.
  const [since, setSince] = useState<ReadonlySet<string>>(new Set());
  const action = useAction();
  const refused = Object.values(fieldErrors(action.error, SENT).shown).join(" ");
  const section = useRef<HTMLElement>(null);
  // Opened by a press, it comes into the window with the keyboard in it (P-190).
  useOpenedIntoView(section);
  const chosen = leave.filter((option) => ticked.includes(option.value));
  // A system that is retired, or a draft, takes nothing: it is only left.
  const takes = chosen.filter((option) => register.some((one) => one.value === option.value));
  const tooMany = tooManyGroups(rows.length);
  const ready = rows.length > 0 && tooMany === null;
  const has = askedToLetGo(rows, chosen, since);

  async function send(what: ForMany) {
    const asked = what === "register" ? takes : chosen;
    if (action.busy || asked.length === 0) return;
    setOutcome(null);
    const hids = asked.map((option) => option.value);
    const result = await action.run(() =>
      api.request("post", "/api/v1/device-groups/registrations", {
        body: {
          groups: rows.map(({ hid }) => ({ hid })),
          ...(what === "register" ? { register_with: hids } : { unregister_from: hids }),
        },
      }),
    );
    if (!result.ok) return;
    setOutcome({ lines: registeredLines(what, asked, result.value), answer: result.value });
    if (what === "register") {
      setSince((was) => new Set([...was, ...result.value.changed.map((one) => one.hid)]));
    }
  }

  return (
    <section
      className="panel t-panel"
      aria-labelledby="register-groups"
      data-testid="register-groups"
      ref={section}
    >
      <h2 id="register-groups">External systems of {plural(rows.length, "group")}</h2>
      <p data-testid="register-groups-names" className={rows.length === 0 ? "muted" : undefined}>
        {rows.length === 0
          ? "No group selected. Select groups in the list below."
          : `${namesText(rows.map((row) => row.name))}.`}
      </p>
      {tooMany && <p className="hint">{tooMany}</p>}
      <Problem error={action.error} shown={SENT} />
      <div className="live" role="status" aria-live="polite">
        {outcome && <Answer {...outcome} />}
      </div>
      <form onSubmit={(event) => event.preventDefault()} className="stack" noValidate>
        <CheckGroupField
          label="Systems"
          name="systems"
          options={leave}
          value={ticked}
          onChange={setTicked}
          error={refused || undefined}
          empty="No external system has the integration Registered. Set it on the page of a system."
          hint="Register with asks each selected system to take the groups. Leave removes the groups from it: their registrations stay, with the status Removed."
        />
        <p className="actions">
          <button
            type="button"
            className="t-primary"
            disabled={!ready || takes.length === 0}
            onClick={() => send("register")}
          >
            Register with
          </button>
          <button
            type="button"
            disabled={!ready || chosen.length === 0}
            onClick={() => (has.length > 0 ? setAsking(true) : send("leave"))}
          >
            Leave
          </button>
          <button type="button" onClick={onDone}>
            Close
          </button>
        </p>
      </form>
      {asking && (
        <AskFirst
          title={`${plural(rows.length, "group")} ${rows.length === 1 ? "leaves" : "leave"} ${listed(chosen.map((one) => one.label))}?`}
          confirmLabel="Leave"
          onConfirm={() => {
            setAsking(false);
            send("leave");
          }}
          onCancel={() => setAsking(false)}
        >
          {has.map(({ system, groups }) => (
            <p key={system}>
              {system} has {namesText(groups)}. At its next exchange, it is asked to let go of{" "}
              {groups.length === 1 ? "it" : "them"}, and keeps its history.
            </p>
          ))}
          <p>Each registration stays on record, with the status Removed.</p>
        </AskFirst>
      )}
    </section>
  );
}

/** What was done with the groups: which changed, and each that was refused with why. */
function Answer({ lines, answer }: Outcome) {
  const { refused, missing } = answer;
  return (
    <div
      className={refused.length + missing.length > 0 ? NOTICE.info : NOTICE.ok}
      data-testid="register-groups-outcome"
    >
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {refused.length > 0 && (
        <>
          <p>{plural(refused.length, "group was refused", "groups were refused")}:</p>
          <ul>
            {refused.map((one) => (
              <li key={one.hid}>
                <Link to={`/groups/${encodeURIComponent(one.hid)}`}>{one.label}</Link>: {one.detail}
                .
              </li>
            ))}
          </ul>
        </>
      )}
      {missing.length > 0 && (
        <p>{plural(missing.length, "group is", "groups are")} not there any more.</p>
      )}
    </div>
  );
}
