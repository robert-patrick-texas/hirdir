"""The records an import made, each with what it is now (P-234).

Nothing new is stored for it: a row that made a record keeps the record's HID, and the
audit trail the request that made the vendors and catalog entries a row named.
"""

from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from hirdir.db.models import CatalogEntry, ImportRow, Vendor
from hirdir.domain import deleted, labels, removal
from hirdir.io import imports
from hirdir.io.entities import entity

# What a record an import made is now.
State = Literal["active", "draft", "retired", "deleted"]


@dataclass(frozen=True)
class Made:
    """A record that an import made, and what it is now."""

    row: int
    record_type: str
    record_hid: str
    label: str
    state: State


@dataclass(frozen=True)
class MadeForARow:
    """A vendor or a catalog entry that an import made only because a row named it."""

    record_type: Literal["vendor", "catalog_entry"]
    record_hid: str
    label: str
    state: State


def _state(record: Any) -> State:
    """Return what a record is now: its status, or active for one that has none."""
    status = getattr(record, "record_status", None)
    if status == "draft":
        return "draft"
    if status == "retired":
        return "retired"
    return "active"


def _was_known_by(db: Session, record_type: str, hid: str) -> str | None:
    """Return what a record that was deleted was known by then, from its deletion."""
    event = deleted.deletion(db, record_type, hid)
    if event is None:
        return None
    return labels.was_called(
        record_type, {entry["field"]: entry["old"] for entry in event.changes or []}
    )


def created(
    db: Session, hid: str, limit: int, offset: int
) -> tuple[list[Made], int, list[MadeForARow]]:
    """Return a page of the records an import made, by row, how many there are, and the
    vendors and catalog entries it made only because a row named them."""
    job = imports.get_job(db, hid)
    which = entity(job.entity)
    made = select(ImportRow).where(
        ImportRow.job_hid == hid,
        ImportRow.applied_outcome == "create",
        ImportRow.record_hid.is_not(None),
    )
    total = db.scalar(select(func.count()).select_from(made.subquery())) or 0
    rows = list(db.scalars(made.order_by(ImportRow.row).limit(limit).offset(offset)))
    found = removal.read(db, which.model, [row.record_hid for row in rows if row.record_hid])
    named = labels.of_records(db, which.record_type, list(found.values()))
    page = []
    for row in rows:
        record_hid = row.record_hid or ""
        record = found.get(record_hid)
        if record is None:
            label = _was_known_by(db, which.record_type, record_hid) or row.key
            state: State = "deleted"
        else:
            label, state = named.get(record_hid) or row.key or record_hid, _state(record)
        page.append(Made(row.row, which.record_type, record_hid, label, state))
    return page, total, _made_for_rows(db, hid)


def _made_for_rows(db: Session, hid: str) -> list[MadeForARow]:
    """Return the vendors, then the catalog entries, that an import made only because a
    row named them, each by name."""
    made = sorted(imports._stubs_made(db, hid))
    vendors = removal.read(db, Vendor, made)
    entries = removal.read(db, CatalogEntry, made)
    named = labels.of_records(db, "catalog_entry", list(entries.values()))
    return [
        *(
            MadeForARow("vendor", one.hid, one.name, "active")
            for one in sorted(vendors.values(), key=lambda one: one.name_key)
        ),
        *(
            MadeForARow("catalog_entry", one.hid, named[one.hid], _state(one))
            for one in sorted(entries.values(), key=lambda one: named[one.hid].casefold())
        ),
    ]
