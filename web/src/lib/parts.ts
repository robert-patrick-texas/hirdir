// A part of a page that is one line until it is opened (P-399): how another part of the page,
// or the address, opens it.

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
  const closed = [...document.querySelectorAll<HTMLDetailsElement>(".part > details:not([open])")];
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
