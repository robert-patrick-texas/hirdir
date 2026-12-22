"""The command line reads every page of a route by one helper, and says how many jobs
are ahead of one that waits, in words (P-373 (8), P-377 (2))."""

from datetime import UTC, datetime
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from hirdir.cli import client as cli_client
from hirdir.cli import inventory as cli_inventory
from hirdir.db.models import ImportJob
from tests.api import test_pins_cli_imports
from tests.api.inventory import Maker
from tests.api.test_files import Files
from tests.api.test_pins_cli_imports import Hirdir

# The fixture that runs `hirdir` against the test client, pages of two among its answers.
run = test_pins_cli_imports.run

TARGET = cli_client.Target("http://testserver", "a-token")


def test_pages_reads_each_page_until_it_has_the_total(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[dict[str, Any]] = []
    rows = [{"n": number} for number in range(5)]

    def call(target: Any, method: str, path: str, *, params: dict[str, Any]) -> dict[str, Any]:
        asked.append(params)
        start = params.get("offset", 0)
        return {"total": len(rows), "also": "kept", "items": rows[start : start + 2]}

    monkeypatch.setattr(cli_client, "call", call)
    found = cli_client.pages(TARGET, "/somewhere", {"kind": "a"})
    assert found == {"total": 5, "also": "kept", "items": rows}
    assert [one.get("offset") for one in asked] == [None, 2, 4]
    assert all(one["kind"] == "a" and one["limit"] == cli_client.PAGE for one in asked)


def test_pages_stops_at_a_page_that_comes_back_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    pages = iter([{"total": 9, "contracts": [{"n": 1}]}, {"total": 9, "contracts": []}])
    monkeypatch.setattr(cli_client, "call", lambda *_, **__: next(pages))
    found = cli_client.pages(TARGET, "/somewhere", rows="contracts")
    assert found["contracts"] == [{"n": 1}]


def _job(status: str, ahead: int, done: int = 0) -> dict[str, Any]:
    return {
        "status": status,
        "ahead": ahead,
        "rows_previewed": done,
        "rows_done": done,
        "row_count": 120,
    }


HOW_FAR = (
    (_job("previewing", 2), "previewing: waiting, 2 jobs ahead"),
    (_job("previewing", 1), "previewing: waiting, 1 job ahead"),
    (_job("previewing", 0), "previewing: 0 of 120 rows"),
    (_job("previewing", 0, 50), "previewing: 50 of 120 rows"),
    (_job("queued", 3), "queued: waiting to be applied, 3 jobs ahead"),
    (_job("queued", 0), "queued: waiting to be applied"),
    (_job("applying", 0, 50), "applying: 50 of 120 rows"),
    ({**_job("applying", 0), "row_count": 1}, "applying: 0 of 1 row"),
)


@pytest.mark.parametrize(("job", "said"), HOW_FAR)
def test_how_far_says_the_jobs_ahead_in_words(job: dict[str, Any], said: str) -> None:
    assert cli_inventory._how_far(job) == said


def test_imports_show_says_how_many_jobs_are_ahead(
    run: Hirdir, client: TestClient, inventory: dict[str, str], make: Maker, db: Session
) -> None:
    files = Files(client, inventory)
    before = files.preview("items", "hostname\nsite2-sw-01\n")["job"]["hid"]
    job = files.preview("items", "hostname\nsite2-sw-02\n")["job"]["hid"]
    # The background work is stopped, so that it takes up neither job.
    cast(FastAPI, client.app).state.worker.stop()
    for hid, day in ((before, 1), (job, 2)):
        db.execute(
            update(ImportJob)
            .where(ImportJob.hid == hid)
            .values(status="queued", applied_at=datetime(2026, 1, day, tzinfo=UTC))
        )
    db.commit()
    assert make.get(f"/imports/{job}")["ahead"] == 1
    assert "ahead: 1" in run("imports", "show", job).output.splitlines()


def test_contracts_cover_refuses_too_many_items_before_it_reads_them(
    run: Hirdir, make: Maker, monkeypatch: pytest.MonkeyPatch
) -> None:
    """How many items match is asked first, so that one more than the limit is refused.
    Before, the limit was held only between pages, and a last page could pass it."""
    for number in range(3):
        make.item(hostname=f"site2-sw-{number}")
    vendor = make.vendor("Example Networks")
    contract = {"number": "CON-1", "vendor_hid": vendor["hid"], "starts_on": "2026-01-01"}
    make.post("/contracts", {**contract, "ends_on": "2026-12-31"})
    monkeypatch.setattr(cli_inventory, "COVER_AT_ONCE", 2)
    said = run("contracts", "cover", "CON-1", "--filter", "hostname:prefix:site2-sw-", expect=4)
    assert "more than 2 items match: narrow the filter" in said.output
    monkeypatch.setattr(cli_inventory, "COVER_AT_ONCE", 3)
    said = run("contracts", "cover", "CON-1", "--filter", "hostname:prefix:site2-sw-")
    assert "3 items would be covered by CON-1, 2026-01-01 to 2026-12-31" in said.stdout
    # The limit itself is written as the web UI writes a number, here as if 10,001 matched.
    monkeypatch.setattr(cli_inventory, "COVER_AT_ONCE", 10_000)
    real = cli_client.call

    def counted(*asked: Any, **more: Any) -> Any:
        answer = real(*asked, **more)
        return {**answer, "total": 10_001} if more.get("params", {}).get("limit") == 1 else answer

    monkeypatch.setattr(cli_client, "call", counted)
    said = run("contracts", "cover", "CON-1", "--filter", "hostname:prefix:site2-sw-", expect=4)
    assert "more than 10,000 items match: narrow the filter" in said.output
