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
import { openEveryPart } from "../lib/parts";

const AsLines = createContext(false);

/** The parts within are lines that open. A print shows every one of them open. */
export function PartLines({ children }: { children: ReactNode }) {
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
    <AsLines.Provider value={true}>
      <div className="part-lines">{children}</div>
    </AsLines.Provider>
  );
}

interface PartProps extends Omit<ComponentPropsWithoutRef<"section">, "id" | "title"> {
  /** The id of its heading, which an address may name after its #. */
  id: string;
  title: ReactNode;
  /** What its line says of it while it is closed: its count or its value. */
  value?: ReactNode;
  /** Open from the start, or as soon as it says so. It is then left as the person has it. */
  shown?: boolean;
  level?: 2 | 3;
  /** The heading takes the keyboard where what had it has gone. */
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}

export function Part(props: PartProps) {
  const { id, title, value, shown = false, level = 2, headingRef, children, ...section } = props;
  const lines = useContext(AsLines);
  const [opened, setOpened] = useState(shown);
  if (shown && !opened) setOpened(true);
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
      <details open={opened}>
        <summary>
          {heading}
          {value !== undefined && <span className="part-value">{value}</span>}
        </summary>
        <div className="part-body">{children}</div>
      </details>
    </section>
  );
}
