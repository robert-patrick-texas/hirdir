import type { ReactNode } from "react";
import { useAction } from "../lib/hooks";
import { retireWhat, SHOW_ARCHIVED } from "../lib/words";
import { ConfirmButton } from "./ConfirmButton";
import { Part } from "./Part";
import { Problem } from "./Problem";

interface RetireProps {
  /** The record, as the page has it: a stale refusal goes once the page reads a newer one. */
  record: { hid: string; row_version: number };
  /** What the record is, in a word: "contract", "agreement". */
  what: string;
  /** What the record is called. */
  name: string;
  retired: boolean;
  /** What retiring it does, said before it is done. */
  about: ReactNode;
  /** What it means that it is retired, said once it is. */
  retiredAbout: ReactNode;
  retire: () => Promise<unknown>;
  bringBack: () => Promise<unknown>;
  onChanged: (text: string) => void;
  /** Read the record again, as when someone else has changed it. */
  onReload: () => void;
  /**
   * 0.9.18: what to call a field a refusal names, as Problem takes it: blank for the
   * record as a whole, so that its message is a sentence of its own.
   */
  labels?: Readonly<Record<string, string>>;
  /** 0.9.18: what is said before the records a refusal names, where they run on nothing. */
  dependsLead?: (count: number) => string;
}

/**
 * Retire a record, or bring a retired one back. Nothing is deleted: a retired record
 * stays on file, is left out of lists unless asked for, and can be brought back.
 */
export function Retire(props: RetireProps) {
  const { record, what, name, retired, about, retiredAbout, retire, bringBack, onChanged } = props;
  const { onReload, labels, dependsLead } = props;
  const action = useAction(record.row_version, record.hid);

  async function run(change: () => Promise<unknown>, done: string) {
    const result = await action.run(change);
    if (result.ok) onChanged(done);
  }

  return (
    // Where the parts of the page are lines, that of a retired record is open: it brings it back.
    <Part
      id="retire"
      title={retired ? "Retired" : "Retire"}
      value={retired ? "left out of lists" : "can be brought back"}
      shown={retired}
    >
      <Problem
        error={action.error}
        onReload={onReload}
        {...(labels ? { labels } : {})}
        {...(dependsLead ? { dependsLead } : {})}
      />
      {retired ? (
        <>
          <p>{retiredAbout}</p>
          <p className="actions">
            <button
              type="button"
              disabled={action.busy}
              onClick={() => run(bringBack, `${name} brought back.`)}
            >
              Bring back
            </button>
          </p>
        </>
      ) : (
        <>
          <p>{about}</p>
          <p className="actions">
            <ConfirmButton
              label={`Retire this ${what}`}
              title={retireWhat(name)}
              confirmLabel="Retire"
              onConfirm={() => run(retire, `${name} retired.`)}
              disabled={action.busy}
            >
              <p>It stays, and can be brought back. Lists show it only with {SHOW_ARCHIVED} on.</p>
            </ConfirmButton>
          </p>
        </>
      )}
    </Part>
  );
}
