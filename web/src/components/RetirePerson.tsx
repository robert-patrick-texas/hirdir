// 0.9.14: the confirmation of a retirement, shared by the pages of a user, of a contact
// and of an operator (P-291, P-297). The three are one person's and travel together: the
// confirmation reads who is linked afresh, lists each linked record that is not retired
// with Retire ticked from the start, asks of each label one of four, and sends the one
// request. It holds the one rule before anything is sent: a contact is not retired while
// its account or a label stands on it. A refusal is said here, with the records it
// names, and nothing chosen is lost. And Bring back of an account, with its retired
// contact and that contact's labels (P-298).

import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import type { ApiError } from "../api/client";
import { useAuth } from "../auth";
import { agentRoleWords, bringBackRoleHint, rolesFor } from "../lib/accounts";
import { toApiError, useAction, useLoad } from "../lib/hooks";
import {
  type AgentAction,
  agentsToSay,
  backChanged,
  blockedWords,
  bringBackBody,
  bringBackOffer,
  type Choices,
  contactGoes,
  contactUses,
  goWords,
  handedTo,
  held,
  keptChoices,
  LINKED_LABELS,
  LIST_CHANGED,
  type Linked,
  nothingLinked,
  notSaidLead,
  type On,
  type OperatorAction,
  operatorUses,
  othersOf,
  ownAccountGoes,
  refusedAgents,
  refusedHandOvers,
  refusedRows,
  retireBody,
  retiredWords,
  rowOf,
  sameOthers,
  startChoices,
  userState,
} from "../lib/linked";
import { briefMark } from "../lib/onboarding";
import {
  type BroughtBack,
  readLinked,
  readVersion,
  sendBringBack,
  sendRetire,
} from "../lib/person";
import { allows, roleLabel } from "../lib/roles";
import { ContactField } from "./ContactField";
import { CheckField, RadioGroupField, SelectField } from "./Field";
import { OperatorMark } from "./Operator";
import { PersonUserField } from "./PersonUserField";
import type { Picked } from "./PickField";
import { Problem } from "./Problem";

interface DialogProps {
  title: string;
  testId: string;
  /** The button that opened it: the focus goes back there when it closes. */
  opener: RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
  children: ReactNode;
}

/** A modal dialog open from the start, which stays open until the page takes it away. */

/** Whether a refusal is for what was said of the linked records, and not as stale. */
function refusedForLinked(error: ApiError): boolean {
  return !error.stale && (error.status === 409 || error.status === 422);
}
function PersonDialog({ title, testId, opener, onCancel, children }: DialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // Closed before it is taken out of the page, and not after: a dialog that is taken
  // away while open leaves the focus on nothing, and the keyboard at the top of the
  // page (review 4). The focus goes back to the button that opened it, where that is
  // still there, as a confirmation of ConfirmButton gives it back.
  useLayoutEffect(() => {
    const shown = dialog.current;
    const button = opener.current;
    if (shown && !shown.open) shown.showModal();
    return () => {
      shown?.close();
      button?.focus();
    };
  }, [opener]);
  return (
    // Escape closes the dialog as Cancel does.
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      className="person-dialog"
      data-testid={testId}
      onCancel={onCancel}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </dialog>
  );
}

interface RetirePersonProps {
  /** The record that is retired: which of the three it is, and its HID. */
  on: On;
  /** The version of the record the page shows. */
  rowVersion: number;
  /** The button that asks: "Retire contact", "Release". */
  label: string;
  /** The question: "Retire Kim Lee?". */
  title: string;
  /** What is said where nothing is linked: the plain confirmation of the page. */
  children: ReactNode;
  /** What is said whatever is linked: that it is the reader's own account. */
  note?: string | undefined;
  disabled?: boolean;
  /** The retirement was done: what the page says of it. */
  onRetired: (text: string) => void;
}

