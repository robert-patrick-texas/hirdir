import { describe, expect, it, vi } from "vitest";
import { memoryStorage, SESSION_KEY, SessionStore } from "../lib/session";
import {
  ANSWER_MS,
  ApiError,
  type ClientDeps,
  createClient,
  fileNameOf,
  type Schemas,
} from "./client";

const BASE = "https://inventory.example/hirdir/";
const LATER = "2999-01-01T00:00:00Z";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function problem(
  status: number,
  title: string,
  detail = "",
  errors: Array<{ field: string; message: string }> = [],
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ type: "about:blank", title, status, detail, errors }), {
    status,
    headers: { "Content-Type": "application/problem+json", ...headers },
  });
}

function setup(answer: (init: RequestInit) => Response | Promise<Response>, signedIn = true) {
  const storage = memoryStorage();
  const sessions = new SessionStore(storage);
  if (signedIn) sessions.set({ token: "token-1", expires_at: LATER });
  const fetch = vi.fn<ClientDeps["fetch"]>(async (_url, init) => answer(init));
  const client = createClient({ baseURI: () => BASE, fetch, sessions });
  return { client, fetch, sessions, storage };
}

async function thrownBy(run: () => Promise<unknown>): Promise<ApiError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("nothing was thrown");
}

describe("requests", () => {
  it("go to the API under the base, as the web client, with the bearer token and no cookies", async () => {
    const { client, fetch } = setup(() =>
      json(200, {
        name: "hirdir",
        version: "0.1.0",
        python: "3",
        sqlite: "3",
        schema_revision: null,
      }),
    );
    const about = await client.request("get", "/api/v1/about");
    expect(about.version).toBe("0.1.0");
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://inventory.example/hirdir/api/v1/about");
    expect(init?.method).toBe("GET");
    expect(init?.credentials).toBe("omit");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer token-1",
      "X-Hirdir-Client": "web",
    });
    expect(init?.body).toBeUndefined();
  });

  it("send no Authorization header without a session", async () => {
    const { client, fetch } = setup(
      () => json(200, { token: "t", expires_at: LATER, user: {} }),
      false,
    );
    await client.request("post", "/api/v1/auth/sign-in", {
      body: { username: "vera", access_code: "code" },
    });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.headers).not.toHaveProperty("Authorization");
    expect(init?.headers).toMatchObject({
      "X-Hirdir-Client": "web",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({ username: "vera", access_code: "code" });
  });

  it("fill the path and the query", async () => {
    const { client, fetch } = setup(() =>
      json(200, { items: [], total: 0, limit: 50, offset: 50 }),
    );
    await client.request("get", "/api/v1/users", { query: { q: "ve ra", limit: 50, offset: 50 } });
    expect(fetch.mock.calls[0]?.[0]).toBe(
      "https://inventory.example/hirdir/api/v1/users?q=ve+ra&limit=50&offset=50",
    );
    await client.request("get", "/api/v1/users/{hid}", { path: { hid: "u-1" } });
    expect(fetch.mock.calls[1]?.[0]).toBe("https://inventory.example/hirdir/api/v1/users/u-1");
  });

  it("answer undefined for 204", async () => {
    const { client } = setup(() => new Response(null, { status: 204 }));
    await expect(
      client.request("post", "/api/v1/auth/sign-out-everywhere"),
    ).resolves.toBeUndefined();
  });

  it("treat a session past its expiry as absent", async () => {
    const storage = memoryStorage();
    storage.setItem(
      SESSION_KEY,
      JSON.stringify({ token: "old", expires_at: "2001-01-01T00:00:00Z" }),
    );
    const sessions = new SessionStore(storage);
    const fetch = vi.fn<ClientDeps["fetch"]>(async () => json(200, {}));
    const client = createClient({ baseURI: () => BASE, fetch, sessions });
    await client.request("get", "/api/v1/about");
    expect(fetch.mock.calls[0]?.[1].headers).not.toHaveProperty("Authorization");
  });
});

