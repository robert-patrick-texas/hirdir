// Asking the server for the same thing again and again, cheaply (P-266, P-374): one request
// a while after each answer while the page that shows it is in front, none while it is
// hidden, one at once on coming back, and never two at a time. About watches the server's
// own measures with it, the Import page the job it follows and the past imports beside it,
// and a person watches them while the server is in trouble, so the watching must not be
// load of its own: an answer that names a wait is waited for that long.
//
// Nothing here knows of React or of the browser: what asks, the timers and whether the page
// is in front are given, so the rules are tested without waiting.

export interface WatchDeps {
  /**
   * Ask once. The signal is aborted when the watch stops. A promise that rejects is a
   * request that failed, and what it rejects with may name a wait, `retryAfter`.
   */
  ask: (signal: AbortSignal) => Promise<unknown>;
  /** From an answer to the next request, in milliseconds. */
  every: number;
  /** Whether the page is in front: `document.visibilityState` is `visible`. */
  visible: () => boolean;
  setTimer?: (run: () => void, wait: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

/** An answer the page has had already, and its failure where it failed. */
export interface Answered {
  failure: unknown;
}

export interface Watch {
  /**
   * Begin: ask now, if the page is in front; or, where the page has just had an answer,
   * as after any answer.
   */
  start: (answered?: Answered) => void;
  /** The page came to the front or went behind: ask at once, or ask nothing more. */
  look: () => void;
  /** End: nothing more is asked, and what is asked is let go. */
  stop: () => void;
}

/**
 * How long to wait after an answer before asking again: as long as usual, and at least as
 * long as an answer that names a wait says to, so that a server that asked to be left alone
 * for five seconds is (P-265). 0.9.24: whoever names it, a busy server or a proxy's 429
 * (P-366).
 */
export function waitAsTold(usual: number, failure: unknown): number {
  const told = (failure as { retryAfter?: unknown } | null | undefined)?.retryAfter;
  return typeof told === "number" && told > 0 ? Math.max(usual, told * 1000) : usual;
}

export function watchEvery(deps: WatchDeps): Watch {
  const setTimer = deps.setTimer ?? ((run, wait) => setTimeout(run, wait));
  const clearTimer =
    deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  // The request that is out, if one is: there is never a second.
  let asking: AbortController | null = null;
  let next: unknown;
  let stopped = false;

  function forgetNext(): void {
    if (next !== undefined) clearTimer(next);
    next = undefined;
  }

  /** Ask after so long, while the page is in front: coming back asks. */
  function after(wait: number): void {
    forgetNext();
    if (!stopped && deps.visible()) next = setTimer(ask, wait);
  }

  function ask(): void {
    forgetNext();
    if (stopped || asking || !deps.visible()) return;
    const controller = new AbortController();
    asking = controller;
    const ended = (failure: unknown) => {
      if (asking === controller) asking = null;
      if (!stopped) after(waitAsTold(deps.every, failure));
    };
    let answer: Promise<unknown>;
    try {
      answer = deps.ask(controller.signal);
    } catch (thrown) {
      answer = Promise.reject(thrown);
    }
    answer.then(
      () => ended(null),
      (failure: unknown) => ended(failure ?? null),
    );
  }

  return {
    start: (answered) => (answered ? after(waitAsTold(deps.every, answered.failure)) : ask()),
    look() {
      if (stopped) return;
      if (deps.visible()) ask();
      else forgetNext();
    },
    stop() {
      stopped = true;
      forgetNext();
      asking?.abort();
      asking = null;
    },
  };
}
