"""The upgrade to 0023 (P-389): how a tool is to watch each device, `full` on every item that
is there, and the state that people set in the system of a registration, blank until a report
gives one. Every item and every registration is kept as it was, no event is written, and the
downgrade takes the two columns away. An import of items that waits is applied as it was
previewed."""

import json
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Connection, Engine, inspect, text
from sqlalchemy.exc import IntegrityError

from hirdir.auth.roles import Role
from hirdir.db import migrate
from hirdir.db.engine import make_engine, make_sessions
from hirdir.db.models import Base
from hirdir.domain import audit
from hirdir.io import imports

KEPT = {"created_at": "2026-12-01 10:00:00", "updated_at": "2026-12-02 10:00:00", "row_version": 3}
# An item of each status, one of them a part of another, which no tool watches.
ITEMS = (
    {"hid": "i-1", "record_status": "active"},
    {"hid": "i-2", "record_status": "active", "parent_item_hid": "i-1"},
    {"hid": "i-3", "record_status": "draft"},
    {"hid": "i-4", "record_status": "retired"},
)


def _insert(connection: Connection, table: str, **values: Any) -> None:
    names = ", ".join(f'"{name}"' for name in values)
    places = ", ".join(f":{name}" for name in values)
    connection.execute(
        text(f"INSERT INTO {table} ({names}) VALUES ({places})"),  # noqa: S608 - the names are the test's own
        {
            name: json.dumps(value) if isinstance(value, dict | list) else value
            for name, value in values.items()
        },
    )


@pytest.fixture
def url(tmp_path: Path) -> str:
    """The database of 0.9.26, at 0022, with items, a stack and a registration of each."""
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0022")
    active = {**KEPT, "record_status": "active"}
    with make_engine(url).begin() as connection:
        for item in ITEMS:
            _insert(connection, "items", name=item["hid"], quantity=1, **KEPT, **item)
        _insert(
            connection,
            "device_groups",
            hid="g-1",
            type="stack",
            name="g-1",
            name_key="g-1",
            **active,
        )
        _insert(
            connection,
            "external_systems",
            hid="x-1",
            name="NetWatch",
            name_key="netwatch",
            kind="monitoring",
            short_name="netwatch",
            integration="registered",
            **active,
        )
        for hid, whose, holder, status in (
            ("r-1", "item_hid", "i-1", "registered"),
            ("r-2", "group_hid", "g-1", "not_reported"),
        ):
            registered = {"system_hid": "x-1", whose: holder, "external_id": hid, "status": status}
            _insert(connection, "registrations", hid=hid, **KEPT, **registered)
    return url


def _held(engine: Engine, *left_out: str) -> dict[str, list[dict[str, Any]]]:
    """Return every row of the tables in the columns they had, and how many events there
    are."""
    with engine.connect() as connection:
        found = {
            table: [
                {name: value for name, value in row.items() if name not in left_out}
                for row in connection.execute(
                    text(f"SELECT * FROM {table} ORDER BY hid")  # noqa: S608 - the test's own
                ).mappings()
            ]
            for table in ("items", "device_groups", "external_systems", "registrations")
        }
        events = connection.execute(text("SELECT count(*) AS events FROM audit_events"))
        return {**found, "audit_events": [dict(row) for row in events.mappings()]}


def test_the_upgrade_gives_every_item_full_and_no_registration_a_state(url: str) -> None:
    before = _held(make_engine(url))
    command.upgrade(migrate.alembic_config(url), "0023")
    engine = make_engine(url)
    assert _held(engine, "watch", "own_admin_state") == before
    assert before["audit_events"] == [{"events": 0}]
    with engine.connect() as connection:
        watched = connection.execute(text("SELECT hid, watch FROM items ORDER BY hid")).all()
        assert [tuple(row) for row in watched] == [(item["hid"], "full") for item in ITEMS]
        states = connection.execute(text("SELECT own_admin_state FROM registrations")).scalars()
        assert list(states) == [None, None]
        assert connection.execute(text("PRAGMA foreign_key_check")).all() == []
        # The models and the migrated schema agree.
        assert compare_metadata(MigrationContext.configure(connection), Base.metadata) == []
    # It is never blank.
    with pytest.raises(IntegrityError), engine.begin() as connection:
        connection.execute(text("UPDATE items SET watch = NULL"))


