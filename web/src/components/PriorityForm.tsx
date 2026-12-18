// The priority of a contact among those of its role, changed on its row: of a circuit, a
// carrier, an agreement, a contract or a place. 0.9.20: what is no number is said beneath the
// box once the button or Enter is pressed, as every form says it, and takes the focus.

import { type FormEvent, useState } from "react";
import { useAction, useHeld } from "../lib/hooks";
import { read } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { TextField } from "./Field";
import { Problem } from "./Problem";
import { ChangedMeanwhile, useShownRefusal } from "./RecordForm";

const SPEC = { name: "priority", label: "Priority", kind: "integer", required: true } as const;

/**
 * Change the priority of one naming: 1 is listed, and asked, first.
 *
 * 0.9.27: the form stays while the page reads the naming again, with what was typed. A
 * priority typed over another's change says so, a stale refusal offers Reload, and Reload
 * drops what was typed for what the naming now has, as every form does (P-386).
 */
export function PriorityForm(props: {
  /** Who it is, and as what, for the label and for what is said after. */
  what: string;
  /** The naming as it was read: its priority, and the version and HID its change goes with. */
  naming: { hid: string; row_version: number; priority: number };
  save: (priority: number) => Promise<unknown>;
  onChanged: (text: string) => void;
  /** Read the naming again, as when someone else has changed it. */
  onReload: () => void;
}) {
  const { what, naming, save, onChanged, onReload } = props;
  const stored = String(naming.priority);
  const [typed, setTyped, undo, meanwhile] = useHeld(stored, stored);
  const [found, setFound] = useState("");
  const action = useAction(naming.row_version, naming.hid);
  const [form, refusedNow] = useShownRefusal();
  const refused = fieldErrors(action.error, ["priority"]).shown;
  const label = `Priority of ${what}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const given = read(SPEC, typed);
    const wrong = "error" in given ? given.error : "";
    setFound(wrong);
    if (!("value" in given)) {
      action.clear();
      refusedNow();
      return;
    }
    const result = await action.run(() => save(Number(given.value)));
    if (!result.ok) {
      refusedNow();
      return;
    }
    // What was sent is what the naming now has: the box holds it as the page reads it again.
    setTyped(String(given.value));
    onChanged(`The priority of ${what} is now ${given.value}.`);
  }

  return (
    <form onSubmit={submit} className="priority-form" noValidate ref={form}>
      <Problem
        error={action.error}
        shown={["priority"]}
        onReload={() => {
          undo();
          setFound("");
          onReload();
        }}
      />
      <ChangedMeanwhile told={[[label, meanwhile]]} />
      <div className="cell-form">
        <TextField
          label={label}
          name="priority"
          value={typed}
          onChange={(next) => {
            setTyped(next);
            setFound("");
          }}
          inputMode="numeric"
          maxLength={4}
          autoComplete="off"
          disabled={action.busy}
          error={found || refused.priority}
          hint={meanwhile}
        />
        <button type="submit" disabled={action.busy || typed.trim() === stored}>
          Set priority
        </button>
      </div>
    </form>
  );
}
