"""A second reading of P-363 and P-364 (2), written from the decisions and the documents.

In the mode `update`, a row that finds a retired item or device group is rejected,
whatever it names it by: `the item site2-sw-01 is retired: bring it back first`. The
reason is on `hid` or `external_id` where one of them found the record, and on the row
where a serial number, an asset tag or a group's name found it. Nothing of the record
changes. A plain file in `upsert` still changes a retired record (P-311). A row of a
file read from a system that its `external_id` alone found is rejected in `create` and
`upsert` too, with `, or remove its registration so that the row makes a new record`.

The words of a row whose identifier is a retired record's of the other kind name it as
retired and say `bring it back first` (P-364 (2)).
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker, wait_for_job
from tests.api.test_files import Files

WORDS_ITEM = "the item site2-sw-01 is retired: bring it back first"
WORDS_GROUP = "the device group site2-core is retired: bring it back first"
OR_REMOVE = ", or remove its registration so that the row makes a new record"
SYSTEM = "Example Monitor"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def lab(make: Maker) -> dict[str, Any]:
    """A retired switch and a retired stack, each registered with a monitoring system,
    and a switch that is not retired, in the stack before it was retired."""
    vendor = make.vendor("Example Networks")
    entry = make.entry(vendor, "SW-48")
    system = make.post(
        "/external-systems", {"name": SYSTEM, "kind": "monitoring", "integration": "registered"}
    )
    gone = make.item(
        catalog_entry_hid=entry["hid"],
        serial_number="SN-R1",
        asset_tag="AT-R1",
        hostname="site2-sw-01",
        description="as it was",
    )
    member = make.item(
        catalog_entry_hid=entry["hid"], serial_number="SN-M1", hostname="site2-sw-02"
    )
    stack = make.stack("site2-core", [member], fqdn="core-old.example.com")
    make.post(
        "/registrations",
        {"system_hid": system["hid"], "item_hid": gone["hid"], "external_id": "mon-r1"},
    )
    make.post(
        "/registrations",
        {"system_hid": system["hid"], "group_hid": stack["hid"], "external_id": "mon-core"},
    )
    gone = make.post(f"/items/{gone['hid']}/retire", {"row_version": gone["row_version"]}, 200)
    stack = make.get(f"/device-groups/{stack['hid']}")
    stack = make.post(
        f"/device-groups/{stack['hid']}/retire", {"row_version": stack["row_version"]}, 200
    )
    assert gone["record_status"] == stack["record_status"] == "retired"
    return {"item": gone, "stack": stack, "system": system, "member": member}


def _row(files: Files, entity: str, text: str, mode: str, system: bool) -> dict[str, Any]:
    params: dict[str, Any] = {"mode": mode}
    if system:
        params["system"] = SYSTEM
    preview = files.preview(entity, text, **params)
    (row,) = preview["rows"]
    row["job"] = preview["job"]
    return row


def _unchanged(make: Maker, record: dict[str, Any], kind: str) -> None:
    again = make.get(f"/{kind}/{record['hid']}")
    field, was = (
        ("description", "as it was") if kind == "items" else ("fqdn", "core-old.example.com")
    )
    assert (again["record_status"], again[field], again["row_version"]) == (
        "retired",
        was,
        record["row_version"],
    )


# What names the item, and the field the reason is on: None is the row as a whole.
ITEM_ROWS = {
    "hid": ("hid,description\n{hid},changed\n", "hid"),
    "hid_active": ("hid,description,record_status\n{hid},changed,active\n", "hid"),
    "serial": (
        "vendor,pid,serial_number,description\nExample Networks,SW-48,SN-R1,changed\n",
        None,
    ),
    "asset_tag": ("asset_tag,description\nAT-R1,changed\n", None),
}


@pytest.mark.parametrize("system", [False, True], ids=["plain", "from_system"])
@pytest.mark.parametrize("named_by", list(ITEM_ROWS))
def test_update_refuses_a_retired_item_whatever_names_it(
    files: Files, make: Maker, lab: dict[str, Any], named_by: str, system: bool
) -> None:
    text, field = ITEM_ROWS[named_by]
    row = _row(files, "items", text.format(hid=lab["item"]["hid"]), "update", system)
    assert row["outcome"] == "rejected", row
    said = {(one["field"], one["message"]) for one in row["reasons"]}
    if field is None:
        assert [one["message"] for one in row["reasons"]] == [WORDS_ITEM], row["reasons"]
        assert row["reasons"][0]["field"] not in ("hid", "external_id", "serial_number"), said
    else:
        assert said == {(field, WORDS_ITEM)}, said
    _unchanged(make, lab["item"], "items")


def test_update_from_a_system_refuses_by_external_id_alone_and_by_hid_beside_it(
    files: Files, make: Maker, lab: dict[str, Any]
) -> None:
    alone = _row(files, "items", "external_id,description\nmon-r1,changed\n", "update", True)
    assert alone["outcome"] == "rejected", alone
    assert [(one["field"], one["message"]) for one in alone["reasons"]] == [
        ("external_id", WORDS_ITEM)
    ]
    both = _row(
        files,
        "items",
        f"hid,external_id,description\n{lab['item']['hid']},mon-r1,changed\n",
        "update",
        True,
    )
    assert both["outcome"] == "rejected", both
    assert ("hid", WORDS_ITEM) in {(one["field"], one["message"]) for one in both["reasons"]}
    _unchanged(make, lab["item"], "items")


def test_update_does_not_find_a_retired_item_by_its_name_alone(
    files: Files, make: Maker, lab: dict[str, Any]
) -> None:
    """Rule 4 of "Identity and matching": a name finds the one item that is not retired.
    So the row finds nothing, and is unmatched."""
    row = _row(files, "items", "hostname,description\nsite2-sw-01,changed\n", "update", False)
    assert row["outcome"] == "unmatched", row
    _unchanged(make, lab["item"], "items")


@pytest.mark.parametrize("named_by", ["hid", "serial", "asset_tag"])
def test_a_plain_file_in_upsert_still_changes_a_retired_item(
    files: Files, make: Maker, lab: dict[str, Any], named_by: str
) -> None:
    text, _ = ITEM_ROWS[named_by]
    row = _row(files, "items", text.format(hid=lab["item"]["hid"]), "upsert", False)
    assert (row["outcome"], row["record_hid"]) == ("update", lab["item"]["hid"]), row
    job = files.apply({"job": row["job"]})
    assert job["applied"] == 1, job
    again = make.get(f"/items/{lab['item']['hid']}")
    assert (again["record_status"], again["description"]) == ("retired", "changed")


def test_a_plain_file_in_upsert_brings_a_retired_item_back(
    files: Files, make: Maker, lab: dict[str, Any]
) -> None:
    text, _ = ITEM_ROWS["hid_active"]
    row = _row(files, "items", text.format(hid=lab["item"]["hid"]), "upsert", False)
    assert row["outcome"] == "update", row
    files.apply({"job": row["job"]})
    assert make.get(f"/items/{lab['item']['hid']}")["record_status"] == "active"


@pytest.mark.parametrize("mode", ["create", "upsert"])
def test_create_and_upsert_from_a_system_refuse_by_external_id_alone_with_the_way_out(
    files: Files, make: Maker, lab: dict[str, Any], mode: str
) -> None:
    row = _row(files, "items", "external_id,description\nmon-r1,changed\n", mode, True)
    assert row["outcome"] == "rejected", row
    assert [(one["field"], one["message"]) for one in row["reasons"]] == [
        ("external_id", WORDS_ITEM + OR_REMOVE)
    ]
    _unchanged(make, lab["item"], "items")


GROUP_ROWS = {
    "hid": ("hid,type,fqdn\n{hid},stack,core-new.example.com\n", "hid"),
    "name": ("name,type,fqdn\nsite2-core,stack,core-new.example.com\n", None),
    "hid_active": (
        "hid,type,fqdn,record_status\n{hid},stack,core-new.example.com,active\n",
        "hid",
    ),
}


@pytest.mark.parametrize("system", [False, True], ids=["plain", "from_system"])
@pytest.mark.parametrize("named_by", list(GROUP_ROWS))
def test_update_refuses_a_retired_group_whatever_names_it(
    files: Files, make: Maker, lab: dict[str, Any], named_by: str, system: bool
) -> None:
    text, field = GROUP_ROWS[named_by]
    row = _row(files, "device_groups", text.format(hid=lab["stack"]["hid"]), "update", system)
    assert row["outcome"] == "rejected", row
    said = {(one["field"], one["message"]) for one in row["reasons"]}
    if field is None:
        assert [one["message"] for one in row["reasons"]] == [WORDS_GROUP], said
        assert row["reasons"][0]["field"] not in ("hid", "external_id", "name"), said
    else:
        assert said == {(field, WORDS_GROUP)}, said
    _unchanged(make, lab["stack"], "device-groups")


def test_update_of_groups_from_a_system_refuses_by_external_id(
    files: Files, make: Maker, lab: dict[str, Any]
) -> None:
    row = _row(
        files, "device_groups", "external_id,fqdn\nmon-core,core-new.example.com\n", "update", True
    )
    assert row["outcome"] == "rejected", row
    assert [(one["field"], one["message"]) for one in row["reasons"]] == [
        ("external_id", WORDS_GROUP)
    ]
    _unchanged(make, lab["stack"], "device-groups")


@pytest.mark.parametrize("named_by", ["hid", "name"])
def test_a_plain_file_of_groups_in_upsert_still_changes_a_retired_group(
    files: Files, make: Maker, lab: dict[str, Any], named_by: str
) -> None:
    text, _ = GROUP_ROWS[named_by]
    row = _row(files, "device_groups", text.format(hid=lab["stack"]["hid"]), "upsert", False)
    assert (row["outcome"], row["record_hid"]) == ("update", lab["stack"]["hid"]), row
    files.apply({"job": row["job"]})
    again = make.get(f"/device-groups/{lab['stack']['hid']}")
    assert (again["record_status"], again["fqdn"]) == ("retired", "core-new.example.com")


def test_an_apply_after_the_record_is_retired_does_not_change_it(
    files: Files, make: Maker, lab: dict[str, Any]
) -> None:
    """A row previewed while its item was active, and applied once it is retired, is
    not applied: the record is not at the version it was previewed at."""
    other = make.item(
        catalog_entry_hid=lab["member"]["catalog_entry_hid"],
        serial_number="SN-L1",
        hostname="site2-sw-03",
        description="as it was",
    )
    row = _row(files, "items", f"hid,description\n{other['hid']},changed\n", "update", False)
    assert row["outcome"] == "update", row
    make.post(f"/items/{other['hid']}/retire", {"row_version": other["row_version"]}, 200)
    job = files.apply({"job": row["job"]})
    assert job["applied"] == 0, job
    again = make.get(f"/items/{other['hid']}")
    assert (again["record_status"], again["description"]) == ("retired", "as it was")


# P-364 (2): the identifier of a retired record of the other kind.

STACK_NOTE = (
    "the retired device group site2-core is registered with the system under this: "
    "bring it back first. What the system reports of it goes in a file of device groups"
)


def test_an_items_file_in_update_names_a_retired_stack_as_retired(
    files: Files, lab: dict[str, Any]
) -> None:
    preview = files.preview(
        "items", "external_id,description\nmon-core,changed\n", mode="update", system=SYSTEM
    )
    (row,) = preview["rows"]
    assert row["outcome"] == "unmatched", row
    (note,) = row["notes"]
    assert "retired device group site2-core" in note, note
    assert "bring it back first" in note, note
    assert note.index("bring it back first") < note.index("file of device groups"), note
    assert preview["job"]["unmatched_first"][0]["note"] == note


@pytest.mark.parametrize("mode", ["create", "upsert"])
def test_an_items_file_in_create_or_upsert_rejects_a_retired_stack_as_retired(
    files: Files, lab: dict[str, Any], mode: str
) -> None:
    row = _row(files, "items", "external_id,hostname\nmon-core,site2-new\n", mode, True)
    assert row["outcome"] == "rejected", row
    (reason,) = row["reasons"]
    assert reason["field"] == "external_id", reason
    assert "retired device group site2-core" in reason["message"], reason
    assert "bring it back first" in reason["message"], reason


def test_a_groups_file_in_update_names_a_retired_item_as_retired(
    files: Files, lab: dict[str, Any]
) -> None:
    preview = files.preview(
        "device_groups",
        "external_id,fqdn\nmon-r1,core-new.example.com\n",
        mode="update",
        system=SYSTEM,
    )
    (row,) = preview["rows"]
    assert row["outcome"] == "unmatched", row
    (note,) = row["notes"]
    assert "retired item site2-sw-01" in note, note
    assert "bring it back first" in note, note
    assert note.index("bring it back first") < note.index("file of items"), note


def test_a_row_whose_hid_is_gone_names_the_retired_record_of_its_identifier(
    files: Files, make: Maker, lab: dict[str, Any], admin: dict[str, str], client: TestClient
) -> None:
    """P-358: the HID names no record, and the identifier is a retired item's, which the
    note names as retired, to be brought back first."""
    doomed = make.item(
        catalog_entry_hid=lab["member"]["catalog_entry_hid"],
        serial_number="SN-D1",
        hostname="site2-sw-09",
    )
    response = client.post(
        "/api/v1/items/delete",
        json={"hids": [doomed["hid"]], "reason": "made by mistake"},
        headers=admin,
    )
    assert response.status_code == 200, response.text
    preview = files.preview(
        "items",
        f"hid,external_id,description\n{doomed['hid']},mon-r1,changed\n",
        mode="update",
        system=SYSTEM,
    )
    (row,) = preview["rows"]
    assert row["outcome"] == "unmatched", row
    (note,) = row["notes"]
    assert "site2-sw-01" in note, note
    assert lab["item"]["hid"] in note, note
    assert "retired" in note, note
    assert "bring it back" in note, note


def test_a_bulk_edit_still_changes_a_retired_item(
    files: Files, make: Maker, lab: dict[str, Any], client: TestClient, inventory: dict[str, str]
) -> None:
    """A bulk edit holds the mode `update` and is not changed: a retired item is changed
    as by the API (P-363)."""
    response = client.post(
        "/api/v1/items/bulk-update",
        json={"hids": [lab["item"]["hid"]], "set": {"description": "changed"}},
        headers=inventory,
    )
    assert response.status_code in (201, 202), response.text
    preview = response.json()
    if preview["job"]["status"] == "previewing":
        preview = {"job": wait_for_job(client, inventory, preview["job"]["hid"])}
    assert preview["job"]["updated"] == 1, preview
    applied = client.post(
        f"/api/v1/items/bulk-update/{preview['job']['hid']}/apply", headers=inventory
    )
    assert applied.status_code == 202, applied.text
    assert wait_for_job(client, inventory, preview["job"]["hid"])["applied"] == 1
    again = make.get(f"/items/{lab['item']['hid']}")
    assert (again["record_status"], again["description"]) == ("retired", "changed")


def test_two_records_of_one_identifier_are_each_named_the_retired_one_as_retired(
    files: Files, make: Maker, lab: dict[str, Any], db, admin: dict[str, str]
) -> None:
    """P-364 (2): two records that have one identifier by mistake are named so too, `the
    retired item … and the device group …`. The API refuses such a second registration,
    so it is written to the database as an older release could leave it."""
    from hirdir.db.models import Registration

    other = make.stack(
        "site3-core",
        [
            make.item(
                catalog_entry_hid=lab["member"]["catalog_entry_hid"],
                serial_number="SN-Z1",
                hostname="site3-sw-01",
            )
        ],
    )
    db.add(
        Registration(system_hid=lab["system"]["hid"], group_hid=other["hid"], external_id="mon-r1")
    )
    db.commit()
    gone = make.item(
        catalog_entry_hid=lab["member"]["catalog_entry_hid"],
        serial_number="SN-G1",
        hostname="site2-sw-77",
    )
    deleted = make.client.post(
        "/api/v1/items/delete",
        json={"hids": [gone["hid"]], "reason": "made by mistake"},
        headers=admin,
    )
    assert deleted.status_code == 200, deleted.text
    preview = files.preview(
        "items",
        f"hid,external_id,description\n{gone['hid']},mon-r1,changed\n",
        mode="update",
        system=SYSTEM,
    )
    (row,) = preview["rows"]
    assert row["outcome"] == "unmatched", row
    (note,) = row["notes"]
    assert "the retired item site2-sw-01" in note, note
    assert "site3-core" in note, note


@pytest.mark.parametrize("mode", ["create", "upsert"])
def test_once_its_registration_is_removed_the_row_makes_a_new_item(
    files: Files, make: Maker, lab: dict[str, Any], mode: str
) -> None:
    """`, or remove its registration so that the row makes a new record`, which such a row
    then does (P-363)."""
    (registration,) = make.get(
        "/registrations", filter=f"item_hid:eq:{lab['item']['hid']}", include_archived=True
    )["items"]
    make.patch(
        f"/registrations/{registration['hid']}",
        {"row_version": registration["row_version"], "status": "removed"},
    )
    row = _row(files, "items", "external_id,hostname\nmon-r1,site2-sw-01b\n", mode, True)
    assert row["outcome"] == "create", row
    job = files.apply({"job": row["job"]})
    assert job["applied"] == 1, job
    made = make.get("/items", filter="hostname:eq:site2-sw-01b")["items"]
    assert len(made) == 1
    assert made[0]["hid"] != lab["item"]["hid"]
    _unchanged(make, lab["item"], "items")
