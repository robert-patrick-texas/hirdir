"""What 0.9.20 adds is read once for a page, a file or a batch of it, and by an index,
whatever the inventory holds: so that a tool's list, a page of groups and a file that
names models by their other spellings cost what they did before it."""

from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event, select
from sqlalchemy.orm import Session

from hirdir.api import shapes
from hirdir.db.models import DeviceGroup
from hirdir.domain import audit, catalog, held, systems
from hirdir.domain.errors import Conflict
from hirdir.io import entities
from tests.api.inventory import Maker
from tests.api.test_files import Files, counts


@contextmanager
def sent(db: Session) -> Generator[list[tuple[str, Any]]]:
    """Note each statement the session sends, with its parameters, while the block runs."""
    statements: list[tuple[str, Any]] = []

    def note(_connection: Any, _cursor: Any, sql: str, parameters: Any, *_: Any) -> None:
        statements.append((sql, parameters))

    event.listen(db.get_bind(), "before_cursor_execute", note)
    try:
        yield statements
    finally:
        event.remove(db.get_bind(), "before_cursor_execute", note)


def test_what_a_tool_reports_is_found_by_the_index_of_its_identifiers(
    make: Maker, db: Session
) -> None:
    item = make.item(name="site2-sw-01")
    system = make.post("/external-systems", {"name": "watch", "integration": "registered"})
    make.post(
        "/registrations",
        {"system_hid": system["hid"], "item_hid": item["hid"], "external_id": "node-1"},
    )
    with sent(db) as statements:
        (found,) = systems.registered_as(db, system["hid"], "item_hid", "node-1")
    assert found.item_hid == item["hid"]
    ((sql, parameters),) = [one for one in statements if "FROM registrations" in one[0]]
    plan = db.connection().exec_driver_sql(f"EXPLAIN QUERY PLAN {sql}", parameters).all()
    assert "registrations_external_id (system_hid=? AND external_id=?)" in plan[0][3]


@pytest.fixture
def watched(make: Maker) -> dict[str, Any]:
    """A stack that a tool sees, with one member that is another than the record's, and
    that its system reports no more."""
    model = make.entry(make.vendor("Cisco"), "C9300-48P")
    switches = [
        make.item(catalog_entry_hid=model["hid"], serial_number=f"FOC000{number}")
        for number in (1, 2)
    ]
    stack = make.stack("site2-stack-01", switches)
    system = make.post("/external-systems", {"name": "watch", "integration": "registered"})
    make.post(
        "/registrations",
        {"system_hid": system["hid"], "group_hid": stack["hid"], "status": "not_reported"},
    )
    seen = [{"position": 1, "serial_number": "FOC0001"}, {"position": 2, "serial_number": "FOC9"}]
    return make.patch(
        f"/device-groups/{stack['hid']}", {"row_version": 1, "observed_members": seen}
    )


def test_a_page_of_groups_reads_its_registrations_and_what_differs_of_each_once(
    watched: dict[str, Any], db: Session
) -> None:
    found = list(db.scalars(select(DeviceGroup)))
    with sent(db) as statements:
        (shown,) = shapes.groups_out(db, found)
    assert [reason.reason for reason in shown.review] == ["not_reported", "members_differ"]
    read = [sql for sql, _ in statements]
    assert sum("FROM registrations" in sql for sql in read) == 1
    # The models of the members, which only what differs of them asks for.
    assert sum("FROM catalog_entries JOIN vendors" in sql for sql in read) == 1


def test_a_group_read_as_a_row_compares_it_reads_as_it_is_in_what_a_row_sets(
    watched: dict[str, Any], db: Session
) -> None:
    which = entities.DeviceGroups()
    found = list(db.scalars(select(DeviceGroup)))
    (whole,) = which.read(db, found)
    (compared,) = which.read(db, found, compared=True)
    assert whole["review"] == ["not_reported", "members_differ"]
    worked_out = {"serial_number", "members", "health", "review"}
    assert set(whole) - set(compared) == worked_out
    assert not worked_out & {column.name for column in which.settable}
    assert {name: whole[name] for name in compared} == compared


