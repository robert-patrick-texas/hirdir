"""Replacing an item: two records linked, and the place in a group handed over."""

from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient

from hirdir import clock
from tests.api.inventory import API, Maker, errors

NOBODY = "01900000-0000-7000-8000-000000000000"


def _switches(make: Maker, count: int = 3) -> tuple[dict, list[dict]]:
    entry = make.entry(make.vendor())
    return entry, make.switches(entry, "site2-sw-stack1", count)


def _replace(make: Maker, item: dict, expect: int = 201, **body) -> dict:
    return make.post(
        f"/items/{item['hid']}/replace",
        {"row_version": item["row_version"], "reason": "rma", **body},
        expect,
    )


def test_a_replacement_links_two_items_and_creates_the_new_one(make: Maker) -> None:
    entry, switches = _switches(make, 1)
    old = switches[0]

    made = _replace(
        make,
        old,
        reference="RMA-0000-001",
        replaced_on="2026-11-02",
        new_item={"catalog_entry_hid": entry["hid"], "serial_number": "FCW0000X999"},
    )

    assert (made["reason"], made["reference"], made["replaced_on"]) == (
        "rma",
        "RMA-0000-001",
        "2026-11-02",
    )
    new = made["new_item"]
    assert (made["old_item_hid"], made["new_item_hid"]) == (old["hid"], new["hid"])
    assert new["serial_number"] == "FCW0000X999"
    assert new["replaces"] == {
        "hid": made["hid"],
        "item_hid": old["hid"],
        "name": "site2-sw-stack1-01",
        "serial_number": old["serial_number"],
        "reason": "rma",
        "reference": "RMA-0000-001",
        "replaced_on": "2026-11-02",
    }
    assert made["old_item"]["replaced_by"]["item_hid"] == new["hid"]
    assert (made["old_item"]["replaces"], new["replaced_by"]) == (None, None)
    # Neither item is moved in the lifecycle by it.
    assert (made["old_item"]["lifecycle_state"], new["lifecycle_state"]) == (None, None)
    # Both items say so in their own history, and the copy read before is stale.
    for item, field, other in ((old, "replaced_by", new), (new, "replaces", old)):
        event = make.get(f"/items/{item['hid']}/history")["items"][0]
        assert event["action"] == "replace"
        assert {"field": field, "old": None, "new": other["hid"]} in event["changes"]
    assert make.audit(record_type="item_replacement")[0]["action"] == "create"
    assert make.get(f"/items/{old['hid']}")["row_version"] == old["row_version"] + 1


def test_the_new_item_takes_the_place_of_the_old_one_in_its_groups(make: Maker) -> None:
    entry, switches = _switches(make)
    spare = make.item(catalog_entry_hid=entry["hid"], serial_number="FCW0000X999")
    stack = make.stack("site2-sw-stack1", switches)
    domain = make.group("site2-campus", "custom", [(switches[0], "member")])

    made = _replace(make, switches[0], new_item_hid=spare["hid"])
    day = made["replaced_on"]

    again = make.get(f"/device-groups/{stack['hid']}")
    assert (again["hid"], again["member_count"], again["serial_number"]) == (
        stack["hid"],
        3,
        "FCW0000X999",
    )
    every = make.members(stack, include_past="true")
    departed = next(member for member in every if member["item_hid"] == switches[0]["hid"])
    arrived = next(member for member in every if member["item_hid"] == spare["hid"])
    # Left out, the day of the replacement is today, where the application is.
    assert departed["left_on"] == day
    assert (arrived["role"], arrived["position"], arrived["joined_on"], arrived["left_on"]) == (
        "master",
        1,
        day,
        None,
    )
    assert [member["item_hid"] for member in make.members(domain)] == [spare["hid"]]
    assert make.get(f"/items/{switches[0]['hid']}")["groups"] == []
    assert len(make.get(f"/items/{spare['hid']}")["groups"]) == 2


