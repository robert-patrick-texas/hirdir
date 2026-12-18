"""The hardware a tool sees, kept beside what the record says (P-336, P-350).

Of an item it is the vendor, the PID and the serial number that were seen, and of a
stack what was seen at each member number. Each is an observation, as `observed_status`
is, set by hand or by a file: nothing of the record changes by it, and it adds nothing
to the catalog. Where it is not what the record says, the record is marked, for a person
to look at: `hardware_differs` and `members_differ`, worked out here when a record is
read. The same marks, in SQL, are in `hirdir.io.fields`, and tests hold the two together.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from hirdir import clock
from hirdir.db.models import (
    CatalogEntry,
    DeviceGroup,
    DeviceGroupMember,
    Item,
    ItemReplacement,
    ObservedMember,
    Vendor,
)
from hirdir.domain import catalog, health, hosting, records
from hirdir.domain.audit import change
from hirdir.domain.errors import Invalid
from hirdir.domain.held import kept_many_while_reading

# What is seen of an item, given together, and the moment it was seen.
HARDWARE = ("observed_vendor", "observed_pid", "observed_serial_number")
HARDWARE_AT = "hardware_observed_at"
FIELDS = (*HARDWARE, HARDWARE_AT)
# What is seen of a stack, written whole, and the moment it was seen.
MEMBERS, MEMBERS_AT = "observed_members", "members_observed_at"
STACK = "stack"
# What a member is seen to be: the words of a stack, and those of a pair of firewalls.
ROLES = ("master", "active", "standby", "member")
# What is said of one member beside its number, and the longest text of each.
SEEN = {"serial_number": 100, "vendor": 200, "pid": 100, "role": 20}
MAX_MEMBERS, MAX_POSITION = 100, 10_000

Why = Literal["other", "not_seen", "not_recorded"]


# --- what is seen, as a change gives it ------------------------------------------------


def _moment(
    fields: Mapping[str, Any],
    name: str,
    what: str,
    zone: str,
    *,
    seen: bool,
    given: bool,
    held: datetime | None,
) -> datetime | None:
    """Return the moment of what was seen, as a change sets it: none where nothing is
    seen, the one given, the one `held` where that is to stay, and now otherwise. `seen`
    says that anything is seen after the change, and `given` that the change says what."""
    at = fields.get(name)
    if at is not None:
        at = health.moment(at, name, zone)
    if not seen:
        if at is not None:
            raise Invalid("nothing is seen at that moment", {name: f"give {what} with it"})
        return None
    if at is None and not given:
        raise Invalid(
            "a moment is not cleared by itself",
            {name: f"clear {what}, and the moment goes with it"},
        )
    return at or held or clock.now()


def hardware(
    fields: Mapping[str, Any], item: Item | None, zone: str, looked_again: bool = True
) -> dict[str, Any]:
    """Return what is seen of an item's hardware and its moment, as a change sets them.

    The vendor, the PID and the serial number are given together: one given alone clears
    the other two, and all three cleared clear the moment. A person who states them again
    as they are has looked again, and the moment is now; a file that does, with no
    moment, has `looked_again` false and changes nothing.
    """
    given = any(name in fields for name in HARDWARE)
    if not given and HARDWARE_AT not in fields:
        return {}
    held = {name: getattr(item, name) if item is not None else None for name in HARDWARE}
    seen = (
        {name: records.clean(fields.get(name), name, item) for name in HARDWARE} if given else held
    )
    stays = item is not None and seen == held and not looked_again
    at = _moment(
        fields,
        HARDWARE_AT,
        "observed_vendor, observed_pid or observed_serial_number",
        zone,
        seen=any(seen.values()),
        given=given,
        held=item.hardware_observed_at if item is not None and stays else None,
    )
    pid, serial = seen["observed_pid"], seen["observed_serial_number"]
    return {
        **seen,
        "observed_pid_key": records.key(pid) if pid else None,
        "observed_serial_key": records.key(serial) if serial else None,
        HARDWARE_AT: at,
    }


def _checked_members(value: Any, before: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Return the members seen of a stack by their numbers, or refuse the list. A text
    that was seen `before` is taken as it is (P-390)."""
    held = {text for one in before for text in one.values()}

    def refuse(said: str) -> Invalid:
        return Invalid("the members that were seen are not acceptable", {MEMBERS: said})

    listed = [] if value is None else value
    if not isinstance(listed, list) or len(listed) > MAX_MEMBERS:
        raise refuse(f"a list of at most {MAX_MEMBERS} members")
    found: dict[int, dict[str, Any]] = {}
    for number, one in enumerate(listed, start=1):
        if not isinstance(one, Mapping) or set(one) - {"position", *SEEN}:
            raise refuse(f"entry {number}: position, {', '.join(SEEN)}, and nothing else")
        position = one.get("position")
        if (
            isinstance(position, bool)
            or not isinstance(position, int)
            or not 0 <= position <= MAX_POSITION
        ):
            raise refuse(f"entry {number}: position is a whole number from 0 to {MAX_POSITION}")
        if position in found:
            raise refuse(f"member {position} is given twice")
        texts = {name: records.stripped(one.get(name)) for name in SEEN}
        for name, text in texts.items():
            if isinstance(text, str) and records.unseen(text) and text not in held:
                raise refuse(f"member {position}: {name} {records.UNSEEN}")
            if text is not None and (not isinstance(text, str) or len(text) > SEEN[name]):
                raise refuse(f"member {position}: {name} is text of at most {SEEN[name]}")
        if texts["role"] is not None:
            texts["role"] = records.key(texts["role"])
            if texts["role"] not in ROLES:
                raise refuse(f"member {position}: role is one of {', '.join(ROLES)}")
        found[position] = {"position": position, **texts}
    return [found[position] for position in sorted(found)]