def test_the_downgrade_drops_the_two_columns_and_an_upgrade_adds_them_again(url: str) -> None:
    before = _held(make_engine(url))
    command.upgrade(migrate.alembic_config(url), "0023")
    with make_engine(url).begin() as connection:
        connection.execute(text("UPDATE items SET watch = 'ping' WHERE hid = 'i-1'"))
        connection.execute(text("UPDATE registrations SET own_admin_state = 'ping'"))
    command.downgrade(migrate.alembic_config(url), "0022")
    engine = make_engine(url)
    assert _held(engine) == before
    for table, name in (("items", "watch"), ("registrations", "own_admin_state")):
        assert name not in {column["name"] for column in inspect(engine).get_columns(table)}

    command.upgrade(migrate.alembic_config(url), "0023")
    engine = make_engine(url)
    assert _held(engine, "watch", "own_admin_state") == before
    with engine.connect() as connection:
        assert set(connection.execute(text("SELECT watch FROM items")).scalars()) == {"full"}


# What 0.9.26 said that a row would do: to make an item in Prod, to make one with a name
# alone, and to rename the one that is there.
ROWS: tuple[dict[str, Any], ...] = (
    {
        "outcome": "create",
        "key": "sw-1",
        "values": {"name": "sw-1", "lifecycle_state": "Prod", "state_reason": "found"},
        "changes": {
            "name": "sw-1",
            "quantity": 1,
            "lifecycle_state": "Prod",
            "disposition": "Production",
            "expected_online": True,
            "state_reason": "found",
            "record_status": "active",
        },
    },
    {
        "outcome": "create",
        "key": "sw-2",
        "values": {"name": "sw-2"},
        "changes": {"name": "sw-2", "quantity": 1, "record_status": "active"},
    },
    {
        "outcome": "update",
        "key": "i-1",
        "record_hid": "i-1",
        "row_version": 3,
        "values": {"hid": "i-1", "comments": "seen"},
        "changes": {"comments": "seen"},
    },
)


def _job(url: str, hid: str, status: str, entity: str = "items") -> None:
    """Store an import of 0.9.26 with the rows of `ROWS`, as it stored one."""
    with make_engine(url).begin() as connection:
        _insert(
            connection,
            "import_jobs",
            hid=hid,
            source="file",
            entity=entity,
            mode="upsert",
            status=status,
            row_count=3,
            rows_previewed=3,
            created=2,
            updated=1,
            unchanged=0,
            rejected=0,
            created_at=KEPT["created_at"],
        )
        for number, row in enumerate(ROWS, start=1):
            changes = [{"field": k, "old": None, "new": v} for k, v in row["changes"].items()]
            said = {**row, "changes": changes, "reasons": [], "notes": []}
            _insert(connection, "import_rows", job_hid=hid, row=number, **said)


def _changes(url: str, hid: str) -> list[list[str]]:
    """What each row of a job says that it changes, by the fields, in their order."""
    with make_engine(url).connect() as connection:
        found = connection.execute(
            text("SELECT changes FROM import_rows WHERE job_hid = :job ORDER BY row"), {"job": hid}
        )
        return [[one["field"] for one in json.loads(changes)] for changes in found.scalars()]


def test_an_import_of_items_that_waits_at_the_upgrade_is_applied_after_it(url: str) -> None:
    _job(url, "j-1", "previewed")
    # What applies it is the newest code, which reads the newest schema.
    migrate.upgrade(url)
    with make_sessions(make_engine(url))() as db:
        imports.begin_apply(db, audit.SYSTEM, "j-1", source="file")
        db.commit()
        assert imports.work_job(db, "j-1", as_role=Role.INVENTORY) == "applied"
    with make_engine(url).connect() as connection:
        outcomes = connection.execute(text("SELECT applied_outcome FROM import_rows ORDER BY row"))
        assert list(outcomes.scalars()) == ["create", "create", "update"]
        made = connection.execute(text("SELECT name, watch FROM items WHERE name LIKE 'sw-%'"))
        assert sorted(tuple(row) for row in made) == [("sw-1", "full"), ("sw-2", "full")]


def test_the_upgrade_adds_the_field_to_the_rows_that_wait_to_make_an_item_alone(url: str) -> None:
    waiting, over = ("previewed", "queued", "applying", "stopped"), ("applied", "failed")
    for status in (*waiting, *over):
        _job(url, status, status)
    _job(url, "owners", "previewed", entity="owners")
    before = _changes(url, "owners")

    command.upgrade(migrate.alembic_config(url), "0023")
    for status in waiting:
        in_prod, named, renamed = _changes(url, status)
        assert in_prod == [
            "name",
            "quantity",
            "lifecycle_state",
            "disposition",
            "expected_online",
            "watch",
            "state_reason",
            "record_status",
        ]
        assert (named, renamed) == (["name", "quantity", "watch", "record_status"], ["comments"])
    # What is done keeps what it showed, and a file of another table has no such field.
    for hid in (*over, "owners"):
        assert _changes(url, hid) == before

    command.downgrade(migrate.alembic_config(url), "0022")
    for hid in (*waiting, *over):
        assert _changes(url, hid) == before
