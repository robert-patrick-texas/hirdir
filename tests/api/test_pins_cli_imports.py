"""What the command line says of an import (P-373 (5) and (8)).

Pins today's answer for 0.9.25 (P-370), so that the lanes that make the message of a
preview in the background in one function, and that write one loop for every command
that reads every page of a route, see at once if a word or a row moves. The loops are
tried on pages of two: the routes they read are answered two rows at a time, so that a
list of three or more is read in two pages or more and must still be printed whole.
"""

import re
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session
from typer.testing import CliRunner, Result

from hirdir.cli import client as cli_client
from hirdir.cli import inventory as cli_inventory
from hirdir.cli.main import app
from hirdir.db.models import ImportJob
from tests.api.inventory import Maker

runner = CliRunner()
# The routes that a command reads every page of, by `client.pages`, and the rows of a page
# here.
PAGED = re.compile(
    r"/imports/[^/]+/(rows|created)$|/reports/(duplicates|coverage|end-of-life|renewals"
    r"|replacements)$|/(device-groups|circuit-groups)/[^/]+/members$|/capacity-records$"
    r"|^/api/v1/items$|/reference-files$|/[^/]+/[^/]+/references$"
)
PAGE = 2
# What a command that waits says of how far a job has got.
HOW_FAR = re.compile(r"^(previewing|queued|applying): .*\n", re.MULTILINE)
HID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}")

Hirdir = Callable[..., Result]


