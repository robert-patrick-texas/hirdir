"""The upgrade to 0023 (P-389): how a tool is to watch each device, `full` on every item that
is there, and the state that people set in the system of a registration, blank until a report
gives one. Every item and every registration is kept as it was, no event is written, and the
downgrade takes the two columns away."""

from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Connection, Engine, inspect, text
from sqlalchemy.exc import IntegrityError

from hirdir.db import migrate
from hirdir.db.engine import make_engine
from hirdir.db.models import Base

KEPT = {"created_at": "2026-12-01 10:00:00", "updated_at": "2026-12-02 10:00:00", "row_version": 3}
# An item of each status, one of them a part of another, which no tool watches.
ITEMS = (
    {"hid": "i-1", "record_status": "active"},
    {"hid": "i-2", "record_status": "active", "parent_item_hid": "i-1"},
    {"hid": "i-3", "record_status": "draft"},
    {"hid": "i-4", "record_status": "retired"},
)


def _insert(connection: Connection, table: str, **values: Any) -> None:
    given = {**values, **KEPT}
    names, places = ", ".join(given), ", ".join(f":{name}" for name in given)
    connection.execute(
        text(f"INSERT INTO {table} ({names}) VALUES ({places})"),  # noqa: S608 - the names are the test's own
        given,
    )


@pytest.fixture
def url(tmp_path: Path) -> str:
    """The database of 0.9.26, at 0022, with items, a stack and a registration of each."""
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0022")
    active = {"record_status": "active"}
    with make_engine(url).begin() as connection:
        for item in ITEMS:
            _insert(connection, "items", name=item["hid"], quantity=1, expected_online=1, **item)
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
            _insert(connection, "registrations", hid=hid, **registered)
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
