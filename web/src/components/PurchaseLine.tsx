// The line of a purchase request an item arrived on. Receiving a line sets it on each
// item it makes; it may also be set by hand, for an item that was entered before its
// request was, and the item then counts as received on that line.

import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { itemName } from "../lib/format";
import { queryParams } from "../lib/gridQuery";
import { useAction, useHeld, useLoad } from "../lib/hooks";
import { takeKeyboard } from "../lib/keyboard";
import { PICK_LIMIT } from "../lib/pick";
import { fieldErrors } from "../lib/problems";
import { arrivedPath, lineModel, lineSearch, requestPath } from "../lib/purchases";
import { Unsaved } from "./Closing";
import { Part } from "./Part";
import { type Found, PickField, type PickFieldProps } from "./PickField";
import { Problem } from "./Problem";
import { bringIntoView, ChangedMeanwhile } from "./RecordForm";
import { firstField } from "./RowForm";

type Item = Schemas["ItemOut"];

/** The first few purchase lines that match what was typed: by request, or by model. */
async function findLines(typed: string, signal: AbortSignal): Promise<Found | null> {
  const filter = lineSearch(typed);
  if (filter === null) return null;
  const page = await api.request("get", "/api/v1/purchase-lines", {
    query: queryParams({
      filter,
      sort: ["request.reference", "line"],
      limit: PICK_LIMIT,
      offset: 0,
      include_archived: false,
      include_drafts: false,
    }),
    signal,
  });
  return {
    options: page.items.map((line) => ({
      value: line.hid,
      label: `${line.name} · ${lineModel(line)} · ${line.pending_quantity} of ${line.quantity} still to come`,
    })),
    total: page.total,
  };
}

/** A field that holds a line of a purchase request, found by its request or its model. */
export function PurchaseLineField(props: PickFieldProps) {
  return (
    <PickField
      {...props}
      noun={["line", "lines"]}
      how="Type its request's reference, as RITM0012345 or RITM0012345/2, or part of its PID or another spelling."
      find={findLines}
    />
  );
}

/** The model of an item, as the purchase form shows it beside the line. */
function modelText(item: Item): string {
  return item.catalog ? `${item.catalog.vendor} ${item.catalog.pid}` : "";
}

/**
 * The model of the item, beside the line it is put on: an item on a line is of the
 * line's model, so the server refuses a line of another model under this field. It is
 * changed in the form that Edit opens, and not while the item is on a line.
 */
