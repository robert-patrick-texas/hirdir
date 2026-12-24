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

// How many fields a line of the trail names, and how long a value in it may be.
const FIELDS_NAMED = 3;
const VALUE_SHOWN = 40;

/** The name of a field in words: `a_location_hid` is "a location". */
function fieldWords(field: string): string {
  return field.replace(/_hid$/, "").replaceAll("_", " ");
}

/** A value short enough for a line, or null: no list, no record and no HID. */
function shortValue(value: unknown): string | null {
  if (value !== null && value !== undefined && typeof value === "object") return null;
  const text = formatValue(value);
  return text.length > VALUE_SHOWN || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-/.test(text) ? null : text;
}

/**
 * What an event changed, as one line of words (P-402): the one field with what it was and what
 * it is, or the names of the fields, the first of them with its value where it names the record.
 * The values are on demand beneath it.
 */
export function changesWords(
  changes: ReadonlyArray<Readonly<Record<string, unknown>>> | null | undefined,
): string {
  const named = (changes ?? []).flatMap(
    (change): Array<Readonly<Record<string, unknown>>> =>
      typeof change.field === "string" && change.field !== ""
        ? [change]
        : Object.entries(change).map(([field, value]) => ({ field, new: value })),
  );
  const words = named.map((change) => {
    const field = fieldWords(String(change.field));
    const [was, is] = [shortValue(change.old), shortValue(change.new)];
    if (is === null || change.new === null || change.new === undefined) return field;
    if (NAMES.has(String(change.field)) && !change.old) return `${field} ${is}`;
    return named.length === 1 && was !== null && "old" in change
      ? `${field}: ${was} → ${is}`
      : field;
  });
  // What names the record comes first.
  const order = [...words.keys()].sort(
    (one, other) =>
      Number(NAMES.has(String(named[other]?.field))) - Number(NAMES.has(String(named[one]?.field))),
  );
  // A name with its value takes the room of two fields.
  const hasName = named.some((change) => NAMES.has(String(change.field)));
  const shown = order
    .slice(0, hasName ? FIELDS_NAMED - 1 : FIELDS_NAMED)
    .map((place) => words[place]);
  const more = words.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
}

/** The fields that name a record. */
const NAMES: ReadonlySet<string> = new Set([
  "name",
  "hostname",
  "number",
  "label",
  "username",
  "title",
  "file_name",
  "key",
]);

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
