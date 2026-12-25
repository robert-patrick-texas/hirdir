// The changes made to one reference, for the Inventory role (P-160, P-162): its title,
// kind and notes, and the address of a link; a new edition of a file, which replaces it
// on every record it is on; more records to put it on; taking it off the record the page
// is of; and erasing it from every record at once. The server checks the role of each.

import { type FormEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Schemas } from "../api";
import { plural } from "../lib/format";
import { offersReload, type Removed, useAction } from "../lib/hooks";
import { Keys, withKey } from "../lib/idempotency";
import { choiceOptions } from "../lib/options";
import type { FieldSpec } from "../lib/patch";
import {
  erasureText,
  KIND_LIST,
  MAX_TITLE,
  type Reference,
  recordPage,
  refusalOf,
  refusedText,
  sizeText,
} from "../lib/references";
import { removeFrom, saved as savedText } from "../lib/words";
import { Unsaved } from "./Closing";
import { ConfirmButton } from "./ConfirmButton";
import { SelectField } from "./Field";
import { Problem } from "./Problem";
import { EditForm } from "./RecordForm";
import { findRecords } from "./referenceFiles";
import { type Offer, SearchPicker } from "./SearchPicker";

type Choice = Schemas["ChoiceOut"];

/** A heading of the level a part of the page needs. */
export function Heading(props: { level: Level; id?: string; children: ReactNode }) {
  const Tag = `h${props.level}` as const;
  return <Tag id={props.id}>{props.children}</Tag>;
}

/** The level of a heading. */
export type Level = 2 | 3 | 4 | 5 | 6;
/** The level of the heading beneath one. */
export function beneath(level: Level): Level {
  return Math.min(level + 1, 6) as Level;
}

interface KindFieldProps {
  choices: readonly Choice[] | undefined;
  value: string;
  onChange: (value: string) => void;
  name: string;
  disabled?: boolean;
  error?: string | undefined;
  label?: string;
}