def test_a_replacement_that_would_break_a_group_changes_nothing(make: Maker) -> None:
    entry, switches = _switches(make)
    stack = make.stack("site2-sw-stack1", switches[:2])
    other = make.stack("site2-sw-stack2", [switches[2], make.item(name="fourth")])

    # The item that is to take the place is in another stack already.
    problem = _replace(make, switches[0], new_item_hid=switches[2]["hid"], expect=409)
    assert "one stack at a time" in errors(problem)["new_item_hid"]
    # A minor item is not a member of a stack.
    part = make.item(name="PS-A", parent_item_hid=switches[2]["hid"])
    problem = _replace(make, switches[0], new_item_hid=part["hid"], expect=422)
    assert "major items" in errors(problem)["new_item_hid"]
    # The item that is to take the place is a member of the same stack already; each of
    # these names the field the request has, and not the item_hid it has not.
    problem = _replace(make, switches[0], new_item_hid=switches[1]["hid"], expect=409)
    assert set(errors(problem)) == {"new_item_hid"}
    # The day is before the day the item joined.
    problem = _replace(
        make,
        switches[0],
        replaced_on="2001-01-01",
        new_item={"catalog_entry_hid": entry["hid"], "serial_number": "FCW0000X999"},
        expect=422,
    )
    assert "after this day" in errors(problem)["replaced_on"]
    # Or is to come: the place in the group is handed over with the request (P-354).
    problem = _replace(
        make,
        switches[0],
        replaced_on="2099-01-01",
        new_item={"catalog_entry_hid": entry["hid"], "serial_number": "FCW0000X999"},
        expect=422,
    )
    assert "today or before" in errors(problem)["replaced_on"]
    assert "member of site2-sw-stack1" in problem["detail"]

    assert make.audit(record_type="item_replacement") == []
    assert make.get("/items", filter="serial_number:eq:FCW0000X999")["total"] == 0
    assert [member["item_hid"] for member in make.members(stack)] == [
        switches[0]["hid"],
        switches[1]["hid"],
    ]
    assert make.get(f"/device-groups/{other['hid']}")["member_count"] == 2
    assert make.get(f"/items/{switches[0]['hid']}")["row_version"] == switches[0]["row_version"]


def test_an_item_is_replaced_and_takes_a_place_more_than_once(make: Maker) -> None:
    # A spare goes round a pool, and a switch swapped for another model is swapped back
    # (P-241): neither is refused, and the record lists each, the latest first.
    _, switches = _switches(make)
    first, second, third = switches
    _replace(make, first, new_item_hid=second["hid"], replaced_on="2026-01-05")
    _replace(make, now(make, first), new_item_hid=third["hid"], replaced_on="2026-03-05")
    _replace(make, now(make, third), new_item_hid=second["hid"], replaced_on="2026-05-05")
    # And the one that took the place of first gives it back, as a loop.
    _replace(make, now(make, second), new_item_hid=first["hid"], replaced_on="2026-07-05")

    middle = now(make, second)
    assert [
        (one["part"], one["item"]["hid"], one["replaced_on"]) for one in middle["replacements"]
    ] == [
        ("left", first["hid"], "2026-07-05"),
        ("came", third["hid"], "2026-05-05"),
        ("came", first["hid"], "2026-01-05"),
    ]
    # The latest of each part, as a list and an export read them.
    assert (middle["replaces"]["item_hid"], middle["replaced_by"]["item_hid"]) == (
        third["hid"],
        first["hid"],
    )
    assert middle["replaces"]["replaced_on"] == "2026-05-05"
    entry = middle["replacements"][0]
    assert set(entry) == {
        "hid",
        "part",
        "item",
        "reason",
        "reference",
        "replaced_on",
        "row_version",
    }
    assert entry["item"]["name"] == "site2-sw-stack1-01"
    assert [one["part"] for one in now(make, first)["replacements"]] == ["came", "left", "left"]
    # An item that was replaced twice is one row of the list, and of the report four rows.
    listed = make.get("/items", filter="hostname:prefix:site2-sw-stack1")
    assert listed["total"] == 3
    assert make.get("/reports/replacements")["total"] == 4
    # An item still does not take its own place.
    problem = _replace(make, now(make, first), new_item_hid=first["hid"], expect=422)
    assert errors(problem) == {"new_item_hid": "name another item"}


