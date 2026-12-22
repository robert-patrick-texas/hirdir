"""The CLI's side of the API: where the server is, the token, and calling it."""

import errno
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import sys
import tomllib
from collections.abc import Generator, Iterable, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Annotated, Any

import httpx2
import typer

EXIT_ACCESS = 3
EXIT_INVALID = 4
EXIT_CONFLICT = 5
EXIT_SERVER = 6
# How many links one may lead to another through, as Linux follows them.
MAX_LINKS = 40

# The options that most client commands take.
Url = Annotated[str | None, typer.Option(help="The server, such as https://host/hirdir.")]
Token = Annotated[str | None, typer.Option(help="A session or service token.")]
Format = Annotated[str, typer.Option("--format", help="table or json")]


@dataclass
class Target:
    """The server to talk to and the token to send. `url_given` says that the server was
    given by --url, which a command printed for a person to run next names too (P-364)."""

    url: str
    token: str
    url_given: bool = False


def settings_path() -> Path:
    """Return the file where `hirdir sign-in` keeps the server URL and the token."""
    base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "hirdir" / "config.toml"


def load_target(url: str | None = None, token: str | None = None) -> Target:
    """Return the target: options first, then the environment, then the settings file."""
    saved: dict[str, str] = {}
    path = settings_path()
    if path.is_file():
        with path.open("rb") as handle:
            saved = tomllib.load(handle)
    return Target(
        url=(url or os.environ.get("HIRDIR_URL") or saved.get("url", "")).rstrip("/"),
        token=token or os.environ.get("HIRDIR_TOKEN") or saved.get("token", ""),
        url_given=bool(url),
    )


def command(target: Target, *words: str) -> str:
    """Return a command for a person to run next, each word quoted for a shell where it
    needs it, with `--url` where the server was given so: pasted without it, the command
    would ask the server of HIRDIR_URL or `hirdir sign-in`, or none. The token is never
    printed (P-364)."""
    server = ("--url", target.url) if target.url_given else ()
    return shlex.join(("hirdir", *words, *server))


def list_command(target: Target, what: str, wanted: str) -> str:
    """Return the command that lists what the filter `wanted` finds of `what`, the
    retired and the drafts too, as a file finds them (P-315, P-359)."""
    return command(
        target, what, "list", "--filter", wanted, "--include-archived", "--include-drafts"
    )


def save_target(target: Target) -> Path:
    """Write the target to the settings file, readable only by its owner."""
    path = settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write(f"url = {json.dumps(target.url)}\ntoken = {json.dumps(target.token)}\n")
    return path


# --- what is printed and written ---------------------------------------------------------

_BREAKS = re.compile(r"\r\n|[\t\n\v\f\r\x85]")
_CONTROLS = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def shown(text: str) -> str:
    """Return a text as a terminal may be given it. A name, or what a device said of itself,
    may hold an escape sequence, which a terminal acts on, or a line break, which passes for
    a line of the command's own. A break and a tab become a space, and every other control
    character the mark of a character that is not shown."""
    return _CONTROLS.sub("\N{REPLACEMENT CHARACTER}", _BREAKS.sub(" ", text))


def say(text: str, *, err: bool = False) -> None:
    """Print one line for a person to read: every line the CLI prints but for JSON, whose
    own form escapes a control character, and for a file, which is written as it is."""
    typer.echo(shown(text), err=err)


def typed_code(prompt: str, again: str | None = None) -> str:
    """Return an access code that a person types, shown nowhere (P-382). On a terminal it
    is asked for with `prompt`, and with `again` a second time, until the two agree. Where
    the input is not a terminal, as a pipe, it is the first line of the input, its end left
    off, and nothing is asked. So a script gives a code on the input, and never on a
    command line, where `ps` and the shell's history show it."""
    if sys.stdin.isatty():
        return typer.prompt(prompt, hide_input=True, confirmation_prompt=again or False)
    return sys.stdin.readline().removesuffix("\n").removesuffix("\r")


def field_lines(message: str, fields: Iterable[tuple[str, str]]) -> list[str]:
    """Return a line for each field of a refusal, `  field: why`, to print after its
    message. A field's line in the very words of the message is left out: the message says
    it already, as the web says it once (P-380)."""
    return [f"  {field}: {why}" for field, why in fields if why != message]


