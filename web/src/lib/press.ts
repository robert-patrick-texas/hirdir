// What a press of a pointer begins and is not over yet (P-401). A box that closes as the press
// begins moves the page up beneath the pointer, and the release lands on something else: the
// click is lost. So what follows from leaving a box waits until the press is over.

const waiting = new Set<() => void>();
let down = false;

function over(): void {
  if (!down) return;
  down = false;
  // After the click, which comes with the release.
  setTimeout(() => {
    for (const run of [...waiting]) {
      waiting.delete(run);
      run();
    }
  }, 0);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const heard = { capture: true, passive: true } as const;
  window.addEventListener("mousedown", () => (down = true), heard);
  // A release is not always told: a text dragged, a menu of the browser, another window.
  for (const what of ["mouseup", "dragend", "contextmenu", "pointercancel", "keydown"]) {
    window.addEventListener(what, over, heard);
  }
  // The window's own: that of a box within it, which a press begins with, is heard here too.
  window.addEventListener("blur", (event) => event.target === window && over(), heard);
  window.addEventListener("mousemove", (event) => event.buttons === 0 && over(), heard);
}

/** Do this now, or once the press that is going on is over. */
export function afterPress(run: () => void): void {
  if (down) waiting.add(run);
  else run();
}
