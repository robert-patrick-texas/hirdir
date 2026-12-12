"""What has ended, as a bundle tells the tools that may hold it: the tombstones (P-352).

A record that is missing from a bundle is not reported, and is never read as retired or
deleted, so whatever ended is said to have, with why: `retired`, `replaced` by what took
its place, `merged` into a stack, `deleted` by an Admin, or `not_shared` any longer. A
tombstone is worked out from what the inventory and its audit trail hold, each time a
bundle is written, and is sent for good: hirdir keeps no list of who has read what, and
a reader passes over a key it never had.

In one bundle a key is a record or a tombstone and never both.
"""

from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, aliased

from hirdir.db.models import (
    AuditEvent,
    Circuit,
    CircuitDevice,
    CircuitGroup,
    DeviceGroup,
    DeviceGroupMember,
    Item,
    ItemReplacement,
    Location,
    Operator,
    Region,
    Registration,
    Site,
)
from hirdir.domain import (
    circuit_groups,
    circuit_records,
    circuits,
    deleted,
    groups,
    items,
    nodes,
    operators,
    replacements,
    systems,
)
from hirdir.domain.nodes import CLUSTER, STACK, Layout, Nodes, Registrations, pieces

RETIRED = "retired"
REPLACED = "replaced"
MERGED = "merged"
DELETED = "deleted"
NOT_SHARED = "not_shared"
DEVICE, DEVICE_GROUP = "device", "device_group"
# The other records a bundle holds: the name the format has for each, its table, and the
# name the audit trail has.
OTHERS: tuple[tuple[str, Any, str], ...] = (
    ("region", Region, "region"),
    ("site", Site, "site"),
    ("location", Location, "location"),
    ("operator", Operator, operators.RECORD_TYPE),
    ("carrier_network", CircuitGroup, circuit_groups.RECORD_TYPE),
    ("circuit", Circuit, circuit_records.RECORD_TYPE),
)


@dataclass(frozen=True)
class Tombstone:
    """A record that has ended, with when, why, and what took its place."""

    entity: str
    hid: str
    at: datetime
    reason: str
    by: str | None = None


@dataclass(frozen=True)
class Taken:
    """What took the place of a device, and when it was entered."""

    by: str
    at: datetime


# --- what took the place of what -------------------------------------------------------


def places_taken(
    db: Session, grouped: Layout, devices: Nodes, held: Registrations | None
) -> dict[str, Taken]:
    """Return each item whose place as a device another took, by its HID: by its latest
    replacement (P-241), from the moment that is entered, or by the stack that was made
    of it (P-349).

    A replacement within a stack or a cluster managed as one is none: the group is the
    device before it and after. Nor is one of an item that is a device again: for every
    reader, one that was expected online after it was replaced; for one system, whose
    registrations are `held`, one that is registered with it still or again. A switch a
    stack was made of is a device again once it stands alone and is one by the rules.
    """
    within = _within_a_device(db)
    latest: dict[str, tuple[str, Taken]] = {}
    for hid, old, new, at in db.execute(
        select(
            ItemReplacement.hid,
            ItemReplacement.old_item_hid,
            ItemReplacement.new_item_hid,
            ItemReplacement.created_at,
        )
        .join(Item, Item.hid == ItemReplacement.old_item_hid)
        # A part, such as a power supply, was no device.
        .where(Item.parent_item_hid.is_(None))
        .order_by(*replacements.latest_first())
    ):
        latest.setdefault(old, (hid, Taken(new, at)))
    taken = {old: one for old, (hid, one) in latest.items() if hid not in within}
    again = _back(db, taken) if held is None else {old for old in taken if held.is_live(old)}
    for old in again:
        # While it is a part of a stack it is no device, whoever moved it since.
        if old not in grouped.part_of:
            del taken[old]
    for stack, made_of, at in db.execute(
        select(DeviceGroup.hid, DeviceGroup.made_of_item_hid, DeviceGroup.created_at).where(
            DeviceGroup.made_of_item_hid.is_not(None), DeviceGroup.record_status == nodes.ACTIVE
        )
    ):
        if made_of is None:
            continue
        alone = made_of in devices.items if held is None else held.is_live(made_of)
        if alone and made_of not in grouped.part_of:
            continue
        if made_of not in taken or taken[made_of].at < at:
            taken[made_of] = Taken(stack, at)
    return taken


