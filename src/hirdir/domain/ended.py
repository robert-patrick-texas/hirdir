"""What has ended, as a bundle tells the tools that may hold it: the tombstones (P-352).

A record that is missing from a bundle is not reported, and is never read as retired or
deleted, so whatever ended is said to have, with why: `retired`, `replaced` by what took
its place, `merged` into a stack, `deleted` by an Admin, or `not_shared` any longer. A
tombstone is worked out from what the inventory and its audit trail hold, each time a
bundle is written, and is sent for good: hirdir keeps no list of who has read what, and
a reader passes over a key it never had.

In one bundle a key is a record or a tombstone and never both, and has one tombstone:
`settled` sees to it.
"""

from collections.abc import Callable, Collection, Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import Text, and_, cast, func, or_, select
from sqlalchemy.orm import Session, aliased

from hirdir.db.models import (
    AuditEvent,
    CatalogEntry,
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
    settings,
    systems,
)
from hirdir.domain.nodes import ACTIVE, CLUSTER, STACK, Layout, Nodes, Registrations, pieces

RETIRED = "retired"
REPLACED = "replaced"
MERGED = "merged"
DELETED = "deleted"
NOT_SHARED = "not_shared"
DRAFT = "draft"
DEVICE, DEVICE_GROUP = "device", "device_group"
# How far apart the moment an item was made and that of the state it was made in may be:
# the second is taken first, and the writer's place may be waited for in between.
AS_IT_WAS_MADE = timedelta(minutes=1)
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


# --- what took the place of what -------------------------------------------------------


@dataclass(frozen=True)
class Taken:
    """What took the place of an item, on which day, and when that was entered."""

    by: str
    on: date
    at: datetime
    # The replacement it was, and none for the stack that was made of the item.
    replacement: str | None = None


def places_taken(
    db: Session, grouped: Layout, found: Nodes, held: Registrations | None
) -> dict[str, Taken]:
    """Return each item whose place another record took, by its HID: by its latest
    replacement whose day has come (P-241), or by the stack that was made of it (P-349).

    A replacement within a stack or a cluster managed as one is none: the group is the
    device before it and after. Nor is one of an item that is back: one that came itself
    in a later replacement, or that was put into service after its own (`put_back`). For
    one system, whose registrations are `held`, an item is back while it is registered
    with it, still or again, whoever moved it. A switch that a stack was made of is back
    once it stands alone and is a device by the rules, which are `found`, or is a unit of
    another group.
    """
    rows = _replacements(db)
    within = _within_a_device(db)
    left: dict[str, tuple[int, Taken]] = {}
    came: dict[str, int] = {}
    # The latest comes first.
    for number, (old, one) in enumerate(rows):
        left.setdefault(old, (number, one))
        came.setdefault(one.by, number)

    def came_back(old: str, number: int, one: Taken) -> bool:
        again = came.get(old, number) < number
        # A system that is told of the other still, and not of this one, has the other.
        return again and not (held is not None and held.is_live(one.by))

    taken = {
        old: one
        for old, (number, one) in left.items()
        if one.replacement not in within and not came_back(old, number, one)
    }
    if held is None:
        back = put_back(db, list(taken.items()))
        taken = {old: one for old, one in taken.items() if one.replacement not in back}
    else:
        taken = {old: one for old, one in taken.items() if not held.is_live(old)}
    for made_of, one in _made_into_stacks(db):
        alone = made_of in found.items and (held is None or held.is_live(made_of))
        elsewhere = grouped.part_of.get(made_of, one.by) != one.by
        if alone or elsewhere:
            continue
        if made_of not in taken or taken[made_of].on <= one.on:
            taken[made_of] = one
    return taken


def _replacements(db: Session) -> list[tuple[str, Taken]]:
    """Return the replacements whose day has come, the latest first, but for those of a
    part, such as a power supply, which was no device."""
    return [
        (old, Taken(new, on, at, hid))
        for hid, old, new, on, at in db.execute(
            select(
                ItemReplacement.hid,
                ItemReplacement.old_item_hid,
                ItemReplacement.new_item_hid,
                ItemReplacement.replaced_on,
                ItemReplacement.created_at,
            )
            .join(Item, Item.hid == ItemReplacement.old_item_hid)
            .where(Item.parent_item_hid.is_(None), ItemReplacement.replaced_on <= groups.today(db))
            .order_by(*replacements.latest_first())
        )
    ]


