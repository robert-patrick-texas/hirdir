"""The box (P-341, P-349): which systems an item or a device group may be registered with,
where a system shows its box and why not, ticking and clearing it for one and for many,
and the lists filtered by what is registered (P-350)."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select, update
from sqlalchemy.orm import Session

from hirdir.db import dialect
from hirdir.db.models import ExternalSystem, Item
from hirdir.domain import boxes
from tests.api import test_cli
from tests.api.inventory import API, Maker, errors, previewed
from tests.api.test_files import Files, changes, counts, table

# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def system_of(make: Maker, name: str = "NetWatch", **more: Any) -> dict[str, Any]:
    return make.post(
        "/external-systems",
        {"name": name, "kind": "monitoring", "integration": "registered", **more},
    )


def hardware(db: Session, system: dict[str, Any]) -> dict[str, Any]:
    """Say that a system knows a thing by its hardware, and not by its node (P-332)."""
    of_it = ExternalSystem.hid == system["hid"]
    db.execute(update(ExternalSystem).where(of_it).values(identifies="hardware"))
    db.commit()
    return system


def tick(
    make: Maker, system: dict[str, Any], kind: str, record: dict[str, Any], expect: int = 201
) -> dict[str, Any]:
    """Tick the box of a system on an `item` or a `group` that it has never known."""
    body = {"system_hid": system["hid"], f"{kind}_hid": record["hid"], "status": "pending"}
    return make.post("/registrations", body, expect)


def change(
    make: Maker, registration: dict[str, Any], expect: int = 200, **fields: Any
) -> dict[str, Any]:
    path = f"/registrations/{registration['hid']}"
    return make.patch(path, {"row_version": make.get(path)["row_version"], **fields}, expect)


def held(make: Maker, record: dict[str, Any], kind: str = "items") -> dict[str, str]:
    """Return the status of each registration of a record, by the name of its system."""
    found = make.get(f"/{kind}/{record['hid']}")["registrations"]
    return {one["system"]["name"]: one["status"] for one in found}


# --- which systems a record may be registered with -----------------------------------


@pytest.mark.parametrize("integration", ["general", "linked"])
def test_a_record_is_registered_with_a_registered_system_alone(
    make: Maker, files: Files, integration: str
) -> None:
    wiki = system_of(make, "Team Wiki", integration=integration)
    switch = make.item(name="site2-sw-01")

    refused = errors(tick(make, wiki, "item", switch, 422))
    assert list(refused) == ["system_hid"]
    assert "integration" in refused["system_hid"]
    assert "registered" in refused["system_hid"]

    # A row of a file is refused as the request is, at its own column.
    preview = files.preview("registrations", "system,item\nTeam Wiki,site2-sw-01\n")
    assert preview["job"]["rejected"] == 1
    [why] = preview["rows"][0]["reasons"]
    assert why["field"] == "system"
    assert "integration" in why["message"]
    assert held(make, switch) == {}


def test_a_file_that_would_register_names_a_registered_system(make: Maker, files: Files) -> None:
    system_of(make, "Team Wiki", integration="general")
    make.item(name="site2-sw-01")

    for text, more in (
        ("external_id,name\nnode-1,site2-sw-01\n", {}),
        ("name,description\nsite2-sw-01,an access switch\n", {"complete": True}),
    ):
        refused = files.preview("items", text, 422, system="Team Wiki", **more)
        assert "integration" in errors(refused)["system"]

    # Any system may be the one a file was read from, where it registers nothing.
    preview = files.preview(
        "items", "external_id,name,description\n,site2-sw-01,a switch\n", system="Team Wiki"
    )
    assert counts(preview["job"]) == (0, 1, 0, 0)


def test_a_registration_begins_again_with_a_registered_system_alone(make: Maker) -> None:
    watch = system_of(make)
    switch = make.item(name="site2-sw-01")
    registration = tick(make, watch, "item", switch)
    change(make, registration, status="removed")
    make.patch(f"/external-systems/{watch['hid']}", {"row_version": 1, "integration": "general"})

    refused = errors(change(make, registration, 422, status="pending"))
    assert list(refused) == ["system_hid"]
    # What is not its status is put right as before.
    assert change(make, registration, external_id="node-7")["external_id"] == "node-7"


# --- where the box shows -------------------------------------------------------------


def test_the_box_is_on_what_is_a_device_of_its_own(make: Maker, db: Session) -> None:
    watch = system_of(make)
    cloud = hardware(db, system_of(make, "Cloud Dashboard"))
    names = ("alone", "in-stack", "in-one", "in-both", "in-members", "in-custom", "left")
    item = {name: make.item(name=name) for name in names}
    psu = make.item(name="psu-1", parent_item_hid=item["alone"]["hid"])
    group = {
        "stack": make.stack("core", [item["in-stack"]]),
        "one": make.group("fw-one", "cluster", [(item["in-one"], "member")]),
        "both": make.group(
            "fw-both",
            "cluster",
            [(item["in-both"], "member")],
            managed_as="members_and_cluster",
        ),
        "members": make.group(
            "fw-members", "cluster", [(item["in-members"], "member")], managed_as="members"
        ),
        "custom": make.group("gateways", "custom", [(item["in-custom"], "member")]),
    }
    other = make.item(name="stays")
    stack = make.stack("was", [other, item["left"]])
    member = next(one for one in make.members(stack) if one["item"]["hid"] == item["left"]["hid"])
    make.patch(
        f"/device-groups/{stack['hid']}/members/{member['hid']}",
        {"row_version": member["row_version"], "left_on": member["joined_on"]},
    )

    for name in ("alone", "in-both", "in-members", "in-custom", "left"):
        assert tick(make, watch, "item", item[name])["status"] == "pending", name
    for record, says in (
        (psu, "minor item"),
        (item["in-stack"], "core"),
        (item["in-one"], "fw-one"),
    ):
        refused = errors(tick(make, watch, "item", record, 422))
        assert list(refused) == ["item_hid"]
        assert says in refused["item_hid"]
    # A system that knows the hardware has its box on every item.
    for record in (*item.values(), psu):
        assert tick(make, cloud, "item", record)["status"] == "pending"

    # A group has one where it is a device, whatever the system knows a thing by.
    for system in (watch, cloud):
        for name in ("stack", "one", "both"):
            assert tick(make, system, "group", group[name])["status"] == "pending", name
        for name in ("members", "custom"):
            refused = errors(tick(make, system, "group", group[name], 422))
            assert list(refused) == ["group_hid"], name
            assert "members" in refused["group_hid"]


def test_why_there_is_no_box_is_told_for_many_in_two_statements(make: Maker, db: Session) -> None:
    retired = make.item(name="retired")
    make.post(f"/items/{retired['hid']}/retire", {"row_version": 1}, 200)
    alone = make.item(name="alone")
    psu = make.item(name="psu-1", parent_item_hid=alone["hid"])
    in_stacks = [make.item(name=f"member-{number}") for number in range(30)]
    stacks = [make.stack(f"stack-{number}", [one]) for number, one in enumerate(in_stacks)]
    found = list(db.scalars(select(Item)))
    sent: list[str] = []

    @event.listens_for(db.get_bind(), "before_cursor_execute")
    def seen(_conn: object, _cursor: object, statement: str, *_more: object) -> None:
        sent.append(statement)

    watch, cloud = (
        ExternalSystem(hid=name, name=name, identifies=identifies)
        for name, identifies in (("watch", "node"), ("cloud", "hardware"))
    )
    none = boxes.none_for(db, [watch, cloud], found)
    assert len(sent) <= 2, sent
    assert {hid: one.reason for hid, one in none["watch"].items()} == {
        retired["hid"]: "retired",
        psu["hid"]: "minor_item",
        **{one["hid"]: "member" for one in in_stacks},
    }
    first = none["watch"][in_stacks[0]["hid"]].group
    assert first is not None
    assert (first.hid, none["watch"][psu["hid"]].group) == (stacks[0]["hid"], None)
    assert {hid: one.reason for hid, one in none["cloud"].items()} == {retired["hid"]: "retired"}


def shown(make: Maker, kind: str, record: dict[str, Any]) -> dict[str, Any]:
    """Return whether each system shows its box on a record, and why not, by its name."""
    found = make.get(f"/{kind}/{record['hid']}/systems")["items"]
    return {
        one["system"]["name"]: True
        if one["box"]
        else one["no_box"] and (one["no_box"]["reason"], (one["no_box"]["group"] or {}).get("name"))
        for one in found
    }


def test_the_systems_of_a_record_say_whether_each_has_its_box(make: Maker, db: Session) -> None:
    watch = system_of(make)
    hardware(db, system_of(make, "Cloud Dashboard"))
    system_of(make, "Building Desk", integration="linked", shows_on=["items", "device_groups"])
    alone, member = make.item(name="alone"), make.item(name="member")
    psu = make.item(name="psu-1", parent_item_hid=alone["hid"])
    was = tick(make, watch, "item", member)
    stack, gateways = make.stack("core", [member]), make.group("gateways", "custom")

    # A linked system has no box, and nothing to say of it.
    assert shown(make, "items", alone) == {
        "NetWatch": True,
        "Cloud Dashboard": True,
        "Building Desk": None,
    }
    assert shown(make, "items", psu)["NetWatch"] == ("minor_item", None)
    assert shown(make, "items", psu)["Cloud Dashboard"] is True
    assert shown(make, "items", member)["NetWatch"] == ("member", "core")
    assert shown(make, "device-groups", stack)["NetWatch"] is True
    assert shown(make, "device-groups", gateways)["NetWatch"] == ("not_a_device", None)
    # What a refusal says is what the page says.
    [on_page] = [
        one["no_box"]
        for one in make.get(f"/items/{psu['hid']}/systems")["items"]
        if one["system"]["name"] == "NetWatch"
    ]
    assert errors(tick(make, watch, "item", psu, 422)) == {"item_hid": on_page["message"]}

    # A retired record has none, nor a record that a system retired since still knows.
    make.post(f"/items/{alone['hid']}/retire", {"row_version": 1}, 200)
    assert shown(make, "items", alone)["NetWatch"] == ("retired", None)
    assert was["status"] == "pending"
    now = make.get(f"/external-systems/{watch['hid']}")["row_version"]
    make.post(f"/external-systems/{watch['hid']}/retire", {"row_version": now}, 200)
    assert shown(make, "items", member)["NetWatch"] == ("retired", None)
    assert "NetWatch" not in shown(make, "items", psu)


def test_a_vendors_system_has_its_box_on_that_vendors_records_alone(make: Maker) -> None:
    cisco, juniper = make.vendor("Cisco"), make.vendor("Juniper")
    portal = system_of(make, "Maker Cloud", vendor_hid=cisco["hid"])
    ours = make.item(name="ours", catalog_entry_hid=make.entry(cisco)["hid"])
    theirs = make.item(name="theirs", catalog_entry_hid=make.entry(juniper, "EX4400")["hid"])
    plain = make.item(name="plain")
    member = make.item(name="member", catalog_entry_hid=ours["catalog_entry_hid"])
    stacks = [make.stack("stack-ours", [member]), make.stack("stack-theirs", [theirs])]

    # It is the rule of which systems show on a record at all.
    for kind, record, shows in (
        ("items", ours, True),
        ("items", plain, False),
        ("device-groups", stacks[0], True),
        ("device-groups", stacks[1], False),
    ):
        assert shown(make, kind, record) == ({"Maker Cloud": True} if shows else {})

    # It is held where a person registers one record, many items and many groups.
    for kind, record in (("item", plain), ("item", theirs), ("group", stacks[1])):
        refused = errors(tick(make, portal, kind, record, 422))
        assert list(refused) == [f"{kind}_hid"]
        assert "Cisco" in refused[f"{kind}_hid"]
    preview = bulk(make, hids=[ours["hid"], plain["hid"]], register_with=[portal["hid"]])
    assert counts(preview["job"]) == (0, 1, 0, 1)
    done = of_groups(make, stacks, register_with=[portal["hid"]])
    assert (labels(done["changed"]), labels(done["refused"])) == (["stack-ours"], ["stack-theirs"])
    assert "Cisco" in done["refused"][0]["detail"]


def test_a_record_that_is_no_longer_its_vendors_says_why_it_has_no_box(
    make: Maker, files: Files
) -> None:
    cisco = make.vendor("Cisco")
    portal = system_of(make, "Maker Cloud", vendor_hid=cisco["hid"])
    plain = make.item(name="plain")
    # A file of registrations is not held to it, and what is there is listed and cleared.
    files.load("registrations", "system,item\nMaker Cloud,plain\n")
    assert shown(make, "items", plain) == {"Maker Cloud": ("other_vendor", None)}
    [known] = make.get("/registrations")["items"]
    change(make, known, status="removed")
    assert "item_hid" in errors(change(make, known, 422, status="pending"))
    assert portal["vendor"] == "Cisco"


def test_a_registration_there_already_is_changed_and_cleared_where_no_box_shows(
    make: Maker,
) -> None:
    """A switch that joins a stack keeps its registration until a person clears it, and
    then its box is gone."""
    watch = system_of(make)
    switch = make.item(name="site2-sw-01")
    registration = tick(make, watch, "item", switch)
    make.stack("core", [switch])

    assert change(make, registration, status="registered")["status"] == "registered"
    assert change(make, registration, external_id="node-1")["external_id"] == "node-1"
    assert change(make, registration, status="removed")["status"] == "removed"
    refused = errors(change(make, registration, 422, status="pending"))
    assert list(refused) == ["item_hid"]
    assert "core" in refused["item_hid"]
    assert held(make, switch) == {"NetWatch": "removed"}

    gone = make.group("gone")
    ended = tick(make, watch, "group", gone)
    change(make, ended, status="removed")
    make.post(f"/device-groups/{gone['hid']}/retire", {"row_version": 1}, 200)
    refused = errors(change(make, ended, 422, status="pending"))
    assert "retired" in refused["group_hid"]


def test_a_file_of_registrations_and_a_report_are_not_held_to_the_box(
    make: Maker, files: Files
) -> None:
    watch = system_of(make)
    member, other = make.item(name="member-1"), make.item(name="member-2")
    make.stack("core", [member, other])

    files.load("registrations", "system,item,status\nNetWatch,member-1,pending\n")
    files.load("items", "external_id,name\nnode-2,member-2\n", system="NetWatch")

    assert held(make, member) == {"NetWatch": "pending"}
    assert held(make, other) == {"NetWatch": "registered"}
    assert make.get(f"/external-systems/{watch['hid']}")["registrations"] == 2


def test_an_ended_registration_with_a_system_lowered_since_loads_from_its_export(
    make: Maker, files: Files
) -> None:
    watch = system_of(make)
    switch = make.item(name="site2-sw-01")
    registration = tick(make, watch, "item", switch)
    change(make, registration, status="removed")
    make.patch(f"/external-systems/{watch['hid']}", {"row_version": 1, "integration": "general"})
    export = files.export("registrations")
    make.delete(f"/registrations/{registration['hid']}")

    again = export.replace(registration["hid"], "")
    preview = files.preview("registrations", again)
    assert counts(preview["job"]) == (1, 0, 0, 0)
    # One that has not ended is refused, as anywhere.
    live = files.preview("registrations", again.replace("removed", "pending"))
    assert live["job"]["rejected"] == 1


# --- ticked again --------------------------------------------------------------------


def test_ticked_again_it_is_the_same_registration_not_yet_confirmed(make: Maker) -> None:
    watch = system_of(make)
    switch = make.item(name="site2-sw-01")
    registration = tick(make, watch, "item", switch)
    change(
        make,
        registration,
        status="registered",
        external_id="node-1",
        confirmed_at="2026-11-02T15:00:00Z",
    )
    cleared = change(make, registration, status="removed")
    assert (cleared["external_id"], cleared["confirmed_at"]) == ("node-1", "2026-11-02T15:00:00Z")

    ticked = change(make, registration, status="pending")
    assert (ticked["hid"], ticked["status"], ticked["external_id"], ticked["confirmed_at"]) == (
        registration["hid"],
        "pending",
        "node-1",
        None,
    )
    [told, *_] = make.audit(record_type="registration", record_hid=registration["hid"])
    assert {entry["field"]: entry["new"] for entry in told["changes"]} == {
        "status": "pending",
        "confirmed_at": None,
    }


def test_ticked_again_it_gives_up_an_id_that_another_has_taken(make: Maker) -> None:
    watch = system_of(make)
    first, second = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    registration = tick(make, watch, "item", first)
    change(make, registration, external_id="node-1", status="registered")
    change(make, registration, status="removed")
    taken = tick(make, watch, "item", second)
    change(make, taken, external_id="node-1", status="registered")

    assert change(make, registration, status="pending")["external_id"] is None
    # Only a live one holds an ID: once the other has ended, the first keeps what it has.
    change(make, registration, status="removed", external_id="node-1")
    change(make, taken, status="removed")
    assert change(make, registration, status="pending")["external_id"] == "node-1"


@pytest.mark.parametrize("kind", ["item", "group"])
def test_an_id_that_another_is_registered_under_is_refused_to_a_person(
    make: Maker, files: Files, kind: str
) -> None:
    """Two live registrations under one ID would have the tool's next report rejected, of
    items and device groups alike: the refusal names the record that has it."""
    watch = system_of(make)
    has = make.item(name="site2-sw-01") if kind == "item" else make.group("core", "stack")
    body = {"system_hid": watch["hid"], f"{kind}_hid": has["hid"], "external_id": "node-1"}
    first = make.post("/registrations", body)
    other, third = make.item(name="site2-sw-02"), make.item(name="site2-sw-03")

    asked = {"system_hid": watch["hid"], "item_hid": other["hid"], "external_id": " node-1 "}
    refused = make.post("/registrations", asked, 409)
    what, name = ("item", "site2-sw-01") if kind == "item" else ("device group", "core")
    assert errors(refused) == {"external_id": f"another {what} has it in NetWatch, {name}"}
    assert refused["existing"] == {
        "record_type": what.replace(" ", "_"),
        "hid": has["hid"],
        "label": name,
    }
    registration = tick(make, watch, "item", other)
    assert list(errors(change(make, registration, 409, external_id="node-1"))) == ["external_id"]
    # Its own may be given again; one that has ended holds none; and one that ends takes any.
    assert change(make, first, external_id="node-1", status="registered")["status"] == "registered"
    change(make, registration, external_id="node-1", status="removed")
    again = change(make, registration, 409, status="pending", external_id="node-1")
    assert list(errors(again)) == ["external_id"]
    change(make, first, status="removed")
    assert change(make, registration, status="pending")["external_id"] == "node-1"
    # A file is not held to it: what it holds is loaded, and a report of it is told apart.
    row = "NetWatch,site2-sw-03,node-1"
    preview = files.preview("registrations", f"system,item,external_id\n{row}\n")
    assert preview["job"]["rejected"] == 0
    assert held(make, third) == {}


# --- many items ----------------------------------------------------------------------


def bulk(make: Maker, expect: int = 201, **body: Any) -> dict[str, Any]:
    answer = make.post("/items/bulk-update", body, expect)
    return previewed(make.client, make.headers, answer) if expect in (201, 202) else answer


def applied(make: Maker, preview: dict[str, Any], **params: Any) -> dict[str, Any]:
    return make.apply(f"/items/bulk-update/{preview['job']['hid']}/apply", **params)


def test_ticked_after_the_system_was_linked_it_takes_the_id_a_person_had_entered(
    make: Maker,
) -> None:
    """The ID of an item in a linked system passes to its registration, once the system
    registers: the system knows the item by it already."""
    desk = system_of(make, "Asset Desk", integration="linked", shows_on=["items"])
    one, two, three = (make.item(name=f"sw-{number}") for number in range(1, 4))
    for item, external_id in ((one, "AD-1"), (two, "AD-2")):
        body = {"system_hid": desk["hid"], "record_type": "item", "record_hid": item["hid"]}
        make.post("/external-ids", {**body, "external_id": external_id})
    path = f"/external-systems/{desk['hid']}"
    version = make.get(path)["row_version"]
    make.patch(path, {"row_version": version, "integration": "registered"})

    assert tick(make, desk, "item", one)["external_id"] == "AD-1"
    # Not where another item is registered under it by now, nor over one that is given.
    body = {"system_hid": desk["hid"], "item_hid": three["hid"], "external_id": "AD-2"}
    assert make.post("/registrations", body)["external_id"] == "AD-2"
    assert tick(make, desk, "item", two)["external_id"] is None


def test_a_bulk_edit_ticks_and_clears_the_box_for_many(make: Maker) -> None:
    watch, vault = system_of(make), system_of(make, "Config Vault")
    never, ended, known = (make.item(name=f"site2-sw-0{number}") for number in (1, 2, 3))
    registration = tick(make, watch, "item", ended)
    change(make, registration, status="removed")
    change(make, tick(make, watch, "item", known), status="registered")
    tick(make, vault, "item", known)

    preview = bulk(
        make, all_rows=True, register_with=[watch["hid"]], unregister_from=[vault["hid"]]
    )
    assert counts(preview["job"]) == (0, 3, 0, 0)
    assert [changes(row) for row in preview["rows"]] == [
        {"registrations": ([], ["NetWatch"])},
        {"registrations": ([], ["NetWatch"])},
        {"registrations": (["Config Vault", "NetWatch"], ["NetWatch"])},
    ]
    assert held(make, never) == {}

    assert applied(make, preview)["applied"] == 3
    assert held(make, never) == {"NetWatch": "pending"}
    assert held(make, ended) == {"NetWatch": "pending"}
    # One that is registered already stays as it is, and is not asked for again.
    assert held(make, known) == {"NetWatch": "registered", "Config Vault": "removed"}
    made = make.audit(record_type="registration", action="create", limit=1)
    assert made[0]["actor_name"] == "ivy"

    again = bulk(make, all_rows=True, register_with=[watch["hid"]])
    assert counts(again["job"]) == (0, 0, 3, 0)


def test_a_bulk_edit_rejects_each_row_where_no_box_shows(make: Maker) -> None:
    watch = system_of(make)
    alone, member = make.item(name="alone"), make.item(name="member")
    psu = make.item(name="psu", parent_item_hid=alone["hid"])
    make.stack("core", [member])

    preview = bulk(make, all_rows=True, register_with=[watch["hid"]], set={"comments": "asked"})
    assert counts(preview["job"]) == (0, 1, 0, 2)
    why = {row["record_hid"]: row["reasons"] for row in preview["rows"] if row["reasons"]}
    assert {hid: one[0]["field"] for hid, one in why.items()} == {
        member["hid"]: "register_with",
        psu["hid"]: "register_with",
    }
    assert "core" in why[member["hid"]][0]["message"]
    assert "NetWatch" in why[member["hid"]][0]["message"]

    applied(make, preview, skip_rejected=True)
    assert held(make, alone) == {"NetWatch": "pending"}
    assert held(make, member) == held(make, psu) == {}
    assert make.get(f"/items/{member['hid']}")["comments"] is None
    # Clearing it is never refused: a member may hold one from before it joined.
    assert counts(bulk(make, all_rows=True, unregister_from=[watch["hid"]])["job"]) == (0, 1, 2, 0)


def test_a_row_of_a_bulk_edit_is_stale_where_the_box_was_ticked_since(make: Maker) -> None:
    watch = system_of(make)
    switch = make.item(name="site2-sw-01")
    preview = bulk(make, hids=[switch["hid"]], register_with=[watch["hid"]])
    change(make, tick(make, watch, "item", switch), status="registered")

    job = applied(make, preview)
    assert (job["applied"], job["stale"]) == (0, 1)
    assert held(make, switch) == {"NetWatch": "registered"}


def test_a_bulk_edit_of_more_than_a_hundred_ticks_the_box_in_the_background(make: Maker) -> None:
    watch = system_of(make)
    for number in range(101):
        make.item(name=f"sw-{number:03d}")
    answer = make.post(
        "/items/bulk-update", {"all_rows": True, "register_with": [watch["hid"]]}, 202
    )
    preview = previewed(make.client, make.headers, answer)
    assert counts(preview["job"]) == (0, 101, 0, 0)
    assert applied(make, preview)["applied"] == 101
    assert make.get("/items", filter="registration.status:eq:pending", limit=1)["total"] == 101


def test_what_a_bulk_edit_may_not_ask_of_the_box_is_refused_at_once(make: Maker) -> None:
    watch = system_of(make)
    wiki = system_of(make, "Team Wiki", integration="general")
    gone = system_of(make, "Old Watch")
    make.post(f"/external-systems/{gone['hid']}/retire", {"row_version": 1}, 200)
    make.item(name="site2-sw-01")

    def refused(**body: Any) -> dict[str, str]:
        return errors(bulk(make, 422, all_rows=True, **body))

    nobody = "0193a1f4-0000-7000-8000-000000000000"
    for named in (nobody, wiki["hid"], gone["hid"]):
        assert list(refused(register_with=[named])) == ["register_with"], named
    assert list(refused(unregister_from=[nobody])) == ["unregister_from"]
    both = [watch["hid"]]
    assert list(refused(register_with=both, unregister_from=both)) == ["unregister_from"]
    assert "set" in refused()
    # They are asked for by those names, and are no columns of a file or of `set`.
    assert "set.register_with" in refused(set={"register_with": watch["hid"]})
    # What is registered with a system retired or lowered since is still cleared.
    for system in (wiki, gone):
        assert counts(bulk(make, all_rows=True, unregister_from=[system["hid"]])["job"]) == (
            0,
            0,
            1,
            0,
        )


def test_no_file_and_no_export_holds_what_a_bulk_edit_asks_of_the_box(
    make: Maker, files: Files
) -> None:
    make.item(name="site2-sw-01")
    preview = files.preview("items", "name,register_with\nsite2-sw-01,NetWatch\n", 422)
    assert "register_with" in str(preview)
    assert "register_with" not in table(files.export("items"))[0]
    files.refused_export("items", columns=["name", "register_with"])


# --- many device groups --------------------------------------------------------------


def of_groups(
    make: Maker, groups: list[dict[str, Any]], expect: int = 200, **body: Any
) -> dict[str, Any]:
    named = [{"hid": group["hid"]} for group in groups]
    return make.post("/device-groups/registrations", {"groups": named, **body}, expect)


def labels(found: list[dict[str, Any]]) -> list[str]:
    return [one["label"] for one in found]


def test_several_groups_are_registered_and_leave_in_one_request(make: Maker) -> None:
    watch, vault = system_of(make), system_of(make, "Config Vault")
    first, second = make.group("stack-1"), make.group("stack-2")
    change(make, tick(make, watch, "group", second), status="registered")
    tick(make, vault, "group", first)

    done = of_groups(make, [first, second, first], register_with=[watch["hid"]])
    assert (labels(done["changed"]), labels(done["already"])) == (["stack-1"], ["stack-2"])
    assert done["changed"][0]["systems"] == [watch["hid"]]
    assert (done["refused"], done["missing"]) == ([], [])
    assert held(make, second, "device-groups") == {"NetWatch": "registered"}

    done = of_groups(
        make, [first, second], register_with=[vault["hid"]], unregister_from=[watch["hid"]]
    )
    assert labels(done["changed"]) == ["stack-1", "stack-2"]
    assert held(make, first, "device-groups") == {
        "Config Vault": "pending",
        "NetWatch": "removed",
    }
    events = make.audit(record_type="registration", action="update")
    assert events[0]["request_id"] == events[1]["request_id"]
    # The first was registered with one of the two already: each says which it was asked of.
    assert [set(one["systems"]) for one in done["changed"]] == [
        {watch["hid"]},
        {vault["hid"], watch["hid"]},
    ]


def test_a_group_that_is_refused_leaves_the_others_as_they_went(make: Maker) -> None:
    watch, vault = system_of(make), system_of(make, "Config Vault")
    stack, gateways = make.group("stack-1"), make.group("gateways", "custom")
    gone = make.group("stack-gone")
    make.post(f"/device-groups/{gone['hid']}/retire", {"row_version": 1}, 200)
    nobody = {"hid": "0193a1f4-0000-7000-8000-000000000000"}

    tick(make, vault, "group", stack)

    done = of_groups(
        make,
        [stack, gateways, gone, nobody],
        register_with=[watch["hid"]],
        unregister_from=[vault["hid"]],
    )
    assert labels(done["changed"]) == ["stack-1"]
    assert held(make, stack, "device-groups") == {"NetWatch": "pending", "Config Vault": "removed"}
    assert done["missing"] == [nobody["hid"]]
    assert labels(done["refused"]) == ["gateways", "stack-gone"]
    assert "members" in done["refused"][0]["detail"]
    assert "retired" in done["refused"][1]["detail"]
    assert held(make, gateways, "device-groups") == {}

    # What a group holds is cleared wherever it is, as on its own page.
    done = of_groups(make, [stack, gateways, gone], unregister_from=[watch["hid"]])
    assert labels(done["changed"]) == ["stack-1"]
    assert labels(done["already"]) == ["gateways", "stack-gone"]


def test_what_is_asked_of_groups_is_checked_and_needs_the_inventory_role(
    make: Maker, client: TestClient, viewer: dict[str, str]
) -> None:
    wiki = system_of(make, "Team Wiki", integration="linked")
    watch = system_of(make)
    stack = make.group("stack-1")
    assert "register_with" in errors(of_groups(make, [stack], 422, register_with=[wiki["hid"]]))
    both = [watch["hid"]]
    refused = of_groups(make, [stack], 422, register_with=both, unregister_from=both)
    assert "unregister_from" in errors(refused)
    assert "register_with" in errors(of_groups(make, [stack], 422))
    of_groups(make, [], 422, register_with=both)
    body = {"groups": [{"hid": stack["hid"]}], "register_with": both}
    path = f"{API}/device-groups/registrations"
    assert client.post(path, json=body, headers=viewer).status_code == 403
    assert client.post(path, json=body).status_code == 401


# --- what is changed while a request waits ------------------------------------------


@pytest.mark.parametrize("meanwhile", [{"integration": "linked"}, {"record_status": "retired"}])
@pytest.mark.parametrize("door", ["many groups", "one record", "ticked again"])
def test_a_system_that_is_lowered_or_retired_meanwhile_takes_nothing(
    make: Maker, db: Session, monkeypatch, door: str, meanwhile: dict[str, str]
) -> None:
    watch = system_of(make)
    stack = make.stack("site2-sw-core", [make.item(hostname="site2-sw-01")])
    if door == "ticked again":
        ended = change(make, tick(make, watch, "group", stack), status="removed")
    takes_place = dialect.hold_other_writers
    waiting = [db]

    def another_is_first(session: Any) -> None:
        """Let the change of somebody else be stored as the request asks for the place."""
        if waiting:
            other = waiting.pop()
            of_it = ExternalSystem.hid == watch["hid"]
            other.execute(update(ExternalSystem).where(of_it).values(**meanwhile))
            other.commit()
        takes_place(session)

    monkeypatch.setattr(dialect, "hold_other_writers", another_is_first)

    if door == "many groups":
        of_groups(make, [stack], 422, register_with=[watch["hid"]])
    elif door == "one record":
        tick(make, watch, "group", stack, 422)
    else:
        change(make, ended, 422, status="pending")

    assert waiting == []
    assert held(make, stack, "device-groups") in ({}, {"NetWatch": "removed"})


def test_a_bulk_edit_is_applied_to_the_systems_as_they_stand_then(make: Maker) -> None:
    watch, item = system_of(make), make.item(hostname="site2-sw-01")
    preview = bulk(make, hids=[item["hid"]], register_with=[watch["hid"]])
    make.patch(f"/external-systems/{watch['hid']}", {"row_version": 1, "integration": "linked"})

    job = applied(make, preview)

    assert (job["applied"], held(make, item)) == (0, {})


def test_a_waiting_file_of_a_system_that_is_general_by_now_registers_nothing(
    make: Maker, files: Files
) -> None:
    # As one that waits at the upgrade to 0.9.20, from a system with no registration yet.
    watch, item = system_of(make), make.item(hostname="site2-sw-01")
    text = "external_id,hostname\nnode-1,site2-sw-01\n"
    preview = files.preview("items", text, system="NetWatch")
    lowered = make.patch(
        f"/external-systems/{watch['hid']}", {"row_version": 1, "integration": "general"}
    )

    job = files.apply(preview)

    [row] = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert (job["applied"], row["applied_outcome"]) == (0, "rejected")
    assert "set its integration to registered first" in row["applied_reasons"][0]["message"]
    make.patch(
        f"/external-systems/{watch['hid']}",
        {"row_version": lowered["row_version"], "integration": "registered"},
    )
    files.load("items", text, system="NetWatch")
    assert held(make, item) == {"NetWatch": "registered"}


# --- the filters (P-350) -------------------------------------------------------------


@pytest.mark.parametrize("kind", ["items", "device-groups"])
def test_a_system_and_a_status_in_one_and_are_about_one_registration(
    make: Maker, kind: str
) -> None:
    watch, vault = system_of(make), system_of(make, "Config Vault")
    is_item = kind == "items"
    of = "item" if is_item else "group"
    one, two, three, four = (
        make.item(name=f"sw-{number}") if is_item else make.group(f"sw-{number}")
        for number in range(1, 5)
    )
    # The first is pending with NetWatch; the second with the other; the third's has ended.
    tick(make, watch, of, one)
    change(make, tick(make, watch, of, two), status="registered")
    tick(make, vault, of, two)
    change(make, tick(make, watch, of, three), status="removed")
    assert four

    def found(filter_: str) -> list[str]:
        page = make.get(f"/{kind}", filter=filter_, sort="name")
        return [row["name"] for row in page["items"]]

    assert found("registration.status:eq:pending") == ["sw-1", "sw-2"]
    with_watch = "registration.system:eq:NetWatch "
    assert found(with_watch + "registration.status:eq:pending") == ["sw-1"]
    assert found(with_watch + "name:prefix:sw registration.status:eq:registered") == ["sw-2"]
    assert found(with_watch + "registration.status:in:pending,registered") == ["sw-1", "sw-2"]
    assert found(with_watch + "registration.status:ne:pending") == ["sw-2", "sw-3"]
    # One that ended does not count, unless a status is named.
    assert found(with_watch) == ["sw-1", "sw-2"]
    assert found("registration.system:empty:true") == ["sw-3", "sw-4"]
    assert found("registration.status:eq:removed") == ["sw-3"]
    assert found(with_watch + "registration.status:eq:removed") == ["sw-3"]
    assert found("registration.status:empty:true") == ["sw-4"]
    # Each by itself, they are two questions, and so are the parts of an OR.
    either = (
        '{"or": [{"field": "registration.system", "op": "eq", "value": "Config Vault"},'
        ' {"field": "registration.status", "op": "eq", "value": "removed"}]}'
    )
    assert found(either) == ["sw-2", "sw-3"]
    # An AND within the AND is part of it, as a view's filter is with the grid's.
    nested = (
        '{"and": [{"field": "registration.system", "op": "eq", "value": "NetWatch"},'
        ' {"and": [{"field": "registration.status", "op": "eq", "value": "pending"}]}]}'
    )
    assert found(nested) == ["sw-1"]
    # Each system named is a registration of its own, with the status named.
    both = with_watch + "registration.system:eq:Config Vault"
    assert found(both) == ["sw-2"]
    assert found(both + " registration.status:in:pending,registered") == ["sw-2"]
    # The list is sorted by the first status of each that has not ended: the second is
    # pending with one and registered with the other, and the last two have none.
    by_status = make.get(f"/{kind}", sort="-registration.status,name")["items"]
    assert [row["name"] for row in by_status][:2] == ["sw-1", "sw-2"]
    assert found(both + " registration.status:eq:pending") == []
    # Two that each ask for none ask it of every registration, as each does by itself.
    neither = "registration.system:ne:Config Vault registration.status:ne:removed"
    assert found(neither) == ["sw-1", "sw-4"]


def test_a_member_is_found_by_the_status_its_stack_is_registered_with(make: Maker) -> None:
    watch = system_of(make)
    member = make.item(name="member-1")
    tick(make, watch, "group", make.stack("core", [member]))
    asked = "registration.system:eq:NetWatch registration.status:eq:pending"
    assert make.found(filter=asked) == ["member-1"]


# --- the command line ----------------------------------------------------------------


def test_items_set_registers_and_unregisters(run, make: Maker) -> None:
    system_of(make)
    system_of(make, "Config Vault")
    one, two = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")

    run("items", "set", "site2-sw-01", "--register", "NetWatch", "--register", "Config Vault")
    assert held(make, one) == {"NetWatch": "pending", "Config Vault": "pending"}

    many = ("--filter", "name:prefix:site2-sw-", "--register", "netwatch")
    shown = run("items", "set", *many, "--unregister", "Config Vault").stdout
    assert "registrations" in shown
    assert held(make, two) == {}
    run("items", "set", *many, "--unregister", "Config Vault", "--apply")
    assert held(make, one) == {"NetWatch": "pending", "Config Vault": "removed"}
    assert held(make, two) == {"NetWatch": "pending"}

    refused = run("items", "set", "site2-sw-01", "--register", "Nobody", expect=4)
    assert "Nobody" in refused.output
