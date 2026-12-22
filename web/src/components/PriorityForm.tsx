// The priority of a contact among those of its role, changed on its row: of a circuit, a
// carrier, an agreement, a contract or a place. 0.9.20: what is no number is said beneath the
// box once the button or Enter is pressed, as every form says it, and takes the focus.

import { type FormEvent, useState } from "react";
import { type Removed, useAction, useHeld } from "../lib/hooks";
import { keyboardLost } from "../lib/keyboard";
import { read } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { TextField } from "./Field";
import { Problem } from "./Problem";
import { ChangedMeanwhile, useShownRefusal } from "./RecordForm";

const SPEC = { name: "priority", label: "Priority", kind: "integer", required: true } as const;

interface Naming {
  hid: string;
  row_version: number;
  priority: number;
}

/**
 * Change the priority of one naming: 1 is listed, and asked, first.
 *
 * 0.9.27: the form stays while the page reads the naming again, with what was typed. A
 * priority typed over another's change says so, a stale refusal offers Reload, and Reload
 * drops what was typed for what the naming now has, as every form does (P-386).
 *
 * 0.9.27: the box stays enabled while its change is out, so that a priority set by Enter
 * keeps the keyboard in it. Set priority is disabled once the change is made: the box takes the
 * keyboard from it (review of round 3, pages-2, P-386 (5)). 0.9.33: Set priority stays enabled
 * while the change is out too, as every button of a row, or Enter would do nothing: pressed
 * again then, either is not sent, and says so (P-397).
 *
 * 0.9.27: a priority set at once after another, before the page has read the naming again, is
 * sent at the version the first was answered with, and what is typed while a change is out
 * stays (P-386).
 */
export function PriorityForm(props: {
  /** Who it is, and as what, for the label and for what is said after. */
  what: string;
  /** The naming as it was read: its priority, and the version and HID its change goes with. */
  naming: Naming;
  /** Send the priority at the version given. Answers the naming as it then is. */
  save: (priority: number, version: number) => Promise<Naming>;
  onChanged: (text: string) => void;
  /** Read the naming again, as when someone else has changed it. */
  onReload: () => void;
  /** 0.9.27: the naming was removed meanwhile: its table says so (P-386). */
  onRemoved: Removed["heard"];
}) {
  const { what, save, onChanged, onReload, onRemoved } = props;
  // The naming as the last change made here left it, until the page has read that.
  const [own, setOwn] = useState(props.naming);
  const naming = own.row_version > props.naming.row_version ? own : props.naming;
  const stored = String(naming.priority);
  const [typed, setTyped, undo, meanwhile, took] = useHeld(stored, stored);
  const [found, setFound] = useState("");
  const action = useAction(naming.row_version, naming.hid, onRemoved);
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
    const at = document.activeElement;
    const again = action.busy;
    const result = await action.run(() => save(Number(given.value), naming.row_version));
    if (!result.ok) {
      // Pressed again while the change before is out: the box keeps the keyboard.
      if (again) return;
      // The refusal takes the keyboard from the box, as from a button that was disabled: to
      // Reload, or back to the box where it refused the value.
      if (document.activeElement === at && at instanceof HTMLElement) at.blur();
      refusedNow();
      return;
    }
    setOwn(result.value);
    took(typed, String(result.value.priority));
    onChanged(`The priority of ${what} is now ${given.value}.`);
    // Set priority is disabled, or is about to be once the naming is read again.
    const box = form.current?.querySelector<HTMLElement>('input[name="priority"]');
    if (keyboardLost() || document.activeElement === at) box?.focus();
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
          error={found || refused.priority}
          hint={meanwhile}
        />
        <button type="submit" disabled={typed.trim() === stored}>
          Set priority
        </button>
      </div>
    </form>
  );
}
