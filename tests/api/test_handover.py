"""What a registration follows (P-332, P-349): one with a system that identifies the node
goes to the item that takes its item's place, and to the stack a switch is made into; one
with a system that identifies the hardware stays with its item."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from hirdir.db.models import ExternalSystem
from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files, table

CONFIRMED = "2026-11-02T15:00:00Z"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


class Tools:
    """Makes systems that items are registered with, and reads the registrations."""

    def __init__(self, make: Maker, db: Session) -> None:
        self.make = make
        self.db = db

    def system(self, name: str = "Example Monitor", identifies: str = "node") -> dict[str, Any]:
        """A registered system. What it identifies is stored as a system has it: who may
        say so, and how, is tested where systems are."""
        made = self.make.post("/external-systems", {"name": name, "kind": "monitoring"})
        self.db.execute(
            update(ExternalSystem)
            .where(ExternalSystem.hid == made["hid"])
            .values(integration="registered", identifies=identifies)
        )
        self.db.commit()
        return made

    def retire(self, system: dict[str, Any]) -> None:
        now = self.make.get(f"/external-systems/{system['hid']}")
        self.make.post(
            f"/external-systems/{system['hid']}/retire", {"row_version": now["row_version"]}, 200
        )

    def register(
        self, system: dict[str, Any], item: dict[str, Any], external_id: str | None, **more: Any
    ) -> dict[str, Any]:
        return self.make.post(
            "/registrations",
            {
                "system_hid": system["hid"],
                "item_hid": item["hid"],
                "external_id": external_id,
                "confirmed_at": CONFIRMED,
                **more,
            },
        )

    def of(self, record: dict[str, Any], path: str = "/items") -> dict[str, tuple[Any, ...]]:
        """What a record is registered with: the ID, the status and whether it is confirmed."""
        return {
            one["system"]["name"]: (
                one["external_id"],
                one["status"],
                one["confirmed_at"] is not None,
            )
            for one in self.make.get(f"{path}/{record['hid']}")["registrations"]
        }


@pytest.fixture
def tools(make: Maker, db: Session) -> Tools:
    return Tools(make, db)


def _now(make: Maker, item: dict[str, Any]) -> dict[str, Any]:
    return make.get(f"/items/{item['hid']}")


def _replace(make: Maker, old: dict[str, Any], expect: int = 201, **body: Any) -> dict[str, Any]:
    return make.post(
        f"/items/{old['hid']}/replace",
        {"row_version": _now(make, old)["row_version"], "reason": "rma", **body},
        expect,
    )


def _make_stack(make: Maker, item: dict[str, Any], expect: int = 201, **body: Any) -> dict:
    return make.post(
        f"/items/{item['hid']}/make-stack",
        {"row_version": _now(make, item)["row_version"], **body},
        expect,
    )


def _ahead() -> str:
    return (datetime.now(UTC).date() + timedelta(days=30)).isoformat()


def _changed(event: dict[str, Any]) -> dict[str, tuple[Any, Any]]:
    return {entry["field"]: (entry["old"], entry["new"]) for entry in event["changes"]}


# --- a replacement (P-332) ------------------------------------------------------------


def test_a_replacement_hands_on_the_registrations_that_follow_the_node(
    make: Maker, tools: Tools
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    for name, external_id, status in (
        ("Example Monitor", "node-7", "registered"),
        ("Example Backup", None, "pending"),
        ("Example DNS", "dns-7", "not_reported"),
        ("Example Gone", "gone-7", "removed"),
    ):
        tools.register(tools.system(name), old, external_id, status=status)
    tools.register(tools.system("Example Cloud", "hardware"), old, "SN-7")
    retired = tools.system("Example Retired")
    tools.register(retired, old, "old-7")
    tools.retire(retired)

    _replace(make, old, new_item_hid=new["hid"])

    # The other system has yet to say that it knows the new one: none is confirmed.
    assert tools.of(new) == {
        "Example Monitor": ("node-7", "registered", False),
        "Example Backup": (None, "pending", False),
        "Example DNS": ("dns-7", "registered", False),
    }
    # The old one keeps each on record, as what it was known by until now.
    assert tools.of(old) == {
        "Example Monitor": ("node-7", "removed", True),
        "Example Backup": (None, "removed", True),
        "Example DNS": ("dns-7", "removed", True),
        "Example Gone": ("gone-7", "removed", True),
        # What knows the hardware stays with it, and so does what is with a system that
        # takes no new registration.
        "Example Cloud": ("SN-7", "registered", True),
        "Example Retired": ("old-7", "registered", True),
    }


def test_each_registration_handed_on_is_audited_and_names_the_replacement(
    make: Maker, tools: Tools
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    system = tools.system()
    held = tools.register(system, old, "node-7")

    made = _replace(make, old, new_item_hid=new["hid"])

    [request] = {one["request_id"] for one in make.audit(record_type="item_replacement")}
    events = make.audit(request_id=request, record_type="registration")
    ended = next(one for one in events if one["record_hid"] == held["hid"])
    begun = next(one for one in events if one["record_hid"] != held["hid"])
    assert len(events) == 2
    assert (ended["action"], _changed(ended)) == (
        "update",
        {"status": ("registered", "removed"), "replacing": (None, made["hid"])},
    )
    assert (begun["action"], _changed(begun)) == (
        "create",
        {
            "system_hid": (None, system["hid"]),
            "item_hid": (None, new["hid"]),
            "external_id": (None, "node-7"),
            "status": (None, "registered"),
            "replacing": (None, made["hid"]),
        },
    )


def test_one_the_new_item_had_before_begins_again(make: Maker, tools: Tools) -> None:
    """One record has one registration with a system: a spare that was monitored before has
    its own back, under the ID of the item that left."""
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    system = tools.system()
    tools.register(system, old, "node-7")
    before = tools.register(system, new, "node-2", status="removed")

    made = _replace(make, old, new_item_hid=new["hid"])

    [held] = _now(make, new)["registrations"]
    assert (held["hid"], held["external_id"], held["status"], held["confirmed_at"]) == (
        before["hid"],
        "node-7",
        "registered",
        None,
    )
    latest = _changed(make.audit(record_hid=before["hid"])[0])
    assert latest["external_id"] == ("node-2", "node-7")
    assert latest["status"] == ("removed", "registered")
    assert latest["replacing"] == (None, made["hid"])
    # And the first takes its place back: its own begins again in its turn.
    _replace(make, new, new_item_hid=old["hid"])
    assert tools.of(old) == {"Example Monitor": ("node-7", "registered", False)}
    assert tools.of(new) == {"Example Monitor": ("node-7", "removed", False)}


def test_a_new_item_that_is_registered_already_is_refused_naming_the_registration(
    make: Maker, tools: Tools
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    system = tools.system()
    tools.register(system, old, "node-7")
    other = tools.register(system, new, "node-2", status="not_reported")

    refused = _replace(make, old, 409, new_item_hid=new["hid"])

    assert refused["existing"] == {
        "hid": other["hid"],
        "record_type": "registration",
        "label": "site2-sw-02 with Example Monitor",
    }
    said = errors(refused)
    assert set(said) == {"new_item_hid", "keep_registrations"}
    assert "registered with Example Monitor already, as node-2" in said["new_item_hid"]
    assert said["keep_registrations"] == "true leaves both where they are"
    # The sentence is for a person, and names no field of the request (P-410).
    assert "leave both where they are" in refused["detail"]
    assert "keep_registrations" not in refused["detail"]
    # Nothing is done: no replacement, and each registration as it was.
    assert _now(make, old)["replacements"] == []
    assert tools.of(old) == {"Example Monitor": ("node-7", "registered", True)}
    assert tools.of(new) == {"Example Monitor": ("node-2", "not_reported", True)}
    # Left where they are, the replacement is made and neither is changed.
    _replace(make, old, new_item_hid=new["hid"], keep_registrations=True)
    assert tools.of(old) == {"Example Monitor": ("node-7", "registered", True)}
    assert tools.of(new) == {"Example Monitor": ("node-2", "not_reported", True)}


def test_one_that_stays_with_the_hardware_stands_in_the_way_of_nothing(
    make: Maker, tools: Tools
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    cloud = tools.system("Example Cloud", "hardware")
    tools.register(cloud, old, "SN-7")
    tools.register(cloud, new, "SN-8")
    _replace(make, old, new_item_hid=new["hid"])
    assert tools.of(new) == {"Example Cloud": ("SN-8", "registered", True)}


def test_an_item_made_by_the_replacement_is_registered_with_it(make: Maker, tools: Tools) -> None:
    old = make.item(name="site2-sw-01")
    tools.register(tools.system(), old, "node-7")
    made = _replace(make, old, new_item={"name": "site2-sw-03"})
    assert tools.of(made["new_item"]) == {"Example Monitor": ("node-7", "registered", False)}


def test_a_day_to_come_hands_no_registration_on(make: Maker, tools: Tools) -> None:
    """The new item is not the node yet: refused, as for what runs on the item (P-247)."""
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    tools.register(tools.system(), old, "node-7")

    refused = _replace(make, old, 422, new_item_hid=new["hid"], replaced_on=_ahead())

    assert errors(refused) == {
        "replaced_on": "today or before: a replacement changes the items on the day it is recorded",
        "keep_registrations": "true leaves it where it is",
    }
    assert refused["detail"] == (
        "1 registration of site2-sw-01 goes to the new one on the day the replacement is "
        "recorded: choose today or before, or leave it where it is"
    )
    assert _now(make, old)["replacements"] == []
    _replace(make, old, new_item_hid=new["hid"], replaced_on=_ahead(), keep_registrations=True)
    assert tools.of(old) == {"Example Monitor": ("node-7", "registered", True)}
    assert tools.of(new) == {}


def test_a_day_to_come_asks_nothing_where_there_is_none_to_hand_on(
    make: Maker, tools: Tools
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    tools.register(tools.system("Example Cloud", "hardware"), old, "SN-7")
    tools.register(tools.system(), old, "node-7", status="removed")
    _replace(make, old, new_item_hid=new["hid"], replaced_on=_ahead())
    assert tools.of(new) == {}


def test_a_stack_keeps_its_registration_when_a_member_is_replaced(
    make: Maker, tools: Tools
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    stack = make.stack("site2-stack", [old])
    system = tools.system()
    make.post(
        "/registrations",
        {"system_hid": system["hid"], "group_hid": stack["hid"], "external_id": "node-9"},
    )
    _replace(make, old, new_item_hid=new["hid"])
    assert tools.of(stack, "/device-groups") == {"Example Monitor": ("node-9", "registered", False)}
    assert tools.of(new) == {}


def test_a_file_of_replacements_hands_them_on_as_a_request_that_does_not_say(
    make: Maker, tools: Tools, files: Files
) -> None:
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    third, fourth = make.item(name="site2-sw-03"), make.item(name="site2-sw-04")
    system = tools.system()
    tools.register(system, old, "node-7")
    tools.register(system, third, "node-3")
    tools.register(system, fourth, "node-4")
    head = "old_item,new_item,reason,replaced_on\n"

    rows = files.preview(
        "item_replacements",
        f"{head}site2-sw-01,site2-sw-02,rma,{_ahead()}\nsite2-sw-03,site2-sw-04,rma,\n",
    )["rows"]
    assert [[reason["field"] for reason in row["reasons"]] for row in rows] == [
        ["replaced_on"],
        ["new_item"],
    ]

    files.load("item_replacements", f"{head}site2-sw-01,site2-sw-02,rma,\n")
    assert tools.of(old) == {"Example Monitor": ("node-7", "removed", True)}
    assert tools.of(new) == {"Example Monitor": ("node-7", "registered", False)}


def test_a_replacement_removed_as_a_mistake_leaves_what_it_handed_on(
    client: TestClient, make: Maker, tools: Tools, admin: dict[str, str]
) -> None:
    """As the memberships and the circuits (P-238): each is put right where it is kept."""
    old, new = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    tools.register(tools.system(), old, "node-7")
    made = _replace(make, old, new_item_hid=new["hid"])

    response = client.post(
        f"{API}/item-replacements/{made['hid']}/remove",
        json={"reason": "recorded on the wrong switch"},
        headers=admin,
    )

    assert response.status_code == 204, response.text
    assert tools.of(old) == {"Example Monitor": ("node-7", "removed", True)}
    assert tools.of(new) == {"Example Monitor": ("node-7", "registered", False)}


# --- a stack made of a switch (P-349) --------------------------------------------------


def test_a_switch_made_into_a_stack_hands_its_registrations_to_the_stack(
    make: Maker, tools: Tools
) -> None:
    switch, second = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    monitor = tools.system()
    held = tools.register(monitor, switch, "node-7")
    tools.register(tools.system("Example Backup"), switch, None, status="pending")
    tools.register(tools.system("Example Cloud", "hardware"), switch, "SN-7")
    tools.register(monitor, second, "node-8")

    stack = _make_stack(make, switch, members=[{"item_hid": second["hid"], "position": 2}])

    assert tools.of(stack, "/device-groups") == {
        "Example Monitor": ("node-7", "registered", False),
        "Example Backup": (None, "pending", False),
    }
    assert tools.of(switch) == {
        "Example Monitor": ("node-7", "removed", True),
        "Example Backup": (None, "removed", True),
        "Example Cloud": ("SN-7", "registered", True),
    }
    # A switch that joins a stack keeps its own until a person clears it.
    assert tools.of(second) == {"Example Monitor": ("node-8", "registered", True)}
    # Each is audited, and says the stack as every other part of the change does.
    [request] = {one["request_id"] for one in make.audit(record_hid=stack["hid"])}
    events = make.audit(request_id=request, record_type="registration")
    assert len(events) == 4
    assert {_changed(one)["joining_group"] for one in events} == {(None, stack["hid"])}
    ended = next(one for one in events if one["record_hid"] == held["hid"])
    assert _changed(ended)["status"] == ("registered", "removed")


def test_a_stack_knows_the_item_it_was_made_of(make: Maker) -> None:
    switch, other = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")

    stack = _make_stack(make, switch)

    assert stack["made_of_item_hid"] == switch["hid"]
    [created] = make.audit(record_hid=stack["hid"], action="create")
    assert _changed(created)["made_of_item_hid"] == (None, switch["hid"])
    # It stays when that item is replaced: it is what the stack took the place of.
    _replace(make, switch, new_item_hid=other["hid"])
    path = f"/device-groups/{stack['hid']}"
    now = make.get(path)
    assert now["made_of_item_hid"] == switch["hid"]
    # A group made any other way has none, and no request says it.
    assert make.stack("site2-stack-2", [make.item(name="site2-sw-03")])["made_of_item_hid"] is None
    make.patch(path, {"row_version": now["row_version"], "made_of_item_hid": None}, 422)
    body = {"type": "stack", "name": "site2-stack-3", "made_of_item_hid": other["hid"]}
    make.post("/device-groups", body, 422)


def test_a_stack_whose_item_is_deleted_was_made_of_none_there_is(
    client: TestClient, make: Maker, admin: dict[str, str]
) -> None:
    switch = make.item(name="site2-sw-01")
    stack = _make_stack(make, switch)

    response = client.post(
        f"{API}/items/delete",
        json={"hids": [switch["hid"]], "reason": "a wrong file"},
        headers=admin,
    )

    assert response.status_code == 200, response.text
    assert [one["hid"] for one in response.json()["deleted"]] == [switch["hid"]]
    now = make.get(f"/device-groups/{stack['hid']}")
    assert (now["made_of_item_hid"], now["row_version"]) == (None, stack["row_version"] + 1)
    [event] = make.audit(record_hid=stack["hid"], action="update")
    assert _changed(event) == {
        "made_of_item_hid": (switch["hid"], None),
        "deleted_with": (None, switch["hid"]),
    }


# --- what a file says of it ------------------------------------------------------------


def test_the_file_of_members_says_which_item_a_stack_was_made_of(make: Maker, files: Files) -> None:
    switch, other = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    stack = _make_stack(make, switch, name="site2-stack", members=[{"item_hid": other["hid"]}])

    text = files.export("device_group_members")
    assert {row["item"]: row["made_of"] for row in table(text)} == {
        "site2-sw-01": "true",
        "site2-sw-02": "false",
    }
    assert files.preview("device_group_members", text)["job"]["unchanged"] == 2
    # A file with no such column says nothing of it.
    files.load("device_group_members", "group,item,role\nsite2-stack,site2-sw-01,master\n")
    path = f"/device-groups/{stack['hid']}"
    assert make.get(path)["made_of_item_hid"] == switch["hid"]
    # A stack was made of one item at most, and only a stack was made of any.
    head = "group,item,made_of\n"
    cluster = make.group("site2-cluster", "cluster", [(other, "member")])
    rows = files.preview(
        "device_group_members",
        f"{head}site2-stack,site2-sw-02,true\nsite2-cluster,site2-sw-02,true\n",
    )["rows"]
    assert [[reason["field"] for reason in row["reasons"]] for row in rows] == [["made_of"]] * 2
    assert "site2-sw-01" in rows[0]["reasons"][0]["message"]
    assert make.get(f"/device-groups/{cluster['hid']}")["made_of_item_hid"] is None
    # What was loaded wrong is put right by a file: one row clears it, the next gives it.
    files.load(
        "device_group_members", f"{head}site2-stack,site2-sw-01,false\nsite2-stack,site2-sw-02,true"
    )
    assert make.get(path)["made_of_item_hid"] == other["hid"]
