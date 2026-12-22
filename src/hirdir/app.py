"""The application: the API, the web UI it serves, and what wraps every request."""

import logging
import re
from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from html import escape
from pathlib import Path
from typing import Any

import anyio
from anyio import to_thread
from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware.gzip import DEFAULT_EXCLUDED_CONTENT_TYPES, GZipMiddleware
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

import hirdir
from hirdir.api import (
    addresses,
    busy,
    carrier_contacts,
    catalog,
    circuits,
    contract_contacts,
    contracts,
    files,
    geography,
    groups,
    items,
    labels,
    problems,
    purchases,
    references,
    reports,
    routes,
    systems,
)
from hirdir.auth import tokens
from hirdir.auth.throttle import Throttle
from hirdir.config import Config
from hirdir.db.engine import POOL, make_engine, make_sessions
from hirdir.domain import file_kinds, load, product
from hirdir.domain.errors import no_such
from hirdir.ids import new_hid
from hirdir.io import background, fields, measures, tables
from hirdir.io.store import Store
from hirdir.schedule import JOBS, SERVER_JOBS, Scheduler

API_PREFIX = "/api/v1"
ROUTERS = (
    *routes.ROUTERS,
    *catalog.ROUTERS,
    *items.ROUTERS,
    *groups.ROUTERS,
    *addresses.ROUTERS,
    *geography.ROUTERS,
    *contracts.ROUTERS,
    # The contacts of agreements and contracts (D-183).
    *contract_contacts.ROUTERS,
    # The contacts of carriers and of circuits (P-149).
    *carrier_contacts.ROUTERS,
    *purchases.ROUTERS,
    *systems.ROUTERS,
    *reports.ROUTERS,
    *labels.ROUTERS,
    *files.ROUTERS,
    # Circuits, their carriers, cost lines and devices, and circuit groups (P-145 to P-154).
    *circuits.ROUTERS,
    # References: files kept by hirdir and links to files kept elsewhere (P-158 to P-162).
    *references.ROUTERS,
)
STATIC = Path(__file__).parent / "static"
BASE_TAG = '<base href="/" />'
# What the built page says of the product, which the server names as the site calls it.
TITLE_TAG = "<title>hirdir</title>"
NO_SCRIPT = "<noscript>hirdir needs JavaScript to run.</noscript>"
# What the page holds before its script runs (P-230).
BOOT_NAME = '<p class="boot-name">hirdir</p>'
PREFIX = re.compile(r"(/[A-Za-z0-9._~-]+)+")
REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{8,64}")
# The header of every answer of the API that says the health of the server in a word,
# for the mark in the menu bar, and what the server refuses for it: red with nothing
# refused is a quiet server whose pages are slow, and not a busy one (P-265). Every
# value it takes is made here, once.
HEALTH = "X-Hirdir-Health"
HEALTH_SAID = {
    (health, refusing): f"{health}; refusing={refusing}"
    for health in load.HEALTHS
    for refusing in load.REFUSINGS
}
log = logging.getLogger("hirdir")
KEEP_FOR_GOOD = "public, max-age=31536000, immutable"
SMALLEST_COMPRESSED = 1024
# How hard an answer is compressed: a page of the item list, some 500 KB, takes 5 to 8 ms
# at 6 and 10 to 12 ms at 9, the most, for 3 per cent more bytes (P-326).
COMPRESS_LEVEL = 6
# A picture of a reference is shown from a blob: address the page made of what it
# fetched itself, which runs nothing (P-159).
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; img-src 'self' blob:; base-uri 'self'; form-action 'self'; "
    "frame-ancestors 'none'"
)
# The health word that a monitor asks for reads no database, so it waits for no turn at
# it: a busy server still answers it at once, and is not taken for one that is down.
NO_TURN = f"{API_PREFIX}/health/live"
# The routes whose body is a reference file, which may be larger than an import.
UPLOADS = re.compile(r"/api/v1/reference-files(/[0-9a-f-]{36}/content)?")
# A download is not compressed again: what is not text is compressed already, or gains
# too little for the time it takes.
NOT_COMPRESSED = (
    *DEFAULT_EXCLUDED_CONTENT_TYPES,
    *sorted(
        {
            known.media_type
            for known in file_kinds.KNOWN.values()
            if not known.media_type.startswith("text/")
        }
    ),
    file_kinds.OCTET_STREAM,
)


