// 0.9.14: the user, the contact and the operators of one person, retired together or
// parted first (P-291, P-297), and brought back by an Admin (P-298). The server answers
// who a record belongs to in `linked`, and a retirement says what becomes of each linked
// record. This holds what the confirmation works out before anything is sent: what is
// asked of each record, the one rule it holds, the request, and where a refusal is said.

import type { Schemas } from "../api/client";

/** The account of a person, as `linked` answers it. */
export type LinkedUser = Schemas["LinkedUser"];

/** The contact a person is, as `linked` answers it, with how much names it. */
export type LinkedContact = Schemas["LinkedContact"];

/** A label of a person, as `linked` answers it, with how much it is given to. */
export type LinkedOperator = Schemas["LinkedOperator"];

/** The person a record belongs to: `GET /users|contacts|operators/{hid}/linked`. */
export type Linked = Schemas["Person"];

/** Which of the three a page is of. */
export type PersonKind = "user" | "contact" | "operator";

/** The record a retirement is asked on: it is retired, and is not said in `linked`. */
export interface On {
  kind: PersonKind;
  hid: string;
}

/** What becomes of a label: released, handed over, left open, or kept. */
export type OperatorAction = "retire" | "hand_over" | "open" | "keep";

export interface OperatorChoice {
  action: OperatorAction;
  /** The contact a label is handed over to, or blank while none is chosen. */
  contactHid: string;
}

/** 0.9.17: what becomes of an agent of the person (P-316): retired, or handed over. */
export type AgentAction = "retire" | "hand_over";

export interface AgentChoice {
  action: AgentAction;
  /** The person an agent is handed to, by the HID of their account, or blank. */
  userHid: string;
}

/** What the confirmation holds of each linked record. */
export interface Choices {
  /** Retire is ticked for the account. */
  user: boolean;
  /** Retire is ticked for the contact. */
  contact: boolean;
  /** What becomes of each label, by its HID. */
  operators: Readonly<Record<string, OperatorChoice>>;
  /** What becomes of each agent of the account, by its HID, while the account goes. */
  agents: Readonly<Record<string, AgentChoice>>;
}

/** What `linked` of a retirement says. */
export type LinkedSaid = Schemas["Linked"];

/** What a retire route takes: the version, and what becomes of each linked record. */
export type RetireBody = Schemas["Retirement"];

function standing(record: { hid: string; record_status: string } | null, on: On): boolean {
  return record !== null && record.record_status !== "retired" && record.hid !== on.hid;
}

/**
 * The linked records a retirement has to say something of: those that are not retired,
 * other than the one it is asked on.
 */
export function othersOf(on: On, linked: Linked): Linked {
  return {
    user: linked.user && standing(linked.user, on) ? linked.user : null,
    contact: linked.contact && standing(linked.contact, on) ? linked.contact : null,
    operators: linked.operators.filter((operator) => standing(operator, on)),
    agents: linked.agents.filter((agent) => standing(agent, on)),
  };
}

/**
 * 0.9.17: whether the account of the person is retired by what is asked, by its own
 * route or ticked: the agents answerable to it are then to be said (P-316), and not
 * otherwise, since an agent is said only where its person goes.
 */
export function accountGoes(on: On, linked: Linked, firm: Choices): boolean {
  if (on.kind === "user") return true;
  return othersOf(on, linked).user !== null && firm.user;
}

/** The agents a retirement has to say something of: those not retired, while the account goes. */
export function agentsToSay(on: On, linked: Linked, firm: Choices): LinkedUser[] {
  return accountGoes(on, linked, firm) ? othersOf(on, linked).agents : [];
}

/** Whether nothing that is not retired is linked: the record is retired by itself, as before. */
export function nothingLinked(on: On, linked: Linked): boolean {
  const others = othersOf(on, linked);
  return (
    others.user === null &&
    others.contact === null &&
    others.operators.length === 0 &&
    others.agents.length === 0
  );
}

/** Whether the contact is retired by what is asked: by its own route, or ticked. */
export function contactGoes(on: On, linked: Linked, choices: Choices): boolean {
  if (on.kind === "contact") return true;
  return othersOf(on, linked).contact !== null && choices.contact;
}

/**
 * Why the retirement cannot be asked by this person at all, or null: a contact is not
 * retired while its account stands on it, and somebody who is no Admin retires no account.
 */
