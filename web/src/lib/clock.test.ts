// Pins today's answer for 0.9.25 (P-370): what the pages read again by the clock, and which
// part of the Import page speaks of a failure. 0.9.25 puts the four timers that read again
// into one hook (P-374 (3)), and the rules of the past imports' failures into one rule
// (P-374 (4)); these tables say what each answers before that, request by request.
//
// The pages are drawn by React into a stand-in for the browser's document, with the clock
// in the test's hands and every answer of the server given here, so that a request that is
// not sent is seen not to be, with no wait. Round 1 left out three answers that 0.9.25
// changes, pinned since as they are now: the words of a proxy's 429 and the Loading… of the
// past imports while the server is away (P-377 (5)), and what the past imports say of their
// own failure while the job on the page is followed and read well, which is nothing: the
// list speaks only when no job is followed (P-374 (4)).
//
// 0.9.25: the four readers are one hook, `useWatch` (P-374 (3)). Every reader reads
// nothing while the tab is hidden, honours `Retry-After` and counts from the answer: the
// cases that moved say what they answered before. About waits 30 seconds for an answer, as
// every page does (P-374 (7)). The reads of whether the background work runs, which the
// page asked while a job waited its turn, are gone: the job says it (P-374 (6)).

import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerLoad } from "../components/ServerLoad";
import { Import } from "../pages/Import";
import { askAgain } from "./hooks";
import type { Job } from "./preview";
import { useJob } from "./useJob";

const stage = vi.hoisted(() => {
  const HTML = "http://www.w3.org/1999/xhtml";

  /** As much of an element or a text of the document as React and these pages use. */
  class FakeNode {
    readonly nodeType: number;
    readonly nodeName: string;
    readonly tagName: string;
    readonly namespaceURI: string;
    readonly ownerDocument: FakeDocument;
    parentNode: FakeNode | null = null;
    childNodes: FakeNode[] = [];
    nodeValue: string | null = null;
    readonly style = { setProperty() {}, removeProperty() {} };
    private readonly attributes = new Map<string, string>();
    private given: string | undefined;

    constructor(doc: FakeDocument, nodeType: number, name: string, ns = HTML) {
      this.ownerDocument = doc;
      this.nodeType = nodeType;
      this.nodeName = name.toUpperCase();
      this.tagName = this.nodeName;
      this.namespaceURI = ns;
    }
    get firstChild(): FakeNode | null {
      return this.childNodes[0] ?? null;
    }
    get lastChild(): FakeNode | null {
      return this.childNodes.at(-1) ?? null;
    }
    get parentElement(): FakeNode | null {
      return this.parentNode;
    }
    get nextSibling(): FakeNode | null {
      const all = this.parentNode?.childNodes ?? [];
      return all[all.indexOf(this) + 1] ?? null;
    }
    appendChild(child: FakeNode): FakeNode {
      return this.insertBefore(child, null);
    }
    insertBefore(child: FakeNode, before: FakeNode | null): FakeNode {
      child.parentNode?.removeChild(child);
      const at = before ? this.childNodes.indexOf(before) : -1;
      if (at < 0) this.childNodes.push(child);
      else this.childNodes.splice(at, 0, child);
      child.parentNode = this;
      return child;
    }
    removeChild(child: FakeNode): FakeNode {
      this.childNodes = this.childNodes.filter((one) => one !== child);
      child.parentNode = null;
      return child;
    }
    setAttribute(name: string, value: unknown): void {
      this.attributes.set(name, String(value));
    }
    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name: string): boolean {
      return this.attributes.has(name);
    }
    removeAttribute(name: string): void {
      this.attributes.delete(name);
    }
    addEventListener(): void {}
    removeEventListener(): void {}
    focus(): void {}
    blur(): void {}
    scrollIntoView(): void {}
    closest(): null {
      return null;
    }
    contains(other: FakeNode | null): boolean {
      for (let node = other; node; node = node.parentNode) if (node === this) return true;
      return false;
    }
    getRootNode(): FakeDocument {
      return this.ownerDocument;
    }
    get value(): string {
      return this.given ?? this.getAttribute("value") ?? this.textContent;
    }
    set value(value: string) {
      this.given = value;
    }
    get options(): FakeNode[] {
      return this.all().filter((one) => one.nodeName === "OPTION");
    }
    get textContent(): string {
      if (this.nodeType === 3) return this.nodeValue ?? "";
      return this.childNodes.map((one) => one.textContent).join("");
    }
    set textContent(text: string) {
      this.childNodes = [];
      if (text) this.appendChild(this.ownerDocument.createTextNode(text));
    }
    /** Every element below this one, in the order of the page. */
    all(): FakeNode[] {
      return this.childNodes.flatMap((one) => (one.nodeType === 1 ? [one, ...one.all()] : []));
    }
  }

  /** As much of the document as React and these pages use. */
  class FakeDocument {
    readonly nodeType = 9;
    visibilityState: "visible" | "hidden" = "visible";
    readonly baseURI = "http://hirdir.example/";
    title = "";
    readonly activeElement = null;
    readonly defaultView = globalThis;
    readonly body: FakeNode;
    private readonly heard = new Map<string, Set<() => void>>();
    constructor() {
      this.body = this.createElement("body");
    }
    createElement(tag: string): FakeNode {
      return new FakeNode(this, 1, tag);
    }
    createElementNS(ns: string, tag: string): FakeNode {
      return new FakeNode(this, 1, tag, ns);
    }
    createTextNode(text: string): FakeNode {
      const node = new FakeNode(this, 3, "#text");
      node.nodeValue = text;
      return node;
    }
    querySelector(): null {
      return null;
    }
    addEventListener(type: string, run: () => void): void {
      const all = this.heard.get(type) ?? new Set();
      all.add(run);
      this.heard.set(type, all);
    }
    removeEventListener(type: string, run: () => void): void {
      this.heard.get(type)?.delete(run);
    }
    /** The tab goes behind other tabs, or comes to the front, as the browser tells a page. */
    show(visible: boolean): void {
      this.visibilityState = visible ? "visible" : "hidden";
      for (const run of [...(this.heard.get("visibilitychange") ?? [])]) run();
    }
  }

  // React does its work in turns of the event loop, each asked for with setImmediate: so
  // long as one is asked for and not yet run, React has work left to do.
  const { setImmediate: nextTurn } = globalThis as unknown as {
    setImmediate: (run: () => void) => unknown;
  };
  let turnsAsked = 0;
  const counted = (run: (...args: unknown[]) => void, ...args: unknown[]) => {
    turnsAsked += 1;
    return nextTurn(() => {
      turnsAsked -= 1;
      run(...args);
    });
  };
  /** Wait one turn of the event loop, and say whether React has work left after it. */
  const turn = () => new Promise<boolean>((done) => nextTurn(() => done(turnsAsked > 0)));

  const doc = new FakeDocument();
  const thrown: unknown[] = [];
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  for (const [name, value] of Object.entries({
    window: globalThis,
    setImmediate: counted,
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    HTMLIFrameElement: class {},
    addEventListener: () => {},
    removeEventListener: () => {},
    // What a page throws as it is drawn, which React tells the window of.
    dispatchEvent: (event: { error?: unknown }) => {
      thrown.push(event.error);
      return true;
    },
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
    cancelAnimationFrame: (frame: number) => clearTimeout(frame),
  })) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  return { doc, FakeNode, thrown, turn };
});

