// 0.9.14: a person's own profile (P-289, P-294, P-295), reached from their name in the
// menu bar, for every role. Three parts, each a form of its own with a button of its
// own, named for the part (Save details, Save KL, Change access code): the
// details of the contact the person is, the label and the colour of each operator they
// are behind, and their access code. Each is changed by a route of the person's own,
// which names no record: the server changes those of whoever is signed in. What the page
// does not change it shows as text: the username, the role and the groups.
//
// 0.9.15: an account that holds no role is not signed in (P-299), so whoever is here
// holds one and reads the settings and the colours, as every page does. Generate beside
// New access code fills both new boxes with a code the server made, shown in clear, and
// once the code is changed it is shown once more, with Copy, as an Admin's forms show
// one (P-300).
//
// 0.9.27: Details names the contact it read, which the server refuses as stale where it is
// no longer the person's own, so that a change is never made to another contact (P-386).

import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { TextField } from "../components/Field";
import { GenerateCode } from "../components/GenerateCode";
import { Notice, Problem } from "../components/Problem";
import { EditForm } from "../components/RecordForm";
import { SameName } from "../components/SameName";
import { SecretBox } from "../components/SecretBox";
import { HelpList } from "../components/WhomToAsk";
import { useAction, useLoad, useTitle } from "../lib/hooks";
import { keyboardToHeading } from "../lib/keyboard";
import { operatorPath, safeColour } from "../lib/operators";
import { helpOf } from "../lib/product";
import {
  type CodeBoxes,
  codeProblems,
  codeWords,
  DETAIL_SPECS,
  minLengthOf,
  NO_CODES,
  OPERATOR_SPECS,
} from "../lib/profile";
import { roleLabel } from "../lib/roles";
import { saved as savedText } from "../lib/words";

type Me = Schemas["MeOut"];
type Contact = NonNullable<Me["contact"]>;
type Operator = Me["operators"][number];

export function Profile() {
  useTitle("Profile");
  const { user, took } = useAuth();

  // The frame read who is signed in when it was loaded, which may be hours ago: the page
  // reads it again as it opens, shows what it has meanwhile, and hands the frame the
  // answer.
  const read = useLoad("profile", (signal) => api.request("get", "/api/v1/auth/me", { signal }));
  const answered = read.data;
  useEffect(() => {
    if (answered) took(answered);
  }, [answered, took]);

  const contact = user.contact;
  const own = contact !== null && contact.record_status !== "retired" ? contact : null;

  // 0.9.27: Reload shows what the person has now. Where what had the keyboard has gone, as the
  // form of a label that is no longer theirs, the heading of the labels takes it, or the page's
  // where they have none (P-386 (5)).
  const parts = [own?.hid, ...user.operators.map((one) => one.hid)].join(" ");
  const shown = useRef(parts);
  useEffect(() => {
    if (shown.current === parts) return;
    shown.current = parts;
    keyboardToHeading(
      document.getElementById("profile-operators") ?? document.querySelector("main h1"),
    );
  }, [parts]);
  return (
    <>
      <h1>Profile</h1>
      <Problem error={read.error} />
      <dl className="facts" data-testid="profile-facts">
        <dt>Username</dt>
        <dd className="mono">{user.username}</dd>
        <dt>Role</dt>
        <dd>{roleLabel(user.role)}</dd>
        <dt>Groups</dt>
        <dd>
          {user.groups.length > 0 ? (
            user.groups.map((group) => group.name).join(", ")
          ) : (
            <span className="muted">—</span>
          )}
        </dd>
      </dl>
      <p className="hint profile-fixed">An Admin changes your username, role and groups.</p>
      {own ? (
        <>
          {/* 0.9.27: not keyed by the contact: given another contact, the form takes it, with
              the keyboard where Reload left it (P-386 (5)). */}
          <Details contact={own} reload={read.reload} />
          <Operators operators={user.operators} reload={read.reload} />
        </>
      ) : (
        <NoContact retired={contact} />
      )}
      <AccessCode username={user.username} />
    </>
  );
}

