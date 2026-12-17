"""A second reading of P-364 (1) and (3), written from the decisions and the documents.

(1) The command line prints the first ten unmatched rows that have a note, wherever they
are in the file, read by `GET /imports/{hid}/rows?outcome=unmatched&noted=true`, and
says how many are shown where more have one.

(3) A command printed for a person to run next names the server given by `--url`, each
word quoted for a shell where it needs it, and never the token.
"""

import shlex
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner, Result

from hirdir.cli import client as cli_client
from hirdir.cli.main import app
from tests.api.inventory import Maker, wait_for_job
from tests.api.test_files import Files

SYSTEM = "Example Monitor"
# A server that a shell must be given quoted: an IPv6 literal is a pattern to it.
ODD_URL = "http://[2001:db8::10]:8715/hirdir"
runner = CliRunner()


@pytest.fixture
def run(client: TestClient, inventory: dict[str, str], monkeypatch, tmp_path: Path):
    """Run `hirdir` as the Inventory user. Every call goes to the test client, whatever
    server it names, so that a command may be given any `--url`."""

    def path_of(url: str) -> str:
        return url[url.index("/api/v1") :]

    monkeypatch.setattr(
        cli_client.httpx2,
        "request",
        lambda method, url, timeout=None, **more: client.request(method, path_of(url), **more),
    )
    monkeypatch.setattr(
        cli_client.httpx2,
        "stream",
        lambda method, url, timeout=None, **more: client.stream(method, path_of(url), **more),
    )
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("HIRDIR_URL", "http://testserver")
    monkeypatch.setenv("HIRDIR_TOKEN", inventory["Authorization"].removeprefix("Bearer "))

    def hirdir(*arguments: str, expect: int | None = 0) -> Result:
        result = runner.invoke(app, list(arguments))
        if expect is not None:
            assert result.exit_code == expect, result.output
        return result

    return hirdir


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def lab(make: Maker) -> dict[str, Any]:
    """A monitoring system, and a stack registered with it under `mon-core`, whose
    identifier in a file of items is unmatched with a note."""
    vendor = make.vendor("Example Networks")
    entry = make.entry(vendor, "SW-48")
    system = make.post(
        "/external-systems", {"name": SYSTEM, "kind": "monitoring", "integration": "registered"}
    )
    groups = []
    for number in range(1, 13):
        member = make.item(
            catalog_entry_hid=entry["hid"],
            serial_number=f"SN-S{number:02d}",
            hostname=f"site2-m{number:02d}",
        )
        stack = make.stack(f"site2-core-{number:02d}", [member])
        make.post(
            "/registrations",
            {
                "system_hid": system["hid"],
                "group_hid": stack["hid"],
                "external_id": f"mon-core-{number:02d}",
            },
        )
        groups.append(stack)
    return {"system": system, "groups": groups, "entry": entry}


def _file(tmp_path: Path, noted_at: list[int], rows: int = 150) -> Path:
    """A file of items in which every row is unmatched, and the rows at noted_at give
    the identifier of a stack, which a note names."""
    lines = ["hostname,external_id"]
    stacks = iter(range(1, 13))
    for row in range(1, rows + 1):
        if row in noted_at:
            lines.append(f",mon-core-{next(stacks):02d}")
        else:
            lines.append(f"nowhere-{row:04d},mon-x-{row:04d}")
    target = tmp_path / "report.csv"
    target.write_text("\n".join(lines) + "\n")
    return target


def test_the_api_lists_only_the_noted_unmatched_rows_and_counts_them(
    files: Files, lab: dict[str, Any], client: TestClient, inventory: dict[str, str], tmp_path
) -> None:
    noted_at = [131, 133, 135, 137, 139, 141, 143, 145, 147, 148, 149, 150]
    text = _file(tmp_path, noted_at).read_text()
    preview = files.preview("items", text, mode="update", system=SYSTEM)
    job = preview["job"]
    assert job["unmatched"] == 150, job
    assert [one["row"] for one in job["unmatched_first"]] == list(range(1, 11))
    response = client.get(
        f"/api/v1/imports/{job['hid']}/rows",
        params={"outcome": "unmatched", "noted": True, "limit": 5},
        headers=inventory,
    )
    assert response.status_code == 200, response.text
    page = response.json()
    assert page["total"] == 12, page
    assert [one["row"] for one in page["items"]] == noted_at[:5]
    assert all(one["notes"] for one in page["items"])
    following = client.get(
        f"/api/v1/imports/{job['hid']}/rows",
        params={"outcome": "unmatched", "noted": True, "limit": 10, "offset": 10},
        headers=inventory,
    ).json()
    assert [one["row"] for one in following["items"]] == noted_at[10:]


