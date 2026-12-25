// Going to another page while a box holds a text that is not saved (P-401). The box is asked
// first: it saves what it holds, and answers whether the page may go. A page waits for that
// answer. Where the text is not saved, the page stays, and the person may choose to go all
// the same.

/** A box that is asked before the page goes. */
export interface Box {
  /** What it is called, for the question that a form asks. */
  name: () => string;
  /** Of a form, which does not save by itself and asks: where it stands. */
  form?: () => HTMLElement | null;
  /** Save what the box holds. Answers whether nothing of it would be lost. */
  settle: () => Promise<boolean>;
  /** Whether it holds a text that is not saved, for the browser's own question. */
  unsaved: () => boolean;
}

/** The way that waits: while the boxes are asked, and after one of them was not saved. */
export interface Held {
  stayed: boolean;
  /** Once the page stayed: what is not saved, by name, in the order that it was opened. */
  kept: ReadonlyArray<{ name: string; form: boolean }>;
}

interface Way extends Held {
  go: () => void;
}

const boxes = new Set<Box>();
const hearers = new Set<() => void>();
let held: Way | null = null;
// What is told once the person stays, of the way that waits.
let told: Array<() => void> = [];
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
    stayHere();
  };
}

/** Whether a box is to be asked before the page goes: a form only where it holds something. */
export function asksFirst(): boolean {
  return !going && [...boxes].some((box) => !box.form || box.unsaved());
}

/** Whether a form within a part of the page holds something that is not saved. */
export function holdsWithin(part: HTMLElement | null): boolean {
  return [...boxes].some((box) => part?.contains(box.form?.() ?? null) && box.unsaved());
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
  const asked = onTheWay();
  hold({ go, stayed: false, kept: [] });
  if (asked) return;
  const all = [...boxes];
  const saved = await Promise.all(all.map((box) => box.settle()));
  // The person has gone meanwhile, without the answer.
  if (held === null) return;
  // One that has gone meanwhile, as a form that closes once it is saved, holds nothing.
  const kept = all.filter((box, at) => !saved[at] && boxes.has(box));
  if (kept.length === 0) leaveNow();
  else {
    const named = kept.map(({ name, form }) => ({ name: name(), form: form !== undefined }));
    hold({ ...held, stayed: true, kept: named });
    // Only a form asks whether to stay: at a box the page has stayed already.
    if (!named.some((box) => box.form)) tellStayed();
  }
}

/** Whether the person is on the way to another page, which waits for the boxes. */
export function onTheWay(): boolean {
  return held !== null && !held.stayed;
}

/**
 * Whether the page is another way's to go: one waits for the boxes, or the question of a form is
 * asked about it. What was made meanwhile opens no page then. A box that was refused asks
 * nothing, and holds back no page.
 */
export function goesElsewhere(): boolean {
  return onTheWay() || (held?.kept.some((box) => box.form) ?? false);
}

/**
 * Tell once the person stays on the page, where a way was just asked for and waits. Nothing is
 * told where they go: the next page has its own words (P-411).
 */
export function onceStayed(tell: () => void): void {
  if (held !== null) told.push(tell);
}

function tellStayed(): void {
  const all = told;
  told = [];
  for (const tell of all) tell();
}

/** Take the way that waits, whatever is not saved: the boxes are done, or the person chose to. */
export function leaveNow(): void {
  const way = held;
  told = [];
  hold(null);
  if (way) goOn(way.go);
}

/** What is not saved, by name, for the one question of the page: "Details and Add a segment". */
export function keptNames({ kept }: Held): string {
  const names = kept.map(({ name }) => name);
  return [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");
}

/** Go on from a record that is deleted: nothing typed for it can be saved, so nothing is asked. */
export function goOn(go: () => void): void {
  going = true;
  try {
    go();
  } finally {
    going = false;
  }
}

/** Forget a way that was not taken, as its box is saved now, or was put back. */
export function stayHere(): void {
  if (!held?.stayed) return;
  hold(null);
  tellStayed();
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
