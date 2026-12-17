import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { type ApiError, api } from "../api";
import type { Schemas } from "../api/client";
import { useAuth } from "../auth";
import { CheckField, SelectField } from "../components/Field";
import { GoesOnTrying } from "../components/GoesOnTrying";
import { ImportCreated } from "../components/ImportCreated";
import { Pager } from "../components/Pager";
import {
  ApplyCounts,
  ApplyPreview,
  JobCounts,
  LeftOutOf,
  PreviewRows,
  Unmatched,
} from "../components/Preview";
import { Problem } from "../components/Problem";
import { UnderWay, useShownRefusal } from "../components/RecordForm";
import { SortTh } from "../components/SortTh";
import { TableExports } from "../components/TableExports";
import { Time } from "../components/Time";
import { countText, plural } from "../lib/format";
import { hearAskAgain, noteRead, toApiError, useTitle } from "../lib/hooks";
import { completeHint, notReportedList, notReportedText } from "../lib/hostFollows";
import { Keys, withKey } from "../lib/idempotency";
import {
  ENTITIES,
  entityLabel,
  FROM_NONE,
  fileIdentity,
  fileType,
  guessEntity,
  isEntity,
  isMode,
  MODES,
  type Mode,
  modeLabel,
  previewQuery,
  type ReadFrom,
  readsFromSystem,
} from "../lib/imports";
import { keyboardLost } from "../lib/keyboard";
import { useSystems } from "../lib/lists";
import {
  countsText,
  hasPreview,
  isPreviewing,
  isUnderWay,
  isWorking,
  type Job,
  jobNoun,
  type Preview,
  previewFailed,
  previewingText,
  previewWaiting,
  progressText,
  recordPath,
  statusLabel,
} from "../lib/preview";
import { fieldErrors } from "../lib/problems";
import { useSite } from "../lib/product";
import { type Following, failuresNext, listSays, NO_FAILURES, triesAgain } from "../lib/readAgain";
import { allows } from "../lib/roles";
import { systemPath } from "../lib/systems";
import { IMPORTS_SORT } from "../lib/tableSorts";
import type { Entity } from "../lib/transfer";
import { POLL_MS, useJob } from "../lib/useJob";
import { useServerSort } from "../lib/useServerSort";
import { useWatch } from "../lib/useWatch";

const JOBS_PAGE = 20;
// How long the list of past imports waits to be read again while one of it is applying.
const JOBS_POLL_MS = 2 * POLL_MS;

/** A file as it was sent for a preview, kept while the page is open to send it again. */
interface Sent {
  file: File;
  entity: Entity | "";
  mode: Mode | "";
  /** 0.9.8: the tool it was read from, and whether it is everything it reports (P-248). */
  from: ReadFrom;
  preview: Preview;
}

/**
 * Import: choose a file, see what it would do, apply it, and look at what was imported
 * before. A preview has an address of its own, `/import/<hid>`, so it can be come back to.
 * 0.9.19: a file of more than a hundred rows is answered at once with its job, being
 * previewed in the background, which the page follows to its preview (P-325).
 */
