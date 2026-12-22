/** What a change of several records had done, and had missed, before the refusal that stopped it. */
export interface Stopped {
  /** "2 coverages were ended": blank for none. */
  done: string;
  /** Those that someone else removed or changed first, named: blank for none. */
  missed: string;
}

/** 0.9.33: said under the refusal of a change of several records (P-397). */
export function BeforeRefusal({ done, missed }: Stopped) {
  if (!done && !missed) return null;
  return (
    <p className="warning t-message t-warning">
      {done && `${done} before this one was refused.`} {missed}
    </p>
  );
}
