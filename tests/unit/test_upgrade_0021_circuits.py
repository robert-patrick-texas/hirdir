"""The circuits of the upgrade to 0021 (P-340): the ID a carrier gives a circuit is
`carrier_circuit_id` in both tables, with its key, its index and its uniqueness, and no
ID changes; and an import that waited through the upgrade, stored with the old names, is
applied after it."""

import json
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from sqlalchemy import Connection, inspect, text
from sqlalchemy.exc import IntegrityError

from hirdir.auth.roles import Role
from hirdir.db import migrate
from hirdir.db.engine import make_engine, make_sessions
from hirdir.domain import audit
from hirdir.io import imports

KEPT = {"created_at": "2026-01-01", "updated_at": "2026-01-01", "row_version": 3}
ROOM = "Americas > Site-2 > Room 102"
# Each circuit before the upgrade: its HID, its primary carrier, and the ID that carrier
# gives it with the key of it.
CIRCUITS = (
    ("c-1", "v-1", "EXT/10001/000", "ext/10001/000"),
    ("c-2", "v-1", "EXT/10002/000", "ext/10002/000"),
    ("c-3", "v-1", None, None),
    ("c-4", None, None, None),
)
# Each other carrier of a circuit: its HID, the circuit, the vendor, the ID and its key.
CARRIERS = (
    ("k-1", "c-1", "v-2", "LEC-0001", "lec-0001"),
    ("k-2", "c-2", "v-2", None, None),
)
# The old name and the old key in each of the two tables, and the entity of its file.
OLD = {
    "circuits": ("carrier_circuit_number", "carrier_number_key"),
    "circuit_carriers": ("circuit_number", "circuit_number_key"),
}
NEW = ("carrier_circuit_id", "carrier_circuit_id_key")
# The column of the carrier in each, with which its ID is unique.
VENDOR = {"circuits": "carrier_hid", "circuit_carriers": "vendor_hid"}
# What both tables hold before the upgrade, after it, and after the downgrade.
HELD = {
    "circuits": [(*circuit, 3) for circuit in CIRCUITS],
    "circuit_carriers": [(hid, *rest, 3) for hid, _, *rest in CARRIERS],
}


def _insert(connection: Connection, table: str, **values: Any) -> None:
    names = ", ".join(f'"{name}"' for name in values)
    given = ", ".join(f":{name}" for name in values)
    connection.execute(
        text(f"INSERT INTO {table} ({names}) VALUES ({given})"),  # noqa: S608 - the names are the test's own
        {
            name: json.dumps(value) if isinstance(value, dict | list) else value
            for name, value in values.items()
        },
    )


def _before(tmp_path: Path) -> str:
    """Return the database of a release before, at 0020, with its circuits."""
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0020")
    engine = make_engine(url)
    active = {**KEPT, "record_status": "active"}
    with engine.begin() as connection:
        _insert(connection, "regions", hid="r-1", name="Americas", name_key="americas", **active)
        place = {"ship_same_as_address": 1, **active}
        _insert(
            connection,
            "sites",
            hid="s-1",
            name="Site-2",
            name_key="site-2",
            region_hid="r-1",
            **place,
        )
        _insert(
            connection,
            "locations",
            hid="l-1",
            name="Room 102",
            name_key="room 102",
            site_hid="s-1",
            **place,
        )
        for hid, name in (("v-1", "Example Telecom"), ("v-2", "Example Local Exchange")):
            _insert(
                connection,
                "vendors",
                hid=hid,
                name=name,
                name_key=name.casefold(),
                aliases=[],
                **KEPT,
            )
        for hid, vendor, number, key in CIRCUITS:
            _insert(
                connection,
                "circuits",
                hid=hid,
                name=f"Circuit {hid}",
                name_key=f"circuit {hid}",
                enterprise_circuit_id=f"EC-{hid}",
                enterprise_circuit_id_key=f"ec-{hid}",
                a_location_hid="l-1",
                z_note="carrier network",
                cost_side="a",
                carrier_hid=vendor,
                carrier_circuit_number=number,
                carrier_number_key=key,
                **active,
            )
        for hid, circuit, vendor, number, key in CARRIERS:
            _insert(
                connection,
                "circuit_carriers",
                hid=hid,
                circuit_hid=circuit,
                vendor_hid=vendor,
                role="local_exchange",
                circuit_number=number,
                circuit_number_key=key,
                priority=1,
                **KEPT,
            )
    engine.dispose()
    return url


