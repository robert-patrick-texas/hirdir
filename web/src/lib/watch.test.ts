import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { waitAsTold, watchEvery } from "./watch";

/** A clock that is moved by hand, with the timers that go off as it moves. */
function clock() {
  let at = 0;
  let made = 0;
  const timers = new Map<number, { due: number; run: () => void }>();
  return {
    now: () => at,
    setTimer(run: () => void, wait: number) {
      made += 1;
      timers.set(made, { due: at + wait, run });
      return made;
    },
    clearTimer(timer: unknown) {
      timers.delete(timer as number);
    },
    /** Move on, each timer going off at its own time and in order. */
    async pass(milliseconds: number) {
      const end = at + milliseconds;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.due <= end)
          .sort(([, one], [, other]) => one.due - other.due)[0];
        if (!due) break;
        at = Math.max(at, due[1].due);
        timers.delete(due[0]);
        due[1].run();
        await settled();
      }
      at = end;
      await settled();
    },
    waiting: () => timers.size,
  };
}

/** Let what follows an answer happen. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

interface Asked {
  at: number;
  signal: AbortSignal;
  answer: () => void;
  fail: (why: unknown) => void;
}

/** A watch whose requests are answered by hand. */
function setup(options: { visible?: boolean } = {}) {
  const time = clock();
  const asked: Asked[] = [];
  const page = { visible: options.visible ?? true };
  const watch = watchEvery({
    every: 5000,
    visible: () => page.visible,
    setTimer: time.setTimer,
    clearTimer: time.clearTimer,
    ask: (signal) =>
      new Promise<void>((resolve, reject) => {
        asked.push({
          at: time.now(),
          signal,
          answer: resolve,
          fail: reject,
        });
        signal.addEventListener("abort", () => reject(new Error("let go")));
      }),
  });
  /** Answer the request that is out, after it has taken so long: well, or with a failure. */
  async function answer(took = 0, failure: unknown = null) {
    await time.pass(took);
    const last = asked.at(-1);
    if (failure !== null) last?.fail(failure);
    else last?.answer();
    await settled();
  }
  return { time, asked, page, watch, answer };
}

describe("waitAsTold", () => {
  it("is the usual wait after an answer, and after a failure that names no wait", () => {
    expect(waitAsTold(1000, null)).toBe(1000);
    expect(waitAsTold(1000, new ApiError({ status: 0, title: "No answer" }))).toBe(1000);
    expect(waitAsTold(1000, new ApiError({ status: 502, title: "Bad gateway" }))).toBe(1000);
  });

  it("is as long as a busy server says, where that is longer", () => {
    expect(waitAsTold(1000, { retryAfter: 5 })).toBe(5000);
    expect(waitAsTold(2000, { retryAfter: 5 })).toBe(5000);
    expect(waitAsTold(8000, { retryAfter: 5 })).toBe(8000);
    expect(waitAsTold(1000, { retryAfter: null })).toBe(1000);
    expect(waitAsTold(1000, { retryAfter: 0 })).toBe(1000);
    expect(waitAsTold(1000, new Error("no answer"))).toBe(1000);
    expect(waitAsTold(1000, undefined)).toBe(1000);
    const busy = new ApiError({
      status: 503,
      title: "Busy",
      busy: { health: "busy", because: [], refusing: "reads", retry_after: 5 },
    });
    expect(waitAsTold(1000, busy)).toBe(5000);
  });

  it("0.9.24: is as long as a proxy's 429 says, and not a moment as usual (P-366)", () => {
    const tooMany = new ApiError({ status: 429, title: "Too Many Requests", retryAfter: 7 });
    expect(tooMany.message).toBe("Too many attempts. Try again in 7 seconds.");
    expect(waitAsTold(1000, tooMany)).toBe(7000);
  });
});

