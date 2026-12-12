"""The bundle of random inventories, and of the same inventories loaded again (P-352).

An inventory is made by the rules themselves, a step at a time, on days that go by: items
are entered, moved, replaced, stacked, registered and retired, in whatever order the seed
gives. After each few steps the whole bundle, and that of the one system, are held to the
contract's own checker and to what no checker knows: what the summary counts is there, or
the device that took its place is; and what was a device is one still, or has ended.

Then everything is exported, the inventory is emptied, and the files are loaded. What is
shared is as it was: a load has no history, so what a replacement ended, and what it did
not, must be read from what the files say.
"""

import json
import random
from collections.abc import Callable
from datetime import UTC, datetime, timedelta, tzinfo
from pathlib import Path
from typing import Any, Self

import pytest
from sqlalchemy.orm import Session

from hirdir import clock
from hirdir.auth.roles import Role
from hirdir.db.models import DeviceGroup, Item
from hirdir.domain import audit, groups, items, nodes, replacements, reset, systems
from hirdir.domain.errors import DomainError
from hirdir.io import bundle, examples, exports
from tests.api.sharing import check

SYSTEM = audit.SYSTEM
STATES: tuple[dict[str, Any], ...] = (
    {},
    {"lifecycle_state": "Purchased"},
    {"lifecycle_state": "Prod", "disposition": "Production", "expected_online": True},
    {"lifecycle_state": "Prod", "disposition": "Production", "expected_online": True},
)
MOVES = ("Delivered", "Assigned", "Test", "Prod", "Prod", "Down", "Pending-Removal", "Released")
ROLES = {"stack": ("master", "member"), "cluster": ("active", "member")}


class Days(datetime):
    """The clock of a test: it stands still until it is moved on."""

    at = datetime(2026, 3, 2, 9, tzinfo=UTC)

    @classmethod
    def now(cls, tz: tzinfo | None = None) -> Self:
        cls.at += timedelta(milliseconds=1)
        return cls.fromisoformat(cls.at.astimezone(tz).isoformat())


@pytest.fixture
def days(monkeypatch: pytest.MonkeyPatch) -> type[Days]:
    monkeypatch.setattr(Days, "at", Days.at)
    monkeypatch.setattr(clock, "datetime", Days)
    return Days