def members(
    db: Session,
    fields: Mapping[str, Any],
    group: DeviceGroup | None,
    kind: str | None,
    zone: str,
    looked_again: bool = True,
) -> tuple[dict[str, Any], list[dict[str, Any]] | None]:
    """Return the moment the members of a stack were seen, as a change sets it, and what
    was seen, to be kept by `keep_members`: None where the change says nothing of it.

    The list is written whole, and an empty one clears the moment. It is of a stack only:
    a group that is made another type has none. `looked_again` is as it is for `hardware`.
    """
    given = MEMBERS in fields
    held = group.members_observed_at if group is not None else None
    if not given and MEMBERS_AT not in fields:
        return ({MEMBERS_AT: None}, []) if held is not None and kind != STACK else ({}, None)
    before = seen_members(db, [group])[group.hid] if group is not None else []
    seen = _checked_members(fields[MEMBERS], before) if given else before
    at = _moment(
        fields,
        MEMBERS_AT,
        MEMBERS,
        zone,
        seen=bool(seen),
        given=given,
        held=held if seen == before and not looked_again else None,
    )
    if seen and kind != STACK:
        raise Invalid(
            "only a stack is seen to have members",
            {MEMBERS: "what was seen at each member number is recorded on a stack"},
        )
    return {MEMBERS_AT: at}, seen


def seen_members(db: Session, found: Sequence[DeviceGroup]) -> dict[str, list[dict[str, Any]]]:
    """Return what was seen at each member number of each group, by the number: nothing
    is read for a group never observed."""
    seen: dict[str, list[dict[str, Any]]] = {group.hid: [] for group in found}
    watched = [group.hid for group in found if group.members_observed_at is not None]
    if watched:
        columns = [getattr(ObservedMember, name) for name in ("position", *SEEN)]
        rows = db.execute(
            select(ObservedMember.group_hid, *columns)
            .where(ObservedMember.group_hid.in_(watched))
            .order_by(ObservedMember.group_hid, ObservedMember.position)
        )
        for group_hid, *values in rows:
            seen[group_hid].append(dict(zip(("position", *SEEN), values, strict=True)))
    return seen


def says_again(db: Session, group: DeviceGroup, value: Any) -> bool:
    """Say whether the members a change gives are those that were seen already."""
    before = seen_members(db, [group])[group.hid]
    return _checked_members(value, before) == before