type Node = InstanceType<typeof stage.FakeNode>;

vi.mock("../auth", () => ({
  useAuth: () => ({ user: { hid: "USR-000001", username: "ada", role: "admin" } }),
}));

// --- the server ---------------------------------------------------------------------------

/** 2026-03-02 12:00 UTC: the clock of every test starts here, and times are counted from it. */
const START = Date.UTC(2026, 2, 2, 12);

interface Asked {
  /** Milliseconds after the test began. */
  at: number;
  path: string;
  signal: AbortSignal | null;
}

/**
 * An answer, or none at all: the server is away. An answer "after" comes so late, and one
 * "after" -1 at once, before the page has done what sending did.
 */
type Given = Response | "away";
type Answer = Given | { after: number; answer: Given };

let asked: Asked[] = [];
/** The answers that come with no time passing, once the page has done what sending did. */
const coming: (() => void)[] = [];
let answering: (path: string) => Answer = () => notFound();

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** A refusal, as the server's problem document, with Retry-After where it says to wait. */
function problem(status: number, title: string, detail: string, wait?: number, more = {}) {
  const headers: Record<string, string> = wait === undefined ? {} : { "Retry-After": String(wait) };
  return json({ title, detail, status, ...more }, status, headers);
}

const notFound = () => problem(404, "Not found", "Not found.");

/** How a read fails: the server away, a busy server, or an error of the server. */
const FAILS = {
  away: (): Given => "away",
  busy: (): Given =>
    problem(
      503,
      "Busy",
      "the server is busy and this request was not answered; try again shortly",
      5,
      {
        busy: { health: "busy", because: ["response_ms"], refusing: "reads", retry_after: 5 },
      },
    ),
  error: (): Given =>
    problem(500, "Server error", "something went wrong; the request ID is req-0001"),
} as const;
type Fails = keyof typeof FAILS;

/** A proxy in front of the server that refuses a request, saying when to try again. */
const tooMany = (seconds: number): Given => problem(429, "Too Many Requests", "", seconds);

vi.stubGlobal("fetch", (input: string, init: RequestInit = {}) => {
  const path = new URL(input).pathname;
  asked.push({ at: Date.now() - START, path, signal: init.signal ?? null });
  const given = answering(path);
  const { after, answer } =
    given instanceof Response || given === "away" ? { after: 0, answer: given } : given;
  return new Promise<Response>((done, fail) => {
    // A request that is let go ends at once, as in a browser.
    init.signal?.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError")));
    const come = () => (answer === "away" ? fail(new TypeError("Failed to fetch")) : done(answer));
    if (after < 0) come();
    else if (after > 0) setTimeout(come, after);
    else coming.push(come);
  });
});