/** Retire one of the three records of a person, saying what becomes of the others. */
export function RetirePerson(props: RetirePersonProps) {
  const { label, title, disabled, onRetired } = props;
  // Each press opens the confirmation anew: who is linked is read afresh.
  const [turn, setTurn] = useState(0);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={opener}
        type="button"
        className="danger"
        disabled={disabled}
        onClick={() => {
          setTurn((count) => count + 1);
          setOpen(true);
        }}
      >
        {label}
      </button>
      {open && (
        <PersonDialog
          title={title}
          testId="retire-person"
          opener={opener}
          onCancel={() => setOpen(false)}
        >
          <RetireAsk
            key={turn}
            {...props}
            turn={turn}
            onCancel={() => setOpen(false)}
            onRetired={(text) => {
              setOpen(false);
              onRetired(text);
            }}
          />
        </PersonDialog>
      )}
    </>
  );
}

interface RetireAskProps extends RetirePersonProps {
  turn: number;
  onCancel: () => void;
}

function RetireAsk(props: RetireAskProps) {
  const { on, rowVersion, label, children, note, turn, onCancel, onRetired } = props;
  const auth = useAuth();
  const admin = allows(auth.user.role, "admin");
  const read = useLoad(`retire linked ${on.kind} ${on.hid} ${turn}`, (signal) =>
    readLinked(on, signal),
  );
  // What is chosen, of the records as they were last read: kept when they are read again.
  const [asked, setAsked] = useState<{ linked: Linked; choices: Choices } | null>(null);
  // A refusal has the list read again (review 3). Where it then holds other records
  // than it did, somebody changed what is linked while this was open: that is said, in
  // place of the refusal, which was of a list that is no longer so.
  const [rereading, setRereading] = useState(false);
  const [changed, setChanged] = useState(false);
  // The version the retirement is sent with: the page's, until somebody else changes
  // the record and it is read again here. The page is not asked to read it: that
  // would take this confirmation away, with what was chosen (review 7).
  const [version, setVersion] = useState(rowVersion);
  // 0.9.25: a newer version that the page reads meanwhile is taken in, which takes away a
  // stale refusal, and what was chosen stays (P-374 (1)).
  const [given, setGiven] = useState(rowVersion);
  if (rowVersion !== given) {
    setGiven(rowVersion);
    if (rowVersion > version) setVersion(rowVersion);
  }
  const [reread, setReread] = useState(false);
  const [rereadError, setRereadError] = useState<ApiError | null>(null);
  if (read.data && asked?.linked !== read.data) {
    if (asked && rereading) {
      setChanged(!sameOthers(on, asked.linked, read.data));
      setRereading(false);
    }
    setAsked({
      linked: read.data,
      choices: asked
        ? keptChoices(on, asked, read.data, admin)
        : startChoices(on, read.data, admin),
    });
  }
  // What is still to be chosen, said at its row before anything is sent.
  const [found, setFound] = useState<Record<string, string>>({});
  // 0.9.17: the names of the people chosen to hand a label to, by the HID of their
  // contact, so that the button names each (P-314).
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const action = useAction(version, on.hid);

  const linked = asked?.linked;
  const choices = asked?.choices;
  const plain = linked ? nothingLinked(on, linked) : false;
  const blocked = linked ? blockedWords(on, linked, admin) : null;
  // Where the server names records that were not listed, they are listed now, and the
  // box says so with each as a link: what it says of each field is not said again.
  const unlisted = (action.error?.dependsOn.length ?? 0) > 0;
  const fields = action.error?.fields ?? {};
  // A list that is being read again, or has changed, is not said the server's words of
  // the list it was. Of one that stands, they are said at the rows: of the labels, at
  // the hand-over the server refused, to somebody retired or gone since.
  const refused =
    unlisted || rereading || changed || !linked || !choices
      ? { rows: {}, shown: ["linked.user", "linked.contact", "linked.operators", "linked.agents"] }
      : refusedRows(fields, refusedHandOvers(fields["linked.operators"], on, linked, choices));
  // 0.9.17: what the server says of an agent handed over, at its row (P-316).
  const agentsRefused =
    unlisted || rereading || changed || !linked || !choices
      ? { rows: {}, shown: [] }
      : refusedAgents(fields, on, linked, choices);
  const rows: Readonly<Record<string, string | undefined>> = {
    ...refused.rows,
    ...agentsRefused.rows,
    ...found,
  };

  function choose(next: Choices) {
    if (!linked) return;
    setFound({});
    setAsked({ linked, choices: held(on, linked, next, admin) });
  }

  async function retire() {
    if (!linked || !choices) return;
    const built = retireBody(on, linked, choices, version, admin);
    if (!built.ok) {
      action.clear();
      setFound(built.errors);
      return;
    }
    setFound({});
    setChanged(false);
    setReread(false);
    const result = await action.run(() => sendRetire(on, built.body));
    if (result.ok) {
      // Whoever retires their own account is signed out by it.
      if (ownAccountGoes(on, linked, choices, admin, auth.user.hid)) auth.signOut();
      else onRetired(retiredWords(on, linked, choices, admin, handedTo(choices, names)));
      return;
    }
    // What is linked may be other than it was when this opened, a record added, parted
    // or retired since: the list is read again, with what was chosen kept.
    if (refusedForLinked(result.error)) {
      setRereading(true);
      read.reload();
    }
  }

  /** Read the record and its list again, here, and go on with what was chosen. */
  async function readAgain() {
    setRereadError(null);
    try {
      setVersion(await readVersion(on));
    } catch (thrown) {
      setRereadError(toApiError(thrown));
      return;
    }
    action.clear();
    setReread(true);
    setRereading(true);
    read.reload();
  }

  return (
    <>
      <div className="dialog-body">
        <Problem error={read.error} />
        <Problem error={rereadError} />
        <Problem
          error={changed && !unlisted ? null : action.error}
          shown={[...refused.shown, ...agentsRefused.shown]}
          onReload={() => void readAgain()}
          labels={LINKED_LABELS}
          dependsLead={notSaidLead}
        />
        {reread && !changed && !action.error && (
          <p className="alert alert-info" data-testid="confirm-reread">
            Read again, with what was chosen kept. Check it, then press again.
          </p>
        )}
        {changed && !unlisted && (
          <p className="alert alert-info" data-testid="retire-list-changed">
            {LIST_CHANGED}
          </p>
        )}
        {read.loading && !linked && (
          <p role="status" className="muted">
            Reading what is linked…
          </p>
        )}
        {linked && plain && children}
        {linked && choices && !plain && (
          <RetireRows
            on={on}
            linked={linked}
            choices={choices}
            admin={admin}
            ownHid={auth.user.hid}
            rows={rows}
            disabled={action.busy || blocked !== null}
            onChoose={choose}
            onNamed={(picked) => setNames((was) => ({ ...was, [picked.hid]: picked.name }))}
          />
        )}
        {blocked && (
          <p className="alert alert-error" data-testid="retire-blocked">
            {blocked}
          </p>
        )}
        {linked && note && (
          <p data-testid="retire-note">
            <strong>{note}</strong>
          </p>
        )}
      </div>
      <p className="actions">
        <button type="button" onClick={onCancel} disabled={action.busy}>
          {blocked ? "Close" : "Cancel"}
        </button>
        {!blocked && (
          <button
            type="button"
            className="danger"
            data-testid="retire-go"
            onClick={() => void retire()}
            disabled={action.busy || !linked}
          >
            {/* What it will do, as the ticks stand, each record named (review 9, P-314);
                the page's own words where nothing is linked. */}
            {linked && choices && !plain ? goWords(on, linked, choices, admin, names) : label}
          </button>
        )}
      </p>
    </>
  );
}

