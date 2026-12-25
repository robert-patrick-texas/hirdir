"""What a registration follows: the node, or the hardware (P-332, P-349).

A monitoring tool knows a node, by the name and the address that what takes its place
takes over; a cloud dashboard knows the hardware, by its serial number. So a
registration with a system that identifies the node goes on to the item that comes in a
replacement, and to the stack a switch is made into. One with a system that identifies
the hardware stays with its item.
"""

from sqlalchemy.orm import Session

from hirdir.db.models import DeviceGroup, ExternalSystem, Item, Registration
from hirdir.domain import items, systems
from hirdir.domain.audit import AuditContext
from hirdir.domain.errors import Conflict, Existing

NODE = "node"


def following(db: Session, item_hid: str) -> list[tuple[Registration, ExternalSystem]]:
    """Return the registrations of an item that go on with the node it is, by the name of
    the system. One that is `removed` has ended, and one with a retired system is left
    where it is, since such a system takes no new registration."""
    return [
        (registration, system)
        for registration, system in systems.of_holders(db, "item_hid", [item_hid])[item_hid]
        if registration.status != systems.REMOVED
        and system.identifies == NODE
        and system.record_status != "retired"
    ]


def hand_on(db: Session, context: AuditContext, item: Item, to: Item | DeviceGroup) -> None:
    """Hand the registrations that follow the node from an item to what takes its place.

    The old one is `removed`. The new one has its ID, and is `pending` where the old one
    was and else `registered`, not confirmed until the system says so. Where what comes
    has a `removed` one with the system, that one begins again. Where it has a live one,
    as only an item that was there before may, the two are not chosen between: it is
    refused on `new_item_hid`, naming that registration, and on `keep_registrations`,
    which leaves both where they are (P-410). Each change is an event of its own, with the
    cause that `context` gives.
    """
    field = "item_hid" if isinstance(to, Item) else "group_hid"
    for registration, system in following(db, item.hid):
        known = systems.find_registration(db, system.hid, field, to.hid)
        if known is not None and known.status != systems.REMOVED:
            raise _has_one(item, to, system, known)
        given = {
            "external_id": registration.external_id,
            "status": systems.PENDING
            if registration.status == systems.PENDING
            else systems.REGISTERED,
            "confirmed_at": None,
        }
        # The old one ends first, so that no two that are live have one ID.
        systems.update_registration(
            db, context, registration.hid, registration.row_version, {"status": systems.REMOVED}
        )
        if known is None:
            systems.create_registration(
                db,
                context,
                {"system_hid": system.hid, field: to.hid, **given},
                handed_on=registration,
            )
        else:
            systems.update_registration(
                db, context, known.hid, known.row_version, given, handed_on=registration
            )


def _has_one(
    item: Item, to: Item | DeviceGroup, system: ExternalSystem, known: Registration
) -> Conflict:
    """Return the refusal of an item that is registered with the system already."""
    label = f"{systems.holder_name(to)} with {system.name}"
    known_as = f", as {known.external_id}" if known.external_id else ""
    return Conflict(
        f"{systems.holder_name(to)} is registered with {system.name} already{known_as}, and "
        f"{items.shown_name(item)} has a registration to hand on. Remove one of the two "
        "first, or leave both where they are",
        {
            "new_item_hid": f"this item is registered with {system.name} already{known_as}, and "
            "so is the item that leaves. Remove one of the two registrations first",
            "keep_registrations": "true leaves both where they are",
        },
        Existing(systems.REGISTRATION_TYPE, known.hid, label),
    )