def test_the_same_request_sent_twice_makes_one_replacement(make: Maker) -> None:
    _, switches = _switches(make, 2)
    old, new = switches
    _replace(make, old, new_item_hid=new["hid"])
    # The old item's version moved with the first, so the second is stale.
    stale = _replace(make, old, new_item_hid=new["hid"], expect=409)
    assert stale["title"] == "Stale version"
    assert len(make.audit(record_type="item_replacement")) == 1


def now(make: Maker, item: dict) -> dict:
    return make.get(f"/items/{item['hid']}")


def test_what_a_replacement_needs(make: Maker) -> None:
    entry, switches = _switches(make, 2)
    old, other = switches
    new_item = {"catalog_entry_hid": entry["hid"], "serial_number": "FCW0000X999"}

    problem = _replace(make, old, expect=422)
    assert "and not both" in errors(problem)["new_item_hid"]
    problem = _replace(make, old, new_item_hid=other["hid"], new_item=new_item, expect=422)
    assert "and not both" in errors(problem)["new_item_hid"]
    problem = _replace(make, old, new_item_hid=old["hid"], expect=422)
    assert errors(problem) == {"new_item_hid": "name another item"}
    problem = _replace(make, old, new_item_hid=NOBODY, expect=422)
    assert "there is no item" in errors(problem)["new_item_hid"]
    problem = _replace(make, old, new_item_hid=other["hid"], reason="whim", expect=422)
    assert "reason" in errors(problem)
    problem = _replace(make, old, new_item={"serial_number": "no model"}, expect=422)
    assert "serial_number" in errors(problem)
    stale = make.post(
        f"/items/{old['hid']}/replace",
        {"row_version": old["row_version"] + 5, "reason": "rma", "new_item_hid": other["hid"]},
        expect=409,
    )
    assert stale["status"] == 409
    make.post(
        f"/items/{NOBODY}/replace",
        {"row_version": 1, "reason": "rma", "new_item_hid": other["hid"]},
        expect=404,
    )
    assert make.audit(record_type="item_replacement") == []


def test_a_reason_in_use_is_not_removed_from_its_list(make: Maker) -> None:
    _, switches = _switches(make, 2)
    _replace(make, switches[0], new_item_hid=switches[1]["hid"], reason="RMA")
    choice = next(
        one for one in make.get("/choices", list="replacement_reason") if one["value"] == "rma"
    )
    response = make.client.delete(f"{API}/choices/{choice['hid']}", headers=make.headers)
    assert response.status_code == 409


def test_replacing_needs_the_inventory_role(client: TestClient, make: Maker, viewer: dict) -> None:
    _, switches = _switches(make, 2)
    response = client.post(
        f"{API}/items/{switches[0]['hid']}/replace",
        json={"row_version": 1, "reason": "rma", "new_item_hid": switches[1]["hid"]},
        headers=viewer,
    )
    assert response.status_code == 403


