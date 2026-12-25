"""How a tool is to watch a device, `watch` of an item (P-389 (1)): `full`, or `ping`, by
ping only. By the API, for many at once, by a file and by the command line. What the bundle
makes of it is in `test_bundle.py`."""

import csv
import io
import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.domain.errors import REQUIRED
from tests.api import test_cli
from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files

PROD = {"lifecycle_state": "Prod", "disposition": "Production", "expected_online": True}
# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def watched(make: Maker) -> dict[str, str]:
    """What each item is said to be watched by, by its name."""
    everything = {"include_drafts": True, "include_archived": True}
    return {one["name"]: one["watch"] for one in make.get("/items", **everything)["items"]}


def test_every_item_has_it_and_a_person_sets_it(make: Maker) -> None:
    assert make.item(name="sw-1", **PROD)["watch"] == "full"
    item = make.item(name="sw-2", watch="ping", **PROD)
    assert item["watch"] == "ping"
    path = f"/items/{item['hid']}"

    full = make.patch(path, {"row_version": 1, "watch": "full"})

    assert (full["watch"], full["row_version"], full["health"]) == ("full", 2, item["health"])
    [event] = make.audit(record_type="item", record_hid=item["hid"], action="update")
    assert event["changes"] == [{"field": "watch", "old": "ping", "new": "full"}]
    # Given again as it is, it changes nothing.
    assert make.patch(path, {"row_version": 2, "watch": "full"})["row_version"] == 2
    # It is never blank, and is one of the two.
    refused = make.patch(path, {"row_version": 2, "watch": None}, 422)
    assert errors(refused) == {"watch": REQUIRED}
    for body in ({"row_version": 2, "watch": "snmp"}, {"row_version": 2, "watch": ""}):
        assert list(errors(make.patch(path, body, 422))) == ["watch"]
    assert list(errors(make.post("/items", {"name": "sw-3", "watch": "none"}, 422))) == ["watch"]


def test_an_item_with_no_state_of_its_own_is_changed_too(make: Maker) -> None:
    chassis = make.item(name="sw-1")
    for item in (chassis, make.item(name="PS-A", parent_item_hid=chassis["hid"])):
        assert item["lifecycle_state"] is None
        ping = make.patch(f"/items/{item['hid']}", {"row_version": 1, "watch": "ping"})
        assert (ping["watch"], ping["lifecycle_state"], ping["row_version"]) == ("ping", None, 2)


def test_a_part_a_draft_and_a_retired_item_hold_it_and_a_move_leaves_it(make: Maker) -> None:
    switch = make.item(name="sw-1", watch="ping", **PROD)
    # A part says its own, and has none from the item it is in.
    make.item(name="PS-A", parent_item_hid=switch["hid"])
    make.item(name="PS-B", parent_item_hid=switch["hid"], watch="ping")
    make.item(name="planned", record_status="draft", watch="ping")
    gone = make.item(name="gone", watch="ping")
    make.post(f"/items/{gone['hid']}/retire", {"row_version": 1}, 200)
    make.move(switch, "Down", reason="maintenance")
    assert watched(make) == {
        "sw-1": "ping",
        "PS-A": "full",
        "PS-B": "ping",
        "planned": "ping",
        "gone": "ping",
    }


def test_a_list_is_filtered_and_sorted_by_it(make: Maker) -> None:
    for number, watch in enumerate(("ping", "full", "ping"), start=1):
        make.item(name=f"sw-{number}", watch=watch)
    assert make.found(filter="watch:eq:ping") == ["sw-1", "sw-3"]
    assert make.found(filter="watch:ne:ping") == ["sw-2"]
    for sort, names in (("watch,name", "sw-2 sw-1 sw-3"), ("-watch,name", "sw-1 sw-3 sw-2")):
        rows = make.get("/items", sort=sort)["items"]
        assert [row["name"] for row in rows] == names.split()


def test_it_is_set_for_many_at_once(make: Maker) -> None:
    for number in range(1, 4):
        make.item(name=f"sw-{number}")
    body = {"filter": "name:prefix:sw-", "set": {"watch": "ping"}}
    preview = make.post("/items/bulk-update", body)
    assert [row["changes"] for row in preview["rows"]] == [
        [{"field": "watch", "old": "full", "new": "ping", "as_in_file": None}]
    ] * 3
    make.apply(f"/items/bulk-update/{preview['job']['hid']}/apply")
    assert set(watched(make).values()) == {"ping"}
    blank = make.post("/items/bulk-update", {**body, "set": {"watch": None}})
    assert {row["reasons"][0]["message"] for row in blank["rows"]} == {"required"}


def test_a_file_sets_it_and_one_without_the_column_leaves_it(make: Maker, files: Files) -> None:
    make.item(asset_tag="A-1", name="sw-1", watch="ping")
    files.load("items", "asset_tag,name\nA-1,sw-one\nA-2,sw-two\n")
    assert watched(make) == {"sw-one": "ping", "sw-two": "full"}

    files.load("items", "asset_tag,watch\nA-1,\nA-2,Ping\n")
    assert watched(make) == {"sw-one": "ping", "sw-two": "ping"}

    text = "asset_tag,name,watch\nA-1,,!clear\nA-2,,icmp\nA-3,sw-three,!clear\n"
    preview = files.preview("items", text)
    assert [row["reasons"] for row in preview["rows"]] == [
        [{"field": "watch", "message": "required"}],
        [{"field": "watch", "message": "one of full, ping"}],
        # A row that makes its record leaves a cleared field out.
        [],
    ]
    made = {one["field"]: one["new"] for one in preview["rows"][2]["changes"]}
    assert made["watch"] == "full"

    # What an export writes loads back, and says nothing new.
    for format_ in ("csv", "json"):
        text = files.export("items", format=format_)
        rows = (
            list(csv.DictReader(io.StringIO(text)))
            if format_ == "csv"
            else json.loads(text)["records"]
        )
        assert [row["watch"] for row in rows] == ["ping", "ping"]
        again = files.preview("items", text if format_ == "csv" else json.loads(text))
        assert again["job"]["unchanged"] == 2


def test_the_command_line_sets_it_shows_it_and_lists_by_it(run, make: Maker) -> None:
    make.item(name="sw-1", **PROD)
    make.item(name="sw-2", **PROD)
    assert f"{'watch:':<21}full\n" in run("items", "show", "sw-1").stdout
    assert "watch: full → ping" in run("items", "set", "sw-1", "watch=ping").stdout
    shown = run("items", "show", "sw-1").stdout
    assert f"{'expected_online:':<21}true\n{'watch:':<21}ping\n" in shown
    listed = run("items", "list", "--filter", "watch:eq:ping", "--columns", "name,watch").stdout
    assert [line.split()[-2:] for line in listed.splitlines()[1:]] == [["sw-1", "ping"]]
    assert "one of full, ping" in run("items", "set", "sw-1", "watch=snmp", expect=4).stdout


def test_a_view_only_account_does_not_set_it(
    client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    item: dict[str, Any] = make.item(name="sw-1")
    body = {"row_version": 1, "watch": "ping"}
    refused = client.patch(f"{API}/items/{item['hid']}", json=body, headers=viewer)
    assert refused.status_code == 403
    assert make.get(f"/items/{item['hid']}")["watch"] == "full"
