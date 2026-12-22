// 0.9.23: where the keyboard is after a change, and where that stands in the window (P-360).

import { type RefObject, useEffect, useRef } from "react";

/**
 * Whether nothing on the page has the keyboard, as where what had it was disabled or has
 * gone. Where something has it, somebody put it there, and it is left to them.
 */
export function keyboardLost(): boolean {
  const now = document.activeElement;
  return now === null || now === document.body;
}

/**
 * A button pressed by the keyboard is disabled, or goes, while its change is under way: the
 * foot it stands in takes the keyboard (`tabIndex={-1}`), so that it is not lost to the page.
 * A pointer had no ring on it, and gets none there (P-360). 0.9.33: or the heading given (P-397).
 */
export function keepKeyboardAt(
  foot: HTMLElement | null | undefined,
  heading: HTMLElement | null = null,
): void {
  const at = document.activeElement;
  if (foot && at && foot.contains(at) && at.matches(":focus-visible")) {
    (heading ?? foot).focus({ preventScroll: true });
  }
}

/** The ref of a button that comes in the place of what had the keyboard, and so takes it. */
export function takeKeyboard(button: HTMLElement | null): void {
  if (button && keyboardLost()) button.focus({ preventScroll: true });
}

/**
 * The ref of the form of a view, which is drawn anew as its view is asked for, so that the
 * keyboard is lost with it. The box that the server refused takes the keyboard, and a screen
 * reader then says what is wrong. Whoever has put the keyboard elsewhere keeps it (P-396).
 */
export function useRefusedBox(refused: boolean): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!refused || !keyboardLost()) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);
  return form;
}

/** The fields and buttons of a part that the keyboard goes to: on show, enabled, and no sort. */
function controls(within: Element): HTMLElement[] {
  const found = within.querySelectorAll<HTMLElement>(
    "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
  );
  return [...found].filter((one) => !one.closest("thead") && one.getClientRects().length > 0);
}

/**
 * 0.9.27: Reload pressed by the keyboard goes with the refusal it stood in, and the keyboard
 * would be lost to the page (P-384). It goes to the first field or button that comes after
 * the refusal in the part it stands in, or else to the first of that part: the next key there
 * makes the change again. Whoever has put the keyboard elsewhere keeps it. 0.9.27: a form
 * beneath a row stays through Reload too, and takes it the same way (P-386 (4)).
 */
export function keyboardAfterReload(refusal: HTMLElement | null): void {
  const part = refusal?.parentElement;
  if (!refusal || !part || !keyboardLost()) return;
  const all = controls(part);
  const next =
    all.find((one) => refusal.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING) ??
    all[0];
  if (!next) return;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
}

/**
 * 0.9.27: what had the keyboard has gone from the page, as a row that someone else removed:
 * a heading takes it, so that it is not lost to the page (P-386). Whoever has put the keyboard
 * elsewhere keeps it, and a pointer gets no ring. Answers whether the heading has it.
 */
export function keyboardToHeading(heading: HTMLElement | null): boolean {
  if (!heading || !keyboardLost()) return false;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  if (heading.matches(":focus-visible")) heading.scrollIntoView({ block: "nearest" });
  return document.activeElement === heading;
}

/** The heading of what a notice stands above: that of its section, or else of the page. */
export function headingOver(notice: HTMLElement | null): HTMLElement | null {
  const part = notice?.closest("section[aria-labelledby]");
  return part
    ? document.getElementById(part.getAttribute("aria-labelledby") ?? "")
    : document.querySelector("main h1");
}

/** Whether the middle of an element is in the window, with nothing over it. */
function onShow(node: Element): boolean {
  const { left, top, width, height } = node.getBoundingClientRect();
  return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

/**
 * Hold what has the keyboard in a form where it stands in the window, while the page above is
 * read again. The browser does it by itself, for the first thing that it finds in the window:
 * `data-held`, by the style sheet, leaves it none before the one that has the keyboard. Only
 * what is on show is held. Whoever scrolls is let go until the next key in the form, and
 * whoever goes elsewhere on the page.
 */
export function useHeldInView(form: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const host = form.current;
    if (!host) return;
    let held: { node: Element; top: number } | null = null;
    const letGo = () => {
      held?.node.removeAttribute("data-held");
      held = null;
    };
    const hold = () => {
      const at = document.activeElement;
      const foot = at?.closest(".form-foot");
      // Save pressed by a pointer loses the focus at once: what was held stays so.
      if (foot && !at?.matches(":focus-visible")) return;
      // The foot stays at that of the window by itself, and the form is held in its place.
      const node = foot ? host : at;
      if (held?.node === node) return;
      letGo();
      if (!at || !node || !host.contains(at) || !onShow(at)) return;
      node.setAttribute("data-held", "");
      held = { node, top: node.getBoundingClientRect().top };
    };
    const scrolled = () => {
      if (held && Math.abs(held.node.getBoundingClientRect().top - held.top) > 4) letGo();
    };
    document.addEventListener("focusin", hold);
    host.addEventListener("keydown", hold);
    document.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      letGo();
      document.removeEventListener("focusin", hold);
      host.removeEventListener("keydown", hold);
      document.removeEventListener("scroll", scrolled);
    };
  }, [form]);
}
