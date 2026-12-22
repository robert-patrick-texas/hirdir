// Purchase requests, their lines, and receiving. A request and its lines are not
// inventory: receiving a line says which items arrived, and the server makes them. What
// has arrived on a line and what is still to come are counted by the server.

import type { Schemas } from "../api/client";
import { all, any, type FilterNode } from "./filter";
import type { Option } from "./patch";
import { saved, WHOLE_NUMBER } from "./words";

export type PurchaseRequest = Schemas["PurchaseRequestOut"];
export type PurchaseLine = Schemas["PurchaseLineOut"];
export type Arrived = Schemas["Arrived"];

/** What a person says of a request. The delivery that completes it says Received. */
export const REQUEST_STATUSES: readonly Option[] = [
  { value: "draft", label: "Draft" },
  { value: "pending", label: "Pending" },
  { value: "ordered", label: "Ordered" },
  { value: "received", label: "Received" },
  { value: "cancelled", label: "Cancelled" },
];

export function requestPath(hid: string): string {
  return `/purchases/${encodeURIComponent(hid)}`;
}

/**
 * The lines an item may be put on, by what was typed: the reference of the request, or a
 * part of the PID of the line's model or of another spelling of it, as the box that
 * arrived may name it (P-337). A line is typed as it is named too, `RITM0012345/2`: the
 * request is what is searched for, and the number of the line. Blank text is no search.
 */
export function lineSearch(typed: string): FilterNode | null {
  const value = typed.trim().slice(0, 200);
  if (value === "") return null;
  const [reference = "", number = ""] = value.split("/");
  const requested: FilterNode = {
    field: "request.reference",
    op: "contains",
    value: reference.trim() || value,
  };
  // A PID may hold a / too, with a number after it: it is looked for either way (P-397).
  const matched = any(
    /^\d{1,6}$/.test(number.trim())
      ? {
          and: [requested, { field: "line", op: "eq", value: Number.parseInt(number.trim(), 10) }],
        }
      : requested,
    { field: "catalog.pid", op: "contains", value },
    { field: "catalog.pid_aliases", op: "contains", value },
  );
  // A line that is not tracked takes no item, so it is not offered to one.
  return all(matched, { field: "tracked", op: "eq", value: true });
}

/**
 * The items that arrived on a line, in the grid of items: a retired or draft one among
 * them, as Received counts it. It left those out (P-397).
 */
export function arrivedPath(lineHid: string): string {
  return `/items?filter=${encodeURIComponent(`purchase_line_hid:eq:${lineHid}`)}&minor=1&archived=1&drafts=1`;
}

/**
 * The items on a line that are of another model than the line's, which 0.6.0 let in, in
 * the grid of items. The line counts them as the item list does, drafts, retired items
 * and items in Archived left out, so the grid holds as many rows as the line says.
 */
export function mismatchedPath(lineHid: string): string {
  const filter = `purchase_line_hid:eq:${lineHid} purchase_line_mismatch:eq:true`;
  return `/items?filter=${encodeURIComponent(filter)}&minor=1`;
}

/** What is said of an item that is on a line of another model than its own. */
export const MISMATCH_NOTE =
  "It is on a line of another model than its own. Give it the line's model, where that is what it is, or name the line it arrived on, or none.";

/** What tells one arrived item from another: every item needs one of the three. */
export type ArrivedBy = "serial_number" | "asset_tag" | "name";

export const ARRIVED_BY: ReadonlyArray<Option & { value: ArrivedBy }> = [
  { value: "serial_number", label: "Serial numbers" },
  { value: "asset_tag", label: "Asset tags" },
  { value: "name", label: "Names" },
];

export function isArrivedBy(value: string): value is ArrivedBy {
  return ARRIVED_BY.some((by) => by.value === value);
}

