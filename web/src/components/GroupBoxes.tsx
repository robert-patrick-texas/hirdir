// 0.9.13: the groups of a user, on the user's page (P-282). A box to each group there
// is, with the roles the group grants; ticking it puts the user in the group at once,
// and unticking takes the user out, each by its own request, as the page of the group
// does. A refusal is said beside the box, which goes back to what the server holds. A
// box pressed again while its request is out sends nothing more, and says so (0.9.33, P-397). A
// group deleted since the page was read is said so, by its name, and its box taken away.

import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { noRoleWords } from "../lib/accounts";
import { useAction, useLoad } from "../lib/hooks";
import { goneGroups, goneWords, groupGrants } from "../lib/onboarding";
import { ALREADY_REMOVED, LOADING, removeFrom } from "../lib/words";
import { AskFirst } from "./AskFirst";
import { Problem } from "./Problem";
import { UnderWay } from "./UnderWay";

type Group = Schemas["GroupOut"];
type User = Schemas["UserOut"];

interface GroupBoxesProps {
  user: User;
  /** A membership changed: the page reads the user again, its role and its groups. */
  onChanged: () => void;
}

export function GroupBoxes({ user, onChanged }: GroupBoxesProps) {
  const groups = useLoad("user-groups", (signal) =>
    api.request("get", "/api/v1/user-groups", { signal }),
  );
  // What the server holds, as the user was read and as each change since has made it.
  const [member, setMember] = useState<ReadonlySet<string>>(
    () => new Set(user.groups.map((group) => group.hid)),
  );
  const id = useId();
  // 0.9.13: the groups deleted since the page was read, by name.
  const [gone, setGone] = useState<readonly string[]>([]);

  /**
   * A change was refused as of a group that is not there: where the group was deleted,
   * the list is read again, without its box, and the page says so by the group's name.
   * Where the group is there, someone else took the user out of it already: the box goes
   * empty, as was asked (P-397).
   */
  async function missing(group: Group, wanted: boolean) {
    try {
      const now = await api.request("get", "/api/v1/user-groups", {});
      const names = goneGroups(groups.data ?? [], now, [group.hid]);
      if (names.length === 0) {
        if (!wanted) changed(group, false);
        return;
      }
      setGone((was) => [...was.filter((name) => !names.includes(name)), ...names]);
      groups.reload();
    } catch {
      // Not read: the refusal beside the box says what there is to say.
    }
  }

  function changed(group: Group, now: boolean) {
    setMember((was) => {
      const next = new Set(was);
      if (now) next.add(group.hid);
      else next.delete(group.hid);
      return next;
    });
    onChanged();
  }

  return (
    <section aria-labelledby={`${id}-groups`}>
      <h2 id={`${id}-groups`}>Groups</h2>
      <Problem error={groups.error} />
      {!groups.data && !groups.error && <UnderWay words={LOADING} />}
      {groups.data && (
        <fieldset
          className="field check-group group-boxes"
          data-testid="user-groups"
          aria-describedby={`${id}-hint`}
        >
          <legend>The groups {user.username} is in</legend>
          <div className="live" role="status">
            {gone.length > 0 && (
              <p className="field-error" data-testid="groups-gone">
                {goneWords(gone)}
              </p>
            )}
          </div>
          <p className="hint" id={`${id}-hint`}>
            Each box adds {user.username} to its group, or removes them, at once. A member holds the
            roles the group grants.
          </p>
          {groups.data.length === 0 && (
            <p className="muted">
              No groups. Make one under <Link to="/admin/groups">Groups</Link>.
            </p>
          )}
          {groups.data.map((group) => (
            <GroupBox
              key={group.hid}
              user={user}
              group={group}
              member={member.has(group.hid)}
              onChanged={changed}
              onMissing={(missed, wanted) => void missing(missed, wanted)}
            />
          ))}
        </fieldset>
      )}
    </section>
  );
}

interface GroupBoxProps {
  user: User;
  group: Group;
  member: boolean;
  onChanged: (group: Group, member: boolean) => void;
  /** A change was refused as of a group, a user or a membership that is not there. */
  onMissing: (group: Group, wanted: boolean) => void;
}

function GroupBox({ user, group, member, onChanged, onMissing }: GroupBoxProps) {
  const id = useId();
  const action = useAction();
  // What was asked for while its request is out; null when none is.
  const [wanted, setWanted] = useState<boolean | null>(null);
  // Held at once, before the page has drawn the box as busy: a second press sends nothing.
  const out = useRef(false);
  const shown = wanted ?? member;
  // 0.9.17: a box that takes the last role from the account asks first, saying so, from
  // the roles it holds and where they come from (P-314 (4)); any other changes at once.
  const leaves = member ? noRoleWords([user], { kind: "leave", groupHid: group.hid }) : null;
  const [asking, setAsking] = useState(false);

  async function toggle(next: boolean, asked = false) {
    if (out.current) {
      action.holdBack(false);
      return;
    }
    if (!next && leaves !== null && !asked) {
      setAsking(true);
      return;
    }
    out.current = true;
    setWanted(next);
    const path = { hid: group.hid, user_hid: user.hid };
    const result = await action.run(() =>
      next
        ? api.request("put", "/api/v1/user-groups/{hid}/members/{user_hid}", { path })
        : api.request("delete", "/api/v1/user-groups/{hid}/members/{user_hid}", { path }),
    );
    out.current = false;
    setWanted(null);
    if (result.ok) onChanged(group, next);
    // Not there: the group may have been deleted since the page was read.
    else if (result.error.status === 404) onMissing(group, next);
  }

  // Someone else took the user out already: what was asked for is so (P-397).
  const already = action.error?.status === 404 && action.error.removal && !member;
  // 0.9.33: while its change is out, all there is to say is of a press that was not sent (P-397).
  const early = wanted === null ? null : action.error;
  const refused = action.error && !action.error.aborted && !already && !early;
  const refusal = refused ? action.error?.message : "";
  return (
    <div className="choice group-box" data-group={group.name} aria-busy={wanted !== null}>
      <input
        id={id}
        type="checkbox"
        name="group_hids"
        value={group.hid}
        checked={shown}
        aria-invalid={refusal ? true : undefined}
        aria-describedby={`${id}-grants${refusal ? ` ${id}-error` : ""}`}
        onChange={(event) => {
          void toggle(event.target.checked);
        }}
      />
      <label htmlFor={id}>{group.name}</label>
      <span className="muted" id={`${id}-grants`}>
        {groupGrants(group.roles)}
      </span>
      {wanted !== null && <UnderWay words={wanted ? " Adding…" : " Removing…"} inline />}
      {already && <span className="muted">{ALREADY_REMOVED}</span>}
      <Problem error={early} />
      {refusal && (
        <p className="field-error" id={`${id}-error`}>
          {member
            ? `Not removed from ${group.name}: ${refusal}`
            : `Not added to ${group.name}: ${refusal}`}
        </p>
      )}
      {asking && leaves && (
        <AskFirst
          title={removeFrom(user.username, group.name)}
          confirmLabel="Remove"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void toggle(false, true);
          }}
        >
          <p>{`The roles ${group.name} grants are all that ${user.username} holds.`}</p>
          <p data-testid="no-role-left">
            <strong>{leaves}</strong>
          </p>
        </AskFirst>
      )}
    </div>
  );
}