export function blockedWords(on: On, linked: Linked, admin: boolean): string | null {
  const account = othersOf(on, linked).user;
  if (on.kind !== "contact" || admin || account === null) return null;
  return `Only an Admin retires an account, and a contact is not retired while its account stands on it. Ask an Admin to retire ${account.username} with this contact.`;
}

/**
 * The choices held to the one rule (P-291): a contact is not retired while its account
 * or a label stands on it, so with the contact going the account goes too and no label
 * is kept. Somebody who is no Admin retires no account: it is kept, and so its contact is.
 */
export function held(on: On, linked: Linked, choices: Choices, admin: boolean): Choices {
  const others = othersOf(on, linked);
  const accountStays = others.user !== null && !admin;
  const contact = others.contact !== null && choices.contact && !accountStays;
  const going = on.kind === "contact" || contact;
  const operators: Record<string, OperatorChoice> = {};
  for (const operator of others.operators) {
    const was = choices.operators[operator.hid] ?? { action: "retire", contactHid: "" };
    operators[operator.hid] = going && was.action === "keep" ? { ...was, action: "retire" } : was;
  }
  // Retire ticked for each agent from the start, as for every linked record (P-316).
  const agents: Record<string, AgentChoice> = {};
  for (const agent of others.agents) {
    agents[agent.hid] = choices.agents[agent.hid] ?? { action: "retire", userHid: "" };
  }
  return {
    user: others.user !== null && !accountStays && (going || choices.user),
    contact,
    operators,
    agents,
  };
}

/** What the confirmation opens with: Retire ticked for each linked record (P-291). */
export function startChoices(on: On, linked: Linked, admin: boolean): Choices {
  return held(on, linked, { user: true, contact: true, operators: {}, agents: {} }, admin);
}

/**
 * The choices after `linked` was read again, as after a refusal that names a record that
 * was not listed: what was chosen is kept, a record that is new is ticked, as at the
 * start, and one that is gone or retired since is asked nothing.
 */
export function keptChoices(
  on: On,
  was: { linked: Linked; choices: Choices },
  now: Linked,
  admin: boolean,
): Choices {
  const before = othersOf(on, was.linked);
  return held(
    on,
    now,
    {
      user: before.user === null ? true : was.choices.user,
      contact: before.contact === null ? true : was.choices.contact,
      operators: was.choices.operators,
      agents: was.choices.agents,
    },
    admin,
  );
}

/** The row of the confirmation a record has: where a refusal of it is said. */
export function rowOf(kind: PersonKind | "agent", hid = ""): string {
  return kind === "operator" || kind === "agent" ? `${kind} ${hid}` : kind;
}

/**
 * What one Retire sends, or what is still to be chosen, by the row it is said at.
 * Every linked record that is not retired is said, a kept one too, so that nothing
 * changes and nothing is left without being said. With nothing linked, the version alone.
 */
