// One way to read something again by the clock (P-374): the server's own measures on About,
// the job the Import page follows and the past imports beside it are each read again a while
// after each answer, while the tab is in front, by `watchEvery`.

import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { type Answered, type Watch, watchEvery } from "./watch";

interface Watching {
  /**
   * Read what `key` names, once: it settles with the answer, and rejects with the failure
   * of a read that failed.
   */
  ask: (signal: AbortSignal, key: string) => Promise<unknown>;
  /** From an answer to the next read, in milliseconds. */
  every: number;
  /** Whether to read: while not, nothing is asked. Left out, always. */
  on?: boolean;
  /** What is read: another is read at once, and the read of the one before is let go. */
  key?: string;
  /**
   * The answer the page has had for `key`, where it has had one, with its failure or null:
   * a watch that begins after it asks as after any answer, `every` later or as long as the
   * failure says, and not at once. So does the answer of an apply, which holds the job.
   */
  answered?: Answered | undefined;
}

/**
 * Read something by the clock while `on`, by the rules of `watchEvery`: at once as it
 * begins, then `every` after each answer, or as long as a failure's `Retry-After` says;
 * nothing while the tab is hidden, and at once on coming back. Returns what asks at once,
 * where nothing is out, as Try again does.
 */
export function useWatch({ ask, every, on = true, key = "", answered }: Watching): () => void {
  const read = useEffectEvent(ask);
  const begun = useEffectEvent(() => answered);
  const watch = useRef<Watch | null>(null);
  useEffect(() => {
    if (!on) return;
    const watching = watchEvery({
      every,
      visible: () => document.visibilityState === "visible",
      ask: (signal) => read(signal, key),
    });
    watch.current = watching;
    const look = () => watching.look();
    document.addEventListener("visibilitychange", look);
    watching.start(begun());
    return () => {
      document.removeEventListener("visibilitychange", look);
      watching.stop();
      watch.current = null;
    };
  }, [on, every, key]);
  return useCallback(() => watch.current?.look(), []);
}