def _made_into_stacks(db: Session) -> Iterator[tuple[str, Taken]]:
    """Yield each item that an active stack was made of, with that stack and the day the
    item joined it."""
    for made_of, stack, joined, at in db.execute(
        select(
            DeviceGroup.made_of_item_hid,
            DeviceGroup.hid,
            func.max(DeviceGroupMember.joined_on),
            DeviceGroup.created_at,
        )
        .join(
            DeviceGroupMember,
            and_(
                DeviceGroupMember.group_hid == DeviceGroup.hid,
                DeviceGroupMember.item_hid == DeviceGroup.made_of_item_hid,
            ),
        )
        .where(DeviceGroup.record_status == ACTIVE)
        .group_by(DeviceGroup.hid, DeviceGroup.made_of_item_hid, DeviceGroup.created_at)
    ):
        yield str(made_of), Taken(stack, joined, at)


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


def put_back(db: Session, replaced: Iterable[tuple[str, Taken]]) -> set[str]:
    """Return the replacements, by HID, after which the item that left was put into
    service again: moved and expected online, on a later day than the replacement's, or
    on that day once it had been entered. It stays so whatever becomes of it next, such
    as a maintenance.

    What says so is the item's own history; or, for a replacement that a file entered,
    the file (`back_in_service`): a load has no history to read it from, and what was
    moved since the load counts as ever. The moment an item's state was last changed says
    it too, but for the moment at which the item was entered in that state: it says
    nothing of when it got it.
    """
    zone = ZoneInfo(settings.time_zone(db))
    of_item: dict[str, list[Taken]] = {}
    for old, one in replaced:
        of_item.setdefault(old, []).append(one)
    told = _told_by_a_file(db, {one.replacement for its in of_item.values() for one in its})
    back = {hid for hid, says in told.items() if says}

    def after(at: datetime, one: Taken, as_made: bool) -> bool:
        day = at.astimezone(zone).date()
        if at > one.at:
            return day >= one.on
        return one.replacement not in told and day > one.on and not as_made

    def seen(hid: str, at: datetime, as_made: bool = False) -> None:
        back.update(str(one.replacement) for one in of_item[hid] if after(at, one, as_made))

    for piece in pieces(of_item):
        for hid, at, made in db.execute(
            select(Item.hid, Item.state_changed_at, Item.created_at).where(
                Item.hid.in_(piece), Item.expected_online.is_(True)
            )
        ):
            if at is not None:
                seen(hid, at, as_made=abs(made - at) <= AS_IT_WAS_MADE)
        for hid, at, _, online in _changes(db, items.RECORD_TYPE, "expected_online", piece):
            if online is True:
                seen(hid, at)
    return back


def back_since(db: Session, found: Sequence[ItemReplacement]) -> set[str]:
    """Return, of some replacements, the HIDs of those whose item that left was put into
    service again since, as a file of them says."""
    return put_back(
        db,
        [
            (one.old_item_hid, Taken(one.new_item_hid, one.replaced_on, one.created_at, one.hid))
            for one in found
        ],
    )


def _told_by_a_file(db: Session, hids: Collection[str | None]) -> dict[str, bool]:
    """Return what the file that entered a replacement said of the item that left: whether
    it was back in service. The event of the entry holds it."""
    return {
        hid: says is True
        for piece in pieces({hid for hid in hids if hid})
        for hid, _, _, says in _changes(
            db, replacements.RECORD_TYPE, replacements.BACK_IN_SERVICE, piece, made=True
        )
    }


def successors(taken: dict[str, Taken], old: str) -> Iterator[str]:
    """Yield what took the place of an item, then what took the place of that, and so on."""
    seen = {old}
    while old in taken and taken[old].by not in seen:
        old = taken[old].by
        seen.add(old)
        yield old


def ended_by_another(taken: dict[str, Taken], takers: Callable[[str], bool]) -> set[str]:
    """Return the items whose place is taken by such a record: what took it, or one further
    on in the line."""
    return {old for old in taken if any(takers(one) for one in successors(taken, old))}


