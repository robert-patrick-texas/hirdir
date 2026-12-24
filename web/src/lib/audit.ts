// 0.9.8: what the audit trail on show knows of the records its events name (P-240).

import { formatValue } from "./format";

// What the filters of the Audit page suggest: every action and every kind of record that
// this release writes to the trail, which tests/unit/test_audit_filters.py holds them to
// (0.9.33, P-397). The server matches whatever is typed, listed here or not.
export const ACTIONS: readonly string[] = [
  "access_code_delayed",
  "access_code_refused",
  "add_member",
  "alert_seen",
  "apply",
  "apply_resumed",
  "apply_started",
  "apply_stopped",
  "attach",
  "bring_back",
  "create",
  "delete",
  "detach",
  "download",
  "erase",
  "export",
  "grant_role",
  "kept_answers_checked",
  "preview",
  "preview_failed",
  "previewed",
  "receive",
  "remove_member",
  "renew",
  "replace",
  "replace_content",
  "replacement_removed",
  "reset",
  "retire",
  "revoke",
  "revoke_role",
  "set_access_code",
  "sign_in",
  "sign_in_delayed",
  "sign_in_failed",
  "sign_in_no_role",
  "sign_out_everywhere",
  "transition",
  "update",
];

export const RECORD_TYPES: readonly string[] = [
  "address",
  "agreement",
  "capacity_line",
  "capacity_record",
  "catalog_entry",
  "choice",
  "circuit",
  "circuit_carrier",
  "circuit_contact",
  "circuit_cost",
  "circuit_device",
  "circuit_group",
  "circuit_group_member",
  "contact",
  "contact_assignment",
  "contract",
  "contract_contact",
  "contract_coverage",
  "country",
  "device_group",
  "device_group_member",
  "external_id",
  "external_system",
  "import_job",
  "inventory",
  "item",
  "item_replacement",
  "kept_answers",
  "lifecycle_rule",
  "location",
  "network",
  "operator",
  "owner",
  "owner_member",
  "purchase_line",
  "purchase_request",
  "reference_file",
  "region",
  "registration",
  "service_token",
  "setting",
  "site",
  "state",
  "tag",
  "user",
  "user_group",
  "vendor",
  "vendor_contact",
];

// How long a line of the trail may be, and a value in it, in characters.
const LINE = 64;
const VALUE_SHOWN = 40;

/** The fields that name a record: they come first in a line. */
const NAMES: ReadonlySet<string> = new Set([
  "name",
  "hostname",
  "number",
  "label",
  "username",
  "title",
  "file_name",
  "key",
  "description",
]);

/** The name of a field in words: `a_location_hid` is "a location". */
function fieldWords(field: string): string {
  return field.replace(/_hid$/, "").replaceAll("_", " ");
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === "" || isEmptyList(value);
}

function isEmptyList(value: unknown): boolean {
  return Array.isArray(value) && value.length === 0;
}

/** A value short enough for a line, or null: no list, no record and no HID. */
function shortValue(value: unknown): string | null {
  if (isBlank(value)) return formatValue(null);
  if (typeof value === "object") return null;
  const text = formatValue(value);
  return text.length > VALUE_SHOWN || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-/.test(text) ? null : text;
}

/** What was put into a list of plain values and what was taken out, "+ lab, − core", or null. */
function listWords(was: unknown, is: unknown): string | null {
  const lists = [was, is].map((value) => (isBlank(value) ? [] : value));
  const plain = lists.every(
    (list) => Array.isArray(list) && list.every((one) => shortValue(one) !== null && !isBlank(one)),
  );
  if (!plain || !lists.some((list) => (list as unknown[]).length > 0)) return null;
  const [before, after] = lists.map((list) => (list as unknown[]).map(formatValue)) as [
    string[],
    string[],
  ];
  const marked = (mark: string, all: string[]) => all.map((one) => `${mark} ${one}`);
  return [
    ...marked(
      "+",
      after.filter((one) => !before.includes(one)),
    ),
    ...marked(
      "−",
      before.filter((one) => !after.includes(one)),
    ),
  ].join(", ");
}

/** One field in words. `made` is that every field of the event was blank before it. */
function changeWords(change: Readonly<Record<string, unknown>>, made: boolean): string {
  const field = fieldWords(String(change.field));
  const { old: was, new: is } = change;
  if (Array.isArray(was) || Array.isArray(is)) {
    const list = listWords(was, is);
    if (list) return `${field}: ${list}`;
  }
  const [before, after] = [shortValue(was), shortValue(is)];
  if (before === null || after === null) {
    if (made) return field;
    return `${field} ${isBlank(was) ? "set" : isBlank(is) ? "cleared" : "changed"}`;
  }
  return made ? `${field} ${after}` : `${field}: ${before} → ${after}`;
}

