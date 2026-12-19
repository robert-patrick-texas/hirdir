"""The IDs of records in external systems, as a person entered them (P-341): the ID a
building system gives a building, which hirdir knows from nowhere else.

A record has one in a system, and an ID is one record's among the records of its kind. It
is of the record it was entered for, and of nothing beneath it. An item or a device group
that a system has registered has its ID on its registration (`hirdir.domain.systems`).
"""

from collections.abc import Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from hirdir.db import dialect
from hirdir.db.models import (
    Circuit,
    CircuitGroup,
    DeviceGroup,
    ExternalId,
    ExternalSystem,
    Item,
    Location,
    Region,
    Site,
    Vendor,
)
from hirdir.domain import audit, geography, records, systems
from hirdir.domain.audit import AuditContext, change
from hirdir.domain.errors import (
    REQUIRED,
    Conflict,
    Existing,
    Invalid,
    NotFound,
    is_retired,
    no_such,
)

RECORD_TYPE = "external_id"
FIELDS = ("system_hid", "record_type", "record_hid", "external_id")
# Records are read this many to a statement.
PIECE = 500
# The records that have one, by the `record_type` the audit trail and an ID give each.
MODELS: dict[str, Any] = {
    "item": Item,
    "device_group": DeviceGroup,
    "region": Region,
    "site": Site,
    "location": Location,
    "circuit": Circuit,
    "circuit_group": CircuitGroup,
    "vendor": Vendor,
}


def _what(record_type: str) -> str:
    return record_type.replace("_", " ")


def one_of(record_type: str) -> str:
    """Return a kind of record as one of it is called: `an item`, `a circuit group`."""
    return f"{'an' if record_type == 'item' else 'a'} {_what(record_type)}"


# --- reading -------------------------------------------------------------------------


def get(db: Session, hid: str) -> ExternalId:
    """Return the external ID with hid."""
    found = db.get(ExternalId, hid)
    if found is None:
        raise NotFound(no_such("external ID", hid))
    return found


def find(db: Session, system_hid: str, record_type: str, record_hid: str) -> ExternalId | None:
    """Return the ID of one record in one system, if it has one."""
    return db.scalar(
        select(ExternalId).where(
            ExternalId.system_hid == system_hid,
            ExternalId.record_type == record_type,
            ExternalId.record_hid == record_hid,
        )
    )


def of_record(db: Session, record_type: str, record_hid: str) -> dict[str, ExternalId]:
    """Return the ID a record has in each system, by the system's HID."""
    found = db.scalars(
        select(ExternalId).where(
            ExternalId.record_type == record_type, ExternalId.record_hid == record_hid
        )
    )
    return {one.system_hid: one for one in found}


def records_of(db: Session, found: Sequence[ExternalId]) -> dict[str, list[Any]]:
    """Return the records that some IDs are of, by their kind."""
    held: dict[str, list[Any]] = {}
    for record_type, model in MODELS.items():
        hids = sorted({one.record_hid for one in found if one.record_type == record_type})
        for start in range(0, len(hids), PIECE):
            piece = model.hid.in_(hids[start : start + PIECE])
            held.setdefault(record_type, []).extend(db.scalars(select(model).where(piece)))
    return held


def place_paths(db: Session, found: Sequence[ExternalId]) -> dict[str, str]:
    """Return the path of each place that some IDs are of, by its HID."""
    atlas = geography.Atlas(db)
    atlas.read_sites(one.record_hid for one in found if one.record_type == geography.SITE)
    atlas.read_locations(one.record_hid for one in found if one.record_type == geography.LOCATION)
    path_of = {
        geography.REGION: atlas.region_path,
        geography.SITE: atlas.site_path,
        geography.LOCATION: atlas.location_path,
    }
    return {
        one.record_hid: path_of[one.record_type](one.record_hid)
        for one in found
        if one.record_type in path_of
    }


def labels(db: Session, found: Sequence[ExternalId]) -> dict[str, str]:
    """Return what the record of each ID is called, by the record's HID, by the rule of its
    kind (`labels.of_records`): a place by its path, a circuit by its enterprise circuit ID
    or its name."""
    # Imported here: labels stands on removal, which stands on this module.
    from hirdir.domain import labels as kinds

    return {
        hid: label
        for record_type, its in records_of(db, found).items()
        for hid, label in kinds.of_records(db, record_type, its).items()
    }


# --- entering, changing and removing one ---------------------------------------------


