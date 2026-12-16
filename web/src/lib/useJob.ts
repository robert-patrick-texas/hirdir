// A stored preview, followed while it is previewed or applied in the background.
//
// An apply is answered at once, and the server works the rows beside the requests. The
// page reads the job again every moment while it is queued or applying, so that it
// shows how far the apply has got, and stops reading once it has ended. 0.9.19: a
// preview of more than a hundred rows is answered at once too, and is followed in the
// same way while it is previewing (P-325). A page that is left and come back to reads
// the job afresh, and follows it again if it is still under way. 0.9.23: a reading that
// fails keeps the job as it was last read, and is tried again; a job that the server has
// no more is let go (P-360). 0.9.24: a job that could not be read at all, as one opened
// while the server is away, is tried again in the same way until it is read (P-366).

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { type ApiError, api } from "../api";
import { hearAskAgain, noteRead, toApiError } from "./hooks";
import { isUnderWay, type Job, whatEnded } from "./preview";
import { waitAsTold } from "./watch";

/** How long a page waits before it reads a job that is under way again, in milliseconds. */
export const POLL_MS = 1000;

export interface FollowedJob {
  /** The job as the server last answered it: undefined until it is read. */
  job: Job | undefined;
  error: ApiError | null;
  /**
   * It is read again a moment after each answer, and after a reading that failed too:
   * its preview or its apply is under way (0.9.23, P-360), or it has not been read yet
   * and the server has not said that it has it no more (0.9.24, P-366).
   */
  follows: boolean;
  /** 0.9.23: how many answers have come, good or bad. */
  answers: number;
  loading: boolean;
  /** Read it again now. */
  reload: () => void;
  /** The server answered an apply with the job: show it, and follow it while it works. */
  started: (job: Job) => void;
}

interface Options {
  /**
   * The job as the page has it already, as the answer of a preview holds it: shown at
   * once, and not read again until it is applied.
   */
  first?: Job | undefined;
  /** 0.9.23: read it at once all the same: the page may be come back to much later (P-360). */
  afresh?: boolean;
  /** The apply ended, applied or stopped: what it changed may be read again. */
  onEnded?: (job: Job) => void;
  /**
   * 0.9.19: the preview in the background that this page followed ended, previewed or
   * failed: its rows may be read (P-325).
   */
  onPreviewed?: (job: Job) => void;
}

interface State {
  hid: string;
  job: Job | undefined;
  error: ApiError | null;
  loading: boolean;
  /** How many answers have come, good or bad: the next read is timed from the last. */
  answers: number;
}

/** Read a job, and read it again every moment while it is followed. */
export function useJob(
  hid: string,
  { first, afresh = first === undefined, onEnded, onPreviewed }: Options = {},
): FollowedJob {
  const [state, setState] = useState<State>(() => ({
    hid,
    job: first,
    error: null,
    loading: afresh,
    answers: 0,
  }));
  // Each turn is one read. A page that has the job already reads it when it is applied.
  const [turn, setTurn] = useState(afresh ? 1 : 0);
  const ended = useEffectEvent((job: Job) => onEnded?.(job));
  const previewed = useEffectEvent((job: Job) => onPreviewed?.(job));
  // The status the job was last seen in, to tell when what was under way has ended.
  const seen = useRef<Job["status"] | undefined>(undefined);

  useEffect(() => {
    if (turn === 0) return;
    const controller = new AbortController();
    api.request("get", "/api/v1/imports/{hid}", { path: { hid }, signal: controller.signal }).then(
      (job) => {
        if (controller.signal.aborted) return;
        setState((was) => ({ hid, job, error: null, loading: false, answers: was.answers + 1 }));
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const failure = toApiError(error);
        noteRead(failure);
        setState((was) => ({
          ...was,
          hid,
          // Gone, as where a backup from before it was put back: there is nothing to follow.
          job: failure.status === 404 ? undefined : was.job,
          error: failure,
          loading: false,
          answers: was.answers + 1,
        }));
      },
    );
    return () => controller.abort();
  }, [hid, turn]);

  const job = state.hid === hid ? state.job : first;
  const error = state.hid === hid ? state.error : null;
  const follows = job === undefined ? error !== null && error.status !== 404 : isUnderWay(job);

  // While it is followed, the job is read again a moment after each answer, and after a
  // read that failed too: the server may have been busy or away then. Each answer is a
  // new state, which times the next read from itself. 0.9.10: an answer that says how
  // long to leave the server alone is waited for that long (P-265).
  useEffect(() => {
    if (!follows || state.loading) return;
    const timer = setTimeout(() => setTurn((count) => count + 1), waitAsTold(POLL_MS, state.error));
    return () => clearTimeout(timer);
  }, [follows, state]);

  // A preview or an apply that was under way and is no longer has ended, whichever way.
  useEffect(() => {
    if (job === undefined) return;
    const what = whatEnded(seen.current, job.status);
    seen.current = job.status;
    if (what === "preview") previewed(job);
    else if (what === "apply") ended(job);
  }, [job]);

  const reload = useCallback(() => setTurn((count) => count + 1), []);
  // What a busy server did not answer is asked for again with Try again (P-265).
  const refusedBusy = state.error?.busy != null;
  useEffect(() => (refusedBusy ? hearAskAgain(reload) : undefined), [refusedBusy, reload]);
  const started = useCallback((given: Job) => {
    setState((was) => ({ ...was, hid: given.hid, job: given, error: null, loading: false }));
  }, []);
  return {
    job,
    error,
    follows,
    answers: state.answers,
    loading: state.hid === hid ? state.loading : first === undefined,
    reload,
    started,
  };
}
