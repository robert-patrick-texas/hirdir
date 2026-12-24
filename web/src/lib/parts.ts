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
const PART_WAIT = 10_000;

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
 * the address changes, and as a link to it is pressed again. `go` answers whether it is there.
 */
export function useAddressedPart(go: (id: string) => boolean): void {
  const reach = useEffectEvent(go);
  useEffect(() => {
    let waiting = 0;
    function seek(id: string, until: number) {
      window.clearTimeout(waiting);
      if (id === "" || reach(id) || performance.now() > until) return;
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
      window.removeEventListener("hashchange", named);
      document.removeEventListener("click", pressed);
    };
  }, []);
}
