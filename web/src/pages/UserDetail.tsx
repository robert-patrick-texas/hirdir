import { type FormEvent, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, type Schemas, sessions } from "../api";
import { useAuth } from "../auth";
import { Unsaved } from "../components/Closing";
import { ConfirmButton } from "../components/ConfirmButton";
import { TextField } from "../components/Field";
import { GenerateCode } from "../components/GenerateCode";
import { GroupBoxes } from "../components/GroupBoxes";
import { MakeOperator } from "../components/MakeOperator";
import { OperatorMark } from "../components/Operator";
import { ContactChanges, PersonChooser } from "../components/Person";
import { PersonChain } from "../components/PersonChain";
import { PersonUserField } from "../components/PersonUserField";
import { Notice, Problem } from "../components/Problem";
import { EditForm } from "../components/RecordForm";
import { BringBackUser, RetirePerson } from "../components/RetirePerson";
import { SecretBox } from "../components/SecretBox";
import { AdminNav } from "../components/Shell";
import { SortTh } from "../components/SortTh";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import {
  accountWords,
  cappedWords,
  holdsTokens,
  kindName,
  noRoleWords,
  OWN_ACCOUNT,
  sourceWords,
  tokenRefused,
} from "../lib/accounts";
import { appZone, momentIn } from "../lib/format";
import { useAction, useLoad, useReloadOn, useRemoved, useTitle } from "../lib/hooks";
import { userState } from "../lib/linked";
import { useSettings } from "../lib/lists";
import {
  accessCodeHint,
  behindOperator,
  briefMark,
  leastCodeLength,
  personTurn,
} from "../lib/onboarding";
import type { FieldSpec, Option } from "../lib/patch";
import {
  type PersonChoice,
  personChoice,
  personLabel,
  personTyped,
  readPerson,
} from "../lib/people";
import type { BroughtBack } from "../lib/person";
import { roleLabel } from "../lib/roles";
import { dateValue } from "../lib/sort";
import type { SaidPart } from "../lib/stacks";
import { useSorting } from "../lib/useSorting";
import { LOADING, NOBODY_CHOSEN, retireWhat, saved } from "../lib/words";

type User = Schemas["UserOut"];
type Token = Schemas["ServiceTokenOut"];

/**
 * Admin → Users → one user: details, the person it is, access code, sessions and service
 * tokens. 0.9.3: the person is a contact, whose name, email and numbers the user shows
 * and this page changes on the contact (P-172), and the username is changed here (P-173).
 * 0.9.14: an account is retired here, with what is said of its contact and its labels,
 * and brought back; a retired account's page offers only what the server changes of it,
 * its username, its notes and its contact taken away, and says why (P-291, P-292, P-296).
 */
export function UserDetail() {
  const { hid = "" } = useParams();
  // The page is of one account: what it holds of one, as a new access code shown once,
  // is never on show for another, whichever way the address came to change (review 1).
  return <UserPage key={hid} hid={hid} />;
}