def _shown_rows(output: str) -> list[str]:
    return [line for line in output.splitlines() if "site2-core-" in line]


def test_the_command_line_prints_the_noted_rows_far_down_the_file(
    run, lab: dict[str, Any], tmp_path: Path
) -> None:
    noted_at = [131, 133, 135, 137, 139, 141, 143, 145, 147, 148, 149, 150]
    target = _file(tmp_path, noted_at)
    result = run("import", str(target), "--entity", "items", "--mode", "update", "--system", SYSTEM)
    out = result.stdout + result.stderr
    shown = _shown_rows(out)
    # The first ten that have a note, each with it, and how many are shown of how many.
    assert len(shown) == 10, out
    for stack in range(1, 11):
        assert any(f"site2-core-{stack:02d}" in line for line in shown), out
    assert "the first 10 of 12 unmatched rows with a note are shown" in out, out


def test_a_noted_row_among_the_first_ten_is_printed_once(
    run, lab: dict[str, Any], tmp_path: Path
) -> None:
    """A row that is among the first ten unmatched, and has a note, is printed once, and
    the rows with a note further down follow it."""
    noted_at = [3, 140, 150]
    target = _file(tmp_path, noted_at)
    result = run("import", str(target), "--entity", "items", "--mode", "update", "--system", SYSTEM)
    out = result.stdout + result.stderr
    for stack in (1, 2, 3):
        named = [line for line in out.splitlines() if f"site2-core-{stack:02d}" in line]
        assert len(named) == 1, out
    assert "rows with a note are shown" not in out, out


def test_after_an_apply_the_noted_rows_are_printed_too(
    run, lab: dict[str, Any], tmp_path: Path
) -> None:
    noted_at = [120, 150]
    target = _file(tmp_path, noted_at)
    result = run(
        "import",
        str(target),
        "--entity",
        "items",
        "--mode",
        "update",
        "--system",
        SYSTEM,
        "--apply",
    )
    out = result.stdout + result.stderr
    assert len(_shown_rows(out)) >= 2, out
    for stack in (1, 2):
        assert any(f"site2-core-{stack:02d}" in line for line in _shown_rows(out)), out


def test_imports_show_prints_the_noted_rows_without_wait(
    run, files: Files, lab: dict[str, Any], tmp_path: Path
) -> None:
    """As `--wait` does: the job holds them already (P-377 (2))."""
    noted_at = [3, 140, 150]
    text = _file(tmp_path, noted_at).read_text()
    job = files.preview("items", text, mode="update", system=SYSTEM)["job"]
    out = run("imports", "show", job["hid"]).stdout
    for stack in (1, 2, 3):
        assert any(f"site2-core-{stack:02d}" in line for line in _shown_rows(out)), out


def _commands(output: str) -> list[list[str]]:
    """Every command printed for a person to run, split as a shell splits it: each is
    set between backquotes in a sentence, or else runs to the end of its line."""
    found = []
    for line in output.splitlines():
        pieces = line.split("`")
        quoted = [piece for piece in pieces[1::2] if piece.startswith("hirdir ")]
        if not quoted and "hirdir " in line:
            quoted = [line[line.index("hirdir ") :]]
        for text in quoted:
            try:
                found.append(shlex.split(text))
            except ValueError:
                found.append(["unsplittable", text])
    return found


def test_a_printed_command_names_the_server_given_by_url_quoted_for_a_shell(
    run, lab: dict[str, Any], tmp_path: Path, inventory: dict[str, str]
) -> None:
    token = inventory["Authorization"].removeprefix("Bearer ")
    target = _file(tmp_path, [150])
    result = run(
        "import",
        str(target),
        "--entity",
        "items",
        "--mode",
        "update",
        "--system",
        SYSTEM,
        "--no-wait",
        "--url",
        ODD_URL,
        "--token",
        token,
    )
    out = result.stdout + result.stderr
    assert token not in out
    commands = [one for one in _commands(out) if one[:2] == ["hirdir", "imports"]]
    assert commands, out
    for command in commands:
        assert "--url" in command, out
        assert command[command.index("--url") + 1] == ODD_URL, out
    # Quoted: the IPv6 literal is not left bare, where a shell reads it as a pattern.
    for line in out.splitlines():
        if "hirdir imports" in line:
            assert f" {ODD_URL}" not in line, line
    # Pasted, the command that applies it works, once the preview is done.
    (apply,) = [one for one in commands if one[2] == "apply"]
    (show,) = [one for one in commands if one[2] == "show"]
    shown = run(*show[1:], expect=None)
    assert shown.exit_code == 0, shown.output
    # What it prints to run next names the server too.
    again = [
        one for one in _commands(shown.stdout + shown.stderr) if one[:2] == ["hirdir", "imports"]
    ]
    assert again, shown.output
    assert all(one[one.index("--url") + 1] == ODD_URL for one in again), shown.output
    applied = run(*apply[1:], expect=None)
    assert applied.exit_code == 0, applied.output