export function Import() {
  const { hid = "" } = useParams();
  useTitle("Import");
  const { user } = useAuth();
  const navigate = useNavigate();
  const keys = useRef(new Keys());
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [jobsTurn, setJobsTurn] = useState(0);
  // Counts the applies that ended here, after each of which the tables are counted again.
  const [appliedTurn, setAppliedTurn] = useState(0);
  // 0.9.23: whether the job on the page can be read while it is followed: while it cannot,
  // its own part says so, and the past imports beneath it do not (P-360).
  const [following, setFollowing] = useState<Following>(null);
  const mayImport = allows(user.role, "inventory");

  /** Send a file to be previewed, and show the preview it becomes. */
  async function preview(file: File, entity: Entity | "", mode: Mode | "", from: ReadFrom) {
    const type = fileType(file);
    if (type === null) {
      setError(
        toApiError(new Error("Choose a CSV file or a JSON file: its name ends in .csv or .json.")),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // A file that was changed or moved after it was chosen cannot be read any more.
      // The browser says so when the file is touched; without this it would read as if
      // the server could not be reached.
      await file.slice(0, 1).arrayBuffer();
    } catch {
      setError(toApiError(new Error("The file can no longer be read. Choose it again.")));
      setBusy(false);
      return;
    }
    try {
      const made = await withKey(
        keys.current,
        fileIdentity(file, entity, mode, from),
        (idempotencyKey) =>
          api.upload("/api/v1/imports/preview", {
            file,
            type,
            query: previewQuery(entity, mode, file.name, from),
            idempotencyKey,
          }),
      );
      setSent({ file, entity, mode, from, preview: made });
      setJobsTurn((turn) => turn + 1);
      navigate(`/import/${encodeURIComponent(made.job.hid)}`);
    } catch (thrown) {
      setError(toApiError(thrown));
    } finally {
      setBusy(false);
    }
  }

  /**
   * 0.9.13: a new file was chosen. The refusal of the file before and its job, which the
   * page showed under the upload, are of another file: they go, and the job stays among
   * the past imports (review X1).
   */
  function chosen() {
    setError(null);
    if (hid) navigate("/import");
  }

  const mine = sent && sent.preview.job.hid === hid ? sent : null;
  return (
    <>
      <h1>Import</h1>
      {/* 0.9.13: beside the upload, every table a file is taken for, each exported in one
          press, and everything at once (P-286). Every role exports; only the upload needs
          the Inventory role. */}
      <div className={mayImport ? "import-top import-beside" : "import-top"}>
        {mayImport ? (
          <Upload busy={busy} error={error} onPreview={preview} onChosen={chosen} />
        ) : (
          <p className="muted">
            Importing needs the Inventory role. The imports that were made are listed below.
          </p>
        )}
        <TableExports turn={appliedTurn} />
      </div>
      {hid && (
        <OneJob
          key={hid}
          hid={hid}
          sent={mine}
          busy={busy}
          onChanged={() => setJobsTurn((turn) => turn + 1)}
          onEnded={() => setAppliedTurn((turn) => turn + 1)}
          onFollowing={setFollowing}
          again={mine ? () => preview(mine.file, mine.entity, mine.mode, mine.from) : undefined}
        />
      )}
      <PastJobs turn={jobsTurn} current={hid} following={following} />
    </>
  );
}

interface UploadProps {
  busy: boolean;
  error: ApiError | null;
  onPreview: (file: File, entity: Entity | "", mode: Mode | "", from: ReadFrom) => void;
  /** 0.9.13: a new file was chosen: what the page says of the file before goes (review X1). */
  onChosen: () => void;
}

/** The form that sends a file: the file, the records it holds and the mode beside it. */
function Upload({ busy, error, onPreview, onChosen }: UploadProps) {
  const { productName } = useSite();
  const [file, setFile] = useState<File | null>(null);
  const [entity, setEntity] = useState<Entity | "">("");
  const [mode, setMode] = useState<Mode | "">("");
  // 0.9.8: the external system a file of items was read from, and whether it is everything
  // that system reports (P-248); 0.9.20: or one of device groups (P-333). Only the systems
  // that are not retired are offered.
  const [from, setFrom] = useState<ReadFrom>(FROM_NONE);
  const systems = useSystems();
  const offered = (systems.data ?? []).filter((system) => system.record_status !== "retired");
  const reads = readsFromSystem(entity);
  const known = ["entity", "mode", "system", "complete"];
  const refused = fieldErrors(error, known).shown;

  // 0.9.13: whether Records was set by hand since the last file was chosen. Until it is,
  // each file chosen says again what it holds, as the sites and then the tags of one
  // visit; once it is, the next file keeps the choice (review X1).
  const [setByHand, setSetByHand] = useState(false);

  function choose(chosen: File | null) {
    setFile(chosen);
    if (!chosen) return;
    if (!setByHand) setEntity(guessEntity(chosen.name, productName));
    setSetByHand(false);
    onChosen();
  }

  // 0.9.23: the form is disabled while a file is sent, so that the keyboard is on nothing
  // when the file is refused: it goes to the field that was refused, or to Preview (P-360).
  const [form, refusedNow] = useShownRefusal();
  const pressed = useRef(false);
  const answered = useEffectEvent(() => {
    if (pressed.current && error && keyboardLost()) refusedNow();
    pressed.current = false;
  });
  useEffect(() => {
    if (!busy) answered();
  }, [busy]);

  function submit(event: FormEvent) {
    event.preventDefault();
    pressed.current = true;
    if (file) onPreview(file, entity, mode, reads ? from : FROM_NONE);
  }

  return (
    <section className="panel" aria-labelledby="import-file">
      <h2 id="import-file">Preview a file</h2>
      <form onSubmit={submit} className="stack" noValidate ref={form}>
        <Problem error={error} shown={known} />
        <div className="fields">
          <div className="field">
            <label htmlFor="import-file-input">File</label>
            <input
              id="import-file-input"
              name="file"
              type="file"
              accept=".csv,.json,text/csv,application/json"
              disabled={busy}
              aria-describedby="import-file-hint"
              onChange={(event) => choose(event.target.files?.[0] ?? null)}
            />
            <p className="hint" id="import-file-hint">
              CSV with a header row, or JSON in its envelope. At most 20 MB and 100,000 rows.
            </p>
          </div>
          <SelectField
            label="Records"
            name="entity"
            value={entity}
            onChange={(next) => {
              setEntity(isEntity(next) ? next : "");
              setSetByHand(true);
            }}
            disabled={busy}
            error={refused.entity}
            hint="What the file holds, guessed from its name. A JSON file may say so itself."
          >
            <option value="">As the file says</option>
            {ENTITIES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Mode"
            name="mode"
            value={mode}
            onChange={(next) => setMode(isMode(next) ? next : "")}
            disabled={busy}
            error={refused.mode}
            hint="Create only refuses a row whose record exists already. Update only adds nothing: a row whose record is not here is left out, and listed. Nothing is ever deleted."
          >
            <option value="">Create and update, or as a JSON file says</option>
            {MODES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          {reads && (
            <SelectField
              label="Read from"
              name="system"
              value={from.system}
              onChange={(next) =>
                setFrom((was) => ({ system: next, complete: next === "" ? false : was.complete }))
              }
              disabled={busy}
              error={refused.system}
              hint="A file of items or of device groups that an external system reported: its rows are found first by that system's own identifier, external_id."
            >
              <option value="">No external system</option>
              {offered.map((system) => (
                <option key={system.hid} value={system.hid}>
                  {system.name}
                </option>
              ))}
            </SelectField>
          )}
        </div>
        {reads && from.system !== "" && (
          <CheckField
            label="This file is everything it reports"
            name="complete"
            checked={from.complete}
            onChange={(complete) => setFrom((was) => ({ ...was, complete }))}
            disabled={busy}
            error={refused.complete}
            hint={completeHint(entity)}
          />
        )}
        <Problem error={systems.error} />
        <p className="actions">
          <button type="submit" className="primary" disabled={busy || !file}>
            Preview
          </button>
          {busy && <UnderWay words="Reading the file…" />}
        </p>
        <p className="hint">
          A preview changes nothing. It shows what every row would do, and is applied from there.
        </p>
      </form>
    </section>
  );
}

interface OneJobProps {
  hid: string;
  /** The file this preview was made from, when it was made on this page. */
  sent: Sent | null;
  busy: boolean;
  /** An apply began or ended: the list of jobs is out of date. */
  onChanged: () => void;
  /** 0.9.13: an apply ended: what the tables hold has changed (P-286). */
  onEnded: () => void;
  /** 0.9.23: how the job is being read while it is followed, and null once it is not (P-360). */
  onFollowing: (following: Following) => void;
  again: (() => void) | undefined;
}

/**
 * One stored preview: what it is, what it would do or did, and the button to apply it.
 * While it is being previewed or applied the page follows it, and once an apply has
 * ended lists the rows it left out. It may be left and come back to: it is read afresh,
 * and followed again. 0.9.19: a preview in the background is shown, once it has come, as
 * one answered at once is: its counts as the job has them, and its first rows read (P-325).
 */
function OneJob({ hid, sent, busy, onChanged, onEnded, onFollowing, again }: OneJobProps) {
  const [turn, setTurn] = useState(0);
  // 0.9.19: the answer of a file sent from this page takes the keyboard, and so the view,
  // to its job, whether it is previewed at once or in the background: once, as the job
  // comes, and not at each reading of it after (review R4). After the page has put the
  // keyboard on its content, as it does on every move to another address.
  const heading = useRef<HTMLHeadingElement>(null);
  const sentHere = sent !== null;
  useEffect(() => {
    if (!sentHere) return;
    const frame = requestAnimationFrame(() => {
      heading.current?.scrollIntoView({ block: "start" });
      heading.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [sentHere]);
  const followed = useJob(hid, {
    // The answer of the preview is shown at once; the job as the server has it follows.
    first: sent?.preview.job,
    afresh: true,
    onEnded: () => {
      setTurn((count) => count + 1);
      onChanged();
      onEnded();
    },
    onPreviewed: onChanged,
  });
  const job: Job | undefined = followed.job;
  const bulk = job?.source === "bulk";
  const following = !followed.follows ? null : followed.error ? "unread" : followed.answers;
  useEffect(() => {
    onFollowing(following);
    return () => onFollowing(null);
  }, [following, onFollowing]);

  return (
    <section aria-labelledby="import-job" data-testid="import-job" data-status={job?.status}>
      <h2 id="import-job" ref={heading} tabIndex={-1} data-job-home="">
        {job ? (bulk ? "Bulk edit" : `Preview of ${job.file_name ?? "a file"}`) : "Preview"}
      </h2>
      <Problem error={followed.follows ? null : followed.error} />
      <GoesOnTrying
        what={bulk ? "bulk edit" : "import"}
        error={followed.follows ? followed.error : null}
        shown={job !== undefined}
      />
      {followed.loading && !job && (
        <p role="status" className="muted loading-late">
          Loading…
        </p>
      )}
      {job && (
        <>
          <dl className="facts">
            <dt>Records</dt>
            <dd>{entityLabel(job.entity)}</dd>
            <dt>Mode</dt>
            <dd>{modeLabel(job.mode)}</dd>
            {/* 0.9.8: the tool the file was read from (P-248). */}
            {job.system && (
              <>
                <dt>Read from</dt>
                <dd data-testid="import-system">
                  <Link to={systemPath(job.system.hid)}>{job.system.name}</Link>
                  {job.complete && <span className="muted"> · everything it reports</span>}
                </dd>
              </>
            )}
            <dt>Status</dt>
            <dd data-testid="import-status">{statusLabel(job)}</dd>
            <dt>Made</dt>
            <dd>
              <Time at={job.created_at} /> by {job.created_by_name ?? "an account that is gone"}
            </dd>
            {job.applied_at && (
              <>
                <dt>Applied</dt>
                <dd>
                  <Time at={job.applied_at} /> by {job.applied_by_name ?? "an account that is gone"}
                </dd>
              </>
            )}
            <dt>HID</dt>
            <dd className="mono">{job.hid}</dd>
          </dl>
          <JobCounts job={job} />
          <ApplyCounts job={job} />
          <Unmatched job={job} />
          <NotReported job={job} />
          <ApplyPreview
            job={job}
            busy={busy}
            onStarted={(started) => {
              followed.started(started);
              onChanged();
            }}
            again={again}
            againHint={
              bulk
                ? "Make the bulk edit again from the grid of items."
                : "Choose the file again above to make a new preview."
            }
          />
          <LeftOutOf job={job} turn={turn} />
          {/* 0.9.7: what an import of a file made, and what is done with it (P-234): nothing
              in the mode Update only, which adds no record (P-334). */}
          {!bulk &&
            job.mode !== "update" &&
            (job.status === "applied" || job.status === "stopped") && (
              <ImportCreated hid={job.hid} entity={job.entity} turn={turn} />
            )}
          <PreviewRows job={job} preview={sent?.preview} turn={turn} />
        </>
      )}
    </section>
  );
}

/**
 * 0.9.8: what a file that is everything a system reports marks, or marked, as not
 * reported (P-248): how many, and the first of them as links where the preview named them.
 * 0.9.23: once applied, the list that holds them, as a link (P-359).
 */
function NotReported({ job }: { job: Job }) {
  // 0.9.19: nothing is known of them until the file is previewed whole (P-325).
  if (!hasPreview(job)) return null;
  // The first of them as the job names them while it is previewed, so that a preview come
  // back to names them again (review).
  const named =
    job.status === "previewed" && job.rejected === 0 && !job.not_reported_held
      ? job.not_reported_first
      : [];
  const text = notReportedText(job, named.length > 0);
  if (!text) return null;
  const list = notReportedList(job);
  return (
    <div
      className="not-reported-preview"
      data-testid="import-not-reported"
      data-count={job.not_reported}
    >
      <p>{text}</p>
      {named.length > 0 && (
        <ul>
          {named.map((one) => (
            <li key={one.hid}>
              {/* 0.9.20: an item, or a device group (P-333). */}
              <Link to={recordPath(job.entity, one.hid) ?? ""}>{one.label}</Link>
            </li>
          ))}
          {job.not_reported > named.length && (
            <li className="muted">and {plural(job.not_reported - named.length, "more")}</li>
          )}
        </ul>
      )}
      {list && (
        <p data-testid="not-reported-list">
          <Link to={list.path}>{list.link}</Link>
          {list.after}
        </p>
      )}
    </div>
  );
}

/**
 * Whether a job of the list was never asked to be applied: previewed, being previewed, or
 * a preview that failed in the background. Its apply's columns say nothing.
 */
function notAsked(job: Job): boolean {
  return job.status === "previewed" || isPreviewing(job) || previewFailed(job);
}

interface PastJobsProps {
  turn: number;
  current: string;
  /** 0.9.23: how the job on the page is being read while it is followed (P-360). */
  following: Following;
}

/** What was read of the past imports, and the reading it answers. */
interface ListRead {
  /** The reading it answers: the list asked for, and the turn that asked for it again. */
  key: string;
  /** The list asked for: what is read again of the same list stays on show. */
  of: string;
  data: Schemas["Page_ImportJobOut_"] | undefined;
  /** The last reading's failure, until one is answered. */
  error: ApiError | null;
}

/** The previews that were made, newest first until a header is clicked: files, or bulk edits. */
function PastJobs({ turn, current, following }: PastJobsProps) {
  const [source, setSource] = useState<Job["source"]>("file");
  const [offset, setOffset] = useState(0);
  // The server pages this list and sorts it, over every job and not the page on show: a
  // header asks for the list in its order, from the first page.
  const sort = useServerSort<Job>({ fields: IMPORTS_SORT, onChange: () => setOffset(0) });
  const asked = `imports ${source} ${offset} ${sort.param ?? ""}`;
  // 0.9.19: a job that began or ended on the page is read again with the rest of the
  // list, which stays on show meanwhile, and is not said to be loading (review P5). Try
  // again asks for it again too (P-265).
  const [again, setAgain] = useState(0);
  const key = `${asked} ${turn} ${again}`;
  const [read, setRead] = useState<ListRead>({ key: "", of: "", data: undefined, error: null });
  const loading = read.key !== key;
  const mine = read.of === asked;
  const error = mine ? read.error : null;
  // 0.9.23: its failures are kept until one is answered, to be said once (P-360).
  const [failures, setFailures] = useState(NO_FAILURES);
  const failed = failuresNext(failures, asked, error, loading, following);
  if (failed !== failures) setFailures(failed);
  const says = listSays(failed, following);
  // Where the list could not be read in another order, the rows in the order before do not
  // come back on show each time it is tried again.
  const shown = { data: mine ? read.data : undefined, error };
  const held = sort.held(shown);
  const jobs = failed.last === null ? held : shown;
  const items = jobs.data?.items ?? [];
  const holdsAll = jobs.data ? jobs.data.total === items.length : false;
  // A job of the list that is being previewed or applied is followed here too: the list
  // is read again a moment after each answer, until none of those on show is under way;
  // and after the answer of a busy server, no sooner than it says (P-265).
  // 0.9.23: and while a job is followed on the page, a reading that failed is tried again
  // whatever the list holds, as where it holds nothing yet (P-360).
  // 0.9.25: each reading is timed from its answer, by `useWatch` (P-374).
  const underWay = items.some(isUnderWay);
  const tries = underWay || triesAgain(failed, following);
  useWatch({
    key,
    on: loading || tries,
    answered: loading ? undefined : { failure: error },
    every: JOBS_POLL_MS,
    ask: async (signal, reading) => {
      // The list as it is asked for now: another asked for meanwhile lets this reading go.
      const of = asked;
      try {
        const page = await api.request("get", "/api/v1/imports", {
          query: { source, ...sort.query, limit: JOBS_PAGE, offset },
          signal,
        });
        setRead({ key: reading, of, data: page, error: null });
      } catch (thrown) {
        const failure = toApiError(thrown);
        if (failure.aborted) throw failure;
        noteRead(failure);
        setRead((was) => ({
          key: reading,
          of,
          data: was.of === of ? was.data : undefined,
          error: failure,
        }));
        throw failure;
      }
    },
  });
  const busy = error?.busy != null;
  useEffect(() => (busy ? hearAskAgain(() => setAgain((count) => count + 1)) : undefined), [busy]);

  return (
    <section aria-labelledby="import-jobs">
      <h2 id="import-jobs" tabIndex={-1} data-job-home="">
        Past imports
      </h2>
      <div className="inline">
        <SelectField
          label="Show"
          name="source"
          value={source}
          onChange={(next) => {
            setSource(next === "bulk" ? "bulk" : "file");
            setOffset(0);
          }}
        >
          <option value="file">Imports of files</option>
          <option value="bulk">Bulk edits</option>
        </SelectField>
      </div>
      <Problem error={tries ? null : says} />
      <GoesOnTrying what="list" error={tries ? says : null} shown={jobs.data !== undefined} />
      {(loading || tries) && !says && !jobs.data && (
        <p role="status" className="muted loading-late">
          Loading…
        </p>
      )}
      {jobs.data && (
        <>
          <div className="scroll">
            <table data-testid="import-jobs" className="wrap-heads">
              <caption className="visually-hidden">
                {source === "bulk" ? "Bulk edits" : "Imports of files"}, newest first until a header
                is clicked
              </caption>
              <thead>
                <tr>
                  <SortTh sort={sort.header("made", holdsAll)} column="made">
                    Made
                  </SortTh>
                  <SortTh sort={sort.header("file", holdsAll)} column="file">
                    {source === "bulk" ? "Preview" : "File"}
                  </SortTh>
                  <SortTh sort={sort.header("records", holdsAll)} column="records">
                    Records
                  </SortTh>
                  <SortTh sort={sort.header("mode", holdsAll)} column="mode">
                    Mode
                  </SortTh>
                  <SortTh sort={sort.header("status", holdsAll)} column="status">
                    Status
                  </SortTh>
                  <SortTh sort={sort.header("rows", holdsAll)} column="rows">
                    Rows, as previewed
                  </SortTh>
                  <SortTh sort={sort.header("worked", holdsAll)} column="worked">
                    Worked
                  </SortTh>
                  <SortTh sort={sort.header("applied", holdsAll)} column="applied">
                    Applied
                  </SortTh>
                  <SortTh sort={sort.header("stale", holdsAll)} column="stale">
                    Changed since the preview
                  </SortTh>
                  <SortTh sort={sort.header("by", holdsAll)} column="by">
                    By
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {sort.arrange(items, holdsAll).map((job) => (
                  <tr
                    key={job.hid}
                    data-status={job.status}
                    aria-current={job.hid === current ? "true" : undefined}
                  >
                    <td className="nowrap">
                      <Time at={job.created_at} />
                    </td>
                    <th scope="row">
                      <Link to={`/import/${encodeURIComponent(job.hid)}`}>
                        {job.file_name || (source === "bulk" ? "Bulk edit" : "A file with no name")}
                      </Link>
                      <span className="hid mono">{job.hid}</span>
                      {job.system && (
                        <span className="muted import-from" data-testid="job-system">
                          {" "}
                          Read from {job.system.name}
                          {job.complete ? ", everything it reports" : ""}
                        </span>
                      )}
                    </th>
                    <td>{entityLabel(job.entity)}</td>
                    <td>{modeLabel(job.mode)}</td>
                    <td data-testid="job-status">
                      {statusLabel(job)}
                      {/* 0.9.19: how far a preview in the background has got (P-325), once
                          it is no longer waiting its turn (P-371). */}
                      {isPreviewing(job) && !previewWaiting(job) && (
                        <>
                          {" "}
                          <progress
                            className="job-progress"
                            max={Math.max(job.row_count, 1)}
                            value={job.rows_previewed}
                            aria-label={previewingText(job, jobNoun(job))}
                          />
                        </>
                      )}
                      {isWorking(job) && (
                        <>
                          {" "}
                          <progress
                            className="job-progress"
                            max={Math.max(job.row_count, 1)}
                            value={job.rows_done}
                            aria-label={progressText(job, jobNoun(job))}
                          />
                        </>
                      )}
                    </td>
                    <td data-testid="job-rows">
                      {isPreviewing(job) && !previewWaiting(job) ? (
                        previewingText(job, jobNoun(job))
                      ) : hasPreview(job) ? (
                        countsText(job)
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="number nowrap" data-testid="job-worked">
                      {notAsked(job) ? (
                        <span className="muted">—</span>
                      ) : (
                        `${countText(job.rows_done)} of ${countText(job.row_count)}`
                      )}
                    </td>
                    <td className="number">
                      {notAsked(job) ? <span className="muted">—</span> : countText(job.applied)}
                    </td>
                    <td className="number">
                      {notAsked(job) ? <span className="muted">—</span> : countText(job.stale)}
                    </td>
                    <td>{job.created_by_name ?? <span className="muted">—</span>}</td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={10} className="muted">
                      {source === "bulk"
                        ? "No bulk edit has been previewed."
                        : "No file has been previewed."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager
            total={jobs.data.total}
            limit={JOBS_PAGE}
            offset={offset}
            noun={source === "bulk" ? "bulk edits" : "imports"}
            onChange={setOffset}
          />
        </>
      )}
    </section>
  );
}