function UserPage({ hid }: { hid: string }) {
  const auth = useAuth();
  const user = useLoad(`user ${hid}`, (signal) =>
    api.request("get", "/api/v1/users/{hid}", { path: { hid }, signal }),
  );
  useTitle(user.data ? `User ${user.data.username}` : "User");
  // What a retirement did, or the operator that was made, and the account brought back with its
  // new code, shown once.
  const [done, setDone] = useState<{ text: string; parts?: SaidPart[] }>({ text: "" });
  const [back, setBack] = useState<BroughtBack | null>(null);
  const retired = user.data ? userState(user.data) === "Retired" : false;

  /** Read again after a change of what the frame shows too of the reader's own account. */
  function changed() {
    user.reload();
    if (auth.user.hid === hid) auth.refresh();
  }

  return (
    <>
      <AdminNav />
      <p className="crumbs">
        <Link to="/admin/users">Users</Link>
      </p>
      <h1>
        {user.data ? user.data.username : "User"}
        {retired && <span className="badge t-badge t-attention">Retired</span>}
      </h1>
      <Problem error={user.error} />
      <Notice {...done} />
      {back && <BroughtBackUser back={back} onDone={() => setBack(null)} />}
      {user.loading && !user.data && <UnderWay words={LOADING} />}
      {user.data && (
        <>
          {/* 0.9.14: the person it belongs to, operator, contact, user (P-291). 0.9.17:
              a service account and an agent are no person, and have no chain (review 10). */}
          {user.data.kind === "person" && (
            <PersonChain kind="user" hid={user.data.hid} turn={personTurn(user.data)} />
          )}
          {/* The reader's own role may be what changed. */}
          <Facts
            user={user.data}
            onRoleChanged={changed}
            onOperatorMade={(text, parts) => {
              setDone(parts ? { text, parts } : { text });
              user.reload();
            }}
          />
          {retired && (
            <p className="alert t-message" data-testid="user-retired">
              {accountWords(user.data.kind).retiredAlert}
            </p>
          )}
          {/* 0.9.24: keyed by the account alone, as every form of details (P-366). */}
          <Details key={`details ${user.data.hid}`} user={user.data} reload={user.reload} />
          {/* 0.9.13: its groups, a box to each, changed at once (P-282). */}
          {!retired && (
            <GroupBoxes
              key={`groups ${user.data.hid}`}
              user={user.data}
              onChanged={() => {
                user.refresh();
                // A group can carry a role, the reader's own included.
                if (auth.user.hid === hid) auth.refresh();
              }}
            />
          )}
          {/* 0.9.17: an agent's person, and the agent handed to another (P-316). */}
          {user.data.kind === "agent" && !retired && (
            // Not keyed on the version: the words of a hand-over outlast the page read again
            // (review 2).
            <Answerable key={`answerable ${user.data.hid}`} user={user.data} reload={user.reload} />
          )}
          {user.data.kind === "person" && (
            // The reader's own name may be what changed: it is the contact's (P-397).
            <Person key={`person ${user.data.hid}`} user={user.data} reload={changed} />
          )}
          {!retired && user.data.kind === "person" && (
            <AccessCode user={user.data} reload={user.reload} />
          )}
          {/* A service account and an agent have no session (review 10). */}
          {!retired && user.data.kind === "person" && (
            <Sessions user={user.data} reload={user.reload} />
          )}
          {holdsTokens(user.data.kind) && <Tokens user={user.data} refresh={user.refresh} />}
          <RetireUser
            key={`retire ${user.data.hid}`}
            user={user.data}
            onRetired={(text) => {
              // An Admin who retires their own account is signed out by it.
              if (auth.user.hid === hid) {
                auth.signOut();
                return;
              }
              setBack(null);
              setDone({ text });
              user.reload();
            }}
            onBroughtBack={(answer) => {
              setDone({ text: "" });
              setBack(answer);
              user.reload();
            }}
          />
        </>
      )}
    </>
  );
}

/** The account brought back: its new access code, shown once, and what it is without. */
function BroughtBackUser({ back, onDone }: { back: BroughtBack; onDone: () => void }) {
  const { user, access_code } = back;
  // 0.9.15: with the role chosen in the confirmation (P-299).
  const holding = user.role ? `the role ${roleLabel(user.role)}` : "no role";
  if (access_code === null) {
    const what = user.kind === "agent" ? "Agent" : "Service account";
    const whose = user.answerable ? `, answerable to ${user.answerable.username},` : "";
    return (
      <Notice
        text={`${what} ${user.username} brought back${whose} with ${holding}. It has no group and no token: give them below.`}
      />
    );
  }
  return (
    <SecretBox
      title={`New access code for ${user.username}`}
      secret={access_code}
      note={`${user.username} brought back, with ${holding} and no group: give groups below.`}
      onDone={onDone}
    />
  );
}

interface RetireUserProps {
  user: User;
  onRetired: (text: string) => void;
  onBroughtBack: (answer: BroughtBack) => void;
}

/**
 * 0.9.14: retire an account, which is other than disabling it, or bring a retired one
 * back (P-292, P-296). The contact and the labels of the person are retired with it, or
 * parted from it, in the one confirmation (P-291).
 */
function RetireUser({ user, onRetired, onBroughtBack }: RetireUserProps) {
  const auth = useAuth();
  const own = auth.user.hid === user.hid;
  const retired = userState(user) === "Retired";
  // 0.9.17: for what the kind is (review 10).
  const words = accountWords(user.kind);
  return (
    <section aria-labelledby="retire">
      <h2 id="retire">{retired ? "Retired" : "Retire"}</h2>
      {retired ? (
        <>
          <p>{words.broughtBackLead}</p>
          <div className="actions">
            <BringBackUser user={user} onBroughtBack={onBroughtBack} />
          </div>
        </>
      ) : (
        <>
          <p>{words.retireLead}</p>
          <div className="actions">
            <RetirePerson
              on={{ kind: "user", hid: user.hid }}
              rowVersion={user.row_version}
              label="Retire account"
              title={retireWhat(user.username)}
              note={own ? OWN_ACCOUNT : undefined}
              onRetired={onRetired}
            >
              <p>{words.retireConfirm(user.username)}</p>
            </RetirePerson>
          </div>
        </>
      )}
    </section>
  );
}

