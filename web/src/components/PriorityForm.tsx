// The priority of a contact among those of its role, changed on its row: of a circuit, a
// carrier, an agreement, a contract or a place. 0.9.20: what is no number is said beneath the
// box once the button or Enter is pressed, as every form says it, and takes the focus.

import { type FormEvent, useState } from "react";
import { useAction } from "../lib/hooks";
import { read } from "../lib/patch";
import { fieldErrors } from "../lib/problems";
import { TextField } from "./Field";
import { useShownRefusal } from "./RecordForm";

const SPEC = { name: "priority", label: "Priority", kind: "integer" } as const;

/** Change the priority of one naming: 1 is listed, and asked, first. */
export function PriorityForm(props: {
  /** Who it is, and as what, for the label and for what is said after. */
  what: string;
  priority: number;
  save: (priority: number) => Promise<unknown>;
  onChanged: (text: string) => void;
}) {
  const { what, priority, save, onChanged } = props;
  const [typed, setTyped] = useState(String(priority));
  const [found, setFound] = useState("");
  const action = useAction();
  const [form, refusedNow] = useShownRefusal();
  const refused = fieldErrors(action.error, ["priority"]).shown;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const given = read(SPEC, typed);
    const wrong = "error" in given ? given.error : given.value === null ? "Must not be blank." : "";
    setFound(wrong);
    if (wrong || !("value" in given)) {
      action.clear();
      refusedNow();
      return;
    }
    const result = await action.run(() => save(Number(given.value)));
    if (result.ok) onChanged(`The priority of ${what} is now ${given.value}.`);
    else refusedNow();
  }

  return (
    <form onSubmit={submit} className="cell-form" noValidate ref={form}>
      <TextField
        label={`Priority of ${what}`}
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
        error={found || (refused.priority ?? action.error?.message)}
      />
      <button type="submit" disabled={action.busy || typed.trim() === String(priority)}>
        Set priority
      </button>
    </form>
  );
}
