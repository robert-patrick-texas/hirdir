import { afterEach, describe, expect, it, vi } from "vitest";
import { askFirst, asksFirst, leaveFor, leaveNow, stayHere, waiting } from "./leaving";

let forget: Array<() => void> = [];
/** A box that is asked, and is answered by hand. */
function box() {
  let answer: (saved: boolean) => void = () => {};
  const settle = vi.fn(() => new Promise<boolean>((done) => (answer = done)));
  forget.push(askFirst({ settle, unsaved: () => true }));
  return { settle, answer: (saved: boolean) => answer(saved) };
}
/** Let what waits on an answer go on. */
const next = () => new Promise((done) => setTimeout(done, 0));

afterEach(() => {
  stayHere();
  for (const one of forget) one();
  forget = [];
});

describe("the way to another page, while a box holds what is not saved", () => {
  it("is taken at once where no box is open", () => {
    const go = vi.fn();
    void leaveFor(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(waiting.get()).toBeNull();
  });

  it("waits until the box is saved, and is then taken", async () => {
    const one = box();
    const go = vi.fn();
    void leaveFor(go);
    expect(one.settle).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
    expect(waiting.get()).toMatchObject({ stayed: false });
    one.answer(true);
    await next();
    expect(go).toHaveBeenCalledTimes(1);
    expect(waiting.get()).toBeNull();
  });

  it("is not taken where one box is not saved, until the person chooses to go", async () => {
    const [one, other] = [box(), box()];
    const go = vi.fn();
    void leaveFor(go);
    one.answer(true);
    other.answer(false);
    await next();
    expect(go).not.toHaveBeenCalled();
    expect(waiting.get()).toMatchObject({ stayed: true });
    leaveNow();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("may be taken before the server has answered, and is taken once", async () => {
    const one = box();
    const go = vi.fn();
    void leaveFor(go);
    leaveNow();
    expect(go).toHaveBeenCalledTimes(1);
    one.answer(true);
    await next();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("is the last one chosen, and what it does to go is not asked about again", async () => {
    const one = box();
    const [first, second] = [vi.fn(), vi.fn(() => expect(asksFirst()).toBe(false))];
    void leaveFor(first);
    void leaveFor(second);
    expect(one.settle).toHaveBeenCalledTimes(1);
    one.answer(true);
    await next();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(asksFirst()).toBe(true);
  });

  it("is forgotten once the box is saved or put back after the page stayed", async () => {
    const one = box();
    const go = vi.fn();
    void leaveFor(go);
    one.answer(false);
    await next();
    stayHere();
    expect(waiting.get()).toBeNull();
    leaveNow();
    expect(go).not.toHaveBeenCalled();
  });
});