/**
 * The name, email, numbers and organization of the contact the person is. Only what was
 * changed is sent, with the version the contact was read at; a refusal is shown at its
 * field, an email that another contact has with that contact as a link, and nothing
 * typed is lost.
 */
function Details({ contact, reload }: { contact: Contact; reload: () => void }) {
  const { took } = useAuth();
  const [done, setDone] = useState("");
  // 0.9.17: the name a save sent, where other contacts have it, as the answer counts
  // them (P-315); a save that sends no name says nothing of it.
  const [same, setSame] = useState<{ name: string; others: number } | null>(null);
  const sent = useRef<{ name: string; others: number } | null>(null);
  return (
    <section
      className="profile-part"
      aria-labelledby="profile-details"
      data-testid="profile-details"
    >
      <h2 id="profile-details">Details</h2>
      <p className="hint">Your contact's details, shown wherever you are named.</p>
      <Notice text={done} />
      {same && <SameName name={same.name} others={same.others} whose="own" />}
      <EditForm<Contact, Schemas["OwnContactPatch"]>
        specs={DETAIL_SPECS}
        record={contact}
        save={async (body) => {
          const me = await api.request("patch", "/api/v1/auth/me/contact", {
            body: { ...body, contact_hid: contact.hid },
          });
          sent.current =
            "name" in body && me.contact
              ? { name: me.contact.name, others: me.contact.same_name }
              : null;
          // The frame takes the answer: the name shows on every page at once.
          took(me);
          return me.contact;
        }}
        onSaved={() => {
          setDone(savedText("Your details"));
          setSame(sent.current);
        }}
        onReload={reload}
        submitLabel="Save details"
      />
    </section>
  );
}

/**
 * The operators the person is behind, one after another, each with a form of its own.
 * Somebody behind none has no such part, and a line that says so.
 */
function Operators({ operators, reload }: { operators: readonly Operator[]; reload: () => void }) {
  if (operators.length === 0) {
    return (
      <p className="muted" data-testid="profile-no-operator">
        You are behind no operator.
      </p>
    );
  }
  return (
    <section
      className="profile-part"
      aria-labelledby="profile-operators"
      data-testid="profile-operators"
    >
      <h2 id="profile-operators">{operators.length === 1 ? "Operator" : "Operators"}</h2>
      <p className="hint">
        {operators.length === 1
          ? "The label that stands for you on items, groups and places, and its colour."
          : "The labels that stand for you on items, groups and places, each with its colour."}
      </p>
      {operators.map((operator) => (
        <OperatorPart key={operator.hid} operator={operator} reload={reload} />
      ))}
    </section>
  );
}

/**
 * One operator: its label as a link to its page, and the form of its label and colour.
 */
function OperatorPart({ operator, reload }: { operator: Operator; reload: () => void }) {
  const { took } = useAuth();
  const [done, setDone] = useState("");
  // The label as the server answered the save, for the page to say what was saved.
  const saved = useRef(operator.label);
  const heading = `profile-operator-${operator.hid.replace(/[^A-Za-z0-9_-]/g, "")}`;
  const colour = safeColour(operator.colour);
  return (
    <section
      className="profile-operator"
      aria-labelledby={heading}
      data-testid="profile-operator"
      data-operator={operator.hid}
    >
      <h3 id={heading}>
        {/* The mark of an operator, as the lists show it, its label free to break where
            the page ends: a label may be 40 characters long. */}
        <Link to={operatorPath(operator.hid)} className="profile-operator-name">
          <span
            className="swatch operator-dot"
            aria-hidden="true"
            {...(colour ? { style: { backgroundColor: colour } } : {})}
          />
          {operator.label}
        </Link>
      </h3>
      <Notice text={done} />
      <EditForm<Operator, Schemas["OwnOperatorPatch"]>
        specs={OPERATOR_SPECS}
        record={operator}
        save={async (body) => {
          const me = await api.request("patch", "/api/v1/auth/me/operators/{hid}", {
            path: { hid: operator.hid },
            body,
          });
          took(me);
          const now = me.operators.find((one) => one.hid === operator.hid);
          saved.current = now?.label ?? operator.label;
          return now;
        }}
        onSaved={() => setDone(savedText(`Operator ${saved.current}`))}
        onReload={reload}
        // Named for its operator: somebody behind two has no two buttons of one name.
        submitLabel={`Save ${operator.label}`}
      />
    </section>
  );
}

