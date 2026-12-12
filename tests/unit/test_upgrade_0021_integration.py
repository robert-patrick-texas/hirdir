"""The rest of the upgrade to 0021: how far hirdir works with each external system and the
short name a bundle knows it by (P-341, P-349), the segments of a circuit (P-347), and the
columns of what is new. No audit event is written, and the downgrade takes it back."""

import json
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from sqlalchemy import Connection, Engine, inspect, text

from hirdir.db import migrate
from hirdir.db.engine import make_engine

KEPT = {"created_at": "2026-01-01", "updated_at": "2026-01-01", "row_version": 3}
# Each system before the upgrade: its HID, name, kind and whether an item is registered
# with it; and what it is after: its short name, its level, what it identifies.
SYSTEMS = (
    ("x-1", "vakr", "monitoring", True, "vakr", "registered", "node"),
    ("x-2", "Config Vault", "config_backup", False, "config-vault", "general", "node"),
    ("x-3", "Config  vault!", "other", False, "config-vault-2", "general", "node"),
    ("x-4", "Cloud (EMEA)", "cloud_service", True, "cloud-emea", "registered", "hardware"),
    ("x-5", "SDN", "sdn_controller", False, "sdn", "general", "hardware"),
    ("x-6", "7", "other", False, "system-7", "general", "node"),
    ("x-7", "設備", "other", False, "system", "general", "node"),
    ("x-8", "n" * 60, "other", False, "n" * 40, "general", "node"),
    ("x-9", "n" * 50, "other", False, "n" * 38 + "-2", "general", "node"),
)


def _insert(connection: Connection, table: str, **values: Any) -> None:
    names = ", ".join(f'"{name}"' for name in values)
    given = ", ".join(f":{name}" for name in values)
    connection.execute(
        text(f"INSERT INTO {table} ({names}) VALUES ({given})"),  # noqa: S608 - the names are the test's own
        values,
    )


@pytest.fixture
def url(tmp_path: Path) -> str:
    """The database of a release before, at 0020, with its systems and a circuit."""
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0020")
    active = {**KEPT, "record_status": "active"}
    with make_engine(url).begin() as connection:
        _insert(connection, "items", hid="i-1", quantity=1, **active)
        for hid, name, kind, registered, *_ in SYSTEMS:
            _insert(
                connection,
                "external_systems",
                hid=hid,
                name=name,
                name_key=name.casefold(),
                kind=kind,
                **active,
            )
            if registered:
                _insert(
                    connection,
                    "registrations",
                    hid=f"r-{hid}",
                    system_hid=hid,
                    item_hid="i-1",
                    status="removed",
                    **KEPT,
                )
        _insert(
            connection,
            "vendors",
            hid="v-1",
            name="Example Local Exchange",
            name_key="example local exchange",
            aliases="[]",
            **KEPT,
        )
        _insert(connection, "regions", hid="g-1", name="East", name_key="east", **active)
        place = {"ship_same_as_address": 1, **active}
        _insert(
            connection, "sites", hid="s-1", name="Site-1", name_key="1", region_hid="g-1", **place
        )
        _insert(
            connection, "locations", hid="l-1", name="Room", name_key="r", site_hid="s-1", **place
        )
        _insert(
            connection,
            "circuits",
            hid="c-1",
            name="Circuit 1",
            name_key="circuit 1",
            a_location_hid="l-1",
            z_note="the carrier's network",
            cost_side="a",
            **active,
        )
        _insert(connection, "circuit_carriers", hid="k-1", **_segment("LEC-1", 1))
    return url


def _segment(circuit_id: str, priority: int) -> dict[str, Any]:
    return {
        "circuit_hid": "c-1",
        "vendor_hid": "v-1",
        "role": "last_mile",
        "priority": priority,
        **KEPT,
        # Both names of the column are given by the tests: the old one before 0021.
        **({"circuit_number": circuit_id, "circuit_number_key": circuit_id.casefold()}),
    }


def _rows(engine: Engine, statement: str) -> list[tuple[Any, ...]]:
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(statement))]


def test_each_system_has_its_short_name_its_level_and_what_it_identifies(url: str) -> None:
    command.upgrade(migrate.alembic_config(url), "0021")
    engine = make_engine(url)
    assert _rows(
        engine,
        "SELECT hid, name, kind, short_name, integration, identifies, row_version"
        " FROM external_systems ORDER BY hid",
    ) == [(hid, name, kind, *after, 3) for hid, name, kind, _, *after in SYSTEMS]
    shows = dict(_rows(engine, "SELECT hid, shows_on FROM external_systems"))
    assert {hid: json.loads(value) for hid, value in shows.items()} == {
        hid: ["items", "device_groups"] if registered else []
        for hid, _, _, registered, *_ in SYSTEMS
    }
    assert _rows(engine, "SELECT count(*) FROM audit_events") == [(0,)]
    assert _rows(engine, "SELECT count(*) FROM external_ids") == [(0,)]


def test_a_carrier_may_have_a_second_segment_and_transit_is_a_role(url: str) -> None:
    command.upgrade(migrate.alembic_config(url), "0021")
    engine = make_engine(url)
    second = _segment("LEC-2", 2)
    second["carrier_circuit_id"] = second.pop("circuit_number")
    second["carrier_circuit_id_key"] = second.pop("circuit_number_key")
    with engine.begin() as connection:
        _insert(connection, "circuit_carriers", hid="k-2", side="z", **second)
    assert _rows(
        engine,
        "SELECT value, label FROM choices WHERE list = 'carrier_role' ORDER BY sort",
    ) == [
        ("local_exchange", "Local exchange carrier"),
        ("cross_connect", "Cross-connect provider"),
        ("last_mile", "Last mile"),
        ("transit", "Transit provider"),
        ("other", "Other"),
    ]
    # Going back keeps the first segment of the carrier, by its old name.
    command.downgrade(migrate.alembic_config(url), "0020")
    assert _rows(engine, "SELECT hid, circuit_number FROM circuit_carriers") == [("k-1", "LEC-1")]


def test_a_role_transit_that_a_site_entered_is_left_as_it_is(url: str) -> None:
    with make_engine(url).begin() as connection:
        _insert(
            connection,
            "choices",
            hid="choice-1",
            list="carrier_role",
            value="Transit",
            value_key="transit",
            label="Our transit",
            sort=7,
            active=False,
            **KEPT,
        )
    command.upgrade(migrate.alembic_config(url), "0021")
    assert _rows(
        make_engine(url), "SELECT value, label, active FROM choices WHERE value_key = 'transit'"
    ) == [("Transit", "Our transit", 0)]


def test_the_downgrade_gives_back_the_schema_there_was(url: str, tmp_path: Path) -> None:
    before = f"sqlite:///{tmp_path / 'before.db'}"
    command.upgrade(migrate.alembic_config(before), "0020")
    command.upgrade(migrate.alembic_config(url), "0021")
    command.downgrade(migrate.alembic_config(url), "0020")

    def schema(one: str) -> dict[str, Any]:
        found = inspect(make_engine(one))
        return {
            table: (
                {column["name"]: str(column["type"]) for column in found.get_columns(table)},
                sorted(str(index["name"]) for index in found.get_indexes(table)),
                sorted(str(key["name"]) for key in found.get_unique_constraints(table)),
            )
            for table in found.get_table_names()
        }

    assert schema(url) == schema(before)
