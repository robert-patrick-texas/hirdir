// A part of a page under a heading of its own (P-399). On the page of an item the parts are
// lines: each says its name with its count or its value, and opens in its place when it is
// pressed. On every other page the same part is a section under its heading, as it was.

import {
  type ComponentPropsWithoutRef,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useState,
} from "react";
import type { Loaded } from "../lib/hooks";
import { openEveryPart } from "../lib/parts";

/** Which parts are open, by the ids of their headings: null where parts are no lines. */
const Lines = createContext<Map<string, boolean> | null>(null);

/**
 * The parts within are lines that open. A print shows every one of them open. A part that goes
 * and comes back, as the record is read again, is open or closed as the person left it.
 */
export function PartLines({ children }: { children: ReactNode }) {
  const [open] = useState(() => new Map<string, boolean>());
  useEffect(() => {
    let close = () => {};
    const before = () => {
      close = openEveryPart();
    };
    const after = () => close();
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return (
    <Lines.Provider value={open}>
      <div className="part-lines">{children}</div>
    </Lines.Provider>
  );
}

/** What the line of a part says where what is in it could not be read, or not read again. */
export function unreadText(
  read: Pick<Loaded<unknown>, "data" | "error">,
  what = "",
): string | undefined {
  if (read.error === null) return undefined;
  return [what, read.data === undefined ? "not read" : "not read again"].filter(Boolean).join(" ");
}

interface PartProps extends Omit<ComponentPropsWithoutRef<"section">, "id" | "title"> {
  /** The id of its heading, which an address may name after its #. */
  id: string;
  title: ReactNode;
  /** What its line says of it while it is closed: its count or its value. */
  value?: ReactNode;
  /** What its line says where something in it could not be read (`unreadText`). */
  unread?: string | undefined;
  /** Open from the start, or as soon as it says so. It is then left as the person has it. */
  shown?: boolean;
  level?: 2 | 3;
  /** The heading takes the keyboard where what had it has gone. */
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}

export function Part(props: PartProps) {
  const { id, title, value, unread, shown = false, level = 2, headingRef, ...rest } = props;
  const { children, ...section } = rest;
  const lines = useContext(Lines);
  const [opened, setOpened] = useState(() => lines?.get(id) ?? shown);
  const [wasShown, setWasShown] = useState(shown);
  if (shown !== wasShown) {
    setWasShown(shown);
    if (shown) setOpened(true);
  }
  const Heading = `h${level}` as const;
  const heading = (
    <Heading id={id} {...(headingRef ? { ref: headingRef, tabIndex: -1 } : {})}>
      {title}
    </Heading>
  );
  if (!lines) {
    return (
      <section aria-labelledby={id} {...section}>
        {heading}
        {children}
      </section>
    );
  }
  return (
    <section
      aria-labelledby={id}
      {...section}
      className={["part", section.className].filter(Boolean).join(" ")}
    >
      <details
        open={opened}
        onToggle={(event) => {
          const now = event.currentTarget.open;
          lines.set(id, now);
          setOpened(now);
        }}
      >
        <summary>
          {heading}
          {(value !== undefined || unread) && (
            <span className="part-value">
              {value}
              {value !== undefined && unread && ", "}
              {unread && <span className="warn-words">{unread}</span>}
            </span>
          )}
        </summary>
        <div className="part-body">{children}</div>
      </details>
    </section>
  );
}