export interface ArrivedRead {
  /** The items that are known by something: a serial number, an asset tag or a name. */
  items: Arrived[];
  /** How many more arrived that nothing is known of yet. */
  quantity: number;
  /** Both together: how many items the receipt makes. */
  total: number;
  /** What is wrong with what was typed, found before anything is sent. Blank for nothing. */
  error: string;
  /** What is wrong with the count, said beside its input. Blank for nothing. */
  countError: string;
}

/**
 * What was said of a delivery, as what to receive: the items that are known by
 * something, one to a line, and a count of those that nothing is known of yet, each of
 * which the server names for its line. A blank line is passed over. The same serial
 * number, asset tag or name twice is a mistake of typing, and more than the line still
 * expects is refused by the server anyway: both are said here, before anything is sent.
 */
export function arrivedOf(
  text: string,
  by: ArrivedBy,
  count: string,
  pending: number,
): ArrivedRead {
  const values = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const items = values.map((value) => ({ [by]: value }) as Arrived);
  const typed = count.trim();
  const counted = /^\d{1,6}$/.test(typed);
  const quantity = counted ? Number.parseInt(typed, 10) : 0;
  const read = (error: string, countError = ""): ArrivedRead => ({
    items,
    quantity,
    total: items.length + quantity,
    error,
    countError,
  });
  if (typed !== "" && !counted) return read("", WHOLE_NUMBER);
  if (items.length + quantity === 0) {
    return read(
      "Say what arrived: one item to a line, or how many arrived that nothing is known of yet.",
    );
  }
  const seen = new Set<string>();
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) return read(`${value} is there twice.`);
    seen.add(key);
  }
  if (items.length + quantity > pending) {
    return read(
      pending === 0
        ? "Nothing more is expected on this line. Raise its quantity first."
        : `${items.length + quantity} items are more than the ${pending} this line still expects. Raise its quantity first.`,
    );
  }
  return read("");
}

/**
 * The part of the body of a receipt that says what arrived: the items that are known,
 * the count of those that are not, or both. What there is none of is left out.
 */
export function receiptOf(read: Pick<ArrivedRead, "items" | "quantity">): {
  items?: Arrived[];
  quantity?: number;
} {
  return {
    ...(read.items.length > 0 ? { items: read.items } : {}),
    ...(read.quantity > 0 ? { quantity: read.quantity } : {}),
  };
}

/**
 * What is said beneath the quantity of a line that is there: how low it goes. A line is
 * not removed. One that is no longer wanted is lowered to what arrived, and to 0 where
 * nothing did (P-397).
 */
export function quantityHint(received: number): string {
  return received === 0
    ? "0 or more. To take back a line no longer wanted, make it 0."
    : `Never below the ${received} that arrived. To take back a line no longer wanted, lower it to that.`;
}

/**
 * How the next line of a request will be named: by the number after its highest, as the
 * server gives it. A file or a tool may have numbered its lines 10, 20 and 30 (P-397).
 */
export function nextLineName(
  request: Pick<PurchaseRequest, "reference"> & {
    lines: ReadonlyArray<Pick<PurchaseLine, "line">>;
  },
): string {
  const highest = Math.max(0, ...request.lines.map((line) => line.line));
  return `${request.reference}/${highest + 1}`;
}

/**
 * Why nothing can be received on a line, or blank when something can: a request that is
 * a draft or cancelled receives nothing, and neither does a line with nothing to come.
 */
export function notReceivable(
  line: Pick<PurchaseLine, "request_status" | "pending_quantity"> &
    Partial<Pick<PurchaseLine, "tracked">>,
): string {
  if (line.tracked === false) {
    return "The line is not tracked: it has no model, and takes no item. Give it a model to track it.";
  }
  if (line.request_status === "draft") return "The request is a draft: it receives nothing yet.";
  if (line.request_status === "cancelled") return "The request is cancelled: it receives nothing.";
  if (line.pending_quantity <= 0) {
    return "Everything on this line has arrived. To receive more, raise its quantity.";
  }
  return "";
}

/** A model as a line names it: the vendor, then the PID. A line with no model is not
 * tracked, and is named by the part number procurement gave it. */