/**
 * What an event changed, as one line of words (P-402): what each field was and what it is, as
 * many as a line has room for, those that name the record first, and how many more there are. A
 * record that was made gives its values alone; one that was removed, what they were. A field
 * that was blank and stays so is not counted. Every value is on demand beneath the line.
 */
export function changesWords(
  changes: ReadonlyArray<Readonly<Record<string, unknown>>> | null | undefined,
): string {
  if (!changes || changes.length === 0) return "";
  const named = changes
    .flatMap(
      (change): Array<Readonly<Record<string, unknown>>> =>
        typeof change.field === "string" && change.field !== ""
          ? [change]
          : Object.entries(change).map(([field, value]) => ({ field, new: value })),
    )
    .filter((change) => !(isBlank(change.old) && isBlank(change.new)));
  if (named.length === 0) return "no value";
  const made = named.length > 1 && named.every((change) => isBlank(change.old));
  // Those that name the record, then those whose value is shown, then the others.
  const rank = (change: Readonly<Record<string, unknown>>) => {
    if (NAMES.has(String(change.field))) return 0;
    return shortValue(change.old) === null || shortValue(change.new) === null ? 2 : 1;
  };
  const words = [...named]
    .sort((one, other) => rank(one) - rank(other))
    .map((change) => changeWords(change, made));
  const shown: string[] = [];
  for (const one of words) {
    if (shown.length > 0 && [...shown, one].join(", ").length > LINE) break;
    shown.push(one);
  }
  const more = words.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
}

/** The action of the event in which an Admin deleted a record. */
const DELETE = "delete";

interface Named {
  action: string;
  record_type: string;
  record_hid?: string | null;
}

function recordKey(kind: string, hid: string): string {
  return `${kind} ${hid}`;
}

/**
 * The records that the events held say were deleted: those of an event of the action
 * `delete`, by kind and HID. Every event of such a record names a record that is not
 * there, however early it is. A record deleted in an event not held is not known here.
 */
export function deletedRecords(events: readonly Named[]): ReadonlySet<string> {
  const gone = new Set<string>();
  for (const event of events) {
    if (event.action === DELETE && event.record_hid) {
      gone.add(recordKey(event.record_type, event.record_hid));
    }
  }
  return gone;
}

/** True where the events held say that the record an event names was deleted. */
export function isDeleted(gone: ReadonlySet<string>, event: Named): boolean {
  return (
    Boolean(event.record_hid) && gone.has(recordKey(event.record_type, event.record_hid ?? ""))
  );
}

/**
 * 0.9.14: an account as the list of who acted offers it (P-296): its username, a
 * retired one marked, since what it did is still in the trail. 0.9.17: an agent marked
 * with the person answerable for it, `agent-reconcile (agent, for sam)` (P-316).
 */
export function actorLabel(user: {
  username: string;
  record_status?: string | null;
  kind?: string;
  answerable?: { username: string; record_status?: string | null } | null;
}): string {
  const retired = user.record_status === "retired";
  if (user.kind !== "agent") return retired ? `${user.username} (retired)` : user.username;
  // Review 11: of an agent, which of the two is retired is said, the agent or its person.
  const agent = retired ? "retired agent" : "agent";
  const person = user.answerable;
  if (!person) return `${user.username} (${agent})`;
  const gone = person.record_status === "retired" ? ", who is retired" : "";
  return `${user.username} (${agent}, for ${person.username}${gone})`;
}

/** Who acted, as an event answers it (P-316 (6)). */
export interface Acted {
  actor_hid: string | null;
  actor_name: string | null;
  actor_kind?: string | null;
  for_hid?: string | null;
  for_name?: string | null;
}

/**
 * Who made a change, as a history writes it (P-316 (6)): the username, and of an agent
 * the person it was answerable to then, `agent-reconcile for sam`; null for the system.
 */
export function actorWords(event: Acted): string | null {
  if (!event.actor_name) return null;
  if (event.actor_kind === "agent" && event.for_name) {
    return `${event.actor_name} for ${event.for_name}`;
  }
  return event.actor_name;
}

/** The kind of account that acted, as the trail is narrowed to it. */
export type ActorKind = "person" | "service" | "agent";

/** The kinds of account the Audit page narrows the trail to, by who acted (P-316). */
export const ACTOR_KINDS: ReadonlyArray<{ value: ActorKind | ""; label: string }> = [
  { value: "", label: "Any" },
  { value: "person", label: "People" },
  { value: "service", label: "Service accounts" },
  { value: "agent", label: "Agents" },
];

/** The kind of account an address narrows the trail to, or blank for any. */
export function actorKindOf(given: string | null | undefined): ActorKind | "" {
  return ACTOR_KINDS.find((one) => one.value !== "" && one.value === given)?.value ?? "";
}