def _within_a_device(db: Session) -> set[str]:
    """Return the replacements in which the item that came took the other's place in a
    stack or in a cluster managed as one: two memberships of one group, of which one ends
    and the other begins on the day of it."""
    left, joined = aliased(DeviceGroupMember), aliased(DeviceGroupMember)
    return set(
        db.scalars(
            select(ItemReplacement.hid)
            .join(
                left,
                and_(
                    left.item_hid == ItemReplacement.old_item_hid,
                    left.left_on == ItemReplacement.replaced_on,
                ),
            )
            .join(
                joined,
                and_(
                    joined.item_hid == ItemReplacement.new_item_hid,
                    joined.joined_on == ItemReplacement.replaced_on,
                    joined.group_hid == left.group_hid,
                ),
            )
            .join(DeviceGroup, DeviceGroup.hid == left.group_hid)
            .where(
                or_(
                    DeviceGroup.type == STACK,
                    and_(
                        DeviceGroup.type == CLUSTER,
                        func.coalesce(DeviceGroup.managed_as, nodes.ONE) == nodes.ONE,
                    ),
                )
            )
        )
    )


def _back(db: Session, taken: dict[str, Taken]) -> set[str]:
    """Return the items that were put into service after their place was taken: moved and
    expected online now, or made so at any time since."""
    back: set[str] = set()
    for piece in pieces(taken):
        back.update(
            hid
            for hid, changed_at in db.execute(
                select(Item.hid, Item.state_changed_at).where(
                    Item.hid.in_(piece), Item.expected_online.is_(True)
                )
            )
            if changed_at is not None and changed_at > taken[hid].at
        )
        back.update(
            event.record_hid
            for event in _events(db, items.RECORD_TYPE, piece)
            if event.at > taken[event.record_hid].at
            and any(
                one["field"] == "expected_online" and one["new"] is True for one in event.changes
            )
        )
    return back


def replaced_by(taken: dict[str, Taken], devices: Nodes) -> dict[str, list[str]]:
    """Return, for each record that took a place, the items it took it from and those
    that they had taken it from, the newest first. A line that comes back on itself
    (P-241) ends there, and no device of the bundle is named."""
    came: dict[str, list[tuple[datetime, str]]] = {}
    for old, one in taken.items():
        if old not in devices:
            came.setdefault(one.by, []).append((one.at, old))
    found: dict[str, list[str]] = {}
    for first in came:
        line: list[tuple[datetime, str]] = []
        seen, queue = {first}, [first]
        while queue:
            for at, old in came.get(queue.pop(), ()):
                if old not in seen:
                    seen.add(old)
                    queue.append(old)
                    line.append((at, old))
        found[first] = [old for _, old in sorted(line, reverse=True)]
    return found


# --- the tombstones --------------------------------------------------------------------


def retired_others(db: Session) -> list[Tombstone]:
    """Return every retired place, operator, carrier network and circuit: they are keys
    alone, and the same in every bundle."""
    found = []
    for entity, model, record_type in OTHERS:
        gone = select(model.hid, model.updated_at).where(model.record_status == RETIRED)
        if model is CircuitGroup:
            gone = gone.where(CircuitGroup.kind == circuits.NETWORK)
        rows: dict[str, datetime] = dict(db.execute(gone).all())
        moments = rows | _retired_at(db, record_type, rows)
        found += [Tombstone(entity, hid, at, RETIRED) for hid, at in moments.items()]
    return found


def sites_without_a_code(db: Session) -> list[Tombstone]:
    """Return each site that lost its code, without which it is not shared."""
    codeless = db.scalars(
        select(Site.hid).where(Site.code.is_(None), Site.record_status == nodes.ACTIVE)
    ).all()
    lost: dict[str, datetime] = {}
    for piece in pieces(codeless):
        for event in _events(db, "site", piece):
            if any(one["field"] == "code" and one["old"] for one in event.changes):
                lost[event.record_hid] = max(event.at, lost.get(event.record_hid, event.at))
    return [Tombstone("site", hid, at, NOT_SHARED) for hid, at in lost.items()]


