"""How a text names a model: by its PID first, and then by another spelling of it (P-337)."""

from pathlib import Path
from typing import Any, cast

import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from hirdir.db import migrate
from hirdir.db.engine import make_engine, make_sessions
from hirdir.domain import audit, catalog
from hirdir.domain.errors import Conflict


@pytest.fixture
def db(tmp_path: Path) -> Session:
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    migrate.upgrade(url)
    return make_sessions(make_engine(url))()


def test_the_pid_is_tried_before_an_alias_and_without_regard_to_case(db: Session) -> None:
    context = audit.SYSTEM
    one, other = (
        catalog.create_vendor(db, context, {"name": name}) for name in ("Vendor A", "Vendor B")
    )
    entries = {
        (vendor.name, pid): catalog.create_entry(
            db, context, {"vendor_hid": vendor.hid, "pid": pid}
        )
        for vendor, pid in ((one, "SW-48P"), (one, "SW-48P-A"), (other, "RTR-1"))
    }
    entries["Vendor A", "SW-48P"].pid_aliases = ["SW-48P-E", "MAß-1"]
    entries["Vendor B", "RTR-1"].pid_aliases = ["sw-48p-a", "RTR-1-K9"]
    db.flush()

    def named(text: str, vendor_hid: str | None = None) -> list[str]:
        return [entry.pid for entry in catalog.models_named(db, text, vendor_hid)]

    assert named("sw-48p") == ["SW-48P"]
    assert named(" SW-48P-e ") == ["SW-48P"]
    # The model that has it as its PID, and not the one that has it as an alias.
    assert named("SW-48P-A") == ["SW-48P-A"]
    assert named("SW-48P-A", other.hid) == ["RTR-1"]
    assert named("rtr-1-k9") == ["RTR-1"]
    assert named("rtr-1-k9", one.hid) == []
    assert named("SW-48") == []
    # A letter that lower case leaves as it is, and that is compared as two.
    assert named("MAß-1") == named("mass-1") == named("MASS-1") == ["SW-48P"]
    # So no other model of the vendor takes it, however it is written.
    for taken in ({"pid": "Maß-1"}, {"pid": "X-1", "pid_aliases": ["MASS-1"]}):
        with pytest.raises(Conflict):
            catalog.create_entry(db, context, {"vendor_hid": one.hid, **taken})


def test_an_alias_is_found_whatever_letters_it_is_written_with(db: Session) -> None:
    # A list is looked at whole before it is taken apart: one with a letter that JSON
    # writes as an escape, or a mark that it puts a stroke before, is never passed over.
    kelvin = chr(0x212A)  # A sign whose lower case is the letter k.
    vendor = catalog.create_vendor(db, audit.SYSTEM, {"name": "Vendor A"})
    aliases = ["GRÖSSE-1", "SW\\48/P", 'SW"48', f"{kelvin}-1", "100%_A", "SW\t48"]
    entry = catalog.create_entry(db, audit.SYSTEM, {"vendor_hid": vendor.hid, "pid": "SW-48P"})
    # Stored as before 0.9.27, which took a tab in an alias (P-390).
    entry.pid_aliases = aliases
    db.flush()
    for alias in (*aliases, "grÖsse-1", "k-1", "sw\\48/p", "100%_a"):
        assert catalog.models_named(db, alias) == [entry], alias
    for other in ("GROSSE-1", "SW48", "100-_A", "\\u212a-1"):
        assert catalog.models_named(db, other) == [], other


def test_a_vendor_is_sought_among_the_aliases_as_its_name_was_given(db: Session) -> None:
    """The database folds the name sought as it folds each alias, so that on PostgreSQL,
    whose lower() leaves a ß as it is, an alias is found by the very text it holds. Before,
    the name went as the key that records.key works out, "strasse works", and an alias
    "Straße Works" was not found there by itself (P-378)."""
    asked: list[Any] = []

    class Asked:
        def scalar(self, statement: Any) -> None:
            asked.append(statement)

    assert catalog.find_vendor(cast(Session, Asked()), " Straße Works ") is None
    written = asked[-1].compile(dialect=postgresql.dialect())
    assert "lower(anon_1.value) IN (lower(%(param_1)s::VARCHAR))" in str(written)
    assert "Straße Works" in written.params.values()
    # SQLite folds as records.key does: a ß is ss there, either way round.
    vendor = catalog.create_vendor(db, audit.SYSTEM, {"name": "Example Netze"})
    vendor.aliases = ["Straße Works"]
    db.flush()
    for name in ("Straße Works", "STRASSE WORKS", "strasse works"):
        assert catalog.find_vendor(db, name) is vendor
