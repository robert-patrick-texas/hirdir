// 0.9.8: a switch that stands alone is made a stack from its page, in one request (P-243).
// The form shows the name the stack will have, the switch's own from the start, says what
// goes from the switch to the stack, its registrations among it, and lets more switches be chosen, each with the box
// of a member that joins (P-217). The server makes the stack, moves what it holds for its
// members, and adds the others; the stack's page is shown afterwards, saying so. 0.9.36: so
// does the page of the switch, for a person who stays there (P-409).

import { type FormEvent, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, type Schemas } from "../api";
import { itemName } from "../lib/format";
import { buildMembers, type PendingMember } from "../lib/groups";
import { useAction } from "../lib/hooks";
import { keepKeyboardAt } from "../lib/keyboard";
import { goesElsewhere, onceStayed } from "../lib/leaving";
import { useRules, useSystemsOf } from "../lib/lists";
import { fieldErrors } from "../lib/problems";
import {
  givesUp,
  MEMBER_FIELDS,
  madeStackParts,
  makeStackText,
  refusedRows,
  type SaidPart,
  saidWords,
} from "../lib/stacks";
import { goingOn } from "../lib/systems";
import { Unsaved } from "./Closing";
import { TextField } from "./Field";
import { MemberPicker } from "./MemberPicker";
import { Problem } from "./Problem";

type Item = Schemas["ItemOut"];

/** The state the stack's page is reached with: what it says first. */
export function madeState(text: string): { made: string } {
  return { made: text };
}

interface MakeStackProps {
  item: Item;
  onCancel: () => void;
  /** 0.9.36: the stack was made: the page reads the switch again (P-409). */
  onMade: (stack: { to: string; text: string }) => void;
  /** 0.9.36: the person stays: what the page of the switch says of the stack (P-409). */
  onStayed: (said: SaidPart[]) => void;
  /** 0.9.26: read the item again, as Reload under a stale refusal does (P-381 (2)). */
  onReload: () => void;
}

/** Make it a stack: the name, what goes to the stack, and more members, sent as one request. */
export function MakeStack({ item, onCancel, onMade, onStayed, onReload }: MakeStackProps) {
  const navigate = useNavigate();
  const rules = useRules();
  // 0.9.20: its registrations with the systems that know the node go to the stack (P-349).
  const systems = useSystemsOf("items", item.hid);
  const { goes, stays } = goingOn(systems.data);
  const name = itemName(item);
  const own = item.name || item.hostname || "";
  const [stackName, setStackName] = useState(own);
  // What it began with: the item may be named anew while the form is open.
  const [first] = useState(own);
  const [pending, setPending] = useState<PendingMember[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<ReadonlyArray<{ item_hid: string }>>([]);
  const action = useAction(item.row_version, item.hid);
  const foot = useRef<HTMLParagraphElement>(null);
  const rowFields = sent.flatMap((_, index) =>
    ["item_hid", ...MEMBER_FIELDS].map((field) => `members.${index}.${field}`),
  );
  const known = ["name", "item_hid", ...rowFields];
  const refused = fieldErrors(action.error, known).shown;
  const answered = refusedRows(sent, refused, action.error?.existing ?? null);
  // A refusal of a member's item, as one in another stack, is said beside its row too.
  sent.forEach((member, index) => {
    const said = refused[`members.${index}.item_hid`];
    if (said) answered.errors[member.item_hid] = said;
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const built = buildMembers("stack", pending);
    setRowErrors(built.errors);
    if (Object.keys(built.errors).length > 0) {
      action.clear();
      return;
    }
    // 0.9.27: Make the stack is disabled while it is under way: the keyboard that pressed it
    // stays at the foot of the form, as with Record what is seen (P-384).
    keepKeyboardAt(foot.current);
    setSent(built.members);
    const typed = stackName.trim();
    const body: Schemas["MakeStack"] = {
      row_version: item.row_version,
      ...(typed ? { name: typed } : {}),
      ...(built.members.length > 0 ? { members: built.members } : {}),
    };
    // The answer is the stack, and does not say that the switch is newer too: a form of it that
    // stays is not sent until the switch is read again, and not refused as someone else's change
    // (P-409).
    const result = await action.run(
      () =>
        api.request("post", "/api/v1/items/{hid}/make-stack", { path: { hid: item.hid }, body }),
      undefined,
      givesUp(item) ? [{ version: item.row_version, hid: item.hid }] : [],
    );
    if (!result.ok) return;
    const { hid, name: text } = result.value;
    const stack = { to: `/groups/${encodeURIComponent(hid)}`, text };
    const said = madeStackParts(stack, name, built.members.length);
    onMade(stack);
    // A person who chose another way meanwhile goes there instead (P-406).
    if (!goesElsewhere()) navigate(stack.to, { state: madeState(saidWords(said)) });
    // Said here for a person who stays for what is typed in another form, and only there (P-409).
    onceStayed(() => onStayed(said));
  }

  return (
    <section className="panel t-panel make-stack" aria-labelledby="make-stack">
      <h3 id="make-stack">Make it a stack</h3>
      <form onSubmit={submit} className="stack" noValidate>
        <Problem error={action.error} shown={known} onReload={onReload} />
        <Problem error={rules.error ?? systems.error} />
        <div className="fields">
          <TextField
            label="Name of the stack"
            name="stack-name"
            value={stackName}
            onChange={setStackName}
            maxLength={200}
            autoComplete="off"
            error={refused.name}
            hint={`Left blank, ${name}'s own.`}
          />
        </div>
        {refused.item_hid && <p className="field-error">{refused.item_hid}</p>}
        <p className="hint" data-testid="make-stack-goes">
          {makeStackText(name, item, {
            goes: goes.map((system) => system.name),
            stays: stays.map((system) => system.name),
          })}
        </p>
        <fieldset className="plain">
          <legend>More members</legend>
          <p className="hint">
            {name} is member 1. Each switch added here joins as Add members adds it.
          </p>
          <MemberPicker
            type="stack"
            pending={pending}
            onChange={setPending}
            taken={[item.hid]}
            positions={[1]}
            next={2}
            errors={{ ...answered.errors, ...rowErrors }}
            holders={answered.holders}
            joins
            rules={rules.data ?? []}
            disabled={action.busy}
          />
        </fieldset>
        <p className="actions" ref={foot} tabIndex={-1}>
          <button type="submit" className="t-primary" disabled={action.busy}>
            Make the stack
          </button>
          <button type="button" onClick={onCancel} disabled={action.busy}>
            Cancel
          </button>
          <Unsaved
            holds={stackName !== first || pending.length > 0}
            saving={action.busy}
            done={action.done}
          />
        </p>
      </form>
    </section>
  );
}