def for_everybody(
    db: Session, grouped: Layout, taken: dict[str, Taken], devices: Nodes
) -> list[Tombstone]:
    """Return every item and group that has ended, for a bundle that everybody reads."""
    found = [
        Tombstone(DEVICE, old, one.at, REPLACED, one.by)
        for old, one in taken.items()
        if old not in devices
    ]
    gone = _gone(db)
    found += [
        Tombstone(DEVICE, hid, at, RETIRED) for hid, at in gone.items.items() if hid not in taken
    ]
    found += _merged(db, grouped, set(grouped.part_of) - set(taken) - set(gone.items))
    for hid, at in gone.groups.items():
        found += _of_group(hid, hid in gone.one_device, at, RETIRED)
    for event in _deletions(db, items.RECORD_TYPE, Item):
        if not _was(event, "parent_item_hid"):
            found.append(Tombstone(DEVICE, event.record_hid, event.at, DELETED))
    for event in _deletions(db, groups.RECORD_TYPE, DeviceGroup):
        one_device = _was(event, "type") in (STACK, CLUSTER)
        found += _of_group(event.record_hid, one_device, event.at, DELETED)
    return found


def _merged(db: Session, grouped: Layout, hids: Collection[str]) -> list[Tombstone]:
    """Return, of some items, those that are parts of a stack or of a cluster managed as
    one, each with the group that took it in and since when. One that was never a device
    is among them: a reader passes over a key it never had."""
    return [
        Tombstone(DEVICE, item_hid, at, MERGED, group_hid)
        for piece in pieces(hids)
        for item_hid, group_hid, at in db.execute(
            select(
                DeviceGroupMember.item_hid,
                DeviceGroupMember.group_hid,
                DeviceGroupMember.created_at,
            ).where(DeviceGroupMember.item_hid.in_(piece), DeviceGroupMember.left_on.is_(None))
        )
        if grouped.part_of.get(item_hid) == group_hid
    ]


def _of_group(hid: str, one_device: bool, at: datetime, reason: str) -> list[Tombstone]:
    """Return what says that a group has ended: as a group, and as the device that a
    stack or a cluster was beside."""
    found = [Tombstone(DEVICE_GROUP, hid, at, reason)]
    return [*found, Tombstone(DEVICE, hid, at, reason)] if one_device else found


@dataclass(frozen=True)
class _Gone:
    """What is on record and has left: the items, the groups, and which of those are a
    stack or a cluster, with when each did."""

    items: dict[str, datetime] = field(default_factory=dict)
    groups: dict[str, datetime] = field(default_factory=dict)
    one_device: set[str] = field(default_factory=set)


def _gone(db: Session) -> _Gone:
    """Return the major items that are retired, or have left the team's hands, and the
    groups that are retired."""
    found = _Gone()
    by_status = {}
    for hid, state, changed_at, updated_at in db.execute(
        select(Item.hid, Item.lifecycle_state, Item.state_changed_at, Item.updated_at).where(
            Item.parent_item_hid.is_(None),
            or_(
                Item.record_status == RETIRED,
                and_(
                    Item.record_status == nodes.ACTIVE,
                    Item.lifecycle_state.in_(items.OUT_OF_HANDS),
                ),
            ),
        )
    ):
        if state in items.OUT_OF_HANDS:
            found.items[hid] = changed_at or updated_at
        else:
            by_status[hid] = updated_at
    found.items.update(by_status | _retired_at(db, items.RECORD_TYPE, by_status))
    for hid, type_, updated_at in db.execute(
        select(DeviceGroup.hid, DeviceGroup.type, DeviceGroup.updated_at).where(
            DeviceGroup.record_status == RETIRED
        )
    ):
        found.groups[hid] = updated_at
        if type_ in (STACK, CLUSTER):
            found.one_device.add(hid)
    found.groups.update(_retired_at(db, groups.RECORD_TYPE, found.groups))
    return found


@dataclass(frozen=True)
class Shared:
    """What a bundle for one system holds as records: its devices, its groups and its
    circuits, by their HIDs."""

    devices: Nodes
    groups: Collection[str]
    circuits: Collection[str]


