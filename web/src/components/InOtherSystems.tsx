// 0.9.20: the external systems that show on a record (P-341): a link into each, filled from
// the record by the server, and the record's ID there, which a person enters where hirdir
// knows it from nowhere else, as the ID a building system gives a building. A place, a
// circuit, a carrier network and a vendor have the section for themselves; an item and a
// device group have its table beneath what they are registered with (Registrations.tsx).
// Where no system shows, nothing is shown.

import { type FormEvent, Fragment, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { type Removed, useAction, useHeld, useRemoved } from "../lib/hooks";
import { isWebAddress } from "../lib/links";
import { useSystemsOf } from "../lib/lists";
import { withNote } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { linked, RECORD_TYPE, type RecordSystem, type SystemsOf, systemPath } from "../lib/systems";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { TextField } from "./Field";
import { Part, unreadText } from "./Part";
import { Notice, Problem } from "./Problem";
import { ChangedMeanwhile, useShownRefusal } from "./RecordForm";
import { FormRow, useOpeners } from "./RowForm";

interface SystemLinksProps {
  links: RecordSystem["links"];
  /** What the record is called, and the system, for a screen reader. */
  whose: string;
  system: string;
  /** Why there is none, in the words of the server; null where none is to be expected. */
  noLink: string | null;
}

/** The links of a record into one system, each opening in a new tab. */
export function SystemLinks({ links, whose, system, noLink }: SystemLinksProps) {
  if (links.length === 0) {
    return <span className="muted">{noLink === null ? "—" : `No link: ${noLink}`}</span>;
  }
  return (
    <ul className="system-links">
      {links.map(({ url, label }) => (
        <li key={url}>
          {isWebAddress(url) ? (
            <a href={url} target="_blank" rel="noopener noreferrer">
              {label ?? `Open in ${system}`}
              <span className="visually-hidden">
                {label ? ` in ${system} for ${whose}` : ` for ${whose}`}
              </span>
            </a>
          ) : (
            <span>{url}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

interface InOtherSystemsProps {
  /** The kind of the record, as the address of its list names it. */
  kind: SystemsOf;
  hid: string;
  /** What the record is called. */
  whose: string;
  /** Whether the reader may enter an ID. The server checks every change again. */
  mayEdit: boolean;
  /** The level of the section's heading among those of the page. */
  level?: 2 | 3;
}

/** The section of a place, a circuit, a circuit group or a vendor. */
export function InOtherSystems({ kind, hid, whose, mayEdit, level = 2 }: InOtherSystemsProps) {
  const found = useSystemsOf(kind, hid);
  const openers = useOpeners(found);
  const [done, setDone] = useState("");
  // 0.9.27: an ID that someone else removed meanwhile is said above the table, and the systems are
  // read again (P-386).
  const removed = useRemoved(found.reload);
  const rows = linked(found.data ?? [], mayEdit);
  if (rows.length === 0 && !found.error && !removed.error) return null;
  return (
    <Part
      id="external-systems"
      title="External systems"
      level={level}
      unread={unreadText(found)}
      value={found.data && `${rows.length}`}
      headingRef={openers.opener("heading")}
      data-testid="in-other-systems"
    >
      <Problem error={found.error} />
      <Problem error={removed.error} />
      <Notice text={done} />
      <LinkedSystems
        kind={kind}
        hid={hid}
        whose={whose}
        rows={rows}
        found={found}
        mayEdit={mayEdit}
        onChanged={(text) => {
          setDone(text);
          found.reload();
        }}
        onGone={() => openers.closed("heading", true)}
        onReload={found.reload}
        onRemoved={removed.heard}
      />
    </Part>
  );
}

interface LinkedSystemsProps {
  kind: SystemsOf;
  hid: string;
  whose: string;
  /** The systems to list, as `linked` finds them. */
  rows: readonly RecordSystem[];
  /** What they were read as: the keyboard goes back to a button once they are read again. */
  found: { loading: boolean; data: unknown };
  mayEdit: boolean;
  onChanged: (text: string) => void;
  /** An ID was removed whose row asks for none: the keyboard is to go elsewhere. */
  onGone: () => void;
  onReload: () => void;
  /** 0.9.27: someone else removed an ID meanwhile: what stands above the table says so (P-386). */
  onRemoved: Removed["heard"];
}

/** The systems a record shows a link into, each with the record's ID there. */
export function LinkedSystems(props: LinkedSystemsProps) {
  const { kind, hid, whose, rows, found, mayEdit, onChanged, onGone, onReload } = props;
  const [editing, setEditing] = useState<string | null>(null);
  // The row of its system stays where it asks for an ID, and the form beneath it would too.
  const removed: Removed["heard"] = (error) => {
    setEditing(null);
    props.onRemoved(error);
  };
  const action = useAction(undefined, undefined, removed);
  const openers = useOpeners(found);
  if (rows.length === 0) return null;
  // An ID is asked for where it is of use, and one that is held can be taken away.
  const changes = mayEdit && rows.some((row) => row.takes_external_id || row.external_id);

  /** The ID was changed or removed: the keyboard goes back to the button of its row. */
  function changed(row: RecordSystem, text: string) {
    setEditing(null);
    if (row.takes_external_id) openers.closed(row.system.hid, true);
    else onGone();
    onChanged(text);
  }

  async function remove(row: RecordSystem) {
    const held = row.external_id;
    if (!held) return;
    const result = await action.run(() =>
      api.request("delete", "/api/v1/external-ids/{hid}", { path: { hid: held.hid } }),
    );
    if (result.ok) changed(row, `ID of ${whose} in ${row.system.name} removed.`);
  }

  return (
    <>
      <Problem error={action.error} onReload={onReload} />
      <div className="scroll">
        <table className="linked-systems" data-testid="linked-systems">
          <caption className="visually-hidden">
            The external systems {whose} has a page in, by name
          </caption>
          <thead>
            <tr>
              <th scope="col">System</th>
              <th scope="col">Link</th>
              <th scope="col">Its ID there</th>
              {changes && (
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { system, external_id: held } = row;
              return (
                <Fragment key={system.hid}>
                  <tr data-system={system.name}>
                    <th scope="row">
                      <Link to={systemPath(system.hid)}>{system.name}</Link>
                    </th>
                    <td>
                      <SystemLinks
                        links={row.links}
                        whose={whose}
                        system={system.name}
                        noLink={row.no_link}
                      />
                    </td>
                    <td className="mono">
                      {held ? held.external_id : <span className="muted">—</span>}
                    </td>
                    {changes && (
                      <td className="row-actions">
                        {row.takes_external_id && (
                          <button
                            type="button"
                            ref={openers.opener(system.hid)}
                            aria-label={`${held ? "Change" : "Add"} the ID of ${whose} in ${system.name}`}
                            onClick={() => {
                              action.clear();
                              openers.forget();
                              setEditing((was) => (was === system.hid ? null : system.hid));
                            }}
                          >
                            {held ? "Change" : "Add its ID"}
                          </button>
                        )}
                        {held && (
                          <ConfirmButton
                            label="Remove"
                            hiddenLabel={`the ID of ${whose} in ${system.name}`}
                            title={`Remove the ID of ${whose} in ${system.name}?`}
                            confirmLabel="Remove the ID"
                            onConfirm={() => remove(row)}
                          >
                            <p>
                              This removes the ID {held.external_id} from the record, and the link
                              made from it. The audit trail keeps what it was.
                            </p>
                          </ConfirmButton>
                        )}
                      </td>
                    )}
                  </tr>
                  {changes && editing === system.hid && (
                    <FormRow of={system.name} columns={4}>
                      <ExternalIdForm
                        kind={kind}
                        hid={hid}
                        whose={whose}
                        row={row}
                        onSaved={(text) => changed(row, text)}
                        onCancel={() => {
                          setEditing(null);
                          openers.closed(system.hid);
                        }}
                        onReload={onReload}
                        onRemoved={removed}
                      />
                    </FormRow>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

interface ExternalIdFormProps {
  kind: SystemsOf;
  hid: string;
  whose: string;
  row: RecordSystem;
  onSaved: (text: string) => void;
  onCancel: () => void;
  onReload: () => void;
  onRemoved: Removed["heard"];
}

/**
 * The ID of a record in one system, entered or changed. 0.9.27: it stays while the record's
 * systems are read again, with what was typed; an ID typed over another's change says so,
 * and Reload drops what was typed, as every form does (P-386).
 */
function ExternalIdForm(props: ExternalIdFormProps) {
  const { kind, hid, whose, row, onSaved, onCancel, onReload, onRemoved } = props;
  const { system, external_id: held } = row;
  const [typed, setTyped, undo, meanwhile] = useHeld(
    held?.external_id ?? "",
    held?.external_id ?? "",
  );
  const action = useAction(held?.row_version, held?.hid, held ? onRemoved : undefined);
  const known = ["external_id"];
  const refused = fieldErrors(action.error, known).shown;
  const [form, refusedNow] = useShownRefusal();
  const id = typed.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      held
        ? api.request("patch", "/api/v1/external-ids/{hid}", {
            path: { hid: held.hid },
            body: { row_version: held.row_version, external_id: id },
          })
        : api.request("post", "/api/v1/external-ids", {
            body: {
              system_hid: system.hid,
              record_type: RECORD_TYPE[kind],
              record_hid: hid,
              external_id: id,
            },
          }),
    );
    if (result.ok) onSaved(`${system.name} knows ${whose} as ${id}.`);
    else refusedNow();
  }

  return (
    <section className="panel t-panel" aria-labelledby="external-id" data-testid="external-id">
      <h3 id="external-id">
        The ID of {whose} in {system.name}
      </h3>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem
          error={action.error}
          shown={known}
          labels={{ system_hid: "", record_type: "", record_hid: "" }}
          onReload={() => {
            undo();
            onReload();
          }}
          // Entered by someone else meanwhile: it is the ID, and not another record, that is
          // in the way.
          {...(action.error?.existing?.record_type === "external_id"
            ? { existingLead: "Its ID there:" }
            : {})}
        />
        <ChangedMeanwhile told={[["Its ID there", meanwhile]]} />
        <div className="fields">
          <TextField
            label="Its ID there"
            name="external_id"
            value={typed}
            onChange={setTyped}
            disabled={action.busy}
            required
            maxLength={200}
            autoComplete="off"
            error={refused.external_id}
            hint={withNote(meanwhile, `What ${system.name} calls it.`)}
          />
        </div>
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || id === "" || id === held?.external_id}
          >
            Save
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved holds={id !== (held?.external_id ?? "")} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}