def fail(message: str, code: int, more: Iterable[str] = ()) -> typer.Exit:
    """Print message to stderr, and each line of `more` after it, and return the exit to
    raise."""
    say(f"hirdir: {message}", err=True)
    for line in more:
        say(line, err=True)
    return typer.Exit(code)


@contextmanager
def written_whole(path: Path, *, binary: bool = False) -> Generator[IO[Any]]:
    """Open a file to write in the place of path, which stays as it is until all of the new
    one is written: it is written beside it, as open to its readers as the one that is
    there, and takes its name at the end. Where that fails, or the command is ended, nothing
    of it is left.

    A link is kept, and what it names is replaced. A stream, such as /dev/stdout, a pipe or
    a device has nothing to keep, and is added to. A file that none can take the place of,
    in a folder that may not be written or with an owner or a group that only root gives,
    is written in its place.
    """
    how: dict[str, Any] = {} if binary else {"encoding": "utf-8", "newline": ""}
    kind = "b" if binary else ""
    try:
        stream = _stream(path)
        if stream is not None:
            own = isinstance(stream, int)
            with open(stream, f"a{kind}", closefd=not own, **how) as handle:
                yield handle
            return
        place = path.resolve()
        if place.exists():
            # One that may not be written is refused, as it is where it is opened.
            place.open("ab").close()
        part = place.with_name(f".hirdir-{secrets.token_hex(8)}.part")
        with _ended_in_order():
            try:
                if not _made_like(part, place):
                    with place.open(f"w{kind}", **how) as handle:
                        yield handle
                    return
                with part.open(f"w{kind}", **how) as handle:
                    yield handle
                part.replace(place)
            finally:
                part.unlink(missing_ok=True)
    except OSError as error:
        raise fail(f"{path} cannot be written: {error}", EXIT_INVALID) from error


def _stream(path: Path) -> int | Path | None:
    """Return what is to be opened of a path that is a pipe or a device, or that names what
    a process has open, as /dev/stdout does, a link that leads through /proc: the file
    behind such a one may have another name by now, or none. One that this process has open
    is its number, so that it is written on from where it stands. None for a file."""
    for _ in range(MAX_LINKS):
        here = path.parent.resolve() / path.name
        if here.is_relative_to("/proc"):
            own = here.parent == Path("/proc/self/fd").resolve() and here.name.isdigit()
            return int(here.name) if own else here
        if not here.is_symlink():
            return here if here.exists() and not here.is_file() else None
        path = here.parent / here.readlink()
    raise OSError(errno.ELOOP, os.strerror(errno.ELOOP))


def _made_like(part: Path, place: Path) -> bool:
    """Make the empty file that is to take the place of another, with the owner, the group
    and the permissions of the one that is there, before anything is written to it: whoever
    reads the one may read the other, and nobody else. Say whether that could be done."""
    try:
        part.open("xb").close()
    except PermissionError:
        # The folder may not be written.
        return False
    if place.exists():
        held = place.stat()
        try:
            os.chown(part, held.st_uid, held.st_gid)
        except OSError:
            return False
        shutil.copystat(place, part)
    return True


@contextmanager
def _ended_in_order() -> Generator[None]:
    """Within it, a signal that would end the command at once, as `timeout` and a terminal
    that is closed send one, ends it as an error does, so that it tidies up first. One that
    the command was started to ignore, as by `nohup`, is ignored still."""

    def end(number: int, _: object) -> None:
        raise SystemExit(128 + number)

    held = [
        number
        for number in (signal.SIGTERM, signal.SIGHUP)
        if signal.getsignal(number) is signal.SIG_DFL
    ]
    for number in held:
        signal.signal(number, end)
    try:
        yield
    finally:
        for number in held:
            signal.signal(number, signal.SIG_DFL)


def _headers(target: Target, more: dict[str, str] | None = None) -> dict[str, str]:
    if not target.url:
        raise fail("no server is set: use --url, HIRDIR_URL, or `hirdir sign-in`", 2)
    headers = {"X-Hirdir-Client": "cli", **(more or {})}
    if target.token:
        headers["Authorization"] = f"Bearer {target.token}"
    return headers