interface FactsProps {
  user: User;
  onRoleChanged: () => void;
  /** 0.9.36: an operator was made of the person, for the page to say (P-409). */
  onOperatorMade: (text: string, parts?: SaidPart[]) => void;
}

function Facts({ user, onRoleChanged, onOperatorMade }: FactsProps) {
  const capped = cappedWords(user);
  return (
    <dl className="facts" data-testid="user-facts">
      <dt>Username</dt>
      <dd className="mono">{user.username}</dd>
      <dt>Kind</dt>
      <dd data-testid="user-kind">{kindName(user.kind)}</dd>
      {/* 0.9.17: the person an agent is answerable to, a link (P-316). */}
      {user.kind === "agent" && (
        <>
          <dt>Answerable to</dt>
          <dd data-testid="user-answerable">
            {user.answerable ? (
              <>
                <Link to={`/admin/users/${encodeURIComponent(user.answerable.hid)}`}>
                  {user.answerable.name}
                </Link>
                {user.answerable.name !== user.answerable.username && (
                  <span className="muted"> ({user.answerable.username})</span>
                )}
                {user.answerable.record_status === "retired" && (
                  <span className="badge t-badge t-attention">Retired</span>
                )}
              </>
            ) : (
              <span className="muted">—</span>
            )}
          </dd>
        </>
      )}
      <dt>State</dt>
      <dd data-testid="user-state">{userState(user)}</dd>
      <dt>Role</dt>
      <dd data-testid="user-role">
        {roleLabel(user.role)}
        {/* 0.9.17: of an agent, the role it is held to and why (P-316). */}
        {capped && <span data-testid="user-role-capped"> · {capped}</span>}{" "}
        <Link to="/admin/roles">(role grants)</Link>
        {/* 0.9.17: each role it holds and where it comes from (P-307). */}
        <RoleSources user={user} onChanged={onRoleChanged} />
      </dd>
      {/* 0.9.17: the agents answerable to a person, each a link (P-316). */}
      {user.kind === "person" && (
        <>
          <dt>Agents</dt>
          <dd data-testid="user-agents">
            {user.agents.length === 0 && <span className="muted">—</span>}
            {user.agents.map((agent, index) => (
              <span key={agent.hid}>
                {index > 0 && ", "}
                <Link to={`/admin/users/${encodeURIComponent(agent.hid)}`}>{agent.username}</Link>
                {agent.record_status === "retired" && (
                  <span className="badge t-badge t-attention">Retired</span>
                )}
              </span>
            ))}
          </dd>
        </>
      )}
      <dt>Groups</dt>
      <dd data-testid="user-groups-fact">
        {user.groups.length === 0 && <span className="muted">—</span>}
        {user.groups.map((group, index) => (
          <span key={group.hid}>
            {index > 0 && ", "}
            <Link to={`/admin/groups/${encodeURIComponent(group.hid)}`}>{group.name}</Link>
          </span>
        ))}
      </dd>
      {/* 0.9.13: the operators it works as, as links, and one made in one press where it
          has a contact and is behind none (P-280, P-284). */}
      {user.kind === "person" && (
        <>
          <dt>Operators</dt>
          <dd data-testid="user-operators">
            {user.operators.length > 0 && (
              <span className="people-marks">
                {user.operators.map((operator) => (
                  <OperatorMark key={operator.hid} mark={briefMark(operator, user.contact)} />
                ))}
              </span>
            )}
            {user.operators.length === 0 && <span className="people-gap">no operator</span>}
            {/* A retired contact stands behind no operator: none is offered for it. */}
            {user.contact?.record_status === "retired" && userState(user) !== "Retired" && (
              <span className="muted" data-testid="contact-retired">
                {" "}
                · its contact,{" "}
                <Link to={`/contacts/${encodeURIComponent(user.contact.hid)}`}>
                  {user.contact.name}
                </Link>
                , is retired. Bring the contact back, or give the user another, to make an operator
              </span>
            )}
            {/* 0.9.14: nor is one made for an account that is retired (P-296). */}
            {user.contact &&
              user.contact.record_status !== "retired" &&
              userState(user) !== "Retired" &&
              !behindOperator(user.operators) && (
                <MakeOperator
                  contactHid={user.contact.hid}
                  label={user.username}
                  who={user.username}
                  onMade={onOperatorMade}
                />
              )}
            {!user.contact && userState(user) !== "Retired" && (
              <span className="muted"> · an operator stands for a contact: give it one first</span>
            )}
          </dd>
        </>
      )}
      <dt>Notes</dt>
      <dd data-testid="user-notes">{user.notes || <span className="muted">—</span>}</dd>
      <dt>Last sign-in</dt>
      <dd>
        <Time at={user.last_sign_in_at} />
      </dd>
      <dt>Created</dt>
      <dd>
        <Time at={user.created_at} />
      </dd>
      <dt>Changed</dt>
      <dd>
        <Time at={user.updated_at} />
      </dd>
    </dl>
  );
}

