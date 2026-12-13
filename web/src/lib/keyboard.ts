/**
 * 0.9.23: whether nothing on the page has the keyboard, as where what had it was disabled
 * or has gone (P-360). Where something has it, somebody put it there, and it is left to them.
 */
export function keyboardLost(): boolean {
  const now = document.activeElement;
  return now === null || now === document.body;
}