interface RetireRowsProps {
  on: On;
  linked: Linked;
  choices: Choices;
  admin: boolean;
  /** The account of whoever asks: its retirement signs them out. */
  ownHid: string;
  /** What is said at a row: a choice still to make, or what the server refused. */
  rows: Readonly<Record<string, string | undefined>>;
  disabled: boolean;
  onChoose: (next: Choices) => void;
  /** A person was chosen to hand a label to: the button names them. */
  onNamed: (picked: Picked) => void;
}

/** What a label may become, in the words of the page of an operator. */
const ACTIONS: ReadonlyArray<{ value: OperatorAction; label: string }> = [
  { value: "retire", label: "Release" },
  { value: "hand_over", label: "Hand over to" },
  { value: "open", label: "Leave open" },
  { value: "keep", label: "Keep" },
];

/** 0.9.17: what an agent of the person may become (P-316). */
const AGENT_ACTIONS: ReadonlyArray<{ value: AgentAction; label: string }> = [
  { value: "retire", label: "Retire" },
  { value: "hand_over", label: "Hand to another person" },
];

function agentHint(action: AgentAction): string {
  return action === "retire"
    ? "Retired with the person: its tokens are revoked, and it keeps naming the person it was answerable to."
    : "Answerable to another person from now on: it holds no more than their role.";
}

