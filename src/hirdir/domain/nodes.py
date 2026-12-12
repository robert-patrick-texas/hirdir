"""Which records another tool knows as a device: the managed nodes (P-329, P-352).

A device is one thing a person signs in to, a monitoring tool polls and a map draws: an
item that stands alone, or a stack or a cluster that is managed as one, whose members
are then its parts. A cluster managed as its members is no device, and each of its
members is one that names the cluster; managed as both, it is a device beside them.

For a bundle that everybody may read, the devices are what hirdir counts as managed
nodes, by the settings `count_kinds` and `count_states`, as `GET /reports/summary`
counts them, and whatever is registered with a system. For a bundle written for one
system they are what is registered with that system, whatever the settings say, and what
was, with a registration that is `removed`. A minor item, a draft and what has left the
team's hands are never devices.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from hirdir.db.models import (
    CatalogEntry,
    DeviceGroup,
    DeviceGroupMember,
    ExternalSystem,
    Item,
    Registration,
)
from hirdir.domain import groups, items, settings, systems

ONE, _, AND_ITS_OWN = groups.MANAGED_AS
STACK, CLUSTER = "stack", "cluster"
# What an item with no model counts as, as the reports count it.
NO_MODEL = "hardware"
ACTIVE = "active"
PIECE = 500


@dataclass(frozen=True)
class Layout:
    """How the items are grouped into devices, of the groups that are active: a draft
    stack is not one device on the network yet."""

    # Every group that can be a device: a stack, and a cluster managed as one or as both.
    devices: set[str] = field(default_factory=set)
    # The groups whose members are parts: a stack, and a cluster managed as one.
    whole: set[str] = field(default_factory=set)
    # An item that is a part, with the one stack or cluster it is a unit of; and a stack
    # that a cluster took in, every member of it a unit of the cluster, with that cluster.
    part_of: dict[str, str] = field(default_factory=dict)
    # An item or a stack in a cluster managed as its members, with that cluster.
    cluster_of: dict[str, str] = field(default_factory=dict)


def layout(db: Session) -> Layout:
    """Return how the items are grouped now. In a cluster managed as one, an item is a
    part of the cluster, and otherwise of its stack, as the reports count it: where a
    cluster has one member of a stack and not the others, both are devices, and the member
    is a unit of the cluster alone."""
    found = Layout()
    for hid, type_, managed_as in db.execute(
        select(DeviceGroup.hid, DeviceGroup.type, DeviceGroup.managed_as).where(
            DeviceGroup.record_status == ACTIVE, DeviceGroup.type.in_((STACK, CLUSTER))
        )
    ):
        if type_ == STACK or (managed_as or ONE) == ONE:
            found.whole.add(hid)
        if hid in found.whole or managed_as == AND_ITS_OWN:
            found.devices.add(hid)
    members = db.execute(
        select(DeviceGroupMember.item_hid, DeviceGroup.hid, DeviceGroup.type)
        .join(DeviceGroup, DeviceGroup.hid == DeviceGroupMember.group_hid)
        .where(
            DeviceGroupMember.left_on.is_(None),
            DeviceGroup.record_status == ACTIVE,
            DeviceGroup.type.in_((STACK, CLUSTER)),
        )
        # The clusters come first.
        .order_by(DeviceGroup.type, DeviceGroup.hid, DeviceGroupMember.hid)
    )
    whole_in: dict[str, set[str]] = {}
    for item_hid, group_hid, type_ in members:
        if group_hid in found.whole:
            found.part_of.setdefault(item_hid, group_hid)
        else:
            found.cluster_of.setdefault(item_hid, group_hid)
        if type_ == STACK and item_hid in found.cluster_of:
            found.cluster_of.setdefault(group_hid, found.cluster_of[item_hid])
        if type_ == STACK:
            whole_in.setdefault(group_hid, set()).add(found.part_of[item_hid])
    found.part_of.update(
        (stack, next(iter(takers)))
        for stack, takers in whole_in.items()
        if len(takers) == 1 and stack not in takers
    )
    return found


# --- what is registered ---------------------------------------------------------------


@dataclass(frozen=True)
class Registered:
    """One registration, with the short name of its system."""

    system: str
    external_id: str | None
    status: str
    confirmed_at: datetime | None
    # Whether another record is registered under its ID now: a registration that a
    # replacement ended, of which the one that goes on is sent.
    passed_on: bool


@dataclass(frozen=True)
class Registrations:
    """The registrations of the items and of the groups, by the HID of each."""

    items: dict[str, list[Registered]] = field(default_factory=dict)
    groups: dict[str, list[Registered]] = field(default_factory=dict)

    def __contains__(self, hid: str) -> bool:
        return hid in self.items or hid in self.groups

    def sent(self, hid: str) -> list[Registered]:
        """Return the registrations of a record that another tool is told of."""
        its = self.items.get(hid) or self.groups.get(hid) or []
        return [one for one in its if not one.passed_on]

    def is_live(self, hid: str) -> bool:
        """Say whether a record has a registration that nobody ended."""
        return any(one.status != systems.REMOVED for one in self.sent(hid))

    def live(self) -> Registrations:
        """Return the registrations of the records that have a live one."""
        return Registrations(
            {hid: its for hid, its in self.items.items() if self.is_live(hid)},
            {hid: its for hid, its in self.groups.items() if self.is_live(hid)},
        )


def a_registered_system(system_hid: str | None = None) -> Any:
    """Return the condition that a system is one that a bundle tells of: a registered
    one, not retired, that has the short name a bundle calls it by; or that it is the
    one the bundle is for."""
    if system_hid is not None:
        return ExternalSystem.hid == system_hid
    return (
        (ExternalSystem.integration == "registered")
        & (ExternalSystem.record_status != "retired")
        & ExternalSystem.short_name.is_not(None)
    )


def registrations(db: Session, system_hid: str | None = None) -> Registrations:
    """Return the registrations with every registered system, or with one."""
    rows = db.execute(
        select(
            Registration.item_hid,
            Registration.group_hid,
            Registration.external_id,
            Registration.status,
            Registration.confirmed_at,
            ExternalSystem.short_name,
        )
        .join(ExternalSystem, ExternalSystem.hid == Registration.system_hid)
        .where(a_registered_system(system_hid))
        .order_by(ExternalSystem.short_name, Registration.hid)
    ).all()
    live = {
        (row.short_name, row.external_id)
        for row in rows
        if row.external_id is not None and row.status != systems.REMOVED
    }
    found = Registrations()
    for row in rows:
        whose = found.items if row.item_hid is not None else found.groups
        whose.setdefault(row.item_hid or row.group_hid, []).append(
            Registered(
                system=row.short_name,
                external_id=row.external_id,
                status=row.status,
                confirmed_at=row.confirmed_at,
                passed_on=row.status == systems.REMOVED
                and (row.short_name, row.external_id) in live,
            )
        )
    return found


# --- which records are devices ---------------------------------------------------------


@dataclass(frozen=True)
class Nodes:
    """The items and the groups that are devices."""

    items: set[str]
    groups: set[str]

    def __contains__(self, hid: str) -> bool:
        return hid in self.items or hid in self.groups


def _in_hand() -> Any:
    """Return the condition that an item may be a device: a major item, active, that has
    not left the team's hands."""
    return (
        Item.parent_item_hid.is_(None)
        & (Item.record_status == ACTIVE)
        & or_(Item.lifecycle_state.is_(None), Item.lifecycle_state.not_in(items.OUT_OF_HANDS))
    )