def for_one_system(
    db: Session,
    system_hid: str,
    grouped: Layout,
    taken: dict[str, Taken],
    held: Registrations,
    shared: Shared,
) -> list[Tombstone]:
    """Return what has ended of all that a system is told of, or was: the items and the
    groups that have or had a registration with it, and the circuits that landed on one
    of them."""
    removed = _removed_registrations(db, system_hid)
    item_hids = set(held.items) | {hid for kind, hid in removed if kind == "item_hid"}
    group_hids = set(held.groups) | {hid for kind, hid in removed if kind == "group_hid"}
    when_removed = {hid: at for (_, hid), at in removed.items()}
    gone = _gone(db)
    found = _items_of_one(db, item_hids, grouped, taken, shared.devices, gone, when_removed)
    found += _groups_of_one(db, group_hids, shared, gone, when_removed)
    for event in _deletions(db, items.RECORD_TYPE, Item):
        if _was_registered(event, system_hid):
            found.append(Tombstone(DEVICE, event.record_hid, event.at, DELETED))
    for event in _deletions(db, groups.RECORD_TYPE, DeviceGroup):
        if _was_registered(event, system_hid):
            one_device = _was(event, "type") in (STACK, CLUSTER)
            found += _of_group(event.record_hid, one_device, event.at, DELETED)
    ended = {one.hid: one.at for one in found if one.entity == DEVICE}
    return found + _circuits_of_one(db, grouped, ended, shared)


def _items_of_one(
    db: Session,
    hids: Collection[str],
    grouped: Layout,
    taken: dict[str, Taken],
    devices: Nodes,
    gone: _Gone,
    when_removed: dict[str, datetime],
) -> list[Tombstone]:
    # What was replaced by a device of this bundle is among them, registered or not.
    line = {old for its in replaced_by(taken, devices).values() for old in its}
    replaced = {
        old: one
        for old, one in taken.items()
        if old not in devices and (old in hids or (old in line and _end(taken, old) in devices))
    }
    found = [Tombstone(DEVICE, old, one.at, REPLACED, one.by) for old, one in replaced.items()]
    rest = {hid for hid in hids if hid not in devices and hid not in replaced}
    found += [Tombstone(DEVICE, hid, gone.items[hid], RETIRED) for hid in rest & set(gone.items)]
    rest -= set(gone.items)
    found += _merged(db, grouped, rest & set(grouped.part_of))
    for piece in pieces(rest - set(grouped.part_of)):
        # A part of another item, a draft, and one whose registration was a mistake.
        found += [
            Tombstone(DEVICE, hid, when_removed.get(hid, at), NOT_SHARED)
            for hid, at in db.execute(select(Item.hid, Item.updated_at).where(Item.hid.in_(piece)))
        ]
    return found


def _end(taken: dict[str, Taken], old: str) -> str:
    """Return the record that has the place of an item now."""
    at, seen = old, {old}
    while at in taken and taken[at].by not in seen:
        at = taken[at].by
        seen.add(at)
    return at


def _groups_of_one(
    db: Session,
    hids: Collection[str],
    shared: Shared,
    gone: _Gone,
    when_removed: dict[str, datetime],
) -> list[Tombstone]:
    found = []
    for piece in pieces(hids):
        for hid, type_, updated_at in db.execute(
            select(DeviceGroup.hid, DeviceGroup.type, DeviceGroup.updated_at).where(
                DeviceGroup.hid.in_(piece)
            )
        ):
            reason = RETIRED if hid in gone.groups else NOT_SHARED
            at = gone.groups.get(hid) or when_removed.get(hid, updated_at)
            found += [
                one
                for one in _of_group(hid, type_ in (STACK, CLUSTER), at, reason)
                if hid not in (shared.groups if one.entity == DEVICE_GROUP else shared.devices)
            ]
    return found


