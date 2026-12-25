"""What hirdir shares with the other tools, as a bundle (P-346, P-352).

Every bundle asked for here is held to the contract by the contract's own checker."""

from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from hirdir import __version__
from hirdir.config import Config
from hirdir.db.engine import make_engine, make_sessions
from hirdir.db.models import (
    AuditEvent,
    DeviceGroup,
    Item,
    ItemReplacement,
    Site,
)
from hirdir.io import bundle as bundles
from tests.api.inventory import API, Maker, errors
from tests.api.sharing import SEEN, Sharing, by_name, check, ends
from tests.api.test_read_once import sent

PROD: dict[str, Any] = {
    "lifecycle_state": "Prod",
    "disposition": "Production",
    "expected_online": True,
}


@pytest.fixture
def share(
    client: TestClient, viewer: dict[str, str], make: Maker, db: Session, tmp_path: Path
) -> Sharing:
    return Sharing(client, viewer, make, db, tmp_path)


@pytest.fixture
def entry(make: Maker) -> dict[str, Any]:
    return make.entry(
        make.vendor(),
        model_name="Catalyst 9300 48-port",
        type="switch",
        function="access",
        platform="cisco_ios",
    )


def place(make: Maker, name: str, **site: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """Make a site with a code, in a region of its own, and a room at it."""
    region = make.region(f"Region of {name}")
    made = make.site(name, region, **{"code": name.lower(), **site})
    return made, make.location("Room 1", made)


# --- what it says of itself, and the places --------------------------------------------


def test_a_bundle_of_nothing_is_a_bundle(share: Sharing) -> None:
    response = share.get()
    assert response.headers["content-type"].startswith("application/json")
    name = response.headers["content-disposition"]
    assert name.startswith('attachment; filename="hirdir-netops-20')
    assert name.endswith('.json"')
    empty = check(response.content, share.folder)
    assert empty["producer"] == {
        "system": "hirdir",
        "version": __version__,
        "time_zone": "America/New_York",
    }
    assert (empty["contract"], empty["contract_version"]) == ("netops/exchange/1", "1.4.1")
    assert empty["mode"] == "full"
    assert {"audience", "since", "cursor"}.isdisjoint(empty)
    assert {name for name, value in empty.items() if value == []} == {
        "regions",
        "sites",
        "locations",
        "operators",
        "device_groups",
        "devices",
        "carrier_networks",
        "circuits",
        "catalog_entries",
        "vendors",
        "tombstones",
    }


def test_the_places_come_with_what_is_above_them_and_their_own_coordinates(
    share: Sharing, make: Maker
) -> None:
    americas = make.region("Americas", code="AM")
    central = make.region("Central", americas)
    site = make.site("Site-2", central, code="S2", latitude="35.4676", longitude="-97.516400")
    share.set(Site, site["hid"], time_zone="America/Chicago")
    building = make.location("Building 1", site, code="b1")
    room = make.location("Room 102", parent=building, latitude="35", longitude="-97.5")
    found = share.bundle()
    assert [one["id"] for one in found["regions"]] == [americas["hid"], central["hid"]]
    assert found["regions"][0] == {
        "id": americas["hid"],
        "hid": americas["hid"],
        "name": "Americas",
        "code": "AM",
        "parent_id": None,
        "external_ids": [],
        "updated_at": americas["updated_at"],
        "record_status": "active",
    }
    assert found["regions"][1]["parent_id"] == americas["hid"]
    (shared,) = found["sites"]
    assert (shared["code"], shared["name"], shared["region_id"]) == ("S2", "Site-2", central["hid"])
    assert (shared["latitude"], shared["longitude"]) == (35.4676, -97.5164)
    assert shared["time_zone"] == "America/Chicago"
    by = by_name(found["locations"])
    assert (by["Building 1"]["site_id"], by["Building 1"]["parent_id"]) == (site["hid"], None)
    # A place with no coordinates of its own says nothing of any: those of its site are
    # not copied down.
    assert "latitude" not in by["Building 1"]
    assert (by["Room 102"]["parent_id"], by["Room 102"]["latitude"]) == (building["hid"], 35)
    assert by["Room 102"]["id"] == room["hid"]


def test_a_site_with_no_code_is_named_and_left_out_and_its_devices_have_no_site(
    share: Sharing, make: Maker
) -> None:
    site = make.site("Site-9", make.region("East"))
    room = make.location("Room 1", site)
    make.item(name="site9-sw-01", location_hid=room["hid"])
    found = share.bundle()
    assert (found["sites"], found["locations"]) == ([], [])
    assert (found["devices"][0]["site_id"], found["devices"][0]["location_id"]) == (None, None)
    assert share.left_out() == [("sites", "Site-9", "it has no code")]
    # A draft too, at which a device may be.
    make.site("Site-8", make.region("West"), record_status="draft")
    assert share.left_out() == [
        ("sites", "Site-8", "it has no code"),
        ("sites", "Site-9", "it has no code"),
    ]


@pytest.mark.parametrize("mark", ["\n", "\r", "\t", "\x1b", "\x7f", "\u2028"])
def test_a_code_is_one_line_with_no_control_character(
    share: Sharing, make: Maker, client: TestClient, inventory: dict[str, str], mark: str
) -> None:
    """The format takes no such code for a site, and one would make every bundle invalid."""
    region = make.region("East")
    site, _ = place(make, "S2")
    said = "one line, with no line break, tab or other control character"
    for path, body in (
        ("/regions", {}),
        ("/sites", {"region_hid": region["hid"]}),
        ("/locations", {"site_hid": site["hid"]}),
    ):
        problem = make.post(path, {"name": "x", "code": f"a{mark}b", **body}, 422)
        assert errors(problem) == {"code": said}, path
    text = f'name,region,code\r\ny,East,"c{mark}d"\r\n'.encode()
    preview = client.post(
        f"{API}/imports/preview",
        params={"entity": "sites"},
        content=text,
        headers={**inventory, "Content-Type": "text/csv"},
    ).json()
    assert preview["rows"][0]["outcome"] == "rejected"
    # One that was taken before is left out and named, and spoils no bundle.
    share.set(Site, site["hid"], code=f"a{mark}b", code_key=f"a{mark}b")
    assert share.bundle()["sites"] == []
    assert share.left_out() == [
        ("sites", "S2", "its code holds a line break or a control character")
    ]
    # It is kept by a change that gives it again, and by its own file, and no other is taken.
    now = make.get(f"/sites/{site['hid']}")
    body = {"row_version": now["row_version"], "code": f"a{mark}b", "notes": "x"}
    now = make.patch(f"/sites/{site['hid']}", body)
    export = {"entity": "sites", "format": "csv", "whole": True}
    again = client.post(
        f"{API}/imports/preview",
        params={"entity": "sites"},
        content=client.post(f"{API}/exports", json=export, headers=inventory).content,
        headers={**inventory, "Content-Type": "text/csv"},
    ).json()
    assert [row["outcome"] for row in again["rows"]] == ["unchanged"]
    body = {"row_version": now["row_version"], "code": f"c{mark}d"}
    assert errors(make.patch(f"/sites/{site['hid']}", body, 422)) == {"code": said}


def test_a_draft_place_is_sent_as_one_where_a_device_is_at_it(share: Sharing, make: Maker) -> None:
    site, room = place(make, "S2", record_status="draft")
    unused = make.location("Room 2", site, record_status="draft")
    make.item(name="sw-1", location_hid=room["hid"])
    found = share.bundle()
    assert [one["record_status"] for one in found["sites"]] == ["draft"]
    assert unused["hid"] not in {one["id"] for one in found["locations"]}


# --- a device --------------------------------------------------------------------------


def test_a_device_has_what_is_in_force_for_it(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    operator = make.post("/operators", {"label": "NET1"})
    site, room = place(make, "S2", operator_hid=operator["hid"])
    item = make.item(
        hostname="Site2-RTR-01",
        fqdn="Site2-RTR-01.Example.NET.",
        catalog_entry_hid=entry["hid"],
        serial_number="FCW0000X001",
        asset_tag="A-1",
        location_hid=room["hid"],
        **PROD,
    )
    vrf = make.network("OOB")
    make.address(item, "2001:db8::10", is_primary=True)
    make.address(item, "192.0.2.10", vrf, is_primary=True)
    make.address(item, "192.0.2.11")
    make.address(item, "198.51.100.1", role="interface")
    (device,) = share.bundle()["devices"]
    assert device == {
        "id": item["hid"],
        "hid": item["hid"],
        "name": "Site2-RTR-01",
        "hostname": "Site2-RTR-01",
        "fqdn": "site2-rtr-01.example.net",
        "site_id": site["hid"],
        "location_id": room["hid"],
        "operator_id": operator["hid"],
        "group_id": None,
        "form": "single",
        # One is marked, the IPv4 one, though hirdir has a primary of each family.
        "management_addresses": [
            {"address": "192.0.2.10", "primary": True, "network": "OOB"},
            {"address": "2001:db8::10", "primary": False, "network": None},
            {"address": "192.0.2.11", "primary": False, "network": None},
        ],
        "serial_number": "FCW0000X001",
        "asset_tag": "A-1",
        "vendor": "Cisco",
        "pid": "C9300-48P",
        "model_name": "Catalyst 9300 48-port",
        "catalog_entry_hid": entry["hid"],
        "kind": "hardware",
        "type": "switch",
        "function": "access",
        # Its model's, where it has none of its own (P-393).
        "platform": "cisco_ios",
        "admin_state": "enabled",
        "external_ids": [],
        "registrations": [],
        "updated_at": make.get(f"/items/{item['hid']}")["updated_at"],
        "record_status": "active",
    }


def test_what_is_not_known_of_a_device_is_null_or_left_out(share: Sharing, make: Maker) -> None:
    make.item(asset_tag="A-1")
    (device,) = share.bundle()["devices"]
    # With neither a name nor a host name, it is called as every page calls it.
    assert device["name"] == "A-1"
    for name in (
        "hostname",
        "fqdn",
        "site_id",
        "location_id",
        "operator_id",
        "vendor",
        "kind",
        "platform",
    ):
        assert device[name] is None, name
    assert device["management_addresses"] == []
    # A lifecycle nobody gave says nothing, and never that the device is off.
    assert {"admin_state", "replaces"}.isdisjoint(device)


@pytest.mark.parametrize(
    ("standing", "says"),
    [
        ({"expected_online": True, "state_reason": "maintenance"}, "enabled"),
        ({"expected_online": False, "state_reason": "Maintenance"}, "maintenance"),
        ({"expected_online": False, "state_reason": "failed"}, "disabled"),
        ({"expected_online": False, "state_reason": None}, "disabled"),
        # By ping only counts where the device is expected online, and nowhere else (P-389).
        ({"expected_online": True, "watch": "ping"}, "ping"),
        ({"expected_online": False, "watch": "ping", "state_reason": "maintenance"}, "maintenance"),
        ({"expected_online": False, "watch": "ping", "state_reason": "failed"}, "disabled"),
    ],
)
def test_whether_a_device_is_to_be_watched(
    share: Sharing, make: Maker, standing: dict[str, Any], says: str
) -> None:
    item = make.item(name="sw-1", **PROD)
    share.set(Item, item["hid"], **standing)
    assert share.bundle()["devices"][0]["admin_state"] == says


def test_a_virtual_context_answers_with_the_serial_number_of_its_host(
    share: Sharing, make: Maker
) -> None:
    vendor = make.vendor()
    chassis = make.item(
        name="fw-1", serial_number="FCW0000X001", catalog_entry_hid=make.entry(vendor)["hid"]
    )
    context = make.entry(vendor, "VDC", kind="virtual_context")
    make.item(name="fw-1-a", catalog_entry_hid=context["hid"], host_item_hid=chassis["hid"])
    devices = by_name(share.bundle()["devices"])
    assert devices["fw-1-a"]["serial_number"] == "FCW0000X001"
    assert (devices["fw-1-a"]["kind"], devices["fw-1-a"]["form"]) == ("virtual_context", "single")


# --- which records are devices ---------------------------------------------------------


def test_a_device_runs_its_own_platform_or_else_its_models(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    nexus = make.post(
        "/catalog-entries", {"vendor_hid": entry["vendor_hid"], "pid": "N9K-C93180YC-FX"}
    )
    make.item(name="catalyst", catalog_entry_hid=entry["hid"], **PROD)
    make.item(name="nx-os", catalog_entry_hid=nexus["hid"], platform="cisco_nxos", **PROD)
    make.item(name="aci", catalog_entry_hid=nexus["hid"], **PROD)
    make.item(name="no model", platform="linux", **PROD)
    # A stack runs what the member it answers as runs; its units say nothing of it.
    first = make.item(name="m-1", catalog_entry_hid=entry["hid"], platform="arista_eos", **PROD)
    second = make.item(name="m-2", catalog_entry_hid=nexus["hid"], **PROD)
    stack = make.stack("stack-1", [first, second])
    found = share.bundle()
    devices = {name: one["platform"] for name, one in by_name(found["devices"]).items()}
    assert devices == {
        "catalyst": "cisco_ios",
        "nx-os": "cisco_nxos",
        "aci": None,
        "no model": "linux",
        "stack-1": "arista_eos",
    }
    (group,) = found["device_groups"]
    assert all("platform" not in unit for unit in group["members"])
    entries = {one["pid"]: one["platform"] for one in found["catalog_entries"]}
    assert entries == {"C9300-48P": "cisco_ios", "N9K-C93180YC-FX": None}
    # Nothing is copied down: the model is changed, and the bundle says so at once.
    make.patch(f"/catalog-entries/{nexus['hid']}", {"row_version": 1, "platform": "cisco_xr"})
    share.set(DeviceGroup, stack["hid"], observed_master_hid=second["hid"])
    devices = {name: one["platform"] for name, one in by_name(share.bundle()["devices"]).items()}
    assert (devices["aci"], devices["nx-os"], devices["stack-1"]) == (
        "cisco_xr",
        "cisco_nxos",
        "cisco_xr",
    )


def test_the_devices_are_what_the_summary_counts_as_managed_nodes(
    share: Sharing, make: Maker, entry: dict[str, Any], client: TestClient, admin: dict[str, str]
) -> None:
    software = make.entry(make.vendor("Example Software"), "NMS", kind="software")
    hardware = {"catalog_entry_hid": entry["hid"]}
    alone = make.item(name="sw-alone", **hardware, **PROD)
    make.item(name="spare", **hardware, lifecycle_state="Assigned", disposition="Spare")
    make.item(name="no model")
    make.item(name="boxed", **hardware, lifecycle_state="Delivered")
    make.item(name="licence", catalog_entry_hid=software["hid"])
    make.item(name="planned", **hardware, record_status="draft")
    make.item(name="psu", parent_item_hid=alone["hid"])
    stacked = make.switches(entry, "stacked", 3)
    make.stack("stack-1", stacked)
    make.stack("stack-draft", make.switches(entry, "draft", 2), record_status="draft")
    for kind in ("one", "members", "members_and_cluster"):
        pair = make.switches(entry, kind.replace("_", "-"), 2)
        roles = [(pair[0], "active"), (pair[1], "standby")]
        make.group(f"cluster {kind}", "cluster", roles, managed_as=kind)
    make.stack("empty", [])

    names = set(by_name(share.bundle()["devices"]))
    assert names == {
        "sw-alone",
        "spare",
        "no model",
        "stack-1",
        "draft-01",
        "draft-02",
        "cluster one",
        "members-01",
        "members-02",
        "members-and-cluster-01",
        "members-and-cluster-02",
        "cluster members_and_cluster",
    }
    assert len(names) == make.totals()["managed_node_count"]
    # An Admin who changes what is counted changes what is shared.
    for key, value in (("count_kinds", ["software"]), ("count_states", ["Delivered"])):
        now = {one["key"]: one for one in client.get(f"{API}/settings", headers=admin).json()}[key]
        client.put(
            f"{API}/settings/{key}",
            json={"row_version": now["row_version"], "value": value},
            headers=admin,
        ).raise_for_status()
    assert set(by_name(share.bundle()["devices"])) == {"licence"}
    assert make.totals()["managed_node_count"] == 1


def test_whatever_is_registered_is_a_device_if_it_can_be_one(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    vakr = share.system()
    hardware = {"catalog_entry_hid": entry["hid"]}
    boxed = make.item(name="boxed", **hardware, lifecycle_state="Delivered", expected_online=False)
    part = make.item(name="psu", parent_item_hid=boxed["hid"])
    planned = make.item(name="planned", record_status="draft")
    empty = make.stack("empty", [])
    cleared = make.item(name="cleared", **hardware, lifecycle_state="Delivered")
    for holder in (boxed, part, planned, empty):
        share.register(vakr, holder)
    # A registration that ended makes nothing a device for everybody.
    share.register(vakr, cleared, status="removed")
    devices = by_name(share.bundle()["devices"])
    assert set(devices) == {"boxed", "empty"}
    assert devices["boxed"]["admin_state"] == "disabled"
    mine = by_name(share.bundle("vakr")["devices"])
    assert [one["status"] for one in mine["cleared"]["registrations"]] == ["removed"]


# --- stacks and clusters ---------------------------------------------------------------


def test_a_stack_is_one_device_and_its_members_are_the_units_of_its_group(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    other = make.entry(make.vendor("Juniper"), "EX4300")
    _, room = place(make, "S2")
    first = make.item(name="own name", serial_number="S-1", catalog_entry_hid=entry["hid"], **PROD)
    second = make.item(serial_number="S-2", catalog_entry_hid=other["hid"], **PROD)
    stack = make.stack("stack-1", [first, second], expected_members=3, location_hid=room["hid"])
    make.address(stack, "192.0.2.20", is_primary=True)
    share.set(DeviceGroup, stack["hid"], observed_master_hid=second["hid"], hostname="stack-1")

    found = share.bundle()
    (device,) = found["devices"]
    (group,) = found["device_groups"]
    assert device["id"] == group["id"] == stack["hid"]
    assert (device["form"], device["group_id"], device["location_id"]) == (
        "stack",
        None,
        room["hid"],
    )
    # What a stack has no field for is that of the master that is seen.
    assert (device["serial_number"], device["pid"], device["vendor"]) == (
        "S-2",
        "EX4300",
        "Juniper",
    )
    assert (device["admin_state"], device["asset_tag"]) == ("enabled", None)
    assert device["management_addresses"][0]["address"] == "192.0.2.20"
    assert (group["type"], group["managed_as"], group["expected_members"]) == ("stack", None, 3)
    assert group["members"] == [
        {
            "id": first["hid"],
            "hid": first["hid"],
            "name": "own name",
            "role": "master",
            "position": 1,
            "serial_number": "S-1",
            "pid": "C9300-48P",
        },
        {
            "id": second["hid"],
            "hid": second["hid"],
            "name": None,
            "role": "member",
            "position": 2,
            "serial_number": "S-2",
            "pid": "EX4300",
        },
    ]
    # With none seen, it is the master that is meant.
    share.set(DeviceGroup, stack["hid"], observed_master_hid=None)
    assert share.bundle()["devices"][0]["serial_number"] == "S-1"


def test_a_group_with_no_place_is_where_all_its_members_are(share: Sharing, make: Maker) -> None:
    operator = make.post("/operators", {"label": "NET1"})
    site, room = place(make, "S2", operator_hid=operator["hid"])
    room_2 = make.location("Room 2", site)
    _, elsewhere = place(make, "S3")

    def pair(name: str, *rooms: dict[str, Any]) -> None:
        its = [
            make.item(name=f"{name}-{n}", location_hid=one["hid"]) for n, one in enumerate(rooms)
        ]
        make.group(name, "cluster", [(one, "member") for one in its], managed_as="one")

    pair("together", room, room)
    pair("apart", room, room_2)
    pair("far", room, elsewhere)
    devices = by_name(share.bundle()["devices"])
    where = {name: (one["site_id"], one["location_id"]) for name, one in devices.items()}
    assert where == {
        "together": (site["hid"], room["hid"]),
        "apart": (site["hid"], None),
        "far": (None, None),
    }
    # And looked after by whoever looks after that place.
    assert devices["together"]["operator_id"] == operator["hid"]


def test_a_cluster_is_a_device_as_it_is_managed(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    def cluster(name: str, managed_as: str) -> dict[str, Any]:
        pair = make.switches(entry, name, 2, **PROD)
        roles = [(pair[0], "standby"), (pair[1], "active")]
        return make.group(name, "cluster", roles, managed_as=managed_as)

    one, members, both = (
        cluster("one", "one"),
        cluster("mem", "members"),
        cluster("both", "members_and_cluster"),
    )
    # A cluster managed at the address its members share, with none of its own.
    make.address(both, "2001:db8::1", role="virtual")
    make.address(both, "192.0.2.1", role="virtual")
    found = share.bundle()
    devices, its_groups = by_name(found["devices"]), by_name(found["device_groups"])
    assert (devices["one"]["form"], devices["one"]["serial_number"]) == ("cluster", "ONE-002")
    assert [unit["role"] for unit in its_groups["one"]["members"]] == ["standby", "active"]
    assert "mem" not in devices
    assert "members" not in its_groups["mem"]
    assert its_groups["mem"]["managed_as"] == "members"
    assert (devices["mem-01"]["form"], devices["mem-01"]["group_id"]) == (
        "cluster_member",
        members["hid"],
    )
    assert (devices["both"]["form"], devices["both"]["group_id"]) == ("cluster", None)
    assert devices["both-02"]["group_id"] == both["hid"]
    assert "members" not in its_groups["both"]
    assert [
        (address["address"], address["primary"])
        for address in devices["both"]["management_addresses"]
    ] == [("192.0.2.1", True), ("2001:db8::1", False)]
    assert devices["one"]["id"] == one["hid"]


def test_a_stack_in_a_cluster_names_the_cluster(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    stacked = make.switches(entry, "st", 2)
    single = make.item(name="other half")
    stack = make.stack("stack-1", stacked)
    cluster = make.group(
        "pair", "cluster", [(one, "member") for one in (*stacked, single)], managed_as="members"
    )
    devices = by_name(share.bundle()["devices"])
    assert set(devices) == {"stack-1", "other half"}
    assert devices["stack-1"]["id"] == stack["hid"]
    assert {one["group_id"] for one in devices.values()} == {cluster["hid"]}


def test_a_stack_in_a_cluster_managed_as_one_is_a_part_of_the_cluster(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    _, room = place(make, "S2")
    stacked = make.switches(entry, "st", 2)
    stack = make.stack("stack-1", stacked)
    cluster = make.group("pair", "cluster", [(one, "member") for one in stacked], managed_as="one")
    share.circuit("c1", (stack, "a", "Gi1/0/1"), a_location_hid=room["hid"])
    found = share.bundle()
    assert [one["id"] for one in found["devices"]] == [cluster["hid"]]
    assert len(found["devices"]) == make.totals()["managed_node_count"]
    # What lands on the stack lands on the device that it is a part of.
    assert found["circuits"][0]["a"]["device_id"] == cluster["hid"]


def test_a_member_that_a_cluster_has_of_a_stack_is_a_unit_of_the_cluster_alone(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    """With one member of a stack in a cluster managed as one and not the others, both are
    devices, as the summary counts them, and no unit is in two."""
    stacked = make.switches(entry, "st", 2)
    make.stack("stack-1", stacked)
    make.group("pair", "cluster", [(stacked[0], "active")], managed_as="one")
    found = share.bundle()
    assert set(by_name(found["devices"])) == {"stack-1", "pair"}
    assert len(found["devices"]) == make.totals()["managed_node_count"]
    its_groups = by_name(found["device_groups"])
    units = {name: [unit["id"] for unit in one["members"]] for name, one in its_groups.items()}
    assert units == {"stack-1": [stacked[1]["hid"]], "pair": [stacked[0]["hid"]]}
    # Without its master, the stack has the serial number of none.
    assert by_name(found["devices"])["stack-1"]["serial_number"] is None


def test_what_stops_being_a_device_is_told_of_and_named(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    """A stack that a cluster takes in, a cluster that is managed as its members, an item
    installed in another: each would go missing with no word."""
    vakr = share.system()
    stacked = make.switches(entry, "st", 2)
    stack = make.stack("stack-1", stacked)
    pair = make.switches(entry, "fw", 2)
    split = make.group("split", "cluster", [(one, "member") for one in pair], managed_as="one")
    chassis, module = make.item(name="chassis"), make.item(name="module")
    domain = make.group("domain", "controller_domain", [])
    for holder in (stack, split, domain):
        share.register(vakr, holder)
    assert {"stack-1", "split", "module"} < set(by_name(share.bundle()["devices"]))
    taker = make.group("taker", "cluster", [(one, "member") for one in stacked], managed_as="one")
    make.patch(
        f"/device-groups/{split['hid']}",
        {"row_version": split["row_version"], "managed_as": "members"},
    )
    make.patch(
        f"/items/{module['hid']}",
        {"row_version": module["row_version"], "parent_item_hid": chassis["hid"]},
    )
    whole = share.bundle()
    assert set(by_name(whole["devices"])) == {"taker", "fw-01", "fw-02", "chassis"}
    assert ends(whole) == {
        stack["hid"]: ("merged", taker["hid"]),
        **{one["hid"]: ("merged", taker["hid"]) for one in stacked},
        split["hid"]: ("not_shared", None),
        module["hid"]: ("not_shared", None),
    }
    # The stack is a group still, and what it is made of are the units of the cluster.
    its_groups = by_name(whole["device_groups"])
    assert "members" not in its_groups["stack-1"]
    assert len(its_groups["taker"]["members"]) == 2

    mine = share.bundle("vakr")
    assert mine["devices"] == []
    assert ends(mine) == {
        stack["hid"]: ("merged", taker["hid"]),
        split["hid"]: ("not_shared", None),
    }
    # And each group that is registered and is no device is named, though it is sent as one.
    assert set(by_name(mine["device_groups"])) == {"stack-1", "split", "domain"}
    assert share.left_out("vakr") == [
        (
            "device_groups",
            "domain",
            "it is a controller domain, which is no device: each of its members is one by itself",
        ),
        ("device_groups", "split", "it is managed as its members, and each of them is a device"),
        (
            "device_groups",
            "stack-1",
            "its members are members of taker, which is the device",
        ),
    ]


def test_what_was_a_device_and_counts_no_more_is_told_of(share: Sharing, make: Maker) -> None:
    vakr = share.system()
    planned, boxed, out = (make.item(name=name) for name in ("planned", "boxed", "out"))
    registered = make.item(name="registered", lifecycle_state="Purchased")
    hid = share.register(vakr, registered)
    stack = make.stack("stack-1", [make.item(name="master"), out])
    region = make.region("East")
    assert len(share.bundle()["devices"]) == 4
    make.patch(f"/items/{planned['hid']}", {"row_version": 1, "record_status": "draft"})
    make.patch(f"/regions/{region['hid']}", {"row_version": 1, "record_status": "draft"})
    share.move(boxed, "Delivered")
    now = make.get(f"/registrations/{hid}")
    make.patch(f"/registrations/{hid}", {"row_version": now["row_version"], "status": "removed"})
    member = make.members(stack)[1]
    share.move(out, "Delivered")
    make.patch(
        f"/device-groups/{stack['hid']}/members/{member['hid']}",
        {"row_version": member["row_version"], "left_on": member["joined_on"]},
    )
    found = share.bundle()
    assert [one["name"] for one in found["devices"]] == ["stack-1"]
    gone = {hid for hid, why in ends(found).items() if why == ("not_shared", None)}
    assert gone == {one["hid"] for one in (planned, boxed, registered, out)}
    assert ends(found, "region") == {region["hid"]: ("not_shared", None)}


def test_what_was_in_a_group_that_is_deleted_or_of_another_type_is_told_of(
    share: Sharing, make: Maker, client: TestClient, admin: dict[str, str]
) -> None:
    vakr = share.system()
    boxed = make.item(name="boxed", lifecycle_state="Delivered")
    stack = make.stack("stack-1", [make.item(name="master"), boxed])
    retyped = make.stack("retyped", [])
    share.register(vakr, retyped)
    assert ends(share.bundle())[boxed["hid"]] == ("merged", stack["hid"])
    body = {"hids": [stack["hid"]], "reason": "a mistake"}
    done = client.post(f"{API}/device-groups/delete", json=body, headers=admin).json()
    assert len(done["deleted"]) == 1
    make.patch(f"/device-groups/{retyped['hid']}", {"row_version": 1, "type": "custom"})
    for audience in (None, "vakr"):
        assert ends(share.bundle(audience))[retyped["hid"]] == ("not_shared", None)
    found = share.bundle()
    assert ends(found)[stack["hid"]] == ("deleted", None)
    assert ends(found)[boxed["hid"]] == ("not_shared", None)


@pytest.mark.parametrize(
    ("its", "says"),
    [
        ((("disabled"), ("enabled")), "enabled"),
        ((("disabled"), ("maintenance")), "maintenance"),
        ((("disabled"), None), "disabled"),
        ((("disabled"), ("ping")), "ping"),
        ((("ping"), ("maintenance")), "maintenance"),
        ((("ping"), ("enabled")), "enabled"),
        ((None, None), None),
    ],
)
def test_a_group_is_watched_as_the_most_watched_of_its_members(
    share: Sharing, make: Maker, its: tuple[str | None, ...], says: str | None
) -> None:
    given = {
        "enabled": {"expected_online": True},
        "disabled": {"expected_online": False},
        "ping": {"expected_online": True, "watch": "ping"},
        "maintenance": {"expected_online": False, "state_reason": "maintenance"},
        None: {"expected_online": None},
    }
    members = [make.item(name=f"sw-{number}") for number in range(len(its))]
    for member, standing in zip(members, its, strict=True):
        share.set(Item, member["hid"], **given[standing])
    make.stack("stack-1", members)
    assert share.bundle()["devices"][0].get("admin_state") == says


# --- circuits --------------------------------------------------------------------------


def test_a_circuit_names_its_primary_carrier_and_what_each_side_reaches(
    share: Sharing, make: Maker
) -> None:
    site, room = place(make, "S2")
    carrier = make.vendor("Example Telecom")
    local = make.vendor("Example Local Exchange")
    network = make.post(
        "/circuit-groups",
        {"name": "Example Telecom MPLS", "kind": "network", "carrier_hid": carrier["hid"]},
    )
    make.post("/circuit-groups", {"name": "Inter-site links", "kind": "collection"})
    routers = [make.item(name=f"rtr-{number}") for number in (1, 2)]
    circuit = share.circuit(
        "Site-2 MPLS",
        (routers[0], "a", "Gi0/0/1"),
        (routers[1], "a"),
        enterprise_circuit_id="EC-0104",
        circuit_type="mpls",
        carrier_hid=carrier["hid"],
        carrier_circuit_id="EXT/10004/000/EXTL",
        port_mbps="1000",
        down_mbps="4.35",
        a_location_hid=room["hid"],
        a_note="in the basement",
        z_group_hid=network["hid"],
    )
    make.post(
        f"/circuits/{circuit['hid']}/carriers",
        {"vendor_hid": local["hid"], "role": "local_exchange", "carrier_circuit_id": "LEC-1"},
    )
    found = share.bundle()
    (shared,) = found["circuits"]
    assert shared == {
        "id": circuit["hid"],
        "hid": circuit["hid"],
        "name": "Site-2 MPLS",
        "enterprise_circuit_id": "EC-0104",
        "circuit_type": "mpls",
        "carrier": "Example Telecom",
        "carrier_hid": carrier["hid"],
        "carrier_circuit_id": "EXT/10004/000/EXTL",
        # A number, and a whole one with no fraction. A rate that nobody gave is blank,
        # which is the speed of the port, and never the port's copied.
        "port_mbps": 1000,
        "down_mbps": 4.35,
        "up_mbps": None,
        "a": {
            "site_id": site["hid"],
            "location_id": room["hid"],
            "note": "in the basement",
            "device_id": routers[0]["hid"],
            "interface": "Gi0/0/1",
            "other_devices": [{"device_id": routers[1]["hid"]}],
        },
        "z": {"carrier_network_id": network["hid"]},
        "external_ids": [],
        "updated_at": make.get(f"/circuits/{circuit['hid']}")["updated_at"],
        "record_status": "active",
    }
    assert [(one["name"], one["carrier"]) for one in found["carrier_networks"]] == [
        ("Example Telecom MPLS", "Example Telecom")
    ]


def test_a_side_with_nothing_on_record_is_empty(share: Sharing, make: Maker) -> None:
    site = make.site("Site-9", make.region("East"))
    room = make.location("Room 1", site)
    boxed = make.item(name="boxed", lifecycle_state="Delivered", expected_online=False)
    share.circuit(
        "to a site with no code",
        (boxed, "a"),
        a_location_hid=room["hid"],
        z_location_hid=room["hid"],
    )
    (shared,) = share.bundle()["circuits"]
    assert (shared["a"], shared["z"]) == ({}, None)


def test_a_circuit_lands_on_the_device_that_a_part_or_a_member_belongs_to(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    _, room = place(make, "S2")
    chassis = make.item(name="chassis")
    module = make.item(name="module", parent_item_hid=chassis["hid"])
    optic = make.item(name="optic", parent_item_hid=module["hid"])
    members = make.switches(entry, "st", 2)
    stack = make.stack("stack-1", members)
    routers = make.switches(entry, "rtr", 2)
    pair = make.group("pair", "custom", [(one, "member") for one in routers])
    share.circuit(
        "c1",
        (optic, "a", "Te0/1/0"),
        # Two members of one stack are one device on the side, with the port that is known.
        (members[0], "z"),
        (members[1], "z", "Gi2/0/1"),
        a_location_hid=room["hid"],
    )
    # A pair of routers is sent as its members, and which of them has the port is not known.
    share.circuit("c2", (pair, "a", "Gi0/0/1"), a_location_hid=room["hid"])
    shared = by_name(share.bundle()["circuits"])
    assert shared["c1"]["a"]["device_id"] == chassis["hid"]
    assert shared["c1"]["a"]["interface"] == "Te0/1/0"
    assert shared["c1"]["z"] == {
        "device_id": stack["hid"],
        "interface": "Gi2/0/1",
        "note": "outside",
    }
    assert {name: shared["c2"]["a"].get(name) for name in ("device_id", "interface")} == {
        "device_id": routers[0]["hid"],
        "interface": None,
    }
    assert shared["c2"]["a"]["other_devices"] == [{"device_id": routers[1]["hid"]}]


# --- for one system --------------------------------------------------------------------


def test_a_bundle_for_one_system_holds_what_is_registered_with_it_and_what_that_names(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    operator = make.post("/operators", {"label": "NET1"})
    make.post("/operators", {"label": "NET2"})
    site, room = place(make, "S2")
    _, far = place(make, "S3")
    place(make, "S4")
    vakr = share.system(shows_on=("sites",))
    vault = share.system("Config Vault", ("sites",))
    building = share.make.post(
        "/external-systems",
        {"name": "Building Desk", "integration": "linked", "shows_on": ["sites", "locations"]},
    )["hid"]
    polled = make.item(name="polled", location_hid=room["hid"], operator_hid=operator["hid"])
    cleared = make.item(name="cleared")
    half = make.item(name="half of a pair")
    other = make.item(name="other half", location_hid=far["hid"])
    make.item(name="nobody's")
    pair = make.group(
        "pair", "cluster", [(half, "member"), (other, "member")], managed_as="members"
    )
    domain = make.group("domain", "controller_domain", [])
    share.register(vakr, polled, "vakr-1", confirmed_at=SEEN)
    share.register(vault, polled, "vault-1")
    share.register(vakr, cleared, "vakr-2", status="removed")
    share.register(vakr, half, status="pending")
    share.register(vakr, domain, "vakr-3")
    share.known_as(vakr, "site", site["hid"], "vakr-site-2")
    share.known_as(vault, "site", site["hid"], "vault-site-2")
    share.known_as(building, "site", site["hid"], "B-1042")
    share.known_as(building, "location", room["hid"], "B-1042-1")
    share.circuit(
        "between",
        (polled, "a", "Gi0/0/1"),
        (other, "z", "Gi0/0/2"),
        a_location_hid=room["hid"],
        z_location_hid=far["hid"],
    )
    share.circuit("not its own", (other, "a"), a_location_hid=far["hid"])

    found = share.bundle("vakr")
    assert found["audience"] == "vakr"
    devices = by_name(found["devices"])
    assert set(devices) == {"polled", "cleared", "half of a pair"}
    assert devices["polled"]["registrations"] == [
        {
            "system": "vakr",
            "status": "registered",
            "id": "vakr-1",
            "confirmed_at": "2026-12-01T15:00:00Z",
        }
    ]
    assert devices["polled"]["external_ids"] == [{"system": "vakr", "id": "vakr-1"}]
    assert [one["status"] for one in devices["cleared"]["registrations"]] == ["removed"]
    assert devices["half of a pair"]["registrations"][0]["id"] is None
    # The cluster a device names comes with it, though it is not registered itself.
    its_groups = by_name(found["device_groups"])
    assert set(its_groups) == {"pair", "domain"}
    assert its_groups["pair"]["id"] == pair["hid"]
    assert its_groups["pair"]["registrations"] == []
    assert its_groups["domain"]["registrations"][0]["id"] == "vakr-3"
    # The far side has its place, and not a device that the system is not told of.
    (between,) = found["circuits"]
    assert between["a"]["interface"] == "Gi0/0/1"
    assert set(between["z"]) == {"site_id", "location_id"}
    assert [one["code"] for one in found["sites"]] == ["s2", "s3"]
    assert found["sites"][0]["external_ids"] == [{"system": "vakr", "id": "vakr-site-2"}]
    assert [one["label"] for one in found["operators"]] == ["NET1"]
    assert [label for _, label, _ in share.left_out("vakr")] == ["domain"]

    # And for everybody, each system's, with the IDs of a system that is only linked.
    whole = share.bundle()
    assert [one["system"] for one in by_name(whole["devices"])["polled"]["registrations"]] == [
        "config-vault",
        "vakr",
    ]
    assert by_name(whole["sites"])["S2"]["external_ids"] == [
        {"system": "building-desk", "id": "B-1042"},
        {"system": "config-vault", "id": "vault-site-2"},
        {"system": "vakr", "id": "vakr-site-2"},
    ]
    its_places = {one["id"]: one["external_ids"] for one in whole["locations"]}
    assert its_places[room["hid"]] == [{"system": "building-desk", "id": "B-1042-1"}]
    # What one system is told of is never a device that everybody is not told of.
    assert set(devices) <= set(by_name(whole["devices"]))


def test_a_system_is_found_by_its_hid_its_name_or_its_short_name(share: Sharing) -> None:
    hid = share.system("Config Vault")
    for text in (hid, "config vault", "Config-Vault", " config-vault "):
        response = share.get(audience=text)
        assert "-netops-config-vault-20" in response.headers["content-disposition"]
        assert response.json()["audience"] == "config-vault"


def test_a_bundle_is_for_a_system_that_things_are_registered_with(
    share: Sharing, make: Maker
) -> None:
    def refused(text: str) -> str:
        for path in ("", "/left-out"):
            problem = share.get(path, 422, audience=text).json()
        return errors(problem)["audience"]

    share.system("linked", integration="linked")
    share.system("gone", record_status="retired")
    share.system("nameless", short_name=None)
    assert refused("nobody") == "no external system nobody"
    assert refused("linked") == "linked is linked: set its integration to registered first"
    assert refused("gone") == "gone is retired"
    assert refused("nameless").startswith("give nameless a short name first")


def test_what_is_registered_and_is_no_device_is_named(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    site = make.site("Site-9", make.region("East"))
    make.site("Site-8", make.region("West"))
    room = make.location("Room 1", site)
    vakr = share.system()
    chassis = make.item(name="chassis", location_hid=room["hid"])
    part = make.item(name="psu", parent_item_hid=chassis["hid"])
    planned = make.item(name="planned", record_status="draft")
    members = make.switches(entry, "st", 2)
    stack = make.stack("stack-1", members)
    drafted = make.stack("drafted", [], record_status="draft")
    for holder in (chassis, part, planned, members[0], drafted):
        share.register(vakr, holder)
    # One whose box is cleared is not looked for.
    share.register(vakr, members[1], status="removed")
    assert share.left_out("vakr") == [
        ("sites", "Site-9", "it has no code"),
        ("device_groups", "drafted", "it is a draft"),
        ("items", "planned", "it is a draft"),
        ("items", "psu", "it is a part of chassis"),
        ("items", "st-01", "it is a member of stack-1, which is the device"),
    ]
    # Each is ended for the system, which may have had it when it was a device.
    assert ends(share.bundle("vakr")) == {
        part["hid"]: ("not_shared", None),
        planned["hid"]: ("not_shared", None),
        drafted["hid"]: ("not_shared", None),
        **{one["hid"]: ("merged", stack["hid"]) for one in members},
    }


# --- what took the place of what -------------------------------------------------------


def test_what_replaced_a_switch_names_every_one_before_it_the_newest_first(
    share: Sharing, make: Maker
) -> None:
    vakr = share.system()
    first = make.item(name="sw-1", **PROD)
    share.register(vakr, first, "v-1", confirmed_at=SEEN)
    second = share.replace(first, name="sw-1")
    third = share.replace(second, name="sw-1")
    for audience in (None, "vakr"):
        found = share.bundle(audience)
        (device,) = found["devices"]
        assert (device["id"], device["replaces"]) == (
            third["hid"],
            [second["hid"], first["hid"]],
        )
        # Though each is still in Prod: it ended when the replacement was entered.
        assert ends(found) == {
            first["hid"]: ("replaced", second["hid"]),
            second["hid"]: ("replaced", third["hid"]),
        }
        # No two devices have the tool's one ID, which is not confirmed for the new one.
        assert device["registrations"] == [
            {"system": "vakr", "status": "registered", "id": "v-1", "confirmed_at": None}
        ]
    # Retired or released later, it is still said to have been replaced.
    share.move(first, "Pending-Removal", disposition="Excess")
    share.move(first, "Released")
    assert ends(share.bundle())[first["hid"]] == ("replaced", second["hid"])


def test_a_switch_put_back_into_service_is_a_device_again(share: Sharing, make: Maker) -> None:
    vakr = share.system()
    old = make.item(name="old", **PROD)
    share.register(vakr, old, "v-1")
    new = share.replace(old, name="new", **PROD)
    share.move(old, "Down")
    assert ends(share.bundle()) == {old["hid"]: ("replaced", new["hid"])}
    share.move(old, "Prod", expected_online=True)
    # And stays one whatever becomes of it next, such as a maintenance.
    for state in ("Prod", "Down"):
        if state == "Down":
            share.move(old, "Down")
        found = share.bundle()
        devices = by_name(found["devices"])
        assert (set(devices), ends(found)) == ({"old", "new"}, {})
        assert "replaces" not in devices["new"]
        # The registration that the replacement ended is not sent: the ID is the new one's.
        assert devices["old"]["registrations"] == []
        assert devices["old"]["external_ids"] == []
    # For the tool nothing has changed: it was never asked to take the old one again.
    found = share.bundle("vakr")
    assert [one["name"] for one in found["devices"]] == ["new"]
    assert ends(found) == {old["hid"]: ("replaced", new["hid"])}


def test_a_switch_under_test_that_goes_into_service_is_a_device_again(
    share: Sharing, make: Maker
) -> None:
    """It was expected online all the while, so that its move alone says that it is back."""
    old = make.item(name="old", lifecycle_state="Test", disposition="Staging", expected_online=True)
    new = share.replace(old, name="new")
    assert ends(share.bundle()) == {old["hid"]: ("replaced", new["hid"])}
    share.move(old, "Prod", expected_online=True)
    assert ends(share.bundle()) == {}


def test_a_switch_that_was_replaced_and_joins_a_stack_ended_as_it_did_last(
    share: Sharing, make: Maker
) -> None:
    """Still replaced where nobody put it into service meanwhile, and else merged: it was
    a device again."""
    still, back = (make.item(name=name, **PROD) for name in ("still", "back"))
    new = share.replace(still, name="new")
    share.replace(back, name="new too")
    share.move(back, "Down")
    share.move(back, "Prod", expected_online=True)
    stack = make.stack("stack-1", [make.item(name="master")])
    make.add(stack, [{"item_hid": one["hid"]} for one in (still, back)])
    found = ends(share.bundle())
    assert found[still["hid"]] == ("replaced", new["hid"])
    assert found[back["hid"]] == ("merged", stack["hid"])
    # With what came gone, the stack is all there is of it.
    make.post(f"/items/{new['hid']}/retire", {"row_version": share.version(new)}, 200)
    assert ends(share.bundle())[still["hid"]] == ("merged", stack["hid"])


def test_two_items_that_took_each_others_place_end_the_line(share: Sharing, make: Maker) -> None:
    one = make.item(name="one", **PROD)
    two = share.replace(one, name="two", **PROD)
    share.replace(two, by=one)
    share.move(one, "Down")
    share.move(one, "Prod", expected_online=True)
    found = share.bundle()
    (device,) = found["devices"]
    assert (device["id"], device["replaces"]) == (one["hid"], [two["hid"]])
    assert ends(found) == {two["hid"]: ("replaced", one["hid"])}


def test_a_switch_that_took_back_its_place_is_the_device_though_nobody_moved_it(
    share: Sharing, make: Maker
) -> None:
    one = make.item(name="one", **PROD)
    two = share.replace(one, name="two", **PROD)
    share.replace(two, by=one)
    found = share.bundle()
    (device,) = found["devices"]
    assert (device["id"], device["replaces"]) == (one["hid"], [two["hid"]])
    assert ends(found) == {two["hid"]: ("replaced", one["hid"])}


def test_a_replacement_entered_after_the_fact_is_read_by_its_day(
    share: Sharing, make: Maker
) -> None:
    """In Prod since June, a switch is in service whatever is entered today of January; and
    one that was in Prod before the day was replaced on it. The moment an item was entered
    in its state is none at which it went into service."""
    since, before = make.item(name="since", **PROD), make.item(name="before", **PROD)
    share.set(Item, since["hid"], state_changed_at=datetime(2026, 6, 1, 12, tzinfo=UTC))
    share.set(Item, before["hid"], state_changed_at=datetime(2025, 6, 1, 12, tzinfo=UTC))
    today, entered = make.item(name="today", **PROD), make.item(name="entered", **PROD)
    june = datetime(2026, 6, 1, 12, tzinfo=UTC)
    stamps = {"state_changed_at": june, "created_at": june + timedelta(seconds=2)}
    share.set(Item, entered["hid"], **stamps)
    new = {
        one["hid"]: share.replace(one, on="2026-01-10", name=f"new {one['name']}", **PROD)
        for one in (since, before, today, entered)
    }
    found = share.bundle()
    names = {"since", "new since", "new before", "new today", "new entered"}
    assert set(by_name(found["devices"])) == names
    assert ends(found) == {
        one["hid"]: ("replaced", new[one["hid"]]["hid"]) for one in (before, today, entered)
    }


def test_what_is_to_go_stays_the_device_until_what_comes_is_one(
    share: Sharing, make: Maker
) -> None:
    """While the new one is bought and not there, is a draft, or comes on a day ahead."""
    old = [make.item(name=f"old-{number}", **PROD) for number in range(3)]
    bought = share.replace(old[0], name="bought", lifecycle_state="Purchased")
    draft = share.replace(old[1], name="draft", record_status="draft")
    due = make.item(name="due", **PROD)
    share.replace(old[2], by=due, on="2099-01-01")
    found = share.bundle()
    devices = by_name(found["devices"])
    assert set(devices) == {"old-0", "old-1", "old-2", "due"}
    assert "replaces" not in devices["due"]
    assert ends(found) == {}
    # Once each is there, it is the device, and says what it replaced.
    share.move(bought, "Delivered")
    share.move(bought, "Assigned")
    make.patch(
        f"/items/{draft['hid']}", {"row_version": share.version(draft), "record_status": "active"}
    )
    (last,) = [
        one
        for one in make.get("/reports/replacements")["items"]
        if one["new_item"]["hid"] == due["hid"]
    ]
    share.set(ItemReplacement, last["hid"], replaced_on=date(2026, 1, 10))
    found = share.bundle()
    devices = by_name(found["devices"])
    assert set(devices) == {"bought", "draft", "due"}
    assert [devices[name]["replaces"] for name in ("bought", "draft", "due")] == [
        [one["hid"]] for one in old
    ]
    assert set(ends(found)) == {one["hid"] for one in old}


def test_nothing_is_replaced_by_what_is_not_there_yet(share: Sharing, make: Maker) -> None:
    old = make.item(name="old", **PROD)
    bought = share.replace(old, name="bought", lifecycle_state="Purchased")
    make.post(f"/items/{old['hid']}/retire", {"row_version": share.version(old)}, 200)
    assert ends(share.bundle()) == {old["hid"]: ("retired", None)}
    share.move(bought, "Delivered")
    share.move(bought, "Assigned")
    found = share.bundle()
    assert ends(found) == {old["hid"]: ("replaced", bought["hid"])}
    assert found["devices"][0]["replaces"] == [old["hid"]]


@pytest.mark.parametrize(
    "then", ["stack", "cluster", "emptied", "retired", "released", "installed", "registered"]
)
def test_what_was_replaced_stays_so_whatever_becomes_of_what_came(
    share: Sharing, make: Maker, then: str
) -> None:
    """A switch on its way out is no device again for its replacement having joined a
    stack, or having left in its turn. A part has no state of its own in a file, so what
    it was entered in is not looked at; and what was registered was a device for that."""
    old = make.item(name="old", **PROD)
    bought = then in ("installed", "registered")
    new = share.replace(old, name="new", **({"lifecycle_state": "Purchased"} if bought else PROD))
    share.move(old, "Pending-Removal", disposition="Excess")
    if then in ("stack", "cluster"):
        managed: dict[str, Any] = {"managed_as": "one"} if then == "cluster" else {}
        make.group("group", then, [(new, "member")], **managed)
    elif then in ("retired", "emptied"):
        if then == "emptied":
            share.make_stack(new, "stack-1")
        make.post(f"/items/{new['hid']}/retire", {"row_version": share.version(new)}, 200)
    elif then == "registered":
        share.register(share.system(), new, "v-1", status="removed")
    elif then == "released":
        share.move(new, "Pending-Removal", disposition="Excess")
        share.move(new, "Released")
    else:
        chassis = make.item(name="chassis")
        body = {"row_version": share.version(new), "parent_item_hid": chassis["hid"]}
        make.patch(f"/items/{new['hid']}", body)
    found = share.bundle()
    assert old["hid"] not in {one["id"] for one in found["devices"]}
    assert ends(found)[old["hid"]] == ("replaced", new["hid"])


def test_what_is_still_in_service_is_the_device_once_what_came_has_left(
    share: Sharing, make: Maker
) -> None:
    """Nobody moved it, and it is expected online: with its replacement retired, it is all
    there is. While that is a unit of a stack, the place is taken."""
    stays, taken, waits = (make.item(name=name, **PROD) for name in ("stays", "taken", "waits"))
    gone, unit = share.replace(stays, name="gone"), share.replace(taken, name="unit")
    never = share.replace(waits, name="never came", lifecycle_state="Purchased")
    share.move(waits, "Pending-Removal", disposition="Excess")
    make.stack("stack-1", [unit])
    for one in (gone, never):
        make.post(f"/items/{one['hid']}/retire", {"row_version": share.version(one)}, 200)
    found = share.bundle()
    assert set(by_name(found["devices"])) == {"stays", "stack-1", "waits"}
    assert ends(found)[taken["hid"]] == ("replaced", unit["hid"])
    # So it is at the end of a line, of which the one between was taken out of service.
    between = share.replace(stays, name="between", **PROD)
    last = share.replace(between, name="last")
    share.move(between, "Pending-Removal", disposition="Excess")
    make.post(f"/items/{last['hid']}/retire", {"row_version": share.version(last)}, 200)
    found = share.bundle()
    assert set(by_name(found["devices"])) == {"stays", "stack-1", "waits"}
    assert ends(found)[between["hid"]] == ("replaced", last["hid"])


def test_what_was_bought_and_replaced_before_it_came_is_passed_over(
    share: Sharing, make: Maker
) -> None:
    old = make.item(name="old", **PROD)
    bought = share.replace(old, name="bought", lifecycle_state="Purchased")
    new = share.replace(bought, name="new", **PROD)
    found = share.bundle()
    (device,) = found["devices"]
    assert (device["id"], device["replaces"]) == (new["hid"], [bought["hid"], old["hid"]])
    assert set(ends(found)) == {bought["hid"], old["hid"]}


def test_a_box_cleared_before_the_replacement_hands_nothing_on(share: Sharing, make: Maker) -> None:
    """The system is told that the box is cleared, and not of a switch that it is not asked
    to take."""
    vakr = share.system()
    old = make.item(name="old", **PROD)
    share.register(vakr, old, "v-1", status="removed")
    new = share.replace(old, name="new", **PROD)
    (device,) = share.bundle("vakr")["devices"]
    assert (device["id"], device["registrations"][0]["status"]) == (old["hid"], "removed")
    assert ends(share.bundle()) == {old["hid"]: ("replaced", new["hid"])}


def test_a_registration_kept_where_it_was_keeps_the_switch_for_that_system(
    share: Sharing, make: Maker
) -> None:
    """A system that knows the hardware, or a replacement that was told to leave the
    registrations: the switch that left is still that system's (P-332)."""
    cloud = share.system("cloud", identifies="hardware")
    vakr = share.system()
    old = make.item(name="old", **PROD)
    share.register(cloud, old, "serial-1")
    share.register(vakr, old, "v-1")
    new = share.replace(old, keep=True, name="new")
    share.register(cloud, new, "serial-2")
    devices = by_name(share.bundle("cloud")["devices"])
    assert set(devices) == {"old", "new"}
    assert "replaces" not in devices["new"]
    assert set(by_name(share.bundle("vakr")["devices"])) == {"old"}
    # For everybody it was replaced, whichever systems still hold it.
    whole = share.bundle()
    assert ends(whole) == {old["hid"]: ("replaced", new["hid"])}
    assert by_name(whole["devices"])["new"]["replaces"] == [old["hid"]]


def test_a_member_replaced_in_a_stack_replaces_no_device(
    share: Sharing, make: Maker, entry: dict[str, Any]
) -> None:
    members = make.switches(entry, "st", 2)
    stack = make.stack("stack-1", members)
    new = share.replace(members[0], asset_tag="A-NEW")
    found = share.bundle()
    devices = by_name(found["devices"])
    # What left the stack stands alone, and is what hirdir counts until it is moved.
    assert set(devices) == {"stack-1", "st-01"}
    assert "replaces" not in devices["stack-1"]
    assert new["hid"] in {one["id"] for one in found["device_groups"][0]["members"]}
    # Its members are parts of it, and the one that left is not.
    parts = {one["hid"]: ("merged", stack["hid"]) for one in (members[1], new)}
    assert ends(found) == parts
    share.make.post(
        f"/items/{members[0]['hid']}/retire", {"row_version": share.version(members[0])}, 200
    )
    assert ends(share.bundle()) == {members[0]["hid"]: ("retired", None), **parts}
    assert devices["stack-1"]["id"] == stack["hid"]


def test_a_stack_takes_the_place_of_the_switch_it_was_made_of(share: Sharing, make: Maker) -> None:
    vakr = share.system()
    before = make.item(name="before")
    share.register(vakr, before, "v-1", status="pending")
    switch = share.replace(before, name="sw-1")
    stack = share.make_stack(switch, "sw-1")
    for audience in (None, "vakr"):
        found = share.bundle(audience)
        (device,) = found["devices"]
        assert (device["id"], device["form"]) == (stack["hid"], "stack")
        assert device["replaces"] == [switch["hid"], before["hid"]]
        assert ends(found) == {
            switch["hid"]: ("replaced", stack["hid"]),
            before["hid"]: ("replaced", switch["hid"]),
        }
        assert [(one["status"], one["id"]) for one in device["registrations"]] == [
            ("pending", "v-1")
        ]
        assert found["device_groups"][0]["registrations"] == device["registrations"]
    # The switch is replaced in its stack, and then leaves the team's hands: the stack is
    # the device it was before, and still took the first switch's place.
    share.replace(switch, asset_tag="A-NEW")
    # Until it is moved it stands alone for everybody, as hirdir counts it, and no device
    # is said to have replaced it meanwhile.
    whole = {one["id"]: one for one in share.bundle()["devices"]}
    assert set(whole) == {stack["hid"], switch["hid"]}
    assert "replaces" not in whole[stack["hid"]]
    assert whole[switch["hid"]]["replaces"] == [before["hid"]]
    mine = share.bundle("vakr")
    assert [one["id"] for one in mine["devices"]] == [stack["hid"]]
    assert mine["devices"][0]["replaces"] == [switch["hid"], before["hid"]]
    share.make.post(f"/items/{switch['hid']}/retire", {"row_version": share.version(switch)}, 200)
    for audience in (None, "vakr"):
        found = share.bundle(audience)
        assert ends(found)[switch["hid"]] == ("replaced", stack["hid"])
        assert found["devices"][0]["replaces"] == [switch["hid"], before["hid"]]


def test_a_switch_that_left_the_stack_made_of_it_for_another_is_merged_into_that(
    share: Sharing, make: Maker
) -> None:
    switch = make.item(name="sw-1")
    first = share.make_stack(switch, "first")
    make.add(first, [{"item_hid": make.item(name="sw-2")["hid"]}])
    second = make.stack("second", [make.item(name="master")])
    member = make.members(first)[0]
    make.patch(
        f"/device-groups/{first['hid']}/members/{member['hid']}",
        {"row_version": member["row_version"], "left_on": member["joined_on"]},
    )
    make.add(second, [{"item_hid": switch["hid"]}])
    assert ends(share.bundle())[switch["hid"]] == ("merged", second["hid"])


def test_a_switch_that_joined_a_stack_is_merged_into_it(share: Sharing, make: Maker) -> None:
    """For everybody as for a system: without a word it would only go missing, which ends
    nothing for a reader."""
    vakr = share.system()
    switch, half, other, apart = (make.item(name=name) for name in ("sw-1", "a", "b", "c"))
    master = make.item(name="master")
    stack = make.stack("stack-1", [master])
    cluster = make.group("pair", "cluster", [(half, "active")], managed_as="one")
    split = make.group("split", "cluster", [(other, "active")], managed_as="members")
    draft = make.stack("planned", [apart], record_status="draft")
    share.register(vakr, switch, "v-1")
    assert [one["name"] for one in share.bundle("vakr")["devices"]] == ["sw-1"]
    make.add(stack, [{"item_hid": switch["hid"]}])
    mine = share.bundle("vakr")
    assert (mine["devices"], ends(mine)) == ([], {switch["hid"]: ("merged", stack["hid"])})
    whole = share.bundle()
    assert ends(whole) == {
        master["hid"]: ("merged", stack["hid"]),
        switch["hid"]: ("merged", stack["hid"]),
        half["hid"]: ("merged", cluster["hid"]),
    }
    # It ended as it joined, and not when its record was changed last.
    (joined,) = [one for one in make.members(stack) if one["item_hid"] == switch["hid"]]
    at = {one["id"]: one["retired_at"] for one in whole["tombstones"]}
    assert at[switch["hid"]] == joined["created_at"]
    # A member of a cluster managed as its members, or of a draft stack, is a device.
    assert {one["id"] for one in whole["devices"]} == {
        one["hid"] for one in (stack, cluster, other, apart)
    }
    assert {split["hid"], draft["hid"]}.isdisjoint(one["id"] for one in whole["devices"])
    # Out of the stack again, it is a device and has not ended.
    member = make.get(f"/device-groups/{stack['hid']}/members")["items"][-1]
    make.patch(
        f"/device-groups/{stack['hid']}/members/{member['hid']}",
        {"row_version": member["row_version"], "left_on": member["joined_on"]},
    )
    again = share.bundle()
    assert switch["hid"] in {one["id"] for one in again["devices"]}
    assert switch["hid"] not in ends(again)


# --- what has ended --------------------------------------------------------------------


def test_what_is_retired_or_out_of_hand_is_a_tombstone_dated_when_it_was(
    share: Sharing, make: Maker, client: TestClient, admin: dict[str, str]
) -> None:
    site, room = place(make, "S2")
    released = make.item(name="released", **PROD)
    share.move(released, "Pending-Removal", disposition="Excess")
    share.move(released, "Released")
    gone = make.item(name="gone")
    part = make.item(name="part", parent_item_hid=released["hid"])
    stack = make.stack("stack-1", [])
    domain = make.group("domain", "controller_domain", [])
    circuit = share.circuit("c1", a_location_hid=room["hid"])
    network = make.post("/circuit-groups", {"name": "MPLS", "kind": "network"})
    links = make.post("/circuit-groups", {"name": "Links", "kind": "collection"})
    operator = make.post("/operators", {"label": "NET1"})
    for path, one in (
        ("items", gone),
        ("items", part),
        ("device-groups", stack),
        ("device-groups", domain),
        ("circuits", circuit),
        ("circuit-groups", network),
        ("circuit-groups", links),
        ("locations", room),
        ("sites", site),
    ):
        now = make.get(f"/{path}/{one['hid']}")
        make.post(f"/{path}/{one['hid']}/retire", {"row_version": now["row_version"]}, 200)
    make.release(operator)
    found = share.bundle()
    assert found["devices"] == []
    assert ends(found) == {
        released["hid"]: ("retired", None),
        gone["hid"]: ("retired", None),
        stack["hid"]: ("retired", None),
    }
    assert set(ends(found, "device_group")) == {stack["hid"], domain["hid"]}
    for entity, one in (
        ("circuit", circuit),
        ("carrier_network", network),
        ("location", room),
        ("site", site),
        ("operator", operator),
    ):
        assert ends(found, entity) == {one["hid"]: ("retired", None)}, entity
    # The day a switch was retired is not moved by a note written on it since.
    at = {one["id"]: one["retired_at"] for one in found["tombstones"]}
    make.patch(f"/items/{gone['hid']}", {"row_version": share.version(gone), "comments": "x"})
    now = make.get(f"/sites/{site['hid']}")
    make.patch(f"/sites/{site['hid']}", {"row_version": now["row_version"], "notes": "x"})
    again = {one["id"]: one["retired_at"] for one in share.bundle()["tombstones"]}
    # The moment is that of the event, which the record's own stamp may be a second after.
    event = make.get("/audit-events", record_hid=gone["hid"], action="retire")["items"][0]
    assert at[gone["hid"]][:19] == event["at"][:19]
    assert again == at
    # For one system: the places and the like, and no device that was never its own.
    share.system()
    mine = share.bundle("vakr")
    assert (ends(mine), set(ends(mine, "site"))) == ({}, {site["hid"]})


def test_what_an_admin_deleted_is_said_to_be(
    share: Sharing, make: Maker, client: TestClient, admin: dict[str, str]
) -> None:
    vakr = share.system()
    mine, other = make.item(name="mine"), make.item(name="other")
    chassis = make.item(name="chassis")
    part = make.item(name="part", parent_item_hid=chassis["hid"])
    stack = make.stack("stack-1", [])
    share.register(vakr, mine)
    share.register(vakr, stack)
    for path, hids in (
        ("items", [mine["hid"], other["hid"], part["hid"]]),
        ("device-groups", [stack["hid"]]),
    ):
        response = client.post(
            f"{API}/{path}/delete", json={"hids": hids, "reason": "a mistake"}, headers=admin
        )
        assert response.status_code == 200, response.text
    for audience, its in ((None, (mine, other, stack)), ("vakr", (mine, stack))):
        found = share.bundle(audience)
        assert ends(found) == {one["hid"]: ("deleted", None) for one in its}
        assert ends(found, "device_group") == {stack["hid"]: ("deleted", None)}


def test_a_registration_removed_as_a_mistake_ends_the_record_for_that_system(
    share: Sharing, make: Maker, client: TestClient, admin: dict[str, str]
) -> None:
    vakr = share.system()
    _, room = place(make, "S2")
    switch = make.item(name="sw-1")
    again = make.item(name="sw-2")
    stack = make.stack("stack-1", [])
    circuit = share.circuit("c1", (switch, "a"), a_location_hid=room["hid"])
    for holder in (switch, again, stack):
        make.delete(f"/registrations/{share.register(vakr, holder)}")
    share.register(vakr, again)
    found = share.bundle("vakr")
    assert [one["name"] for one in found["devices"]] == ["sw-2"]
    assert ends(found) == {
        switch["hid"]: ("not_shared", None),
        stack["hid"]: ("not_shared", None),
    }
    assert ends(found, "device_group") == {stack["hid"]: ("not_shared", None)}
    assert ends(found, "circuit") == {circuit["hid"]: ("not_shared", None)}
    # For everybody the switches are as they were, and the stack, which has no members, was
    # a device only while it was registered.
    assert ends(share.bundle()) == {stack["hid"]: ("not_shared", None)}
    # Deleted later, it has still ended.
    body = {"hids": [stack["hid"]], "reason": "a mistake"}
    done = client.post(f"{API}/device-groups/delete", json=body, headers=admin).json()
    assert len(done["deleted"]) == 1
    found = share.bundle("vakr")
    assert ends(found)[stack["hid"]] == ("deleted", None)
    assert ends(found, "device_group") == {stack["hid"]: ("deleted", None)}


def test_a_circuit_that_left_a_registered_switch_is_not_shared_with_its_system(
    share: Sharing, make: Maker
) -> None:
    vakr = share.system()
    _, room = place(make, "S2")
    switch, other, new = (make.item(name=name) for name in ("sw-1", "sw-2", "sw-3"))
    share.register(vakr, switch)
    moved = share.circuit("moved", a_location_hid=room["hid"])
    link = share.connect(moved, switch, "a")
    stays = share.circuit("stays", (switch, "a"), a_location_hid=room["hid"])
    never = share.circuit("never", (other, "a"), a_location_hid=room["hid"])
    make.delete(f"/circuits/{moved['hid']}/devices/{link}")
    share.connect(moved, other, "a")
    found = share.bundle("vakr")
    assert [one["id"] for one in found["circuits"]] == [stays["hid"]]
    assert ends(found, "circuit") == {moved["hid"]: ("not_shared", None)}
    assert ends(share.bundle(), "circuit") == {}
    # One that a replacement handed on to a switch that the system is not told of.
    handed = make.item(name="handed on")
    share.register(vakr, handed)
    with_it = share.circuit("with it", (handed, "a"), a_location_hid=room["hid"])
    share.replace(handed, by=new, keep=True)
    now = ends(share.bundle("vakr"), "circuit")
    assert now == {one["hid"]: ("not_shared", None) for one in (moved, with_it)}
    assert never["hid"] not in now


def test_a_circuit_on_a_pair_is_ended_once_the_registered_switch_has_left_the_pair(
    share: Sharing, make: Maker
) -> None:
    vakr = share.system()
    _, room = place(make, "S2")
    switch, other = make.item(name="sw-1"), make.item(name="sw-2")
    share.register(vakr, switch)
    pair = make.group("pair", "custom", [(switch, "member"), (other, "member")])
    circuit = share.circuit("c1", (pair, "a"), a_location_hid=room["hid"])
    assert [one["id"] for one in share.bundle("vakr")["circuits"]] == [circuit["hid"]]
    member = make.members(pair)[0]
    make.patch(
        f"/device-groups/{pair['hid']}/members/{member['hid']}",
        {"row_version": member["row_version"], "left_on": member["joined_on"]},
    )
    found = share.bundle("vakr")
    assert (found["circuits"], ends(found, "circuit")) == (
        [],
        {circuit["hid"]: ("not_shared", None)},
    )


def test_a_site_that_lost_its_code_is_not_shared_nor_is_what_is_in_it(
    share: Sharing, make: Maker
) -> None:
    site, room = place(make, "S2")
    make.site("never had one", make.region("East"))
    make.patch(f"/sites/{site['hid']}", {"row_version": site["row_version"], "code": None})
    found = share.bundle()
    assert ends(found, "site") == {site["hid"]: ("not_shared", None)}
    assert ends(found, "location") == {room["hid"]: ("not_shared", None)}
    # Given a code again, both are back.
    now = make.get(f"/sites/{site['hid']}")
    make.patch(f"/sites/{site['hid']}", {"row_version": now["row_version"], "code": "s2"})
    found = share.bundle()
    assert (ends(found, "site"), ends(found, "location")) == ({}, {})
    assert [one["id"] for one in found["locations"]] == [room["hid"]]


# --- one reading -----------------------------------------------------------------------


def test_a_bundle_is_read_as_of_one_moment(
    share: Sharing, make: Maker, config: Config, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A place retired and a switch made while a bundle goes out are in the next one."""
    from hirdir.domain import nodes

    monkeypatch.setattr(nodes, "PIECE", 1)
    _, room = place(make, "S2")
    items = [make.item(name=f"sw-{n}", location_hid=room["hid"]) for n in range(3)]
    engine = make_engine(config.database_url)
    written: Iterator[bytes] = bundles.stream(make_sessions(engine), None)
    text = next(written) + next(written)
    for item in items:
        make.post(f"/items/{item['hid']}/retire", {"row_version": share.version(item)}, 200)
    make.post(f"/locations/{room['hid']}/retire", {"row_version": room["row_version"]}, 200)
    text += b"".join(written)
    engine.dispose()
    found = check(text, share.folder)
    assert len(found["devices"]) == 3
    assert (len(found["locations"]), found["tombstones"]) == (1, [])
    assert share.bundle()["devices"] == []


def test_a_bundle_is_for_anybody_who_is_signed_in_and_is_not_audited(
    share: Sharing, client: TestClient, db: Session
) -> None:
    for path in ("", "/left-out"):
        assert client.get(f"{API}/exports/netops{path}").status_code == 401
    count = db.query(AuditEvent).count()
    share.bundle()
    db.expire_all()
    assert db.query(AuditEvent).count() == count


def test_a_person_an_owner_and_a_cost_are_not_named(share: Sharing, make: Maker) -> None:
    person = make.contact("Kim Lee")
    make.owner("Network Engineering")
    item = make.item(name="sw-1", description="a secret of the shelf", est_value="18000.00")
    text = share.get().text
    for word in ("Kim Lee", "Network Engineering", "secret", "18000"):
        assert word not in text
    assert person["hid"] not in text
    assert item["hid"] in text


# --- the catalog (P-391) ----------------------------------------------------------------


def retire(make: Maker, entry: dict[str, Any]) -> None:
    body = {"row_version": entry["row_version"]}
    make.post(f"/catalog-entries/{entry['hid']}/retire", body, 200)


def test_the_catalog_holds_every_vendor_and_model_and_how_a_tool_recognizes_each(
    share: Sharing, make: Maker
) -> None:
    cisco = make.vendor(
        "Cisco", aliases=["Cisco Systems", "Cisco Systems, Inc."], enterprise_number=9
    )
    # A vendor with no model, a carrier or a reseller, goes in too.
    carrier = make.vendor("Example Telecom")
    model = make.entry(
        cisco,
        "C9300-48P",
        pid_aliases=["C9300-48P-A", "C9300-48P-E"],
        sys_object_ids=["1.3.6.1.4.1.9.1.2494"],
        model_name="Catalyst 9300",
        type="switch",
        function="access",
        platform="cisco_ios",
        # What no tool needs, and a bundle never holds.
        description="a secret of the shelf",
        end_of_sale="2030-01-31",
        est_value="18000.00",
        annual_support_cost="1234.00",
    )
    # One not yet reviewed goes in: a tool needs every spelling a person entered. A draft
    # that no device names stays out, as every other draft does.
    unreviewed = make.entry(cisco, "C9500-48Y4C", review_status="unreviewed")
    make.entry(cisco, "C9200-24P", record_status="draft")
    found = share.bundle()
    assert {one["id"]: one for one in found["vendors"]} == {
        cisco["hid"]: {
            "id": cisco["hid"],
            "hid": cisco["hid"],
            "name": "Cisco",
            "aliases": ["Cisco Systems", "Cisco Systems, Inc."],
            "enterprise_number": 9,
        },
        carrier["hid"]: {
            "id": carrier["hid"],
            "hid": carrier["hid"],
            "name": "Example Telecom",
            "aliases": [],
            "enterprise_number": None,
        },
    }
    entries = {one["id"]: one for one in found["catalog_entries"]}
    assert set(entries) == {model["hid"], unreviewed["hid"]}
    assert entries[model["hid"]] == {
        "id": model["hid"],
        "hid": model["hid"],
        "vendor_id": cisco["hid"],
        "pid": "C9300-48P",
        "pid_aliases": ["C9300-48P-A", "C9300-48P-E"],
        "model_name": "Catalyst 9300",
        "kind": "hardware",
        "type": "switch",
        "function": "access",
        "platform": "cisco_ios",
        "sys_object_ids": ["1.3.6.1.4.1.9.1.2494"],
    }
    assert entries[unreviewed["hid"]] == {
        "id": unreviewed["hid"],
        "hid": unreviewed["hid"],
        "vendor_id": cisco["hid"],
        "pid": "C9500-48Y4C",
        "pid_aliases": [],
        "model_name": None,
        "kind": "hardware",
        "type": None,
        "function": None,
        # A model may have no one platform it usually runs (P-393).
        "platform": None,
        "sys_object_ids": [],
    }
    text = share.get().text
    for word in ("secret", "2030-01-31", "18000", "1234"):
        assert word not in text


def test_a_retired_or_draft_model_is_in_the_catalog_only_where_a_device_or_a_unit_names_it(
    share: Sharing, make: Maker
) -> None:
    vendor = make.vendor()
    of_a_device, of_a_unit, of_a_draft, of_nothing = (
        make.entry(vendor, pid) for pid in ("C9300-48P", "C9300-24P", "C9300-48T", "C9200-24P")
    )
    drafted, drafted_alone = (
        make.entry(vendor, pid, record_status="draft") for pid in ("C9500-24Y4C", "C9500-48Y4C")
    )
    make.item(name="sw-4", catalog_entry_hid=drafted["hid"], **PROD)
    make.item(name="sw-1", catalog_entry_hid=of_a_device["hid"], **PROD)
    master = make.item(name="sw-2-1", catalog_entry_hid=of_a_device["hid"], **PROD)
    member = make.item(name="sw-2-2", catalog_entry_hid=of_a_unit["hid"], **PROD)
    make.stack("stack-2", [master, member])
    make.item(name="sw-3", catalog_entry_hid=of_a_draft["hid"], record_status="draft")
    for entry in (of_a_device, of_a_unit, of_a_draft, of_nothing):
        retire(make, entry)
    found = share.bundle()
    assert {one["pid"] for one in found["catalog_entries"]} == {
        "C9300-48P",
        "C9300-24P",
        "C9500-24Y4C",
    }
    assert drafted_alone["hid"] not in {one["id"] for one in found["catalog_entries"]}
    # Each model that a record of the bundle names is in its catalog, and each vendor of one.
    entries = {one["id"] for one in found["catalog_entries"]}
    assert {one["catalog_entry_hid"] for one in found["devices"]} <= entries
    vendors = {one["id"] for one in found["vendors"]}
    assert {one["vendor_id"] for one in found["catalog_entries"]} <= vendors


def test_a_bundle_for_one_system_holds_the_whole_catalog(share: Sharing, make: Maker) -> None:
    vendor = make.vendor()
    mine, _, retired = (make.entry(vendor, pid) for pid in ("A-1", "B-1", "C-1"))
    polled = make.item(name="polled", catalog_entry_hid=mine["hid"], **PROD)
    make.item(name="not polled", catalog_entry_hid=retired["hid"], **PROD)
    retire(make, retired)
    vakr = share.system()
    share.register(vakr, polled, "vakr-1")
    found = share.bundle(audience=vakr)
    assert [one["name"] for one in found["devices"]] == ["polled"]
    # Every model, not only those of its devices; the retired one that only a device of
    # the whole bundle names is not.
    assert {one["pid"] for one in found["catalog_entries"]} == {"A-1", "B-1"}
    whole = share.bundle()
    assert {one["pid"] for one in whole["catalog_entries"]} == {"A-1", "B-1", "C-1"}
    assert found["vendors"] == whole["vendors"]


def test_the_catalog_is_read_once_whatever_its_size(
    share: Sharing, make: Maker, db: Session
) -> None:
    """No statement is sent for each vendor or each model."""
    vendor = make.vendor()
    make.item(name="sw-1", catalog_entry_hid=make.entry(vendor)["hid"], **PROD)

    def statements() -> int:
        with sent(db) as seen:
            text = "".join(bundles.Bundle(db).written())
        db.rollback()
        found = check(text, share.folder)
        assert len(found["catalog_entries"]) == len(found["vendors"])
        return len(seen)

    few = statements()
    for number in range(10):
        more = make.vendor(f"Maker {number}", enterprise_number=100 + number)
        make.entry(more, f"M-{number}", sys_object_ids=[f"1.3.6.1.4.1.{100 + number}.1"])
    assert statements() == few
