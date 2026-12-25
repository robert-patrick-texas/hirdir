import { type FormEvent, Fragment, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { Unsaved } from "../components/Closing";
import { ColourPicker, NEXT_COLOUR_HINT, useColours } from "../components/ColourPicker";
import { createdState } from "../components/Created";
import {
  CheckField,
  CheckGroupField,
  RadioGroupField,
  SelectField,
  TextAreaField,
  TextField,
} from "../components/Field";
import { GapLinks } from "../components/GapLinks";
import { GenerateCode } from "../components/GenerateCode";
import { saveFile } from "../components/grid/save";
import { OperatorMark } from "../components/Operator";
import { Pager, toOffset } from "../components/Pager";
import { PersonChooser } from "../components/Person";
import { PersonUserField } from "../components/PersonUserField";
import { Notice, Problem } from "../components/Problem";
import { SecretBox } from "../components/SecretBox";
import { AdminNav } from "../components/Shell";
import { SortTh } from "../components/SortTh";
import { Time } from "../components/Time";
import { UnderWay } from "../components/UnderWay";
import { ValueLink } from "../components/ValueLink";
import {
  accountWords,
  cappedWords,
  holdsTokens,
  KINDS,
  type Kind,
  kindHint,
  kindWord,
  rolesFor,
  sourceWords,
} from "../lib/accounts";
import { useAddressBox } from "../lib/addressBox";
import { useAction, useLoad, useTitle } from "../lib/hooks";
import { userState } from "../lib/linked";
import { useSettings } from "../lib/lists";
import {
  accessCodeHint,
  briefMark,
  colourOnShow,
  type FollowedLabel,
  followedLabel,
  followUsername,
  goneGroups,
  goneWords,
  groupGrants,
  leastCodeLength,
  NEW_USER_FIELDS,
  newUserBody,
  newUserErrors,
  noUsersWords,
  queryOf,
  typeLabel,
  USERS_GAPS,
  type UsersGap,
  usersAddress,
  usersGapOf,
  usersGapQuery,
  usersKindOf,
} from "../lib/onboarding";
import { markOf, operatorPath } from "../lib/operators";
import { type PersonChoice, personChoice, personTyped } from "../lib/people";
import { roleLabel } from "../lib/roles";
import { USERS_SORT } from "../lib/tableSorts";
import { useServerSort } from "../lib/useServerSort";
import { LOADING, NOBODY_CHOSEN } from "../lib/words";

const PAGE = 50;

type Created = Schemas["UserCreated"];
type User = Schemas["UserOut"];

/** Admin → Users: the list, the search box, and the form for a new user. */
export function Users() {
  useTitle("Users");
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const offset = toOffset(params.get("offset"));
  // 0.9.13: the gap the list is narrowed to, kept in the address, so that a link to it
  // can be sent to a colleague (P-280).
  const gap = usersGapOf(params);
  // 0.9.17: the kind the list is narrowed to, kept in the address too (P-316).
  const kind = usersKindOf(params);
  const [search, setSearch] = useAddressBox(q);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  // The server pages this list and sorts it, over every user and not the page on show:
  // a header asks for the list in its order, from the first page.
  const sort = useServerSort<User>({
    fields: USERS_SORT,
    onChange: () => {
      if (offset > 0) show({ q, offset: 0, gap, kind });
    },
  });
  const users = sort.held(
    useLoad(`users ${offset} ${q} ${gap} ${kind} ${sort.param ?? ""}`, (signal) =>
      api.request("get", "/api/v1/users", {
        query: {
          q,
          ...usersGapQuery(gap),
          ...(kind ? { kind } : {}),
          ...sort.query,
          limit: PAGE,
          offset,
        },
        signal,
      }),
    ),
  );
  const holdsAll = users.data ? users.data.total === users.data.items.length : false;

  function show(next: { q: string; offset: number; gap: UsersGap; kind: Kind | "" }) {
    setParams(usersAddress(next.q, next.gap, next.offset, next.kind));
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    show({ q: search.trim(), offset: 0, gap, kind });
  }

  return (
    <>
      <AdminNav />
      <h1>Users</h1>

      {created && (
        <CreatedUser
          created={created}
          onDone={() => {
            setCreated(null);
          }}
        />
      )}

      <div className="toolbar">
        <form onSubmit={submitSearch} className="inline">
          <TextField
            label="Search users"
            name="q"
            type="search"
            value={search}
            onChange={setSearch}
            hint="Part of a username or of the name of its contact"
          />
          <button type="submit">Search</button>
        </form>
        {/* 0.9.17: narrowed to the accounts of one kind, at once (P-316). */}
        <SelectField
          label="Kind"
          name="kind"
          value={kind}
          onChange={(chosen) =>
            show({ q, offset: 0, gap, kind: KINDS.find((one) => one === chosen) ?? "" })
          }
        >
          <option value="">Every kind</option>
          {KINDS.map((one) => (
            <option key={one} value={one}>
              {kindWord(one)}
            </option>
          ))}
        </SelectField>
        {!adding && (
          <button
            type="button"
            className="t-primary"
            onClick={() => {
              setCreated(null);
              setAdding(true);
            }}
          >
            New user
          </button>
        )}
        <ExportUsers retired={gap === "retired"} />
      </div>

      {adding && (
        <NewUser
          onCancel={() => setAdding(false)}
          onCreated={(answer) => {
            setAdding(false);
            setCreated(answer);
            users.reload();
          }}
        />
      )}

      {/* 0.9.13: the gaps, each one press away and an address of its own (P-280). 0.9.14:
          and the retired accounts, by themselves, which the list leaves out (P-292). */}
      <GapLinks
        label="Show users"
        links={USERS_GAPS.map((one) => ({
          text: one.label,
          to: `/admin/users${queryOf(usersAddress(q, one.value, 0, kind))}`,
          current: one.value === gap,
        }))}
      />
      <Problem error={users.error} />
      {users.loading && !users.data && <UnderWay words={LOADING} />}
      {users.data && (
        <>
          <p className="hint">
            A user is the account a person signs in with. Its name, email and numbers are its
            contact's: change them on the contact or on the user's page. Operators are the labels
            the person looks after items under. A service account and an agent are not people: each
            holds tokens, with no contact and no operator.{" "}
            {/* 0.9.17: Active users is every account that is not retired (P-314). */}
            {gap === "retired"
              ? "These accounts are retired: none can sign in. Bring one back on its page."
              : gap === ""
                ? "Active users lists every account not retired, the disabled too. Retired users, above, lists the retired."
                : "Retired accounts are left out: Retired users, above, lists them."}
          </p>
          <div className="scroll">
            <table data-testid="users" data-gap={gap || undefined}>
              <caption className="visually-hidden">
                Users, each with the contact it is, its email and numbers, and the operators it
                works as
                {gap === "" && ": every account that is not retired"}
                {gap === "no-contact" && ": those with no contact"}
                {gap === "no-operator" && ": those with no operator"}
                {gap === "retired" && ": the retired accounts"}
              </caption>
              <thead>
                <tr>
                  <SortTh sort={sort.header("username", holdsAll)} column="username">
                    Username
                  </SortTh>
                  <SortTh sort={sort.header("display_name", holdsAll)} column="display_name">
                    Name
                  </SortTh>
                  <th scope="col">Numbers</th>
                  <SortTh sort={sort.header("operators", holdsAll)} column="operators">
                    Operators
                  </SortTh>
                  <SortTh sort={sort.header("role", holdsAll)} column="role">
                    Role
                  </SortTh>
                  <SortTh sort={sort.header("groups", holdsAll)} column="groups">
                    Groups
                  </SortTh>
                  <SortTh sort={sort.header("kind", holdsAll)} column="kind">
                    Kind
                  </SortTh>
                  <SortTh sort={sort.header("state", holdsAll)} column="state">
                    State
                  </SortTh>
                  <SortTh sort={sort.header("last_sign_in", holdsAll)} column="last_sign_in">
                    Last sign-in
                  </SortTh>
                  <SortTh sort={sort.header("notes", holdsAll)} column="notes">
                    Notes
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {sort.arrange(users.data.items, holdsAll).map((user) => (
                  <tr
                    key={user.hid}
                    className={userState(user) === "Active" ? undefined : "dim"}
                    data-user={user.username}
                    data-state={userState(user)}
                  >
                    <th scope="row">
                      <Link to={`/admin/users/${encodeURIComponent(user.hid)}`}>
                        {user.username}
                      </Link>
                      {/* 0.9.14: a retired account is marked, wherever it is listed (P-292). */}
                      {userState(user) === "Retired" && (
                        <span className="badge t-badge t-attention">Retired</span>
                      )}
                    </th>
                    {/* 0.9.3: the name, email and numbers of its contact (P-172). 0.9.13: the
                        contact as a link to its page (P-280), blank where there is none,
                        a service account's too, which Kind names (P-302);
                        the email beneath the name and the two numbers in one cell, one
                        above the other, so that every column is in view at 1280 pixels. */}
                    <td className="user-person">
                      <span data-testid="user-name">
                        {user.contact ? (
                          <>
                            <Link to={`/contacts/${encodeURIComponent(user.contact.hid)}`}>
                              {user.display_name}
                            </Link>
                            {user.contact.record_status === "retired" && (
                              <span className="badge t-badge t-attention">Retired</span>
                            )}
                          </>
                        ) : null}
                      </span>
                      {user.email && (
                        <span className="user-email" data-testid="user-email">
                          {user.email}
                        </span>
                      )}
                    </td>
                    <td className="user-numbers">
                      <span data-testid="user-phone">{user.contact?.phone}</span>
                      <span data-testid="user-phone2">{user.contact?.phone2}</span>
                    </td>
                    <td className="user-operators" data-testid="user-operators">
                      <UserOperators user={user} />
                    </td>
                    {/* 0.9.17: and where it comes from, of its own or through a
                        group, a link; and an agent's held lower by its person (P-307,
                        P-316). */}
                    <td className="user-role" data-testid="user-role">
                      <UserRole user={user} />
                    </td>
                    <td data-testid="user-groups-cell">
                      {user.groups.map((group, index) => (
                        <Fragment key={group.hid}>
                          {index > 0 && ", "}
                          <ValueLink kind="user_group" hid={group.hid} admin>
                            {group.name}
                          </ValueLink>
                        </Fragment>
                      ))}
                    </td>
                    <td data-testid="user-kind">{kindWord(user.kind)}</td>
                    <td data-testid="user-state">{userState(user)}</td>
                    <td>
                      <Time at={user.last_sign_in_at} />
                    </td>
                    {/* Cut short to its column, the whole of it on hover and on the page. */}
                    <td
                      className="user-notes"
                      data-testid="user-notes"
                      title={user.notes ?? undefined}
                    >
                      <span className="user-notes-text">{user.notes}</span>
                    </td>
                  </tr>
                ))}
                {users.data.items.length === 0 && (
                  <tr>
                    <td colSpan={10} className="muted">
                      {noUsersWords(q, gap, kind)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager
            total={users.data.total}
            limit={PAGE}
            offset={offset}
            noun="users"
            onChange={(next) => show({ q, offset: next, gap, kind })}
          />
        </>
      )}
    </>
  );
}

/**
 * 0.9.13: the users saved as a CSV file, every one of them, with the name the server
 * gives the file (P-288). The file holds no access code and no token; the export is
 * audited. It is fetched with the bearer token and saved from memory, as a grid's is.
 * 0.9.14: the file is of what the list shows (P-292): without the retired accounts,
 * or, on Retired users, of those alone.
 */
function ExportUsers({ retired }: { retired: boolean }) {
  const action = useAction();
  const [done, setDone] = useState("");
  // Held at once, before the page draws the button as busy: a second press sends nothing.
  const out = useRef(false);

  async function save() {
    if (out.current) return;
    out.current = true;
    setDone("");
    const result = await action.run(() =>
      api.download("/api/v1/users/export", retired ? { query: { retired: "only" } } : {}),
    );
    out.current = false;
    if (!result.ok) return;
    const name = result.value.fileName ?? "users.csv";
    saveFile(result.value.blob, name);
    setDone(`Exported to ${name}.`);
  }

  return (
    <div className="export-users">
      <button type="button" onClick={() => void save()} disabled={action.busy}>
        Export CSV
        <span className="visually-hidden">
          {retired ? " of the retired users" : " of the users"}
        </span>
      </button>
      <Problem error={action.error} />
      <Notice text={done} />
    </div>
  );
}

/**
 * 0.9.17: the role of a user on the list, the highest it holds, and where each comes
 * from, of its own or through a group, a link to the group (P-307); of an agent, what
 * holds it lower (P-316).
 */
function UserRole({ user }: { user: User }) {
  if (!user.role) return <span className="muted">none</span>;
  const capped = cappedWords(user);
  return (
    <>
      <span>{roleLabel(user.role)}</span>
      <span className="user-role-from muted">
        {user.grants.map((grant, index) => (
          <Fragment key={grant.hid}>
            {index > 0 && "; "}
            {user.grants.length > 1 && `${roleLabel(grant.role)} `}
            {grant.group ? (
              <>
                through{" "}
                <ValueLink kind="user_group" hid={grant.group.hid} admin>
                  {grant.group.name}
                </ValueLink>
              </>
            ) : (
              sourceWords(grant)
            )}
          </Fragment>
        ))}
      </span>
      {capped && <span className="user-role-capped">{capped}</span>}
    </>
  );
}

/**
 * 0.9.13: the operators a user works as, each its label in its colour and a link to its
 * page (P-280); 0.9.15: blank where there is none, a service account's too (P-302).
 */
function UserOperators({ user }: { user: User }) {
  if (user.operators.length > 0) {
    return (
      <span className="people-marks">
        {user.operators.map((operator) => (
          <OperatorMark key={operator.hid} mark={briefMark(operator, user.contact)} />
        ))}
      </span>
    );
  }
  return null;
}

function CreatedUser({ created, onDone }: { created: Created; onDone: () => void }) {
  const { user, access_code } = created;
  const made = <MadeWithUser created={created} />;
  if (access_code === null) {
    // 0.9.17: a service account or an agent, which holds tokens (P-316).
    const what = user.kind === "agent" ? "Agent" : "Service account";
    const whose = user.answerable ? `, answerable to ${user.answerable.username},` : "";
    return (
      <>
        <Notice
          text={`${what} ${user.username}${whose} created. It has no access code: open it to create a token.`}
        />
        {made}
      </>
    );
  }
  return (
    <>
      <SecretBox title={`Access code for ${user.username}`} secret={access_code} onDone={onDone} />
      {made}
    </>
  );
}

/** 0.9.13: what one Create made, each a link to its page: the user, its contact, its operator. */
function MadeWithUser({ created }: { created: Created }) {
  const { user, operator } = created;
  const mark = markOf(operator);
  // The page each link leads to says that the record was just made (P-204, P-284).
  const contactTo = user.contact ? `/contacts/${encodeURIComponent(user.contact.hid)}` : "";
  const operatorTo = mark ? operatorPath(mark.hid) : "";
  return (
    <p data-testid="user-made">
      Made: the user{" "}
      <Link to={`/admin/users/${encodeURIComponent(user.hid)}`}>{user.username}</Link>
      {user.contact && (
        <>
          {mark ? ", " : " and "}the contact{" "}
          <Link
            to={contactTo}
            state={createdState({ kind: "Contact", name: user.contact.name, to: contactTo })}
          >
            {user.contact.name}
          </Link>
        </>
      )}
      {mark && (
        <>
          {" "}
          and the operator{" "}
          <span className="operator-mark" data-operator={mark.hid}>
            <Link
              to={operatorTo}
              state={createdState({ kind: "Operator", name: mark.label, to: operatorTo })}
              className="operator-label"
            >
              <span
                className="swatch operator-dot"
                aria-hidden="true"
                {...(mark.colour ? { style: { backgroundColor: mark.colour } } : {})}
              />
              {mark.label}
            </Link>
          </span>
        </>
      )}
      .
    </p>
  );
}

interface NewUserProps {
  onCancel: () => void;
  onCreated: (created: Created) => void;
}

/**
 * A new user. 0.9.3: the person is a contact, a new one made with the user, or one there
 * is that is no other user's; a service account, which is no person, has none (P-172).
 * The username is what the person signs in with, and an Admin can change it later
 * (P-173). 0.9.13: one Create makes what a new person needs (P-282, P-283): Also a
 * contact and Also an operator are ticked from the start, the operator's label follows
 * the username until it is typed over and its colour is the next that no operator has,
 * with the role, the groups and the notes on the same form. Unticking the contact
 * unticks the operator, which needs one; ticking the operator ticks the contact.
 * 0.9.15: a person is made with a role, chosen here or granted by a group ticked, since
 * an account with none does not sign in: the form says so, and the server refuses one
 * with neither at the role (P-299). Generate puts a code the server made in the box of
 * the access code (P-300).
 */
function NewUser({ onCancel, onCreated }: NewUserProps) {
  const [username, setUsername] = useState("");
  // 0.9.17: a person's, a service's or an agent's, and an agent's person (P-316).
  const [kind, setKind] = useState<Kind>("person");
  const [answerableHid, setAnswerableHid] = useState("");
  const service = holdsTokens(kind);
  const [alsoContact, setAlsoContact] = useState(true);
  const [person, setPerson] = useState<PersonChoice>(() => personChoice("new"));
  const [alsoOperator, setAlsoOperator] = useState(true);
  const [label, setLabel] = useState<FollowedLabel>(() => followedLabel(""));
  // The colour as chosen, or null until one is: it then shows the next no operator has.
  const [chosenColour, setChosenColour] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [groupHids, setGroupHids] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [found, setFound] = useState<Record<string, string>>({});
  // The groups deleted since the form was read, by name, said at the groups.
  const [gone, setGone] = useState<readonly string[]>([]);
  const groups = useLoad("user-groups", (signal) =>
    api.request("get", "/api/v1/user-groups", { signal }),
  );
  // Read afresh for the form: another operator may have taken a colour since the page was.
  const colours = useColours(true);
  // 0.9.14: the least length of a code that is typed, said under its field (P-295).
  const settings = useSettings();
  // Until one is chosen the colour shows the next no operator has, as it was read for the
  // form, and what is shown is what is sent; before the colours have come, nothing is
  // shown, and the server gives the next.
  const shownColour = colourOnShow(chosenColour, colours.data?.next_for_operators);
  const colour = shownColour ?? "";
  const action = useAction();
  // What the server refused is said beside the field it names.
  const fields: Readonly<Record<string, string | undefined>> = {
    ...newUserErrors(action.error?.fields ?? {}),
    ...found,
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const read = newUserBody({
      username,
      kind,
      answerableHid,
      alsoContact,
      person,
      alsoOperator,
      label: label.label,
      colour: shownColour,
      role,
      groupHids,
      notes,
      accessCode,
    });
    if (!read.ok) {
      action.clear();
      setFound({ [read.field]: read.error });
      return;
    }
    setFound({});
    setGone([]);
    const result = await action.run(() =>
      api.request("post", "/api/v1/users", { body: read.body }),
    );
    if (result.ok) {
      onCreated(result.value);
      return;
    }
    if (Object.keys(result.error.fields).some((field) => field.startsWith("group_hids"))) {
      await groupsGone();
    }
  }

  /**
   * A group was refused as not there: the groups are read again, and one deleted since
   * the form was read is said so by its name, its box taken away and unticked, so that
   * Create can be pressed again with what else is on the form.
   */
  async function groupsGone() {
    try {
      const now = await api.request("get", "/api/v1/user-groups", {});
      const names = goneGroups(groups.data ?? [], now, groupHids);
      if (names.length === 0) return;
      const there = new Set(now.map((group) => group.hid));
      setGroupHids((was) => was.filter((hid) => there.has(hid)));
      setGone(names);
      groups.reload();
    } catch {
      // Not read: the server's refusal stands at the groups.
    }
  }

  return (
    <section className="panel t-panel" aria-labelledby="new-user">
      <h2 id="new-user">New user</h2>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={NEW_USER_FIELDS} />
        <TextField
          label="Username"
          name="username"
          value={username}
          onChange={(typed) => {
            setUsername(typed);
            setLabel((was) => followUsername(was, typed));
          }}
          required
          maxLength={64}
          autoComplete="off"
          hint={accountWords(kind).newUsernameHint}
          error={fields.username}
        />
        <RadioGroupField
          label="Kind"
          name="kind"
          options={KINDS.map((one) => ({
            value: one,
            label: one === "service" ? "Service account" : kindWord(one),
          }))}
          value={kind}
          onChange={(chosen) => {
            setFound({});
            const next = KINDS.find((one) => one === chosen) ?? "person";
            setKind(next);
            // An agent is never Admin: the role is chosen again.
            if (next === "agent" && role === "admin") setRole("");
          }}
          hint={kindHint(kind)}
          error={fields.kind}
          disabled={action.busy}
        />
        {kind === "agent" && (
          <PersonUserField
            label="Person answerable"
            name="answerable_hid"
            value={answerableHid}
            onChange={(hid) => {
              setFound({});
              setAnswerableHid(hid);
            }}
            blank={NOBODY_CHOSEN}
            required
            hint="The person the agent answers to, who must hold a role. The agent gets no more than that role; its tokens are refused while the person has none."
            error={fields.answerable_hid}
            disabled={action.busy}
          />
        )}
        {!service && (
          <div className="onboard-part" data-testid="new-user-contact">
            <CheckField
              label="Also a contact"
              name="also_contact"
              checked={alsoContact}
              onChange={(ticked) => {
                setFound({});
                setAlsoContact(ticked);
                // The operator stands for the contact: without one there is none.
                if (!ticked) setAlsoOperator(false);
              }}
              hint="The person, whose name, email and numbers the user shows. Not selected, lists show its username until it has a contact."
            />
            {alsoContact && (
              <PersonChooser
                legend="The person"
                name="new-user"
                ways={["new", "contact"]}
                wayLabels={{ new: "A new contact", contact: "A contact there is" }}
                choice={person}
                onChange={(next) => {
                  setFound({});
                  setPerson(next);
                }}
                errors={fields}
                organization
                hint="A contact is one user's at most."
                disabled={action.busy}
              />
            )}
          </div>
        )}
        {!service && (
          <div className="onboard-part" data-testid="new-user-operator">
            <CheckField
              label="Also an operator"
              name="also_operator"
              checked={alsoOperator}
              onChange={(ticked) => {
                setAlsoOperator(ticked);
                // An operator stands for a contact, made or chosen with it.
                if (ticked) setAlsoContact(true);
              }}
              hint="The label under which the person looks after items, groups and places. Clear it for somebody who looks after none."
              error={fields.operator}
            />
            {alsoOperator && (
              <div className="fields onboard-operator">
                <TextField
                  label="Label"
                  name="operator_label"
                  value={label.label}
                  onChange={(typed) => setLabel((was) => typeLabel(was, typed))}
                  maxLength={40}
                  autoComplete="off"
                  hint="The username until it is typed over: at most 40 characters, with no semicolon. It is what lists and reports show."
                  error={fields.label}
                  disabled={action.busy}
                />
                <ColourPicker
                  id="new-user-colour"
                  label="Colour"
                  name="operator_colour"
                  value={colour}
                  onChange={setChosenColour}
                  sample={label.label.trim() || username.trim()}
                  hint={NEXT_COLOUR_HINT}
                  error={fields.colour}
                  disabled={action.busy}
                />
              </div>
            )}
          </div>
        )}
        <SelectField
          label="Role"
          name="role"
          value={role}
          onChange={setRole}
          hint={
            kind === "agent"
              ? "An agent may be made with no role; its tokens are refused until it has one. It is never Admin, and holds no more than the role of its person."
              : service
                ? "A service account may be made with no role; its tokens are refused until it has one."
                : "Give a role here, or by a group selected below that grants one. An account with no role cannot sign in."
          }
          error={fields.role}
        >
          <option value="">No role</option>
          {rolesFor(kind).map((name) => (
            <option key={name} value={name}>
              {roleLabel(name)}
            </option>
          ))}
        </SelectField>
        <Problem error={groups.error} />
        <CheckGroupField
          label="Groups"
          name="group_hids"
          options={(groups.data ?? []).map((group) => ({
            value: group.hid,
            label: `${group.name} (${groupGrants(group.roles)})`,
          }))}
          value={groupHids}
          onChange={setGroupHids}
          empty={groups.data ? "No group yet." : LOADING}
          hint="The user is put in each group selected, and holds the roles it grants."
          error={gone.length > 0 ? goneWords(gone) : fields.group_hids}
          disabled={action.busy}
        />
        <TextAreaField
          label="Notes"
          name="notes"
          value={notes}
          onChange={setNotes}
          maxLength={10000}
          hint="What the account is for, who asked for it, when it is to end."
          error={fields.notes}
          disabled={action.busy}
        />
        {!service && (
          <GenerateCode onMade={setAccessCode} disabled={action.busy}>
            <TextField
              label="Access code"
              name="access_code"
              value={accessCode}
              onChange={setAccessCode}
              maxLength={200}
              autoComplete="off"
              hint={accessCodeHint(leastCodeLength(settings.data))}
              error={fields.access_code}
            />
          </GenerateCode>
        )}
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy}>
            Create user
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={
              [username, notes, accessCode, role, answerableHid].some((one) => one !== "") ||
              groupHids.length > 0 ||
              personTyped(person) ||
              label.label !== label.filled ||
              chosenColour !== null
            }
            saving={action.busy}
            done={action.done}
          />
        </p>
      </form>
    </section>
  );
}