def _held(connection: Connection, names: dict[str, tuple[str, str]]) -> dict[str, list[Any]]:
    """Return the IDs and their keys in both tables, under the names they have there."""
    return {
        table: [
            tuple(row)
            for row in connection.execute(
                text(
                    f"SELECT hid, {vendor}, {', '.join(names[table])}, row_version"  # noqa: S608 - the names are the test's own
                    f" FROM {table} ORDER BY hid"
                )
            )
        ]
        for table, vendor in VENDOR.items()
    }


def _shape(connection: Connection, table: str) -> tuple[set[str], dict[str, Any], dict[str, Any]]:
    """Return the columns of a table, its indexes and its unique constraints."""
    seen = inspect(connection)
    return (
        {column["name"] for column in seen.get_columns(table)},
        {str(index["name"]): index["column_names"] for index in seen.get_indexes(table)},
        {str(one["name"]): one["column_names"] for one in seen.get_unique_constraints(table)},
    )


def test_the_upgrade_to_0021_keeps_every_carriers_id_and_its_uniqueness(tmp_path: Path) -> None:
    url = _before(tmp_path)
    with make_engine(url).connect() as connection:
        before = {table: _shape(connection, table) for table in OLD}
        checks = len(inspect(connection).get_check_constraints("circuits"))

    command.upgrade(migrate.alembic_config(url), "0021")
    engine = make_engine(url)
    with engine.connect() as connection:
        assert _held(connection, dict.fromkeys(OLD, NEW)) == HELD
        for table, constraint in (
            ("circuits", "circuits_carrier_number"),
            ("circuit_carriers", "circuit_carriers_number"),
        ):
            columns, indexes, unique = _shape(connection, table)
            assert not columns & set(OLD[table])
            assert set(NEW) <= columns
            assert f"ix_{table}_{OLD[table][1]}" not in indexes
            assert indexes[f"ix_{table}_carrier_circuit_id_key"] == ["carrier_circuit_id_key"]
            assert unique[constraint] == [VENDOR[table], "carrier_circuit_id_key"]
        assert len(inspect(connection).get_check_constraints("circuits")) == checks
        # Nothing of theirs changed, so no event is written of them.
        written = connection.execute(
            text(
                "SELECT count(*) FROM audit_events"
                " WHERE record_type IN ('circuit', 'circuit_carrier')"
            )
        ).scalar()
        assert written == 0
    # An ID is one circuit's with its carrier still, in each of the two tables.
    for table, hid in (("circuits", "c-3"), ("circuit_carriers", "k-2")):
        key = "ext/10001/000" if table == "circuits" else "lec-0001"
        with pytest.raises(IntegrityError, match="UNIQUE"), engine.begin() as connection:
            connection.execute(
                text(f"UPDATE {table} SET carrier_circuit_id_key = :key WHERE hid = :hid"),  # noqa: S608 - the names are the test's own
                {"key": key, "hid": hid},
            )
    engine.dispose()

    command.downgrade(migrate.alembic_config(url), "0020")
    with make_engine(url).connect() as connection:
        assert {table: _shape(connection, table) for table in OLD} == before
        assert _held(connection, OLD) == HELD


def test_the_downgrade_leaves_the_carriers_that_the_release_before_takes(tmp_path: Path) -> None:
    url = _before(tmp_path)
    command.upgrade(migrate.alembic_config(url), "0021")
    engine = make_engine(url)
    with engine.begin() as connection:
        for hid, circuit, vendor, side, priority in (
            # The primary carrier's own segment, which 0.9.19 names on the circuit alone.
            ("k-3", "c-1", "v-1", "a", 1),
            # A second of the other carrier; and one of a circuit with no primary carrier.
            ("k-4", "c-1", "v-2", "z", 2),
            ("k-5", "c-4", "v-1", "z", 1),
        ):
            _insert(
                connection,
                "circuit_carriers",
                hid=hid,
                circuit_hid=circuit,
                vendor_hid=vendor,
                role="local_exchange",
                side=side,
                priority=priority,
                **KEPT,
            )
    engine.dispose()

    command.downgrade(migrate.alembic_config(url), "0020")

    with make_engine(url).connect() as connection:
        left = connection.execute(text("SELECT hid FROM circuit_carriers ORDER BY hid")).scalars()
        assert list(left) == ["k-1", "k-2", "k-5"]


