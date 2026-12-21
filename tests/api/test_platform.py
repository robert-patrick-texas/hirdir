"""The platform of a model and of an item (P-393): a value of the list `platform`, which a
model has as the one it usually runs and an item has as its own, where it runs another.
The item's in force is worked out when it is read, as `do_not_renew` is, and nothing is
copied down. The lists, the files and the bulk edit carry it; the bundle is tested with
the bundle."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker, errors
from tests.api.test_contracts import Desk
from tests.api.test_files import Files, changes, table


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    return Desk(client, inventory)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _platform(item: dict[str, Any]) -> tuple[Any, str, str | None]:
    found = item["effective"]["platform"]
    return found["value"], found["source"], found["source_hid"]


@pytest.fixture
def gear(desk: Desk) -> dict[str, Any]:
    """A Catalyst model that runs IOS, a Nexus model with no one platform, and switches of
    each: one Nexus runs NX-OS, by its own word."""
    cisco = desk.vendor("Cisco")
    desk.cisco = cisco
    catalyst = desk.entry(cisco, "C9300-48P", platform="cisco_ios")
    nexus = desk.entry(cisco, "N9K-C93180YC-FX")
    return {
        "catalyst": catalyst,
        "nexus": nexus,
        "sw1": desk.switch(catalyst, "FCW0000X001", hostname="site2-sw-01"),
        "sw2": desk.switch(catalyst, "FCW0000X002", hostname="site2-sw-02"),
        "nx1": desk.switch(nexus, "FDO0000N001", hostname="site2-nx-01", platform="cisco_nxos"),
        "nx2": desk.switch(nexus, "FDO0000N002", hostname="site2-nx-02"),
    }


def _off(make: Maker, value: str) -> None:
    """Make a value of the list `platform` one that the list offers no more."""
    (choice,) = [one for one in make.get("/choices", list="platform") if one["value"] == value]
    make.patch(f"/choices/{choice['hid']}", {"row_version": choice["row_version"], "active": False})


def test_a_model_has_a_platform_from_the_list(desk: Desk, gear: dict) -> None:
    catalyst, nexus = gear["catalyst"], gear["nexus"]
    assert (catalyst["platform"], nexus["platform"]) == ("cisco_ios", None)
    # Changed, written as the list spells it, and cleared by null: a model may have none.
    path = f"/catalog-entries/{nexus['hid']}"
    assert desk.change(path, platform="CISCO_NXOS")["platform"] == "cisco_nxos"
    assert desk.change(path, platform=None)["platform"] is None
    assert desk.get(path)["platform"] is None
    # A value that the list does not offer is refused at the field.
    now = desk.get(path)
    for value in ("cisco_xe", "ios xe"):
        body = {"row_version": now["row_version"], "platform": value}
        assert "platform" in errors(desk.patch(path, body, 422)), value
    refused = desk.post(
        "/catalog-entries", {"vendor_hid": desk.cisco["hid"], "pid": "X-1", "platform": "nxos"}, 422
    )
    assert "platform" in errors(refused)
    # One the list offers no more is refused too, and a model that has it keeps it.
    _off(desk, "cisco_ios")
    now = desk.get(path)
    body = {"row_version": now["row_version"], "platform": "cisco_ios"}
    assert "platform" in errors(desk.patch(path, body, 422))
    kept = desk.change(f"/catalog-entries/{catalyst['hid']}", platform="cisco_ios", model_name="x")
    assert (kept["platform"], kept["model_name"]) == ("cisco_ios", "x")

    # Each change is audited.
    trail = desk.audit(record_type="catalog_entry", record_hid=nexus["hid"])
    assert [event["changes"] for event in trail[:2]] == [
        [{"field": "platform", "old": "cisco_nxos", "new": None}],
        [{"field": "platform", "old": None, "new": "cisco_nxos"}],
    ]


def test_an_item_has_the_platform_of_its_model_unless_it_has_its_own(
    desk: Desk, gear: dict
) -> None:
    catalyst = gear["catalyst"]
    assert _platform(gear["sw1"]) == ("cisco_ios", "catalog", catalyst["hid"])
    assert gear["sw1"]["platform"] is None
    assert _platform(gear["nx1"]) == ("cisco_nxos", "own", gear["nx1"]["hid"])
    assert gear["nx1"]["platform"] == "cisco_nxos"
    # A model with none gives none, and so does an item with no model and none of its own.
    assert _platform(gear["nx2"]) == (None, "none", None)
    assert _platform(desk.item(name="site2-phone-01")) == (None, "none", None)
    # A minor item has its own model's, not that of the item it is in.
    module = desk.entry(desk.cisco, "C9300-NM-8X", platform="linux")
    minor = desk.item(
        catalog_entry_hid=module["hid"],
        serial_number="FOC0000X001",
        parent_item_hid=gear["sw1"]["hid"],
    )
    assert _platform(minor) == ("linux", "catalog", module["hid"])

    # Nothing is copied down: the model is changed, and its items show it at once.
    desk.change(f"/catalog-entries/{catalyst['hid']}", platform="cisco_xr")
    again = desk.get(f"/items/{gear['sw1']['hid']}")
    assert (_platform(again), again["row_version"]) == (
        ("cisco_xr", "catalog", catalyst["hid"]),
        gear["sw1"]["row_version"],
    )
    # Its own overrides, and null has its model's again.
    path = f"/items/{gear['sw1']['hid']}"
    own = desk.change(path, platform="Arista_EOS")
    assert (_platform(own), own["platform"]) == (("arista_eos", "own", own["hid"]), "arista_eos")
    back = desk.change(path, platform=None)
    assert (_platform(back), back["platform"]) == (("cisco_xr", "catalog", catalyst["hid"]), None)
    # A value that the list does not offer is refused at the field, a new one that it
    # offers no more too; one that the item has already stays.
    for value in ("cisco_xe", "junos"):
        refused = desk.patch(path, {"row_version": back["row_version"], "platform": value}, 422)
        assert "platform" in errors(refused), value
    refused = desk.post("/items", {"name": "x", "platform": "nxos"}, 422)
    assert "platform" in errors(refused)
    _off(desk, "cisco_nxos")
    nx2 = f"/items/{gear['nx2']['hid']}"
    body = {"row_version": gear["nx2"]["row_version"], "platform": "cisco_nxos"}
    assert "platform" in errors(desk.patch(nx2, body, 422))
    kept = desk.change(f"/items/{gear['nx1']['hid']}", platform="cisco_nxos", name="nexus one")
    assert (kept["platform"], kept["name"]) == ("cisco_nxos", "nexus one")

    # Each change is audited.
    trail = desk.audit(record_type="item", record_hid=gear["sw1"]["hid"])
    assert [event["changes"] for event in trail[:2]] == [
        [{"field": "platform", "old": "arista_eos", "new": None}],
        [{"field": "platform", "old": None, "new": "arista_eos"}],
    ]


def test_a_platform_is_set_only_by_the_inventory_role(
    gear: dict, client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    for path, record in (
        ("items", gear["sw1"]),
        ("catalog-entries", gear["catalyst"]),
    ):
        body = {"row_version": record["row_version"], "platform": "linux"}
        answer = client.patch(f"/api/v1/{path}/{record['hid']}", json=body, headers=viewer)
        assert answer.status_code == 403, path
    assert make.get(f"/items/{gear['sw1']['hid']}")["effective"]["platform"]["value"] == "cisco_ios"


def test_the_lists_filter_and_sort_by_the_platform(desk: Desk, gear: dict) -> None:
    # A Nexus model that runs NX-OS: its switch is found by its model's platform, as the
    # other by its own.
    nine = desk.entry(desk.cisco, "N9K-C9336C-FX2", platform="cisco_nxos")
    desk.switch(nine, "FDO0000N003", hostname="site2-nx-03")
    found = desk.found(filter="effective.platform:eq:cisco_nxos", sort="name")
    assert found == ["site2-nx-01", "site2-nx-03"]
    assert desk.found(filter="effective.platform:eq:CISCO_IOS", sort="name") == [
        "site2-sw-01",
        "site2-sw-02",
    ]
    assert desk.found(filter="effective.platform:empty:true") == ["site2-nx-02"]
    assert desk.found(filter="effective.platform:in:cisco_ios,cisco_nxos")[-1] == "site2-sw-02"
    # Its own, and its model's.
    assert desk.found(filter="platform:eq:cisco_nxos") == ["site2-nx-01"]
    assert desk.get("/items", filter="platform:empty:true")["total"] == 4
    assert desk.found(filter="catalog.platform:eq:cisco_nxos") == ["site2-nx-03"]
    assert desk.found(filter="catalog.platform:empty:true", sort="name") == [
        "site2-nx-01",
        "site2-nx-02",
    ]
    # Sorted by the platform in force, blank last as every sort has it.
    ordered = desk.found(sort="effective.platform,name")
    assert ordered == ["site2-sw-01", "site2-sw-02", "site2-nx-01", "site2-nx-03", "site2-nx-02"]
    # The same in a query, which joins what it reads.
    wanted = {"field": "effective.platform", "op": "eq", "value": "cisco_nxos"}
    asked = desk.post("/items/query", {"filter": wanted, "sort": ["name"]}, 200)
    assert [one["hostname"] for one in asked["items"]] == ["site2-nx-01", "site2-nx-03"]

    models = desk.get("/catalog-entries", filter="platform:eq:cisco_nxos")["items"]
    assert [model["pid"] for model in models] == ["N9K-C9336C-FX2"]
    blank = desk.get("/catalog-entries", filter="platform:empty:true")["items"]
    assert [model["pid"] for model in blank] == ["N9K-C93180YC-FX"]
    by_platform = desk.get("/catalog-entries", sort="-platform,pid")["items"]
    assert [model["pid"] for model in by_platform] == [
        "N9K-C9336C-FX2",
        "C9300-48P",
        "N9K-C93180YC-FX",
    ]


def test_a_platform_in_use_is_not_deleted(desk: Desk, gear: dict) -> None:
    by_value = {one["value"]: one for one in desk.get("/choices", list="platform")}
    assert list(by_value) == [
        "cisco_ios",
        "cisco_nxos",
        "cisco_xr",
        "juniper_junos",
        "arista_eos",
        "linux",
        "linux_shell",
    ]
    # cisco_ios by a model, cisco_nxos by an item alone.
    desk.delete(f"/choices/{by_value['cisco_ios']['hid']}", 409)
    desk.delete(f"/choices/{by_value['cisco_nxos']['hid']}", 409)
    desk.delete(f"/choices/{by_value['linux']['hid']}")
    desk.change(f"/items/{gear['nx1']['hid']}", platform=None)
    desk.delete(f"/choices/{by_value['cisco_nxos']['hid']}")
    # An Admin adds one, which a model may then have.
    added = desk.post("/choices", {"list": "platform", "value": "paloalto_panos"})
    firewall = desk.entry(desk.vendor("Palo Alto Networks"), "PA-3410", platform="paloalto_panos")
    assert (added["value"], firewall["platform"]) == ("paloalto_panos", "paloalto_panos")


def test_a_platform_the_list_offers_no_more_is_kept_in_any_case(
    desk: Desk, gear: dict, files: Files
) -> None:
    """A value of the list is the same whatever its case. So a model or an item keeps a
    platform it has, which the list offers no more, also where a change spells it in
    another case, and it stays as the list spells it."""
    _off(desk, "cisco_ios")
    _off(desk, "cisco_nxos")
    model = desk.change(f"/catalog-entries/{gear['catalyst']['hid']}", platform="CISCO_IOS")
    item = desk.change(f"/items/{gear['nx1']['hid']}", platform="Cisco_NXOS")
    assert (model["platform"], item["platform"]) == ("cisco_ios", "cisco_nxos")
    assert (model["row_version"], item["row_version"]) == (
        gear["catalyst"]["row_version"],
        gear["nx1"]["row_version"],
    )
    for entity, text in (
        ("catalog_entries", "vendor,pid,platform\nCisco,C9300-48P,CISCO_IOS\n"),
        (
            "items",
            "vendor,pid,serial_number,platform\nCisco,N9K-C93180YC-FX,FDO0000N001,CISCO_NXOS\n",
        ),
    ):
        preview = files.preview(entity, text)
        assert [row["outcome"] for row in preview["rows"]] == ["unchanged"], entity
    # A bulk edit too.
    body = {"hids": [gear["nx1"]["hid"]], "set": {"platform": "CISCO_NXOS"}}
    assert [row["outcome"] for row in desk.post("/items/bulk-update", body)["rows"]] == [
        "unchanged"
    ]


# --- the files and the bulk edit -------------------------------------------------------


def test_each_file_writes_the_platform_and_loads_back_with_no_change(
    desk: Desk, gear: dict, files: Files
) -> None:
    models = table(files.export("catalog_entries", sort=["pid"]))
    columns = list(models[0])
    assert columns.index("platform") == columns.index("function") + 1
    assert {row["pid"]: row["platform"] for row in models} == {
        "C9300-48P": "cisco_ios",
        "N9K-C93180YC-FX": "",
    }
    # An export in force writes the platform in force, with where it comes from.
    in_force = files.export("items", include_sources=True, sort=["serial_number"])
    rows = table(in_force)
    columns = list(rows[0])
    # Each source beside its column.
    assert columns.index("platform") == columns.index("do_not_renew_source") + 1
    assert columns.index("platform_source") == columns.index("platform") + 1
    assert [(row["platform"], row["platform_source"]) for row in rows] == [
        ("cisco_ios", "catalog"),
        ("cisco_ios", "catalog"),
        ("cisco_nxos", "own"),
        ("", "none"),
    ]
    # One with own values writes the item's own.
    own = files.export("items", own_values=True, sort=["serial_number"])
    columns = list(table(own)[0])
    assert columns.index("platform") == columns.index("do_not_renew") + 1
    assert [row["platform"] for row in table(own)] == ["", "", "cisco_nxos", ""]

    # Each loads back as it is, and changes nothing: the platform in force that an item
    # has from its model stays inherited.
    for entity, text in (("catalog_entries", files.export("catalog_entries")), ("items", own)):
        preview = files.preview(entity, text)
        assert {row["outcome"] for row in preview["rows"]} == {"unchanged"}, entity
    preview = files.preview("items", in_force)
    assert {row["outcome"] for row in preview["rows"]} == {"unchanged"}
    files.apply(preview)
    after = desk.get(f"/items/{gear['sw1']['hid']}")
    assert (after["platform"], after["row_version"]) == (None, gear["sw1"]["row_version"])


def test_a_file_of_models_sets_the_platform_and_refuses_one_the_list_lacks(
    desk: Desk, gear: dict, files: Files
) -> None:
    head = "vendor,pid,platform\n"
    loaded = files.load(
        "catalog_entries", head + "Cisco,N9K-C93180YC-FX,Cisco_NXOS\nCisco,C9300-48P,!clear\n"
    )
    assert loaded["updated"] == 2
    entries = {one["pid"]: one["platform"] for one in desk.get("/catalog-entries")["items"]}
    assert entries == {"C9300-48P": None, "N9K-C93180YC-FX": "cisco_nxos"}
    assert _platform(desk.get(f"/items/{gear['nx2']['hid']}"))[:2] == ("cisco_nxos", "catalog")
    # A value that the list does not offer, or offers no more, is refused at the column.
    _off(desk, "linux")
    preview = files.preview(
        "catalog_entries", head + "Cisco,C9300-48P,cisco_xe\nCisco,N9K-C93180YC-FX,linux\n"
    )
    reasons = [[one["field"] for one in row["reasons"]] for row in preview["rows"]]
    assert reasons == [["platform"], ["platform"]]
    # A file from before, with no such column, changes nothing of it.
    files.load("catalog_entries", "vendor,pid,model_name\nCisco,N9K-C93180YC-FX,Nexus 93180\n")
    assert desk.get(f"/catalog-entries/{gear['nexus']['hid']}")["platform"] == "cisco_nxos"


def test_a_file_of_items_sets_its_own_platform_and_the_very_one_inherited_is_no_override(
    desk: Desk, gear: dict, files: Files
) -> None:
    head = "vendor,pid,serial_number,platform\n"
    # A row that holds what the item has from its model leaves it inheriting, whatever
    # its case.
    for value in ("cisco_ios", "CISCO_IOS"):
        same = files.preview("items", f"{head}Cisco,C9300-48P,FCW0000X001,{value}\n")
        assert same["rows"][0]["outcome"] == "unchanged", value
    files.load(
        "items",
        head + "Cisco,C9300-48P,FCW0000X002,juniper_junos\n"
        "Cisco,N9K-C93180YC-FX,FDO0000N001,!clear\n"
        "Cisco,N9K-C93180YC-FX,FDO0000N002,cisco_nxos\n",
    )
    assert _platform(desk.get(f"/items/{gear['sw2']['hid']}"))[:2] == ("juniper_junos", "own")
    assert _platform(desk.get(f"/items/{gear['nx1']['hid']}")) == (None, "none", None)
    assert _platform(desk.get(f"/items/{gear['nx2']['hid']}"))[:2] == ("cisco_nxos", "own")
    # !clear gives an item its model's again.
    files.load("items", f"{head}Cisco,C9300-48P,FCW0000X002,!clear\n")
    assert _platform(desk.get(f"/items/{gear['sw2']['hid']}"))[:2] == ("cisco_ios", "catalog")
    # A value that the list does not offer is refused at the column; one the item has
    # already, which the list offers no more, is no change.
    _off(desk, "cisco_nxos")
    preview = files.preview(
        "items",
        f"{head}Cisco,C9300-48P,FCW0000X001,ios\n"
        "Cisco,C9300-48P,FCW0000X002,cisco_nxos\n"
        "Cisco,N9K-C93180YC-FX,FDO0000N002,cisco_nxos\n",
    )
    assert [row["outcome"] for row in preview["rows"]] == ["rejected", "rejected", "unchanged"]
    assert [[one["field"] for one in row["reasons"]] for row in preview["rows"][:2]] == [
        ["platform"],
        ["platform"],
    ]
    # A file from before, with no such column, changes nothing of it.
    files.load("items", "vendor,pid,serial_number,name\nCisco,N9K-C93180YC-FX,FDO0000N002,nx\n")
    assert _platform(desk.get(f"/items/{gear['nx2']['hid']}"))[:2] == ("cisco_nxos", "own")


def test_a_bulk_edit_sets_an_items_own_platform_and_clears_it(desk: Desk, gear: dict) -> None:
    preview = desk.post(
        "/items/bulk-update", {"filter": "hostname:prefix:site2-", "set": {"platform": "cisco_ios"}}
    )
    told = {row["record_hid"]: changes(row) for row in preview["rows"] if row["changes"]}
    # The Catalyst switches have it from their model already, and are left inheriting.
    assert told == {
        gear["nx1"]["hid"]: {"platform": ("cisco_nxos", "cisco_ios")},
        gear["nx2"]["hid"]: {"platform": (None, "cisco_ios")},
    }
    assert desk.apply(f"/items/bulk-update/{preview['job']['hid']}/apply")["status"] == "applied"
    assert _platform(desk.get(f"/items/{gear['nx2']['hid']}"))[:2] == ("cisco_ios", "own")
    assert _platform(desk.get(f"/items/{gear['sw1']['hid']}"))[:2] == ("cisco_ios", "catalog")
    cleared = desk.post(
        "/items/bulk-update", {"hids": [gear["nx2"]["hid"]], "set": {"platform": None}}
    )
    assert desk.apply(f"/items/bulk-update/{cleared['job']['hid']}/apply")["status"] == "applied"
    assert _platform(desk.get(f"/items/{gear['nx2']['hid']}")) == (None, "none", None)
    # A value that the list does not offer is refused at the field.
    refused = desk.post(
        "/items/bulk-update", {"hids": [gear["nx2"]["hid"]], "set": {"platform": "nxos"}}
    )
    assert [[one["field"] for one in row["reasons"]] for row in refused["rows"]] == [["platform"]]


def test_the_walk_names_a_platform_by_its_label(desk: Desk, gear: dict) -> None:
    """Why an item has its platform says each value as the page says it elsewhere: by its
    label in the list, and not by the value that is stored."""

    def steps(item: dict[str, Any]) -> list[tuple[Any, ...]]:
        found = desk.get(f"/items/{item['hid']}/resolution")["fields"]
        walk = next(one for one in found if one["field"] == "platform")
        return [walk["label"], *((step["level"], step["label"]) for step in walk["steps"])]

    assert steps(gear["sw1"]) == [
        "Cisco IOS and IOS XE",
        ("own", None),
        ("catalog", "Cisco IOS and IOS XE"),
    ]
    assert steps(gear["nx1"]) == ["Cisco NX-OS", ("own", "Cisco NX-OS"), ("catalog", None)]