@pytest.fixture
def run(
    client: TestClient, inventory: dict[str, str], monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Hirdir:
    """Run `hirdir` as the Inventory user against the test client, with the routes that a
    command pages through answered PAGE rows at a time."""

    def forward(method: str, url: str, timeout: Any = None, **more: Any) -> Any:
        path = url[url.index("/api/v1") :]
        params = more.get("params")
        if params and "limit" in params and PAGED.search(path):
            more["params"] = {**params, "limit": min(int(params["limit"]), PAGE)}
        return client.request(method, path, **more)

    monkeypatch.setattr(cli_client.httpx2, "request", forward)
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("HIRDIR_URL", "http://testserver")
    monkeypatch.setenv("HIRDIR_TOKEN", inventory["Authorization"].removeprefix("Bearer "))

    def hirdir(*arguments: str, expect: int = 0) -> Result:
        result = runner.invoke(app, list(arguments))
        assert result.exit_code == expect, result.output
        return result

    return hirdir


def _said(text: str, names: dict[str, str]) -> str:
    """Return what was printed with each HID named: `{job}` or a record's name."""
    for hid, name in names.items():
        text = text.replace(hid, "{" + name + "}")
    return HID.sub("{hid}", text)


def _file(tmp_path: Path, lines: list[str]) -> Path:
    path = tmp_path / "items.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _job_of(make: Maker) -> str:
    return make.get("/imports")["items"][0]["hid"]


# Pins today's answer for 0.9.25 (P-370); one wording since P-373 (5), where a job that a
# command waited for and found still previewed was told in shorter words.
def test_the_message_of_a_preview_in_the_background_is_said_one_way(
    run: Hirdir, make: Maker, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    lines = ["hostname", *(f"site2-sw-{number:03d}" for number in range(1, 102))]
    result = run("import", str(_file(tmp_path, lines)), "--entity", "items", "--no-wait")
    job = _job_of(make)
    assert _said(result.output, {job: "job"}) == (
        "previewing: the server previews its 101 rows; `hirdir imports show {job} --wait` "
        "waits for it, and `hirdir imports apply {job}` applies it once it is previewed\n"
    )
    # The words of a job that a command waited for, and found still previewed.
    capsys.readouterr()
    found = make.get(f"/imports/{job}")
    target = cli_client.load_target(None, None)
    cli_inventory._ended(target, {**found, "status": "previewing"}, as_json=False)
    assert _said(capsys.readouterr().err, {job: "job"}) == (
        "previewing: the server previews its 101 rows; `hirdir imports show {job} --wait` "
        "waits for it, and `hirdir imports apply {job}` applies it once it is previewed\n"
    )


def _set(db: Session, job: str, **fields: Any) -> None:
    db.execute(update(ImportJob).where(ImportJob.hid == job).values(**fields))
    db.commit()


# What a job of three rows, one of them to be made, holds in each state, beside its counts.
STATES: dict[str, dict[str, Any]] = {
    "previewing": {"rows_previewed": 1},
    "previewed": {},
    "queued": {},
    "applying": {"rows_done": 2, "applied": 2},
    "applied": {"rows_done": 3, "applied": 3},
    "stopped": {"rows_done": 2, "applied": 2, "failure": "the server stopped"},
    "failed": {"rows_previewed": 1, "failure": "an error nobody foresaw"},
}
SHOWN = {
    "previewing": "status: previewing\nrow_count: 3\nrows_previewed: 1\nrows_done: 0\n"
    "applied: 0\nstale: 0\n",
    "previewed": "status: previewed\nrow_count: 3\nrows_previewed: 3\nrows_done: 0\n"
    "applied: 0\nstale: 0\n",
    "queued": "status: queued\nrow_count: 3\nrows_previewed: 3\nrows_done: 0\napplied: 0\n"
    "stale: 0\n",
    "applying": "status: applying\nrow_count: 3\nrows_previewed: 3\nrows_done: 2\n"
    "applied: 2\nstale: 0\n",
    "applied": "status: applied\nrow_count: 3\nrows_previewed: 3\nrows_done: 3\n"
    "applied: 3\nstale: 0\n",
    "stopped": "status: stopped\nrow_count: 3\nrows_previewed: 3\nrows_done: 2\n"
    "applied: 2\nstale: 0\nfailure: the server stopped\n",
    "failed": "status: failed\nrow_count: 3\nrows_previewed: 1\nrows_done: 0\napplied: 0\n"
    "stale: 0\nfailure: an error nobody foresaw\n",
}
# What `hirdir imports show --wait` says once a job has ended, and its exit code; and what
# a command that asked for an apply and did not wait says of a job still worked on.
ENDED = {
    "previewed": (
        "preview: 2 created, 1 updated, 0 unchanged, 0 rejected. Nothing was changed; "
        "`hirdir imports apply {job}` applies it.\n",
        0,
    ),
    "applied": ("applied: 2 created, 1 updated, 0 unchanged\n", 0),
    "stopped": (
        "hirdir: stopped after 2 of 3 rows: the server stopped. "
        "`hirdir imports apply {job}` resumes it\n",
        6,
    ),
    "failed": ("hirdir: the preview failed: an error nobody foresaw\n", 6),
    "previewing": (
        "previewing: the server previews its 3 rows; `hirdir imports show {job} --wait` waits "
        "for it, and `hirdir imports apply {job}` applies it once it is previewed\n",
        None,
    ),
    "queued": (
        "queued: the server applies it; `hirdir imports show {job} --wait` waits for its end\n",
        None,
    ),
    "applying": (
        "applying: the server applies it; `hirdir imports show {job} --wait` waits for its end\n",
        None,
    ),
}


@pytest.fixture
def job(run: Hirdir, client: TestClient, make: Maker, tmp_path: Path) -> str:
    """A preview of three rows of items: two to be made, one to change. The background
    work is stopped then, so that it takes up no job that a test puts in a state of its
    own: it looks for work every few seconds, and would apply one put `queued`."""
    make.item(hostname="site2-sw-001", description="as it was")
    lines = ["hostname,description", "site2-sw-001,changed", "site2-sw-002,new", "site2-sw-003,new"]
    run("import", str(_file(tmp_path, lines)), "--entity", "items")
    cast(FastAPI, client.app).state.worker.stop()
    return _job_of(make)


# Pins today's answer for 0.9.25 (P-370).
@pytest.mark.parametrize("state", list(STATES))
def test_imports_show_says_a_job_in_each_state(
    run: Hirdir, db: Session, job: str, state: str
) -> None:
    _set(db, job, status=state, **STATES[state])
    said = _said(run("imports", "show", job).output, {job: "job"})
    head = "source: file\nentity: items\nfile_name: items.csv\n"
    assert said == head + SHOWN[state] + "preview: 2 created, 1 updated, 0 unchanged, 0 rejected\n"


# Pins today's answer for 0.9.25 (P-370).
@pytest.mark.parametrize("state", list(ENDED))
def test_how_a_job_ended_is_said_in_each_state(
    run: Hirdir, db: Session, make: Maker, job: str, state: str, capsys: pytest.CaptureFixture[str]
) -> None:
    _set(db, job, status=state, **STATES[state])
    words, code = ENDED[state]
    if code is not None:
        said = run("imports", "show", job, "--wait", expect=code).output
    else:
        capsys.readouterr()
        target = cli_client.load_target(None, None)
        cli_inventory._ended(target, make.get(f"/imports/{job}"), as_json=False)
        said = capsys.readouterr().err
    assert _said(said, {job: "job"}) == words.format(job="{job}")


# Pins today's answer for 0.9.25 (P-370).
def test_an_apply_prints_every_stale_and_refused_row_however_many_pages_they_take(
    run: Hirdir, client: TestClient, admin: dict[str, str], make: Maker, tmp_path: Path
) -> None:
    # Rows 1, 3 and 5 change an item that is changed after the preview: stale. Rows 2, 4
    # and 6 put on a tag that is deleted after it: refused when they are applied. Each
    # list takes two pages.
    tag = make.post("/tags", {"label": "lab"})
    items = [make.item(hostname=f"site2-sw-{number:03d}") for number in range(1, 7)]
    lines = ["hostname,description,tags"]
    lines += [
        f"{one['hostname']},changed,{'lab' if number % 2 == 0 else ''}"
        for number, one in enumerate(items, start=1)
    ]
    run("import", str(_file(tmp_path, lines)), "--entity", "items", "--mode", "update")
    job = _job_of(make)
    for one in items[::2]:
        make.patch(f"/items/{one['hid']}", {"row_version": one["row_version"], "comments": "moved"})
    response = client.delete(f"/api/v1/tags/{tag['hid']}", headers=admin)
    assert response.status_code == 204, response.text
    said = run("imports", "apply", job, expect=5).output
    # How far the apply has got is left out: P-377 (2) says how many jobs are ahead.
    said = HOW_FAR.sub("", said)
    assert _said(said, {job: "job"}) == (
        "row 1  stale  site2-sw-001\n"
        "    changed since the preview: preview it again\n"
        "row 2  rejected  site2-sw-002\n"
        "    tags: no tag lab\n"
        "row 3  stale  site2-sw-003\n"
        "    changed since the preview: preview it again\n"
        "row 4  rejected  site2-sw-004\n"
        "    tags: no tag lab\n"
        "row 5  stale  site2-sw-005\n"
        "    changed since the preview: preview it again\n"
        "row 6  rejected  site2-sw-006\n"
        "    tags: no tag lab\n"
        "hirdir: applied: 0 of 6 rows; 3 changed since the preview and were left out; 3 were "
        "refused when they were applied: preview them again\n"
    )


def test_a_file_of_one_row_is_said_to_have_one(
    run: Hirdir, client: TestClient, admin: dict[str, str], db: Session, make: Maker, tmp_path: Path
) -> None:
    """The command line said "0 of 1 rows" (P-397)."""
    item = make.item(hostname="site2-sw-001")
    lines = ["hostname,description", "site2-sw-001,changed"]
    run("import", str(_file(tmp_path, lines)), "--entity", "items", "--mode", "update")
    job = _job_of(make)
    make.patch(f"/items/{item['hid']}", {"row_version": item["row_version"], "comments": "moved"})
    said = run("imports", "apply", job, expect=5).output
    assert "hirdir: applied: 0 of 1 row; 1 changed since the preview and was left out" in said
    _set(db, job, status="stopped", rows_done=0, failure="the server stopped")
    said = run("imports", "show", job, "--wait", expect=6).output
    assert "hirdir: stopped after 0 of 1 row: the server stopped. " in said


# Pins today's answer for 0.9.25 (P-370).
def test_imports_created_prints_every_record_however_many_pages_they_take(
    run: Hirdir, make: Maker, tmp_path: Path
) -> None:
    lines = [
        "vendor,pid,serial_number,hostname",
        *(f"Example Networks,SW-48,SN-{number},site2-sw-{number:03d}" for number in range(1, 6)),
    ]
    run("import", str(_file(tmp_path, lines)), "--entity", "items", "--apply")
    job = _job_of(make)
    said = run("imports", "created", job).output
    made = {one["hid"]: one["hostname"] for one in make.get("/items")["items"]}
    vendor = make.get("/vendors")["items"][0]["hid"]
    entry = make.get("/catalog-entries")["items"][0]["hid"]
    assert _said(said, {**made, vendor: "vendor", entry: "entry", job: "job"}) == (
        "ROW  KIND  NAME          STATE   HID\n"
        + "".join(
            f"{number:<4} item  site2-sw-{number:03d}  active  {{site2-sw-{number:03d}}}\n"
            for number in range(1, 6)
        )
        + "\nmade because a row named them:\n"
        "KIND           NAME                    STATE   HID\n"
        "vendor         Example Networks        active  {vendor}\n"
        "catalog_entry  Example Networks SW-48  active  {entry}\n"
    )


# Pins today's answer for 0.9.25 (P-370).
def test_report_duplicates_prints_every_address_however_many_pages_they_take(
    run: Hirdir, make: Maker
) -> None:
    first = make.item(hostname="site2-sw-001")
    second = make.item(hostname="site2-sw-002")
    for number in range(1, 6):
        for holder in (first, second):
            make.address(holder, f"192.0.2.{number}")
    said = run("report", "duplicates").output
    assert said == (
        "ADDRESS    NETWORK  HELD_BY       ROLE\n"
        + "".join(
            f"192.0.2.{number}           {name}  management\n"
            for number in range(1, 6)
            for name in ("site2-sw-001", "site2-sw-002")
        )
    )
