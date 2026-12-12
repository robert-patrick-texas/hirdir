"""The IDs of records in linked systems (P-341, P-349): entered by a person, one to a
record and a system, unique among the records of one kind, removed outright, and gone
with the record that an Admin deletes."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files, counts, table

IDS = "/external-ids"
# Every kind of record a system shows on, as `shows_on` names it and as an ID does.
KINDS = {
    "items": "item",
    "device_groups": "device_group",
    "regions": "region",
    "sites": "site",
    "locations": "location",
    "circuits": "circuit",
    "circuit_groups": "circuit_group",
    "vendors": "vendor",
}


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def records(make: Maker) -> dict[str, dict[str, Any]]:
    """One record of each kind, by the kind."""
    places = make.layout()
    switch = make.item(name="sw-1", serial_number="FCW0000X001")
    circuit = make.post(
        "/circuits",
        {"name": "WAN 1", "a_location_hid": places["room"]["hid"], "z_note": "The far end"},
    )
    return {
        "item": switch,
        "device_group": make.group("Core", "custom"),
        "region": places["central"],
        "site": places["site"],
        "location": places["room"],
        "circuit": circuit,
        "circuit_group": make.post("/circuit-groups", {"name": "East ring"}),
        "vendor": make.vendor("Example Maker"),
    }


def _system(make: Maker, name: str = "Building desk", **more: Any) -> dict[str, Any]:
    body = {"integration": "linked", "shows_on": list(KINDS), **more}
    return make.post("/external-systems", {"name": name, **body})


def _id(
    make: Maker,
    system: dict[str, Any],
    kind: str,
    record: dict[str, Any],
    text: str = "B-1042",
    expect: int = 201,
) -> dict[str, Any]:
    body = {
        "system_hid": system["hid"],
        "record_type": kind,
        "record_hid": record["hid"],
        "external_id": text,
    }
    return make.post(IDS, body, expect)


def _change_system(make: Maker, system: dict[str, Any], **fields: Any) -> dict[str, Any]:
    now = make.get(f"/external-systems/{system['hid']}")
    body = {"row_version": now["row_version"], **fields}
    return make.patch(f"/external-systems/{system['hid']}", body)


def test_a_record_of_each_kind_has_an_id_in_a_linked_system(
    make: Maker, records: dict[str, Any]
) -> None:
    desk = _system(make)
    for kind, record in records.items():
        made = _id(make, desk, kind, record, " B-1042 ")
        # Unique among the records of one kind alone, so that each has the same.
        assert (made["record_type"], made["record_hid"], made["external_id"]) == (
            kind,
            record["hid"],
            "B-1042",
        )
        assert made["system"]["name"] == "Building desk"
        assert make.get(f"{IDS}/{made['hid']}") == made
    labels = {one["record_type"]: one["label"] for one in make.get(IDS)["items"]}
    assert labels == {
        "item": "sw-1",
        "device_group": "Core",
        "region": "Americas > Central",
        "site": "Americas > Central > Site-2",
        "location": "Americas > Central > Site-2 > Building 1 > Room 102",
        "circuit": "WAN 1",
        "circuit_group": "East ring",
        "vendor": "Example Maker",
    }


def test_an_id_is_entered_changed_and_removed_each_with_its_event(
    make: Maker, records: dict[str, Any]
) -> None:
    desk, site = _system(make), records["site"]
    made = _id(make, desk, "site", site)
    path = f"{IDS}/{made['hid']}"
    changed = make.patch(path, {"row_version": 1, "external_id": "B-7"})
    assert (changed["external_id"], changed["row_version"]) == ("B-7", 2)
    make.patch(path, {"row_version": 1, "external_id": "B-8"}, 409)
    assert "external_id" in errors(make.patch(path, {"row_version": 2, "external_id": " "}, 422))
    make.patch(path, {"row_version": 2, "external_id": None}, 422)
    make.delete(path)
    make.get(path, expect=404)
    assert make.get(IDS)["total"] == 0
    events = make.audit(record_type="external_id", record_hid=made["hid"])
    assert [one["action"] for one in events] == ["delete", "update", "create"]
    held = {one["field"]: one["old"] for one in events[0]["changes"]}
    assert held == {
        "system_hid": desk["hid"],
        "record_type": "site",
        "record_hid": site["hid"],
        "external_id": "B-7",
    }


def test_a_record_has_one_id_in_a_system_and_an_id_one_record_of_a_kind(
    make: Maker, records: dict[str, Any]
) -> None:
    desk, site = _system(make), records["site"]
    held = _id(make, desk, "site", site)
    again = _id(make, desk, "site", site, "B-2", 409)
    assert "record_hid" in errors(again)
    assert again["existing"]["hid"] == held["hid"]
    other = make.site("Site-3", records["region"])
    taken = _id(make, desk, "site", other, "B-1042", 409)
    assert "Site-2" in errors(taken)["external_id"]
    assert (taken["existing"]["record_type"], taken["existing"]["hid"]) == ("site", site["hid"])
    second = _id(make, desk, "site", other, "B-2")
    refused = make.patch(f"{IDS}/{second['hid']}", {"row_version": 1, "external_id": "B-1042"}, 409)
    assert "external_id" in errors(refused)
    # Another system has IDs of its own.
    _id(make, _system(make, "Facilities"), "site", other, "B-1042")


def test_an_id_is_taken_only_where_the_system_shows(make: Maker, records: dict[str, Any]) -> None:
    site, item = records["site"], records["item"]
    wiki = make.post("/external-systems", {"name": "Wiki"})
    assert "system_hid" in errors(_id(make, wiki, "site", site, expect=422))
    sites = _system(make, "Sites only", shows_on=["sites"])
    assert "record_type" in errors(_id(make, sites, "region", records["region"], expect=422))
    # A vendor's system shows on no place.
    portal = _system(make, "Portal", vendor_hid=records["vendor"]["hid"])
    assert "record_type" in errors(_id(make, portal, "site", site, expect=422))
    _id(make, portal, "circuit", records["circuit"])
    # The ID of an item or a group in a registered system is on its registration.
    watch = _system(make, "NetWatch", integration="registered")
    for kind in ("item", "device_group"):
        refused = errors(_id(make, watch, kind, records[kind], expect=422))
        assert "registration" in refused["record_type"]
    _id(make, watch, "site", site)
    # What is not there, and what is retired.
    nothing = {"hid": "0199a0b0-0000-7000-8000-000000000000"}
    assert "system_hid" in errors(_id(make, nothing, "site", site, expect=422))
    assert "record_hid" in errors(_id(make, sites, "site", item, expect=422))
    assert "record_type" in errors(_id(make, sites, "contract", site, expect=422))
    assert "external_id" in errors(_id(make, sites, "site", site, " ", expect=422))
    make.post(f"/external-systems/{sites['hid']}/retire", {"row_version": 1}, 200)
    assert "system_hid" in errors(_id(make, sites, "site", site, expect=422))
    make.post(f"/items/{item['hid']}/retire", {"row_version": 1}, 200)
    desk = _system(make)
    assert "record_hid" in errors(_id(make, desk, "item", item, expect=422))


def test_a_kind_taken_away_keeps_its_ids_on_record(make: Maker, records: dict[str, Any]) -> None:
    desk = _system(make)
    made = _id(make, desk, "site", records["site"])
    _change_system(make, desk, shows_on=["items"])
    assert make.get(f"{IDS}/{made['hid']}")["external_id"] == "B-1042"
    make.delete(f"{IDS}/{made['hid']}")


def test_the_list_is_filtered_and_sorted(make: Maker, records: dict[str, Any]) -> None:
    desk, map_ = _system(make), _system(make, "Map")
    _id(make, desk, "site", records["site"], "B-1")
    _id(make, desk, "location", records["location"], "B-2")
    _id(make, map_, "site", records["site"], "M-1")

    def found(**params: Any) -> list[str]:
        return [one["external_id"] for one in make.get(IDS, **params)["items"]]

    assert found() == ["B-2", "B-1", "M-1"]
    assert found(filter="system:eq:Map") == ["M-1"]
    assert found(filter="system.name:eq:Map") == ["M-1"]
    assert found(filter=f"system_hid:eq:{desk['hid']} record_type:eq:site") == ["B-1"]
    assert found(filter=f"record_hid:eq:{records['site']['hid']}") == ["B-1", "M-1"]
    assert found(filter="external_id:eq:b-2") == ["B-2"]
    assert found(sort="-external_id") == ["M-1", "B-2", "B-1"]
    assert found(sort="record_type,-system") == ["B-2", "M-1", "B-1"]


def test_inventory_writes_an_id_and_view_only_reads_it(
    client: TestClient, make: Maker, records: dict[str, Any], viewer: dict[str, str]
) -> None:
    desk = _system(make)
    made = _id(make, desk, "site", records["site"])
    path = f"{API}{IDS}/{made['hid']}"
    assert client.get(path, headers=viewer).status_code == 200
    assert client.get(API + IDS, headers=viewer).status_code == 200
    body = {"row_version": 1, "external_id": "B-2"}
    new = {
        "system_hid": desk["hid"],
        "record_type": "region",
        "record_hid": records["region"]["hid"],
        "external_id": "B-1",
    }
    assert client.post(API + IDS, json=new, headers=viewer).status_code == 403
    assert client.patch(path, json=body, headers=viewer).status_code == 403
    assert client.delete(path, headers=viewer).status_code == 403


def test_the_ids_of_a_deleted_record_go_with_it(
    client: TestClient, make: Maker, records: dict[str, Any], admin: dict[str, str]
) -> None:
    desk = _system(make)
    held = {kind: _id(make, desk, kind, records[kind]) for kind in ("item", "device_group")}
    kept = _id(make, desk, "site", records["site"])
    for kind, path in (("item", "/items"), ("device_group", "/device-groups")):
        body = {"hids": [records[kind]["hid"]], "reason": "Entered twice."}
        deleted = client.post(f"{API}{path}/delete", json=body, headers=admin)
        assert deleted.status_code == 200, deleted.text
        event = make.audit(record_type=kind, record_hid=records[kind]["hid"])[0]
        went = next(one["old"] for one in event["changes"] if one["field"] == "external_ids")
        assert [(one["hid"], one["external_id"]) for one in went] == [(held[kind]["hid"], "B-1042")]
        own = make.audit(record_type="external_id", record_hid=held[kind]["hid"])[0]
        said = {one["field"]: (one["old"], one["new"]) for one in own["changes"]}
        assert own["action"] == "delete"
        assert said["external_id"] == ("B-1042", None)
        assert said["deleted_with"] == (None, records[kind]["hid"])
    assert [one["hid"] for one in make.get(IDS)["items"]] == [kept["hid"]]


# --- the file ------------------------------------------------------------------------


def test_a_file_carries_the_ids_and_names_each_record_as_people_do(
    make: Maker, files: Files, records: dict[str, Any]
) -> None:
    desk = _system(make, short_name="desk")
    for kind, record in records.items():
        _id(make, desk, kind, record, f"X-{kind}")
    text = files.export("external_ids")
    rows = {one["record_type"]: one for one in table(text)}
    assert {kind: one["record"] for kind, one in rows.items()} == {
        "item": "FCW0000X001",
        "device_group": "Core",
        "region": "Americas > Central",
        "site": "Americas > Central > Site-2",
        "location": "Americas > Central > Site-2 > Building 1 > Room 102",
        "circuit": "WAN 1",
        "circuit_group": "East ring",
        "vendor": "Example Maker",
    }
    assert {one["system"] for one in rows.values()} == {"Building desk"}
    assert counts(files.preview("external_ids", text)["job"]) == (0, 0, 8, 0)
    # With no HID, a row finds its ID by the system and the record.
    changed = files.load(
        "external_ids",
        "system,record_type,record,external_id\n"
        "desk,site,Americas > Central > Site-2,B-9\n"
        "desk,region,Americas,B-10\n",
    )
    assert counts(changed) == (1, 1, 0, 0)
    found = {one["label"]: one["external_id"] for one in make.get(IDS)["items"]}
    assert (found["Americas > Central > Site-2"], found["Americas"]) == ("B-9", "B-10")


def test_a_row_of_a_file_that_cannot_stand_is_rejected_at_its_column(
    make: Maker, files: Files, records: dict[str, Any]
) -> None:
    desk = _system(make)
    held = _id(make, desk, "site", records["site"])
    rows = files.preview(
        "external_ids",
        "hid,system,record_type,record,external_id\n"
        ",Nobody,site,Americas > Central > Site-2,B-1\n"
        ",Building desk,contract,X,B-1\n"
        ",Building desk,item,no-such,B-1\n"
        ",Building desk,,sw-1,B-1\n"
        ",Building desk,item,sw-1,\n"
        f"{held['hid']},Building desk,item,sw-1,B-1\n",
    )["rows"]
    assert [(one["outcome"], one["reasons"][0]["field"]) for one in rows] == [
        ("rejected", "system"),
        ("rejected", "record_type"),
        ("rejected", "record"),
        ("rejected", "record_type"),
        ("rejected", "external_id"),
        ("rejected", "record_type"),
    ]


def test_an_export_loads_back_though_the_system_shows_there_no_more(
    make: Maker, files: Files, records: dict[str, Any]
) -> None:
    # An inventory keeps what a system showed once. Its file is loaded into another as it
    # is, and the row says that nothing shows it.
    desk = _system(make)
    made = _id(make, desk, "site", records["site"])
    switch = _id(make, desk, "item", records["item"])
    _change_system(make, desk, shows_on=["regions"], integration="registered")
    text = files.export("external_ids")
    for one in (made, switch):
        make.delete(f"{IDS}/{one['hid']}")
    text = text.replace(made["hid"], "").replace(switch["hid"], "")
    preview = files.preview("external_ids", text)
    assert counts(preview["job"]) == (2, 0, 0, 0)
    notes = [" ".join(one["notes"]) for one in preview["rows"]]
    assert all("Building desk" in one for one in notes)