def test_a_file_tells_of_a_replacement_made_before(
    make: Maker, client: TestClient, inventory: dict[str, str]
) -> None:
    """A row that gives `back_in_service` hands nothing on, since what it did is in the
    other files, and says all that stays. It is refused of a replacement made now, which
    leaves it blank (P-352)."""
    _, switches = _switches(make)
    stack = make.stack("site2-sw-stack1", switches[:2])
    new = [make.item(name=f"new-{number}") for number in range(2)]
    room = make.layout()["room"]
    circuit = make.post(
        "/circuits", {"name": "c1", "a_location_hid": room["hid"], "z_note": "outside"}
    )
    devices = {"devices": [{"item_hid": switches[0]["hid"], "side": "a"}]}
    make.post(f"/circuits/{circuit['hid']}/devices", devices)
    machine = make.entry(make.vendor("Canonical"), "VM", kind="virtual_machine")
    alone = make.item(name="alone")
    make.item(name="vm-1", catalog_entry_hid=machine["hid"], host_item_hid=alone["hid"])
    system = make.post("/external-systems", {"name": "vakr", "integration": "registered"})
    make.post("/registrations", {"system_hid": system["hid"], "item_hid": alone["hid"]})

    def preview(old: dict, by: dict, day: str, back: str) -> dict:
        header = "old_item,new_item,reason,replaced_on,back_in_service"
        text = f"{header}\r\n{old['hid']},{by['hid']},rma,{day},{back}\r\n".encode()
        answer = client.post(
            f"{API}/imports/preview",
            params={"entity": "item_replacements"},
            content=text,
            headers={**inventory, "Content-Type": "text/csv"},
        )
        return answer.json()

    today = clock.today()
    for day in ("", today.isoformat(), (today + timedelta(9)).isoformat()):
        for back in ("true", "false"):
            (row,) = preview(switches[0], new[0], day, back)["rows"]
            assert row["outcome"] == "rejected"
            assert [one["field"] for one in row["reasons"]] == ["back_in_service"]
            assert "leave it blank" in row["reasons"][0]["message"]

    told = preview(switches[0], new[0], "2026-01-01", "false")
    kept = "back_in_service is given, so this is a replacement made before and hands nothing on: "
    assert told["rows"][0]["notes"] == [
        f"{kept}site2-sw-stack1-01 stays in site2-sw-stack1 and on the circuit c1"
    ]
    make.apply(f"/imports/{told['job']['hid']}/apply")
    (row,) = preview(alone, new[0], "2026-01-01", "true")["rows"]
    assert row["notes"] == [f"{kept}alone stays the host of vm-1 and registered with vakr"]
    (row,) = preview(alone, new[0], "2026-01-01", "")["rows"]
    assert row["notes"] == []

    # Left blank, it is a new one, and says nothing of what the file did not.
    made = preview(switches[1], new[1], "", "")
    assert "back_in_service" not in {change["field"] for change in made["rows"][0]["changes"]}
    make.apply(f"/imports/{made['job']['hid']}/apply")
    members = {one["item_hid"] for one in make.members(stack)}
    assert members == {switches[0]["hid"], new[1]["hid"]}
    events = [
        {entry["field"]: entry["new"] for entry in event["changes"]}
        for event in make.audit(record_type="item_replacement")
    ]
    assert [event.get("back_in_service") for event in reversed(events)] == [False, None]
    # An export says it of each, and loaded where they are it changes nothing.
    body = {"entity": "item_replacements", "format": "csv", "whole": True}
    text = client.post(f"{API}/exports", json=body, headers=inventory).content
    assert text.decode().splitlines()[0].endswith(",replaced_on,back_in_service")
    again = client.post(
        f"{API}/imports/preview",
        params={"entity": "item_replacements"},
        content=text,
        headers={**inventory, "Content-Type": "text/csv"},
    ).json()
    assert [row["outcome"] for row in again["rows"]] == ["unchanged", "unchanged"]


def test_the_file_of_replacements_is_in_the_order_they_were_made_where_it_loads_back(
    make: Maker, client: TestClient, inventory: dict[str, str]
) -> None:
    """Of two of one day, the later is the later one still once it is loaded, however the
    file was asked for: whole, or as the stored values of one table."""
    entry, _ = _switches(make, 1)
    switch = {"catalog_entry_hid": entry["hid"]}
    last, first = make.item(name="z", **switch), make.item(name="a", **switch)
    _replace(make, last, new_item_hid=first["hid"])
    _replace(make, make.get(f"/items/{first['hid']}"), new_item_hid=last["hid"])

    def old_items(**asked: Any) -> list[str]:
        body = {"entity": "item_replacements", "format": "json", **asked}
        answer = client.post(f"{API}/exports", json=body, headers=inventory).json()
        return [record["old_item"] for record in answer["records"]]

    assert old_items(whole=True) == old_items(own_values=True) == ["z", "a"]
    # As the list shows them, and in the order that is asked for, as ever.
    assert old_items() == ["a", "z"]
    assert old_items(own_values=True, sort=["old.name"]) == ["a", "z"]
