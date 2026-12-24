// The one menu of hirdir behind a button called More: at the end of the menu bar the pages that
// are not on the bar, in groups (P-398), and at the head of the page of an item or a circuit
// what is seldom done to it (P-399, P-402). A page is a link, as on the bar, so that it opens
// in a new tab as from any link; an act is a button. A screen reader hears which it is.

import {
  type FocusEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { NavLink } from "react-router";

/** A page of the menu bar, or of its menu. */
export interface MenuPage {
  to: string;
  name: string;
  /** The address of a page beneath it that does not begin with its own. */
  also?: string;
}

export interface PageGroup {
  title: string;
  pages: readonly MenuPage[];
}

/** Something to do to the record on show. */
export interface MoreChoice {
  label: string;
  act: () => void;
}

interface MoreMenuProps {
  /** The pages of the menu bar's own menu. */
  groups?: readonly PageGroup[];
  /** The page on show, where it is one of the menu. */
  current?: MenuPage | undefined;
  /** What the menu of one record offers. With none, there is no button. */
  choices?: readonly MoreChoice[];
  /** The name of that record: the button says it to who cannot see where it stands. */
  of?: string;
}

/**
 * The button opens and closes the menu. An arrow opens it on the page on show, or on the first
 * entry. Up, Down, Home and End move in it, and Left and Right go to the group beside. Escape
 * and a choice close it with the keyboard back on the button, and the choice then takes the
 * keyboard on. Tab out of it closes it, and so does a press anywhere else.
 */
export function MoreMenu({ groups = [], current, choices = [], of }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLUListElement>(null);
  const id = useId();

  const within = useCallback(
    (node: EventTarget | null) =>
      node instanceof Node && (button.current?.contains(node) || panel.current?.contains(node)),
    [],
  );

  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  // The menu ends where its button ends, or begins where the pages do, so that it is at its
  // button and in the window wherever the row of the pages wraps.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const [by, menu] = [button.current, panel.current];
      if (!by || !menu) return;
      menu.style.left = `${Math.max(by.offsetLeft + by.offsetWidth - menu.offsetWidth, 0)}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  // A press anywhere else closes the menu, and the keyboard goes where the press puts it.
  // Escape closes it wherever the keyboard is, as after a press on the title of a group.
  useEffect(() => {
    if (!open) return;
    const pressed = (event: PointerEvent) => {
      if (!within(event.target)) setOpen(false);
    };
    const escaped = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      event.preventDefault();
    };
    document.addEventListener("pointerdown", pressed);
    document.addEventListener("keydown", escaped);
    return () => {
      document.removeEventListener("pointerdown", pressed);
      document.removeEventListener("keydown", escaped);
    };
  }, [open, within, close]);

  function onKeyDown(event: KeyboardEvent) {
    const entries = [...(panel.current?.querySelectorAll<HTMLElement>("a, button") ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    // The first entry of the group that is so many groups on from the one the keyboard is in.
    const beside = (step: number) => {
      const lists = [...(panel.current?.querySelectorAll("ul") ?? [])];
      const list = lists.findIndex((one) => one.contains(document.activeElement));
      const first = lists.at((list + step) % lists.length)?.querySelector<HTMLElement>("a");
      return first ? entries.indexOf(first) : at;
    };
    let to: number;
    if (at < 0) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      flushSync(() => setOpen(true));
      // The page on show, or the first where none of the menu is.
      const pages = groups.flatMap((group) => group.pages);
      to = current ? pages.indexOf(current) : 0;
    } else if (event.key === "ArrowDown") to = (at + 1) % entries.length;
    else if (event.key === "ArrowUp") to = at - 1;
    else if (event.key === "ArrowRight") to = beside(1);
    else if (event.key === "ArrowLeft") to = beside(-1);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = -1;
    else return;
    entries.at(to)?.focus();
    event.preventDefault();
  }

  // Tab out of the menu closes it. A press on what takes no focus is told by `pressed`.
  function onBlur(event: FocusEvent) {
    if (event.relatedTarget !== null && !within(event.relatedTarget)) setOpen(false);
  }

  const ofRecord = groups.length === 0;
  if (ofRecord && choices.length === 0) return null;
  const look = current ? "more-button t-tab t-current" : "more-button t-tab";
  return (
    <div className="more">
      <button
        type="button"
        ref={button}
        className={ofRecord ? undefined : look}
        aria-expanded={open}
        aria-controls={id}
        aria-current={current ? "true" : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      >
        {current ? (
          <>
            <span className="visually-hidden">More: </span>
            {current.name}
          </>
        ) : (
          "More"
        )}
        {of && <span className="visually-hidden"> for {of}</span>}
        <span aria-hidden="true"> ▾</span>
      </button>
      <ul
        className={ofRecord ? "more-pages more-acts t-popup" : "more-pages t-popup"}
        id={id}
        ref={panel}
        hidden={!open}
      >
        {groups.map(({ title, pages }) => (
          <li key={title}>
            {/* A screen reader hears it as the name of the list. */}
            <span className="t-menu-title" aria-hidden="true">
              {title}
            </span>
            <ul aria-label={title}>
              {pages.map((page) => (
                <li key={page.to}>
                  <NavLink
                    className={page === current ? "t-menu-item t-selected" : "t-menu-item"}
                    to={page.to}
                    onClick={close}
                    onKeyDown={onKeyDown}
                    onBlur={onBlur}
                  >
                    {page.name}
                  </NavLink>
                </li>
              ))}
            </ul>
          </li>
        ))}
        {choices.map(({ label, act }) => (
          <li key={label}>
            <button
              type="button"
              className="t-menu-item"
              onClick={() => {
                close();
                act();
              }}
              onKeyDown={onKeyDown}
              onBlur={onBlur}
            >
              {label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
