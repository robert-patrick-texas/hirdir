"""Where an external system shows a box, and why it shows none (P-341, P-349).

The page of an item and of a device group has a box for each system they may be
registered with. Ticked, it asks the system to take the record. It shows only where that
does something. A system that knows a thing by its node takes a stack, or a cluster that
is managed as one, and not its members, nor what is installed in another item. One that
knows the hardware takes every item. A group is taken where it is a device of its own.
The rule is here alone, for one record and for many: `hirdir.domain.systems` holds a
person's registrations to it.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from hirdir.db.models import DeviceGroup, DeviceGroupMember, Item

NODE = "node"
PIECE = 500
Reason = Literal["minor_item", "member", "not_a_device", "retired"]


@dataclass(frozen=True)
class NoBox:
    """Why a system shows no box on a record, in words for a person, and the stack or
    the cluster that the system takes in its place where that is why."""

    reason: Reason
    message: str
    group: DeviceGroup | None = None


def none_for(db: Session, identifies: str, found: Sequence[Item | DeviceGroup]) -> dict[str, NoBox]:
    """Return why a system that `identifies` a thing so shows no box, by the HID of each
    of the records where it shows none. It shows one on the rest."""
    none: dict[str, NoBox] = {}
    judged: list[Item] = []
    for record in found:
        if record.record_status == "retired":
            what = "item" if isinstance(record, Item) else "device group"
            none[record.hid] = NoBox("retired", f"this {what} is retired")
        elif isinstance(record, DeviceGroup):
            why = _no_device(record)
            if why is not None:
                none[record.hid] = NoBox("not_a_device", why)
        elif identifies != NODE:
            continue
        elif record.parent_item_hid is not None:
            none[record.hid] = NoBox(
                "minor_item",
                "this is a minor item: the system takes the item it is installed in",
            )
        else:
            judged.append(record)
    for hid, group in _devices_of(db, [item.hid for item in judged]).items():
        none[hid] = NoBox(
            "member",
            f"it is a member of the {group.type} {group.name}, which the system takes in "
            f"its place: register the {group.type}",
            group,
        )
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


def _devices_of(db: Session, item_hids: Sequence[str]) -> dict[str, DeviceGroup]:
    """Return the one device that each item is a current member of, where there is one:
    its stack, or else its cluster that is managed as one."""
    found: dict[str, DeviceGroup] = {}
    for start in range(0, len(item_hids), PIECE):
        rows = db.execute(
            select(DeviceGroupMember.item_hid, DeviceGroup)
            .join(DeviceGroup, DeviceGroup.hid == DeviceGroupMember.group_hid)
            .where(
                DeviceGroupMember.item_hid.in_(item_hids[start : start + PIECE]),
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
