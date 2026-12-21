"""The upgrade to 0024 (P-393): the platform of a model and of an item, both blank, and the
list `platform` with seven of the names that karvi has built in. Every model and every item is
kept as it was, no event is written, and the downgrade takes the columns and the list away."""

from pathlib import Path

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Connection, inspect, text

from hirdir.db import migrate
from hirdir.db.engine import make_engine
from hirdir.db.models import Base

KEPT = {"created_at": "2026-12-01 10:00:00", "updated_at": "2026-12-02 10:00:00", "row_version": 3}
PLATFORMS = [
    ("cisco_ios", "Cisco IOS and IOS XE", 10),
    ("cisco_nxos", "Cisco NX-OS", 20),
    ("cisco_xr", "Cisco IOS XR", 30),
    ("juniper_junos", "Juniper Junos", 40),
    ("arista_eos", "Arista EOS", 50),
    ("linux", "Linux", 60),
    ("linux_shell", "Linux, through the shell", 70),
]


# What each table held, read in full.
READ = {
    "vendors": "SELECT * FROM vendors ORDER BY hid",
    "catalog_entries": "SELECT * FROM catalog_entries ORDER BY hid",
    "items": "SELECT * FROM items ORDER BY hid",
    "audit_events": "SELECT * FROM audit_events ORDER BY hid",
}


def _held(connection: Connection) -> dict[str, list[tuple[object, ...]]]:
    return {
        table: [tuple(row) for row in connection.execute(text(query))]
        for table, query in READ.items()
    }


@pytest.fixture
def url(tmp_path: Path) -> str:
    """The database of 0.9.29, at 0023, with a vendor, a model and an item of it."""
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0023")
    with make_engine(url).begin() as connection:
        connection.execute(
            text(
                "INSERT INTO vendors (hid, name, name_key, aliases, created_at, updated_at,"
                " row_version) VALUES ('v-1', 'Example Networks', 'example networks', '[]',"
                " :created_at, :updated_at, :row_version)"
            ),
            KEPT,
        )
        connection.execute(
            text(
                "INSERT INTO catalog_entries (hid, vendor_hid, pid, pid_key, kind, review_status,"
                " record_status, created_at, updated_at, row_version) VALUES ('c-1', 'v-1',"
                " 'SW-48', 'sw-48', 'hardware', 'reviewed', 'active',"
                " :created_at, :updated_at, :row_version)"
            ),
            KEPT,
        )
        connection.execute(
            text(
                "INSERT INTO items (hid, catalog_entry_hid, name, quantity, record_status,"
                " created_at, updated_at, row_version) VALUES ('i-1', 'c-1', 'core-a', 1,"
                " 'active', :created_at, :updated_at, :row_version)"
            ),
            KEPT,
        )
    return url


def test_the_upgrade_adds_two_blank_columns_and_the_list(url: str) -> None:
    with make_engine(url).connect() as connection:
        before = _held(connection)
    command.upgrade(migrate.alembic_config(url), "0024")
    engine = make_engine(url)
    with engine.connect() as connection:
        after = _held(connection)
        # Each row is as it was, with a blank platform at its end.
        assert after["vendors"] == before["vendors"]
        assert after["catalog_entries"] == [(*row, None) for row in before["catalog_entries"]]
        assert after["items"] == [(*row, None) for row in before["items"]]
        assert after["audit_events"] == before["audit_events"] == []
        listed = connection.execute(
            text("SELECT value, label, sort FROM choices WHERE list = 'platform' ORDER BY sort")
        ).all()
        assert [tuple(row) for row in listed] == PLATFORMS
        # The models and the migrated schema agree.
        assert compare_metadata(MigrationContext.configure(connection), Base.metadata) == []


def test_the_data_model_names_the_release_that_loads_the_list_and_its_values() -> None:
    """The paragraph on `choices` names the release that loaded each list after the first,
    and with what: `platform`'s are the seven that this upgrade loads, in their order."""
    model = (Path(__file__).resolve().parents[2] / "docs" / "data-model.md").read_text("utf-8")
    paragraph = " ".join(model.split("### `choices` and `settings`", 1)[1].split("\n\n")[1].split())
    names = [f"`{value}`" for value, _, _ in PLATFORMS]
    assert f"`platform` by 0.9.30, with {', '.join(names[:-1])} and {names[-1]}" in paragraph


def test_the_downgrade_takes_the_columns_and_the_list_away(url: str) -> None:
    command.upgrade(migrate.alembic_config(url), "0024")
    command.downgrade(migrate.alembic_config(url), "0023")
    engine = make_engine(url)
    columns = inspect(engine)
    assert "platform" not in {c["name"] for c in columns.get_columns("catalog_entries")}
    assert "platform" not in {c["name"] for c in columns.get_columns("items")}
    with engine.connect() as connection:
        left = connection.execute(text("SELECT count(*) FROM choices WHERE list = 'platform'"))
        assert left.scalar() == 0