def of_a_counted_kind(db: Session) -> Any:
    """Return the condition that an item is of a kind that counts, with its model joined."""
    kinds = list(settings.value(db, "count_kinds"))
    return func.coalesce(CatalogEntry.kind, NO_MODEL).in_(kinds)


def counted(db: Session, grouped: Layout) -> Nodes:
    """Return what hirdir counts as managed nodes."""
    hids = db.scalars(
        select(Item.hid)
        .outerjoin(CatalogEntry, CatalogEntry.hid == Item.catalog_entry_hid)
        .where(
            _in_hand(),
            or_(
                Item.lifecycle_state.is_(None),
                Item.lifecycle_state.in_(list(settings.value(db, "count_states"))),
            ),
            of_a_counted_kind(db),
        )
    ).all()
    found = Nodes({hid for hid in hids if hid not in grouped.part_of}, set())
    for hid in hids:
        if hid in grouped.part_of:
            found.groups.add(grouped.part_of[hid])
        # A cluster that is a device of its own, beside its members.
        cluster = grouped.cluster_of.get(hid)
        if cluster is not None and cluster in grouped.devices:
            found.groups.add(cluster)
    return found


def registered(db: Session, grouped: Layout, held: Registrations) -> Nodes:
    """Return the devices among what is registered."""
    in_hand = set(
        db.scalars(
            select(Item.hid).where(
                _in_hand(), Item.hid.in_(select(Registration.item_hid).distinct())
            )
        )
    )
    return Nodes(
        {
            hid
            for hid in held.items
            if hid in in_hand and hid not in grouped.part_of and held.sent(hid)
        },
        {
            hid
            for hid in held.groups
            if hid in grouped.devices and hid not in grouped.part_of and held.sent(hid)
        },
    )


def devices_for(
    db: Session, grouped: Layout, item_hids: Collection[str], group_hids: Collection[str]
) -> dict[str, list[str]]:
    """Return, for items and groups by HID, the devices that each is or belongs to.

    An item is what the item at the top of its line is a part of, or is that item. A
    group that is no device, such as a pair of routers, is each of its current members.
    Whether a bundle holds the device is for the bundle to say.
    """
    apart = [hid for hid in group_hids if hid not in grouped.devices]
    members: dict[str, list[str]] = {hid: [] for hid in apart}
    for piece in pieces(apart):
        for group_hid, item_hid in db.execute(
            select(DeviceGroupMember.group_hid, DeviceGroupMember.item_hid)
            .where(DeviceGroupMember.group_hid.in_(piece), DeviceGroupMember.left_on.is_(None))
            .order_by(DeviceGroupMember.position, DeviceGroupMember.hid)
        ):
            members[group_hid].append(item_hid)
    tops: dict[str, str] = {}
    for piece in pieces({*item_hids, *(hid for its in members.values() for hid in its)}):
        found = list(db.scalars(select(Item).where(Item.hid.in_(piece))))
        for hid, line in items.lines_above(db, found).items():
            tops[hid] = line[-1].hid if line else hid

    def device(hid: str) -> str:
        top = tops.get(hid, hid)
        return grouped.part_of.get(top, top)

    return (
        {hid: [device(hid)] for hid in item_hids}
        | {hid: [grouped.part_of.get(hid, hid)] for hid in group_hids if hid in grouped.devices}
        | {hid: list(dict.fromkeys(map(device, its))) for hid, its in members.items()}
    )


def pieces(hids: Collection[str]) -> list[Sequence[str]]:
    """Return HIDs in order, as many at a time as one statement names."""
    ordered = sorted(hids)
    return [ordered[start : start + PIECE] for start in range(0, len(ordered), PIECE)]