export function lineModel(line: Pick<PurchaseLine, "catalog" | "part_number">): string {
  if (line.catalog === null) {
    return line.part_number ?? "";
  }
  return [line.catalog.vendor, line.catalog.pid].filter(Boolean).join(" ");
}

/**
 * What is said of a line that is not tracked: one with no model, as procurement buys
 * cable ties or a monitor beside the network equipment (D-172).
 */
export const NOT_TRACKED_NOTE =
  "Not tracked: the line has no model of the catalog. It takes no item, is in no count, and the request does not wait for it. Give it a model to track it.";

/** A line as a sentence names what it is of: its model, or its part number and that it is not tracked. */
export function lineWhat(
  line: Pick<PurchaseLine, "catalog" | "part_number" | "description" | "tracked">,
): string {
  if (line.tracked && line.catalog) return lineModel(line);
  const named = line.part_number || line.description || "a part";
  return `${named}, not tracked`;
}

/** What becomes of the items that have arrived on a line whose model is corrected (D-171). */
export type OnCorrection = "follow" | "stay";

export const ON_CORRECTION: ReadonlyArray<Option & { value: OnCorrection }> = [
  {
    value: "follow",
    label: "They follow: each is given the corrected model as well",
  },
  {
    value: "stay",
    label: "They stay as they are, and are marked as of another model than their line's",
  },
];

/** What each answer means, said beside the question. */
export const ON_CORRECTION_NOTE =
  "Follow gives the corrected model to every item on the line that is not retired, in one change, each with its own audit event. Each item then inherits from the corrected model. Stay leaves each item its model, and marks it as of another model than its line, to look at one by one.";

/**
 * Whether a change of a line asks what becomes of the items on it: where items have
 * arrived and the model chosen is another than the line has. The server refuses such a
 * change without the answer.
 */
export function asksWhatFollows(
  line: Pick<PurchaseLine, "catalog_entry_hid" | "received_quantity">,
  chosen: unknown,
): boolean {
  if (line.received_quantity <= 0) return false;
  const wanted = typeof chosen === "string" ? chosen : "";
  return wanted !== "" && wanted !== (line.catalog_entry_hid ?? "");
}

/**
 * Why the model of a line cannot be taken off, or blank where it can: a line keeps a
 * model while anything has arrived on it, and one with none has nothing to take off.
 */
export function modelStays(
  line: Pick<PurchaseLine, "catalog_entry_hid" | "received_quantity">,
): string {
  if (line.catalog_entry_hid === null) return "";
  if (line.received_quantity > 0) {
    return `${line.received_quantity === 1 ? "An item has" : `${line.received_quantity} items have`} arrived on it, so it keeps a model: it can be corrected to another, and not taken off.`;
  }
  return "";
}

/** What a change of a line did, said once it is taken: above all, what its model became. */
export function savedText(
  before: Pick<PurchaseLine, "name" | "received_quantity">,
  after: Pick<PurchaseLine, "name" | "catalog" | "part_number">,
  sent: Pick<Schemas["PurchaseLinePatch"], "catalog_entry_hid" | "items">,
): string {
  if (!("catalog_entry_hid" in sent)) return saved(after.name);
  if (sent.catalog_entry_hid === null) {
    return `${after.name} is no longer tracked: its model was removed. It takes no item, and the request does not wait for it.`;
  }
  const model = lineModel(after);
  const arrived = before.received_quantity;
  const them =
    arrived === 1 ? "The item that arrived on it" : `The ${arrived} items that arrived on it`;
  if (sent.items === "follow") {
    return `${after.name} is of ${model} now. ${them} ${arrived === 1 ? "follows" : "follow"}: each that is not retired is of ${model} as well.`;
  }
  if (sent.items === "stay") {
    return `${after.name} is of ${model} now. ${them} ${arrived === 1 ? "keeps its" : "keep their"} model, and ${arrived === 1 ? "is" : "are"} marked as of another model than the line's, to be looked at one by one.`;
  }
  return `${after.name} is of ${model} now, and tracked.`;
}