def _job(
    connection: Connection, hid: str, entity: str, status: str, rows: list[dict[str, Any]]
) -> None:
    """Store an import as a release before did: a row to a dictionary of what it holds."""
    outcomes = [row["outcome"] for row in rows]
    _insert(
        connection,
        "import_jobs",
        hid=hid,
        source="file",
        entity=entity,
        mode="upsert",
        status=status,
        row_count=len(rows),
        created=outcomes.count("create"),
        updated=outcomes.count("update"),
        unchanged=outcomes.count("unchanged"),
        rejected=outcomes.count("rejected"),
        rows_previewed=len(rows),
        created_at="2026-01-01",
    )
    for number, row in enumerate(rows, start=1):
        _insert(
            connection,
            "import_rows",
            job_hid=hid,
            row=number,
            **{"key": "", "changes": [], "reasons": [], "notes": [], "applied_reasons": [], **row},
        )


def _new(**values: Any) -> list[dict[str, Any]]:
    """Return what a row that makes a record changes: every value from none."""
    return [{"field": field, "old": None, "new": value} for field, value in values.items()]


def _rows(connection: Connection, job: str) -> list[dict[str, Any]]:
    """Return what the rows of an import hold of their fields, as they are stored."""
    names = ("values", "changes", "reasons", "applied_reasons")
    listed = ", ".join(f'"{name}"' for name in names)
    return [
        dict(zip(names, (json.loads(part) for part in row), strict=True))
        for row in connection.execute(
            text(f"SELECT {listed} FROM import_rows WHERE job_hid = :job ORDER BY row"),  # noqa: S608 - the names are the test's own
            {"job": job},
        )
    ]


def test_an_import_that_waits_at_the_upgrade_to_0021_is_applied_after_it(tmp_path: Path) -> None:
    url = _before(tmp_path)
    engine = make_engine(url)
    changed, made = "EXT/20001/000", "EXT/20002/000"
    side = {"a_location": ROOM, "z_note": "carrier network"}
    circuits = [
        {
            "outcome": "update",
            "record_hid": "c-1",
            "row_version": 3,
            "key": "EC-c-1",
            "values": {"enterprise_circuit_id": "EC-c-1", "carrier_circuit_number": changed},
            "changes": [
                {"field": "carrier_circuit_number", "old": "EXT/10001/000", "new": changed}
            ],
        },
        {
            "outcome": "create",
            "key": "EC-0009",
            "values": {
                "name": "Site-2 uplink",
                "enterprise_circuit_id": "EC-0009",
                **side,
                "carrier": "Example Telecom",
                "carrier_circuit_number": made,
            },
            "changes": _new(
                name="Site-2 uplink",
                enterprise_circuit_id="EC-0009",
                **side,
                cost_side="a",
                carrier="Example Telecom",
                carrier_circuit_number=made,
                production=True,
                record_status="active",
            ),
        },
        {
            "outcome": "rejected",
            "key": "Nobody's",
            "values": {"name": "Nobody's", **side, "carrier_circuit_number": "N-1"},
            "reasons": [
                {
                    "field": "carrier_circuit_number",
                    "message": "the number a carrier gives needs carrier_hid",
                }
            ],
        },
    ]
    carriers = [
        {
            "outcome": "update",
            "record_hid": "k-2",
            "row_version": 3,
            "key": "EC-c-2 Example Local Exchange",
            "values": {
                "circuit": "EC-c-2",
                "vendor": "Example Local Exchange",
                "role": "local_exchange",
                "circuit_number": "LEC-0002",
            },
            "changes": [{"field": "circuit_number", "old": None, "new": "LEC-0002"}],
        },
        {
            "outcome": "create",
            "key": "EC-c-3 Example Local Exchange",
            "values": {
                "circuit": "EC-c-3",
                "vendor": "Example Local Exchange",
                "role": "last_mile",
                "circuit_number": "LEC-0003",
            },
            "changes": _new(
                circuit="EC-c-3",
                vendor="Example Local Exchange",
                role="last_mile",
                circuit_number="LEC-0003",
                priority=1,
            ),
        },
        # A row that gave a carrier another ID means another segment now (P-347): it would
        # no longer do what was previewed, and is left out.
        {
            "outcome": "update",
            "record_hid": "k-1",
            "row_version": 3,
            "key": "EC-c-1 Example Local Exchange",
            "values": {
                "circuit": "EC-c-1",
                "vendor": "Example Local Exchange",
                "role": "local_exchange",
                "circuit_number": "LEC-0004",
            },
            "changes": [{"field": "circuit_number", "old": "LEC-0001", "new": "LEC-0004"}],
        },
    ]
    with engine.begin() as connection:
        _job(connection, "j-1", "circuits", "previewed", circuits)
        _job(connection, "j-2", "circuit_carriers", "previewed", carriers)
    engine.dispose()

    # What applies it is the newest code, which reads the newest schema.
    migrate.upgrade(url)
    engine = make_engine(url)
    with make_sessions(engine)() as db:
        for job in ("j-1", "j-2"):
            imports.begin_apply(db, audit.SYSTEM, job, source="file", skip_rejected=True)
            db.commit()
            assert imports.work_job(db, job, as_role=Role.INVENTORY) == "applied"
    with engine.connect() as connection:
        outcomes = connection.execute(
            text("SELECT applied_outcome FROM import_rows ORDER BY job_hid, row")
        ).scalars()
        assert list(outcomes) == ["update", "create", "rejected", "update", "create", "stale"]
        held = connection.execute(
            text("SELECT carrier_circuit_id FROM circuits ORDER BY enterprise_circuit_id")
        ).scalars()
        assert list(held) == [made, changed, "EXT/10002/000", None, None]
        others = connection.execute(
            text("SELECT carrier_circuit_id FROM circuit_carriers ORDER BY circuit_hid")
        ).scalars()
        assert list(others) == ["LEC-0001", "LEC-0002", "LEC-0003"]
        refused = connection.execute(
            text("SELECT applied_reasons FROM import_rows WHERE applied_outcome = 'rejected'")
        ).scalar_one()
        assert [reason["field"] for reason in json.loads(refused)] == ["carrier_circuit_id"]