/** The kind of a reference, from the editable list `reference_kind`. It is required. */
export function KindField(props: KindFieldProps) {
  const { choices, value, onChange, name, disabled, error, label = "Kind" } = props;
  return (
    <SelectField
      label={label}
      name={name}
      value={value}
      onChange={onChange}
      required
      disabled={disabled}
      error={error}
    >
      <option value="">Choose a kind</option>
      {choiceOptions(choices, KIND_LIST, value || null).map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </SelectField>
  );
}

/** The records a reference is on, each leading to its page. */
export function RecordsOf({ reference }: { reference: Pick<Reference, "attachments"> }) {
  return (
    <ul className="reference-records">
      {reference.attachments.map((one) => (
        <li key={one.hid}>
          <Link to={recordPage(one.record_type, one.record_hid)}>{one.label}</Link>
        </li>
      ))}
    </ul>
  );
}

/** The record the page is of, where the reference is its own: what Take off removes. */
export interface Here {
  attachmentHid: string;
  /** What the record is called in a sentence: "location". */
  what: string;
}

interface ReferenceChangesProps {
  reference: Reference;
  here?: Here | null;
  choices: readonly Choice[] | undefined;
  /** The extensions `reference_file_types` takes, and those never taken: null until read. */
  taken: readonly string[] | null;
  refused: readonly string[];
  /** The level of the panel's heading. */
  level: Level;
  /** Something was changed: what to say of it, and whether the reference is gone from here. */
  onChanged: (text: string, gone?: boolean) => void;
  onClose: () => void;
  onReload: () => void;
  /**
   * 0.9.27: someone else erased it, or took it off the record the page is of, meanwhile: the
   * list it is in says so, for each of its changes (P-386).
   */
  onRemoved: Removed["heard"];
}

/**
 * Every change of one reference, in a panel of its own beneath the list it is in. 0.9.27: a
 * page keys it by the reference alone, so that it stays, with what was typed or chosen in
 * it, while the list is read again after a change of one of its parts (P-386).
 */
export function ReferenceChanges(props: ReferenceChangesProps) {
  const { reference, here = null, level, onClose } = props;
  const sub = beneath(level);
  return (
    <section
      className="panel t-panel reference-changes"
      aria-label={`Change ${reference.title}`}
      data-testid="reference-changes"
      data-reference={reference.hid}
    >
      <Heading level={level}>Change {reference.title}</Heading>
      <EditReference {...props} level={sub} />
      {reference.form === "file" && <NewEdition {...props} level={sub} />}
      <PutOn {...props} level={sub} />
      <section aria-label="Remove or delete">
        <Heading level={sub}>Remove or delete</Heading>
        {here && <TakeOff {...props} here={here} />}
        <Erase {...props} />
      </section>
      <p className="actions">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </p>
    </section>
  );
}

type PartProps = ReferenceChangesProps;

/**
 * Its title, kind and notes, and a link's address. Only what was changed is sent. 0.9.27: a
 * form of details, with the one rule of a form: what is typed stays while the reference is
 * read again, a value kept over another's change says so, and Reload drops it (P-386).
 */
function EditReference(props: PartProps) {
  const { reference, choices, level, onChanged, onReload, onRemoved } = props;
  const specs = useMemo<FieldSpec[]>(
    () => [
      { name: "title", label: "Title", kind: "text", required: true, maxLength: MAX_TITLE },
      {
        name: "kind",
        label: "Kind",
        kind: "choice",
        required: true,
        options: choiceOptions(choices, KIND_LIST, reference.kind),
      },
      ...(reference.form === "link"
        ? [
            {
              name: "url",
              label: "Address",
              kind: "text",
              required: true,
              maxLength: 2000,
            } satisfies FieldSpec,
          ]
        : []),
      { name: "notes", label: "Notes", kind: "longtext", maxLength: 10_000 },
    ],
    [choices, reference.kind, reference.form],
  );
  // What the save answered, said once it is taken: the form knows only that it was.
  const said = useRef("");
  return (
    <section aria-label="Edit">
      <Heading level={level}>Edit</Heading>
      <EditForm<Reference, Schemas["ReferencePatch"]>
        specs={specs}
        record={reference}
        save={async (body) => {
          const saved = await api.request("patch", "/api/v1/reference-files/{hid}", {
            path: { hid: reference.hid },
            body,
          });
          said.current = savedText(saved.title);
          return saved;
        }}
        onSaved={() => onChanged(said.current)}
        onReload={onReload}
        onRemoved={onRemoved}
      />
    </section>
  );
}

/**
 * A new edition of a file: it replaces the file on every record it is on, which it
 * names first, and keeps its title, kind and records. The content it had is erased.
 */
function NewEdition(props: PartProps) {
  const { reference, taken, refused, level, onChanged, onReload, onRemoved } = props;
  const [file, setFile] = useState<File | null>(null);
  const [refusal, setRefusal] = useState("");
  const [sent, setSent] = useState<{ sent: number; total: number } | null>(null);
  // 0.9.27: sent with the reference's version, which a newer one read takes a stale refusal
  // away from. The file chosen is what is chosen to be done: Reload keeps it (P-386).
  const action = useAction(reference.row_version, reference.hid, onRemoved);
  const input = useRef<HTMLInputElement>(null);
  const records = reference.attachment_count;

  function chosen(files: FileList | null) {
    const one = files?.[0] ?? null;
    setFile(one);
    action.clear();
    setRefusal(one ? (refusalOf(one.name, taken, refused) ?? "") : "");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file || refusal) return;
    setSent({ sent: 0, total: file.size });
    const result = await action.run(() =>
      api.sendFile("put", "/api/v1/reference-files/{hid}/content", {
        path: { hid: reference.hid },
        query: { file_name: file.name, row_version: reference.row_version },
        file,
        onProgress: setSent,
      }),
    );
    setSent(null);
    if (!result.ok) return;
    if (input.current) input.current.value = "";
    setFile(null);
    onChanged(
      `A new edition of ${result.value.title} is in place on ${plural(records, "record")}.`,
    );
  }

  const reloads = action.error !== null && offersReload(action.error);
  const failed = action.error && !reloads ? refusedText(action.error) : "";
  const now = `${reference.file_name ?? "the file"} (${sizeText(reference.size_bytes)})`;
  const where = records === 1 ? "the record it is on" : `all ${records} records it is on`;
  return (
    <section aria-label="New edition">
      <Heading level={level}>New edition</Heading>
      <p>
        A new edition replaces {now} on {where}, at once, and keeps its title and kind. It deletes
        the content the file has now.
      </p>
      <RecordsOf reference={reference} />
      <form onSubmit={submit} className="stack" noValidate>
        {reloads && <Problem error={action.error} onReload={onReload} />}
        <div className="field">
          <label htmlFor={`edition-${reference.hid}`}>The new edition</label>
          <input
            id={`edition-${reference.hid}`}
            ref={input}
            type="file"
            disabled={action.busy}
            aria-invalid={refusal || failed ? true : undefined}
            onChange={(event) => chosen(event.target.files)}
          />
          {(refusal || failed) && (
            <p className="field-error" data-testid="edition-refused">
              {refusal || failed}
            </p>
          )}
        </div>
        {sent && <UploadBar sent={sent.sent} total={sent.total} name={file?.name ?? ""} />}
        <p className="actions">
          <button
            type="submit"
            className="t-primary"
            disabled={action.busy || file === null || refusal !== ""}
          >
            Put the new edition in place
          </button>
        </p>
      </form>
    </section>
  );
}

/** How far a file has got on its way to the server. */
export function UploadBar({ sent, total, name }: { sent: number; total: number; name: string }) {
  const share = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0;
  return (
    <p className="upload-bar">
      <progress
        max={Math.max(total, 1)}
        value={Math.min(sent, total)}
        aria-label={`Sending ${name}`}
      />
      <span className="muted"> {share}%</span>
    </p>
  );
}

