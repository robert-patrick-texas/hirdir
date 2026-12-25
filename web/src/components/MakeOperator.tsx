// 0.9.13: an operator made of a person in one press (P-284), on the page of a user and
// on the page of a contact who is behind none. The operator's contact is that person,
// its label the username where the person is a user and the contact's name where not,
// and its colour the next that no operator has (`next_for_operators` of GET /colours).
// The page of the operator made is opened. A name that is no label, as a contact's name
// over 40 characters, opens the label and the colour here at once, said in plain words,
// rather than offering a press that must fail; and a label the server does not take,
// another operator's, opens them too, with the refusal at the field and nothing lost.
// 0.9.36: the page it was made from says so too, for a person who stays there (P-409).

import { type FormEvent, useId, useRef, useState } from "react";
import { api } from "../api";
import { readColour } from "../lib/colour";
import { useAction } from "../lib/hooks";
import { labelProblem, refusedField } from "../lib/onboarding";
import { operatorPath } from "../lib/operators";
import { type SaidPart, saidWords } from "../lib/stacks";
import { Unsaved } from "./Closing";
import { ColourField, NEXT_COLOUR_HINT, readColours, useNextColour } from "./ColourPicker";
import { useGoToMade } from "./Created";
import { TextField } from "./Field";
import { Problem } from "./Problem";

interface MakeOperatorProps {
  /** The contact the operator is to stand for. */
  contactHid: string;
  /** The label it is given at first. */
  label: string;
  /** The person, as the button's words name them. */
  who: string;
  /**
   * 0.9.36: it was made: the page reads the person again, and says the words that are given once
   * the person stays (P-409).
   */
  onMade: (text: string, parts?: SaidPart[]) => void;
}

export function MakeOperator({ contactHid, label: proposed, who, onMade }: MakeOperatorProps) {
  const goToMade = useGoToMade();
  const action = useAction();
  // Open where the name is no label, or once the server refused the label or the colour:
  // then they are typed here, until Cancel.
  const [open, setOpen] = useState(() => labelProblem(proposed) !== null);
  const [label, setLabel] = useState(proposed);
  // The colour as chosen, or as read at the press; null until either.
  const [colour, setColour] = useState<string | null>(null);
  // Held at once, before the page draws the button as busy: a second press sends nothing.
  const out = useRef(false);
  // Made: no second one is offered while the page reads the person again.
  const [made, setMade] = useState(false);

  async function make(sent: { label: string; colour: () => Promise<string | null> }) {
    if (out.current) return;
    out.current = true;
    const result = await action.run(async () => {
      const chosen = await sent.colour();
      return await api.request("post", "/api/v1/operators", {
        body: {
          label: sent.label,
          contact_hid: contactHid,
          record_status: "active",
          ...(chosen ? { colour: chosen } : {}),
        },
      });
    });
    out.current = false;
    if (!result.ok) {
      // Refused for what can be typed here: the label and the colour are opened.
      if (refusedField(result.error.fields)) setOpen(true);
      return;
    }
    const operator = { to: operatorPath(result.value.hid), text: result.value.label };
    setMade(true);
    onMade("");
    // Said here for a person who stays for what is typed in another form, and only there (P-409).
    goToMade("Operator", operator.text, operator.to, () => {
      const said = ["Operator ", operator, " created."];
      onMade(saidWords(said), said);
    });
  }

  function press() {
    void make({
      label: proposed.trim(),
      // The next colour is asked for at the press: another operator may have taken the
      // one there was when the page was read.
      colour: async () => {
        const next = (await readColours(performance.now())).next_for_operators;
        setColour(next);
        return next;
      },
    });
  }

  if (made) return null;
  return (
    <div className="make-operator" data-testid="make-operator">
      <Problem error={action.error} shown={open ? ["label", "colour"] : []} />
      {open ? (
        <MakeOperatorForm
          who={who}
          label={label}
          onLabel={setLabel}
          colour={colour}
          onColour={setColour}
          refused={action.error?.fields ?? {}}
          busy={action.busy}
          done={action.done}
          onMake={(sent) => void make(sent)}
          onCancel={() => {
            setOpen(false);
            setLabel(proposed);
            action.clear();
          }}
          cancel={labelProblem(proposed) === null}
        />
      ) : (
        <p className="actions">
          <button type="button" onClick={press} disabled={action.busy}>
            Make an operator
          </button>{" "}
          <span className="muted">
            labelled <span className="mono">{proposed}</span>, in the next colour no operator has
          </span>
        </p>
      )}
    </div>
  );
}

interface MakeOperatorFormProps {
  who: string;
  label: string;
  onLabel: (label: string) => void;
  colour: string | null;
  onColour: (colour: string) => void;
  /** What the server refused, by field. */
  refused: Readonly<Record<string, string>>;
  busy: boolean;
  /** Whether it was made, and its page is on the way. */
  done: boolean;
  onMake: (sent: { label: string; colour: () => Promise<string | null> }) => void;
  onCancel: () => void;
  /** Whether Cancel is offered: not where the proposed label is itself no label. */
  cancel: boolean;
}

/**
 * The label and the colour of the operator, opened in place. The colour on show is the
 * one sent: the one chosen, or the next that no operator has, read as the form opened.
 * What is wrong with the label is said before anything is sent.
 */
function MakeOperatorForm(props: MakeOperatorFormProps) {
  const { who, label, onLabel, colour, onColour, refused, busy, done, onMake, onCancel } = props;
  const id = useId();
  const [first] = useState({ label, colour });
  const next = useNextColour();
  const shown = colour ?? next.next ?? "";
  // What is wrong with the label is said as it stands, the person's name at first.
  const fault = labelProblem(label);
  const labelError = refused.label ?? fault ?? undefined;
  const [colourFault, setColourFault] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    // A value that is no colour is said at the picker, as typed, and nothing is sent.
    const read = colour === null ? null : readColour(colour);
    setColourFault(read !== null && !read.ok ? read.error : null);
    if (fault !== null || (read !== null && !read.ok)) return;
    onMake({
      label: label.trim(),
      colour: async () => (read?.ok ? read.colour : await next.wait()),
    });
  }

  return (
    <form onSubmit={submit} className="stack make-operator-form" noValidate>
      <p className="hint" id={`${id}-why`}>
        Correct the label and colour, and the operator of {who} is made with them.
      </p>
      <TextField
        label="Label"
        name="label"
        value={label}
        onChange={onLabel}
        required
        autoComplete="off"
        hint="Short, your choice: at most 40 characters, with no semicolon. Lists and reports show it."
        error={labelError}
        disabled={busy}
      />
      <ColourField
        label="Colour"
        name="colour"
        value={shown}
        onChange={onColour}
        sample={label}
        hint={NEXT_COLOUR_HINT}
        error={colourFault ?? refused.colour}
        disabled={busy}
      />
      <p className="actions">
        <button type="submit" className="t-primary" disabled={busy}>
          Make the operator
        </button>
        {props.cancel && (
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
        <Unsaved
          holds={label !== first.label || colour !== first.colour}
          saving={busy}
          done={done}
        />
      </p>
    </form>
  );
}