def test_the_upgrade_to_0021_renames_the_columns_of_the_imports_that_wait_alone(
    tmp_path: Path,
) -> None:
    url = _before(tmp_path)
    engine = make_engine(url)

    def named(name: str) -> list[dict[str, Any]]:
        return [
            {
                "values": {"circuit": "EC-c-1", name: "B 1", "notes": name},
                "changes": [
                    {"field": name, "old": None, "new": "B 1", "as_in_file": "b1"},
                    {"field": "notes", "old": None, "new": name},
                ],
                "reasons": [{"field": name, "message": "refused"}],
                "applied_reasons": [{"field": name, "message": "refused"}],
            }
        ]

    waiting = ("previewing", "previewed", "queued", "applying", "stopped")
    over = ("applied", "failed")
    with engine.begin() as connection:
        for entity, (name, _) in OLD.items():
            for status in (*waiting, *over):
                rows = [{"outcome": "update", **row} for row in named(name)]
                _job(connection, f"{entity} {status}", entity, status, rows)
        # A file of another entity has no such column, whatever its rows hold.
        _job(
            connection,
            "contracts",
            "contracts",
            "previewed",
            [{"outcome": "update", "values": {"number": "circuit_number"}}],
        )
    engine.dispose()

    command.upgrade(migrate.alembic_config(url), "0021")
    with make_engine(url).connect() as connection:
        for entity, (name, _) in OLD.items():
            for status in waiting:
                renamed = named("carrier_circuit_id")
                # The name of a field is renamed, and never a value that reads the same.
                renamed[0]["values"]["notes"] = renamed[0]["changes"][1]["new"] = name
                assert _rows(connection, f"{entity} {status}") == renamed, (entity, status)
            for status in over:
                assert _rows(connection, f"{entity} {status}") == named(name), (entity, status)
        assert _rows(connection, "contracts")[0]["values"] == {"number": "circuit_number"}

    command.downgrade(migrate.alembic_config(url), "0020")
    with make_engine(url).connect() as connection:
        for entity, (name, _) in OLD.items():
            for status in (*waiting, *over):
                assert _rows(connection, f"{entity} {status}") == named(name), (entity, status)
