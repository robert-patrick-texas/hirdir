"""What a record is called where one line names it for people (P-373 (5)): in what an
import made and in the reason a row is left out as stale.

Each kind has one rule. An item is called by `items.shown_name`; a place by its path; a
model by its vendor and its PID (`catalog.model_label`); a line of a purchase request by
its request and its number (`purchases.line_name`); a circuit by its enterprise circuit
ID or else its name (`circuit_records.label`); and a record of any other kind by the
first it has of `KNOWN_BY`.
"""

from collections.abc import Mapping, Sequence
from typing import Any

from sqlalchemy.orm import Session

from hirdir.db.models import CatalogEntry, Circuit, Item, PurchaseLine, PurchaseRequest, Vendor
from hirdir.domain import catalog, circuit_records, geography, items, purchases, removal

# The fields a record is known by, the first it has, for the kinds that have no rule of
# their own: a device group, a vendor and an owner by their names, for example.
KNOWN_BY = ("name", "label", "number", "reference", "title", "address")
# The kinds that have a rule of their own, by the class of their records, for a record
# that comes without its kind, as a link to a retired record does.
_KINDS: dict[type, str] = {
    Item: items.RECORD_TYPE,
    **{model: level for level, model in geography.MODELS.items()},
    CatalogEntry: catalog.RECORD_TYPE,
    PurchaseLine: purchases.LINE_TYPE,
    Circuit: circuit_records.RECORD_TYPE,
}


def of_records(db: Session, record_type: str, found: Sequence[Any]) -> dict[str, str]:
    """Return what each record of a kind is called, by its HID. A record that has nothing
    it is known by is left out."""
    if record_type == items.RECORD_TYPE:
        return {one.hid: items.shown_name(one) for one in found}
    if record_type in geography.LEVELS:
        atlas = geography.Atlas(db)
        atlas.take(found)
        path = {
            geography.REGION: atlas.region_path,
            geography.SITE: atlas.site_path,
            geography.LOCATION: atlas.location_path,
        }[record_type]
        return {one.hid: path(one.hid) for one in found}
    if record_type == catalog.RECORD_TYPE:
        # Each vendor is read through the session, so a vendor it holds is not read again:
        # each row of a file that links to a retired model names that model (P-373 (5)).
        vendors = {hid: db.get_one(Vendor, hid) for hid in {one.vendor_hid for one in found}}
        return {one.hid: catalog.model_label(vendors[one.vendor_hid], one) for one in found}
    if record_type == purchases.LINE_TYPE:
        asked = removal.read(db, PurchaseRequest, sorted({one.request_hid for one in found}))
        return {one.hid: purchases.line_name(asked[one.request_hid], one) for one in found}
    if record_type == circuit_records.RECORD_TYPE:
        return {one.hid: circuit_records.label(one) for one in found}
    named = {}
    for record in found:
        known = next(
            (getattr(record, name) for name in KNOWN_BY if getattr(record, name, None)), None
        )
        if known is not None:
            named[record.hid] = str(known)
    return named


def of_record(db: Session, record: Any) -> str:
    """Return what one record is called, by the rule of its kind, which its class gives,
    or its HID where it has nothing it is known by."""
    return of_records(db, _KINDS.get(type(record), ""), [record]).get(record.hid, record.hid)


def was_called(record_type: str, was: Mapping[str, Any]) -> str | None:
    """Return what a record was called from the values it had, as the audit event of its
    deletion holds them, by the rule of its kind; None where they give nothing."""
    if record_type == items.RECORD_TYPE:
        return next((was[name] for name in items.CALLED_BY if was.get(name)), None)
    return was.get("name")
