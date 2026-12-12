"""How a text names a model: by its PID first, and then by another spelling of it (P-337)."""

from pathlib import Path

import pytest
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
