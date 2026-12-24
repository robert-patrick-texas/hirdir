// The button More at the head of an item's page, with the acts that are seldom done (P-399).

import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

export interface MoreChoice {
  label: string;
  act: () => void;
}

/**
 * A menu by the keys of one: the arrows, Home and End move in it, Escape closes it with the
 * keyboard back on More, and Tab leaves it. A press outside closes it.
 */
export function MoreMenu({ choices, of }: { choices: readonly MoreChoice[]; of: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // Where the menu would pass the left side of a narrow window, it opens to the right.
    if ((menu.current?.getBoundingClientRect().left ?? 0) < 0) {
      menu.current?.classList.add("t-menu-from-left");
    }
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    items[to]?.focus();
  }

  if (choices.length === 0) return null;
  return (
    <div className="more" ref={box}>
      <button
        type="button"
        ref={button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((was) => !was)}
      >
        More <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          tabIndex={-1}
          aria-label={`More for ${of}`}
          className="t-popup t-menu"
          ref={menu}
          onKeyDown={keys}
        >
          {choices.map(({ label, act }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="t-menu-item"
              onClick={() => {
                setOpen(false);
                act();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
