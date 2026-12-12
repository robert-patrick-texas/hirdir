"""What the command line prints and writes: no control character reaches a terminal, and
the file of an export is replaced whole or not at all."""

import ast
import json
import os
import stat
from collections.abc import Callable, Generator, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner, Result

from hirdir import cli
from hirdir.cli import client as cli_client
from hirdir.cli import inventory as cli_inventory
from hirdir.cli.main import app
from tests.api.inventory import Maker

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


def _held(text: str) -> set[str]:
    """The control characters of what was printed, but for the end of each line."""
    return {one for one in text if one != "\n" and (ord(one) < 0x20 or 0x7F <= ord(one) < 0xA0)}


def test_no_control_character_is_printed_for_a_person(
    make: Maker, run: Run, tmp_path: Path
) -> None:
    entry = make.entry(make.vendor("Cisco"))
    item = make.item(
        name=f"{EVIL}\nrecord_status: retired",
        serial_number="FOC0000X001",
        catalog_entry_hid=entry["hid"],
        observed_pid=f"C9300{EVIL}",
    )
    make.stack(f"{EVIL}-stack", [item], observed_members=[{"position": 2, "pid": EVIL}])
    make.site(f"{EVIL}-site", make.region("Americas"))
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
    make.item(name=EVIL)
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