function actionHint(action: OperatorAction, person: string): string {
  if (action === "retire") {
    return "The label is retired: what it is on has the operator of the next level up, or none.";
  }
  if (action === "hand_over") return "Another person is behind the label from now on.";
  if (action === "open") return "The label stays on all of it, with nobody behind it.";
  return `${person || "The person"} stays behind the label.`;
}

/** Each linked record that is not retired, with what is asked of it. */
function RetireRows(props: RetireRowsProps) {
  const { on, linked, choices, admin, ownHid, rows, disabled, onChoose, onNamed } = props;
  const others = othersOf(on, linked);
  const going = contactGoes(on, linked, choices);
  const person = linked.contact?.name ?? "";
  return (
    <div className="person-rows" data-testid="retire-rows">
      <p className="person-lead">
        {on.kind === "operator" ? "This label is" : "This is"} one of the records of one person. Say
        what becomes of each of the others: what is ticked is retired with it, in one change.
      </p>
      {others.user && (
        <div className="person-row" data-row="user">
          <CheckField
            label={`Retire the account ${others.user.username}`}
            name="linked_user"
            checked={choices.user}
            onChange={(ticked) => onChoose({ ...choices, user: ticked })}
            disabled={disabled || !admin || going}
            hint={
              !admin
                ? `An Admin retires an account: ${others.user.username} stays, and so its contact stays.`
                : going
                  ? "It is retired with its contact: an account does not stand on a retired contact. To keep it, keep the contact."
                  : "Ticked, it signs in no longer and leaves its groups and its role. Unticked, it stays as it is."
            }
            error={rows[rowOf("user")]}
          />
          <p className="person-about">
            {admin ? (
              <Link to={`/admin/users/${encodeURIComponent(others.user.hid)}`}>
                {others.user.username}
              </Link>
            ) : (
              <span className="mono">{others.user.username}</span>
            )}{" "}
            · {roleLabel(others.user.role)} · {userState(others.user)}
          </p>
          {choices.user && others.user.hid === ownHid && (
            <p data-testid="retire-own">
              <strong>
                This is your own account: you are signed out at once, and cannot sign in again.
              </strong>
            </p>
          )}
        </div>
      )}
      {others.contact && (
        <div className="person-row" data-row="contact">
          <CheckField
            label={`Retire the contact ${others.contact.name}`}
            name="linked_contact"
            checked={choices.contact}
            onChange={(ticked) => onChoose({ ...choices, contact: ticked })}
            disabled={disabled || (others.user !== null && !admin)}
            hint={
              others.user !== null && !admin
                ? "It stays: a contact is not retired while its account stands on it."
                : "Ticked, the records that name it keep it and show it as retired. Unticked, it stays as it is."
            }
            error={rows[rowOf("contact")]}
          />
          <p className="person-about">
            <Link to={`/contacts/${encodeURIComponent(others.contact.hid)}`}>
              {others.contact.name}
            </Link>{" "}
            · {contactUses(others.contact.uses)}
          </p>
        </div>
      )}
      {others.operators.map((operator) => {
        const choice = choices.operators[operator.hid] ?? { action: "retire", contactHid: "" };
        const set = (next: { action: OperatorAction; contactHid: string }) =>
          onChoose({ ...choices, operators: { ...choices.operators, [operator.hid]: next } });
        return (
          <div
            className="person-row"
            data-row="operator"
            data-operator={operator.hid}
            key={operator.hid}
          >
            <p className="person-about">
              <OperatorMark mark={briefMark(operator)} /> · {operatorUses(operator.uses)}
            </p>
            <div className="person-choice">
              <RadioGroupField
                label={`The label ${operator.label}`}
                name={`linked_operator_${operator.hid}`}
                // With the contact going, no label is kept: Keep is not offered.
                options={ACTIONS.filter((one) => !(going && one.value === "keep"))}
                value={choice.action}
                onChange={(value) =>
                  set({
                    ...choice,
                    action: ACTIONS.find((one) => one.value === value)?.value ?? "retire",
                  })
                }
                hint={actionHint(choice.action, person)}
                error={
                  choice.action === "hand_over" ? undefined : rows[rowOf("operator", operator.hid)]
                }
                disabled={disabled}
              />
            </div>
            {/* Kept in the page while another choice is on show, so that the person
                chosen is still there when Hand over to is chosen again. */}
            <div hidden={choice.action !== "hand_over"} className="person-hand-over">
              <ContactField
                label={`Person to hand ${operator.label} over to`}
                name={`hand_over_${operator.hid}`}
                value={choice.contactHid}
                onChange={(hid) => set({ ...choice, contactHid: hid })}
                onPicked={(picked) => {
                  if (picked) onNamed(picked);
                }}
                blank="Nobody chosen"
                error={
                  choice.action === "hand_over" ? rows[rowOf("operator", operator.hid)] : undefined
                }
                disabled={disabled}
              />
            </div>
          </div>
        );
      })}
      {/* 0.9.17: each agent answerable to the account, while the account goes: retired
          with it, ticked from the start, or handed to another person (P-316). */}
      {agentsToSay(on, linked, choices).map((agent) => {
        const choice = choices.agents[agent.hid] ?? { action: "retire", userHid: "" };
        const set = (next: { action: AgentAction; userHid: string }) =>
          onChoose({ ...choices, agents: { ...choices.agents, [agent.hid]: next } });
        const row = rowOf("agent", agent.hid);
        const retired = on.kind === "user" ? on.hid : (others.user?.hid ?? "");
        return (
          <div className="person-row" data-row="agent" data-agent={agent.hid} key={agent.hid}>
            <p className="person-about">
              <Link to={`/admin/users/${encodeURIComponent(agent.hid)}`}>{agent.username}</Link> ·
              agent · {agentRoleWords(agent.role)} · {userState(agent)}
            </p>
            <div className="person-choice">
              <RadioGroupField
                label={`The agent ${agent.username}`}
                name={`linked_agent_${agent.hid}`}
                options={AGENT_ACTIONS}
                value={choice.action}
                onChange={(value) =>
                  set({
                    ...choice,
                    action: AGENT_ACTIONS.find((one) => one.value === value)?.value ?? "retire",
                  })
                }
                hint={agentHint(choice.action)}
                error={choice.action === "hand_over" ? undefined : rows[row]}
                disabled={disabled}
              />
            </div>
            <div hidden={choice.action !== "hand_over"} className="person-hand-over">
              <PersonUserField
                label={`Person to hand ${agent.username} to`}
                name={`hand_agent_${agent.hid}`}
                value={choice.userHid}
                onChange={(hid) => set({ ...choice, userHid: hid })}
                onPicked={(picked) => {
                  if (picked) onNamed(picked);
                }}
                leaveOut={retired ? [retired] : []}
                blank="Nobody chosen"
                error={choice.action === "hand_over" ? rows[row] : undefined}
                disabled={disabled}
              />
            </div>
          </div>
        );
      })}
      {(others.contact !== null || on.kind === "contact") && (
        <p className="hint" data-testid="retire-rule">
          A contact is not retired while its account or a label stands on it.{" "}
          {going
            ? "With the contact retired, its account is retired too, and each label is released, handed over or left open: Keep is not offered."
            : "The contact stays: its account and each label are kept or not, as chosen."}
        </p>
      )}
    </div>
  );
}

