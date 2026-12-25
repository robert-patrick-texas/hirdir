// Going to another page while a box holds a text that is not saved (P-401). The box is asked
// first: it saves what it holds, and answers whether the page may go. A page waits for that
// answer. Where the text is not saved, the page stays, and the person may choose to go all
// the same.

/** A box that is asked before the page goes. */
export interface Box {
  /** What it is called, for the question that a form asks. */
  name: string;
  /** Of a form, which does not save by itself and asks: what tells it from the others. */
  form?: string;
  /** Save what the box holds. Answers whether nothing of it would be lost. */
  settle: () => Promise<boolean>;
  /** Whether it holds a text that is not saved, for the browser's own question. */
  unsaved: () => boolean;
}

/** The way that waits: while the boxes are asked, and after one of them was not saved. */
export interface Held {
  stayed: boolean;
  /** Once the page stayed: the boxes that are not saved, in the order that they were opened. */
  kept: readonly Box[];
}

interface Way extends Held {
  go: () => void;
}

const boxes = new Set<Box>();
const hearers = new Set<() => void>();
let held: Way | null = null;
// While the way is taken, what it does to go is not asked about again.
let going = false;

function hold(next: Way | null): void {
  held = next;
  for (const hearer of [...hearers]) hearer();
}

/** The browser asks before it closes or loads the page again, in its own words. */
function askBrowser(event: BeforeUnloadEvent): void {
  if ([...boxes].some((box) => box.unsaved())) event.preventDefault();
}

/** Ask a box before the page goes. Returns the means to ask it no more. */
export function askFirst(box: Box): () => void {
  if (boxes.size === 0) globalThis.addEventListener?.("beforeunload", askBrowser);
  boxes.add(box);
  return () => {
    boxes.delete(box);
    if (boxes.size > 0) return;
    globalThis.removeEventListener?.("beforeunload", askBrowser);
    if (held?.stayed) hold(null);
  };
}

/** Whether a box is to be asked before the page goes. */
export function asksFirst(): boolean {
  return boxes.size > 0 && !going;
}

/**
 * Go to another page once every box is saved. A second way chosen while they are asked is the
 * one that is taken. Where one is not saved, the page stays and the way is kept, for `leaveNow`.
 */
export async function leaveFor(go: () => void): Promise<void> {
  if (!asksFirst()) {
    go();
    return;
  }
  const asked = held !== null && !held.stayed;
  hold({ go, stayed: false, kept: [] });
  if (asked) return;
  const all = [...boxes];
  const saved = await Promise.all(all.map((box) => box.settle()));
  // The person has gone meanwhile, without the answer.
  if (held === null) return;
  if (saved.every(Boolean)) leaveNow();
  else hold({ ...held, stayed: true, kept: all.filter((_, at) => !saved[at]) });
}

/** Take the way that waits, whatever is not saved: the boxes are done, or the person chose to. */
export function leaveNow(): void {
  const way = held;
  hold(null);
  going = true;
  try {
    way?.go();
  } finally {
    going = false;
  }
}

/** What is not saved, by name, for the one question of the page: "Details and Add a segment". */
export function keptNames({ kept }: Held): string {
  const names = kept.map(({ name }) => name);
  return [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");
}

/** Forget a way that was not taken, as its box is saved now, or was put back. */
export function stayHere(): void {
  if (held?.stayed) hold(null);
}

/** The way that waits, for what a box says of it. */
export const waiting = {
  subscribe(hearer: () => void): () => void {
    hearers.add(hearer);
    return () => {
      hearers.delete(hearer);
    };
  },
  get: (): Held | null => held,
};