/** Put the reference on more records, found by searching: one request for all of them. */
function PutOn({ reference, level, onChanged, onRemoved }: PartProps) {
  const [picked, setPicked] = useState<Offer[]>([]);
  const action = useAction(undefined, undefined, onRemoved);
  const keys = useRef(new Keys());
  const on = reference.attachments.map((one) => one.record_hid);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const records = picked.map((offer) => offer.hid);
    const result = await action.run(() =>
      withKey(keys.current, `attach ${reference.hid} ${records.join(" ")}`, (idempotencyKey) =>
        api.request("post", "/api/v1/reference-files/{hid}/attachments", {
          path: { hid: reference.hid },
          body: { records },
          idempotencyKey,
        }),
      ),
    );
    if (!result.ok) return;
    setPicked([]);
    onChanged(
      `${result.value.title} is on ${plural(records.length, "more record", "more records")}: ${plural(result.value.attachment_count, "record")} in all.`,
    );
  }

  return (
    <section aria-label="Put on other records">
      <Heading level={level}>Put on other records</Heading>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} />
        <SearchPicker
          label="Find a record"
          hint="A catalog entry by vendor and PID, a region, a site or a location by its path, a circuit or an item by its name."
          noun={["record", "records"]}
          find={findRecords}
          taken={[...on, ...picked.map((offer) => offer.hid)]}
          onPick={(offer) => setPicked((was) => [...was, offer])}
          disabled={action.busy}
        />
        {picked.length > 0 && (
          <ul className="picked" aria-label="Records to put it on">
            {picked.map((offer) => (
              <li key={offer.hid}>
                {offer.label}
                {offer.note && <span className="muted"> {offer.note}</span>}{" "}
                <button
                  type="button"
                  aria-label={`Leave out ${offer.label}`}
                  disabled={action.busy}
                  onClick={() => setPicked((was) => was.filter((one) => one.hid !== offer.hid))}
                >
                  Leave out
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="actions">
          <button type="submit" className="t-primary" disabled={action.busy || picked.length === 0}>
            {picked.length === 0
              ? "Put it on these records"
              : `Put it on ${plural(picked.length, "record")}`}
          </button>
          <Unsaved holds={picked.length > 0} saving={action.busy} />
        </p>
      </form>
    </section>
  );
}

/**
 * Take it off the record the page is of. Off the last record it is on, it is erased with
 * its content, which is asked first.
 */
function TakeOff(props: ReferenceChangesProps & { here: Here }) {
  const { reference, here, onChanged, onReload, onRemoved } = props;
  const action = useAction(undefined, undefined, onRemoved);
  const label = `Remove from this ${here.what}`;

  async function takeOff() {
    const result = await action.run(() =>
      api.request("delete", "/api/v1/reference-files/{hid}/attachments/{attachment_hid}", {
        path: { hid: reference.hid, attachment_hid: here.attachmentHid },
      }),
    );
    if (!result.ok) return;
    onChanged(
      result.value.erased
        ? `${reference.title} removed from this ${here.what}, the last record it was on, and deleted.`
        : `${reference.title} removed from this ${here.what}.`,
      true,
    );
  }

  return (
    <div className="stack">
      <Problem error={action.error} onReload={onReload} />
      <p className="hint">
        {reference.attachment_count <= 1
          ? `This ${here.what} is the only record it is on.`
          : `It stays on the ${plural(reference.attachment_count - 1, "other record")} it is on.`}
      </p>
      <div className="actions">
        {reference.attachment_count <= 1 ? (
          <ConfirmButton
            label={label}
            title={removeFrom(reference.title, "the last record it is on")}
            confirmLabel="Remove and delete it"
            onConfirm={takeOff}
            disabled={action.busy}
          >
            <p>This {here.what} is the only record it is on, so removing it deletes it.</p>
            <p>{erasureText(reference.form, 1)}</p>
          </ConfirmButton>
        ) : (
          <button type="button" onClick={takeOff} disabled={action.busy}>
            {label}
          </button>
        )}
      </div>
    </div>
  );
}

/** Erase it from every record it is on, after saying what that does. */
function Erase({ reference, onChanged, onReload, onRemoved }: ReferenceChangesProps) {
  const action = useAction(undefined, undefined, onRemoved);

  async function erase() {
    const result = await action.run(() =>
      api.request("delete", "/api/v1/reference-files/{hid}", { path: { hid: reference.hid } }),
    );
    if (result.ok) onChanged(`${reference.title} deleted from every record it was on.`, true);
  }

  return (
    <div className="stack">
      <Problem error={action.error} onReload={onReload} />
      <p className="hint">
        Deletes it from {plural(reference.attachment_count, "record")} at once.
      </p>
      <div className="actions">
        <ConfirmButton
          label="Delete"
          title={`Delete ${reference.title}?`}
          confirmLabel="Delete it"
          onConfirm={erase}
          disabled={action.busy}
        >
          <p>{erasureText(reference.form, reference.attachment_count)}</p>
          <RecordsOf reference={reference} />
        </ConfirmButton>
      </div>
    </div>
  );
}
