// 0.9.33: a box that narrows a list by what the address of the page holds (P-397).

import { useState } from "react";

/**
 * What such a box holds: what the address asks for, until something is typed over it. An
 * address that asks for something else, as after Back or a press of the page in the menu
 * bar, is followed, so that the box never says other than the list beneath it shows.
 */
export function useAddressBox(asked: string): [string, (typed: string) => void] {
  const [held, setHeld] = useState({ asked, typed: asked });
  // Followed during the render that brings the address, as `useShown` keeps its answer.
  if (held.asked !== asked) setHeld({ asked, typed: asked });
  return [
    held.asked === asked ? held.typed : asked,
    (typed) => setHeld((was) => ({ ...was, typed })),
  ];
}
