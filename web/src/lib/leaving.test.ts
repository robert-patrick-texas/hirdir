import { afterEach, describe, expect, it, vi } from "vitest";
import {
  askFirst,
  asksFirst,
  goesElsewhere,
  goOn,
  keptNames,
  leaveFor,
  leaveNow,
  onceStayed,
  stayHere,
  waiting,
} from "./leaving";

let forget: Array<() => void> = [];
/** A box that is asked, and is answered by hand. */
function box(name = "Details") {
  let answer: (saved: boolean) => void = () => {};
  const settle = vi.fn(() => new Promise<boolean>((done) => (answer = done)));
  forget.push(askFirst({ name: () => name, settle, unsaved: () => true }));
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

  it("names everything that is not saved, and nothing that is", async () => {
    const [one, two, three] = [box("Details"), box("Asset tag of sw1"), box("Move")];
    void leaveFor(vi.fn());
    one.answer(false);
    two.answer(true);
    three.answer(false);
    await next();
    const held = waiting.get();
    expect(held && keptNames(held)).toBe("Details and Move");
  });

  it("tells once the person stays, and never where they go", async () => {
    const form = askFirst({
      name: () => "Details",
      form: () => null,
      settle: async () => false,
      unsaved: () => true,
    });
    forget.push(form);
    const [gone, stayed] = [vi.fn(), vi.fn()];
    void leaveFor(vi.fn());
    onceStayed(gone);
    await next();
    leaveNow();
    void leaveFor(vi.fn());
    onceStayed(stayed);
    await next();
    expect(stayed).not.toHaveBeenCalled();
    stayHere();
    stayHere();
    expect(stayed).toHaveBeenCalledTimes(1);
    expect(gone).not.toHaveBeenCalled();
  });

  it("tells as the page stays for a box, which asks nothing, and not where no way waits", async () => {
    const tell = vi.fn();
    onceStayed(tell);
    const one = box();
    void leaveFor(vi.fn());
    onceStayed(tell);
    one.answer(false);
    await next();
    expect(tell).toHaveBeenCalledTimes(1);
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

  it("is taken at once past a form that holds nothing, and from a record that is deleted", () => {
    let unsaved = false;
    const settle = vi.fn(async () => false);
    forget.push(
      askFirst({ name: () => "Details", form: () => null, settle, unsaved: () => unsaved }),
    );
    const go = vi.fn();
    void leaveFor(go);
    expect(go).toHaveBeenCalledTimes(1);
    unsaved = true;
    goOn(() => void leaveFor(go));
    expect(go).toHaveBeenCalledTimes(2);
    expect(settle).not.toHaveBeenCalled();
    expect(asksFirst()).toBe(true);
  });

  it("is taken where the one that is not saved has gone meanwhile", async () => {
    const one = box();
    const go = vi.fn();
    void leaveFor(go);
    forget.pop()?.();
    one.answer(false);
    await next();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("is the page's to take while it waits and while a form asks about it, and not at a refused box", async () => {
    const one = box();
    void leaveFor(vi.fn());
    expect(goesElsewhere()).toBe(true);
    one.answer(false);
    await next();
    expect(goesElsewhere()).toBe(false);
    stayHere();
    forget.push(
      askFirst({
        name: () => "Notes",
        form: () => null,
        settle: async () => false,
        unsaved: () => true,
      }),
    );
    void leaveFor(vi.fn());
    one.answer(true);
    await next();
    expect(waiting.get()).toMatchObject({ stayed: true });
    expect(goesElsewhere()).toBe(true);
    stayHere();
    expect(goesElsewhere()).toBe(false);
  });
});