function ItemModel({ item, error }: { item: Item; error: string | undefined }) {
  const model = modelText(item);
  return (
    <div className="field" data-testid="item-model">
      <span className="field-label">Model</span>
      <p className="field-value">{model || <span className="muted">None yet</span>}</p>
      <p className="hint">
        {model
          ? "An item on a line has the line's model: a line of another model is refused. To move it to one, take it off this line, press Edit to give it that model, then name the line."
          : "An item with no model takes the model of the line it is put on."}
      </p>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

/**
 * What is said of an item on a line of another model than its own, which 0.6.0 let in,
 * and how it is put right. The line is read for the name of its model.
 */
function Mismatch({ item }: { item: Item }) {
  const line = item.purchase_line;
  const read = useLoad(`mismatch-line ${line?.hid ?? ""}`, (signal) =>
    line
      ? api.request("get", "/api/v1/purchase-lines/{hid}", { path: { hid: line.hid }, signal })
      : Promise.resolve(null),
  );
  if (!line) return null;
  const its = modelText(item);
  const theirs = read.data ? lineModel(read.data) : "";
  return (
    <div className="warning t-message t-warning" data-testid="purchase-line-mismatch">
      <p>
        <span className="badge t-badge t-attention">Of another model than its line</span>{" "}
        {its ? `${itemName(item)} is ${its}` : `${itemName(item)} has no model`}, and {line.name} is
        a line of {theirs || "another model"}. An earlier release let that in. An item put on a line
        now is of the line&apos;s model.
      </p>
      <p>
        To put it right: where it is of the line&apos;s model, press Edit to give it that model.
        Where it arrived on another line, name that line here, or None where it arrived on none.
      </p>
    </div>
  );
}

interface ItemPurchaseLineProps {
  item: Item;
  mayEdit: boolean;
  onChanged: (text: string) => void;
  onReload: () => void;
}

/** The purchase line an item arrived on, and the form that names another, or none. */
export function ItemPurchaseLine({ item, mayEdit, onChanged, onReload }: ItemPurchaseLineProps) {
  // The keyboard goes into the form as it opens, and back to the button once it has closed.
  const [editing, setEditing] = useState<boolean | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (editing && form.current) bringIntoView(form.current);
  }, [editing]);
  const line = item.purchase_line;
  // 0.9.25: follows the item read again until it is changed here (P-374 (1)). 0.9.27: kept
  // over another's change, it says so (P-384).
  const [chosen, setChosen, undoChosen, meanwhile] = useHeld(
    item.purchase_line_hid ?? "",
    line?.name ?? "",
  );
  const action = useAction(item.row_version, item.hid);
  // The server refuses a line of another model on the model of the item.
  const known = ["purchase_line_hid", "catalog_entry_hid"];
  const refused = fieldErrors(action.error, known).shown;
  const name = itemName(item);

  const holds = chosen !== (item.purchase_line_hid ?? "");

  async function save(event: FormEvent) {
    event.preventDefault();
    const to = chosen === "" ? null : chosen;
    const result = await action.run(() =>
      api.request("patch", "/api/v1/items/{hid}", {
        path: { hid: item.hid },
        body: { row_version: item.row_version, purchase_line_hid: to },
      }),
    );
    if (!result.ok) return;
    // 0.9.25: the part stays as the item is read again, with the form put away (P-374 (1)).
    setEditing(false);
    const now = result.value.purchase_line;
    onChanged(
      now ? `${name} counts as received on ${now.name}.` : `${name} names no purchase line now.`,
    );
  }

  return (
    <Part
      id="purchase-line"
      title="Purchase"
      value={
        <>
          {line ? line.name : "not recorded"}
          {item.purchase_line_mismatch && (
            <span className="badge t-badge t-attention">Of another model than its line</span>
          )}
        </>
      }
    >
      <dl className="facts">
        <dt>Arrived on</dt>
        <dd data-testid="item-purchase-line">
          {line ? (
            <>
              <Link to={requestPath(line.request_hid)}>{line.name}</Link>
              <span className="muted">
                {" "}
                · line {line.line} of the request {line.reference} ·{" "}
              </span>
              <Link to={arrivedPath(line.hid)}>everything that arrived on it</Link>
            </>
          ) : (
            <span className="muted">No line of a purchase request</span>
          )}
        </dd>
        <dt>Delivered on</dt>
        <dd>{item.delivered_on ?? <span className="muted">—</span>}</dd>
      </dl>
      {item.purchase_line_mismatch && <Mismatch item={item} />}
      {mayEdit && !editing && (
        <p className="actions">
          <button
            type="button"
            ref={editing === false ? takeKeyboard : undefined}
            onClick={() => setEditing(true)}
          >
            {line ? "Name another line" : "Name the line it arrived on"}
          </button>
        </p>
      )}
      {mayEdit && editing && (
        <form
          ref={form}
          className="panel t-panel stack"
          onSubmit={save}
          noValidate
          data-testid="set-purchase-line"
        >
          <p className="hint">
            Receiving a line names it on each item it makes. Name it here by hand, and the item
            counts as received on that line. The line must have room for it and be of its model.
          </p>
          <Problem
            error={action.error}
            shown={known}
            onReload={() => {
              undoChosen();
              onReload();
            }}
          />
          <ChangedMeanwhile told={[["Purchase line", meanwhile]]} />
          <div className="fields">
            <PurchaseLineField
              label="Purchase line"
              name="purchase_line_hid"
              value={chosen}
              onChange={(hid) => {
                setChosen(hid);
                // What was pressed goes with the choice, a line that was found or Clear.
                if (form.current) firstField(form.current)?.focus({ preventScroll: true });
              }}
              known={line ? [{ value: line.hid, label: line.name }] : []}
              blank="None"
              hint={meanwhile}
              disabled={action.busy}
              error={refused.purchase_line_hid}
            />
            <ItemModel item={item} error={refused.catalog_entry_hid} />
          </div>
          <p className="actions">
            <button type="submit" className="t-primary" disabled={action.busy || !holds}>
              Save
            </button>
            <button
              type="button"
              disabled={action.busy}
              onClick={() => {
                setEditing(false);
                undoChosen();
                action.clear();
              }}
            >
              Cancel
            </button>
            <Unsaved holds={holds} saving={action.busy} />
          </p>
        </form>
      )}
    </Part>
  );
}