def keep_members(
    db: Session, group: DeviceGroup, seen: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Keep what was seen of a stack's members in place of what was kept, as one change of
    the stack. Return the change, or nothing when there is none."""
    before = seen_members(db, [group])[group.hid]
    if seen == before:
        return []
    db.execute(delete(ObservedMember).where(ObservedMember.group_hid == group.hid))
    if seen:
        db.execute(
            insert(ObservedMember),
            [
                {
                    **one,
                    "group_hid": group.hid,
                    "serial_key": records.key(one["serial_number"])
                    if one["serial_number"]
                    else None,
                    "pid_key": records.key(one["pid"]) if one["pid"] else None,
                }
                for one in seen
            ],
        )
    return [change(MEMBERS, before, seen)]


# --- what differs, when a record is read -------------------------------------------------


@dataclass(frozen=True)
class _Model:
    """A model of the catalog and its vendor, as what was seen is held against them."""

    entry: CatalogEntry
    vendor: Vendor

    def is_named(self, vendor: str | None, pid: str) -> bool:
        """Say whether what was seen is this model: its PID or an alias, of its vendor, by
        its name, an alias or its enterprise number, where a vendor was seen."""
        wanted = records.key(pid)
        if wanted != self.entry.pid_key and wanted not in map(records.key, self.entry.pid_aliases):
            return False
        return vendor is None or _is_vendor(self.vendor, vendor)


def _is_vendor(vendor: Vendor, seen: str) -> bool:
    wanted = records.key(seen)
    return (
        wanted == vendor.name_key
        or wanted in map(records.key, vendor.aliases)
        or (vendor.enterprise_number is not None and wanted == str(vendor.enterprise_number))
    )


def _models(db: Session, found: Sequence[Item]) -> dict[str, _Model]:
    """Return the model of each of the items that has one, by its HID: read once for a
    page, which asks what was seen of its items and what differs of each."""

    def read(wanted: set[str]) -> dict[str, _Model]:
        rows = db.execute(
            select(CatalogEntry, Vendor)
            .join(Vendor, Vendor.hid == CatalogEntry.vendor_hid)
            .where(CatalogEntry.hid.in_(wanted))
        )
        return {entry.hid: _Model(entry, vendor) for entry, vendor in rows}

    wanted = {item.catalog_entry_hid for item in found if item.catalog_entry_hid}
    return kept_many_while_reading(db, "models", wanted, read) if wanted else {}


def _is_other(
    item: Item, model: _Model | None, vendor: str | None, pid: str | None, serial: str | None
) -> bool:
    """Say whether what was seen is other hardware than an item is on record: another
    serial number, or another model. A blank on either side is no difference."""
    if serial and item.serial_key and records.key(serial) != item.serial_key:
        return True
    return bool(pid) and model is not None and not model.is_named(vendor, pid)


def differs(db: Session, found: Sequence[Item]) -> dict[str, bool | None]:
    """Say of each item whether the hardware that was seen is not the record's.

    None where nothing was seen, and for an item that is retired or has left the team's
    hands, which nobody is to look at; and for a virtual context, whose hardware is its
    host's (P-251). It is no difference where the item was replaced, and what was seen is
    the item that took its place: the replacement is what the record says of it.
    """
    marks: dict[str, bool | None] = {item.hid: None for item in found}
    seen = [
        item
        for item in found
        if item.hardware_observed_at is not None and item.record_status != "retired"
    ]
    if not seen:
        return marks
    states = hosting.states_in_force(db, seen)
    models = _models(db, seen)
    for item in seen:
        model = models.get(item.catalog_entry_hid or "")
        if states[item.hid] in hosting.OUT_OF_HANDS or (
            model is not None and model.entry.kind == hosting.VIRTUAL_CONTEXT
        ):
            continue
        marks[item.hid] = _is_other(
            item, model, item.observed_vendor, item.observed_pid, item.observed_serial_number
        )
    for hid in _replaced_by_what_was_seen(db, [item for item in seen if marks[item.hid]]):
        marks[hid] = False
    return marks


def _replaced_by_what_was_seen(db: Session, found: Sequence[Item]) -> set[str]:
    """Return which of the items were replaced by the very item that was seen: one that has
    the serial number that was seen, and is of no other model where both are known. They
    are read in one statement, and not at all where no serial number was seen."""
    by_hid = {item.hid: item for item in found if item.observed_serial_key}
    if not by_hid:
        return set()
    rows = db.execute(
        select(ItemReplacement.old_item_hid, Item, CatalogEntry, Vendor)
        .join(Item, Item.hid == ItemReplacement.new_item_hid)
        .outerjoin(CatalogEntry, CatalogEntry.hid == Item.catalog_entry_hid)
        .outerjoin(Vendor, Vendor.hid == CatalogEntry.vendor_hid)
        .where(ItemReplacement.old_item_hid.in_(list(by_hid)))
    )
    came = set()
    for old_hid, new, entry, vendor in rows:
        old = by_hid[old_hid]
        model = _Model(entry, vendor) if entry is not None else None
        if new.serial_key == old.observed_serial_key and not _is_other(
            new, model, old.observed_vendor, old.observed_pid, old.observed_serial_number
        ):
            came.add(old_hid)
    return came


def models_seen(db: Session, found: Sequence[Item]) -> dict[str, CatalogEntry]:
    """Return the model of the catalog that was seen of each item, where the catalog has
    it and it is one alone: the item's own where that is what was seen."""
    models = _models(db, [item for item in found if item.observed_pid])
    named: dict[str, CatalogEntry] = {}
    others: dict[str, tuple[str | None, str]] = {}
    for item in found:
        vendor, pid = item.observed_vendor, item.observed_pid
        if not pid:
            continue
        own = models.get(item.catalog_entry_hid or "")
        if own is not None and own.is_named(vendor, pid):
            named[item.hid] = own.entry
        else:
            others[item.hid] = (vendor, records.key(pid))
    known = _models_named(db, set(others.values()))
    return named | {hid: known[seen] for hid, seen in others.items() if seen in known}


def _models_named(
    db: Session, seen: Collection[tuple[str | None, str]]
) -> dict[tuple[str | None, str], CatalogEntry]:
    """Return the one model of the catalog that each vendor and PID seen name, the vendor
    none where none was seen. One the catalog has not got, or several have, is not there."""
    named = {}
    vendors = list(db.scalars(select(Vendor))) if any(vendor for vendor, _ in seen) else []
    for vendor, pid in seen:
        its = next((one for one in vendors if vendor and _is_vendor(one, vendor)), None)
        if vendor and its is None:
            continue
        entries = catalog.models_named(db, pid, its.hid if its is not None else None)
        if len(entries) == 1:
            named[vendor, pid] = entries[0]
    return named


@dataclass(frozen=True)
class Difference:
    """One place where what was seen of a stack is not its current members: at `position`,
    none for a member on record with no number that was not seen."""

    position: int | None
    reason: Why
    member: Item | None
    model: CatalogEntry | None
    seen: dict[str, Any] | None
    # The current member of the stack that has the serial number seen there, with its
    # number: one that stands at another number than the one on record.
    moved: tuple[int | None, Item] | None = None
    # The model seen there is the member's own.
    own_model: bool = False


def members_differ(db: Session, found: Sequence[DeviceGroup]) -> dict[str, list[Difference] | None]:
    """Return, for each stack, where what was seen is not its current members, by the
    number: None for one never observed, or retired, and for a group of another type.

    A member is held against what was seen at its number, as an item is against its own
    hardware. One with no number is found by its serial number.
    """
    marks: dict[str, list[Difference] | None] = {group.hid: None for group in found}
    watched = [
        group
        for group in found
        if group.type == STACK
        and group.members_observed_at is not None
        and group.record_status != "retired"
    ]
    if not watched:
        return marks
    seen = seen_members(db, watched)
    current: dict[str, list[tuple[int | None, Item]]] = {group.hid: [] for group in watched}
    rows = db.execute(
        select(DeviceGroupMember.group_hid, DeviceGroupMember.position, Item)
        .join(Item, Item.hid == DeviceGroupMember.item_hid)
        .where(DeviceGroupMember.group_hid.in_(list(current)), DeviceGroupMember.left_on.is_(None))
        .order_by(DeviceGroupMember.position, DeviceGroupMember.hid)
    )
    for group_hid, position, item in rows:
        current[group_hid].append((position, item))
    models = _models(db, [item for listed in current.values() for _, item in listed])
    for hid, listed in current.items():
        marks[hid] = _differences(listed, seen[hid], models)
    return marks


@dataclass(frozen=True)
class OnRecord:
    """What the inventory has of what was seen at a number of a stack: the item that has
    its serial number, with its number where it is a current member, or the other stack
    that it is a current member of; and the model."""

    item: Item | None = None
    is_member: bool = False
    position: int | None = None
    model: CatalogEntry | None = None
    stack: DeviceGroup | None = None


def on_record(
    db: Session, differing: Mapping[str, Sequence[Difference] | None]
) -> dict[str, list[OnRecord]]:
    """Say of each difference of each stack, in their order, what the inventory has of what
    was seen there. The items and the models are read once for all of the stacks.

    An item by itself is one that is not retired and alone has the serial number, or, of
    several, alone is of the model seen.
    """
    found = [one for places in differing.values() for one in places or []]
    sought = {
        records.key(one.seen["serial_number"])
        for one in found
        if one.seen and one.seen["serial_number"] and one.moved is None
    }
    holders: dict[str, list[Item]] = {}
    if sought:
        for item in db.scalars(
            select(Item).where(Item.serial_key.in_(sought), Item.record_status != "retired")
        ):
            holders.setdefault(str(item.serial_key), []).append(item)
    models = _models(db, [item for its in holders.values() if len(its) > 1 for item in its])
    named = _models_named(
        db,
        {
            (one.seen["vendor"], records.key(one.seen["pid"]))
            for one in found
            if one.seen and one.seen["pid"] and not one.own_model
        },
    )

    def by_itself(member: Item | None, seen: dict[str, Any]) -> Item | None:
        its = holders.get(records.key(seen["serial_number"]), []) if seen["serial_number"] else []
        if len(its) > 1:
            its = [
                item
                for item in its
                if seen["pid"]
                and (model := models.get(item.catalog_entry_hid or "")) is not None
                and model.is_named(seen["vendor"], seen["pid"])
            ]
        return its[0] if len(its) == 1 and its[0] is not member else None

    stacks = _stacks_of(db, [item for its in holders.values() for item in its])

    def said(one: Difference) -> OnRecord:
        if one.seen is None:
            return OnRecord()
        pid = one.seen["pid"]
        own = one.model if one.own_model else None
        model = own or (named.get((one.seen["vendor"], records.key(pid))) if pid else None)
        if one.moved is not None:
            return OnRecord(one.moved[1], True, one.moved[0], model)
        item = by_itself(one.member, one.seen)
        stack = stacks.get(item.hid) if item is not None else None
        return OnRecord(item, model=model, stack=stack)

    return {hid: [said(one) for one in places or []] for hid, places in differing.items()}


def _stacks_of(db: Session, found: Sequence[Item]) -> dict[str, DeviceGroup]:
    """Return the stack that each of the items is a current member of, by the item's HID: an
    item is in one stack at most."""
    if not found:
        return {}
    rows = db.execute(
        select(DeviceGroupMember.item_hid, DeviceGroup)
        .join(DeviceGroup, DeviceGroup.hid == DeviceGroupMember.group_hid)
        .where(
            DeviceGroupMember.item_hid.in_([item.hid for item in found]),
            DeviceGroupMember.left_on.is_(None),
            DeviceGroup.type == STACK,
            DeviceGroup.record_status != "retired",
        )
    )
    return dict(rows.all())


def _differences(
    listed: Sequence[tuple[int | None, Item]],
    seen: Sequence[dict[str, Any]],
    models: Mapping[str, _Model],
) -> list[Difference]:
    def is_seen_as(position: int | None, item: Item, one: dict[str, Any]) -> bool:
        if position is not None:
            return position == one["position"]
        serial = one["serial_number"]
        return bool(serial) and records.key(serial) == item.serial_key

    def moved(member: Item | None, one: dict[str, Any]) -> tuple[int | None, Item] | None:
        serial = records.key(one["serial_number"]) if one["serial_number"] else None
        if serial is None or (member is not None and member.serial_key == serial):
            return None
        return next((its for its in listed if its[1].serial_key == serial), None)

    found: list[Difference] = []
    recorded: set[int] = set()
    for position, item in listed:
        model = models.get(item.catalog_entry_hid or "")
        entry = model.entry if model is not None else None
        its = [one for one in seen if is_seen_as(position, item, one)]
        recorded.update(one["position"] for one in its)
        if not its:
            found.append(Difference(position, "not_seen", item, entry, None))
        found += [
            Difference(
                one["position"],
                "other",
                item,
                entry,
                one,
                moved(item, one),
                bool(one["pid"])
                and model is not None
                and model.is_named(one["vendor"], one["pid"]),
            )
            for one in its
            if _is_other(item, model, one["vendor"], one["pid"], one["serial_number"])
        ]
    found += [
        Difference(one["position"], "not_recorded", None, None, one, moved(None, one))
        for one in seen
        if one["position"] not in recorded
    ]
    # By the number, and a member with none last.
    return sorted(found, key=lambda one: (one.position is None, one.position or 0))
