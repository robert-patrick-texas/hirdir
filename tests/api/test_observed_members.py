"""The members a tool sees in a stack, kept beside those on record (P-336, P-350).

What was seen is a list, written whole and audited as one field. `members_differ` says
where it is not the current members, and nothing of the stack or of its members changes.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, update
from sqlalchemy.orm import Session
from typer.testing import CliRunner

from hirdir.api import shapes
from hirdir.cli import client as cli_client
from hirdir.cli.main import app
from hirdir.db.models import CatalogEntry, DeviceGroup, ObservedMember
from hirdir.domain import groups, hosting
from hirdir.io import fields
from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files, changes, counts, table

SEEN = "2026-11-02T15:00:00Z"
LATER = "2026-11-03T15:00:00Z"
NOTHING = {"serial_number": None, "vendor": None, "pid": None, "role": None}


def _at(position: int, serial: str | None = None, **more: Any) -> dict[str, Any]:
    return {"position": position, **NOTHING, "serial_number": serial, **more}


class Lab:
    """A stack of three switches of one model, `FOC0000X001` to `FOC0000X003`, at 1 to 3."""

    def __init__(self, make: Maker) -> None:
        self.make = make
        cisco = make.vendor("Cisco", aliases=["Cisco Systems"])
        self.model = make.entry(cisco, "C9300-48P")
        self.switches = [
            make.item(
                catalog_entry_hid=self.model["hid"],
                serial_number=f"FOC0000X00{number}",
                name=f"site2-sw-0{number}",
            )
            for number in (1, 2, 3)
        ]
        self.stack = make.stack("site2-stack-01", self.switches)

    def get(self) -> dict[str, Any]:
        return self.make.get(f"/device-groups/{self.stack['hid']}")

    def patch(self, expect: int = 200, **fields: Any) -> dict[str, Any]:
        body = {"row_version": self.get()["row_version"], **fields}
        return self.make.patch(f"/device-groups/{self.stack['hid']}", body, expect)

    def see(self, *seen: dict[str, Any], **more: Any) -> dict[str, Any]:
        return self.patch(observed_members=list(seen), **more)

    def as_recorded(self) -> list[dict[str, Any]]:
        return [_at(number, f"FOC0000X00{number}", pid="C9300-48P") for number in (1, 2, 3)]

    def listed(self, condition: str, **more: Any) -> list[str]:
        page = self.make.get("/device-groups", filter=condition, **more)
        return [row["name"] for row in page["items"]]


@pytest.fixture
def lab(make: Maker) -> Lab:
    return Lab(make)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _differ(stack: dict[str, Any]) -> list[tuple[Any, ...]] | None:
    """What differs, short: the number, the reason, who is on record, and what was seen."""
    if stack["members_differ"] is None:
        return None
    return [
        (
            one["position"],
            one["reason"],
            one["member"] and one["member"]["name"],
            one["seen"] and one["seen"]["serial_number"],
        )
        for one in stack["members_differ"]
    ]


# --- what is seen, by hand ---------------------------------------------------------------


def test_a_stack_never_observed_says_nothing(lab: Lab) -> None:
    found = lab.get()
    assert (found["observed_members"], found["members_observed_at"]) == ([], None)
    assert (found["members_differ"], found["review"]) == (None, [])
    assert lab.listed("members_differ:empty:true") == ["site2-stack-01"]


def test_the_members_seen_are_kept_by_number_and_change_nothing_of_the_stack(lab: Lab) -> None:
    before, members = lab.get(), lab.make.members(lab.stack)
    items = [lab.make.get(f"/items/{one['hid']}") for one in lab.switches]

    after = lab.see(
        _at(3, "FOC0000X900", vendor="Nobody Known", pid="NEW-1", role="member"),
        _at(1, "FOC0000X001", role="master"),
        members_observed_at=SEEN,
    )

    assert after["observed_members"] == [
        _at(1, "FOC0000X001", role="master"),
        _at(3, "FOC0000X900", vendor="Nobody Known", pid="NEW-1", role="member"),
    ]
    assert after["members_observed_at"] == SEEN
    assert after["members_differ"] == [
        {
            "position": 2,
            "reason": "not_seen",
            "member": {
                "hid": lab.switches[1]["hid"],
                "name": "site2-sw-02",
                "serial_number": "FOC0000X002",
                "pid": "C9300-48P",
            },
            "seen": None,
            "item": None,
            "model": None,
        },
        {
            "position": 3,
            "reason": "other",
            "member": {
                "hid": lab.switches[2]["hid"],
                "name": "site2-sw-03",
                "serial_number": "FOC0000X003",
                "pid": "C9300-48P",
            },
            "seen": {
                "serial_number": "FOC0000X900",
                "vendor": "Nobody Known",
                "pid": "NEW-1",
                "role": "member",
            },
            "item": None,
            "model": None,
        },
    ]
    assert after["review"] == [{"reason": "members_differ", "about": None}]
    ours = {"observed_members", "members_observed_at", "members_differ", "review"}
    ours |= {"row_version", "updated_at"}
    assert {name: value for name, value in after.items() if name not in ours} == {
        name: value for name, value in before.items() if name not in ours
    }
    assert lab.make.members(lab.stack) == members
    assert [lab.make.get(f"/items/{one['hid']}") for one in lab.switches] == items
    assert lab.make.get("/catalog-entries")["total"] == 1
    assert lab.make.get("/vendors")["total"] == 1
    # One event, which holds the list as one field.
    (event,) = lab.make.audit(record_hid=lab.stack["hid"], action="update")
    assert {one["field"]: (one["old"], one["new"]) for one in event["changes"]} == {
        "members_observed_at": (None, "2026-11-02T15:00:00+00:00"),
        "observed_members": ([], after["observed_members"]),
    }


def test_the_list_is_written_whole_and_cleared_with_its_moment(lab: Lab) -> None:
    assert lab.see(*lab.as_recorded())["members_observed_at"] is not None
    one = lab.see(_at(1, "FOC0000X001"), members_observed_at=SEEN)
    assert [seen["position"] for seen in one["observed_members"]] == [1]
    assert lab.patch(members_observed_at=LATER)["members_observed_at"] == LATER
    # The same again, by a person, is looked at again.
    assert lab.see(_at(1, "FOC0000X001"))["members_observed_at"] > LATER
    # A change of anything else leaves it.
    assert lab.patch(hostname="site2-stack-01")["observed_members"] == [_at(1, "FOC0000X001")]
    assert "members_observed_at" in errors(lab.patch(422, members_observed_at=None))

    for nothing in ([], None):
        lab.see(_at(1, "FOC0000X001"))
        gone = lab.patch(observed_members=nothing)
        assert (gone["observed_members"], gone["members_observed_at"]) == ([], None)
        assert gone["members_differ"] is None
    refused = lab.patch(422, members_observed_at=SEEN)
    assert "members_observed_at" in errors(refused)


def test_what_cannot_have_been_seen_is_refused(lab: Lab) -> None:
    twice = lab.patch(422, observed_members=[_at(1, "FOC0000X001"), _at(1, "FOC0000X002")])
    assert errors(twice)["observed_members"] == "member 1 is given twice"
    cluster = lab.make.group("site2-cluster-01", "cluster")
    for held in (cluster, lab.make.group("site2-domain-01", "controller_domain")):
        refused = lab.make.patch(
            f"/device-groups/{held['hid']}",
            {"row_version": 1, "observed_members": [_at(1, "FOC0000X001")]},
            422,
        )
        assert "observed_members" in errors(refused)
    for wrong in (
        {"serial_number": "FOC0000X001"},
        _at(-1),
        _at(1, role="captain"),
        _at(1, "x" * 101),
        {**_at(1), "hid": lab.switches[0]["hid"]},
    ):
        lab.patch(422, observed_members=[wrong])
    assert lab.get()["observed_members"] == []


def test_a_stack_is_made_with_what_is_seen_of_it_in_its_one_event(lab: Lab) -> None:
    made = lab.make.group(
        "site2-stack-02",
        observed_members=[_at(1, "FOC0000X021")],
        members_observed_at=SEEN,
    )
    assert _differ(made) == [(1, "not_recorded", None, "FOC0000X021")]
    (event,) = lab.make.audit(record_hid=made["hid"])
    said = {one["field"]: one["new"] for one in event["changes"]}
    assert said["observed_members"] == [_at(1, "FOC0000X021")]


def test_a_group_that_is_a_stack_no_more_has_no_members_that_were_seen(lab: Lab) -> None:
    made = lab.make.group("site2-stack-02", observed_members=[_at(1, "FOC0000X021")])
    left = lab.make.patch(
        f"/device-groups/{made['hid']}", {"row_version": made["row_version"], "type": "custom"}
    )
    assert (left["observed_members"], left["members_observed_at"]) == ([], None)
    assert left["members_differ"] is None


# --- what differs --------------------------------------------------------------------------


def test_a_stack_seen_as_it_is_recorded_has_no_mark(lab: Lab) -> None:
    found = lab.see(*lab.as_recorded())
    assert (found["members_differ"], found["review"]) == ([], [])
    # A blank on either side is no difference: a switch was seen at each number.
    assert lab.see(_at(1), _at(2, role="standby"), _at(3))["members_differ"] == []
    assert lab.listed("members_differ:eq:false") == ["site2-stack-01"]


def test_a_member_swapped_or_moved_is_named_at_each_number(lab: Lab) -> None:
    found = lab.see(
        _at(1, "FOC0000X002"), _at(2, "foc0000x001"), _at(3, "FOC0000X003"), _at(4, "FOC0000X004")
    )
    assert _differ(found) == [
        (1, "other", "site2-sw-01", "FOC0000X002"),
        (2, "other", "site2-sw-02", "foc0000x001"),
        (4, "not_recorded", None, "FOC0000X004"),
    ]


def _has_it(stack: dict[str, Any]) -> list[tuple[Any, ...]]:
    """Which item on record has the serial number seen at each number that differs."""
    return [
        (one["position"], (it := one["item"]) and (it["name"], it["member"], it["position"]))
        for one in stack["members_differ"]
    ]


def test_the_member_whose_serial_number_was_seen_at_another_number_is_named(lab: Lab) -> None:
    """Two members that changed numbers are no other hardware, and the answer says so."""
    found = lab.see(
        _at(1, "FOC0000X002"), _at(2, "foc0000x001"), _at(3, "FOC0000X900"), _at(4, "FOC0000X003")
    )
    assert _has_it(found) == [
        (1, ("site2-sw-02", True, 2)),
        (2, ("site2-sw-01", True, 1)),
        (3, None),
        (4, ("site2-sw-03", True, 3)),
    ]
    assert found["members_differ"][0]["item"]["hid"] == lab.switches[1]["hid"]
    # Its own serial number, where its model is what differs, is no other member's.
    found = lab.see(_at(1, "FOC0000X001", pid="C9300-24P"), _at(2), _at(3))
    assert _has_it(found) == [(1, None)]


def test_an_item_by_itself_that_has_the_serial_number_seen_is_named(lab: Lab) -> None:
    spare = lab.make.item(
        catalog_entry_hid=lab.model["hid"], serial_number="FOC0000X009", name="site2-spare"
    )
    found = lab.see(*lab.as_recorded(), _at(4, "foc0000x009"), _at(5, "FOC0000X010"))
    assert _has_it(found) == [(4, ("site2-spare", False, None)), (5, None)]
    # Of two models with one serial number, the one of the model seen; and with none, neither.
    other = lab.make.entry(lab.make.vendor("Juniper"), "EX4400-48P")
    lab.make.item(catalog_entry_hid=other["hid"], serial_number="FOC0000X009", name="site2-ex")
    found = lab.see(*lab.as_recorded(), _at(4, "FOC0000X009", pid="EX4400-48P"))
    assert _has_it(found) == [(4, ("site2-ex", False, None))]
    assert _has_it(lab.see(*lab.as_recorded(), _at(4, "FOC0000X009"))) == [(4, None)]
    # One that is retired is no device to be found there.
    lab.make.post(f"/items/{spare['hid']}/retire", {"row_version": spare["row_version"]}, 200)
    found = lab.see(*lab.as_recorded(), _at(4, "FOC0000X009"))
    assert _has_it(found) == [(4, ("site2-ex", False, None))]


def test_the_model_seen_at_a_number_is_named_where_the_catalog_has_it(lab: Lab) -> None:
    cisco = lab.model["vendor_hid"]
    other = lab.make.entry({"hid": cisco}, "C9300-24T", pid_aliases=["C9300-24T-A"])
    found = lab.see(
        _at(1, "FOC0000X901", pid="C9300-48P"),
        _at(2, "FOC0000X902", vendor="Cisco Systems", pid="c9300-24t-a"),
        _at(3, "FOC0000X903", pid="NEW-1"),
        _at(4, "FOC0000X904"),
    )
    models = [
        (one["position"], one["model"] and one["model"]["hid"]) for one in found["members_differ"]
    ]
    assert models == [(1, lab.model["hid"]), (2, other["hid"]), (3, None), (4, None)]
    assert found["members_differ"][1]["model"]["vendor"] == "Cisco"


def test_a_page_of_stacks_reads_what_was_seen_of_them_at_once(lab: Lab, db: Session) -> None:
    """The items that have the serial numbers seen are read once for a page, not per stack."""
    for number in range(4):
        lab.make.item(
            catalog_entry_hid=lab.model["hid"],
            serial_number=f"FOC0000X10{number}",
            name=f"site2-spare-{number}",
        )
        lab.make.group(
            f"site3-stack-{number}",
            observed_members=[_at(1, f"FOC0000X10{number}", pid="C9300-48P")],
        )
    asked: list[str] = []

    def heard(_c: Any, _cursor: Any, statement: str, *_: Any) -> None:
        asked.append(statement)

    event.listen(db.get_bind(), "before_cursor_execute", heard)
    try:
        stacks = list(db.scalars(select(DeviceGroup).order_by(DeviceGroup.name_key)))
        asked.clear()
        shapes.groups_out(db, stacks[:2])
        few = len(asked)
        asked.clear()
        page = shapes.groups_out(db, stacks)
    finally:
        event.remove(db.get_bind(), "before_cursor_execute", heard)
    named = {(one.name, d.item and d.item.name) for one in page for d in one.members_differ or []}
    assert ("site3-stack-3", "site2-spare-3") in named
    assert len(asked) <= few


def test_a_member_of_another_model_differs_and_an_alias_does_not(lab: Lab, db: Session) -> None:
    db.execute(update(CatalogEntry).values(pid_aliases=["C9300-48P-A"]))
    db.commit()
    found = lab.see(
        _at(1, pid="C9300-48P-a", vendor="Cisco Systems"),
        _at(2, pid="C9300-24P"),
        _at(3, pid="C9300-48P", vendor="Juniper"),
    )
    assert _differ(found) == [
        (2, "other", "site2-sw-02", None),
        (3, "other", "site2-sw-03", None),
    ]


def test_a_member_with_no_number_is_found_by_its_serial_number(lab: Lab) -> None:
    for member in lab.make.members(lab.stack)[1:]:
        body = {"row_version": member["row_version"], "position": None}
        lab.make.patch(f"/device-groups/{lab.stack['hid']}/members/{member['hid']}", body)
    found = lab.see(_at(1, "FOC0000X001"), _at(2, "foc0000x002"), _at(3, "FOC0000X900"))
    assert _differ(found) == [
        (3, "not_recorded", None, "FOC0000X900"),
        (None, "not_seen", "site2-sw-03", None),
    ]


def test_the_marks_go_once_the_record_is_put_right(lab: Lab) -> None:
    lab.see(_at(1, "FOC0000X001"), _at(2, "FOC0000X022"))
    first, second, third = lab.make.members(lab.stack)
    assert first["position"] == 1
    # The third left, and the second was replaced by a switch nobody had recorded.
    body = {"row_version": third["row_version"], "left_on": third["joined_on"]}
    lab.make.patch(f"/device-groups/{lab.stack['hid']}/members/{third['hid']}", body)
    assert _differ(lab.get()) == [(2, "other", "site2-sw-02", "FOC0000X022")]
    old = lab.make.get(f"/items/{second['item_hid']}")
    lab.make.post(
        f"/items/{old['hid']}/replace",
        {
            "row_version": old["row_version"],
            "reason": "RMA",
            "new_item": {"catalog_entry_hid": lab.model["hid"], "serial_number": "FOC0000X022"},
        },
    )
    found = lab.get()
    assert (found["members_differ"], found["review"]) == ([], [])


def test_an_item_that_is_deleted_or_released_is_named_by_no_mark(
    client: TestClient, lab: Lab, admin: dict[str, str]
) -> None:
    lab.see(_at(1, "FOC0000X001"), _at(2, "FOC0000X022"), _at(3, "FOC0000X033"))
    released = lab.make.get(f"/items/{lab.switches[1]['hid']}")
    for state in ("Prod", "Pending-Removal", "Released"):
        released = Maker(client, admin).move(released, state, force=True, reason="RMA")
    body = {"hids": [lab.switches[2]["hid"]], "reason": "a mistake"}
    assert client.post(f"{API}/items/delete", json=body, headers=admin).status_code == 200
    assert _differ(lab.get()) == [
        (2, "not_recorded", None, "FOC0000X022"),
        (3, "not_recorded", None, "FOC0000X033"),
    ]


def test_one_seen_that_is_in_another_stack_is_named_with_that_stack(lab: Lab, db: Session) -> None:
    def spare(serial: str) -> dict[str, Any]:
        return lab.make.item(catalog_entry_hid=lab.model["hid"], serial_number=serial)

    alone, member, left = (spare(f"FOC0000Y00{number}") for number in (1, 2, 3))
    other = lab.make.stack("site9-stack", [member, left])
    (_, ended) = lab.make.members(other)
    body = {"row_version": ended["row_version"], "left_on": ended["joined_on"]}
    lab.make.patch(f"/device-groups/{other['hid']}/members/{ended['hid']}", body)
    # A cluster is no stack: an item may be in one and join a stack.
    lab.make.group("site9-cluster", "cluster", [(alone, "member")])

    def stacks() -> list[tuple[int, str | None]]:
        found = lab.get()["members_differ"]
        return [
            (one["position"], one["item"]["stack"] and one["item"]["stack"]["name"])
            for one in found
            if one["item"]
        ]

    lab.see(
        _at(1, "FOC0000Y002"),
        _at(2, "FOC0000X003"),
        _at(4, "FOC0000Y001"),
        _at(5, "FOC0000Y002"),
        _at(6, "FOC0000Y003"),
    )
    assert stacks() == [(1, "site9-stack"), (2, None), (4, None), (5, "site9-stack"), (6, None)]
    stack = lab.get()["members_differ"][0]["item"]["stack"]
    assert stack == {"hid": other["hid"], "name": "site9-stack", "type": "stack"}
    # Once it has left that stack, it is an item by itself, and is added.
    (member_there,) = lab.make.members(other)
    body = {"row_version": member_there["row_version"], "left_on": member_there["joined_on"]}
    lab.make.patch(f"/device-groups/{other['hid']}/members/{member_there['hid']}", body)
    assert {name for _, name in stacks()} == {None}
    lab.make.add(lab.stack, [{"item_hid": member["hid"], "position": 5}])


def test_a_retired_stack_keeps_what_was_seen_and_has_no_mark(lab: Lab) -> None:
    lab.see(_at(1, "FOC0000X900"))
    path = f"/device-groups/{lab.stack['hid']}"
    lab.make.post(f"{path}/retire", {"row_version": lab.get()["row_version"]}, 200)
    found = lab.get()
    assert found["observed_members"] == [_at(1, "FOC0000X900")]
    assert (found["members_differ"], found["review"]) == (None, [])
    everywhere = {"include_archived": "true"}
    assert lab.listed("members_differ:empty:false", **everywhere) == []
    assert lab.listed("review:eq:members_differ", **everywhere) == []


def test_a_deleted_stack_takes_what_was_seen_with_it(
    client: TestClient, lab: Lab, db: Session, admin: dict[str, str]
) -> None:
    lab.see(_at(1, "FOC0000X900"), members_observed_at=SEEN)
    body = {"hids": [lab.stack["hid"]], "reason": "a mistake"}
    response = client.post(f"{API}/device-groups/delete", json=body, headers=admin)
    assert response.status_code == 200, response.text
    assert [one["hid"] for one in response.json()["deleted"]] == [lab.stack["hid"]]
    assert db.scalar(select(func.count()).select_from(ObservedMember)) == 0
    (event,) = lab.make.audit(record_hid=lab.stack["hid"], action="delete")
    said = {one["field"]: (one["old"], one["new"]) for one in event["changes"]}
    assert said["observed_members"] == ([_at(1, "FOC0000X900")], None)


def test_the_filters_find_what_the_records_say(lab: Lab) -> None:
    """The rule is written twice: for a record that is read, and in SQL for the list."""
    assert tuple(fields.GROUP_REVIEW_REASONS) == groups.REVIEW_REASONS
    assert tuple(fields.REVIEW_REASONS) == hosting.REASONS
    make = lab.make
    serial = iter(range(100, 1000))

    def switch(**more: Any) -> dict[str, Any]:
        body = {"catalog_entry_hid": lab.model["hid"], "serial_number": f"SER-{next(serial)}"}
        return make.item(**{**body, **more})

    expected: dict[str, bool | None] = {"site2-stack-01": None}
    # The number of the one member, what else its item has, what was seen, and the mark.
    cases: list[tuple[int | None, dict[str, Any], list[dict[str, Any]], bool | None]] = [
        (1, {}, [], None),
        (1, {}, [_at(1)], False),
        (1, {}, [_at(1, "itself")], False),
        (1, {}, [_at(1, "itself", pid="C9300-48P", vendor="cisco systems")], False),
        (1, {}, [_at(1, "itself", pid="C9300-24P")], True),
        (1, {}, [_at(1, "another")], True),
        (1, {}, [_at(1, pid="C9300-48P", vendor="Juniper")], True),
        (1, {}, [_at(2, "itself")], True),
        (1, {}, [_at(1, "itself"), _at(2)], True),
        (1, {"catalog_entry_hid": None, "name": "site2-bare"}, [_at(1, pid="C9300-24P")], False),
        (1, {"serial_number": None, "name": "site2-none"}, [_at(1, "another")], False),
        (None, {}, [_at(5, "itself")], False),
        (None, {}, [_at(5, "itself", pid="C9300-24P")], True),
        (None, {}, [_at(1, "another")], True),
        (None, {}, [_at(1)], True),
    ]
    for number, (position, more, seen, differs) in enumerate(cases):
        item = switch(**more)
        seen = [
            {**one, "serial_number": item["serial_number"]}
            if one["serial_number"] == "itself"
            else one
            for one in seen
        ]
        name = f"site3-stack-{number:02d}"
        group = make.post(
            "/device-groups",
            {
                "type": "stack",
                "name": name,
                "members": [{"item_hid": item["hid"], "position": 1}],
                "observed_members": seen,
            },
        )
        if position is None:
            (member,) = make.members(group)
            body = {"row_version": member["row_version"], "position": None}
            make.patch(f"/device-groups/{group['hid']}/members/{member['hid']}", body)
        expected[name] = differs
    shown = make.get("/device-groups", limit=100)["items"]
    marks = {
        row["name"]: None if row["members_differ"] is None else bool(row["members_differ"])
        for row in shown
    }
    assert marks == expected
    for value, condition in (
        (True, "members_differ:eq:true"),
        (False, "members_differ:eq:false"),
        (None, "members_differ:empty:true"),
    ):
        assert lab.listed(condition) == sorted(
            name for name, mark in expected.items() if mark is value
        )
    marked = sorted(name for name, mark in expected.items() if mark)
    assert lab.listed("review:eq:members_differ") == marked
    assert lab.listed("review:empty:false") == marked
    assert [row["name"] for row in shown if row["review"]] == marked
    first = make.get("/device-groups", sort="review", limit=100)["items"][: len(marked)]
    assert {row["name"] for row in first} == set(marked)


# --- in a file ------------------------------------------------------------------------------


def test_a_file_gives_the_members_seen_as_json_and_loads_back(lab: Lab, files: Files) -> None:
    seen = [{"position": 2, "serial_number": "FOC0000X002", "role": "Standby"}, _at(1)]
    text = "name,observed_members,members_observed_at\nsite2-stack-01,"
    text += '"' + json.dumps(seen).replace('"', '""') + f'",{SEEN}\n'
    preview = files.preview("device_groups", text)
    kept = [_at(1), _at(2, "FOC0000X002", role="standby")]
    assert changes(preview["rows"][0]) == {
        "observed_members": ([], kept),
        "members_observed_at": (None, SEEN),
    }
    files.apply(preview)
    assert lab.get()["observed_members"] == kept
    assert _differ(lab.get()) == [(3, "not_seen", "site2-sw-03", None)]

    # As a JSON file holds it, a list, and without a moment: the same again is no change.
    envelope = {
        "schema": "hirdir/1",
        "entity": "device_groups",
        "records": [{"name": "site2-stack-01", "observed_members": seen}],
    }
    assert counts(files.preview(None, envelope)["job"]) == (0, 0, 1, 0)
    for format_ in ("csv", "json"):
        whole = files.export("device_groups", format=format_)
        given = whole if format_ == "csv" else json.loads(whole)
        again = files.preview(None if format_ == "json" else "device_groups", given)
        assert counts(again["job"]) == (0, 0, 1, 0), again["rows"]
    (row,) = table(files.export("device_groups"))
    assert json.loads(row["observed_members"]) == kept

    cleared = files.load("device_groups", "name,observed_members\nsite2-stack-01,!clear\n")
    assert counts(cleared) == (0, 1, 0, 0)
    assert (lab.get()["observed_members"], lab.get()["members_observed_at"]) == ([], None)


@pytest.mark.parametrize(
    "wrong",
    [
        "site2-sw-01",
        "{}",
        '["FOC0000X001"]',
        '[{"serial_number": "FOC0000X001"}]',
        '[{"position": "one"}]',
        '[{"position": true}]',
        '[{"position": 1, "role": "captain"}]',
        '[{"position": 1, "serial_number": 7}]',
        '[{"position": 1, "pid": "' + "x" * 101 + '"}]',
        '[{"position": 1, "model": "C9300-48P"}]',
        '[{"position": 1}, {"position": 1}]',
        # Half of a character, which no file and no database can hold.
        '[{"position": 1, "pid": "\\ud800"}]',
    ],
)
def test_a_cell_that_is_no_list_of_members_rejects_its_row(
    lab: Lab, files: Files, wrong: str
) -> None:
    cell = wrong.replace('"', '""')
    text = f'name,observed_members\nsite2-stack-01,"{cell}"\n'
    (row,) = files.preview("device_groups", text)["rows"]
    assert row["outcome"] == "rejected"
    assert {reason["field"] for reason in row["reasons"]} == {"observed_members"}
    assert lab.get()["observed_members"] == []


# --- on the command line ----------------------------------------------------------------------


def test_the_command_line_says_what_was_seen_and_what_differs(
    lab: Lab,
    files: Files,
    client: TestClient,
    inventory: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr(
        cli_client.httpx2,
        "request",
        lambda method, url, timeout=None, **more: client.request(method, url, **more),
    )
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("HIRDIR_URL", "http://testserver")
    monkeypatch.setenv("HIRDIR_TOKEN", inventory["Authorization"].removeprefix("Bearer "))

    def run(*arguments: str) -> str:
        result = CliRunner().invoke(app, list(arguments))
        assert result.exit_code == 0, result.output
        return result.stdout

    before = run("groups", "show", "site2-stack-01")
    assert "seen_member" not in before
    assert "to_review" not in before
    lab.see(
        _at(1, "FOC0000X900", vendor="Cisco", pid="C9300-48P", role="master"),
        _at(2),
        _at(4, "FOC0000X004"),
        members_observed_at=SEEN,
    )
    said = run("groups", "show", "site2-stack-01").splitlines()
    assert [line for line in said if line.startswith(("members_seen", "seen_", "member_"))] == [
        "members_seen:        2026-11-02 10:00:00 EST",
        "seen_member:         1: Cisco C9300-48P, FOC0000X900, master",
        "seen_member:         2: a member",
        "seen_member:         4: FOC0000X004",
        "member_differs:      1: site2-sw-01 is not what was seen",
        "member_differs:      3: site2-sw-03 was not seen",
        "member_differs:      4: what was seen is not recorded",
    ]
    assert "to_review:           the members that were seen are not those on record" in said

    item = lab.make.get(f"/items/{lab.switches[0]['hid']}")
    seen = {"observed_pid": "C9300-24P", "observed_serial_number": "FOC0000X900"}
    body = {"row_version": item["row_version"], **seen, "hardware_observed_at": SEEN}
    lab.make.patch(f"/items/{item['hid']}", body)
    said = run("items", "show", "site2-sw-01").splitlines()
    assert "seen_hardware:       C9300-24P, FOC0000X900, seen 2026-11-02 10:00:00 EST" in said
    assert "to_review:           the hardware that was seen is not what the record says" in said

    # What a file would do, as the command line prints the preview of it.
    path = tmp_path / "stacks.csv"
    path.write_text('name,observed_members\nsite2-stack-01,"[{""position"": 1}]"\n')
    said = run("import", str(path), "--entity", "device_groups")
    assert "observed_members: 1: Cisco C9300-48P, FOC0000X900, master; 2: a member; " in said
    assert "FOC0000X004 → 1: a member" in said

    # Two that changed numbers, and an item by itself at a fourth, are named.
    lab.make.item(
        catalog_entry_hid=lab.model["hid"], serial_number="FOC0000X004", name="site2-spare"
    )
    lab.see(_at(1, "FOC0000X002"), _at(2, "FOC0000X001"), _at(3), _at(4, "FOC0000X004"))
    said = run("groups", "show", "site2-stack-01").splitlines()
    assert [line.split(":", 1)[1].strip() for line in said if line.startswith("member_d")] == [
        "1: site2-sw-01 is not what was seen, what was seen is site2-sw-02, a member with number 2",
        "2: site2-sw-02 is not what was seen, what was seen is site2-sw-01, a member with number 1",
        "4: what was seen is site2-spare, no member of this stack",
    ]

    # One that is in another stack is to leave it first: added here, it is refused.
    other = lab.make.item(
        catalog_entry_hid=lab.model["hid"], serial_number="FOC0000Y001", name="site9-sw-01"
    )
    lab.make.stack("site9-stack", [other])
    lab.see(*lab.as_recorded(), _at(4, "FOC0000Y001"))
    said = run("groups", "show", "site2-stack-01").splitlines()
    assert [line.split(":", 1)[1].strip() for line in said if line.startswith("member_d")] == [
        "4: what was seen is site9-sw-01, no member of this stack: it is in the stack "
        "site9-stack, so end it there first",
    ]