/**
 * An account with no contact, or one whose contact is retired: the page says so, and
 * whom to ask, as About names them, where the settings name anybody (P-169). An Admin
 * gives an account its contact.
 */
function NoContact({ retired }: { retired: Contact | null }) {
  const about = useLoad("profile whom to ask", (signal) =>
    api.request("get", "/api/v1/about", { signal }),
  );
  const help = about.data ? helpOf(about.data.help) : null;
  return (
    <section aria-label="Your contact" data-testid="profile-no-contact">
      {retired ? (
        <p>
          Your contact, {retired.name}, is retired. Ask an Admin to bring it back, or to give you
          another.
        </p>
      ) : (
        <p>You have no contact. Ask an Admin to give you one.</p>
      )}
      {help && <HelpList help={help} />}
    </section>
  );
}

/**
 * Hold a button until the moment the server said to try again, after too many attempts.
 * `over` is told when a wait that was held ends, for the page to take away the words
 * that said how long it was: they are no longer so.
 */
function useWaiting(until: number, over: () => void): boolean {
  const [held, setHeld] = useState(false);
  const ended = useEffectEvent(over);
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) {
      setHeld(false);
      return;
    }
    setHeld(true);
    const timer = window.setTimeout(() => {
      setHeld(false);
      ended();
    }, left);
    return () => window.clearTimeout(timer);
  }, [until]);
  return held;
}

/**
 * The person's own access code: the code in hand, the new one, and the new one again,
 * all three masked and each named for a password manager. Two new codes that differ are
 * said at the second before anything is sent; a wrong code in hand and a new one that is
 * too short, or the one in hand again, are the server's to say, each at its box (P-300).
 * Changed, the page keeps the new session in place of the old, says so, and empties the
 * boxes. 0.9.15: Generate puts a code the server made in both new boxes, which then show
 * what they hold, so that it can be read and kept; the code in hand is asked for all the
 * same. A made code that was changed to is shown once more, with Copy (P-300).
 */