def _refusal(response: httpx2.Response, called: Mapping[str, str] | None = None) -> typer.Exit:
    """Print the problem a refused request was answered with, and return the exit for it.
    `called` is what the person knows a field of the request by."""
    words = called or {}
    more: list[str] = []
    try:
        problem = response.json()
        detail = problem.get("detail") or problem.get("title") or response.reason_phrase
        # A record that was deleted: the reason is in `deleted`, and not in the words.
        reason = (problem.get("deleted") or {}).get("reason")
        if reason:
            detail += f": {reason}"
        faults = problem.get("errors", [])
        more += field_lines(
            detail, ((words.get(e["field"], e["field"]), e["message"]) for e in faults)
        )
        # Whom to ask, as the server gives it to an account that holds no role (P-299).
        named = [value for value in (problem.get("help") or {}).values() if value]
        if named:
            more.append("whom to ask: " + ", ".join(named))
    except ValueError:
        detail = response.reason_phrase
    code = {401: EXIT_ACCESS, 403: EXIT_ACCESS, 404: EXIT_INVALID, 409: EXIT_CONFLICT}.get(
        response.status_code, EXIT_INVALID if response.status_code < 500 else EXIT_SERVER
    )
    return fail(detail, code, more)


def call(
    target: Target,
    method: str,
    path: str,
    body: Any = None,
    *,
    params: dict[str, Any] | None = None,
    content: bytes | Iterable[bytes] | None = None,
    content_type: str | None = None,
    length: int | None = None,
    timeout: float = 30,
    done_before: str | None = None,
    called: Mapping[str, str] | None = None,
) -> Any:
    """Call the API and return the decoded answer, or exit with the code for the error.

    `body` is sent as JSON. `content` is sent as it is, as a file is, with its type: a
    file read in pieces says its `length`, so that it is not sent in chunks.
    `done_before` is what a command of several changes has done already: where this
    call fails it is said first, on stderr, so that the error is not read as nothing
    having been changed. `called` names a field of the request, in a refusal, as the
    person knows it: they typed a place, and not the `root` of a tree.
    """
    more = {"Content-Type": content_type} if content_type else {}
    if length is not None:
        more["Content-Length"] = str(length)
    headers = _headers(target, more or None)
    given = {name: value for name, value in (params or {}).items() if value is not None}
    try:
        response = httpx2.request(
            method,
            f"{target.url}/api/v1{path}",
            json=body,
            content=content,
            params=given,
            headers=headers,
            timeout=timeout,
        )
    except httpx2.HTTPError as error:
        if done_before:
            say(done_before, err=True)
        raise fail(f"cannot reach {target.url}: {error}", EXIT_SERVER) from error
    if response.is_success:
        return response.json() if response.content else None
    if done_before:
        say(done_before, err=True)
    raise _refusal(response, called)


# The rows a command asks for at a time where it reads every page of a route.
PAGE = 1000


def pages(
    target: Target, path: str, params: dict[str, Any] | None = None, *, rows: str = "items"
) -> dict[str, Any]:
    """Return the answer of a route that answers a page at a time, with every row of it
    under `rows`: the first page's answer, and the rows of each page after it, until
    `total` are read or a page comes back empty."""
    given = {**(params or {}), "limit": PAGE}
    found = call(target, "GET", path, params=given)
    while len(found[rows]) < found["total"]:
        more = call(target, "GET", path, params={**given, "offset": len(found[rows])})
        if not more[rows]:
            break
        found[rows] += more[rows]
    return found


@contextmanager
def download(
    target: Target, path: str, body: Any = None, *, params: dict[str, Any] | None = None
) -> Generator[httpx2.Response]:
    """Call a route that answers with a file, and yield the answer to be read as it arrives:
    with `POST` where there is a body to send, and else with `GET`."""
    method = "GET" if body is None else "POST"
    headers = _headers(target)
    try:
        with httpx2.stream(
            method,
            f"{target.url}/api/v1{path}",
            json=body,
            params=params,
            headers=headers,
            timeout=None,
        ) as response:
            if not response.is_success:
                response.read()
                raise _refusal(response)
            yield response
    except httpx2.HTTPError as error:
        raise fail(f"cannot reach {target.url}: {error}", EXIT_SERVER) from error
