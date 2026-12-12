"""What 0.9.20 adds is read once for a page, a file or a batch of it, and by an index,
whatever the inventory holds: so that a tool's list, a page of groups and a file that
names models by their other spellings cost what they did before it."""

from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

from sqlalchemy import event
from sqlalchemy.orm import Session

from hirdir.domain import systems
from tests.api.inventory import Maker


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
