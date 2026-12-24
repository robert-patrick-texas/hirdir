// The menu at the end of the pages of the menu bar: the pages that are not on the bar, in
// groups (P-398). Its entries are links, as those of the bar are, so that a page opens in a
// new tab as from any link, and a screen reader hears a link.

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

export function MoreMenu({
  groups,
  current,
}: {
  groups: readonly PageGroup[];
  /** The page on show, where it is one of the menu. */
  current: MenuPage | undefined;
}) {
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
    const links = [...(panel.current?.querySelectorAll("a") ?? [])];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    // The first link of the group that is so many groups on from the one the keyboard is in.
    const beside = (step: number) => {
      const lists = [...(panel.current?.querySelectorAll("ul") ?? [])];
      const list = lists.findIndex((one) => one.contains(document.activeElement));
      return links.indexOf(
        lists.at((list + step) % lists.length)?.querySelector("a") as HTMLAnchorElement,
      );
    };
    let to: number;
    if (at < 0) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      flushSync(() => setOpen(true));
      // The page on show, or the first where none of the menu is.
      const pages = groups.flatMap((group) => group.pages);
      to = current ? pages.indexOf(current) : 0;
    } else if (event.key === "ArrowDown") to = (at + 1) % links.length;
    else if (event.key === "ArrowUp") to = at - 1;
    else if (event.key === "ArrowRight") to = beside(1);
    else if (event.key === "ArrowLeft") to = beside(-1);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = -1;
    else return;
    links.at(to)?.focus();
    event.preventDefault();
  }

  // Tab out of the menu closes it. A press on what takes no focus is told by `pressed`.
  function onBlur(event: FocusEvent) {
    if (event.relatedTarget !== null && !within(event.relatedTarget)) setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        ref={button}
        className={current ? "more-button t-tab t-current" : "more-button t-tab"}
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
        <span aria-hidden="true"> ▾</span>
      </button>
      <ul className="more-pages t-popup" id={id} ref={panel} hidden={!open}>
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
      </ul>
    </>
  );
}