def test_a_printed_command_names_no_server_where_it_came_from_the_environment(
    run, lab: dict[str, Any], tmp_path: Path
) -> None:
    target = _file(tmp_path, [150])
    result = run(
        "import",
        str(target),
        "--entity",
        "items",
        "--mode",
        "update",
        "--system",
        SYSTEM,
        "--no-wait",
    )
    out = result.stdout + result.stderr
    commands = [one for one in _commands(out) if one[:2] == ["hirdir", "imports"]]
    assert commands, out
    assert all("--url" not in command for command in commands), out


def test_the_list_of_what_a_system_does_not_report_names_the_server_given(
    run,
    make: Maker,
    lab: dict[str, Any],
    tmp_path: Path,
    client: TestClient,
    inventory: dict[str, str],
) -> None:
    """P-359: an apply that marked any prints how to list what the system does not report
    now. The command is printed as any other (P-364 (3))."""
    # One item registered and reported once, then a complete file that leaves it out.
    item = make.item(
        catalog_entry_hid=lab["entry"]["hid"], serial_number="SN-NR1", hostname="site2-nr-01"
    )
    make.post(
        "/registrations",
        {"system_hid": lab["system"]["hid"], "item_hid": item["hid"], "external_id": "mon-nr"},
    )
    target = tmp_path / "complete.csv"
    target.write_text("hostname,external_id\nsite2-m01,mon-m01\n")
    result = run(
        "import",
        str(target),
        "--entity",
        "items",
        "--system",
        SYSTEM,
        "--complete",
        "--apply",
        "--url",
        ODD_URL,
    )
    out = result.stdout + result.stderr
    lists = [one for one in _commands(out) if one[:3] == ["hirdir", "items", "list"]]
    assert lists, out
    for command in lists:
        assert command[command.index("--url") + 1] == ODD_URL, out
    # The command, pasted, lists the item that is not reported.
    listed = run(*lists[0][1:], expect=None)
    assert listed.exit_code == 0, listed.output
    assert "site2-nr-01" in listed.stdout, listed.stdout
    job_hid = make.get("/imports")["items"][0]["hid"]
    assert wait_for_job(client, inventory, job_hid)["not_reported"] >= 1


def test_an_apply_left_to_the_server_names_the_server_given(
    run, lab: dict[str, Any], tmp_path: Path
) -> None:
    target = _file(tmp_path, [150])
    result = run(
        "import",
        str(target),
        "--entity",
        "items",
        "--mode",
        "update",
        "--system",
        SYSTEM,
        "--apply",
        "--no-wait",
        "--url",
        ODD_URL,
    )
    out = result.stdout + result.stderr
    waits = [one for one in _commands(out) if one[:3] == ["hirdir", "imports", "show"]]
    assert waits, out
    assert all(one[one.index("--url") + 1] == ODD_URL for one in waits), out


@pytest.mark.parametrize("given", [True, False], ids=["url_given", "url_from_environment"])
def test_the_list_of_the_contacts_of_one_name_names_the_server_given(
    run, make: Maker, client: TestClient, admin: dict[str, str], given: bool
) -> None:
    """P-315: a name another contact has is saved with a warning and how to list them.
    The command is printed as any other (P-364 (3)), a name that needs quoting too."""
    make.post("/contacts", {"name": "Kim O'Lee", "email": "kim.lee@example.net"})
    mine = make.post("/contacts", {"name": "Ivy Example", "email": "ivy@example.net"})
    me = make.get("/auth/me")
    linked = client.patch(
        f"/api/v1/users/{me['hid']}",
        json={"row_version": me["row_version"], "contact_hid": mine["hid"]},
        headers=admin,
    )
    assert linked.status_code == 200, linked.text
    server = ("--url", ODD_URL) if given else ()
    result = run("profile", "set", "--name", "Kim O'Lee", *server)
    lists = [
        one
        for one in _commands(result.stdout + result.stderr)
        if one[:3] == ["hirdir", "contacts", "list"]
    ]
    assert len(lists) == 1, result.output
    (command,) = lists
    if given:
        assert command[command.index("--url") + 1] == ODD_URL
    else:
        assert "--url" not in command
    # Pasted, it lists both.
    listed = run(*command[1 : command.index("lists")] if "lists" in command else command[1:])
    assert listed.stdout.count("Kim O'Lee") == 2, listed.stdout