class Inventory:
    """An inventory that a seed makes, by the rules: what they refuse is not done."""

    def __init__(self, db: Session, seed: int, days: type[Days]) -> None:
        self.db, self.dice, self.days = db, random.Random(seed), days  # noqa: S311
        self.items: list[str] = []
        self.groups: list[str] = []
        fields = {"name": "vakr", "integration": "registered"}
        self.system = systems.create_system(db, SYSTEM, fields).hid
        db.commit()

    def step(self) -> None:
        """Do one thing, some hours after the last."""
        self.days.at += timedelta(hours=self.dice.choice((0, 1, 5, 30)))
        does = (self.enter, self.move, self.replace, self.group, self.join, self.leave)
        also = (self.manage, self.stack, self.register, self.retire, self.install)
        what: Callable[[], None] = self.dice.choice((*does, self.move, self.replace, *also))
        try:
            what()
            self.db.commit()
        except DomainError:
            self.db.rollback()
        self.db.expire_all()

    def some(self, hids: list[str]) -> str:
        return self.dice.choice(hids) if hids else ""

    def enter(self) -> None:
        name = f"sw-{len(self.items)}"
        status = self.dice.choice(("active", "active", "active", "draft"))
        fields = {"name": name, "record_status": status, **self.dice.choice(STATES)}
        self.items.append(items.create_item(self.db, SYSTEM, fields).hid)

    def move(self) -> None:
        item, to = items.get_item(self.db, self.some(self.items)), self.dice.choice(MOVES)
        items.transition(
            self.db, SYSTEM, item.hid, item.row_version, to=to, role=Role.ADMIN, reason=None
        )

    def replace(self) -> None:
        item = items.get_item(self.db, self.some(self.items))
        today = groups.today(self.db)
        day = self.dice.choice((today, today, today - timedelta(60), today + timedelta(60)))
        if groups.memberships_of(self.db, [item.hid])[item.hid]:
            # A file of members is refused where one of an item, or of a group, that is
            # retired ends on a day ahead.
            day = min(day, today)
        new: dict[str, Any] = {"new_item_hid": self.some(self.items)}
        if self.dice.random() < 0.6:
            name = f"sw-{len(self.items)}"
            new = {"new_item": {"name": name, **self.dice.choice(STATES)}}
        made = replacements.replace(
            self.db,
            SYSTEM,
            item.hid,
            item.row_version,
            reason="rma",
            replaced_on=day,
            keep_registrations=self.dice.random() < 0.3,
            **new,
        )
        if made.new_item_hid not in self.items:
            self.items.append(made.new_item_hid)

    def group(self) -> None:
        type_ = self.dice.choice(("stack", "cluster"))
        managed = {"managed_as": self.dice.choice(groups.MANAGED_AS)} if type_ == "cluster" else {}
        fields = {"type": type_, "name": f"group {len(self.groups)}", **managed}
        self.groups.append(groups.create_group(self.db, SYSTEM, fields).hid)

    def join(self) -> None:
        group = groups.get_group(self.db, self.some(self.groups))
        its = groups.current_members(self.db, group.hid)
        role = ROLES[group.type][1 if its else 0]
        member = {"item_hid": self.some(self.items), "role": role}
        groups.add_members(self.db, SYSTEM, group.hid, [member])

    def leave(self) -> None:
        its = groups.current_members(self.db, self.some(self.groups))
        if its:
            one = self.dice.choice(its)
            day = {"left_on": max(one.joined_on, groups.today(self.db))}
            groups.update_member(self.db, SYSTEM, one.group_hid, one.hid, None, day)

    def manage(self) -> None:
        group = groups.get_group(self.db, self.some(self.groups))
        managed = {"managed_as": self.dice.choice(groups.MANAGED_AS)}
        groups.update_group(self.db, SYSTEM, group.hid, group.row_version, managed)

    def stack(self) -> None:
        item = items.get_item(self.db, self.some(self.items))
        name = f"group {len(self.groups)}"
        made = groups.make_stack(self.db, SYSTEM, item.hid, item.row_version, name)
        self.groups.append(made.hid)

    def register(self) -> None:
        whose = self.dice.choice(("item_hid", "item_hid", "group_hid"))
        hid = self.some(self.items if whose == "item_hid" else self.groups)
        known = systems.find_registration(self.db, self.system, whose, hid)
        if known is None:
            fields = {"system_hid": self.system, whose: hid, "external_id": f"v-{hid}"}
            systems.create_registration(self.db, SYSTEM, fields)
        else:
            status = "pending" if known.status == "removed" else "removed"
            fields = {"status": status}
            systems.update_registration(self.db, SYSTEM, known.hid, known.row_version, fields)

    def retire(self) -> None:
        if self.dice.random() < 0.7:
            item = items.get_item(self.db, self.some(self.items))
            items.retire_item(self.db, SYSTEM, item.hid, item.row_version)
        else:
            group = groups.get_group(self.db, self.some(self.groups))
            groups.retire_group(self.db, SYSTEM, group.hid, group.row_version)

    def install(self) -> None:
        item = items.get_item(self.db, self.some(self.items))
        fields = {"parent_item_hid": self.some(self.items)}
        items.update_item(self.db, SYSTEM, item.hid, item.row_version, fields)

    # --- what is held

    def written(self, system: str | None = None) -> dict[str, Any]:
        text = "".join(bundle.Bundle(self.db, system).written())
        self.db.expire_all()
        return json.loads(text)


def _keys(found: dict[str, Any]) -> tuple[set[str], dict[str, dict[str, Any]]]:
    """Return the keys of the devices of a bundle, and the tombstones of devices by key."""
    ended = {one["id"]: one for one in found["tombstones"] if one["entity"] == "device"}
    return {one["id"] for one in found["devices"]}, ended


def _in_its_place(ended: dict[str, dict[str, Any]], hid: str) -> str:
    """Return what has the place of a device now, by what its tombstones say."""
    while hid in ended and ended[hid]["reason"] in ("replaced", "merged"):
        hid = ended[hid]["replaced_by"]
    return hid