describe("watchEvery", () => {
  it("0.9.25: asks at once, and again five seconds after each answer (P-374)", async () => {
    const { time, asked, watch, answer } = setup();
    watch.start();
    expect(asked.map((one) => one.at)).toEqual([0]);
    await answer(40);
    await time.pass(4999);
    expect(asked).toHaveLength(1);
    await time.pass(1);
    expect(asked.map((one) => one.at)).toEqual([0, 5040]);
    await answer(200);
    await time.pass(5000);
    expect(asked.map((one) => one.at)).toEqual([0, 5040, 10_240]);
  });

  it("0.9.25: begins as after any answer where the page has just had one (P-374)", async () => {
    const { time, asked, watch } = setup();
    watch.start({ failure: null });
    await time.pass(4999);
    expect(asked).toHaveLength(0);
    await time.pass(1);
    expect(asked.map((one) => one.at)).toEqual([5000]);
    watch.stop();
    const busy = setup();
    busy.watch.start({ failure: { retryAfter: 9 } });
    await busy.time.pass(8999);
    expect(busy.asked).toHaveLength(0);
    await busy.time.pass(1);
    expect(busy.asked.map((one) => one.at)).toEqual([9000]);
  });

  it("0.9.25: waits as long as a failure says, where that is longer (P-374)", async () => {
    const { time, asked, watch, answer } = setup();
    watch.start();
    const tooMany = new ApiError({ status: 429, title: "Too Many Requests", retryAfter: 30 });
    await answer(100, tooMany);
    await time.pass(29_999);
    expect(asked).toHaveLength(1);
    await time.pass(1);
    expect(asked.map((one) => one.at)).toEqual([0, 30_100]);
  });

  it("never has two requests out, however long an answer takes", async () => {
    const { time, asked, watch, answer } = setup();
    watch.start();
    await time.pass(12_000);
    expect(asked).toHaveLength(1);
    watch.look();
    watch.look();
    expect(asked).toHaveLength(1);
    // The slow answer comes: the next is asked a whole five seconds after it.
    await answer();
    await time.pass(4999);
    expect(asked).toHaveLength(1);
    await time.pass(1);
    expect(asked.map((one) => one.at)).toEqual([0, 17_000]);
  });

  it("waits the whole five seconds after a request that failed", async () => {
    const { time, asked, watch, answer } = setup();
    watch.start();
    await answer(100, new Error("no answer"));
    await time.pass(4999);
    expect(asked).toHaveLength(1);
    await time.pass(1);
    expect(asked.map((one) => one.at)).toEqual([0, 5100]);
    // And goes on asking, one at a time, while they fail.
    await answer(0, new Error("no answer"));
    await time.pass(5000);
    expect(asked.map((one) => one.at)).toEqual([0, 5100, 10_100]);
  });

  it("asks nothing while the page is hidden, and once at once on coming back", async () => {
    const { time, asked, page, watch, answer } = setup();
    watch.start();
    await answer(10);
    page.visible = false;
    watch.look();
    expect(time.waiting()).toBe(0);
    await time.pass(60_000);
    expect(asked).toHaveLength(1);
    page.visible = true;
    watch.look();
    expect(asked.map((one) => one.at)).toEqual([0, 60_010]);
    await answer(10);
    await time.pass(5000);
    expect(asked.map((one) => one.at)).toEqual([0, 60_010, 65_020]);
  });

  it("asks nothing when it starts hidden, until the page comes to the front", async () => {
    const { time, asked, page, watch } = setup({ visible: false });
    watch.start();
    await time.pass(20_000);
    expect(asked).toHaveLength(0);
    page.visible = true;
    watch.look();
    expect(asked).toHaveLength(1);
  });

  it("asks at once on coming to the front again, and is then five seconds from its answer", async () => {
    const { time, asked, watch, answer } = setup();
    watch.start();
    await answer(10);
    await time.pass(2000);
    // The browser says the tab is in front again while a request is two seconds old.
    watch.look();
    expect(asked.map((one) => one.at)).toEqual([0, 2010]);
    await answer(10);
    await time.pass(2990);
    // The request that was due at five seconds is not asked as well.
    expect(asked).toHaveLength(2);
    await time.pass(2010);
    expect(asked.map((one) => one.at)).toEqual([0, 2010, 7020]);
  });

  it("schedules nothing after an answer that comes while the page is hidden", async () => {
    const { time, asked, page, watch, answer } = setup();
    watch.start();
    page.visible = false;
    watch.look();
    await answer(300);
    expect(time.waiting()).toBe(0);
    await time.pass(30_000);
    expect(asked).toHaveLength(1);
  });

  it("lets go of what it asked when it stops, and asks nothing more", async () => {
    const { time, asked, watch } = setup();
    watch.start();
    watch.stop();
    expect(asked[0]?.signal.aborted).toBe(true);
    await time.pass(60_000);
    watch.look();
    watch.start();
    expect(asked).toHaveLength(1);
  });

  it("takes a request that could not be sent for one that failed", async () => {
    const time = clock();
    let asked = 0;
    const watch = watchEvery({
      every: 5000,
      visible: () => true,
      setTimer: time.setTimer,
      clearTimer: time.clearTimer,
      ask: () => {
        asked += 1;
        throw new Error("could not be sent");
      },
    });
    watch.start();
    await settled();
    expect(asked).toBe(1);
    await time.pass(5000);
    expect(asked).toBe(2);
  });
});