describe("401", () => {
  it("clears the stored session, tells subscribers, and throws the problem", async () => {
    const { client, sessions, storage } = setup(() =>
      problem(401, "Not signed in", "sign in to continue"),
    );
    const listener = vi.fn();
    sessions.subscribe(listener);
    const error = await thrownBy(() => client.request("get", "/api/v1/auth/me"));
    expect(error.status).toBe(401);
    expect(error.title).toBe("Not signed in");
    expect(error.message).toBe("sign in to continue");
    expect(storage.getItem(SESSION_KEY)).toBeNull();
    expect(sessions.get()).toBeNull();
    expect(sessions.endReason).toBe("ended");
    expect(listener).toHaveBeenCalled();
  });

  it("leaves a session that took the place of the one the request was sent with (P-295)", async () => {
    // The request leaves with the session in hand; the person's own change of access code
    // puts another in its place before the answer comes.
    let answer: (response: Response) => void = () => undefined;
    const { client, sessions } = setup(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const refused = thrownBy(() => client.request("get", "/api/v1/auth/me"));
    sessions.set({ token: "token-2", expires_at: LATER });
    answer(problem(401, "Not signed in", "sign in to continue"));
    expect((await refused).status).toBe(401);
    expect(sessions.get()?.token).toBe("token-2");
    expect(sessions.endReason).toBeNull();
  });

  it("on signing in is a refusal, not the end of a session", async () => {
    const { client, sessions } = setup(
      () => problem(401, "Sign-in refused", "the username or access code was not accepted"),
      false,
    );
    const error = await thrownBy(() =>
      client.request("post", "/api/v1/auth/sign-in", {
        body: { username: "vera", access_code: "wrong" },
      }),
    );
    expect(error.status).toBe(401);
    expect(error.message).toBe("the username or access code was not accepted");
    expect(sessions.endReason).toBeNull();
  });
});

describe("429", () => {
  it("carries the seconds of Retry-After and says them", async () => {
    const { client } = setup(
      () =>
        problem(429, "Too many attempts", "wait before trying again", [], { "Retry-After": "37" }),
      false,
    );
    const error = await thrownBy(() =>
      client.request("post", "/api/v1/auth/sign-in", {
        body: { username: "vera", access_code: "wrong" },
      }),
    );
    expect(error.status).toBe(429);
    expect(error.retryAfter).toBe(37);
    expect(error.message).toBe("Too many attempts. Try again in 37 seconds.");
  });

  it("says one second in the singular", async () => {
    const { client } = setup(() =>
      problem(429, "Too many attempts", "", [], { "Retry-After": "1" }),
    );
    const error = await thrownBy(() => client.request("get", "/api/v1/about"));
    expect(error.message).toBe("Too many attempts. Try again in 1 second.");
  });

  it("falls back to the detail when Retry-After is missing or not a number of seconds", async () => {
    const cases: Array<Record<string, string>> = [
      {},
      { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" },
    ];
    for (const headers of cases) {
      const { client } = setup(() =>
        problem(429, "Too many attempts", "wait a while", [], headers),
      );
      const error = await thrownBy(() => client.request("get", "/api/v1/about"));
      expect(error.retryAfter).toBeNull();
      expect(error.message).toBe("wait a while");
    }
  });
});

describe("every answer", () => {
  function heard(answer: () => Response) {
    const answers: Array<{ status: number; header: string | null }> = [];
    const client = createClient({
      baseURI: () => BASE,
      fetch: async () => answer(),
      sessions: new SessionStore(memoryStorage()),
      onAnswer: ({ status, headers }) =>
        answers.push({ status, header: headers.get("X-Request-Id") }),
    });
    return { client, answers };
  }

  it("is told with its status and its headers, good or refused", async () => {
    const good = heard(() => json(200, {}, { "X-Request-Id": "r-1" }));
    await good.client.request("get", "/api/v1/about");
    expect(good.answers).toEqual([{ status: 200, header: "r-1" }]);

    const refused = heard(() => problem(503, "Busy", "", [], { "X-Request-Id": "r-2" }));
    await thrownBy(() => refused.client.request("get", "/api/v1/vendors"));
    expect(refused.answers).toEqual([{ status: 503, header: "r-2" }]);
  });

  it("is not told of a request that had no answer", async () => {
    const answers: number[] = [];
    const client = createClient({
      baseURI: () => BASE,
      fetch: async () => {
        throw new TypeError("no network");
      },
      sessions: new SessionStore(memoryStorage()),
      onAnswer: ({ status }) => answers.push(status),
    });
    const error = await thrownBy(() => client.request("get", "/api/v1/about"));
    expect(error.status).toBe(0);
    expect(answers).toEqual([]);
  });

  it("is the request's whatever the one told of it does", async () => {
    const client = createClient({
      baseURI: () => BASE,
      fetch: async () => json(200, { version: "0.1.0" }),
      sessions: new SessionStore(memoryStorage()),
      onAnswer: () => {
        throw new Error("the listener failed");
      },
    });
    expect((await client.request("get", "/api/v1/about")).version).toBe("0.1.0");
  });
});

describe("503", () => {
  const BUSY = {
    type: "about:blank",
    title: "Busy",
    status: 503,
    detail: "server busy. Try again in 5 seconds",
    errors: [],
    busy: { health: "very_slow", because: ["cpu_percent"], refusing: "long", retry_after: 5 },
  };

  it("of a busy server is said as that, with the seconds of Retry-After", async () => {
    const { client } = setup(() => json(503, BUSY, { "Retry-After": "5" }));
    const error = await thrownBy(() => client.request("get", "/api/v1/vendors"));
    expect(error.status).toBe(503);
    expect(error.busy).toEqual({
      health: "very_slow",
      because: ["cpu_percent"],
      refusing: "long",
      retry_after: 5,
    });
    expect(error.retryAfter).toBe(5);
    expect(error.message).toBe("Server busy. Try again in 5 seconds.");
  });

  it("of a busy server says the seconds the problem repeats where the header is lost", async () => {
    const { client } = setup(() =>
      json(503, {
        ...BUSY,
        busy: { health: "busy", because: [], refusing: "reads", retry_after: 1 },
      }),
    );
    const error = await thrownBy(() => client.request("get", "/api/v1/vendors"));
    expect(error.busy?.health).toBe("busy");
    expect(error.busy?.refusing).toBe("reads");
    expect(error.message).toBe("Server busy. Try again in 1 second.");
  });

  // 0.9.26: a proxy's long Retry-After was said as "3,600 seconds" (P-381 (3)).
  it.each([
    ["90", "in 90 seconds"],
    ["91", "in 2 minutes"],
    ["3600", "in 60 minutes"],
  ])(
    "of a busy server that says to wait %s seconds says it in minutes past 90: %s",
    async (wait, said) => {
      const { client } = setup(() => json(503, BUSY, { "Retry-After": wait }));
      const error = await thrownBy(() => client.request("get", "/api/v1/vendors"));
      expect(error.message).toBe(`Server busy. Try again ${said}.`);
    },
  );

  it("of a busy server that names no time says shortly", async () => {
    const { client } = setup(() =>
      json(503, { ...BUSY, busy: { refusing: "reads", because: ["response_ms", "other"] } }),
    );
    const error = await thrownBy(() => client.request("get", "/api/v1/vendors"));
    expect(error.busy).toEqual({
      health: "busy",
      because: ["response_ms"],
      refusing: "reads",
      retry_after: 0,
    });
    expect(error.message).toBe("Server busy. Try again shortly.");
  });

  it("of a change that waited for another keeps the server's sentence, and is not busy", async () => {
    const { client } = setup(() =>
      problem(
        503,
        "Busy",
        "not saved: another change was being stored. Try again in a moment",
        [],
        { "Retry-After": "1" },
      ),
    );
    const error = await thrownBy(() => client.request("get", "/api/v1/vendors"));
    expect(error.busy).toBeNull();
    expect(error.retryAfter).toBe(1);
    expect(error.message).toBe("not saved: another change was being stored. Try again in a moment");
  });

  it("is not busy for a member of another shape, nor on another status", async () => {
    for (const [status, busy] of [
      [503, "yes"],
      [503, { health: "busy", refusing: "nothing" }],
      [503, { state: "busy" }],
      [500, BUSY.busy],
    ] as const) {
      const { client } = setup(() => json(status, { ...BUSY, status, busy }));
      const error = await thrownBy(() => client.request("get", "/api/v1/vendors"));
      expect(error.busy).toBeNull();
      expect(error.message).toBe(BUSY.detail);
    }
  });
});

describe("problem documents", () => {
  it("give the detail as the message and the field messages by field", async () => {
    const { client } = setup(() =>
      problem(422, "Invalid input", "the username is not acceptable", [
        { field: "username", message: "1 to 64 letters, digits, dots, hyphens or underscores" },
        { field: "email", message: "too long" },
      ]),
    );
    const error = await thrownBy(() =>
      client.request("post", "/api/v1/users", { body: { username: "no good" } }),
    );
    expect(error.status).toBe(422);
    expect(error.title).toBe("Invalid input");
    expect(error.detail).toBe("the username is not acceptable");
    expect(error.message).toBe("the username is not acceptable");
    expect(error.fields).toEqual({
      username: "1 to 64 letters, digits, dots, hyphens or underscores",
      email: "too long",
    });
    expect(error.stale).toBe(false);
  });

  it("mark 409 Stale version as stale, and no other 409", async () => {
    const stale = setup(() => problem(409, "Stale version", "the record has changed"));
    const first = await thrownBy(() =>
      stale.client.request("patch", "/api/v1/users/{hid}", {
        path: { hid: "u-1" },
        body: { row_version: 1 },
      }),
    );
    expect(first.stale).toBe(true);

    const conflict = setup(() =>
      problem(409, "Conflict", "this would leave no Admin who can sign in"),
    );
    const second = await thrownBy(() =>
      conflict.client.request("delete", "/api/v1/role-grants/{hid}", { path: { hid: "g-1" } }),
    );
    expect(second.stale).toBe(false);
    expect(second.message).toBe("this would leave no Admin who can sign in");
  });

  it("say that the request refused was a removal, for a DELETE and no other (P-386)", async () => {
    const { client } = setup(() => problem(404, "Not found", "there is no tag TAG-000001"));
    const path = { hid: "TAG-000001" };
    const removal = await thrownBy(() => client.request("delete", "/api/v1/tags/{hid}", { path }));
    const change = await thrownBy(() =>
      client.request("patch", "/api/v1/tags/{hid}", { path, body: { row_version: 1 } }),
    );
    expect([removal.removal, change.removal]).toEqual([true, false]);
  });

  it("carry whom to ask on the 403 of an account with no role, and nothing on others", async () => {
    const help = {
      organization: "Example Network Tools",
      email: "tools@example.net",
      phone: null,
      url: null,
    };
    const noRole = setup(
      () =>
        new Response(
          JSON.stringify({
            type: "about:blank",
            title: "No role",
            status: 403,
            detail: "this account holds no role, and so cannot sign in: an Admin gives it one",
            errors: [],
            help,
          }),
          { status: 403, headers: { "Content-Type": "application/problem+json" } },
        ),
      false,
    );
    const refused = await thrownBy(() =>
      noRole.client.request("post", "/api/v1/auth/sign-in", {
        body: { username: "klee", access_code: "right-code-0001" },
      }),
    );
    expect(refused.status).toBe(403);
    expect(refused.help).toEqual(help);

    const other = setup(() => problem(403, "Not allowed", "this needs the admin role"));
    expect((await thrownBy(() => other.client.request("get", "/api/v1/users"))).help).toBeNull();
  });

  it("fall back to the title when there is no detail", async () => {
    const { client } = setup(() => problem(404, "Not Found"));
    const error = await thrownBy(() => client.request("get", "/api/v1/about"));
    expect(error.message).toBe("Not Found");
    expect(error.fields).toEqual({});
  });

  it("leave the session alone for errors other than 401", async () => {
    const { client, sessions } = setup(() =>
      problem(403, "Not allowed", "this needs the admin role"),
    );
    await thrownBy(() => client.request("get", "/api/v1/users"));
    expect(sessions.get()?.token).toBe("token-1");
  });

  it("cope with an error that is not JSON", async () => {
    const { client } = setup(
      () =>
        new Response("<html>Bad Gateway</html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        }),
    );
    const error = await thrownBy(() => client.request("get", "/api/v1/about"));
    expect(error.status).toBe(502);
    expect(error.message).toBe("The server answered 502");
  });

  it("cope with a problem document of the wrong shape", async () => {
    const { client } = setup(() =>
      json(500, { title: 7, detail: ["x"], errors: [{ field: 1 }, null, "x"] }),
    );
    const error = await thrownBy(() => client.request("get", "/api/v1/about"));
    expect(error.message).toBe("The server answered 500");
    expect(error.fields).toEqual({});
    expect(error.existing).toBeNull();
  });

  it("know a request of the wrong shape by its detail, and no other refusal (P-392)", async () => {
    const shape = {
      title: "Invalid input",
      status: 422,
      detail: "the request has the wrong shape",
    };
    const wrong = setup(() =>
      json(422, { ...shape, errors: [{ field: "latitude", message: "at most 90" }] }),
    );
    const error = await thrownBy(() => wrong.client.request("post", "/api/v1/items", { body: {} }));
    expect(error.wrongShape).toBe(true);
    expect(error.fields).toEqual({ latitude: "at most 90" });
    const rule = setup(() => json(422, { ...shape, detail: "name: required" }));
    const refused = await thrownBy(() =>
      rule.client.request("post", "/api/v1/items", { body: {} }),
    );
    expect(refused.wrongShape).toBe(false);
  });

  it("carry the record that has the value already, where one is named whole (P-207)", async () => {
    const existing = { hid: "i-1", record_type: "item", label: "ex-sw-01.example.net" };
    const named = setup(() => json(409, { title: "Conflict", status: 409, existing }));
    const error = await thrownBy(() => named.client.request("post", "/api/v1/items", { body: {} }));
    expect(error.existing).toEqual(existing);
    const partial = setup(() =>
      json(409, { title: "Conflict", status: 409, existing: { hid: "i-1", label: 3 } }),
    );
    const other = await thrownBy(() =>
      partial.client.request("post", "/api/v1/items", { body: {} }),
    );
    expect(other.existing).toBeNull();
  });

  it("carry what runs on a cluster refused retirement, each named whole (P-247)", async () => {
    const vm = { hid: "i-2", record_type: "item", label: "site2-vm-app01" };
    const refused = setup(() =>
      json(409, {
        title: "Conflict",
        status: 409,
        detail: "1 item runs on site2-esx-cluster: give each another host, or retire it, first",
        depends_on: [vm, { hid: "i-3", label: 4 }],
      }),
    );
    const error = await thrownBy(() =>
      refused.client.request("post", "/api/v1/items", { body: {} }),
    );
    expect(error.dependsOn).toEqual([vm]);
    const plain = setup(() => json(409, { title: "Conflict", status: 409 }));
    const other = await thrownBy(() => plain.client.request("post", "/api/v1/items", { body: {} }));
    expect(other.dependsOn).toEqual([]);
  });
});

describe("no answer", () => {
  it("is an ApiError with status 0 and leaves the session alone", async () => {
    const { client, sessions } = setup(() => {
      throw new TypeError("network down");
    });
    const error = await thrownBy(() => client.request("get", "/api/v1/about"));
    expect(error.status).toBe(0);
    expect(error.message).toMatch(/could not be reached/);
    expect(error.aborted).toBe(false);
    expect(sessions.get()).not.toBeNull();
  });

  it("is marked aborted when the page stopped the request itself", async () => {
    const controller = new AbortController();
    const { client } = setup(() => {
      controller.abort();
      throw new DOMException("stopped", "AbortError");
    });
    const error = await thrownBy(() =>
      client.request("get", "/api/v1/about", { signal: controller.signal }),
    );
    expect(error.aborted).toBe(true);
  });

  describe("0.9.24: from a server that takes a request and does not answer (P-366)", () => {
    /** A server that takes every request and never begins its answer, as fetch is let go. */
    const silent = (init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("let go", "AbortError")),
        );
      });

    /** Whether a request is still waiting once so many milliseconds have passed. */
    async function waiting(asked: Promise<unknown>, milliseconds: number): Promise<boolean> {
      let ended = false;
      asked.then(
        () => (ended = true),
        () => (ended = true),
      );
      await vi.advanceTimersByTimeAsync(milliseconds);
      return !ended;
    }

    it("is said as a server out of reach once ANSWER_MS have passed", async () => {
      vi.useFakeTimers();
      try {
        const { client, sessions } = setup(silent);
        const asked = thrownBy(() => client.request("get", "/api/v1/about"));
        expect(await waiting(asked, ANSWER_MS - 1)).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        const error = await asked;
        expect(error.status).toBe(0);
        expect(error.message).toBe(
          "The server could not be reached. Check the connection and try again.",
        );
        expect(error.aborted).toBe(false);
        expect(sessions.get()).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("is the page's own stop where the page lets the request go first", async () => {
      vi.useFakeTimers();
      try {
        const { client } = setup(silent);
        const controller = new AbortController();
        const asked = thrownBy(() =>
          client.request("get", "/api/v1/about", { signal: controller.signal }),
        );
        controller.abort();
        expect((await asked).aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("cuts no answer short once it has begun, and waits for a file as long as it takes to send", async () => {
      vi.useFakeTimers();
      try {
        const begun = setup(() => json(200, { name: "hirdir" }));
        const about = begun.client.request("get", "/api/v1/about");
        await vi.advanceTimersByTimeAsync(2 * ANSWER_MS);
        expect((await about).name).toBe("hirdir");
        const sending = setup(silent);
        const sent = sending.client.upload("/api/v1/imports/preview", {
          file: new Blob(["name\n"], { type: "text/csv" }),
          type: "text/csv",
          query: { entity: "tags", mode: "create", file_name: "tags.csv" },
        });
        expect(await waiting(sent, 10 * ANSWER_MS)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("upload", () => {
  const preview = { job: { hid: "j-1" }, rows: [] };

  it("sends the file itself as the body, under its own type, with the rest in the URL", async () => {
    const { client, fetch } = setup(() => json(201, preview));
    const file = new Blob(["hid,label\n,lab\n"], { type: "text/csv" });
    const answer = await client.upload("/api/v1/imports/preview", {
      file,
      type: "text/csv",
      query: { entity: "tags", mode: "create", file_name: "tags.csv" },
      idempotencyKey: "key-1",
    });
    expect(answer.job.hid).toBe("j-1");
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://inventory.example/hirdir/api/v1/imports/preview?entity=tags&mode=create&file_name=tags.csv",
    );
    expect(init?.method).toBe("POST");
    // The file, not a form that holds it.
    expect(init?.body).toBe(file);
    expect(init?.credentials).toBe("omit");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer token-1",
      "Content-Type": "text/csv",
      "Idempotency-Key": "key-1",
      "X-Hirdir-Client": "web",
    });
  });

  it("sends a JSON file as it is, and no key when none is given", async () => {
    const { client, fetch } = setup(() => json(201, preview));
    const file = new Blob(['{"schema": "hirdir/1"}']);
    await client.upload("/api/v1/imports/preview", { file, type: "application/json" });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.body).toBe(file);
    expect(init?.headers).toMatchObject({ "Content-Type": "application/json" });
    expect(init?.headers).not.toHaveProperty("Idempotency-Key");
  });

  it("throws a file refused whole, and one that is too large, with the server's words", async () => {
    const refused = setup(() =>
      problem(422, "Invalid input", "the file is not valid", [
        { field: "column", message: "'rack_colour' is not a column of items" },
      ]),
    );
    const error = await thrownBy(() =>
      refused.client.upload("/api/v1/imports/preview", { file: new Blob(["x"]), type: "text/csv" }),
    );
    expect(error.status).toBe(422);
    expect(error.fields).toEqual({ column: "'rack_colour' is not a column of items" });
    const large = setup(() => problem(413, "Too large", "a file is at most 20 MB"));
    const tooLarge = await thrownBy(() =>
      large.client.upload("/api/v1/imports/preview", { file: new Blob(["x"]), type: "text/csv" }),
    );
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.message).toBe("a file is at most 20 MB");
  });
});

describe("requests with an idempotency key", () => {
  it("carry it as a header", async () => {
    const { client, fetch } = setup(() => json(200, { hid: "j-1", status: "applied" }));
    await client.request("post", "/api/v1/imports/{hid}/apply", {
      path: { hid: "j-1" },
      query: { skip_rejected: true },
      idempotencyKey: "key-2",
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://inventory.example/hirdir/api/v1/imports/j-1/apply?skip_rejected=true",
    );
    expect(init?.headers).toMatchObject({ "Idempotency-Key": "key-2" });
  });

  it("throw the refusal of a stale preview with the rows it names", async () => {
    const { client } = setup(() =>
      problem(409, "Preview out of date", "1 of the rows changed after the preview was made", [
        { field: "rows.2", message: "row 2, site2-sw-access-02: changed since the preview" },
      ]),
    );
    const error = await thrownBy(() =>
      client.request("post", "/api/v1/items/bulk-update/{hid}/apply", { path: { hid: "j-1" } }),
    );
    expect(error.status).toBe(409);
    expect(error.stale).toBe(false);
    expect(error.fields).toEqual({
      "rows.2": "row 2, site2-sw-access-02: changed since the preview",
    });
  });
});

describe("download", () => {
  const body: Schemas["ExportRequest"] = {
    entity: "items",
    format: "csv",
    columns: ["hid", "name"],
  };

  it("fetches a file with the bearer token and no cookie, and hands over its content and name", async () => {
    const { client, fetch } = setup(
      () =>
        new Response("hid,name\ni-1,site2-sw-access-01\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="hirdir-items-20261113T163125-0500.csv"',
          },
        }),
    );
    const file = await client.download("/api/v1/exports", { body });
    expect(file.fileName).toBe("hirdir-items-20261113T163125-0500.csv");
    expect(await file.blob.text()).toBe("hid,name\ni-1,site2-sw-access-01\n");
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://inventory.example/hirdir/api/v1/exports");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("omit");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer token-1",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("does not read a JSON export as an answer: it is a file like the other", async () => {
    const text = '{"schema": "hirdir/1", "entity": "items", "mode": "upsert", "records": [\n]}\n';
    const { client } = setup(
      () => new Response(text, { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const file = await client.download("/api/v1/exports", { body: { ...body, format: "json" } });
    expect(await file.blob.text()).toBe(text);
    expect(file.fileName).toBeNull();
  });

  it("throws the problem when the export is refused", async () => {
    const { client } = setup(() =>
      problem(422, "Invalid input", "a column is not known", [
        { field: "columns", message: "rack is not a column of items" },
      ]),
    );
    const error = await thrownBy(() => client.download("/api/v1/exports", { body }));
    expect(error.status).toBe(422);
    expect(error.fields).toEqual({ columns: "rack is not a column of items" });
  });

  it("ends the session on a 401, as any request does", async () => {
    const { client, sessions } = setup(() => problem(401, "Not signed in", "sign in to continue"));
    await thrownBy(() => client.download("/api/v1/exports", { body }));
    expect(sessions.get()).toBeNull();
  });

  // 0.9.13 review X5: a route whose request has no body is asked for with none, and
  // its type asks for none; the type check fails here where it requires one.
  it("sends no body to a route that takes none", async () => {
    const { client, fetch } = setup(
      () =>
        new Response("username\nex-ops\n", {
          status: 200,
          headers: { "Content-Type": "text/csv" },
        }),
    );
    const file = await client.download("/api/v1/users/export");
    expect(await file.blob.text()).toBe("username\nex-ops\n");
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
    expect(init?.headers).not.toHaveProperty("Content-Type");
    await client.download("/api/v1/users/export", {});
  });

  // 0.9.14: what a route takes in its address is sent there, as the users' file takes
  // `retired` (P-296).
  it("sends what a route takes in its address", async () => {
    const { client, fetch } = setup(
      () => new Response("username\n", { status: 200, headers: { "Content-Type": "text/csv" } }),
    );
    await client.download("/api/v1/users/export", { query: { retired: "only" } });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://inventory.example/hirdir/api/v1/users/export?retired=only");
    expect(init?.body).toBeUndefined();
  });
});

describe("fileNameOf", () => {
  it("reads the name from Content-Disposition", () => {
    expect(fileNameOf('attachment; filename="hirdir-items.csv"')).toBe("hirdir-items.csv");
    expect(fileNameOf("attachment; filename=hirdir-items.json")).toBe("hirdir-items.json");
    expect(fileNameOf('attachment; filename="a \\"quoted\\" name.csv"')).toBe(
      'a "quoted" name.csv',
    );
    expect(fileNameOf("attachment; filename*=UTF-8''r%C3%A9seau.csv")).toBe("réseau.csv");
  });

  it("is null when no name is given", () => {
    expect(fileNameOf(null)).toBeNull();
    expect(fileNameOf("attachment")).toBeNull();
    expect(fileNameOf('attachment; filename=""')).toBeNull();
  });

  it("is only ever a name, never a path", () => {
    expect(fileNameOf('attachment; filename="../../etc/items.csv"')).toBe("items.csv");
    expect(fileNameOf('attachment; filename="C:\\\\exports\\\\items.csv"')).toBe("items.csv");
    expect(fileNameOf('attachment; filename=".."')).toBeNull();
  });
});