def refusal(system: ExternalSystem, record_type: str) -> Invalid | None:
    """Return why a record of a kind is given no ID in a system, or None where it may be
    given one: the system shows on that kind, and has no registrations of it."""
    if system.integration == systems.GENERAL:
        return Invalid(
            f"{system.name} is general, and shows on no record",
            {"system_hid": f"{system.name} is general: set its integration to linked first"},
        )
    if not systems.shows_on(system, record_type):
        why = (
            "it is a vendor's system, which shows on no place"
            if systems.shows_on(system, record_type, whoever=True)
            else "add the kind to its shows_on first"
        )
        said = f"{system.name} does not show on {one_of(record_type)}"
        return Invalid(said, {"record_type": f"{said}: {why}"})
    if systems.is_registered_with(system, record_type):
        said = f"the ID of {one_of(record_type)} in {system.name} is on its registration"
        return Invalid(said, {"record_type": f"{said}: it is not added by itself"})
    return None


def create(db: Session, context: AuditContext, fields: dict[str, Any]) -> ExternalId:
    """Give a record its ID in a system."""
    # Checked against the IDs there are: one to a system and a record.
    dialect.hold_other_writers(db)
    system_hid = fields.get("system_hid") or ""
    system = db.get(ExternalSystem, system_hid) if isinstance(system_hid, str) else None
    if system is None:
        raise Invalid(
            no_such("external system"),
            {"system_hid": no_such("external system", system_hid)},
        )
    record_type = records.checked_choice(fields.get("record_type"), tuple(MODELS), "record_type")
    record_hid, what = fields.get("record_hid") or "", _what(record_type)
    record = db.get(MODELS[record_type], record_hid) if isinstance(record_hid, str) else None
    if record is None:
        raise Invalid(no_such(what), {"record_hid": no_such(what, record_hid)})
    if records.refuses_retired(system, "external system", kept=True):
        raise Invalid(is_retired("the system"), {"system_hid": is_retired("this external system")})
    if records.refuses_retired(record, what, kept=True):
        raise Invalid(is_retired(f"the {what}"), {"record_hid": is_retired(f"this {what}")})
    refused = refusal(system, record_type)
    # What a system shows on no more keeps its IDs on record, and a file carries them.
    if refused is not None and not records.noted_in_file(f"{refused}: the ID is kept, not shown"):
        raise refused
    held = find(db, system.hid, record_type, record.hid)
    if held is not None:
        raise Conflict(
            f"it has an ID in {system.name} already",
            {"record_hid": f"a record has one ID in a system; change that one, {held.external_id}"},
            Existing(RECORD_TYPE, held.hid, held.external_id),
        )
    made = ExternalId(system_hid=system.hid, record_type=record_type, record_hid=record.hid)
    made.external_id = _checked_id(db, fields.get("external_id"), made)
    records.created(db, context, RECORD_TYPE, made, FIELDS)
    return made


def _checked_id(db: Session, value: Any, one: ExternalId) -> str:
    """Return the ID a change gives, which no other record of the kind has in the system."""
    text = records.clean(value, "external_id", one)
    if not isinstance(text, str):
        raise Invalid(
            "the ID is required", {"external_id": f"{REQUIRED}; remove the ID where there is none"}
        )
    taken = db.scalar(
        select(ExternalId).where(
            ExternalId.system_hid == one.system_hid,
            ExternalId.record_type == one.record_type,
            ExternalId.external_id == text,
        )
    )
    if taken is not None and taken.record_hid != one.record_hid:
        label = labels(db, [taken])[taken.record_hid]
        raise Conflict(
            f"{label} has the ID {text} in this system",
            {"external_id": f"another {_what(one.record_type)} has it, {label}"},
            Existing(one.record_type, taken.record_hid, label),
        )
    return text


def update(
    db: Session, context: AuditContext, hid: str, row_version: int, fields: dict[str, Any]
) -> ExternalId:
    """Change the ID of a record. It stays with its system and its record."""
    one = get(db, hid)
    records.refuse_stale(one, row_version)
    for name in ("system_hid", "record_type", "record_hid"):
        if name in fields and fields[name] != getattr(one, name):
            raise Invalid(
                "an ID stays with its system and its record",
                {name: "remove this ID, then add one for the other"},
            )
    values: dict[str, Any] = {}
    if "external_id" in fields:
        dialect.hold_other_writers(db)
        values["external_id"] = _checked_id(db, fields["external_id"], one)
    records.apply(db, context, RECORD_TYPE, one, row_version, values)
    return one


def remove(db: Session, context: AuditContext, hid: str) -> None:
    """Remove the ID of a record. The audit event of the removal holds what it was."""
    one = get(db, hid)
    changes = [change(name, getattr(one, name), None) for name in FIELDS]
    audit.record(db, context, "delete", RECORD_TYPE, one.hid, changes)
    db.delete(one)
    db.flush()