def for_good(
    db: Session, grouped: Layout, taken: dict[str, Taken], found: Nodes, held: Registrations
) -> tuple[set[str], set[str]]:
    """Return, for everybody, the items that are ended by what took their place, and of
    those the ones that are no device for it.

    One is ended once what came has been there, and stays so whatever becomes of that: it
    is a device, which are `found`, or a unit of one, or it has left in its turn, retired,
    released or installed in another. Once it has left and nothing else came, an item that
    is still expected online is a device again, and one in a group a unit of it. While
    what came is bought and not there yet, is a draft, or is due on a day to come, the
    item that is to go stays the device it is.
    """
    came = {one.by for one in taken.values()}
    here = {hid for hid in came if hid in found or grouped.part_of.get(hid, "") in found}
    left: set[str] = set()
    states = (None, *settings.value(db, "count_states"), *items.OUT_OF_HANDS)
    for piece in pieces(came - here):
        for hid, state, parent, counts in db.execute(
            select(
                Item.hid, Item.lifecycle_state, Item.parent_item_hid, nodes.of_a_counted_kind(db)
            )
            .outerjoin(CatalogEntry, CatalogEntry.hid == Item.catalog_entry_hid)
            .where(Item.hid.in_(piece), Item.record_status != DRAFT)
        ):
            # What was a device by the rules, or for its registration. A part is there,
            # whatever it was entered in: a file holds no state of it.
            if (counts and (state in states or parent is not None)) or hid in held:
                left.add(hid)
    once = ended_by_another(taken, (here | left).__contains__)
    alone = once - ended_by_another(taken, here.__contains__)
    once -= {hid for hid in alone if grouped.part_of.get(hid, "") in found}
    in_service = {
        hid
        for piece in pieces(once)
        for hid in db.scalars(
            select(Item.hid).where(Item.hid.in_(piece), Item.expected_online.is_(True))
        )
    }
    here -= alone & (once - in_service)
    return once, ended_by_another(taken, here.__contains__) | (once - in_service)


def replaces(taken: dict[str, Taken], devices: Nodes) -> dict[str, list[str]]:
    """Return, for each device that took a place, the items it took it from and those that
    they had taken it from, the newest first: of two of one day, the one nearer to it in
    the line. None of them is a device of the bundle."""
    came: dict[str, list[tuple[date, datetime, str]]] = {}
    for old, one in taken.items():
        if old not in devices:
            came.setdefault(one.by, []).append((one.on, one.at, old))
    found: dict[str, list[str]] = {}
    for device in came:
        if device not in devices:
            continue
        line: list[tuple[date, int, datetime, str]] = []
        seen, level, steps = {device}, [device], 0
        while level:
            entries = [
                entry for hid in level for entry in came.get(hid, ()) if entry[2] not in seen
            ]
            steps -= 1
            line += [(on, steps, at, old) for on, at, old in entries]
            level = [old for _, _, old in entries]
            seen.update(level)
        found[device] = [old for _, _, _, old in sorted(line, reverse=True)]
    return found


# --- the tombstones --------------------------------------------------------------------


@dataclass(frozen=True)
class Shared:
    """What a bundle holds as records: its devices, and every record by its entity."""

    devices: Nodes
    records: dict[str, set[str]]


def settled(
    found: Iterable[Tombstone],
    taken: dict[str, Taken],
    shared: Shared,
    replaced: Collection[str],
) -> list[Tombstone]:
    """Return the tombstones of a bundle, one at most to a key and none to a record that
    it holds, of those `found`, which come in the order in which a reason is preferred.

    An item that is ended by what took its place, which are `replaced`, is said to be
    that, whatever else became of it.
    """
    kept: dict[tuple[str, str], Tombstone] = {}
    for one in found:
        if one.hid not in shared.records.get(one.entity, ()):
            kept.setdefault((one.entity, one.hid), one)
    for old in replaced:
        if old not in shared.devices:
            one = taken[old]
            kept[(DEVICE, old)] = Tombstone(DEVICE, old, one.at, REPLACED, one.by)
    return list(kept.values())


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


def _of_group(
    hid: str, one_device: bool, at: datetime, reason: str, by: str | None = None
) -> list[Tombstone]:
    """Return what says that a group has ended: as a group, and as the device that a
    stack or a cluster was beside."""
    found = [Tombstone(DEVICE_GROUP, hid, at, reason)]
    return [*found, Tombstone(DEVICE, hid, at, reason, by)] if one_device else found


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
                    Item.record_status == ACTIVE,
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