/**
 * 0.9.17: each role an account holds and where it comes from, of its own or through a
 * group, the group a link (P-307). A grant of its own is revoked here; what the change
 * leaves the account is said before it is made, from where its roles come (P-314).
 */
function RoleSources({ user, onChanged }: { user: User; onChanged: () => void }) {
  // A grant that someone else revoked already is said as done (P-397).
  const removed = useRemoved(onChanged);
  const action = useAction(undefined, undefined, removed.heard);

  async function revoke(grant: Schemas["UserGrant"]) {
    const result = await action.run(() =>
      api.request("delete", "/api/v1/role-grants/{hid}", { path: { hid: grant.hid } }),
    );
    if (result.ok) onChanged();
  }

  return (
    <>
      {user.grants.length > 0 && (
        <ul className="role-sources" data-testid="role-sources">
          {user.grants.map((grant) => {
            const leaves = noRoleWords([user], { kind: "revoke", grantHid: grant.hid });
            return (
              <li key={grant.hid} className="role-source" data-grant={grant.hid}>
                {roleLabel(grant.role)},{" "}
                {grant.group ? (
                  <>
                    through{" "}
                    <Link to={`/admin/groups/${encodeURIComponent(grant.group.hid)}`}>
                      {grant.group.name}
                    </Link>
                  </>
                ) : (
                  sourceWords(grant)
                )}
                {!grant.group && (
                  <>
                    {" "}
                    <ConfirmButton
                      label={`Revoke ${roleLabel(grant.role)}`}
                      title={`Revoke ${roleLabel(grant.role)} from ${user.username}?`}
                      confirmLabel="Revoke role"
                      onConfirm={() => revoke(grant)}
                      disabled={action.busy}
                    >
                      <p>{`${user.username} loses this role at once, unless a group gives it to them.`}</p>
                      {leaves && (
                        <p data-testid="no-role-left">
                          <strong>{leaves}</strong>
                        </p>
                      )}
                    </ConfirmButton>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Problem error={removed.error} />
      <Problem error={action.error} />
    </>
  );
}

/**
 * 0.9.17: the person an agent is answerable to, and the agent handed to another person
 * by an Admin (P-316): from then on the agent holds no more than their role.
 */
function Answerable({ user, reload }: { user: User; reload: () => void }) {
  const [chosen, setChosen] = useState("");
  const [name, setName] = useState("");
  const [done, setDone] = useState("");
  // 0.9.24: the user read again takes away a stale refusal (P-366).
  const action = useAction(user.row_version, user.hid);
  const fields = action.error?.fields ?? {};

  async function hand(event: FormEvent) {
    event.preventDefault();
    if (chosen === "") return;
    setDone("");
    const result = await action.run(() =>
      api.request("patch", "/api/v1/users/{hid}", {
        path: { hid: user.hid },
        body: { row_version: user.row_version, answerable_hid: chosen },
      }),
    );
    if (!result.ok) return;
    setDone(`${user.username} is answerable to ${name} from now on.`);
    setChosen("");
    setName("");
    reload();
  }

  return (
    <section aria-labelledby="answerable">
      <h2 id="answerable">Answerable to</h2>
      <p>
        An agent is answerable to a person. It holds no more than their role, read at each request.
        Its tokens are refused while that person holds no role, is disabled or is retired. Handed to
        another person, it holds no more than their role from then on.
      </p>
      <Notice text={done} />
      <form onSubmit={hand} className="stack" noValidate>
        <Problem error={action.error} shown={["answerable_hid"]} onReload={reload} />
        <PersonUserField
          label={`Person to hand ${user.username} to`}
          name="answerable_hid"
          value={chosen}
          onChange={setChosen}
          onPicked={(picked) => setName(picked?.name ?? "")}
          blank={NOBODY_CHOSEN}
          leaveOut={user.answerable ? [user.answerable.hid] : []}
          error={fields.answerable_hid}
          disabled={action.busy}
        />
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || chosen === ""}>
            {chosen && name ? `Hand ${user.username} to ${name}` : "Hand over"}
          </button>
          <Unsaved holds={chosen !== ""} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

/**
 * The username and whether the user may sign in. 0.9.3: an Admin gives a user another
 * username, which the person signs in with from then on; the user is the same record,
 * with its contact, its groups, its roles, its sessions and its tokens (P-173). 0.9.24: a
 * form of details as every record has, so that what is typed in it stays while the account
 * is read again (P-366).
 */
function Details({ user, reload }: { user: User; reload: () => void }) {
  const auth = useAuth();
  const own = auth.user.hid === user.hid;
  return (
    <section aria-labelledby="details">
      <h2 id="details">Details</h2>
      <EditForm<User, Schemas["UserPatch"]>
        specs={detailSpecs(user, own)}
        record={user}
        save={async (body) => {
          const saved = await api.request("patch", "/api/v1/users/{hid}", {
            path: { hid: user.hid },
            body,
          });
          // An Admin who renames themselves keeps signing in: the header says the new name.
          if (own && body.username !== undefined) auth.refresh();
          return saved;
        }}
        onSaved={reload}
        onReload={reload}
      />
    </section>
  );
}

/** The fields of an account's Details: a retired account is not disabled (P-296). */
function detailSpecs(user: User, own: boolean): FieldSpec[] {
  const words = accountWords(user.kind);
  const retired = userState(user) === "Retired";
  const username: FieldSpec = {
    name: "username",
    label: "Username",
    kind: "text",
    required: true,
    maxLength: 64,
    hint: retired
      ? "A retired account keeps its username, and no other account can take it. To free the name for someone new, give this account another."
      : words.usernameHint,
  };
  const disabled: FieldSpec = {
    name: "disabled",
    label: "Disabled",
    kind: "boolean",
    hint: words.disabledHint,
    // 0.9.33: said as the box is ticked, as Retire says it before it is done (P-397).
    hintFrom: (values) => (own && values.disabled ? OWN_ACCOUNT : undefined),
  };
  const notes: FieldSpec = {
    name: "notes",
    label: "Notes",
    kind: "longtext",
    maxLength: 10000,
    hint: "The account's notes: what it is for, who asked for it, when it ends. The person's notes are on the contact.",
  };
  return retired ? [username, notes] : [username, disabled, notes];
}

/**
 * The person a user is: its contact, with the name, email and numbers the user shows,
 * changed here on the contact; and another contact, a new one, or none.
 */
function Person({ user, reload }: { user: User; reload: () => void }) {
  const contact = user.contact;
  const retired = userState(user) === "Retired";
  const [done, setDone] = useState("");
  return (
    <section aria-labelledby="person">
      <h2 id="person">The person</h2>
      <p className="hint">
        A user's name, email and numbers are those of its contact.{" "}
        {retired
          ? "Change them on the contact's page."
          : "A change here changes the contact, and so wherever that person is named."}
      </p>
      <Notice text={done} />
      {contact ? (
        <dl className="facts" data-testid="user-person">
          <dt>Contact</dt>
          <dd>
            <Link to={`/contacts/${encodeURIComponent(contact.hid)}`}>{contact.name}</Link>
            {contact.record_status === "retired" && (
              <span className="badge t-badge t-attention">Retired</span>
            )}
            <span className="muted"> · the user shows what follows from the contact</span>
          </dd>
          <dt>Email</dt>
          <dd data-testid="person-email">{contact.email || <span className="muted">—</span>}</dd>
          <dt>Phone</dt>
          <dd data-testid="person-phone">{contact.phone || <span className="muted">—</span>}</dd>
          <dt>Second phone</dt>
          <dd data-testid="person-phone2">{contact.phone2 || <span className="muted">—</span>}</dd>
        </dl>
      ) : (
        <p className="muted" data-testid="user-person">
          {user.username} has no contact: lists show its username until it has one.
        </p>
      )}
      {contact && !retired && (
        <section aria-labelledby="person-details">
          <h3 id="person-details">Change the name, email and numbers</h3>
          <ContactChanges
            hid={contact.hid}
            fields={["name", "email", "phone", "phone2"]}
            submitLabel="Save on the contact"
            onSaved={(now) => {
              setDone(saved(`Contact ${now.name}`));
              reload();
            }}
          />
        </section>
      )}
      {retired ? (
        contact && <TakeContact user={user} reload={reload} />
      ) : (
        // 0.9.24: begins again once the user has another contact, or none (P-366).
        <GiveContact key={contact?.hid ?? ""} user={user} reload={reload} />
      )}
    </section>
  );
}

/**
 * 0.9.14: all that is changed of the contact of a retired account: it is taken away
 * (P-296), after which the account is brought back by itself, whatever its contact is.
 */
function TakeContact({ user, reload }: { user: User; reload: () => void }) {
  // 0.9.24: the user read again takes away a stale refusal (P-366).
  const action = useAction(user.row_version, user.hid);

  async function take() {
    const result = await action.run(() =>
      api.request("patch", "/api/v1/users/{hid}", {
        path: { hid: user.hid },
        body: { row_version: user.row_version, contact_hid: null },
      }),
    );
    if (result.ok) reload();
  }

  return (
    <section aria-labelledby="take-contact">
      <h3 id="take-contact">Remove its contact</h3>
      <p className="hint">
        A retired account gets no other contact. Remove its contact to bring the account back by
        itself. The contact stays as it is.
      </p>
      <Problem error={action.error} onReload={reload} />
      {/* It asks first (review 8): a retired account is given no contact again. */}
      <div className="actions">
        <ConfirmButton
          label="Remove its contact"
          title={`Remove the contact of ${user.username}?`}
          confirmLabel="Remove its contact"
          onConfirm={take}
          disabled={action.busy}
        >
          <p>
            {user.username} gets no contact again until it is brought back: a retired account gets
            none.{" "}
            {user.contact
              ? `The contact ${user.contact.name} stays as it is, and is no longer this account's.`
              : ""}
          </p>
        </ConfirmButton>
      </div>
    </section>
  );
}

/**
 * Give a user another contact, one there is that is no other user's or a new one made
 * from what is typed, or remove its contact. A new contact is made first, and then
 * given: where the user is not changed, the contact made is kept as the one chosen, so
 * that it is not made twice.
 */
function GiveContact({ user, reload }: { user: User; reload: () => void }) {
  const [choice, setChoice] = useState<PersonChoice>(() => personChoice("contact"));
  const [found, setFound] = useState<Record<string, string>>({});
  // The contact made here, by its name as a search offers it, where the change was not.
  const [made, setMade] = useState<Option | null>(null);
  // 0.9.24: the user read again takes away a stale refusal (P-366).
  const action = useAction(user.row_version, user.hid);
  const fields: Readonly<Record<string, string | undefined>> = {
    ...action.error?.fields,
    ...found,
  };
  const ready = !(choice.way === "none" && user.contact === null);

  async function give(event: FormEvent) {
    event.preventDefault();
    const read = readPerson(choice);
    if (!read.ok) {
      action.clear();
      setFound({ [read.field]: read.error });
      return;
    }
    setFound({});
    setMade(null);
    const result = await action.run(async () => {
      let hid = read.contactHid;
      if (read.person !== null) {
        const contact = await api.request("post", "/api/v1/contacts", {
          body: { ...read.person, record_status: "active" },
        });
        hid = contact.hid;
        // Made: from here on it is the one chosen, whatever becomes of the change.
        setChoice(personChoice("contact", hid));
        setMade({ value: contact.hid, label: personLabel(contact) });
      }
      return api.request("patch", "/api/v1/users/{hid}", {
        path: { hid: user.hid },
        body: { row_version: user.row_version, contact_hid: hid },
      });
    });
    if (!result.ok) return;
    // Given: nothing is chosen any more, also until the user is read again (P-406).
    setChoice(personChoice("contact"));
    setMade(null);
    reload();
  }

  return (
    <section aria-labelledby="give-contact">
      <h3 id="give-contact">{user.contact ? "Another contact, or none" : "Give it a contact"}</h3>
      <form onSubmit={give} className="stack" noValidate>
        <Problem
          error={action.error}
          shown={["contact_hid", "name", "email", "organization", "phone", "phone2"]}
          onReload={reload}
        />
        {made && action.error && (
          <p className="hint" data-testid="contact-made">
            Contact {made.label} made, and chosen below. Give it again once the problem is fixed.
          </p>
        )}
        <PersonChooser
          legend={`The contact ${user.username} is`}
          name="give"
          ways={user.contact ? ["contact", "new", "none"] : ["contact", "new"]}
          wayLabels={{ contact: "A contact there is", new: "A new contact", none: "None" }}
          choice={choice}
          onChange={(next) => {
            setFound({});
            setChoice(next);
          }}
          errors={fields}
          organization
          known={made ? [made] : []}
          hint="A contact belongs to one user at most. A retired contact is not offered."
          disabled={action.busy}
        />
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || !ready}>
            {choice.way === "none" ? "Remove its contact" : "Give it this contact"}
          </button>
          <Unsaved holds={personTyped(choice)} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

function AccessCode({ user, reload }: { user: User; reload: () => void }) {
  const auth = useAuth();
  const own = auth.user.hid === user.hid;
  const [wanted, setWanted] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const action = useAction();
  // 0.9.14: the least length of a code that is typed, said under its field (P-295).
  const settings = useSettings();
  // 0.9.33: the page stays until the reader is done with their own new code (P-397).
  const kept = own && code !== null;
  useEffect(() => (kept ? sessions.hold() : undefined), [kept]);

  async function reset() {
    setCode(null);
    const body: Schemas["AccessCodeSet"] = wanted === "" ? {} : { access_code: wanted };
    const result = await action.run(() =>
      api.request("post", "/api/v1/users/{hid}/access-code", { path: { hid: user.hid }, body }),
    );
    if (!result.ok) return;
    setWanted("");
    setCode(result.value.access_code);
    // Resetting your own code ends this session too. Reading the user again would bring
    // the sign-in page up before the new code has been read.
    if (!own) reload();
  }

  return (
    <section aria-labelledby="access-code">
      <h2 id="access-code">Access code</h2>
      {code !== null && (
        <SecretBox
          title={`New access code for ${user.username}`}
          secret={code}
          {...(own
            ? { note: "This is your own account. You will be asked to sign in again." }
            : {})}
          onDone={() => setCode(null)}
        />
      )}
      <p>
        A new access code replaces the old one and ends every session {user.username} has. The new
        code is shown once.
      </p>
      <div className="stack">
        <Problem error={action.error} shown={["access_code"]} />
        {/* 0.9.15: Generate puts a code the server made in the box (P-300). */}
        <GenerateCode onMade={setWanted} disabled={action.busy}>
          <TextField
            label="New access code"
            name="access_code"
            value={wanted}
            onChange={setWanted}
            maxLength={200}
            autoComplete="off"
            hint={accessCodeHint(leastCodeLength(settings.data))}
            error={action.error?.fields.access_code}
          />
        </GenerateCode>
        <p className="actions">
          <ConfirmButton
            label="Reset access code"
            title={`Reset the access code of ${user.username}?`}
            confirmLabel="Reset access code"
            onConfirm={reset}
            disabled={action.busy}
          >
            <p>
              The old access code stops working at once and every session {user.username} has ends.
            </p>
          </ConfirmButton>
        </p>
      </div>
    </section>
  );
}

function Sessions({ user, reload }: { user: User; reload: () => void }) {
  const auth = useAuth();
  const own = auth.user.hid === user.hid;
  const [done, setDone] = useState("");
  const action = useAction();

  async function end() {
    setDone("");
    const result = await action.run(() =>
      api.request("post", "/api/v1/users/{hid}/sign-out-everywhere", { path: { hid: user.hid } }),
    );
    if (!result.ok) return;
    if (own) {
      auth.signOut();
      return;
    }
    setDone(`Every session of ${user.username} has ended.`);
    reload();
  }

  return (
    <section aria-labelledby="sessions">
      <h2 id="sessions">Sessions</h2>
      <Problem error={action.error} />
      <Notice text={done} />
      <p className="actions">
        <ConfirmButton
          label="Sign out everywhere"
          title={`Sign ${user.username} out everywhere?`}
          confirmLabel="Sign out everywhere"
          onConfirm={end}
          disabled={action.busy}
        >
          <p>
            This ends every session {user.username} has, in every browser and on every machine.
            {own && " This is your own account: you will have to sign in again."}
          </p>
        </ConfirmButton>
      </p>
    </section>
  );
}

function tokenState(token: Token, now: number): string {
  if (token.revoked_at) return "Revoked";
  if (token.expires_at && Date.parse(token.expires_at) <= now) return "Expired";
  return "Active";
}

/**
 * The tokens of a service account or an agent. 0.9.17: the account is read again when a
 * token is made, so that what the new one says of its being refused is said of the
 * account as it is now, its person changed elsewhere too (review 9).
 */
function Tokens({ user, refresh }: { user: User; refresh: () => void }) {
  // 0.9.14: a retired account is given no token, and those it had are revoked (P-296).
  const retired = userState(user) === "Retired";
  const tokens = useLoad(`tokens ${user.hid}`, (signal) =>
    api.request("get", "/api/v1/users/{hid}/service-tokens", { path: { hid: user.hid }, signal }),
  );
  // A retirement revokes them and a bringing back leaves them so: they are read again
  // when the account changes, so that the list says what the server did (review 2).
  useReloadOn(user.row_version, tokens.reload);
  const [name, setName] = useState("");
  const [expires, setExpires] = useState("");
  const [secret, setSecret] = useState<Schemas["ServiceTokenCreated"] | null>(null);
  const create = useAction();
  const revoke = useAction();
  const fields = create.error?.fields ?? {};
  const now = Date.now();
  const sorting = useSorting(tokens.data, {
    name: (token) => token.name,
    state: (token) => tokenState(token, now),
    created: (token) => dateValue(token.created_at),
    expires: (token) => dateValue(token.expires_at),
    last_used: (token) => dateValue(token.last_used_at),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSecret(null);
    const body: Schemas["ServiceTokenCreate"] = { name: name.trim() };
    if (expires !== "") {
      // The field holds a time in the application's zone. The server is sent that moment.
      const [year = 0, month = 1, day = 1, hour = 0, minute = 0] = expires
        .split(/[-T:]/)
        .map(Number);
      const at = momentIn(appZone(), year, month, day, hour, minute);
      body.expires_at = Number.isNaN(at.getTime()) ? expires : at.toISOString();
    }
    const result = await create.run(() =>
      api.request("post", "/api/v1/users/{hid}/service-tokens", { path: { hid: user.hid }, body }),
    );
    if (!result.ok) return;
    setName("");
    setExpires("");
    setSecret(result.value);
    tokens.reload();
    refresh();
  }

  async function revokeToken(token: Token) {
    const result = await revoke.run(() =>
      api.request("post", "/api/v1/service-tokens/{hid}/revoke", { path: { hid: token.hid } }),
    );
    if (result.ok) tokens.reload();
  }

  return (
    <section aria-labelledby="tokens">
      <h2 id="tokens">{user.kind === "agent" ? "Tokens" : "Service tokens"}</h2>
      {secret && (
        <SecretBox
          title={`Token ${secret.token.name} for ${user.username}`}
          secret={secret.secret}
          // 0.9.17: an account that holds no role has its tokens refused (P-299, P-314),
          // and an agent's while its person cannot answer for it (P-316), as the account
          // now stands: a role given since, on this page, says nothing.
          {...(tokenRefused(user) ? { note: tokenRefused(user) ?? "" } : {})}
          onDone={() => setSecret(null)}
        />
      )}
      <Problem error={tokens.error} />
      <Problem error={revoke.error} />
      {tokens.loading && !tokens.data && <UnderWay words={LOADING} />}
      {tokens.data && (
        <div className="scroll">
          <table>
            <caption className="visually-hidden">Tokens of {user.username}</caption>
            <thead>
              <tr>
                <SortTh sort={sorting} column="name">
                  Name
                </SortTh>
                <SortTh sort={sorting} column="state">
                  State
                </SortTh>
                <SortTh sort={sorting} column="created">
                  Created
                </SortTh>
                <SortTh sort={sorting} column="expires">
                  Expires
                </SortTh>
                <SortTh sort={sorting} column="last_used">
                  Last used
                </SortTh>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorting.rows.map((token) => (
                <tr
                  key={token.hid}
                  className={tokenState(token, now) === "Active" ? undefined : "dim"}
                >
                  <th scope="row">{token.name}</th>
                  <td>{tokenState(token, now)}</td>
                  <td>
                    <Time at={token.created_at} />
                  </td>
                  <td>
                    <Time at={token.expires_at} />
                  </td>
                  <td>
                    <Time at={token.last_used_at} />
                  </td>
                  <td>
                    {!token.revoked_at && (
                      <ConfirmButton
                        label="Revoke"
                        title={`Revoke the token ${token.name}?`}
                        confirmLabel="Revoke token"
                        onConfirm={() => revokeToken(token)}
                        disabled={revoke.busy}
                      >
                        <p>Anything that uses this token is refused from now on.</p>
                      </ConfirmButton>
                    )}
                  </td>
                </tr>
              ))}
              {tokens.data.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    {user.kind === "agent"
                      ? "This agent has no tokens."
                      : "This service account has no tokens."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {retired && (
        <p className="muted" data-testid="tokens-retired">
          A retired account gets no token: bring it back first.
        </p>
      )}
      {/* Not drawn at all for a retired account: a form that is only hidden is still
          on show where a style says how it is laid out (review 2). */}
      {!retired && (
        <>
          <h3>New token</h3>
          <form onSubmit={submit} className="stack">
            <Problem error={create.error} shown={["name", "expires_at"]} />
            <TextField
              label="Name"
              name="name"
              value={name}
              onChange={setName}
              required
              maxLength={100}
              autoComplete="off"
              hint="What will use the token"
              error={fields.name}
            />
            <TextField
              label="Expires"
              name="expires_at"
              type="datetime-local"
              value={expires}
              onChange={setExpires}
              hint={`In ${appZone()} time. Leave blank for a token that never expires.`}
              error={fields.expires_at}
            />
            <p className="actions">
              <button type="submit" className="t-primary" disabled={create.busy}>
                Create token
              </button>
              <Unsaved holds={name !== "" || expires !== ""} saving={create.busy} />
            </p>
          </form>
        </>
      )}
    </section>
  );
}
