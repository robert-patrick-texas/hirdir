"""What the command line prints and writes: no control character reaches a terminal, and
the file of an export is replaced whole or not at all."""

import ast
import json
import os
import signal
import stat
import subprocess
import sys
import tempfile
from collections.abc import Callable, Generator, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import update
from typer.testing import CliRunner, Result

from hirdir import cli
from hirdir.cli import client as cli_client
from hirdir.cli import inventory as cli_inventory
from hirdir.cli.main import app
from hirdir.db.models import ObservedMember
from tests.api.inventory import Maker, stored_before

type Run = Callable[..., Result]

# What sets the title of a terminal, and what colours what follows, in both its forms.
EVIL = "\x1b]0;evil\x07sw\x9b31m"
SHOWN = "\N{REPLACEMENT CHARACTER}]0;evil\N{REPLACEMENT CHARACTER}sw\N{REPLACEMENT CHARACTER}31m"


@pytest.fixture
def run(
    client: TestClient,
    inventory: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> Run:
    """Run `hirdir` as the Inventory user, with its calls going to the test client."""
    # The test client takes no timeout: the command's own is left out on the way.
    monkeypatch.setattr(
        cli_client.httpx2,
        "request",
        lambda method, url, timeout=None, **more: client.request(method, url, **more),
    )
    monkeypatch.setattr(
        cli_client.httpx2,
        "stream",
        lambda method, url, timeout=None, **more: client.stream(method, url, **more),
    )
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("HIRDIR_URL", "http://testserver")
    monkeypatch.setenv("HIRDIR_TOKEN", inventory["Authorization"].removeprefix("Bearer "))

    def hirdir(*arguments: str, expect: int = 0) -> Result:
        result = CliRunner().invoke(app, list(arguments))
        assert result.exit_code == expect, result.output
        return result

    return hirdir


# --- what is printed ------------------------------------------------------------------------


def test_an_item_is_shown_in_the_words_of_the_rest(run: Run, make: Maker) -> None:
    """A yes or no of its model is `true` or `false`, as each other is, and the place it
    is planned to go to is shown once, by its path (P-397)."""
    entry = make.entry(make.vendor(), do_not_renew=True)
    planned = make.site("Site-2", make.region("Europe"), record_status="draft")
    make.item(
        catalog_entry_hid=entry["hid"],
        name="site2-sw-01",
        planned_location_hid=make.location("Room 1", planned, record_status="draft")["hid"],
    )
    shown = run("items", "show", "site2-sw-01").stdout
    assert "do_not_renew:        true (catalog)\n" in shown
    assert "planned_location:    Europe > Site-2 > Room 1\n" in shown
    assert "planned_location_hid" not in shown


def test_a_name_longer_than_its_column_does_not_run_into_the_next(
    run: Run, make: Maker, admin: dict[str, str]
) -> None:
    """A contact in a chain and a user in a list, of 24 characters and more (P-397)."""
    contact = make.contact("Example Telecom Support Desk")
    said = run("contacts", "retire", contact["hid"], "--dry-run").stdout
    assert "  contact   Example Telecom Support Desk named by 0 records" in said
    user = {"username": "ada.example.of.the.night.shift", "role": "viewer"}
    make.client.post("/api/v1/users", json=user, headers=admin).raise_for_status()
    listed = run("users", "list", "--token", admin["Authorization"].removeprefix("Bearer ")).stdout
    assert "\nada.example.of.the.night.shift viewer " in listed


def test_a_place_that_is_not_there_is_refused_as_a_place(run: Run) -> None:
    """The refusal said "root: no region, site or location Nowhere", and nobody typed a
    root (P-397)."""
    refused = run("sites", "show", "Nowhere", expect=4).stderr
    assert refused == "hirdir: no such place\n  place: no region, site or location Nowhere\n"


def test_the_coverage_report_prints_every_total_of_the_answer(run: Run, make: Maker) -> None:
    """It left out `not_renewed`, so that what is covered and what is not came to less than
    what is in service (P-397)."""
    make.item(
        catalog_entry_hid=make.entry(make.vendor(), do_not_renew=True)["hid"],
        name="site2-ph-01",
        lifecycle_state="Prod",
    )
    totals = make.get("/reports/coverage")["totals"]
    assert (totals["in_service"], totals["not_renewed"]) == (1, 1)
    head, row = run("report", "coverage", "--format", "csv").stdout.splitlines()
    printed = dict(zip(head.split(","), row.split(","), strict=True))
    assert printed == {name: str(count) for name, count in totals.items()}
    assert "not_renewed:         1\n" in run("report", "coverage").stdout
    assert "site2-ph-01" in run("report", "coverage", "--section", "not_renewed").stdout


def test_the_renewals_print_every_list_of_the_answer(run: Run, make: Maker) -> None:
    """They left out `to_review`: an agreement with nothing but a member to look at stood
    there with a 0 in every column (P-397)."""
    vendor = make.vendor("Example Networks")["hid"]
    term = {"starts_on": "2026-01-01", "ends_on": "2099-12-31"}
    agreement = make.post("/agreements", {"name": "Example EA", "vendor_hid": vendor, **term})
    member = {"number": "CON-1", "vendor_hid": vendor, "agreement_hid": agreement["hid"]}
    make.post("/contracts", {**member, "status": "renewal_pending"})
    totals = make.get("/reports/renewals")["totals"]
    head, row, last = run("renewals", "--format", "csv").stdout.splitlines()
    names = head.split(",")[2:]
    assert dict(zip(names, last.split(",")[2:], strict=True)) == {
        name: str(count) for name, count in totals.items()
    }
    assert (row.split(",")[1], row.split(",")[names.index("to_review") + 2]) == ("Example EA", "1")
    assert "CON-1" in run("renewals", "--section", "to_review").stdout


def test_a_window_of_one_day_is_said_as_one(run: Run) -> None:
    """`report coverage` and `renewals` said "within 1 days" (P-397)."""
    assert "(within 1 day)\n" in run("report", "coverage", "--within-days", "1").stdout
    said = run("renewals", "--within-days", "1").stdout
    assert "ending within 1 day, overdue after " in said


def test_a_number_with_an_underscore_is_refused_by_an_option(run: Run) -> None:
    """The command line reads a number as a file and a request do (P-407)."""
    for command in (
        ("items", "list", "--limit"),
        ("contracts", "show", "CON-1", "--limit"),
        ("contracts", "add-contact", "CON-1", "Kim", "--role", "support_contact", "--priority"),
        ("circuits", "add-contact", "CKT-1", "Kim", "--role", "support_contact", "--priority"),
        ("purchases", "receive", "RITM0012345/1", "--count"),
        ("report", "coverage", "--within-days"),
        ("renewals", "--within-days"),
        ("report", "end-of-life", "--within-days"),
        ("report", "circuit-costs", "--year"),
    ):
        refused = run(*command, "1_0", expect=2)
        assert f"'{command[-1]}': a whole number" in refused.output, command


def test_a_line_is_not_named_by_a_digit_that_is_no_number(run: Run) -> None:
    refused = run("purchases", "receive", "RITM0012345/\u00b2", "--count", "1", expect=2)
    assert "is not a line: a line is named as RITM0012345/2" in refused.output


def _held(text: str) -> set[str]:
    """The control characters of what was printed, but for the end of each line."""
    return {one for one in text if one != "\n" and (ord(one) < 0x20 or 0x7F <= ord(one) < 0xA0)}


def test_no_control_character_is_printed_for_a_person(
    make: Maker, run: Run, tmp_path: Path
) -> None:
    # Every one but the file's is stored as before 0.9.27, which took them (P-390).
    entry = make.entry(make.vendor("Cisco"))
    item = make.item(
        name="sw-1",
        serial_number="FOC0000X001",
        catalog_entry_hid=entry["hid"],
        observed_pid="C9300",
    )
    stored_before(
        make.client,
        item["hid"],
        name=f"{EVIL}\nrecord_status: retired",
        observed_pid=f"C9300{EVIL}",
    )
    stack = make.stack("stack", [item], observed_members=[{"position": 2, "pid": "C9300"}])
    stored_before(make.client, stack["hid"], name=f"{EVIL}-stack")
    with cast(FastAPI, make.client.app).state.sessions() as db:
        db.execute(update(ObservedMember).values(pid=EVIL))
        db.commit()
    site = make.site("site", make.region("Americas"))
    stored_before(make.client, site["hid"], name=f"{EVIL}-site")
    path = tmp_path / "file.csv"
    path.write_text(f"name,owner\n{EVIL}-new,{EVIL}\n", encoding="utf-8")

    said = [
        run("items", "list"),
        run("items", "show", "FOC0000X001"),
        run("groups", "show", f"{EVIL}-stack"),
        run("export", "--format", "netops", "--output", str(tmp_path / "bundle.json")),
        run("import", str(path), "--entity", "items", expect=4),
        # What the server refuses, which names the stack the item is in.
        run("items", "make-stack", "FOC0000X001", expect=5),
        run("items", "show", EVIL, expect=4),
    ]

    for result in said:
        assert _held(result.output) == set(), result.output
        assert SHOWN in result.output
    # A name with a line break in it makes no line of its own.
    show = said[1].stdout.splitlines()
    assert f"name:                {SHOWN} record_status: retired" in show
    assert [line for line in show if line.startswith("record_status")] == [
        "record_status:       active"
    ]


def test_json_and_a_file_hold_the_characters_as_they_are(make: Maker, run: Run) -> None:
    stored_before(make.client, make.item(name="sw-1")["hid"], name=EVIL)
    assert json.loads(run("items", "show", EVIL, "--format", "json").stdout)["name"] == EVIL
    assert EVIL in run("items", "list", "--format", "csv").stdout


def test_every_line_for_a_person_is_printed_by_the_one_function() -> None:
    """`typer.echo` prints JSON, and what `say` and the configuration file say, alone."""
    others = []
    for path in sorted(Path(cli.__file__).parent.glob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.Call) or ast.unparse(node.func) not in (
                "typer.echo",
                "typer.secho",
                "print",
            ):
                continue
            if not ast.unparse(node.args[0]).startswith("json.dumps("):
                others.append((path.name, ast.unparse(node)))
    assert others == [
        ("admin.py", "typer.echo(text, nl=False)"),
        ("client.py", "typer.echo(shown(text), err=err)"),
    ]


# --- what is written ------------------------------------------------------------------------

EXPORTS = [
    ("export", "items"),
    ("export", "--all"),
    ("export", "--format", "netops"),
    ("items", "list", "--format", "csv"),
]


class Cut:
    """An answer whose server goes away after the first piece of it."""

    def __init__(self, answer: Any) -> None:
        self.is_success, self.headers = answer.is_success, answer.headers
        self.answer = answer

    def iter_bytes(self) -> Iterator[bytes]:
        yield self.answer.read()[:10]
        raise cli_client.httpx2.RemoteProtocolError("the server went away")

    def iter_text(self) -> Iterator[str]:
        for piece in self.iter_bytes():
            yield piece.decode()


def cut_short(stream: Callable[..., Any]) -> Callable[..., Any]:
    """Return what asks for a file as `stream` does, and is answered with a piece of it."""

    @contextmanager
    def cut(*given: Any, **more: Any) -> Generator[Cut]:
        with stream(*given, **more) as answer:
            yield Cut(answer)

    return cut


@pytest.mark.parametrize("arguments", EXPORTS, ids=" ".join)
def test_an_export_that_fails_half_way_leaves_the_file_that_was_there(
    make: Maker, run: Run, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, arguments: tuple
) -> None:
    make.item(name="site2-sw-01")
    folder = tmp_path / "out"
    folder.mkdir()
    path = folder / "export"
    path.write_text("yesterday's")
    path.chmod(0o640)
    with monkeypatch.context() as patch:
        patch.setattr(cli_client.httpx2, "stream", cut_short(cli_client.httpx2.stream))
        failed = run(*arguments, "--output", str(path), expect=6)
        assert "the server went away" in failed.output
        assert "wrote" not in failed.output
        # Nor is anything left where nothing was.
        run(*arguments, "--output", str(folder / "new"), expect=6)
    assert (path.read_text(), os.listdir(folder)) == ("yesterday's", ["export"])

    run(*arguments, "--output", str(path))
    assert path.read_bytes() != b"yesterday's"
    assert (stat.S_IMODE(path.stat().st_mode), os.listdir(folder)) == (0o640, ["export"])


def test_a_report_that_cannot_be_written_leaves_the_file_that_was_there(
    run: Run, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    path = tmp_path / "report.csv"
    path.write_text("yesterday's")

    def full(handle: Any, **_: Any) -> Any:
        handle.write("items,")
        raise OSError(28, "No space left on device")

    with monkeypatch.context() as patch:
        patch.setattr(cli_inventory.csv, "writer", full)
        failed = run("report", "summary", "--format", "csv", "--output", str(path), expect=4)
    assert f"{path} cannot be written" in failed.output
    assert path.read_text() == "yesterday's"
    run("report", "summary", "--format", "csv", "--output", str(path))
    assert path.read_text().startswith("items,")


def test_a_file_is_replaced_where_it_is_one_and_written_to_where_it_is_not(tmp_path: Path) -> None:
    def write(path: Path) -> None:
        with cli_client.written_whole(path) as handle:
            handle.write("new")

    # A link stays one, and what it names is replaced.
    (tmp_path / "there").mkdir()
    named, link = tmp_path / "there" / "file", tmp_path / "link"
    named.write_text("old")
    link.symlink_to(named)
    write(link)
    assert (link.is_symlink(), named.read_text()) == (True, "new")
    # A device is written to, and is not replaced by a file.
    write(Path("/dev/null"))
    assert stat.S_ISCHR(Path("/dev/null").stat().st_mode)
    wrong = [tmp_path / "nowhere" / "file", tmp_path]
    if os.geteuid() != 0:
        # What may not be written is refused, though its folder may be. Root may write it.
        named.chmod(0o400)
        wrong.append(named)
    for path in wrong:
        with pytest.raises(cli_client.typer.Exit):
            write(path)
    assert os.listdir(tmp_path / "there") == ["file"]


def _ids(path: Path) -> tuple[int, int, int]:
    held = path.stat()
    return held.st_uid, held.st_gid, stat.S_IMODE(held.st_mode)


def _write(path: Path, text: str = "new") -> None:
    with cli_client.written_whole(path) as handle:
        handle.write(text)


def test_the_new_file_is_as_open_to_its_readers_as_the_old_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "bundle.json"
    path.write_text("old")
    others = [one for one in os.getgroups() if one != os.getgid()]
    if others:
        # The group of the tool that reads it, which is not the writer's own.
        os.chown(path, -1, others[0])
    path.chmod(0o640)
    before, file = _ids(path), path.stat().st_ino
    given: list[tuple[int, int]] = []
    chown = os.chown

    def seen(part: Path, owner: int, group: int) -> None:
        # Before anything is in it.
        assert part.stat().st_size == 0
        given.append((owner, group))
        chown(part, owner, group)

    with monkeypatch.context() as patch:
        patch.setattr(cli_client.os, "chown", seen)
        _write(path)
    assert (_ids(path), path.read_text(), given) == (before, "new", [before[:2]])
    assert path.stat().st_ino != file

    # An owner or a group that only root gives: its reader keeps it, and it is written in
    # its place.
    def refused(*_: Any) -> None:
        raise PermissionError(1, "Operation not permitted")

    file = path.stat().st_ino
    with monkeypatch.context() as patch:
        patch.setattr(cli_client.os, "chown", refused)
        _write(path, "newer")
    assert (_ids(path), path.read_text()) == (before, "newer")
    assert (path.stat().st_ino, os.listdir(tmp_path)) == (file, ["bundle.json"])


@pytest.mark.skipif(os.geteuid() == 0, reason="root writes to every folder")
def test_a_file_in_a_folder_that_may_not_be_written_is_written_in_its_place(
    tmp_path: Path,
) -> None:
    folder = tmp_path / "kept"
    folder.mkdir()
    path = folder / "export.csv"
    path.write_text("yesterday's, which was longer")
    folder.chmod(0o555)
    try:
        _write(path)
        assert path.read_text() == "new"
        with pytest.raises(cli_client.typer.Exit):
            _write(folder / "another")
        assert os.listdir(folder) == ["export.csv"]
    finally:
        folder.chmod(0o755)


def _started(lines: str, path: Path, output: Any) -> subprocess.Popen[str]:
    """Start a process of its own that runs some lines on a path."""
    return subprocess.Popen(  # noqa: S603 - the lines of this file, with a path of the test
        [sys.executable, "-c", lines, str(path)], stdout=output, text=True
    )


# Writes to the path it is given, says so, and waits to be ended. It puts SIGHUP back to
# its default first, as a terminal starts a command: under nohup every child starts with
# SIGHUP ignored, and the export leaves alone a signal that is ignored (P-382 (4)).
WAITS = """
import signal, sys, time
from pathlib import Path
from hirdir.cli import client
signal.signal(signal.SIGHUP, signal.SIG_DFL)
with client.written_whole(Path(sys.argv[1])) as handle:
    handle.write("half of it")
    handle.flush()
    print("writing", flush=True)
    time.sleep(60)
"""


@pytest.mark.parametrize("number", [signal.SIGTERM, signal.SIGHUP])
def test_an_export_that_is_ended_leaves_the_old_file_and_nothing_beside_it(
    tmp_path: Path, number: signal.Signals
) -> None:
    path = tmp_path / "export.csv"
    path.write_text("yesterday's")
    with _started(WAITS, path, subprocess.PIPE) as writer:
        assert writer.stdout is not None
        assert writer.stdout.readline() == "writing\n"
        assert len(os.listdir(tmp_path)) == 2
        writer.send_signal(number)
        assert writer.wait(timeout=30) == 128 + number
    assert (path.read_text(), os.listdir(tmp_path)) == ("yesterday's", ["export.csv"])


# Prints a line, writes to the path it is given, and prints another.
PRINTS = """
import os, sys
from pathlib import Path
from hirdir.cli import client
os.write(1, b"before\\n")
with client.written_whole(Path(sys.argv[1])) as handle:
    handle.write("the export\\n")
os.write(1, b"after\\n")
"""


@pytest.mark.parametrize("name", ["/dev/stdout", "/dev/fd/1", "/proc/self/fd/1", "link"])
def test_standard_output_is_written_to_as_it_is(tmp_path: Path, name: str) -> None:
    (tmp_path / "link").symlink_to("/dev/stdout")
    path = tmp_path / name
    said = "before\nthe export\nafter\n"

    def printed_to(output: Any) -> str:
        with _started(PRINTS, path, output) as writer:
            assert writer.wait(timeout=60) == 0
        output.seek(0)
        return output.read()

    # A file with no name, as the output of a job may be, and one with a name.
    with tempfile.TemporaryFile("w+") as nameless:
        assert printed_to(nameless) == said
    with (tmp_path / "output").open("w+") as named:
        assert printed_to(named) == said
    with _started(PRINTS, path, subprocess.PIPE) as writer:
        assert writer.communicate(timeout=60)[0] == said
    assert sorted(os.listdir(tmp_path)) == ["link", "output"]


def test_a_link_that_leads_to_itself_is_refused_and_kept(tmp_path: Path) -> None:
    one, other = tmp_path / "one", tmp_path / "other"
    one.symlink_to(other)
    other.symlink_to(one)
    with pytest.raises(cli_client.typer.Exit):
        _write(one)
    assert one.is_symlink()
    assert other.is_symlink()