def _merged(db: Session, grouped: Layout, hids: Collection[str]) -> list[Tombstone]:
    """Return, of some items, those that are units of a stack or of a cluster managed as
    one, each with the group that took it in and since when; and of some stacks, those
    that such a cluster took in, since the last of their members joined it. One that was
    never a device is among them: a reader passes over a key it never had."""
    found = [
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
    stacks = {hid: grouped.part_of[hid] for hid in hids if hid in grouped.whole}
    if stacks:
        joined: dict[str, datetime] = dict(
            db.execute(
                select(DeviceGroupMember.group_hid, func.max(DeviceGroupMember.created_at))
                .where(
                    DeviceGroupMember.group_hid.in_(set(stacks.values())),
                    DeviceGroupMember.left_on.is_(None),
                )
                .group_by(DeviceGroupMember.group_hid)
            ).all()
        )
        found += [Tombstone(DEVICE, hid, joined[by], MERGED, by) for hid, by in stacks.items()]
    return found


# --- for a bundle that everybody reads -------------------------------------------------


def for_everybody(
    db: Session, grouped: Layout, held: Registrations, devices: Nodes
) -> list[Tombstone]:
    """Return what has ended of all that is shared, in the order in which a reason is
    preferred, whether or not another record has the key."""
    found: list[Tombstone] = []
    units: list[tuple[str, datetime]] = []
    for event in _deletions(db, items.RECORD_TYPE, Item):
        if not _was(event, "parent_item_hid"):
            found.append(Tombstone(DEVICE, event.record_hid, event.at, DELETED))
    for event in _deletions(db, groups.RECORD_TYPE, DeviceGroup):
        one_device = _was(event, "type") in (STACK, CLUSTER)
        found += _of_group(event.record_hid, one_device, event.at, DELETED)
        # Its members were parts of it, and are told of at the end as any other.
        units += [(one["item_hid"], event.at) for one in _was(event, "memberships") or []]
    gone = _gone(db)
    found += [Tombstone(DEVICE, hid, at, RETIRED) for hid, at in gone.items.items()]
    for hid, at in gone.groups.items():
        found += _of_group(hid, hid in gone.one_device, at, RETIRED)
    found += _merged(db, grouped, grouped.part_of)
    found += _groups_that_are_no_device(db, grouped, devices)
    found += _items_that_are_no_device(db, set(held.items) - devices.items)
    found += [Tombstone(DEVICE, hid, at, NOT_SHARED) for hid, at in units]
    found += _sites_without_a_code(db)
    for entity, model, record_type in (*OTHERS, (DEVICE_GROUP, DeviceGroup, groups.RECORD_TYPE)):
        drafts = select(model.hid).where(model.record_status == DRAFT)
        found += [
            Tombstone(entity, hid, at, NOT_SHARED)
            for hid, at, was, _ in _changes(db, record_type, "record_status", drafts)
            if was == ACTIVE
        ]
    return found


def _groups_that_are_no_device(db: Session, grouped: Layout, devices: Nodes) -> Iterator[Tombstone]:
    """Yield the groups that may have been a device and are none now: a stack or a cluster
    that has no member that counts, or is a draft again, and one whose type, or how it is
    managed, was changed."""
    rows: dict[str, datetime] = dict(
        db.execute(
            select(DeviceGroup.hid, DeviceGroup.updated_at).where(
                DeviceGroup.record_status != RETIRED
            )
        ).all()
    )
    for hid in grouped.devices - devices.groups:
        yield Tombstone(DEVICE, hid, rows[hid], NOT_SHARED)
    for name, a_device in (
        ("type", (STACK, CLUSTER)),
        ("managed_as", (nodes.ONE, nodes.AND_ITS_OWN)),
        ("record_status", (ACTIVE,)),
    ):
        for hid, at, was, _ in _changes(db, groups.RECORD_TYPE, name, list(rows)):
            if was in a_device:
                yield Tombstone(DEVICE, hid, at, NOT_SHARED)


def _items_that_are_no_device(db: Session, registered: set[str]) -> Iterator[Tombstone]:
    """Yield the items in hand that may have been a device and are none now: one that was
    installed in another, is a draft again, was taken back to a state that does not count,
    is or was in a stack or a cluster, was replaced and is back, or had a registration
    that made it one."""
    counted = list(settings.value(db, "count_states"))
    drafts = select(Item.hid).where(Item.record_status == DRAFT)
    parts = select(Item.hid).where(Item.parent_item_hid.is_not(None))
    uncounted = select(Item.hid).where(
        Item.record_status == ACTIVE, Item.lifecycle_state.not_in(counted)
    )
    for name, among, a_device in (
        ("record_status", drafts, (ACTIVE,)),
        ("parent_item_hid", parts, (None,)),
        # One with no state yet counts.
        ("lifecycle_state", uncounted, [None, *counted]),
    ):
        for hid, at, was, _ in _changes(db, items.RECORD_TYPE, name, among):
            if was in a_device:
                yield Tombstone(DEVICE, hid, at, NOT_SHARED)
    for hid, at in db.execute(
        select(DeviceGroupMember.item_hid, func.max(DeviceGroupMember.updated_at))
        .join(DeviceGroup, DeviceGroup.hid == DeviceGroupMember.group_hid)
        .where(DeviceGroup.type.in_((STACK, CLUSTER)))
        .group_by(DeviceGroupMember.item_hid)
    ):
        yield Tombstone(DEVICE, hid, at, NOT_SHARED)
    for old, one in _replacements(db):
        yield Tombstone(DEVICE, old, one.at, NOT_SHARED)
    for (kind, hid), at in _removed_registrations(db, None).items():
        if kind == "item_hid":
            yield Tombstone(DEVICE, hid, at, NOT_SHARED)
    for piece in pieces(registered):
        for hid, at in db.execute(select(Item.hid, Item.updated_at).where(Item.hid.in_(piece))):
            yield Tombstone(DEVICE, hid, at, NOT_SHARED)


def _sites_without_a_code(db: Session) -> Iterator[Tombstone]:
    """Yield each site that lost its code, without which it is not shared, and the
    locations at it. One that has a code again is a record, unless it is a draft now."""
    sites = select(Site.hid).where(Site.record_status != RETIRED)
    lost = {hid: at for hid, at, was, now in _changes(db, "site", "code", sites) if was and not now}
    for hid, at in lost.items():
        yield Tombstone("site", hid, at, NOT_SHARED)
    for piece in pieces(lost):
        for hid, site_hid in db.execute(
            select(Location.hid, Location.site_hid).where(Location.site_hid.in_(piece))
        ):
            yield Tombstone("location", hid, lost[site_hid], NOT_SHARED)


# --- for a bundle that one system reads ------------------------------------------------


def for_one_system(
    db: Session, system_hid: str, grouped: Layout, held: Registrations, shared: Shared
) -> tuple[list[Tombstone], set[str]]:
    """Return what has ended of all that a system is told of, or was, in the order in
    which a reason is preferred, whether or not another record has the key: the items and
    the groups that have or had a registration with it, and the circuits that landed on
    one of them. Return with it the items and the groups that have or had one."""
    removed = _removed_registrations(db, system_hid)
    ever = {*held.items, *held.groups, *(hid for _, hid in removed)}
    when_removed = {hid: at for (_, hid), at in removed.items()}
    found = []
    for record_type, model in (
        (items.RECORD_TYPE, Item),
        (groups.RECORD_TYPE, DeviceGroup),
    ):
        for event in _deletions(db, record_type, model):
            if event.record_hid not in ever and not _was_registered(event, system_hid):
                continue
            if model is Item:
                found.append(Tombstone(DEVICE, event.record_hid, event.at, DELETED))
            else:
                one_device = _was(event, "type") in (STACK, CLUSTER)
                found += _of_group(event.record_hid, one_device, event.at, DELETED)
    gone = _gone(db)
    found += [Tombstone(DEVICE, hid, gone.items[hid], RETIRED) for hid in ever & set(gone.items)]
    for hid in ever & set(gone.groups):
        found += _of_group(hid, hid in gone.one_device, gone.groups[hid], RETIRED)
    found += _merged(db, grouped, ever & set(grouped.part_of))
    retyped = {
        hid
        for piece in pieces(ever)
        for hid, _, was, _ in _changes(db, groups.RECORD_TYPE, "type", piece)
        if was in (STACK, CLUSTER)
    }
    for piece in pieces(ever):
        # A part of another item, a draft, one whose registration was a mistake or went on
        # with the node, and a group that is no device.
        found += [
            Tombstone(DEVICE, hid, when_removed.get(hid, at), NOT_SHARED)
            for hid, at in db.execute(select(Item.hid, Item.updated_at).where(Item.hid.in_(piece)))
        ]
        for hid, type_, at in db.execute(
            select(DeviceGroup.hid, DeviceGroup.type, DeviceGroup.updated_at).where(
                DeviceGroup.hid.in_(piece)
            )
        ):
            one_device = type_ in (STACK, CLUSTER) or hid in retyped
            found += _of_group(hid, one_device, when_removed.get(hid, at), NOT_SHARED)
    ended = {
        one.hid: one.at
        for one in reversed(found)
        if one.entity == DEVICE and one.hid not in shared.devices
    }
    return found + _circuits_of_one(db, grouped, ended, shared), ever


def _circuits_of_one(
    db: Session, grouped: Layout, ended: dict[str, datetime], shared: Shared
) -> list[Tombstone]:
    """Return the circuits that are active and land on no device of the bundle any more:
    their connection was removed or handed on, the device it lands on has ended, or it has
    left the group that the circuit lands on."""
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
    group_hids = {hid for _, kind, hid, _ in left if kind == "group_hid"}
    group_hids |= {row.group_hid for row in now if row.group_hid}
    former = [
        row
        for piece in pieces(group_hids - grouped.devices)
        for row in db.execute(
            select(
                DeviceGroupMember.group_hid,
                DeviceGroupMember.item_hid,
                DeviceGroupMember.updated_at,
            ).where(DeviceGroupMember.group_hid.in_(piece), DeviceGroupMember.left_on.is_not(None))
        )
    ]
    item_hids = {hid for _, kind, hid, _ in left if kind == "item_hid"}
    item_hids |= {row.item_hid for row in now if row.item_hid} | {row.item_hid for row in former}
    landing = nodes.devices_for(db, grouped, item_hids, group_hids)

    def told_of(holder: str) -> bool:
        return any(hid in shared.devices or hid in ended for hid in (holder, *landing[holder]))

    out_of: dict[str, datetime] = {}
    for row in former:
        if told_of(row.item_hid):
            out_of[row.group_hid] = max(row.updated_at, out_of.get(row.group_hid, row.updated_at))
    for circuit, _, holder, at in left:
        if holder in out_of or told_of(holder):
            at_the_latest(circuit, at)
    for row in now:
        holder = row.item_hid or row.group_hid
        for hid in {holder, *landing[holder]} & set(ended):
            at_the_latest(row.circuit_hid, ended[hid])
        if holder in out_of:
            at_the_latest(row.circuit_hid, out_of[holder])
    live = set(db.scalars(select(Circuit.hid).where(Circuit.record_status == ACTIVE)))
    return [Tombstone("circuit", hid, at, NOT_SHARED) for hid, at in last.items() if hid in live]


# --- what the audit trail says ---------------------------------------------------------


def _changes(
    db: Session, record_type: str, name: str, among: Any, *, made: bool = False
) -> Iterator[tuple[str, datetime, Any, Any]]:
    """Yield each change of one field of some records, the earliest first: the record's
    HID, when, and what the field held before and after. `among` is the HIDs, or the
    statement that gives them. With `made`, what the record was made with in its place."""
    entry = AuditEvent.action == "create"
    for event in db.execute(
        select(AuditEvent.record_hid, AuditEvent.at, AuditEvent.changes)
        .where(
            AuditEvent.record_type == record_type,
            AuditEvent.record_hid.in_(among),
            entry if made else ~entry,
            AuditEvent.action != deleted.ACTION,
            # Only the events that name the field are read: a trail is mostly of others.
            cast(AuditEvent.changes, Text).like(f'%"{name}"%'),
        )
        .order_by(AuditEvent.at, AuditEvent.hid)
    ):
        for one in event.changes:
            if one["field"] == name and one["old"] != one["new"]:
                yield event.record_hid, event.at, one["old"], one["new"]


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


def _removed_registrations(db: Session, system_hid: str | None) -> dict[tuple[str, str], datetime]:
    """Return the items and the groups whose registration with a system, or with any, was
    removed as a mistake, each by the field that named it and its HID, with when."""
    return {
        (kind, _was(event, kind)): event.at
        for event in _deletions(db, systems.REGISTRATION_TYPE, Registration)
        if system_hid is None or _was(event, "system_hid") == system_hid
        for kind in systems.HOLDERS
        if _was(event, kind)
    }