function AccessCode({ username }: { username: string }) {
  const { adopt } = useAuth();
  const settings = useLoad("profile settings", (signal) =>
    api.request("get", "/api/v1/settings", { signal }),
  );
  const [boxes, setBoxes] = useState<CodeBoxes>(NO_CODES);
  // The code Generate made, while the new boxes show what they hold; and a made code once
  // it is the person's, shown once.
  const [made, setMade] = useState<string | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const [found, setFound] = useState<Record<string, string>>({});
  const [done, setDone] = useState("");
  const [waitUntil, setWaitUntil] = useState(0);
  const action = useAction();
  // The wait over, its words go: "Try again in 2 seconds" is not so once they have passed.
  const waiting = useWaiting(waitUntil, () => {
    if (action.error?.status === 429) action.clear();
  });
  const form = useRef<HTMLFormElement>(null);
  // Where the page says what became of a change: that it was made, or why it was not.
  const said = useRef<HTMLDivElement>(null);
  const [refusals, setRefusals] = useState(0);
  const [changes, setChanges] = useState(0);
  const refused = { ...action.error?.fields, ...found };

  // After too many wrong codes the server says how long to wait: the button is held until then.
  const refusal = action.error;
  useEffect(() => {
    if (refusal?.status === 429 && refusal.retryAfter !== null) {
      setWaitUntil(Date.now() + refusal.retryAfter * 1000);
    }
  }, [refusal]);

  // The boxes and the button are held while a change is sent, so the keyboard is on
  // none of them when the answer comes. A refusal puts it in the first box it is about,
  // and one that is about no box, as a wait, on its words.
  useEffect(() => {
    if (refusals === 0) return;
    const box = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (box ?? said.current)?.focus();
  }, [refusals]);

  // A change that was made puts it on the words that say so, or on the made code, which
  // takes it itself.
  const showing = useRef(false);
  showing.current = kept !== null;
  useEffect(() => {
    if (changes > 0 && !showing.current) said.current?.focus();
  }, [changes]);

  function type(box: keyof CodeBoxes, field: string) {
    return (value: string) => {
      // A new code typed over the made one is a typed code: masked, not shown again, and
      // typed again in the second box, which held the made code and is emptied (review).
      const over = box !== "current" && made !== null;
      setBoxes((was) => ({
        ...was,
        [box]: value,
        ...(over && box === "wanted" ? { again: "" } : {}),
      }));
      setFound(({ [field]: _, ...rest }) => rest);
      if (over) setMade(null);
    };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems = codeProblems(boxes);
    setFound(problems);
    if (Object.keys(problems).length > 0) {
      action.clear();
      setRefusals((count) => count + 1);
      return;
    }
    setDone("");
    const result = await action.run(() =>
      api.request("post", "/api/v1/auth/me/access-code", {
        body: { current_access_code: boxes.current, access_code: boxes.wanted },
      }),
    );
    if (!result.ok) {
      setRefusals((count) => count + 1);
      return;
    }
    // The answer is a session, as signing in answers one: it is kept in place of the one
    // this page had, which the change ended with every other.
    adopt(result.value);
    setKept(made !== null && made === boxes.wanted ? made : null);
    setMade(null);
    setBoxes(NO_CODES);
    setDone("Access code changed. Your other sessions have ended.");
    setChanges((count) => count + 1);
  }

  return (
    <section
      className="profile-part"
      aria-labelledby="profile-access-code"
      data-testid="profile-access-code"
    >
      <h2 id="profile-access-code">Access code</h2>
      <p className="hint" data-testid="profile-code-words">
        {codeWords(minLengthOf(settings.data))}
      </p>
      {/* What became of a change, which takes the keyboard when it is said. */}
      <div className="profile-said" data-testid="profile-said" tabIndex={-1} ref={said}>
        <Notice text={done} />
        <Problem error={action.error} shown={["current_access_code", "access_code"]} />
      </div>
      {kept !== null && (
        <SecretBox
          title="Your new access code"
          secret={kept}
          note="Sign in with this code from now on."
          onDone={() => setKept(null)}
        />
      )}
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        {/* Not shown: it tells a password manager whose code the three boxes are. */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          value={username}
          readOnly
          hidden
        />
        <TextField
          label="Access code you have"
          name="current_access_code"
          type="password"
          value={boxes.current}
          onChange={type("current", "current_access_code")}
          required
          maxLength={200}
          autoComplete="current-password"
          error={refused.current_access_code}
          disabled={action.busy}
        />
        <GenerateCode
          onMade={(code) => {
            setMade(code);
            setKept(null);
            setBoxes((was) => ({ ...was, wanted: code, again: code }));
            setFound(({ access_code: _, access_code_again: __, ...rest }) => rest);
          }}
          disabled={action.busy}
        >
          <TextField
            label="New access code"
            name="access_code"
            type={made === null ? "password" : "text"}
            value={boxes.wanted}
            onChange={type("wanted", "access_code")}
            required
            maxLength={200}
            autoComplete="new-password"
            error={refused.access_code}
            disabled={action.busy}
          />
        </GenerateCode>
        <TextField
          label="New access code again"
          name="access_code_again"
          type={made === null ? "password" : "text"}
          value={boxes.again}
          onChange={type("again", "access_code_again")}
          required
          maxLength={200}
          autoComplete="new-password"
          error={refused.access_code_again}
          disabled={action.busy}
        />
        <p className="actions">
          <button type="submit" className="primary" disabled={action.busy || waiting}>
            Change access code
          </button>
        </p>
      </form>
    </section>
  );
}
