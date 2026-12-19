"""Where an external system shows a box, and why it shows none (P-341, P-349).

The page of an item and of a device group has a box for each system they may be
registered with. Ticked, it asks the system to take the record. It shows only where that
does something. A system that knows a thing by its node takes a stack, or a cluster that
is managed as one, and not its members, nor what is installed in another item. One that
knows the hardware takes every item. A group is taken where it is a device of its own.
A vendor's system takes that vendor's records alone. The rule is here alone, for one
record and for many: `hirdir.domain.systems` holds a person's registrations to it.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from hirdir.db.models import (
    CatalogEntry,
    DeviceGroup,
    DeviceGroupMember,
    ExternalSystem,
    Item,
    Vendor,
)
from hirdir.domain.errors import is_retired

NODE = "node"
PIECE = 500
Reason = Literal["minor_item", "member", "not_a_device", "other_vendor", "retired"]


@dataclass(frozen=True)
class NoBox:
    """Why a system shows no box on a record, in words for a person, and the stack or
    the cluster that the system takes in its place where that is why."""

    reason: Reason
    message: str
    group: DeviceGroup | None = None


@dataclass(frozen=True)
class Box:
    """Whether a record has the box by which a person registers it with a system, and
    why not where the system is one that records are registered with."""

    shows: bool
    why_not: NoBox | None = None


def none_for(
    db: Session, systems: Sequence[ExternalSystem], found: Sequence[Item | DeviceGroup]
) -> dict[str, dict[str, NoBox]]:
    """Return why each registered system shows no box, by the HID of the system and then
    by that of each of the records where it shows none. It shows one on the rest.

    What is read does not grow with the systems, and for the records is read together.
    """
    anywhere = _no_devices(found)
    by_node = _not_nodes(db, found) if any(one.identifies == NODE for one in systems) else {}
    owned = {one.vendor_hid for one in systems if one.vendor_hid}
    vendors = vendors_of(db, found) if owned else {}
    names = _names(db, owned)
    none: dict[str, dict[str, NoBox]] = {}
    for system in systems:
        why = none[system.hid] = {**(by_node if system.identifies == NODE else {}), **anywhere}
        if system.vendor_hid is None:
            continue
        for record in found:
            if record.record_status != "retired" and system.vendor_hid not in vendors[record.hid]:
                why[record.hid] = _other_vendor(names[system.vendor_hid], record)
    return none


def vendors_of(db: Session, found: Sequence[Item | DeviceGroup]) -> dict[str, set[str]]:
    """Return the vendors each item or device group is of, by their HIDs: that of an
    item's model, and those of the models of a group's current members."""
    of: dict[str, set[str]] = {record.hid: set() for record in found}
    items = [record for record in found if isinstance(record, Item)]
    models = {item.catalog_entry_hid for item in items if item.catalog_entry_hid}
    made_by: dict[str, str] = {}
    for piece in _pieces(models):
        query = select(CatalogEntry.hid, CatalogEntry.vendor_hid)
        made_by.update(db.execute(query.where(CatalogEntry.hid.in_(piece))).all())
    for item in items:
        if item.catalog_entry_hid in made_by:
            of[item.hid].add(made_by[item.catalog_entry_hid])
    for piece in _pieces(record.hid for record in found if isinstance(record, DeviceGroup)):
        members = db.execute(
            select(DeviceGroupMember.group_hid, CatalogEntry.vendor_hid)
            .join(Item, Item.hid == DeviceGroupMember.item_hid)
            .join(CatalogEntry, CatalogEntry.hid == Item.catalog_entry_hid)
            .where(DeviceGroupMember.group_hid.in_(piece), DeviceGroupMember.left_on.is_(None))
            .distinct()
        )
        for group_hid, vendor_hid in members:
            of[group_hid].add(vendor_hid)
    return of


def _no_devices(found: Sequence[Item | DeviceGroup]) -> dict[str, NoBox]:
    """Return why a record has the box of no system: it is retired, or is a group that is
    no device of its own."""
    none: dict[str, NoBox] = {}
    for record in found:
        if record.record_status == "retired":
            what = "item" if isinstance(record, Item) else "device group"
            none[record.hid] = NoBox("retired", is_retired(f"this {what}"))
        elif isinstance(record, DeviceGroup):
            why = _no_device(record)
            if why is not None:
                none[record.hid] = NoBox("not_a_device", why)
    return none


def _no_device(group: DeviceGroup) -> str | None:
    """Say why a group is no device of its own, or None where it is one: a stack, and a
    cluster that is managed as one, or as its members and itself."""
    if group.type == "stack":
        return None
    if group.type != "cluster":
        return (
            f"a {group.type.replace('_', ' ')} group is no device of its own: register its members"
        )
    if group.managed_as == "members":
        return "the members of this cluster are managed each by itself: register its members"
    return None


def _not_nodes(db: Session, found: Sequence[Item | DeviceGroup]) -> dict[str, NoBox]:
    """Return why an item is no node of its own: it is installed in another, or is a
    member of a device that is taken in its place."""
    items = [record for record in found if isinstance(record, Item)]
    none = {
        item.hid: NoBox(
            "minor_item", "this is a minor item: the system takes the item it is installed in"
        )
        for item in items
        if item.parent_item_hid is not None
    }
    for hid, group in _devices_of(db, [item.hid for item in items if item.hid not in none]).items():
        none[hid] = NoBox(
            "member",
            f"it is a member of the {group.type} {group.name}, which the system takes in "
            f"its place: register the {group.type}",
            group,
        )
    return none


def _devices_of(db: Session, item_hids: Sequence[str]) -> dict[str, DeviceGroup]:
    """Return the one device that each item is a current member of, where there is one:
    its stack, or else its cluster that is managed as one."""
    found: dict[str, DeviceGroup] = {}
    for piece in _pieces(item_hids):
        rows = db.execute(
            select(DeviceGroupMember.item_hid, DeviceGroup)
            .join(DeviceGroup, DeviceGroup.hid == DeviceGroupMember.group_hid)
            .where(
                DeviceGroupMember.item_hid.in_(piece),
                DeviceGroupMember.left_on.is_(None),
                DeviceGroup.record_status != "retired",
                (DeviceGroup.type == "stack")
                | ((DeviceGroup.type == "cluster") & (DeviceGroup.managed_as == "one")),
            )
            .order_by(case((DeviceGroup.type == "stack", 0), else_=1))
        )
        for item_hid, group in rows:
            found.setdefault(item_hid, group)
    return found


def _other_vendor(vendor: str, record: Item | DeviceGroup) -> NoBox:
    what = "this item is not one" if isinstance(record, Item) else "no member of this group is one"
    return NoBox("other_vendor", f"the system takes the models of {vendor} alone, and {what}")


def _names(db: Session, vendor_hids: set[str]) -> dict[str, str]:
    if not vendor_hids:
        return {}
    query = select(Vendor.hid, Vendor.name).where(Vendor.hid.in_(vendor_hids))
    return dict(db.execute(query).all())


def _pieces(hids: Iterable[str]) -> list[list[str]]:
    listed = list(hids)
    return [listed[start : start + PIECE] for start in range(0, len(listed), PIECE)]