class OneEncoding:
    """A compressed answer offers no range of its bytes, and its tag is weak (P-369).

    A browser resumes a download that was cut, as when a page moves on, by asking for
    the rest of the bytes it holds, if the tag is still the one it holds. Compressed on
    the fly, the bytes it holds are of the compressed form, while a range is answered
    from the file as it is on disk: the two never join, and the browser asks again until
    it gives up and the page cannot be drawn. A weak tag is never matched by such a
    request, so the browser asks for the whole. An answer that is not compressed keeps
    its ranges and its tag.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def sending(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if "content-encoding" in headers:
                    del headers["accept-ranges"]
                    tag = headers.get("etag")
                    if tag and not tag.startswith("W/"):
                        headers["etag"] = f"W/{tag}"
            await send(message)

        await self.app(scope, receive, sending)


def _has_body(headers: Headers) -> bool:
    """Say whether a request has a body: it says how long one is, or that one comes in
    pieces."""
    declared = headers.get("content-length", "")
    return "transfer-encoding" in headers or (declared.isdigit() and int(declared) > 0)


class _Looked:
    """The messages of a request as they come, which can be looked at without waiting:
    what was looked at is held, and handed on first."""

    def __init__(self, receive: Receive) -> None:
        self._receive = receive
        # The one message that was looked at and is not handed on yet.
        self._held: Message | None = None

    async def __call__(self) -> Message:
        if self._held is None:
            return await self._receive()
        held, self._held = self._held, None
        return held

    async def gone(self) -> bool:
        """Say whether the client of the request has gone, without waiting for it. A
        piece of its body that is there already is held for the application, and a
        client that is still sending its body is still there."""
        if self._held is None:
            with anyio.CancelScope() as looking:
                looking.cancel()
                self._held = await self._receive()
        return self._held is not None and self._held["type"] == "http.disconnect"


class _Answer:
    """What is sent of the answer to a request, on its way out of the gateway: hirdir's
    headers are set as it begins, and the meter is told once its last byte is sent, or
    once the request is over without that."""

    def __init__(
        self,
        send: Send,
        scope: Scope,
        meter: load.Meter,
        api: bool,
        asset: bool,
        asked: load.Asked | None,
    ) -> None:
        self._send = send
        self._scope = scope
        self._meter = meter
        self._api = api
        self._asset = asset
        self._asked = asked
        # The request in the meter, from when it is let on until its answer is over.
        self.flight: int | None = None
        # What the measures said to a request that was refused, which its answer says.
        self.decided: load.Reading | None = None
        self.started = False
        self.status = 500

    async def __call__(self, message: Message) -> None:
        if message["type"] == "http.response.start":
            self.started = True
            self.status = message["status"]
            self._headed(MutableHeaders(scope=message))
        await self._send(message)
        if (message["type"] == "http.response.body" and not message.get("more_body")) or (
            # A file that the server itself sends whole is one message.
            message["type"] == "http.response.pathsend"
        ):
            # The last byte of the answer is sent: what the request took is known.
            self.over(self.status)

    def _headed(self, out: MutableHeaders) -> None:
        """Set hirdir's headers on an answer as it begins."""
        out["X-Request-Id"] = self._scope["state"]["request_id"]
        # A download says of itself what it may do, which is nothing (P-159).
        if "content-security-policy" not in out:
            out["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
        out["X-Content-Type-Options"] = "nosniff"
        out["Referrer-Policy"] = "no-referrer"
        if self._api:
            # The health as it is now that the answer begins, this request's own time
            # counted: an answer that was slow says so itself. One that was refused says
            # what it was refused by.
            said = self.decided
            if said is None and self.flight is not None:
                said = self._meter.answering(self.flight, *measures.clock())
            if said is not None:
                out[HEALTH] = HEALTH_SAID[said.health, said.refusing]
            out["Cache-Control"] = "no-store"
        elif self._asset and self.status == 200:
            # The name of a built file changes whenever its content does, so a browser
            # may keep it for good and never ask again.
            out["Cache-Control"] = KEEP_FOR_GOOD
        del out["Set-Cookie"]

    def over(self, status: int) -> None:
        """Tell the meter, once, that the request is over, with the status it counts as;
        and for a request of the API who asked it, where the check of the sign-in left
        that."""
        if self.flight is not None:
            self._meter.ended(
                self.flight,
                *measures.clock(),
                status=status,
                who=self._scope["state"].get("who"),
                asked=self._asked,
            )
            self.flight = None


class Gateway:
    """Wraps every request: the proxy's forwarded facts in, hirdir's headers out.

    From a trusted proxy it takes the URL prefix the proxy stripped and the address of
    the real client. On every response it sets the request ID and the security headers,
    and removes any cookie, because hirdir never sets one. An error that nothing else
    answered is logged with its request ID and answered here as a problem document, so
    that it carries the same headers as every other response.

    It is the outermost layer, so it is where the server measures itself (P-265): every
    request is timed to the last byte of its answer and counted by its status, in the
    meter of the application. Its time runs from when it arrives, less each wait for a
    piece of its body, here or in the application: what a sender takes to send is
    never the server's time, and the wait for a turn at the database is (P-368). So a
    request whose body never comes makes the measures say nothing busy. It keeps its
    turn at the database all the same: only nginx in front, which reads a body whole
    before it passes it on, keeps that short, and hirdir runs behind nginx only (P-372).
    An answer that was not sent to its last byte, cut short, never begun or given up, is
    counted as failed. And it is where a server whose health is very slow or busy
    answers what it refuses, at once, on the event loop: before the request waits for a
    thread or for the database.
    A request of the API that it lets on waits here for its turn at the database: as
    many have a turn at once as the pool keeps connections, and the rest wait on the
    event loop, holding no thread and no connection (P-368). `/health/live` waits for
    none, since it reads no database. One whose client went away while it waited gives
    its turn back as it comes, and nothing of it runs (P-372).
    Every answer of the API says the health of the server and what it refuses, in
    `X-Hirdir-Health`, as they are when the answer begins, its own time counted.
    """

    def __init__(
        self,
        app: ASGIApp,
        trusted_proxies: tuple[str, ...],
        limits: Callable[[], tuple[int, int]] | None = None,
        kinds: busy.Kinds | None = None,
    ) -> None:
        self.app = app
        self.trusted = frozenset(trusted_proxies)
        # The largest body of a request, and of an upload of a reference file.
        self.limits = limits
        # What each route of the API is to a server that is busy.
        self.kinds = kinds

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        client = scope.get("client")
        if client and client[0] in self.trusted:
            self._apply_forwarded(scope, headers)
        given = headers.get("x-request-id", "")
        request_id = given if REQUEST_ID.fullmatch(given) else new_hid()
        scope.setdefault("state", {})["request_id"] = request_id
        root = scope.get("root_path", "")
        is_api = scope["path"].startswith(root + "/api/")
        # The meter of the application as it is bound now: its state is that of one
        # installation, and a test binds one application to many.
        meter: load.Meter = scope["app"].state.load
        now, cpu = measures.clock()
        # What is not of the API, the page and its files, stands apart: in no measure,
        # never refused, and with no word of the server's health.
        kind: load.Kind = load.APART
        route: str | None = None
        if is_api and self.kinds is not None:
            kind, route = self.kinds.found(scope["method"], scope["path"].removeprefix(root))
        answer = _Answer(
            send,
            scope,
            meter,
            api=is_api,
            asset=scope["path"].startswith(root + "/assets/"),
            # What is kept of the request for the lists of the slowest: never its path.
            asked=load.Asked(scope["method"], route, request_id) if is_api else None,
        )
        if is_api:
            answer.decided = self._busy(scope, headers, meter, kind, now, cpu)
            if answer.decided is not None:
                busy_answer = problems.server_busy(answer.decided)
                await self._refuse(busy_answer, scope, receive, receive, answer)
                return
        flight = meter.began(
            now,
            cpu,
            measured=load.measured(kind),
            long=kind == load.LONG,
            api=is_api,
            kept=kind == load.KEPT,
        )
        scope["state"]["in_flight"] = answer.flight = flight
        looked = _Looked(receive)
        heard = self._hearing(looked, meter, flight) if _has_body(headers) else looked
        try:
            too_large = self._too_large(scope, headers, root)
            if too_large is not None:
                await self._refuse(too_large, scope, heard, receive, answer)
                return
            try:
                if is_api and route != NO_TURN:
                    await self._in_turn(scope, heard, looked, answer)
                else:
                    await self.app(scope, heard, answer)
            except Exception:
                log.exception(
                    "request %s failed: %s %s", request_id, scope["method"], scope["path"]
                )
                if answer.started:
                    raise
                failure = problems.problem(
                    500, "Server error", f"something went wrong; the request ID is {request_id}"
                )
                await failure(scope, receive, answer)
        finally:
            # The last byte was never sent: the answer was cut short after it began,
            # never begun, or given up with the request, and is over all the same.
            # It failed, whatever status it began with.
            answer.over(500)

    def _busy(
        self,
        scope: Scope,
        headers: Headers,
        meter: load.Meter,
        kind: load.Kind,
        now: float,
        cpu: float,
    ) -> load.Reading | None:
        """Return what the measures say to a request of the API that the server refuses as
        busy, or None where it lets it on. What they say is read from memory, and again
        once a second at the most. An answer of busy is counted, and is in neither
        measure."""
        reading = meter.reading(now, cpu)
        if not load.refuses(reading.refusing, kind):
            return None
        meter.turned_away(now, cpu, who=self._asking(scope, headers, meter))
        return reading

    @staticmethod
    async def _refuse(
        refused: Response, scope: Scope, heard: Receive, receive: Receive, send: Send
    ) -> None:
        """Answer a request that is refused. The rest of its body is read and thrown away
        first, so that a proxy that is still sending it is answered rather than cut off."""
        while True:
            message = await heard()
            if message["type"] != "http.request" or not message.get("more_body"):
                break
        await refused(scope, receive, send)

    async def _in_turn(self, scope: Scope, heard: Receive, looked: _Looked, send: Send) -> None:
        """Run the application for a request in its turn at the database. One whose turn
        comes after a wait, and whose client has gone meanwhile, gives the turn back at
        once and runs nothing: no answer would be read (P-372)."""
        turns: anyio.Semaphore = scope["app"].state.turns
        waits = turns.value == 0
        async with turns:
            if waits and await looked.gone():
                return
            await self.app(scope, heard, send)

    @staticmethod
    def _asking(scope: Scope, headers: Headers, meter: load.Meter) -> load.Who | None:
        """Return who asks a request that is refused before anything looks, where that
        is known without the database: the session token's signature holds, and its
        account asked of late and is remembered. Otherwise nobody is named."""
        scheme, _, token = headers.get("authorization", "").partition(" ")
        token = token.strip()
        if scheme.lower() != "bearer" or not token or tokens.is_service_token(token):
            return None
        try:
            claims = tokens.read_session(scope["app"].state.signing_key, token)
        except tokens.InvalidToken:
            return None
        return meter.known(claims.user_hid)

    @staticmethod
    def _hearing(receive: Receive, meter: load.Meter, flight: int) -> Receive:
        """Return what hands the body of a request on, to the application or to be
        thrown away, and tells the meter while each piece is waited for: that wait is
        the sender's time, and not the server's. Once the last piece has come, or the
        sender has gone, nothing more is told."""
        over = False

        async def heard() -> Message:
            nonlocal over
            if over:
                return await receive()
            meter.listens(flight, *measures.clock())
            message = await receive()
            meter.heard(flight, *measures.clock())
            over = message["type"] != "http.request" or not message.get("more_body")
            return message

        return heard

    def _too_large(self, scope: Scope, headers: Headers, root: str) -> Response | None:
        """Return the answer to a body that says it is over the limit of its route, or
        None. An upload of a reference file takes up to its own limit, and every other
        request up to that of an import, whatever the proxy lets through (P-162). A body
        that does not say its length is not seen here: an upload and an import hold it to
        their limits as they read it, and nginx, which reads a body whole before it
        passes it on, always says the length."""
        length = headers.get("content-length", "")
        if self.limits is None or not length.isdigit():
            return None
        largest, reference = self.limits()
        path = scope["path"][len(root) :] if scope["path"].startswith(root) else scope["path"]
        upload = scope["method"] in ("POST", "PUT") and UPLOADS.fullmatch(path)
        limit, what = (reference, "a reference file") if upload else (largest, "a request")
        if int(length) <= limit:
            return None
        return problems.problem(
            413,
            "Too large",
            f"{what} is at most {limit // (1024 * 1024)} MB",
            {"file": "too large"},
        )

    @staticmethod
    def _apply_forwarded(scope: Scope, headers: Headers) -> None:
        prefix = headers.get("x-forwarded-prefix", "").rstrip("/")
        if prefix and PREFIX.fullmatch(prefix):
            # The proxy stripped the prefix. Put it back, so that the path and the
            # root path agree whether or not a proxy strips.
            if not scope["path"].startswith(prefix + "/"):
                scope["path"] = prefix + scope["path"]
                scope["raw_path"] = prefix.encode() + scope.get("raw_path", b"")
            scope["root_path"] = prefix
        forwarded_for = headers.get("x-forwarded-for", "").split(",")[-1].strip()
        if forwarded_for:
            scope["client"] = (forwarded_for, 0)


class _AskedAgain(StaticFiles):
    """Files that keep their names when their content changes. A browser may keep one, but
    asks each time whether it is still the one here, so no page mixes the files of two
    versions (P-395)."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


def _install_web_ui(app: FastAPI) -> None:
    """Serve the built web UI, with the URL prefix written into its base tag."""
    if (STATIC / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")
    if (STATIC / "themes").is_dir():
        app.mount("/themes", _AskedAgain(directory=STATIC / "themes"), name="themes")

    @app.get("/{path:path}", include_in_schema=False)
    def page(path: str, request: Request) -> Response:
        if path == "api" or path.startswith("api/"):
            return problems.problem(404, "Not found", no_such("route"))
        index = STATIC / "index.html"
        if not index.is_file():
            return PlainTextResponse("hirdir is running. The web UI has not been built.\n")
        candidate = (STATIC / path).resolve()
        # The page itself is always served as the page, named, by any path.
        is_page = candidate == index.resolve()
        if (
            path
            and not is_page
            and candidate.is_file()
            and candidate.is_relative_to(STATIC.resolve())
        ):
            return FileResponse(candidate)
        root = request.scope.get("root_path", "")
        html = index.read_text(encoding="utf-8").replace(BASE_TAG, f'<base href="{root}/" />')
        try:
            with request.app.state.sessions() as db:
                facts = product.page_facts(db)
        except SQLAlchemyError:
            # It is the sign-in page: served all the same, as hirdir, and signing in says
            # what is wrong.
            log.exception("the settings of the page could not be read")
            facts = product.UNREAD
        return HTMLResponse(_named(html, facts), headers={"Cache-Control": "no-store"})


def _named(html: str, facts: dict[str, Any]) -> str:
    """Write the product name into the page, and what else it carries before signing in
    (P-168, P-169): the tab's title, the note for a browser without scripts, the words
    the page holds before its script runs (P-230), and the facts the web UI reads when it
    starts, as an attribute escaped as one is."""
    name = escape(facts["product_name"], quote=True)
    html = html.replace(TITLE_TAG, f"<title>{name}</title>")
    html = html.replace(NO_SCRIPT, f"<noscript>{name} needs JavaScript to run.</noscript>")
    html = html.replace(BOOT_NAME, f'<p class="boot-name">{name}</p>')
    meta = f'<meta name="hirdir-site" content="{product.page_attribute(facts)}" />'
    return html.replace("</head>", f"    {meta}\n  </head>", 1)


def bind(app: FastAPI, config: Config) -> None:
    """Give the application everything it holds of one installation.

    That is its settings, its database, the key that signs sessions, the count of
    failed sign-ins, the meter of its own load and the turns at its database: all of it
    is here, and none in the routes. The tests rely on that.
    They build the routes once and bind them to the state of each test in turn, which
    `create_app` does once, for the server.
    """
    engine = make_engine(config.database_url)
    app.state.config = config
    app.state.engine = engine
    app.state.sessions = make_sessions(engine)
    app.state.signing_key = tokens.load_or_create_key(config.secret_key_path)
    app.state.throttle = Throttle(config.sign_in_failures_before_delay)
    # The content of reference files, beside the database (P-161).
    app.state.store = Store(config.files_dir)
    # The server's own measures of its last ten minutes, which start empty, and the
    # ceiling as the settings of this database have it (P-265).
    measures.start(app.state)
    # The turns of the requests of the API at the database, one for each connection
    # that the pool keeps (P-368), as many as the threads that answer them.
    app.state.turns = anyio.Semaphore(POOL["pool_size"])


# --- what runs beside the requests --------------------------------------------------


def _lifespan(scheduled: bool, work: bool) -> Callable[[FastAPI], Any]:
    """Return what works beside the requests for as long as the server is up.

    With `work`, that is the background work, which the second process of the service
    does otherwise (P-267): the worker that applies imports and bulk edits (D-185),
    started once the application is bound to its database and stopped, after the batch
    it is in, when the server stops, and for the server every job of the clock.

    For the server, with or without it, that is what is the server's own: the sweep of
    the store of reference files, before the first request is answered, since the store
    is kept under a lock of this process, and no other may sweep it while an upload is
    taken (P-161). The server does nothing by the clock (`hirdir.schedule.SERVER_JOBS`):
    the long reports are worked out ahead by whoever does the background work, and
    kept in the database (P-275); a server that does both works them out again by day
    as well (P-276). A test drives `hirdir.schedule` itself.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        # As many threads answer requests as have a turn at the database (P-368).
        to_thread.current_default_thread_limiter().total_tokens = POOL["pool_size"]
        applying = background.running(app.state, ahead=scheduled) if work else None
        if applying is not None:
            await run_in_threadpool(applying.__enter__)
        if scheduled:
            # What an upload cut short left behind, and content no record names (P-161).
            await run_in_threadpool(_sweep_store, app)
        jobs = JOBS if work else SERVER_JOBS
        scheduler = Scheduler(lambda: app.state.sessions(), jobs) if scheduled and jobs else None
        try:
            if scheduler is not None:
                await run_in_threadpool(scheduler.start)
            yield
        finally:
            if scheduler is not None:
                await run_in_threadpool(scheduler.stop)
            if applying is not None:
                await run_in_threadpool(applying.__exit__, None, None, None)

    return lifespan


def _sweep_store(app: FastAPI) -> None:
    with app.state.sessions() as db:
        app.state.store.sweep(db)


# --- the application ------------------------------------------------------------------

# The number of a decision after a text of the API, `(P-248)` or `(P-374 (5), P-12)`: it is
# for whoever reads the code, and means nothing to a reader of the contract (P-290).
DECISION = r"[PDO]-\d+(?: \(\d+\))?"
DECISIONS = re.compile(rf"\s*\({DECISION}(?:,\s*{DECISION})*\)")


def _without_decisions(part: Any) -> Any:
    """Return a part of the OpenAPI document with no number of a decision in its texts."""
    if isinstance(part, dict):
        return {name: _without_decisions(value) for name, value in part.items()}
    if isinstance(part, list):
        return [_without_decisions(value) for value in part]
    return DECISIONS.sub("", part) if isinstance(part, str) else part


# What FastAPI says a refused request is answered with. `problems.install` answers with a
# problem document in its place.
NEVER_SENT = ("HTTPValidationError", "ValidationError")
PROBLEM = "#/components/schemas/Problem"
REFUSALS = (PROBLEM, f"#/components/schemas/{NEVER_SENT[0]}")


def _with_problems(document: dict[str, Any]) -> dict[str, Any]:
    """Return the OpenAPI document with each refusal as it is sent: a problem document, of
    its own media type."""
    for path in document["paths"].values():
        for operation in path.values():
            for answer in operation["responses"].values():
                sent = answer.get("content", {}).get("application/json", {}).get("schema", {})
                if sent.get("$ref") in REFUSALS:
                    answer["content"] = {"application/problem+json": {"schema": {"$ref": PROBLEM}}}
                    if sent["$ref"] != PROBLEM:
                        answer["description"] = "Invalid input: `errors` names each field."
    for name in NEVER_SENT:
        document["components"]["schemas"].pop(name, None)
    return document


class Application(FastAPI):
    """FastAPI, whose OpenAPI document says a refusal as it is sent, and leaves the numbers
    of the decisions out."""

    # Kept apart from the `openapi_schema` of FastAPI, which holds FastAPI's own document
    # while a first request still works this one out, and another asks for it (P-397).
    _as_sent: dict[str, Any] | None = None

    def openapi(self) -> dict[str, Any]:
        """Return the OpenAPI document of the API, worked out once."""
        if self._as_sent is None:
            self._as_sent = _with_problems(_without_decisions(super().openapi()))
        return self._as_sent


def create_app(config: Config, scheduled: bool = False, work: bool = True) -> FastAPI:
    """Build the application for one configuration. `scheduled` is for the server, which
    does what is due at set times; a test drives `hirdir.schedule` itself. `work` is
    whether this process does the background work as well, as the tests of the routes
    have it and `hirdir admin serve --work`; the server of the service does none, and
    leaves it to the second process (P-267)."""
    app = Application(
        title="hirdir",
        version=hirdir.__version__,
        summary="Network equipment lifecycle and inventory platform",
        openapi_url=None,
        docs_url=None,
        redoc_url=None,
        lifespan=_lifespan(scheduled, work),
    )
    bind(app, config)
    # Every list is made ready by this one thread, before requests arrive side by side.
    fields.warm()
    tables.warm()

    api = APIRouter(prefix=API_PREFIX)
    for router in ROUTERS:
        api.include_router(router)
    app.include_router(api)
    problems.install(app)
    _install_web_ui(app)
    # A page of a list and the web UI's own files are text that shrinks to a tenth.
    # hirdir sets no cookie, so no other site can make a signed-in request and learn
    # anything from the size of a compressed answer.
    app.add_middleware(
        GZipMiddleware,
        minimum_size=SMALLEST_COMPRESSED,
        exclude_content_types=NOT_COMPRESSED,
        compresslevel=COMPRESS_LEVEL,
    )
    app.add_middleware(OneEncoding)
    app.add_middleware(
        Gateway,
        trusted_proxies=config.trusted_proxies,
        limits=lambda: (app.state.config.max_file_bytes, app.state.config.max_reference_bytes),
        kinds=busy.Kinds(ROUTERS, API_PREFIX),
    )
    return app
