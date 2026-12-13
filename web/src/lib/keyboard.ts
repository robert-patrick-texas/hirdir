// 0.9.23: where the keyboard is after a change, and where that stands in the window (P-360).

/**
 * Whether nothing on the page has the keyboard, as where what had it was disabled or has
 * gone. Where something has it, somebody put it there, and it is left to them.
 */
export function keyboardLost(): boolean {
  const now = document.activeElement;
  return now === null || now === document.body;
}

/** The ref of a button that comes in the place of what had the keyboard, and so takes it. */
export function takeKeyboard(button: HTMLElement | null): void {
  if (button && keyboardLost()) button.focus({ preventScroll: true });
}

// How long a form is held where it stands, in milliseconds.
const SETTLE = 15_000;

/** The form that is held, and where what has the keyboard in it is to stand in the window. */
let hold: { form: HTMLElement; stands: number } | null = null;

/**
 * Hold a form where it stands in the window while the page settles. The parts of a page
 * above a form may come after the keyboard is put in it, or are read again after its save,
 * shrink and grow, and push it out of the window with the keyboard still in it: the browser
 * does not follow a field that the page itself focused. For a quarter of a minute, whenever
 * the keyboard is in the form, the window follows it as the page above it grows or shrinks.
 * A person who scrolls is not held: scrolling does not move the form on the page, and only
 * that is followed. A form made anew in the place of the one that was held is held where
 * that one stood.
 */
export function holdInView(form: HTMLElement): void {
  const within = () => (form.contains(document.activeElement) ? document.activeElement : null);
  let at = within();
  // The field that has the keyboard; or the form, where that is its foot, which stays in the
  // window by itself.
  const top = () => (at && !at.closest(".form-foot") ? at : form).getBoundingClientRect().top;
  const mine = { form, stands: hold && !hold.form.isConnected ? hold.stands : top() };
  hold = mine;
  const until = performance.now() + SETTLE;
  // Where it stood on the page, and how far the window was scrolled, when last looked at.
  let onPage = mine.stands + window.scrollY;
  let scrolled = window.scrollY;
  const look = () => {
    if (hold !== mine) return;
    if (!form.isConnected || performance.now() > until) {
      hold = null;
      return;
    }
    const now = within();
    if (now !== at) {
      at = now;
      mine.stands = top();
    } else if (at && Math.abs(top() + window.scrollY - onPage) > 1) {
      window.scrollBy(0, top() - mine.stands);
    } else if (window.scrollY !== scrolled) mine.stands = top();
    onPage = top() + window.scrollY;
    scrolled = window.scrollY;
    window.requestAnimationFrame(look);
  };
  look();
}
