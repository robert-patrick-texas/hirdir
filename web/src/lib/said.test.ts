import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announced, useSaid } from "./said";

const stage = vi.hoisted(() => {
  // As much of a browser as React needs to run a hook in a part that draws nothing.
  const doc = {
    activeElement: null,
    body: null,
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  for (const [name, value] of Object.entries({
    window: globalThis,
    document: doc,
    HTMLIFrameElement: class {},
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  const container = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: doc,
    textContent: "",
    firstChild: null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return { container };
});

describe("what a live region says (review R1, R2, D1)", () => {
  const saying = (ready: boolean, first: string, changed = false) => ({ ready, first, changed });
  const waiting = "Waiting to be previewed, in its turn.";

  it("holds nothing as it comes, so that what it is given a moment later is heard", () => {
    expect(announced(waiting, true, saying(false, waiting))).toBe("");
    expect(announced(waiting, true, saying(true, waiting))).toBe(waiting);
  });

  it("does not say again what had ended before the page came, until something else is said", () => {
    const old = "Nothing was applied: a record was changed after this preview was made.";
    expect(announced(old, false, saying(true, old))).toBe("");
    expect(announced("Waiting to be applied, in its turn.", false, saying(true, old, true))).toBe(
      "Waiting to be applied, in its turn.",
    );
    // Said again once it has been something else in between.
    expect(announced(old, false, saying(true, old, true))).toBe(old);
  });

  it("says what came after the page did, and holds it while it stays the same", () => {
    const failed = "The preview failed, and nothing was applied: an error.";
    expect(announced(failed, false, saying(true, ""))).toBe(failed);
    expect(announced(failed, false, saying(true, "", true))).toBe(failed);
  });
});

/** The words of a status line under way, as UnderWay has them, in a part that draws nothing. */
function Line({ words, seen }: { words: string; seen: { now: string } }) {
  const said = useSaid(words, true);
  useEffect(() => {
    seen.now = said;
  });
  return null;
}

// 0.9.25, round 4: the wait of UnderWay, which no test held (P-375). Its words come 400 ms
// after it comes onto the page, so that a screen reader hears them and a quick answer shows
// nothing.
describe("a status line under way (UnderWay)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("comes onto the page empty, and gets its words 400 ms later, not before", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const seen = { now: "not drawn" };
    const root = createRoot(stage.container as unknown as Element);
    await act(async () => root.render(createElement(Line, { words: "Loading…", seen })));
    expect(seen.now).toBe("");
    await act(async () => {
      vi.advanceTimersByTime(399);
    });
    expect(seen.now).toBe("");
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(seen.now).toBe("Loading…");
    await act(async () => root.unmount());
  });
});