def _held(db: Session, whole: dict[str, Any], before: set[str]) -> set[str]:
    """Hold the whole bundle to what it says of the inventory. Return every key it tells
    of, as a device or as ended."""
    devices, ended = _keys(whole)
    counted = nodes.counted(db, nodes.layout(db))
    for hid in counted.items | counted.groups:
        assert hid in devices or ended[hid]["reason"] == "replaced", "a node in hand is missing"
        assert _in_its_place(ended, hid) in devices, "nothing has the place of a node in hand"
    for one in whole["devices"]:
        for old in one.get("replaces", []):
            assert _in_its_place(ended, old) == one["id"], "one that it did not replace"
    units = [unit["id"] for group in whole["device_groups"] for unit in group.get("members", [])]
    assert len(units) == len(set(units)), "a unit in two groups"
    assert devices.isdisjoint(units), "a unit that is a device"
    assert before <= devices | set(ended), "one that went missing with no word"
    return devices | set(ended)


def _loaded_again(db: Session, folder: Path) -> None:
    """Export everything, empty the inventory, and load the files."""
    for name in examples.LOADED:
        text = exports.text_of(db, exports.whole(db, name))
        (folder / examples.file_name(name)).write_text(text, encoding="utf-8")
    reset.clear_inventory(db, SYSTEM, "none")
    db.commit()
    assert db.query(Item).count() == db.query(DeviceGroup).count() == 0
    examples.load(db, folder)
    db.expire_all()


# What ended by what is on record, and not by what the audit trail alone remembers: an
# inventory that was loaded has no past.
ON_RECORD = ("retired", "replaced", "merged")


def _shared(found: dict[str, Any]) -> dict[str, Any]:
    """Return what a bundle says but for when."""
    names = ("devices", "device_groups")
    records = {
        name: {one["id"]: {**one, "updated_at": None} for one in found[name]} for name in names
    }
    ended = {
        (one["entity"], one["id"]): (one["reason"], one.get("replaced_by"))
        for one in found["tombstones"]
        if one["reason"] in ON_RECORD
    }
    return {**records, "ended": ended}


def _differences(then: dict[str, Any], now: dict[str, Any]) -> list[Any]:
    """Return what differs of two bundles, for a person to read."""
    return [
        (part, key, then[part].get(key), now[part].get(key))
        for part in then
        for key in then[part] | now[part]
        if then[part].get(key) != now[part].get(key)
    ]


@pytest.mark.parametrize("seed", range(12))
def test_a_random_inventory_is_shared_whole_and_so_is_one_that_was_loaded(
    db: Session, days: type[Days], tmp_path: Path, seed: int
) -> None:
    made = Inventory(db, seed, days)
    told: set[str] = set()
    for step in range(90):
        made.step()
        if step % 6 == 5:
            told = _held(db, made.written(), told)
    before = {system: made.written(system) for system in (None, made.system)}
    for found in before.values():
        check(json.dumps(found), tmp_path)

    days.at += timedelta(days=1)
    _loaded_again(db, tmp_path)
    for system, found in before.items():
        then, now = _shared(found), _shared(made.written(system))
        assert now == then, _differences(then, now)


def test_two_that_swapped_places_on_one_day_are_as_they_were_once_loaded(
    db: Session, days: type[Days], tmp_path: Path
) -> None:
    """The later replacement is the later one still: the file has them in that order, and
    not by the names of the items, as the list is sorted."""
    made = Inventory(db, 0, days)
    fields = {"lifecycle_state": "Prod", "disposition": "Production", "expected_online": True}
    first, second = (
        items.create_item(db, SYSTEM, {"name": name, **fields}).hid for name in ("z", "a")
    )
    for old, new in ((first, second), (second, first)):
        version = items.get_item(db, old).row_version
        replacements.replace(db, SYSTEM, old, version, reason="rma", new_item_hid=new)
    db.commit()
    before = made.written()
    assert [one["id"] for one in before["devices"]] == [first]
    days.at += timedelta(days=1)
    _loaded_again(db, tmp_path)
    assert _shared(made.written()) == _shared(before)