def _circuits_of_one(
    db: Session, grouped: Layout, ended: dict[str, datetime], shared: Shared
) -> list[Tombstone]:
    """Return the circuits that are active and land on no device of the bundle any more:
    their connection was removed or handed on, or the device it lands on has ended."""
    last: dict[str, datetime] = {}

    def at_the_latest(circuit: str, at: datetime) -> None:
        last[circuit] = max(at, last.get(circuit, at))

    circuit_of = dict(db.execute(select(CircuitDevice.hid, CircuitDevice.circuit_hid)).all())
    left: list[tuple[str, str, str, datetime]] = []
    for event in db.execute(
        select(AuditEvent.record_hid, AuditEvent.at, AuditEvent.changes)
        .where(AuditEvent.record_type == circuit_records.DEVICE_TYPE)
        .order_by(AuditEvent.at, AuditEvent.hid)
    ):
        values = {one["field"]: one for one in event.changes or []}
        if "circuit_hid" in values:
            named = values["circuit_hid"]
            circuit_of[event.record_hid] = named["old"] or named["new"]
        for kind in circuit_records.DEVICE_HOLDERS:
            holder = values.get(kind, {}).get("old")
            if holder and event.record_hid in circuit_of:
                left.append((circuit_of[event.record_hid], kind, holder, event.at))
    now = db.execute(
        select(CircuitDevice.circuit_hid, CircuitDevice.item_hid, CircuitDevice.group_hid)
    ).all()
    item_hids = {hid for _, kind, hid, _ in left if kind == "item_hid"}
    group_hids = {hid for _, kind, hid, _ in left if kind == "group_hid"}
    landing = nodes.devices_for(
        db,
        grouped,
        item_hids | {row.item_hid for row in now if row.item_hid},
        group_hids | {row.group_hid for row in now if row.group_hid},
    )
    for circuit, _, holder, at in left:
        if any(hid in shared.devices or hid in ended for hid in (holder, *landing[holder])):
            at_the_latest(circuit, at)
    for row in now:
        holder = row.item_hid or row.group_hid
        for hid in {holder, *landing[holder]} & set(ended):
            at_the_latest(row.circuit_hid, ended[hid])
    live = set(db.scalars(select(Circuit.hid).where(Circuit.record_status == nodes.ACTIVE)))
    return [
        Tombstone("circuit", hid, at, NOT_SHARED)
        for hid, at in last.items()
        if hid in live and hid not in shared.circuits
    ]


# --- what the audit trail says ---------------------------------------------------------


def _events(db: Session, record_type: str, hids: Collection[str]) -> Iterable[Any]:
    """Return the events of some records of one kind, at most a piece of them."""
    return db.execute(
        select(AuditEvent.record_hid, AuditEvent.at, AuditEvent.changes).where(
            AuditEvent.record_type == record_type, AuditEvent.record_hid.in_(hids)
        )
    )


def _retired_at(db: Session, record_type: str, hids: Collection[str]) -> dict[str, datetime]:
    """Return when each record was retired, the last time. One that a file made so, as it
    was created, has no such event, and is not in what is returned."""
    found: dict[str, datetime] = {}
    for piece in pieces(hids):
        for hid, at in db.execute(
            select(AuditEvent.record_hid, func.max(AuditEvent.at))
            .where(
                AuditEvent.record_type == record_type,
                AuditEvent.record_hid.in_(piece),
                AuditEvent.action == "retire",
            )
            .group_by(AuditEvent.record_hid)
        ):
            found[str(hid)] = at
    return found


def _deletions(db: Session, record_type: str, model: Any) -> Iterable[Any]:
    """Return the events in which records of a kind were deleted.

    The trail is as long as the inventory is old, and the records deleted are few: they
    are found as those it names that are not there, from its index alone.
    """
    named = (
        select(AuditEvent.record_hid)
        .where(
            AuditEvent.record_type == record_type, AuditEvent.record_hid.not_in(select(model.hid))
        )
        .distinct()
    )
    hids = [hid for hid in db.scalars(named) if hid]
    for piece in pieces(hids):
        yield from db.execute(
            select(AuditEvent.record_hid, AuditEvent.at, AuditEvent.changes).where(
                AuditEvent.record_type == record_type,
                AuditEvent.record_hid.in_(piece),
                AuditEvent.action == deleted.ACTION,
            )
        )


def _was(event: Any, name: str) -> Any:
    """Return what a field held before the event of a deletion."""
    return next((one["old"] for one in event.changes or [] if one["field"] == name), None)


def _was_registered(event: Any, system_hid: str) -> bool:
    return any(one["system_hid"] == system_hid for one in _was(event, "registrations") or [])


def _removed_registrations(db: Session, system_hid: str) -> dict[tuple[str, str], datetime]:
    """Return the items and the groups whose registration with a system was removed as a
    mistake, each by the field that named it and its HID, with when."""
    return {
        (kind, _was(event, kind)): event.at
        for event in _deletions(db, systems.REGISTRATION_TYPE, Registration)
        if _was(event, "system_hid") == system_hid
        for kind in systems.HOLDERS
        if _was(event, kind)
    }