# The statement that looks a spelling up among the aliases of the models, and no other.
AMONG_ALIASES = "json_each(catalog_entries.pid_aliases)"


def test_the_spellings_of_a_new_model_are_looked_for_among_the_others_in_one_statement(
    make: Maker, db: Session
) -> None:
    cisco = make.vendor("Cisco")
    make.entry(cisco, "C9300-48P", pid_aliases=["WS-C9300-48P"])
    given = {"vendor_hid": cisco["hid"], "pid": "C9300-24P"}
    with sent(db) as statements:
        catalog.create_entry(db, audit.SYSTEM, {**given, "pid_aliases": ["C24-A", "C24-B", "C24"]})
    # One for its PID, and one for the aliases, however many they are.
    assert sum(AMONG_ALIASES in sql for sql, _ in statements) == 2
    # And the one that another model has is refused by its name, whatever stands before it.
    with pytest.raises(Conflict) as refused:
        catalog.create_entry(
            db,
            audit.SYSTEM,
            {**given, "pid": "C9300-24T", "pid_aliases": ["C24T", "ws-c9300-48p", "c24-a"]},
        )
    assert refused.value.fields["pid_aliases"].startswith(
        "ws-c9300-48p is an alias of Cisco C9300-48P"
    )


def test_a_file_of_items_reads_the_other_spellings_of_the_models_once_for_a_batch(
    make: Maker, db: Session
) -> None:
    cisco = make.vendor("Cisco")
    model = make.entry(cisco, "C9300-48P", pid_aliases=["WS-C9300-48P"])
    with held.holding(db) as holding:
        with sent(db) as statements:
            for number in range(20):
                assert catalog.models_named(db, f"NOBODY-{number}", cisco["hid"]) == []
        assert sum(AMONG_ALIASES in sql for sql, _ in statements) == 1
        assert [one.hid for one in catalog.models_named(db, "ws-c9300-48p")] == [model["hid"]]
        # Another request gives the model an alias: the next batch finds the model by it.
        db.rollback()
        make.patch(
            f"/catalog-entries/{model['hid']}", {"row_version": 1, "pid_aliases": ["NOBODY-7"]}
        )
        holding.drop()
        assert [one.hid for one in catalog.models_named(db, "nobody-7")] == [model["hid"]]
        assert catalog.models_named(db, "ws-c9300-48p") == []


def test_a_file_of_items_reads_each_list_once(
    client: TestClient, inventory: dict[str, str], make: Maker
) -> None:
    """The platforms and the conditions are looked up once for the file, and not once for
    each of its rows, as those of a file of models are (P-397)."""
    make.entry(make.vendor("Cisco"), "C9300-48P")
    read: list[str] = []

    def note(_connection: Any, _cursor: Any, sql: str, *_: Any) -> None:
        if "FROM choices" in sql:
            read.append(sql)

    files = Files(client, inventory)
    values = [("cisco_ios", "good"), ("CISCO_IOS", "untested"), ("cisco_nxos", "Good")]
    text = "vendor,pid,serial_number,platform,condition\n" + "".join(
        f"Cisco,C9300-48P,FCW0000X00{row},{platform},{condition}\n"
        for row, (platform, condition) in enumerate(values)
    )
    event.listen(Engine, "before_cursor_execute", note)
    try:
        preview = files.preview("items", text)
    finally:
        event.remove(Engine, "before_cursor_execute", note)
    assert counts(preview["job"]) == (3, 0, 0, 0), preview["rows"]
    assert len(read) == 2, read
    # A value that no list has is refused in each row that gives it, with those it may be.
    wrong = files.preview("items", text.replace("cisco_nxos", "cisco_os"))
    assert counts(wrong["job"]) == (2, 0, 0, 1)
    (reason,) = wrong["rows"][2]["reasons"]
    assert reason["field"] == "platform"
    assert reason["message"].startswith("one of cisco_ios, cisco_nxos, ")
