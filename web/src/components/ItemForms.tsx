// The forms that a press opens on the page of an item (P-399) and of a circuit (P-402): the form
// of details, by Edit or by Change beside a fact, and the small ones, by a button in their part.
// Each takes the keyboard as it opens, and stays with what was typed until Close, which asks
// where something is not saved, and gives the keyboard back to the button that opens it.

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { keyboardLost } from "../lib/keyboard";
import { followHeading, openPart, PART_WAIT, useAddressedPart } from "../lib/parts";
import { Closable, CloseButton } from "./Closing";
import { bringIntoView } from "./RecordForm";

export type FormName =
  | "details"
  // Of an item.
  | "condition"
  | "observed"
  | "move"
  | "standing"
  // Of a circuit.
  | "cost"
  | "connect"
  | "contact";

/** That a form was asked for: the field to go to, or "" for its first, and which time it is. */
interface Asked {
  field: string;
  turn: number;
}

interface Forms {
  asked: Readonly<Partial<Record<FormName, Asked>>>;
  open: (name: FormName, field?: string) => void;
  close: (name: FormName) => void;
}

const FormsOfPage = createContext<Forms>({ asked: {}, open: () => {}, close: () => {} });

export function useForms(): Forms {
  return useContext(FormsOfPage);
}

/** The part each form is in, by the id of its heading; blank for one that is in no part. */
const PART_OF: Readonly<Record<FormName, string>> = {
  details: "",
  condition: "doing",
  observed: "doing",
  move: "lifecycle",
  standing: "lifecycle",
  cost: "costs",
  connect: "devices",
  contact: "",
};

/** The form of an item that an address asks for by the id of its heading. */
export const FORM_AT: Readonly<Record<string, FormName>> = {
  details: "details",
  "set-condition": "condition",
  "set-observed": "observed",
  move: "move",
  "standing-form": "standing",
};

/** The same for a circuit. */
export const CIRCUIT_FORM_AT: Readonly<Record<string, FormName>> = {
  details: "details",
  "cost-form": "cost",
  "connect-devices": "connect",
  "name-circuit-contact": "contact",
};

export function ItemForms({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<Forms["asked"]>({});
  const [closed, setClosed] = useState<{ name: FormName } | null>(null);
  // How often any form was asked for. It never goes back, so that a form closed and opened
  // again is told from the one that has the keyboard already.
  const turns = useRef(0);
  const open = useCallback((name: FormName, field = "") => {
    openPart(PART_OF[name]);
    turns.current += 1;
    const turn = turns.current;
    setAsked((was) => ({ ...was, [name]: { field, turn } }));
  }, []);
  const close = useCallback((name: FormName) => {
    setAsked(({ [name]: _, ...rest }) => rest);
    setClosed({ name });
  }, []);
  // The button that opens the form is there again: it takes the keyboard back.
  useEffect(() => {
    if (!closed) return;
    const button = document.querySelector<HTMLElement>(`button[data-opens="${closed.name}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }, [closed]);
  const forms = useMemo(() => ({ asked, open, close }), [asked, open, close]);
  return <FormsOfPage.Provider value={forms}>{children}</FormsOfPage.Provider>;
}

/**
 * Open the part, or the form for a person who may use it, that the address names after its #.
 * The window goes to the part, and again as what is in it is read, until the person moves it.
 */
export function useAddressed(forms: Readonly<Record<string, FormName>>, mayUse: boolean): void {
  const { open } = useForms();
  useAddressedPart((id) => {
    const form = forms[id];
    if (form && mayUse) {
      open(form);
      return () => {};
    }
    const heading = openPart(id);
    return heading && followHeading(heading, PART_WAIT);
  });
}

/** The buttons of a part that open its forms: each goes while its form is open. */
export function OpensForms({ of }: { of: ReadonlyArray<readonly [name: FormName, text: string]> }) {
  const { asked, open } = useForms();
  const shut = of.filter(([name]) => !asked[name]);
  if (shut.length === 0) return null;
  return (
    <p className="actions">
      {shut.map(([name, text]) => (
        <button key={name} type="button" data-opens={name} onClick={() => open(name)}>
          {text}
        </button>
      ))}
    </p>
  );
}

interface OpenedFormProps {
  name: FormName;
  /** The id of its heading. */
  id: string;
  title: string;
  level?: 2 | 3;
  /** Whether its fields are there: a form may wait for the lists it offers. */
  ready?: boolean;
  children: ReactNode;
}

/**
 * A form that was asked for, under its heading. The window goes to it at once, and the keyboard
 * to the field asked for, or to the first, as soon as the fields are there. The form draws Close
 * among its own buttons (`CloseButton`); Escape in it does the same. What it holds is of the
 * form alone: once closed, nothing of it is left, neither what was typed nor a refusal.
 */
export function OpenedForm(props: OpenedFormProps) {
  const { name, id, title, level = 3, ready = true, children } = props;
  const { asked, close } = useForms();
  const section = useRef<HTMLElement>(null);
  const reached = useRef(0);
  const from = useRef<Element | null>(null);
  const now = asked[name];
  useEffect(() => {
    const form = section.current;
    // Lists read again quietly later do not take the keyboard from where it is.
    if (!form || !now || reached.current === now.turn) return;
    if (!ready) {
      from.current = document.activeElement;
      form.scrollIntoView({ block: "start" });
      return;
    }
    reached.current = now.turn;
    // Whoever has put the keyboard elsewhere while the form was made ready keeps it there.
    const was = from.current;
    from.current = null;
    if (was && document.activeElement !== was && !keyboardLost()) return;
    const field =
      now.field === "" ? null : form.querySelector<HTMLElement>(`[name="${now.field}"]`);
    if (field) {
      field.scrollIntoView({ block: "center" });
      field.focus({ preventScroll: true });
    } else bringIntoView(form);
  }, [now, ready]);
  if (!now) return null;
  const Heading = `h${level}` as const;
  return (
    <section aria-labelledby={id} className="panel t-panel" ref={section}>
      <Heading id={id}>{title}</Heading>
      <Closable title={title} within={section} onClose={() => close(name)}>
        {children}
        {!ready && (
          <p className="actions">
            <CloseButton />
          </p>
        )}
      </Closable>
    </section>
  );
}

/**
 * From a fact to the field that changes it (P-185): it opens the form the field is in, moves
 * the window to the field and puts the keyboard in it. Nothing is changed here. It is a button
 * that reads as a link: it moves within the page and leaves its address as it is.
 */
export function ChangeLink({
  field,
  label,
  form = "details",
  text,
}: {
  field: string;
  label: string;
  /** The form the field is in, where it is not the form of details. */
  form?: FormName;
  /** What it says, where Change would not: "Name its host". */
  text?: string;
}) {
  const { open } = useForms();
  return (
    <button
      type="button"
      className="change-link"
      data-change={field}
      onClick={() => open(form, field)}
    >
      {text ?? (
        <>
          Change<span className="visually-hidden"> the {label.toLowerCase()}</span>
        </>
      )}
    </button>
  );
}
