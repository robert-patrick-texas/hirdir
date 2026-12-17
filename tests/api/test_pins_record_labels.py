"""How a record is named for people, in each place a person reads it (P-373 (5)).

Pins today's answer for 0.9.25 (P-370), so that the lane that gives each kind of record
one label sees at once if a name moves. An item is called by the first it has of its
name, its host name, its serial number and its asset tag; a device group by its name.
The places are: what an import made (`io/made.py`), also once it is deleted; the first
records a `complete` file would mark not reported, and the note on a row whose
identifier is a record's of the other kind (`systems.holder_name`, `said_of`); the
reason of a row left out as stale (`Entity.found_now`); a request that retires several
(`removal.Kind.label`); where a value in force comes from (`shapes._label_of`); and the
refusal of a retired host (`hosting.shown_name`), for items only. The other kinds of
record are pinned in what an import made and in a stale reason.
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from hirdir.db.models import CatalogEntry, Vendor
from hirdir.domain import labels
from hirdir.ids import new_hid
from tests.api.inventory import Maker, errors
from tests.api.test_circuits import Desk
from tests.api.test_files import Files

SYSTEM = "Example Monitor"
# The items, each by the fields it has, and the name it is called by.
ITEMS = (
    (
        {
            "name": "Core A",
            "hostname": "site2-core-a",
            "serial_number": "SN-L1",
            "asset_tag": "AT-L1",
        },
        "Core A",
    ),
    ({"hostname": "site2-sw-02", "serial_number": "SN-L2", "asset_tag": "AT-L2"}, "site2-sw-02"),
    ({"serial_number": "SN-L3", "asset_tag": "AT-L3"}, "SN-L3"),
    ({"asset_tag": "AT-L4"}, "AT-L4"),
)
CALLED = [called for _, called in ITEMS]
# The places, and what each says of every item of ITEMS, then of a device group.
LABELS = {
    "made": [*CALLED, "site2-core"],
    "made, deleted since": [*CALLED, "site2-core"],
    # By name, as the list is.
    "not reported": ["AT-L4", "Core A", "site2-sw-02", "SN-L3", "site2-core"],
    "note of the other kind": [*CALLED, "site2-core"],
    "stale": [*CALLED, "site2-core"],
    "retired together": [*CALLED, "site2-core"],
    "value in force from": [*CALLED, "site2-core"],
}


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def entry(make: Maker) -> dict[str, Any]:
    return make.entry(make.vendor("Example Networks"), "SW-48")


def _items(make: Maker, entry: dict[str, Any]) -> list[dict[str, Any]]:
    return [make.item(catalog_entry_hid=entry["hid"], **fields) for fields, _ in ITEMS]


def _system(make: Maker) -> dict[str, Any]:
    return make.post(
        "/external-systems", {"name": SYSTEM, "kind": "monitoring", "integration": "registered"}
    )


def _register(make: Maker, system: dict[str, Any], record: dict[str, Any], key: str) -> None:
    holder = "group_hid" if "member_count" in record else "item_hid"
    make.post(
        "/registrations",
        {"system_hid": system["hid"], holder: record["hid"], "external_id": f"ext-{key}"},
    )


def _csv(header: str, rows: list[str]) -> str:
    return "\n".join([header, *rows]) + "\n"


# Pins today's answer for 0.9.25 (P-370).
def test_an_import_names_what_it_made_by_its_label_and_once_deleted_as_it_was(
    files: Files, make: Maker, entry: dict[str, Any], admin: dict[str, str], client: TestClient
) -> None:
    columns = ("name", "hostname", "serial_number", "asset_tag")
    text = _csv(
        "vendor,pid," + ",".join(columns),
        [
            "Example Networks,SW-48," + ",".join(fields.get(name, "") for name in columns)
            for fields, _ in ITEMS
        ],
    )
    item_job = files.load("items", text, mode="create")
    group_job = files.load("device_groups", "name,type\nsite2-core,stack\n", mode="create")

    def labels() -> list[str]:
        return [
            one["label"]
            for job in (item_job, group_job)
            for one in make.get(f"/imports/{job['hid']}/created")["items"]
        ]

    assert labels() == LABELS["made"]
    made = {
        path: [one["record_hid"] for one in make.get(f"/imports/{job['hid']}/created")["items"]]
        for path, job in (("items", item_job), ("device-groups", group_job))
    }
    for path, hids in made.items():
        response = client.post(
            f"/api/v1/{path}/delete", json={"hids": hids, "reason": "a mistake"}, headers=admin
        )
        assert response.status_code == 200, response.text
    assert labels() == LABELS["made, deleted since"]


# Pins today's answer for 0.9.25 (P-370).
def test_a_complete_file_names_what_it_would_mark_not_reported_by_its_label(
    files: Files, make: Maker, entry: dict[str, Any]
) -> None:
    system = _system(make)
    items = _items(make, entry)
    group = make.group("site2-core", "stack")
    for number, record in enumerate([*items, group]):
        _register(make, system, record, str(number))
    # A row that finds a record, so that the file marks the rest.
    anchor = make.item(catalog_entry_hid=entry["hid"], hostname="aaa-anchor")
    _register(make, system, anchor, "anchor")
    other = make.group("aaa-anchor", "stack")
    _register(make, system, other, "anchor-group")
    found = []
    for entity, key in (("items", "ext-anchor"), ("device_groups", "ext-anchor-group")):
        preview = files.preview(
            entity, f"external_id\n{key}\n", mode="update", system=SYSTEM, complete="true"
        )
        found += [one["label"] for one in preview["job"]["not_reported_first"]]
    assert found == LABELS["not reported"]


# Pins today's answer for 0.9.25 (P-370).
def test_a_note_names_a_record_of_the_other_kind_by_its_label(
    files: Files, make: Maker, entry: dict[str, Any]
) -> None:
    system = _system(make)
    items = _items(make, entry)
    group = make.group("site2-core", "stack")
    for number, record in enumerate([*items, group]):
        _register(make, system, record, str(number))
    notes = []
    for entity, numbers in (("device_groups", range(len(items))), ("items", [len(items)])):
        preview = files.preview(
            entity,
            _csv("external_id", [f"ext-{number}" for number in numbers]),
            mode="update",
            system=SYSTEM,
        )
        notes += [row["notes"] for row in preview["rows"]]
    said = "is registered with the system under this: what the system reports of it goes in"
    assert notes == [
        [f"the item {called} {said} a file of items"]
        for called in LABELS["note of the other kind"][:-1]
    ] + [
        [f"the device group {LABELS['note of the other kind'][-1]} {said} a file of device groups"]
    ]


# Pins today's answer for 0.9.25 (P-370).
def test_a_stale_row_names_the_record_its_key_finds_now_by_its_label(
    files: Files, make: Maker, entry: dict[str, Any]
) -> None:
    # Each row is keyed as its item will be: by its serial number, or else its asset tag.
    keys = [
        f"Example Networks SW-48 {fields['serial_number']}"
        if "serial_number" in fields
        else fields["asset_tag"]
        for fields, _ in ITEMS
    ]
    text = _csv(
        "vendor,pid,serial_number,asset_tag",
        [
            f"Example Networks,SW-48,{fields['serial_number']},"
            if "serial_number" in fields
            else f",,,{fields['asset_tag']}"
            for fields, _ in ITEMS
        ],
    )
    previews = [
        files.preview("items", text, mode="create"),
        files.preview("device_groups", "name,type\nsite2-core,stack\n", mode="create"),
    ]
    _items(make, entry)
    make.group("site2-core", "stack")
    reasons = []
    for preview in previews:
        job = files.apply(preview)
        rows = make.get(f"/imports/{job['hid']}/rows")["items"]
        reasons += [[one["message"] for one in row["applied_reasons"]] for row in rows]
    assert reasons == [
        [f"{key} is the item {called} now: preview it again"]
        for key, called in zip(keys, LABELS["stale"], strict=False)
    ] + [[f"site2-core is the device group {LABELS['stale'][-1]} now: preview it again"]]


# Pins today's answer for 0.9.25 (P-370).
def test_a_request_that_retires_several_names_each_by_its_label(
    make: Maker, entry: dict[str, Any]
) -> None:
    items = _items(make, entry)
    group = make.group("site2-core", "stack")
    labels = []
    for path, hids in (
        ("/items", [one["hid"] for one in items]),
        ("/device-groups", [group["hid"]]),
    ):
        done = make.post(f"{path}/retire", {"hids": hids, "dry_run": True}, 200)
        labels += [one["label"] for one in done["retired"]]
    assert labels == LABELS["retired together"]


# Pins today's answer for 0.9.25 (P-370).
def test_a_value_in_force_names_the_record_it_comes_from_by_its_label(
    make: Maker, entry: dict[str, Any]
) -> None:
    owner = make.owner("Network Engineering")
    labels = []
    for fields, _ in ITEMS:
        above = make.item(catalog_entry_hid=entry["hid"], owner_hid=owner["hid"], **fields)
        below = make.item(name=f"PS of {above['hid']}", parent_item_hid=above["hid"])
        labels.append(below["effective"]["owner_hid"]["source_label"])
    operator = make.post("/operators", {"label": "OP2"})
    member = make.item(catalog_entry_hid=entry["hid"], serial_number="SN-M1")
    group = make.stack("site2-core", [member], operator_hid=operator["hid"])
    found = make.get(f"/items/{member['hid']}")["effective"]["operator_hid"]
    labels.append(found["source_label"] if found["source_hid"] == group["hid"] else found)
    assert labels == LABELS["value in force from"]


# Pins today's answer for 0.9.25 (P-370).
def test_an_item_that_names_a_retired_host_names_the_host_by_its_label(
    make: Maker, entry: dict[str, Any]
) -> None:
    # `hosting.shown_name` names the host: a copy of `items.shown_name`.
    model = make.entry(make.vendor("Sample Co"), "VM-1", kind="virtual_machine")
    said = []
    for number, host in enumerate(_items(make, entry)):
        again = make.get(f"/items/{host['hid']}")
        make.post(f"/items/{host['hid']}/retire", {"row_version": again["row_version"]}, 200)
        response = make.client.post(
            "/api/v1/items",
            json={
                "catalog_entry_hid": model["hid"],
                "name": f"vm-{number}",
                "host_item_hid": host["hid"],
            },
            headers=make.headers,
        )
        assert response.status_code == 422, response.text
        said += [(one["field"], one["message"]) for one in response.json()["errors"]]
    assert said == [
        ("host_item_hid", "Core A is retired"),
        ("host_item_hid", "site2-sw-02 is retired"),
        ("host_item_hid", "SN-L3 is retired"),
        ("host_item_hid", "AT-L4 is retired"),
    ]


# A file of each other kind of record; what an import that made its record names it by:
# a place by its path, a model by its vendor and PID, the rest by the first they have of a
# name, a label, a number, a reference, a title or an address; and why a row of the file
# that was previewed before the record was made is left out as stale. That reason names
# the record by its row's key, then by its label. A model's reason says what stands in its
# way, in the words of `catalog.spelling_taken` (test_pins_catalog.py). A site and a
# location are named by their path in both, where a stale reason named them by their name
# alone before P-373 (5).
OTHER_KINDS = (
    (
        "regions",
        "name\nAmericas\n",
        "Americas",
        "Americas is the region Americas now: preview it again",
    ),
    (
        "sites",
        "name,region\nSite-2,Americas\n",
        "Americas > Site-2",
        "Americas > Site-2 is the site Americas > Site-2 now: preview it again",
    ),
    (
        "locations",
        "name,site,kind\nRoom 1,Americas > Site-2,room\n",
        "Americas > Site-2 > Room 1",
        "Americas > Site-2 > Room 1 is the location Americas > Site-2 > Room 1 now: "
        "preview it again",
    ),
    (
        "vendors",
        "name\nSample Co\n",
        "Sample Co",
        "Sample Co is the vendor Sample Co now: preview it again",
    ),
    (
        "catalog_entries",
        "vendor,pid\nSample Co,SC-1\n",
        "Sample Co SC-1",
        "this vendor already has the PID SC-1: preview it again",
    ),
    (
        "owners",
        "label\nNetwork Engineering\n",
        "Network Engineering",
        "Network Engineering is the owner Network Engineering now: preview it again",
    ),
    (
        "contacts",
        "name,email\nKim Lee,kim.lee@example.net\n",
        "Kim Lee",
        "kim.lee@example.net is the contact Kim Lee now: preview it again",
    ),
    ("tags", "label\nlab\n", "lab", "lab is the tag lab now: preview it again"),
)


# Pins today's answer for 0.9.25 (P-370).
def test_an_import_names_what_it_made_of_each_other_kind(files: Files, make: Maker) -> None:
    labels = []
    for entity, text, _, _ in OTHER_KINDS:
        job = files.load(entity, text, mode="create")
        labels += [one["label"] for one in make.get(f"/imports/{job['hid']}/created")["items"]]
    assert labels == [label for _, _, label, _ in OTHER_KINDS]


# Pins today's answer for 0.9.25 (P-370).
def test_a_stale_row_names_the_record_its_key_finds_now_of_each_other_kind(
    files: Files, make: Maker
) -> None:
    reasons = []
    for entity, text, _, _ in OTHER_KINDS:
        # Each file leans on the records the files before it made: a site on its region.
        preview = files.preview(entity, text, mode="create")
        files.load(entity, text, mode="create")
        job = files.apply(preview)
        rows = make.get(f"/imports/{job['hid']}/rows")["items"]
        reasons += [
            (row["applied_outcome"], [one["message"] for one in row["applied_reasons"]])
            for row in rows
        ]
    assert reasons == [("stale", [said]) for *_, said in OTHER_KINDS]


# A circuit is called by its enterprise circuit ID, or else its name, in each place a
# person reads one (P-373 (5)): the refusals of a circuit group, and a replacement that
# would hand a circuit on, whose words named it by its name alone before 0.9.25.
def test_a_circuit_is_called_by_its_enterprise_circuit_id_or_else_its_name(
    client: TestClient, inventory: dict[str, str], files: Files
) -> None:
    desk = Desk(client, inventory)
    room = desk.layout()["room"]
    known = desk.circuit(
        "Site-2 internet",
        enterprise_circuit_id="EC-1001",
        a_location_hid=room["hid"],
        z_note="carrier network",
    )
    plain = desk.circuit("Site-2 backup", a_location_hid=room["hid"], z_note="carrier network")
    group = desk.post("/circuit-groups", {"name": "Internet access"})
    members = f"/circuit-groups/{group['hid']}/members"
    said = []
    for circuit in (known, plain):
        desk.post(members, {"circuit_hids": [circuit["hid"]]})
        said.append(errors(desk.post(members, {"circuit_hids": [circuit["hid"]]}, 409)))
    old, new = desk.item(hostname="site2-rtr-01"), desk.item(hostname="site2-rtr-02")
    desk.part(known, "devices", {"devices": [{"item_hid": old["hid"], "side": "a"}]})
    ahead = {"reason": "rma", "new_item_hid": new["hid"], "replaced_on": "2099-01-01"}
    refused = desk.post(
        f"/items/{old['hid']}/replace", {"row_version": old["row_version"], **ahead}, 422
    )
    header = "old_item,new_item,reason,replaced_on,back_in_service"
    text = f"{header}\n{old['hid']},{new['hid']},rma,2026-01-01,false\n"
    (row,) = files.preview("item_replacements", text)["rows"]
    for circuit in (known, plain):
        version = desk.again(circuit)["row_version"]
        desk.post(f"/circuits/{circuit['hid']}/retire", {"row_version": version}, 200)
        said.append(errors(desk.post(members, {"circuit_hids": [circuit["hid"]]}, 422)))
    assert said == [
        {"circuit_hids": "EC-1001 is in the group already, and is in it once"},
        {"circuit_hids": "Site-2 backup is in the group already, and is in it once"},
        {"circuit_hids": "EC-1001 is retired, and is added to no group"},
        {"circuit_hids": "Site-2 backup is retired, and is added to no group"},
    ]
    assert "site2-rtr-01 is on the circuit EC-1001, which goes to the new one" in refused["detail"]
    assert row["notes"][0].endswith("site2-rtr-01 stays on the circuit EC-1001"), row["notes"]


# The note on a row of a file that links its new record to a retired one names that
# record by its label (P-373 (5)), where it gave the first it had of a name, a label, a
# PID, a number and a title, or else its HID: so a model by its PID alone, a site by its
# name, an item with no name by its HID and a circuit by its name.
def test_a_link_to_a_retired_record_is_noted_by_its_label(
    client: TestClient, inventory: dict[str, str], files: Files, entry: dict[str, Any]
) -> None:
    desk = Desk(client, inventory)
    desk.post(f"/catalog-entries/{entry['hid']}/retire", {"row_version": 1}, 200)
    room = desk.layout()["room"]
    desk.contact("Kim Lee")
    gone = new_hid()
    files.load("items", f"hid,hostname,record_status\n{gone},site2-sw-old,retired\n")
    files.load(
        "sites", f"hid,name,region,record_status\n{new_hid()},Site-9,Americas > Central,retired\n"
    )
    circuit = desk.circuit(
        "Site-2 internet",
        enterprise_circuit_id="EC-1001",
        a_location_hid=room["hid"],
        z_note="carrier network",
    )
    desk.post(f"/circuits/{circuit['hid']}/retire", {"row_version": circuit["row_version"]}, 200)
    noted = []
    for entity, text in (
        ("items", "name,vendor,pid\nex-living,Example Networks,SW-48\n"),
        ("items", f"name,parent\nex-module,{gone}\n"),
        (
            "contact_assignments",
            "site,role,contact\nAmericas > Central > Site-9,technical,Kim Lee\n",
        ),
        (
            "circuit_contacts",
            f"circuit,side,role,contact\n{circuit['hid']},,account_manager,Kim Lee\n",
        ),
    ):
        (row,) = files.preview(entity, text)["rows"]
        assert row["outcome"] == "create", row
        noted += [said for said in row["notes"] if said.startswith("links to the retired")]
    assert noted == [
        "links to the retired catalog entry Example Networks SW-48",
        "links to the retired item site2-sw-old",
        "links to the retired site Americas > Central > Site-9",
        "links to the retired circuit EC-1001",
    ]


# Each row of a file that links a new item to a retired model names the model in its note.
# The vendor is read once in the session, and not again for each row: with a read for
# each, a preview of 3,000 such rows took a third longer.
def test_a_model_is_named_by_a_vendor_the_session_holds_without_reading_it_again(
    db: Session, entry: dict[str, Any]
) -> None:
    model = db.get_one(CatalogEntry, entry["hid"])
    # Held, as an import holds the vendor its rows name.
    vendor = db.get_one(Vendor, model.vendor_hid)
    read: list[str] = []

    def note(_connection: object, _cursor: object, statement: str, *_more: object) -> None:
        read.append(statement)

    event.listen(db.get_bind(), "before_cursor_execute", note)
    try:
        called = [labels.of_record(db, model) for _ in range(3)]
    finally:
        event.remove(db.get_bind(), "before_cursor_execute", note)
    assert (called, read) == ([f"{vendor.name} SW-48"] * 3, [])


# A row that makes its record with an HID no record has is refused where its key, or the
# identifier of its system, finds another record: the refusal names that record by its
# label (P-373 (5)), where it gave the row's own key, also where the identifier, and not
# the key, found the record.
def test_a_new_hid_names_the_record_found_in_its_place_by_its_label(
    files: Files, make: Maker, entry: dict[str, Any]
) -> None:
    found = _items(make, entry)
    _register(make, _system(make), found[1], "sw-02")
    said = []
    for text, system in (
        (f"hid,vendor,pid,serial_number\n{new_hid()},Example Networks,SW-48,SN-L1\n", None),
        (f"hid,asset_tag,hostname\n{new_hid()},AT-L4,site2-sw-04\n", None),
        (f"hid,external_id,hostname\n{new_hid()},ext-sw-02,site2-sw-09\n", SYSTEM),
    ):
        (row,) = files.preview("items", text, system=system)["rows"]
        said += [(one["field"], one["message"]) for one in row["reasons"]]
    leave = "give that, or leave the HID out"
    assert said == [
        ("hid", f"Core A has the HID {found[0]['hid']}: {leave}"),
        ("hid", f"AT-L4 has the HID {found[3]['hid']}: {leave}"),
        ("hid", f"site2-sw-02 has the HID {found[1]['hid']}: {leave}"),
    ]
