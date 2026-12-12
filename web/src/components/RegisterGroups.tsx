// 0.9.20: the device groups ticked in their list are registered with external systems, or
// leave them, at once (P-349): the systems are ticked, and one of two buttons pressed. Each
// group goes by itself: one that a system takes not is named with why, and the others are
// done. A list has no preview of it, as it has none of Retire.

import { useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { plural } from "../lib/format";
import type { DeviceGroup } from "../lib/groups";
import { useAction } from "../lib/hooks";
import { useSystems } from "../lib/lists";
import { fieldErrors } from "../lib/problems";
import { type ForMany, forManyText, takers } from "../lib/systems";
import { CheckGroupField } from "./Field";
import { Problem } from "./Problem";
import { useOpenedIntoView } from "./RecordForm";

interface RegisterGroupsProps {
  /** The groups ticked, with what the list read of each. */
  rows: readonly Pick<DeviceGroup, "hid" | "name">[];
  /** The person is done with it, whatever was changed: the list is read again. */
  onDone: () => void;
}

/** What the last press did. */
interface Outcome {
  text: string;
  answer: Schemas["GroupsRegistered"];
}

const SENT = ["register_with", "unregister_from"];

export function RegisterGroups({ rows, onDone }: RegisterGroupsProps) {
  const systems = useSystems();
  if (systems.data) return <Panel rows={rows} onDone={onDone} systems={systems.data} />;
  return (
    <section className="panel" data-testid="register-groups">
      <Problem error={systems.error} />
      {!systems.error && (
        <p role="status" className="muted loading-late">
          Loading…
        </p>
      )}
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
  const action = useAction();
  const refused = Object.values(fieldErrors(action.error, SENT).shown).join(" ");
  const section = useRef<HTMLElement>(null);
  // Opened by a press, it comes into the window with the keyboard in it (P-190).
  useOpenedIntoView(section);
  const chosen = leave.filter((option) => ticked.includes(option.value));
  // A system that is retired, or a draft, takes nothing: it is only left.
  const takes = chosen.filter((option) => register.some((one) => one.value === option.value));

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
    const names = asked.map((option) => option.label);
    setOutcome({ text: forManyText(what, names, result.value), answer: result.value });
  }

  return (
    <section
      className="panel"
      aria-labelledby="register-groups"
      data-testid="register-groups"
      ref={section}
    >
      <h2 id="register-groups">External systems of {plural(rows.length, "group")}</h2>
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
          empty="No external system has the integration Registered. It is set on the page of a system."
          hint="Register with asks each system ticked to take the groups. Leave takes the groups out of it: their registrations stay on record, with the status Removed."
        />
        <p className="actions">
          <button
            type="button"
            className="primary"
            disabled={takes.length === 0}
            onClick={() => send("register")}
          >
            Register with
          </button>
          <button type="button" disabled={chosen.length === 0} onClick={() => send("leave")}>
            Leave
          </button>
          <button type="button" onClick={onDone}>
            Close
          </button>
        </p>
      </form>
    </section>
  );
}

/** What was done with the groups: how many changed, and each that was refused with why. */
function Answer({ text, answer }: Outcome) {
  const { refused, missing } = answer;
  return (
    <div
      className={`alert ${refused.length + missing.length > 0 ? "alert-info" : "alert-ok"}`}
      data-testid="register-groups-outcome"
    >
      <p>{text}</p>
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
