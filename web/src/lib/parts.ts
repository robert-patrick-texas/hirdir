// A part of a page that is one line until it is opened (P-399): how another part of the page,
// or the address, opens it.

import { useEffect, useEffectEvent } from "react";

/**
 * Open the part that holds an element, and each part around it. Answers the element, or null
 * where the page has none of that id.
 */
export function openPart(id: string): HTMLElement | null {
  const found = document.getElementById(id);
  let around = found?.closest("details") ?? null;
  while (around) {
    around.open = true;
    around = around.parentElement?.closest("details") ?? null;
  }
  return found;
}

/**
 * Open every part of the page, as a print needs them, and answer how to close them again: only
 * those that were closed.
 */
export function openEveryPart(): () => void {
  const closed = [
    ...document.querySelectorAll<HTMLDetailsElement>(
      ".part > details:not([open]), .where-from:not([open])",
    ),
  ];
  for (const one of closed) one.open = true;
  return () => {
    for (const one of closed) one.open = false;
  };
}

// What a person does to move the window, or to work on the page: each lets the window go.
const MOVES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/**
 * Bring a heading to the top of the window, and again each time that the page grows or shrinks,
 * as what is in a part is read after the window has moved to it. It ends after so many
 * milliseconds, or as soon as the person scrolls, presses or types. Answers how to end it.
 */
export function followHeading(heading: HTMLElement, most: number): () => void {
  const move = () => heading.scrollIntoView({ block: "start" });
  const watcher = new ResizeObserver(move);
  const end = () => {
    watcher.disconnect();
    window.clearTimeout(timer);
    for (const kind of MOVES) window.removeEventListener(kind, end, true);
  };
  const timer = window.setTimeout(end, most);
  for (const kind of MOVES) window.addEventListener(kind, end, { capture: true, passive: true });
  move();
  watcher.observe(heading.closest("main") ?? document.body);
  return end;
}

/** The part of the page that an address names after its #, or "" where it names none. */
export function partOfAddress(hash: string): string {
  try {
    return decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    return "";
  }
}

// How long an address waits for the part it names to be on the page, in milliseconds: a part
// may wait for what it reads, which a busy server sends late.
export const PART_WAIT = 10_000;

/** Go to the button within a part that begins its act, as More does. */
export function goToButton(part: string) {
  const button = openPart(part)
    ?.closest("section")
    ?.querySelector<HTMLElement>(".part-body button");
  button?.scrollIntoView({ block: "center" });
  button?.focus({ preventScroll: true });
}

/**
 * Open the part, or the form, that the address names after its #: as the page is opened, as
 * the address changes, and as a link to it is pressed again. `go` answers how to let the window
 * go, or null where the part is not on the page yet.
 */
export function useAddressedPart(go: (id: string) => (() => void) | null): void {
  const reach = useEffectEvent(go);
  useEffect(() => {
    let waiting = 0;
    let letGo: (() => void) | null = null;
    function seek(id: string, until: number) {
      window.clearTimeout(waiting);
      letGo?.();
      letGo = id === "" ? null : reach(id);
      if (id === "" || letGo || performance.now() > until) return;
      waiting = window.setTimeout(() => seek(id, until), 100);
    }
    const named = () => seek(partOfAddress(window.location.hash), performance.now() + PART_WAIT);
    const pressed = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.hash && link.pathname === window.location.pathname) {
        seek(partOfAddress(link.hash), performance.now() + PART_WAIT);
      }
    };
    named();
    window.addEventListener("hashchange", named);
    document.addEventListener("click", pressed);
    return () => {
      window.clearTimeout(waiting);
      letGo?.();
      window.removeEventListener("hashchange", named);
      document.removeEventListener("click", pressed);
    };
  }, []);
}
