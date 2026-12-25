import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { Unsaved } from "../components/Closing";
import { ConfirmButton } from "../components/ConfirmButton";
import { SelectField } from "../components/Field";
import { Notice, Problem } from "../components/Problem";
import { AdminNav } from "../components/Shell";
import { SortTh } from "../components/SortTh";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import { agentsOfGroupLead, noRoleWords } from "../lib/accounts";
import { actorLabel } from "../lib/audit";
import { useAction, useLoad, useRemoved, useTitle } from "../lib/hooks";
import { ROLES, roleLabel } from "../lib/roles";
import { dateValue } from "../lib/sort";
import { everyUser } from "../lib/users";
import { useSorting } from "../lib/useSorting";
import { LOADING } from "../lib/words";

type Grant = Schemas["GrantOut"];
type Target = "user" | "group";

/** Admin → Roles: who holds which role, granting one and taking one back. */
export function Roles() {
  useTitle("Roles");
  const auth = useAuth();
  const grants = useLoad("grants", (signal) =>
    api.request("get", "/api/v1/role-grants", { signal }),
  );
  // The accounts, each with the roles it holds and where they come from: whom a grant
  // revoked leaves with no role is said from them (P-314 (4)), and the form grants to one.
  const users = useLoad("users for grants", (signal) => everyUser(signal));
  const [done, setDone] = useState("");
  // A grant that someone else revoked already is said above the table, as done (P-397).
  const removed = useRemoved(readAgain);
  const revoke = useAction(undefined, undefined, removed.heard);
  const sorting = useSorting(grants.data, {
    role: (grant) => roleLabel(grant.role),
    granted_to: (grant) => grant.target_name,
    kind: (grant) => (grant.user_hid ? "User" : "Group"),
    since: (grant) => dateValue(grant.created_at),
  });

  function readAgain() {
    grants.reload();
    users.reload();
    // The reader's own role may be what changed.
    auth.refresh();
  }

  function changed(text: string) {
    setDone(text);
    readAgain();
  }

  async function revokeGrant(grant: Grant) {
    setDone("");
    const result = await revoke.run(() =>
      api.request("delete", "/api/v1/role-grants/{hid}", { path: { hid: grant.hid } }),
    );
    if (result.ok) {
      changed(`${roleLabel(grant.role)} revoked from ${grant.target_name}.`);
    }
  }

  return (
    <>
      <AdminNav />
      <h1>Roles</h1>
      <p>
        A role is granted to a user or to a group. A user holds the highest role granted to them or
        to any group they are in.
      </p>
      <Problem error={grants.error} />
      <Problem error={removed.error} />
      <Problem error={revoke.error} />
      <Notice text={done} />
      {grants.loading && !grants.data && <UnderWay words={LOADING} />}
      {grants.data && (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">Role grants</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="role">
                  Role
                </SortTh>
                <SortTh sort={sorting} column="granted_to">
                  Granted to
                </SortTh>
                <SortTh sort={sorting} column="kind">
                  Kind
                </SortTh>
                <SortTh sort={sorting} column="since">
                  Since
                </SortTh>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((grant) => {
                // Those who hold this grant: the user, or the members of the group.
                const holders = (users.data ?? []).filter((user) =>
                  user.grants.some((held) => held.hid === grant.hid),
                );
                const leaves = noRoleWords(holders, { kind: "revoke", grantHid: grant.hid });
                return (
                  <tr key={grant.hid}>
                    <th scope="row">{roleLabel(grant.role)}</th>
                    <td>
                      <TargetLink grant={grant} />
                    </td>
                    <td>{grant.user_hid ? "User" : "Group"}</td>
                    <td>
                      <Time at={grant.created_at} />
                    </td>
                    <td>
                      <ConfirmButton
                        label="Revoke"
                        title={`Revoke ${roleLabel(grant.role)} from ${grant.target_name}?`}
                        confirmLabel="Revoke role"
                        onConfirm={() => revokeGrant(grant)}
                        disabled={revoke.busy}
                      >
                        <p>
                          {grant.user_hid
                            ? `The user ${grant.target_name} loses this role at once, unless a group gives it to them.`
                            : `Every member of the group ${grant.target_name} loses this role at once, unless they hold it another way.`}
                        </p>
                        {/* 0.9.17: whom it leaves with no role, said first (P-314 (4)). */}
                        {leaves && (
                          <p data-testid="no-role-left">
                            <strong>{leaves}</strong>
                          </p>
                        )}
                      </ConfirmButton>
                    </td>
                  </tr>
                );
              })}
              {grants.data.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No role granted.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <Problem error={users.error} />
      <GrantForm
        users={users.data ?? null}
        onGranted={(grant) => changed(`${roleLabel(grant.role)} granted to ${grant.target_name}.`)}
      />
    </>
  );
}

function TargetLink({ grant }: { grant: Grant }) {
  if (grant.user_hid) {
    return (
      <Link to={`/admin/users/${encodeURIComponent(grant.user_hid)}`}>{grant.target_name}</Link>
    );
  }
  if (grant.group_hid) {
    return (
      <Link to={`/admin/groups/${encodeURIComponent(grant.group_hid)}`}>{grant.target_name}</Link>
    );
  }
  return <>{grant.target_name}</>;
}

function GrantForm({
  users,
  onGranted,
}: {
  /** The accounts to choose from, or null while they are read. */
  users: readonly Schemas["UserOut"][] | null;
  onGranted: (grant: Grant) => void;
}) {
  const groups = useLoad("groups for grants", (signal) =>
    api.request("get", "/api/v1/user-groups", { signal }),
  );
  const [role, setRole] = useState<string>(ROLES[0]);
  const [target, setTarget] = useState<Target>("user");
  const [userHid, setUserHid] = useState("");
  const [groupHid, setGroupHid] = useState("");
  const action = useAction();
  const fields = action.error?.fields ?? {};
  const chosen = target === "user" ? userHid : groupHid;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (chosen === "") return;
    const body: Schemas["GrantCreate"] =
      target === "user" ? { role, user_hid: userHid } : { role, group_hid: groupHid };
    const result = await action.run(() => api.request("post", "/api/v1/role-grants", { body }));
    if (!result.ok) return;
    setUserHid("");
    setGroupHid("");
    onGranted(result.value);
  }

  return (
    <section className="panel t-panel" aria-labelledby="grant">
      <h2 id="grant">Grant a role</h2>
      <form onSubmit={submit} className="stack">
        {/* 0.9.17: Admin refused to a group that holds an agent names the agents, each a
            link, as the group's (review 4, P-316). */}
        <Problem
          error={action.error}
          shown={["role", "user_hid", "group_hid"]}
          dependsLead={agentsOfGroupLead}
        />
        <Problem error={groups.error} />
        <SelectField label="Role" name="role" value={role} onChange={setRole} error={fields.role}>
          {ROLES.map((name) => (
            <option key={name} value={name}>
              {roleLabel(name)}
            </option>
          ))}
        </SelectField>
        <fieldset>
          <legend>Grant it to</legend>
          <label className="choice">
            <input
              type="radio"
              name="target"
              value="user"
              checked={target === "user"}
              onChange={() => setTarget("user")}
            />
            A user
          </label>
          <label className="choice">
            <input
              type="radio"
              name="target"
              value="group"
              checked={target === "group"}
              onChange={() => setTarget("group")}
            />
            A group
          </label>
        </fieldset>
        {target === "user" ? (
          <SelectField
            label="User"
            name="user_hid"
            value={userHid}
            onChange={setUserHid}
            disabled={!users}
            error={fields.user_hid}
          >
            <option value="">Choose a user…</option>
            {(users ?? []).map((user) => (
              <option key={user.hid} value={user.hid}>
                {/* 0.9.17: an agent marked with its person, as Who on the Audit page. */}
                {user.display_name ? `${user.username} (${user.display_name})` : actorLabel(user)}
              </option>
            ))}
          </SelectField>
        ) : (
          <SelectField
            label="Group"
            name="group_hid"
            value={groupHid}
            onChange={setGroupHid}
            disabled={!groups.data}
            error={fields.group_hid}
          >
            <option value="">Choose a group…</option>
            {(groups.data ?? []).map((group) => (
              <option key={group.hid} value={group.hid}>
                {group.name}
              </option>
            ))}
          </SelectField>
        )}
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || chosen === ""}>
            Grant role
          </button>
          <Unsaved holds={chosen !== ""} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}