export function retireBody(
  on: On,
  linked: Linked,
  choices: Choices,
  rowVersion: number,
  admin: boolean,
): { ok: true; body: RetireBody } | { ok: false; errors: Record<string, string> } {
  const others = othersOf(on, linked);
  const firm = held(on, linked, choices, admin);
  const errors: Record<string, string> = {};
  const said: LinkedSaid = {};
  if (others.user) said.user = firm.user ? "retire" : "keep";
  if (others.contact) said.contact = firm.contact ? "retire" : "keep";
  if (others.operators.length > 0) {
    said.operators = others.operators.map((operator) => {
      const choice = firm.operators[operator.hid] ?? { action: "retire", contactHid: "" };
      if (choice.action !== "hand_over") return { hid: operator.hid, action: choice.action };
      if (choice.contactHid === "") {
        errors[rowOf("operator", operator.hid)] =
          "Choose the person to hand the label to, or another choice.";
      } else if (choice.contactHid === linked.contact?.hid) {
        // Keep is said only where it is a choice: not with the contact going (review 6).
        errors[rowOf("operator", operator.hid)] = contactGoes(on, linked, firm)
          ? "This is the person behind the label now: choose another person."
          : "This is the person behind the label now: choose another person, or Keep.";
      }
      return { hid: operator.hid, action: "hand_over", contact_hid: choice.contactHid };
    });
  }
  // 0.9.17: each agent of an account that goes, retired or handed to another person.
  const agents = agentsToSay(on, linked, firm);
  if (agents.length > 0) {
    const retired = on.kind === "user" ? on.hid : (others.user?.hid ?? "");
    said.agents = agents.map((agent) => {
      const choice = firm.agents[agent.hid] ?? { action: "retire", userHid: "" };
      if (choice.action === "retire") return { hid: agent.hid, action: "retire" };
      if (choice.userHid === "") {
        errors[rowOf("agent", agent.hid)] =
          "Choose the person the agent is handed to, or Retire it.";
      } else if (choice.userHid === retired) {
        errors[rowOf("agent", agent.hid)] =
          "This is the person who is retired: choose another person, or Retire it.";
      }
      return { hid: agent.hid, action: "hand_over", user_hid: choice.userHid };
    });
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const body: RetireBody = { row_version: rowVersion };
  if (Object.keys(said).length > 0) body.linked = said;
  return { ok: true, body };
}

/**
 * Where a refusal is said: what the server says of `linked.user` and of
 * `linked.contact` at the row of each; and what it says of the labels,
 * `linked.operators`, at the hand-over of each label in `handOvers`, or, with none,
 * above the rows with the rest.
 */
export function refusedRows(
  fields: Readonly<Record<string, string>>,
  handOvers: readonly string[] = [],
): { rows: Record<string, string>; shown: string[] } {
  const rows: Record<string, string> = {};
  const shown: string[] = [];
  for (const kind of ["user", "contact"] as const) {
    const message = fields[`linked.${kind}`];
    if (message === undefined) continue;
    rows[rowOf(kind)] = message;
    shown.push(`linked.${kind}`);
  }
  const labels = fields["linked.operators"];
  if (labels !== undefined && handOvers.length > 0) {
    for (const hid of handOvers) rows[rowOf("operator", hid)] = labels;
    shown.push("linked.operators");
  }
  return { rows, shown };
}

/**
 * Whether words name a username whole (review 16): not as the start of a longer one, as
 * `agent-sync` is of `agent-sync2`. A username is of letters, digits, dots, hyphens and
 * underscores; a dot after it that ends a sentence is no part of it.
 */
function namesWhole(words: string, username: string): boolean {
  const name = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9._-])${name}(?=$|[^A-Za-z0-9._-]|\\.(?:$|\\s))`).test(words);
}

/**
 * 0.9.17: where what the server says of the agents, `linked.agents`, is said: at the
 * hand-over of each agent the sentence names, or, where it names none of them, above the
 * rows with the rest.
 */
export function refusedAgents(
  fields: Readonly<Record<string, string>>,
  on: On,
  linked: Linked,
  choices: Choices,
): { rows: Record<string, string>; shown: string[] } {
  const message = fields["linked.agents"];
  if (message === undefined) return { rows: {}, shown: [] };
  const named = agentsToSay(on, linked, choices).filter(
    (agent) =>
      choices.agents[agent.hid]?.action === "hand_over" && namesWhole(message, agent.username),
  );
  if (named.length === 0) return { rows: {}, shown: [] };
  const rows: Record<string, string> = {};
  for (const agent of named) rows[rowOf("agent", agent.hid)] = message;
  return { rows, shown: ["linked.agents"] };
}

/**
 * What a refusal says of the labels is a sentence of its own, with the labels named in
 * it: it is said as it is, with no name of a field before it.
 */
export const LINKED_LABELS: Readonly<Record<string, string>> = {
  "linked.operators": "",
  "linked.agents": "",
};

/** How much names a contact, said beside it so that the choice is an informed one. */
export function contactUses(uses: number): string {
  if (uses === 0) return "named nowhere";
  return `named by ${uses.toLocaleString("en-US")} ${uses === 1 ? "record" : "records"}`;
}

/** How much a label is given to, said beside it. */
export function operatorUses(uses: number): string {
  if (uses === 0) return "given to nothing";
  return `given to ${uses.toLocaleString("en-US")} ${uses === 1 ? "item, group or place" : "items, groups and places"}`;
}

/** The state of an account in a word: retired, disabled, or active (P-292). */
export function userState(user: { record_status?: string | null; disabled: boolean }): string {
  if (user.record_status === "retired") return "Retired";
  return user.disabled ? "Disabled" : "Active";
}

/** What the record a retirement is asked on is called: a label is released. */
export function nameOf(on: On, linked: Linked): string {
  if (on.kind === "user") return linked.user?.username ?? "the account";
  if (on.kind === "contact") return linked.contact?.name ?? "the contact";
  return linked.operators.find((operator) => operator.hid === on.hid)?.label ?? "the label";
}

function listed(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * What a page says once a retirement is done: the record, and what became of each
 * linked record, as it was asked.
 */
export function retiredWords(
  on: On,
  linked: Linked,
  choices: Choices,
  admin: boolean,
  handedTo: Readonly<Record<string, string>> = {},
): string {
  const others = othersOf(on, linked);
  const firm = held(on, linked, choices, admin);
  const name = nameOf(on, linked);
  const first = on.kind === "operator" ? `${name} was released` : `${name} was retired`;
  const gone: string[] = [];
  const more: string[] = [];
  const kept: string[] = [];
  if (others.user) {
    (firm.user ? gone : kept).push(`the account ${others.user.username}`);
  }
  if (others.contact) {
    (firm.contact ? gone : kept).push(`the contact ${others.contact.name}`);
  }
  for (const operator of others.operators) {
    const choice = firm.operators[operator.hid];
    if (!choice || choice.action === "retire") more.push(`${operator.label} was released`);
    else if (choice.action === "open") more.push(`${operator.label} was left open`);
    else if (choice.action === "hand_over") {
      const to = handedTo[operator.hid];
      more.push(`${operator.label} was handed over${to ? ` to ${to}` : ""}`);
    } else kept.push(`the label ${operator.label}`);
  }
  // 0.9.17: the agents of the account that went with it, or were handed over (P-316).
  for (const agent of agentsToSay(on, linked, firm)) {
    const choice = firm.agents[agent.hid];
    if (!choice || choice.action === "retire") gone.push(`the agent ${agent.username}`);
    else {
      const to = handedTo[agent.hid];
      more.push(`${agent.username} was handed${to ? ` to ${to}` : " over"}`);
    }
  }
  // A sentence that begins with a username or a label begins as that is written.
  const sentences = [gone.length > 0 ? `${first}, with ${listed(gone)}` : first];
  if (more.length > 0) sentences.push(listed(more));
  if (kept.length > 0) {
    const stays = `${listed(kept)} ${kept.length === 1 ? "stays" : "stay"}`;
    sentences.push(`${stays.charAt(0).toUpperCase()}${stays.slice(1)}`);
  }
  return sentences.map((sentence) => `${sentence}.`).join(" ");
}

/** What Bring back of a user offers: its retired contact, and that contact's retired labels. */
export interface BringBackOffer {
  /** The contact, where it is retired: the account is brought back with it. */
  contact: LinkedContact | null;
  /** The retired labels of that contact: none need be brought back. */
  operators: readonly LinkedOperator[];
}

export function bringBackOffer(linked: Linked): BringBackOffer {
  return {
    contact: linked.contact?.record_status === "retired" ? linked.contact : null,
    operators: linked.operators.filter((operator) => operator.record_status === "retired"),
  };
}

/** What `POST /users/{hid}/bring-back` takes. */
export type BringBackBody = Schemas["BringBack"];

/**
 * What one Bring back sends: the account, with its contact where that is retired, since
 * an account does not stand on a retired contact, and the labels ticked.
 */
export function bringBackBody(
  linked: Linked,
  ticked: readonly string[],
  rowVersion: number,
  role = "",
  answerableHid = "",
): BringBackBody {
  const offer = bringBackOffer(linked);
  const said: Schemas["LinkedBack"] = {};
  if (offer.contact) said.contact = "bring_back";
  const operators = offer.operators.filter((operator) => ticked.includes(operator.hid));
  if (operators.length > 0) {
    said.operators = operators.map((operator) => ({ hid: operator.hid, action: "bring_back" }));
  }
  const body: BringBackBody = { row_version: rowVersion };
  if (Object.keys(said).length > 0) body.linked = said;
  // 0.9.15: the role the account is brought back holding, none where none is chosen,
  // which the server refuses for a person (P-299).
  if (role !== "") body.role = role;
  // 0.9.17: an agent's person from then on, where another is chosen (P-316).
  if (answerableHid !== "") body.answerable_hid = answerableHid;
  return body;
}

/** What is said before the linked records a refusal names as not said (P-297). */
export function notSaidLead(count: number): string {
  return count === 1
    ? "Linked, and not listed when this opened. It is listed now: say what becomes of it."
    : `${count.toLocaleString("en-US")} linked, and not listed when this opened. They are listed now: say what becomes of each.`;
}

/**
 * Whether a retirement retires the account of whoever asks for it, by its own route or
 * as a linked record: they are told so before, and are signed out by it.
 */
export function ownAccountGoes(
  on: On,
  linked: Linked,
  choices: Choices,
  admin: boolean,
  ownHid: string,
): boolean {
  if (on.kind === "user") return on.hid === ownHid;
  return othersOf(on, linked).user?.hid === ownHid && held(on, linked, choices, admin).user;
}

/**
 * The retired contact that a label was not brought back onto (P-298), or null: the
 * server answers a `409` on `record_status` that names the contact. The way on is the
 * contact brought back first, or the label brought back with nobody behind it.
 */
export function retiredBehind(
  error: {
    status: number;
    fields: Readonly<Record<string, string>>;
    existing: { record_type: string; hid: string; label: string } | null;
  } | null,
): { hid: string; name: string } | null {
  if (error?.status !== 409 || error.existing?.record_type !== "contact") return null;
  if (error.fields.record_status === undefined) return null;
  return { hid: error.existing.hid, name: error.existing.label };
}

/**
 * Whether two readings of the person hold the same records to be said, each by its kind
 * and its HID: where they do not, somebody changed what is linked while the confirmation
 * was open, and what the server refused was said of a list that is no longer so.
 */
export function sameOthers(on: On, was: Linked, now: Linked): boolean {
  const named = (linked: Linked) => {
    const others = othersOf(on, linked);
    return [
      `user ${others.user?.hid ?? ""}`,
      `contact ${others.contact?.hid ?? ""}`,
      ...others.operators.map((operator) => `operator ${operator.hid}`).sort(),
      ...others.agents.map((agent) => `agent ${agent.hid}`).sort(),
    ].join("\n");
  };
  return named(was) === named(now);
}

/** What a confirmation says where it read its list again, the choices kept. */
export const REREAD = "Read again, your choices kept. Check them, then press again.";

/** What the confirmation says where the list changed under it, in place of the refusal. */
export const LIST_CHANGED = `Linked records changed since this opened. ${REREAD}`;

/**
 * The labels at whose hand-over a refusal of `linked.operators` is said: the server says
 * it of the labels as a whole, in a sentence that names the label, and with the one rule
 * held here it is a hand-over that it refuses, to somebody who is retired or gone since.
 * Those handed over that the sentence names; or, where it names none, each handed over.
 */
export function refusedHandOvers(
  message: string | undefined,
  on: On,
  linked: Linked,
  choices: Choices,
): string[] {
  if (message === undefined) return [];
  const handed = othersOf(on, linked).operators.filter(
    (operator) => choices.operators[operator.hid]?.action === "hand_over",
  );
  const named = handed.filter((operator) => message.includes(operator.label));
  return (named.length > 0 ? named : handed).map((operator) => operator.hid);
}

/**
 * What Bring back says where what it offers changed while it was open, in place of the
 * refusal (review 5), or null where it offers what it did: that the contact is back
 * already, brought back by somebody else, which is why the press was refused; or that
 * the linked records have changed.
 */
export function backChanged(was: Linked, now: Linked): string | null {
  const before = bringBackOffer(was);
  const after = bringBackOffer(now);
  if (before.contact && !after.contact && now.contact?.hid === before.contact.hid) {
    return `Contact ${before.contact.name} already brought back since this opened. Press Bring back again to bring the account back.`;
  }
  const named = (offer: BringBackOffer) =>
    [offer.contact?.hid ?? "", ...offer.operators.map((operator) => operator.hid).sort()].join(" ");
  return named(before) === named(after) ? null : LIST_CHANGED;
}

/**
 * The person each label handed over goes to, by the label's HID, from the names of the
 * people chosen, by the HID of their contact: what the page says once it is done.
 */
export function handedTo(
  choices: Choices,
  names: Readonly<Record<string, string>>,
): Record<string, string> {
  const to: Record<string, string> = {};
  for (const [hid, choice] of Object.entries(choices.operators)) {
    const name = names[choice.contactHid];
    if (choice.action === "hand_over" && name !== undefined) to[hid] = name;
  }
  // 0.9.17: and each agent handed over, to the person named by the HID of their account.
  for (const [hid, choice] of Object.entries(choices.agents)) {
    const name = names[choice.userHid];
    if (choice.action === "hand_over" && name !== undefined) to[hid] = name;
  }
  return to;
}

/**
 * The clauses of a sentence, each a verb and what it is done to: two joined by "and",
 * with a comma before it where either lists more than one record already; more by
 * commas, the last with ", and".
 */
function clauses(parts: ReadonlyArray<{ text: string; many: boolean }>): string {
  if (parts.length <= 1) return parts.map((part) => part.text).join("");
  const [first, second] = parts;
  if (parts.length === 2 && first && second) {
    return first.many || second.many
      ? `${first.text}, and ${second.text}`
      : `${first.text} and ${second.text}`;
  }
  const texts = parts.map((part) => part.text);
  return `${texts.slice(0, -1).join(", ")}, and ${texts[texts.length - 1]}`;
}

/**
 * What the button that goes ahead says (review 9; 0.9.17, P-314): what it does as the
 * ticks stand, each record it changes by what it is and what it is known by, so that
 * nobody retires a person thinking that they release a label. The record the page is of
 * comes first; then the labels released, those handed over, each to the person named in
 * `names` by the HID of their contact, those left open, and the account and the contact
 * retired. A record kept is not named, nothing being done to it.
 * `Release KL and retire contact Kim Lee`;
 * `Release KL, hand KM to Sam Roe, and retire account klee and contact Kim Lee`.
 */
export function goWords(
  on: On,
  linked: Linked,
  choices: Choices,
  admin: boolean,
  names: Readonly<Record<string, string>> = {},
): string {
  const others = othersOf(on, linked);
  const firm = held(on, linked, choices, admin);
  const name = nameOf(on, linked);
  const released: string[] = on.kind === "operator" ? [name] : [];
  const retired: string[] =
    on.kind === "operator" ? [] : [`${on.kind === "user" ? "account" : "contact"} ${name}`];
  const opened: string[] = [];
  // Those handed over, by the person they go to: blank while none is chosen.
  const handed = new Map<string, string[]>();
  if (others.user && firm.user) retired.push(`account ${others.user.username}`);
  if (others.contact && firm.contact) retired.push(`contact ${others.contact.name}`);
  for (const operator of others.operators) {
    const choice = firm.operators[operator.hid] ?? { action: "retire", contactHid: "" };
    if (choice.action === "retire") released.push(operator.label);
    else if (choice.action === "open") opened.push(operator.label);
    else if (choice.action === "hand_over") {
      const to = choice.contactHid === "" ? "" : (names[choice.contactHid] ?? "");
      handed.set(to, [...(handed.get(to) ?? []), operator.label]);
    }
  }
  // 0.9.17: each agent of an account that goes: `retire agent agent-reconcile`, `hand
  // agent-reconcile to Sam Roe` (P-316).
  for (const agent of agentsToSay(on, linked, firm)) {
    const choice = firm.agents[agent.hid] ?? { action: "retire", userHid: "" };
    if (choice.action === "retire") retired.push(`agent ${agent.username}`);
    else {
      const to = choice.userHid === "" ? "" : (names[choice.userHid] ?? "");
      handed.set(to, [...(handed.get(to) ?? []), agent.username]);
    }
  }
  const of = (verb: string, records: readonly string[], after = "") =>
    records.length === 0
      ? []
      : [{ text: `${verb} ${listed(records)}${after}`, many: records.length > 1 }];
  const release = of("release", released);
  const retire = of("retire", retired);
  const parts = [
    ...(on.kind === "operator" ? release : retire),
    ...(on.kind === "operator" ? [] : release),
    ...[...handed].flatMap(([to, labels]) => of("hand", labels, to ? ` to ${to}` : " over")),
    ...of("leave", opened, " open"),
    ...(on.kind === "operator" ? retire : []),
  ];
  const text = clauses(parts);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