interface BringBackUserProps {
  user: {
    hid: string;
    username: string;
    row_version: number;
    kind: string;
    answerable?: { hid: string; username: string; name: string; record_status: string } | null;
  };
  disabled?: boolean;
  /** The account is back: the user, and its new access code, shown once. */
  onBroughtBack: (answer: BroughtBack) => void;
}

/**
 * Bring a retired account back (P-296, P-298): with its contact where that is retired,
 * ticked and needed unless the contact is taken off first, and the retired labels of
 * that contact, each unticked. The account is active again with a new access code, the
 * role chosen and no group. 0.9.15: the role is asked for, and a person is not brought
 * back without one, since an account with none does not sign in; a service account may
 * be brought back with none (P-299).
 */
export function BringBackUser({ user, disabled, onBroughtBack }: BringBackUserProps) {
  const [turn, setTurn] = useState(0);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={opener}
        type="button"
        disabled={disabled}
        onClick={() => {
          setTurn((count) => count + 1);
          setOpen(true);
        }}
      >
        Bring back
      </button>
      {open && (
        <PersonDialog
          title={`Bring ${user.username} back?`}
          testId="bring-back-user"
          opener={opener}
          onCancel={() => setOpen(false)}
        >
          <BringBackAsk
            key={turn}
            user={user}
            turn={turn}
            onCancel={() => setOpen(false)}
            onBroughtBack={(answer) => {
              setOpen(false);
              onBroughtBack(answer);
            }}
          />
        </PersonDialog>
      )}
    </>
  );
}