/** When a route was asked for, in milliseconds after the test began. */
function readsOf(path: string): number[] {
  return asked.filter((one) => one.path === path).map((one) => one.at);
}

// --- the clock ------------------------------------------------------------------------------

/**
 * Let React and the answers do all they do now, with no time passing. An answer comes as
 * from the network: once the page has done all that sending its request made it do.
 */
async function settle(): Promise<void> {
  for (let turns = 0; turns < 10_000; turns += 1) {
    if (await stage.turn()) continue;
    if (coming.length === 0) return;
    for (const come of coming.splice(0)) come();
  }
  throw new Error("The page is still busy after 10,000 turns of the event loop.");
}

/** Move the clock on, each timer going off at its time, and what follows it done. */
async function pass(milliseconds: number): Promise<void> {
  const end = Date.now() + milliseconds;
  const stop = setTimeout(() => {}, milliseconds);
  while (Date.now() < end) {
    vi.advanceTimersToNextTimer();
    await settle();
  }
  clearTimeout(stop);
  vi.advanceTimersByTime(0);
  await settle();
}

/** Move the clock to so many milliseconds after the test began. */
async function passTo(at: number): Promise<void> {
  await pass(at - (Date.now() - START));
}

let leave: () => void = () => {};

beforeEach(() => {
  vi.useFakeTimers({
    now: START,
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  asked = [];
  coming.length = 0;
  stage.doc.visibilityState = "visible";
});

afterEach(async () => {
  await close();
  vi.useRealTimers();
  // A page that failed as it was drawn answers nothing that is pinned here.
  expect(stage.thrown.splice(0)).toEqual([]);
});

/** Open a page at its address: an import, the Import page, or About's measures. */
async function open(path: string): Promise<Node> {
  const container = stage.doc.createElement("div");
  const root = createRoot(container as unknown as Element);
  root.render(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(
        Routes,
        null,
        createElement(Route, { path: "/import", element: createElement(Import) }),
        createElement(Route, { path: "/import/:hid", element: createElement(Import) }),
        createElement(Route, { path: "/about", element: createElement(ServerLoad) }),
        createElement(Route, { path: "/given", element: createElement(GivenJob) }),
      ),
    ),
  );
  leave = () => root.unmount();
  await settle();
  return container;
}

/**
 * A job the page holds already and reads afresh, as the Import page holds the answer of a
 * file it sent: one that is previewed, and so not followed.
 */
function GivenJob() {
  const given = job("previewed") as unknown as Job;
  const followed = useJob(given.hid, { first: given, afresh: true });
  return createElement("p", null, followed.error?.message ?? "");
}

/** Leave the page: what it shows is gone. */
async function close(): Promise<void> {
  leave();
  leave = () => {};
  await settle();
}

// --- what is read ---------------------------------------------------------------------------

const JOB = "/api/v1/imports/IMP-000001";
const LIST = "/api/v1/imports";
const LOAD = "/api/v1/about/load";

type Status = "previewing" | "previewed" | "queued" | "applying" | "applied" | "stopped" | "failed";

function job(status: Status, more: Record<string, unknown> = {}) {
  return {
    hid: "IMP-000001",
    status,
    source: "file",
    entity: "contacts",
    mode: "create",
    file_name: "contacts.csv",
    file_sha256: null,
    system: null,
    system_hid: null,
    complete: null,
    row_count: 120,
    rows_previewed: 120,
    rows_done: status === "applying" ? 10 : status === "applied" ? 120 : 0,
    ahead: 0,
    created: 120,
    updated: 0,
    unchanged: 0,
    rejected: 0,
    unmatched: 0,
    unmatched_first: [],
    not_reported: 0,
    not_reported_first: [],
    not_reported_held: null,
    applied: status === "applied" ? 120 : 0,
    stale: 0,
    skip_rejected: false,
    failure: null,
    created_at: "2026-03-02T11:00:00Z",
    created_by: "USR-000001",
    created_by_name: "Ada Example",
    applied_at: null,
    applied_by: null,
    applied_by_name: null,
    ...more,
  };
}

/** A page of the past imports, each of the statuses given. */
function list(...statuses: Status[]) {
  const items = statuses.map((status, at) =>
    job(status, { hid: `IMP-00010${at}`, file_name: `file-${at}.csv` }),
  );
  return { items, total: items.length, limit: 20, offset: 0 };
}

/** The server's measures, as About draws them. */
function load() {
  return {
    health: "good",
    refusing: "nothing",
    because: [],
    ceiling: { response_ms: 3000, cpu_percent: 95, over_seconds: 30, fewest_requests: 21 },
    measures: { response_ms: null, requests: 0, reads_ms: null, reads: 0, cpu_percent: 2.5 },
    window_seconds: 600,
    step_seconds: 5,
    started_at: "2026-03-02T11:00:00Z",
    at: "2026-03-02T12:00:00Z",
    totals: {
      requests: 1,
      ok: 1,
      not_accepted: 0,
      failed: 0,
      busy: 0,
      response_ms: { low: 1, average: 1, high: 1, p50: 1, p95: 1, p99: 1 },
      cpu_percent: { low: 1, average: 1, high: 1 },
      bands: { bounds_ms: [1000, 2000, 3000], counts: [1, 0, 0, 0] },
    },
    in_flight: { count: 0, oldest_ms: null },
    process: { memory_bytes: 1000 },
    host: {
      memory_total_bytes: null,
      memory_used_bytes: null,
      memory_free_bytes: null,
      disk_total_bytes: null,
      disk_free_bytes: null,
      processors: null,
      load_1m: null,
    },
    worker: "running",
    points: {
      at: "2026-03-02T11:59:55Z",
      requests: [1],
      average_ms: [1],
      high_ms: [1],
      p50_ms: [1],
      p95_ms: [1],
      cpu_percent: [1],
      busy: [0],
    },
    slowest: [],
    slowest_long: [],
    people: [],
  };
}

/** Answers in turn, the last of them again and again. */
function inTurn(...answers: (() => Answer)[]): () => Answer {
  let next = 0;
  return () => {
    const one = answers[Math.min(next, answers.length - 1)];
    next += 1;
    return one ? one() : "away";
  };
}

const ok = (body: unknown) => () => json(body);
const late = (after: number, answer: () => Given) => (): Answer => ({ after, answer: answer() });
const atOnce = (answer: () => Given) => (): Answer => ({ after: -1, answer: answer() });

/** Answer each route by its own rule, and anything else as not found. */
function serve(routes: Record<string, () => Answer>): void {
  answering = (path) => routes[path]?.() ?? notFound();
}

// Pins today's answer for 0.9.25 (P-370).
describe("the job on the Import page, read again by the clock (useJob)", () => {
  it("reads a job under way at once, and a second after each answer", async () => {
    serve({ [JOB]: ok(job("applying")), [LIST]: ok(list()) });
    await open("/import/IMP-000001");
    await passTo(3500);
    expect(readsOf(JOB)).toEqual([0, 1000, 2000, 3000]);
  });

  it("counts the second from when a slow answer comes, not from when it was asked", async () => {
    serve({ [JOB]: late(400, () => json(job("applying"))), [LIST]: ok(list()) });
    await open("/import/IMP-000001");
    await passTo(4500);
    expect(readsOf(JOB)).toEqual([0, 1400, 2800, 4200]);
  });

  it.each([
    ["the server is away", 1000, FAILS.away],
    ["an error of the server", 1000, FAILS.error],
    ["a busy server that says to wait 5 seconds", 5000, FAILS.busy],
    ["a proxy's 429 that says to wait 7 seconds", 7000, () => tooMany(7)],
    ["a proxy's 429 that says to wait 0 seconds", 1000, () => tooMany(0)],
  ])("waits after a failed read of a job under way: %s, %i ms", async (_, wait, fails) => {
    serve({
      [JOB]: inTurn(ok(job("applying")), fails, ok(job("applying"))),
      [LIST]: ok(list()),
    });
    await open("/import/IMP-000001");
    await passTo(1000 + wait + 1500);
    expect(readsOf(JOB)).toEqual([0, 1000, 1000 + wait, 2000 + wait]);
  });

  it("goes on reading a job that could not be read at all, once a second, until it is", async () => {
    serve({
      [JOB]: inTurn(FAILS.away, FAILS.away, FAILS.away, ok(job("applied"))),
      [LIST]: ok(list()),
    });
    await open("/import/IMP-000001");
    await passTo(10_000);
    expect(readsOf(JOB)).toEqual([0, 1000, 2000, 3000]);
  });

  it.each([
    ["applied", "applied"],
    ["stopped", "stopped"],
    ["failed", "failed"],
    ["previewed", "previewed"],
  ] as const)("stops once the job is %s", async (_, ended) => {
    serve({
      [JOB]: inTurn(ok(job("applying")), ok(job("applying")), ok(job(ended))),
      [LIST]: ok(list()),
    });
    await open("/import/IMP-000001");
    await passTo(20_000);
    expect(readsOf(JOB)).toEqual([0, 1000, 2000]);
  });

  it("reads a job that is not under way once, and one the server has no more once", async () => {
    serve({ [JOB]: ok(job("previewed")), [LIST]: ok(list()) });
    await open("/import/IMP-000001");
    await passTo(20_000);
    expect(readsOf(JOB)).toEqual([0]);
    await close();
    asked = [];
    serve({ [JOB]: inTurn(ok(job("applying")), notFound), [LIST]: ok(list()) });
    await open("/import/IMP-000001");
    await pass(20_000);
    expect(readsOf(JOB)).toHaveLength(2);
  });

  it("reads a preview in the background a second after each answer too, until it is previewed", async () => {
    serve({
      [JOB]: inTurn(
        ok(job("previewing", { rows_previewed: 40 })),
        ok(job("previewing", { rows_previewed: 80 })),
        ok(job("previewed")),
      ),
      [LIST]: ok(list()),
    });
    await open("/import/IMP-000001");
    await passTo(20_000);
    expect(readsOf(JOB)).toEqual([0, 1000, 2000]);
  });

  // 0.9.25: it went on reading while the tab was behind others (P-374).
  it("reads nothing while the tab is behind others, and at once on coming back", async () => {
    serve({ [JOB]: ok(job("applying")), [LIST]: ok(list()) });
    await open("/import/IMP-000001");
    await passTo(500);
    stage.doc.show(false);
    await passTo(3500);
    expect(readsOf(JOB)).toEqual([0]);
    stage.doc.show(true);
    await settle();
    await passTo(4600);
    expect(readsOf(JOB)).toEqual([0, 3500, 4500]);
  });

  it("reads a job it holds again at Try again, where a busy server refused its reading", async () => {
    serve({ [JOB]: inTurn(FAILS.busy, ok(job("previewed"))) });
    await open("/given");
    await passTo(20_000);
    expect(readsOf(JOB)).toEqual([0]);
    askAgain();
    await settle();
    expect(readsOf(JOB)).toEqual([0, 20_000]);
    await passTo(40_000);
    expect(readsOf(JOB)).toEqual([0, 20_000]);
  });

  it("lets go of the read that is out when the page is left, and reads nothing more", async () => {
    serve({
      [JOB]: inTurn(
        ok(job("applying")),
        late(5000, () => json(job("applying"))),
      ),
    });
    await open("/import/IMP-000001");
    await passTo(1500);
    const out = asked.filter((one) => one.path === JOB).at(-1);
    expect(out?.signal?.aborted).toBe(false);
    await close();
    expect(out?.signal?.aborted).toBe(true);
    await passTo(20_000);
    expect(readsOf(JOB)).toEqual([0, 1000]);
  });
});

// Pins today's answer for 0.9.25 (P-370).
describe("the past imports, read again by the clock (PastJobs)", () => {
  it("reads the list again two seconds after each answer while one of it is under way", async () => {
    serve({
      [LIST]: inTurn(ok(list("applying", "applied")), ok(list("previewing")), ok(list("applied"))),
    });
    await open("/import");
    await passTo(20_000);
    expect(readsOf(LIST)).toEqual([0, 2000, 4000]);
  });

  it("counts the two seconds from when a slow answer comes", async () => {
    serve({ [LIST]: late(500, () => json(list("applying"))) });
    await open("/import");
    await passTo(6000);
    expect(readsOf(LIST)).toEqual([0, 2500, 5000]);
  });

  it.each([
    ["the server is away", 2000, FAILS.away],
    ["an error of the server", 2000, FAILS.error],
    ["a busy server that says to wait 5 seconds", 5000, FAILS.busy],
    ["a proxy's 429 that says to wait 7 seconds", 7000, () => tooMany(7)],
  ])(
    "waits after a failed read of a list that holds one under way: %s, %i ms",
    async (_, wait, fails) => {
      serve({ [LIST]: inTurn(ok(list("applying")), fails, ok(list("applying"))) });
      await open("/import");
      await passTo(2000 + wait + 2500);
      expect(readsOf(LIST)).toEqual([0, 2000, 2000 + wait, 4000 + wait]);
    },
  );

  it("reads a list with nothing under way once", async () => {
    serve({ [LIST]: ok(list("applied", "previewed", "stopped", "failed")) });
    await open("/import");
    await passTo(20_000);
    expect(readsOf(LIST)).toEqual([0]);
  });

  it.each(["away", "busy", "error"] as const)(
    "does not read the list again by itself where it failed (%s) and no job is followed",
    async (fails) => {
      serve({ [LIST]: FAILS[fails] });
      await open("/import");
      await passTo(20_000);
      expect(readsOf(LIST)).toEqual([0]);
    },
  );

  it.each([
    ["away", 2000],
    ["error", 2000],
    ["busy", 5000],
  ] as const)(
    "reads a list that failed (%s) again while the job on the page is followed, every %i ms",
    async (fails, wait) => {
      serve({ [JOB]: ok(job("applying")), [LIST]: FAILS[fails] });
      await open("/import/IMP-000001");
      await passTo(3 * wait + 500);
      expect(readsOf(LIST)).toEqual([0, wait, 2 * wait, 3 * wait]);
    },
  );

  it("reads the list again once when the job on the page has ended", async () => {
    serve({
      [JOB]: inTurn(ok(job("applying")), ok(job("applying")), ok(job("applied"))),
      [LIST]: ok(list("applied")),
    });
    await open("/import/IMP-000001");
    await passTo(20_000);
    expect(readsOf(JOB)).toEqual([0, 1000, 2000]);
    expect(readsOf(LIST)).toEqual([0, 2000]);
  });

  // 0.9.25: it went on reading while the tab was behind others (P-374).
  it("reads nothing while the tab is behind others, at once on coming back, and nothing once the page is left", async () => {
    serve({ [LIST]: ok(list("applying")) });
    await open("/import");
    await passTo(500);
    stage.doc.show(false);
    await passTo(4500);
    expect(readsOf(LIST)).toEqual([0]);
    stage.doc.show(true);
    await settle();
    await passTo(6600);
    expect(readsOf(LIST)).toEqual([0, 4500, 6500]);
    await close();
    await passTo(20_000);
    expect(readsOf(LIST)).toEqual([0, 4500, 6500]);
  });

  // 0.9.25: the reading was timed from a change of what the page drew, which an answer
  // that came before the page drew the reading did not make: the list was read no more
  // (P-374).
  it("reads the list again two seconds after an answer that comes before the page has drawn its reading", async () => {
    serve({ [LIST]: atOnce(() => json(list("applying"))) });
    await open("/import");
    await passTo(6500);
    expect(readsOf(LIST)).toEqual([0, 2000, 4000, 6000]);
  });
});

// Pins today's answer for 0.9.25 (P-370).
describe("the server's own measures on About, read again by the clock (watchEvery)", () => {
  // 0.9.25: it counted the five seconds from when it last asked (P-374).
  it("asks at once, and five seconds after each answer", async () => {
    serve({
      [LOAD]: inTurn(
        ok(load()),
        late(2000, () => json(load())),
        ok(load()),
      ),
    });
    await open("/about");
    await passTo(17_500);
    expect(readsOf(LOAD)).toEqual([0, 5000, 12_000, 17_000]);
  });

  it("asks a whole five seconds after an answer that took five seconds or more", async () => {
    serve({
      [LOAD]: inTurn(
        late(7000, () => json(load())),
        ok(load()),
      ),
    });
    await open("/about");
    await passTo(17_500);
    expect(readsOf(LOAD)).toEqual([0, 12_000, 17_000]);
  });

  it.each([
    ["the server is away", 5000, FAILS.away],
    ["an error of the server", 5000, FAILS.error],
    ["a busy server that says to wait 5 seconds", 5000, FAILS.busy],
    // 0.9.25: it asked five seconds after, whatever the answer said (P-374).
    ["a proxy's 429 that says to wait 30 seconds", 30_000, () => tooMany(30)],
  ])("asks after a request that failed: %s, %i ms after it", async (_, wait, fails) => {
    serve({ [LOAD]: inTurn(late(1500, fails), ok(load())) });
    await open("/about");
    await passTo(1500 + wait + 5500);
    expect(readsOf(LOAD)).toEqual([0, 1500 + wait, 6500 + wait]);
  });

  it("asks nothing while the tab is behind others, and once at once on coming back", async () => {
    serve({ [LOAD]: ok(load()) });
    await open("/about");
    await passTo(1000);
    stage.doc.show(false);
    await passTo(30_000);
    expect(readsOf(LOAD)).toEqual([0]);
    stage.doc.show(true);
    await settle();
    await passTo(35_500);
    expect(readsOf(LOAD)).toEqual([0, 30_000, 35_000]);
  });

  it("never has two requests out: coming to the front while one is out asks nothing more", async () => {
    serve({
      [LOAD]: inTurn(
        late(3000, () => json(load())),
        ok(load()),
      ),
    });
    await open("/about");
    await passTo(1000);
    stage.doc.show(false);
    stage.doc.show(true);
    await passTo(2000);
    expect(readsOf(LOAD)).toEqual([0]);
  });

  it("0.9.25: gives up a request with no answer in 30 seconds, as every page does, in the same words (P-374)", async () => {
    serve({
      [LOAD]: inTurn(
        ok(load()),
        late(60_000, () => json(load())),
        ok(load()),
      ),
    });
    const page = await open("/about");
    await passTo(34_999);
    expect(readsOf(LOAD)).toEqual([0, 5000]);
    await passTo(35_500);
    const since = page.all().find((one) => one.getAttribute("data-testid") === "load-since");
    expect(since?.getAttribute("data-stale")).toBe("true");
    expect(since?.textContent).toContain(
      ". The server could not be reached. This page goes on trying. These are the numbers of",
    );
    await passTo(40_500);
    expect(readsOf(LOAD)).toEqual([0, 5000, 40_000]);
  });

  // 0.9.26: it said "Try again in 30 seconds." and then "This page goes on trying." (P-381 (3)).
  // 0.9.26: a busy server's words said "and did not answer this", and an hour was said in
  // seconds (P-381 (3)).
  it.each([
    ["a proxy's 429 that says to wait 30 seconds", () => tooMany(30), 30_000, "in 30 seconds."],
    ["a proxy's 429 that says to wait 2 seconds", () => tooMany(2), 5000, "in 5 seconds."],
    ["a proxy's 429 that says to wait an hour", () => tooMany(3600), 3_600_000, "in 60 minutes."],
    [
      "a busy server that says to wait 5 seconds",
      FAILS.busy,
      5000,
      "in 5 seconds.",
      "The server is busy. ",
    ],
  ])(
    "says once when it tries again after %s, and tries then",
    async (_, fails, wait, when, why = "") => {
      serve({ [LOAD]: inTurn(ok(load()), fails, ok(load())) });
      const page = await open("/about");
      await passTo(5500);
      const since = page.all().find((one) => one.getAttribute("data-testid") === "load-since");
      expect(since?.getAttribute("data-stale")).toBe("true");
      expect(since?.textContent).toContain(
        `. ${why}This page tries again ${when} These are the numbers of`,
      );
      expect(since?.textContent).not.toMatch(/Try again|goes on trying/);
      await passTo(5000 + wait + 500);
      expect(readsOf(LOAD)).toEqual([0, 5000, 5000 + wait]);
    },
  );

  // 0.9.26: a first reading that failed so said "Too many attempts. Try again in 30 seconds.",
  // or the busy server's "Try again in 5 seconds.", while the page tried again by itself
  // (P-381 (3)).
  it.each([
    [
      "a proxy's 429 that says to wait 30 seconds",
      () => tooMany(30),
      30_000,
      "This page tries again in 30 seconds.",
    ],
    [
      "a busy server that says to wait 5 seconds",
      FAILS.busy,
      5000,
      "The server is busy. This page tries again in 5 seconds.",
    ],
    // The safest reading: About tries every failure again, so it says each so.
    [
      "the server out of reach",
      FAILS.away,
      5000,
      "The server could not be reached. This page goes on trying.",
    ],
    [
      "an error of the server",
      FAILS.error,
      5000,
      "Something went wrong; the request ID is req-0001. This page goes on trying.",
    ],
  ])(
    "says of a first reading that failed after %s when it tries again, and tries then",
    async (_, fails, wait, words) => {
      serve({ [LOAD]: inTurn(fails, ok(load())) });
      const page = await open("/about");
      await passTo(500);
      const said = (testId: string) =>
        page.all().find((one) => one.getAttribute("data-testid") === testId)?.textContent;
      expect(said("load-not-read")).toBe(`The server's measures could not be read. ${words}`);
      expect(page.textContent).not.toMatch(/try again|too many attempts/i);
      await passTo(wait + 500);
      expect(readsOf(LOAD)).toEqual([0, wait]);
      expect(said("load-not-read")).toBeUndefined();
      expect(said("load-since")).toContain("Read at");
    },
  );

  it("lets go of the request that is out when the page is left, and asks nothing more", async () => {
    serve({
      [LOAD]: inTurn(
        ok(load()),
        late(4000, () => json(load())),
      ),
    });
    await open("/about");
    await passTo(6000);
    const out = asked.filter((one) => one.path === LOAD).at(-1);
    expect(out?.signal?.aborted).toBe(false);
    await close();
    expect(out?.signal?.aborted).toBe(true);
    await passTo(60_000);
    expect(readsOf(LOAD)).toEqual([0, 5000]);
  });
});

// --- who speaks of a failure on the Import page --------------------------------------------

/**
 * What a part of the page says of a failure, as it shows it: a refusal, or that the part
 * goes on trying. The words of each paragraph and button are put apart with " / ".
 */
function saysOf(part: Node | undefined): string {
  if (!part) return "(no such part)";
  const words = (node: Node) =>
    node
      .all()
      .filter((one) => one.nodeName === "P")
      .map((one) => one.textContent)
      .join(" / ");
  return part.childNodes
    .flatMap((child) => {
      if (child.getAttribute("data-testid") === "trying")
        return [`goes on trying: ${words(child)}`];
      if (child.getAttribute("class") !== "live") return [];
      return child.childNodes.map((alert) => `refused: ${words(alert)}`);
    })
    .join(" | ");
}

const jobPart = (page: Node) =>
  page.all().find((one) => one.getAttribute("data-testid") === "import-job");
const listPart = (page: Node) =>
  page.all().find((one) => one.getAttribute("aria-labelledby") === "import-jobs");

interface Speaks {
  /**
   * A job under way on the page, followed: its first read answered, or none of its reads
   * answered, as a job opened while the server is away; or no job on the page.
   */
  job: "followed" | "never read" | "none";
  /** How the reads of the past imports go, from the first. */
  list: "answered" | Fails;
  /** How the reads of the job go after the first. */
  read: "answered" | Fails | "-";
  /** What the job's part says, and what the past imports say, twelve seconds on. */
  jobSays: string;
  listSays: string;
}

const NONE = "(no such part)";
const BUSY = "The server is busy and did not answer this. Try again in 5 seconds. / Try again";
// 0.9.26: a part that goes on trying said a busy server as BUSY, which asked the reader to
// do what the page does by itself (P-381 (3)).
const BUSY_TRYING =
  "The import could not be read. The server is busy. This page tries again in 5 seconds. / Try again";
const AWAY = "The server could not be reached.";
const ERROR = "Something went wrong; the request ID is req-0001.";
const trying = (what: string, why: string, shown: boolean) =>
  "goes on trying: The " +
  what +
  " could not be read. " +
  why +
  (shown ? " This page goes on trying, and shows it as last read." : " This page goes on trying.");

const WHO_SPEAKS: Speaks[] = [
  { job: "none", list: "answered", read: "-", jobSays: NONE, listSays: "" },
  {
    job: "none",
    list: "away",
    read: "-",
    jobSays: NONE,
    listSays: "refused: The server could not be reached. Check the connection and try again.",
  },
  { job: "none", list: "busy", read: "-", jobSays: NONE, listSays: `refused: ${BUSY}` },
  {
    job: "none",
    list: "error",
    read: "-",
    jobSays: NONE,
    listSays: `refused: Server error. ${ERROR}`,
  },
  { job: "followed", list: "answered", read: "answered", jobSays: "", listSays: "" },
  // The job fails and the list is read: the job's part says it, and goes on trying.
  {
    job: "followed",
    list: "answered",
    read: "away",
    jobSays: trying("import", AWAY, true),
    listSays: "",
  },
  {
    job: "followed",
    list: "answered",
    read: "busy",
    jobSays: `goes on trying: ${BUSY_TRYING}`,
    listSays: "",
  },
  {
    job: "followed",
    list: "answered",
    read: "error",
    jobSays: trying("import", ERROR, true),
    listSays: "",
  },
  // 0.9.25: the list fails and the job is read well: the list says nothing of it, and goes
  // on trying, where it said its own failure once the job had been read twice after it
  // (P-374).
  { job: "followed", list: "away", read: "answered", jobSays: "", listSays: "" },
  { job: "followed", list: "busy", read: "answered", jobSays: "", listSays: "" },
  { job: "followed", list: "error", read: "answered", jobSays: "", listSays: "" },
  // Both fail: the server's failure is said once, by the job's part.
  {
    job: "followed",
    list: "away",
    read: "away",
    jobSays: trying("import", AWAY, true),
    listSays: "",
  },
  {
    job: "followed",
    list: "busy",
    read: "busy",
    jobSays: `goes on trying: ${BUSY_TRYING}`,
    listSays: "",
  },
  {
    job: "followed",
    list: "error",
    read: "error",
    jobSays: trying("import", ERROR, true),
    listSays: "",
  },
  {
    job: "never read",
    list: "away",
    read: "away",
    jobSays: trying("import", AWAY, false),
    listSays: "",
  },
  {
    job: "never read",
    list: "busy",
    read: "busy",
    jobSays: `goes on trying: ${BUSY_TRYING}`,
    listSays: "",
  },
  {
    job: "never read",
    list: "error",
    read: "error",
    jobSays: trying("import", ERROR, false),
    listSays: "",
  },
];

describe("0.9.25: plainer words on the Import page (P-377)", () => {
  it("says of a proxy's 429 on a job that the page tries again, and when, with no button", async () => {
    serve({ [JOB]: inTurn(ok(job("applying")), () => tooMany(6)), [LIST]: ok(list("applied")) });
    const page = await open("/import/IMP-000001");
    await passTo(1500);
    expect(saysOf(jobPart(page))).toBe(
      "goes on trying: The import could not be read. This page tries again in 6 seconds.",
    );
  });

  // 0.9.26: it said "shortly" where the 429 named no wait (P-381 (3)).
  it("says of a proxy's 429 that names no wait the second the page waits, and reads then", async () => {
    serve({
      [JOB]: inTurn(ok(job("applying")), () => problem(429, "Too Many Requests", "")),
      [LIST]: ok(list("applied")),
    });
    const page = await open("/import/IMP-000001");
    await passTo(1500);
    expect(saysOf(jobPart(page))).toBe(
      "goes on trying: The import could not be read. This page tries again in 1 second.",
    );
    await passTo(2500);
    expect(readsOf(JOB)).toEqual([0, 1000, 2000]);
  });

  it("says no Loading… of the past imports for as long as the server is away beside a job", async () => {
    serve({ [JOB]: FAILS.away, [LIST]: FAILS.away });
    const page = await open("/import/IMP-000001");
    await passTo(12_000);
    expect(readsOf(LIST).length).toBeGreaterThan(3);
    expect(listPart(page)?.textContent).not.toContain("Loading…");
  });
});

// Pins today's answer for 0.9.25 (P-370).
describe("who speaks of a failure on the Import page (P-360)", () => {
  it.each(WHO_SPEAKS)(
    "job $job, the list's reads $list, the job's reads $read: each part says its own",
    async (row) => {
      const failing = (how: Speaks["list"] | Speaks["read"]) =>
        how === "answered" || how === "-" ? undefined : FAILS[how];
      const reads = failing(row.read) ?? ok(job("applying"));
      serve({
        [JOB]: row.job === "never read" ? reads : inTurn(ok(job("applying")), reads),
        [LIST]: failing(row.list) ?? ok(list("applied")),
      });
      const page = await open(row.job === "none" ? "/import" : "/import/IMP-000001");
      await passTo(12_000);
      expect({ jobSays: saysOf(jobPart(page)), listSays: saysOf(listPart(page)) }).toEqual({
        jobSays: row.jobSays,
        listSays: row.listSays,
      });
    },
  );
});
