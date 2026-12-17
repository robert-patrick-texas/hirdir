"""What a job's answer works out when it is read (P-373 (8)).

Pins today's answer for 0.9.25 (P-370), so that the lane that names the shape of a job's
answer sees at once if one of the fields that `api/shapes.py` `job_out` works out moves
(`_WORKED_OUT`): `system`, `not_reported_held`, `not_reported_first`,
`unmatched_first` and `ahead`, for a job in each state. The job is a `complete` file of
items read from a system, in the mode `update`: its first row finds an item, its second
gives the identifier of a stack, and a second item registered with the system is named
by no row. Another job, asked for before it, waits for the background work while it does.
"""

from datetime import UTC, datetime
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from hirdir.db.models import ImportJob
from tests.api.inventory import Maker
from tests.api.test_files import Files

SYSTEM = "Example Monitor"
NOTE = (
    "the device group site2-core is registered with the system under this: what the system "
    "reports of it goes in a file of device groups"
)
UNMATCHED = [{"row": 2, "key": "mon-core", "note": NOTE}]
# For a job in each state: its status, what it holds beside what its preview counted, the
# status of the job asked for before it, and the fields worked out.
NONE_HELD = {"not_reported_held": None, "not_reported_first": []}
CASES: dict[str, tuple[str, dict[str, Any], str, dict[str, Any]]] = {
    "previewing": (
        "previewing",
        {"rows_previewed": 0, "updated": 0, "unmatched": 0, "not_reported": 0},
        "queued",
        {**NONE_HELD, "unmatched_first": [], "ahead": 1},
    ),
    "previewed": (
        "previewed",
        {},
        "queued",
        {
            "not_reported_held": None,
            "not_reported_first": [{"hid": "{site2-sw-02}", "label": "site2-sw-02"}],
            "unmatched_first": UNMATCHED,
            "ahead": 0,
        },
    ),
    "previewed, a row rejected": (
        "previewed",
        {"rejected": 1},
        "queued",
        {
            "not_reported_held": "rejected",
            "not_reported_first": [],
            "unmatched_first": UNMATCHED,
            "ahead": 0,
        },
    ),
    "previewed, no row found": (
        "previewed",
        {"updated": 0, "not_reported": 0},
        "queued",
        {
            "not_reported_held": "none_found",
            "not_reported_first": [],
            "unmatched_first": UNMATCHED,
            "ahead": 0,
        },
    ),
    "queued": ("queued", {}, "queued", {**NONE_HELD, "unmatched_first": UNMATCHED, "ahead": 1}),
    "applying": (
        "applying",
        {"rows_done": 1, "applied": 1},
        "queued",
        {**NONE_HELD, "unmatched_first": UNMATCHED, "ahead": 0},
    ),
    "applied": (
        "applied",
        {"rows_done": 2, "applied": 1},
        "applied",
        {**NONE_HELD, "unmatched_first": UNMATCHED, "ahead": 0},
    ),
    "applied, a row stale": (
        "applied",
        {"rows_done": 2, "applied": 0, "stale": 1},
        "applied",
        {
            "not_reported_held": "stale",
            "not_reported_first": [],
            "unmatched_first": UNMATCHED,
            "ahead": 0,
        },
    ),
    "applied, a rejected row left out": (
        "applied",
        {"rows_done": 3, "applied": 1, "rejected": 1, "skip_rejected": True, "row_count": 3},
        "applied",
        {
            "not_reported_held": "skipped",
            "not_reported_first": [],
            "unmatched_first": UNMATCHED,
            "ahead": 0,
        },
    ),
    "applied, a row refused": (
        "applied",
        {"rows_done": 2, "applied": 0},
        "applied",
        {
            "not_reported_held": "rejected",
            "not_reported_first": [],
            "unmatched_first": UNMATCHED,
            "ahead": 0,
        },
    ),
    "stopped": (
        "stopped",
        {"rows_done": 1, "applied": 1, "failure": "the server stopped"},
        "applied",
        {**NONE_HELD, "unmatched_first": UNMATCHED, "ahead": 0},
    ),
    "failed": (
        "failed",
        {"failure": "an error nobody foresaw"},
        "applied",
        {**NONE_HELD, "unmatched_first": UNMATCHED, "ahead": 0},
    ),
}


@pytest.fixture
def jobs(client: TestClient, inventory: dict[str, str], make: Maker) -> dict[str, Any]:
    entry = make.entry(make.vendor("Example Networks"), "SW-48")
    system = make.post(
        "/external-systems", {"name": SYSTEM, "kind": "monitoring", "integration": "registered"}
    )
    found = make.item(catalog_entry_hid=entry["hid"], hostname="site2-sw-01")
    left = make.item(catalog_entry_hid=entry["hid"], hostname="site2-sw-02")
    stack = make.group("site2-core", "stack")
    for record, key in ((found, "mon-1"), (left, "mon-2"), (stack, "mon-core")):
        holder = "group_hid" if record is stack else "item_hid"
        make.post(
            "/registrations",
            {"system_hid": system["hid"], holder: record["hid"], "external_id": key},
        )
    files = Files(client, inventory)
    before = files.preview("items", "hostname\nsite2-sw-09\n", mode="create")["job"]
    job = files.preview(
        "items",
        "external_id,description\nmon-1,changed\nmon-core,changed\n",
        mode="update",
        system=SYSTEM,
        complete="true",
    )["job"]
    # The background work is stopped, so that it takes up no job that a test puts in a
    # state of its own: it looks for work every few seconds, and would apply one queued.
    cast(FastAPI, client.app).state.worker.stop()
    return {"before": before["hid"], "job": job["hid"], "left": left["hid"], "system": system}


def _set(db: Session, hid: str, **fields: Any) -> None:
    db.execute(update(ImportJob).where(ImportJob.hid == hid).values(**fields))
    db.commit()


# Pins today's answer for 0.9.25 (P-370).
@pytest.mark.parametrize("case", list(CASES))
def test_a_job_answer_works_out_its_fields_in_each_state(
    db: Session, make: Maker, jobs: dict[str, Any], case: str
) -> None:
    state, held, before, wanted = CASES[case]
    # An apply waits its turn by when it was asked for: the one before first.
    _set(db, jobs["before"], status=before, applied_at=datetime(2026, 1, 1, tzinfo=UTC))
    _set(db, jobs["job"], status=state, applied_at=datetime(2026, 1, 2, tzinfo=UTC), **held)
    answer = make.get(f"/imports/{jobs['job']}")
    worked = {name: answer[name] for name in wanted}
    for one in worked["not_reported_first"]:
        one["hid"] = "{site2-sw-02}" if one["hid"] == jobs["left"] else one["hid"]
    assert worked == wanted
    system = jobs["system"]
    assert answer["system"] == {
        "hid": system["hid"],
        "name": SYSTEM,
        "short_name": "example-monitor",
        "kind": "monitoring",
        "identifies": "node",
        "integration": "registered",
    }