interface BringBackAskProps extends BringBackUserProps {
  turn: number;
  onCancel: () => void;
}

function BringBackAsk({ user, turn, onCancel, onBroughtBack }: BringBackAskProps) {
  const read = useLoad(`bring back linked ${user.hid} ${turn}`, (signal) =>
    readLinked({ kind: "user", hid: user.hid }, signal),
  );
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [role, setRole] = useState("");
  const person = user.kind === "person";
  // 0.9.17: an agent comes back answerable to its person, or to another chosen here; one
  // whose person is retired is given another (P-316).
  const agent = user.kind === "agent";
  const [answerable, setAnswerable] = useState("");
  // The person it is answerable to as last read: the page's, until a refusal names them,
  // as retired since the page was read; then the account is read again (review 6).
  const [itsPerson, setItsPerson] = useState(user.answerable ?? null);
  const personGone = agent && itsPerson?.record_status === "retired";
  const linked = read.data;
  const offer = linked ? bringBackOffer(linked) : null;
  // A refusal has the list read again. Where it then offers something else than it did,
  // as when somebody else brought the contact back meanwhile, that is said in place of
  // the refusal: its reason was at a row that is no longer there (review 5).
  const [sentWith, setSentWith] = useState<Linked | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  // The version it is sent with: the page's, until it is read again here (review 7).
  const [version, setVersion] = useState(user.row_version);
  // 0.9.25: a newer version that the page reads meanwhile is taken in, which takes away a
  // stale refusal, and what was chosen stays (P-374 (1)).
  const [given, setGiven] = useState(user.row_version);
  if (user.row_version !== given) {
    setGiven(user.row_version);
    if (user.row_version > version) setVersion(user.row_version);
  }
  const action = useAction(version, user.hid);
  const [reread, setReread] = useState(false);
  const [rereadError, setRereadError] = useState<ApiError | null>(null);
  if (sentWith && linked && linked !== sentWith) {
    setChanged(backChanged(sentWith, linked));
    setSentWith(null);
  }
  const refused =
    sentWith || changed
      ? { rows: {}, shown: ["linked.contact", "linked.operators"] }
      : refusedRows(action.error?.fields ?? {});
  const roleRefused = sentWith || changed ? undefined : action.error?.fields.role;

  async function bringBack() {
    if (!linked) return;
    setChanged(null);
    setReread(false);
    const body = bringBackBody(linked, ticked, version, role, answerable);
    const result = await action.run(() => sendBringBack(user.hid, body));
    if (result.ok) onBroughtBack(result.value);
    // A contact retired, or brought back, since this was opened: the list is read again.
    else if (refusedForLinked(result.error)) {
      setSentWith(linked);
      read.reload();
      // An agent's person retired since: it is read again, and another is asked for.
      if (agent) void readPerson();
    }
  }

  /** Read again whom the agent is answerable to. */
  async function readPerson() {
    try {
      const now = await api.request("get", "/api/v1/users/{hid}", { path: { hid: user.hid } });
      setItsPerson(now.answerable);
    } catch {
      // Not read: the refusal says what there is to say.
    }
  }

  /** Read the account and what is linked again, here, and go on with what was ticked. */
  async function readAgain() {
    setRereadError(null);
    try {
      setVersion(await readVersion({ kind: "user", hid: user.hid }));
    } catch (thrown) {
      setRereadError(toApiError(thrown));
      return;
    }
    action.clear();
    setReread(true);
    if (linked) setSentWith(linked);
    read.reload();
  }

  return (
    <>
      <div className="dialog-body">
        <Problem error={read.error} />
        <Problem error={rereadError} />
        <Problem
          error={changed ? null : action.error}
          shown={[...refused.shown, "role", "answerable_hid"]}
          onReload={() => void readAgain()}
          labels={LINKED_LABELS}
          // The record a refusal of the person names is that person, not a duplicate.
          {...(action.error?.fields.answerable_hid !== undefined
            ? { existingLead: "The person it was answerable to:" }
            : {})}
        />
        {reread && !changed && !action.error && (
          <p className="alert alert-info" data-testid="confirm-reread">
            Read again, with what was chosen kept. Check it, then press again.
          </p>
        )}
        {changed && (
          <p className="alert alert-info" data-testid="bring-back-changed">
            {changed}
          </p>
        )}
        {read.loading && !linked && (
          <p role="status" className="muted">
            Reading what is linked…
          </p>
        )}
        {offer && (
          <div className="person-rows" data-testid="bring-back-rows">
            <p className="person-lead">
              {person
                ? "The account is active again, with a new access code, which is shown once, and the role chosen. It has no group until an Admin gives it one."
                : "The account is active again, with the role chosen, or none. It has no group and no token until an Admin gives them."}
            </p>
            <div className="person-row" data-row="role">
              <SelectField
                label="Role"
                name="role"
                value={role}
                onChange={setRole}
                required={person}
                hint={bringBackRoleHint(user.kind)}
                error={roleRefused}
                disabled={action.busy}
              >
                <option value="">{person ? "Choose a role" : "No role"}</option>
                {rolesFor(user.kind).map((name) => (
                  <option key={name} value={name}>
                    {roleLabel(name)}
                  </option>
                ))}
              </SelectField>
            </div>
            {agent && (
              <div className="person-row" data-row="answerable">
                <PersonUserField
                  label="Answerable to"
                  name="answerable_hid"
                  value={answerable}
                  onChange={setAnswerable}
                  required={false}
                  blank={
                    itsPerson && !personGone ? `${itsPerson.name}, as before` : "Nobody chosen"
                  }
                  leaveOut={itsPerson ? [itsPerson.hid] : []}
                  hint={
                    personGone
                      ? `${itsPerson?.username ?? "Its person"} is retired: choose the person the agent is answerable to from now on.`
                      : "Left as it is, the agent is answerable to the person it was; or choose another."
                  }
                  error={sentWith || changed ? undefined : action.error?.fields.answerable_hid}
                  disabled={action.busy}
                />
              </div>
            )}
            {offer.contact && (
              <div className="person-row" data-row="contact">
                <CheckField
                  label={`Bring back the contact ${offer.contact.name}`}
                  name="linked_contact"
                  checked
                  onChange={() => {}}
                  disabled
                  hint="An account does not stand on a retired contact: the two are brought back together. To bring the account back alone, take its contact away first, under The person."
                  error={refused.rows[rowOf("contact")]}
                />
              </div>
            )}
            {offer.operators.map((operator) => (
              <div
                className="person-row"
                data-row="operator"
                data-operator={operator.hid}
                key={operator.hid}
              >
                <CheckField
                  label={`Bring back the label ${operator.label}`}
                  name={`linked_operator_${operator.hid}`}
                  checked={ticked.includes(operator.hid)}
                  onChange={(yes) =>
                    setTicked((was) =>
                      yes
                        ? [...was.filter((hid) => hid !== operator.hid), operator.hid]
                        : was.filter((hid) => hid !== operator.hid),
                    )
                  }
                  disabled={action.busy}
                  hint={`Ticked, it is on everything it was on again: ${operatorUses(operator.uses)}. Leave it unticked where that has gone to somebody else since.`}
                  error={refused.rows[rowOf("operator", operator.hid)]}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="actions">
        <button type="button" onClick={onCancel} disabled={action.busy}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => void bringBack()}
          disabled={
            action.busy || !linked || (person && role === "") || (personGone && answerable === "")
          }
        >
          Bring back
        </button>
      </p>
    </>
  );
}
