"""Contacts, their assignments to places, what a place has in force, the people of an
owner, and the item that is with an owner outside the team."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker, errors
from tests.api.test_files import Files

NOBODY = "01900000-0000-7000-8000-000000000000"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _names(found: dict[str, Any], role: str) -> list[str]:
    return [one["name"] for one in found["by_role"][role]["contacts"]]


def test_a_contact_is_one_record_with_an_email_address_of_its_own(make: Maker) -> None:
    make.tag("on-call")
    dana = make.contact("Dana Whitfield", phone="+1 555 0100", tags=["on-call"])

    assert (dana["email"], dana["uses"], dana["tags"]) == (
        "dana.whitfield@example.net",
        0,
        ["on-call"],
    )
    taken = {"name": "Another Dana", "email": "DANA.Whitfield@example.net"}
    assert "email" in errors(make.post("/contacts", taken, 409))
    assert "email" in errors(make.post("/contacts", {"name": "X", "email": "not an address"}, 422))
    assert "name" in errors(make.post("/contacts", {"name": " "}, 422))
    # Two people may share a name, and a shared mailbox has no person at all.
    make.post("/contacts", {"name": "Dana Whitfield"})
    desk = make.post("/contacts", {"name": "Network Operations Desk", "email": "noc@example.net"})
    assert make.get("/contacts", filter="name:eq:dana whitfield")["total"] == 2
    assert make.get("/contacts", filter="tags:has:on-call")["total"] == 1
    changed = make.patch(
        f"/contacts/{desk['hid']}", {"row_version": desk["row_version"], "email": None}
    )
    assert changed["email"] is None
    retired = make.post(
        f"/contacts/{desk['hid']}/retire", {"row_version": changed["row_version"]}, 200
    )
    assert retired["record_status"] == "retired"
    assert make.get("/contacts")["total"] == 2


def test_a_contact_is_assigned_to_one_place_in_a_role(make: Maker) -> None:
    places = make.layout()
    dana, robin = make.contact("Dana Whitfield"), make.contact("Robin Achterberg")
    region = {"region_hid": places["americas"]["hid"]}

    first = make.assign(dana, "technical", **region)
    second = make.assign(robin, "Technical", **region)
    assert (first["priority"], second["priority"], second["role"]) == (1, 2, "technical")
    assert first["place"] == {
        "hid": places["americas"]["hid"],
        "name": "Americas",
        "path": "Americas",
        "level": "region",
    }
    assert first["contact"]["name"] == "Dana Whitfield"
    assert "contact_hid" in errors(make.assign(dana, "technical", 409, **region))
    assert "role" in errors(make.assign(dana, "gardening", 422, **region))
    both = {**region, "site_hid": places["site"]["hid"]}
    assert set(errors(make.assign(dana, "shipping", 422, **both))) == {"region_hid", "site_hid"}
    assert len(errors(make.assign(dana, "shipping", 422))) == 3
    assert "contact_hid" in errors(make.assign(None, "shipping", 422, **region))
    # A place that is not there is refused at its field, as a contact is (P-403).
    for level in ("region", "site", "location"):
        refused = make.assign(dana, "shipping", 422, **{f"{level}_hid": NOBODY})
        assert errors(refused) == {f"{level}_hid": f"no {level} {NOBODY}"}
    # It stays with its place, and its role, priority and contact may change.
    refused = make.patch(
        f"/contact-assignments/{first['hid']}",
        {"row_version": first["row_version"], "contact_hid": robin["hid"]},
        409,
    )
    assert "contact_hid" in errors(refused)
    moved = make.patch(
        f"/contact-assignments/{second['hid']}",
        {"row_version": second["row_version"], "role": "escalation", "priority": 1},
    )
    assert (moved["role"], moved["priority"]) == ("escalation", 1)
    nowhere = {"row_version": moved["row_version"], "priority": None}
    refused = make.patch(f"/contact-assignments/{second['hid']}", nowhere, 422)
    assert set(errors(refused)) == {"priority"}
    listed = make.get("/contact-assignments", filter=f"region_hid:eq:{places['americas']['hid']}")
    assert [(one["role"], one["contact"]["name"]) for one in listed["items"]] == [
        ("escalation", "Robin Achterberg"),
        ("technical", "Dana Whitfield"),
    ]
    assert make.get(f"/contacts/{dana['hid']}")["uses"] == 1
    # Removed outright, and the audit event of the removal holds what it was.
    make.delete(f"/contact-assignments/{first['hid']}")
    assert make.get(f"/contact-assignments/{first['hid']}", 404)["status"] == 404
    (event,) = make.audit(record_type="contact_assignment", action="delete")
    assert {change["field"]: change["old"] for change in event["changes"]} == {
        "contact_hid": dana["hid"],
        "region_hid": places["americas"]["hid"],
        "role": "technical",
        "priority": 1,
    }
    # A retired contact is given no further assignment.
    make.post(f"/contacts/{dana['hid']}/retire", {"row_version": dana["row_version"]}, 200)
    assert "contact_hid" in errors(make.assign(dana, "technical", 422, **region))


def test_the_first_level_that_has_any_supplies_all_of_them(make: Maker) -> None:
    places = make.layout()
    dana, robin, lee, sam = (
        make.contact(name)
        for name in ("Dana Whitfield", "Robin Achterberg", "Lee Marchetti", "Sam Okafor")
    )
    make.assign(robin, "technical", region_hid=places["americas"]["hid"], priority=2)
    make.assign(dana, "technical", region_hid=places["americas"]["hid"], priority=1)
    make.assign(sam, "shipping", site_hid=places["site"]["hid"])

    room = make.in_force(places["room"])
    assert (room["level"], room["path"]) == (
        "location",
        "Americas > Central > Site-2 > Building 1 > Room 102",
    )
    assert _names(room, "technical") == ["Dana Whitfield", "Robin Achterberg"]
    assert room["by_role"]["technical"]["source"] == "region"
    assert room["by_role"]["shipping"]["source_path"] == "Americas > Central > Site-2"
    assert [one["role"] for one in room["contacts"]] == [
        "shipping",
        "technical",
        "federal",
        "operational",
        "escalation",
    ]
    # The building's own technician is the one for the building and what is in it, alone.
    make.assign(lee, "technical", location_hid=places["building"]["hid"])
    room = make.in_force(places["room"])
    assert _names(room, "technical") == ["Lee Marchetti"]
    assert (room["by_role"]["technical"]["source"], room["by_role"]["technical"]["stopped"]) == (
        "location",
        False,
    )
    building = make.in_force(places["building"])
    assert building["by_role"]["technical"]["source"] == "own"
    # The site and the region answer in the same way.
    site = make.in_force(places["site"], "sites")
    assert (site["level"], _names(site, "technical"), site["by_role"]["shipping"]["source"]) == (
        "site",
        ["Dana Whitfield", "Robin Achterberg"],
        "own",
    )
    central = make.in_force(places["central"], "regions")
    assert (
        central["by_role"]["technical"]["source"],
        central["by_role"]["shipping"]["source"],
    ) == (
        "region",
        "none",
    )


def test_a_place_may_say_that_it_has_nobody_and_stop_the_search(make: Maker) -> None:
    places = make.layout()
    sam = make.contact("Sam Okafor")
    make.assign(sam, "shipping", region_hid=places["americas"]["hid"])
    site = {"site_hid": places["site"]["hid"]}

    stop = make.assign(None, "shipping", stop_inheritance=True, **site)
    assert (stop["contact"], stop["stop_inheritance"]) == (None, True)
    room = make.in_force(places["room"])["by_role"]["shipping"]
    assert (room["contacts"], room["source"], room["stopped"]) == ([], "site", True)
    assert make.in_force(places["central"], "regions")["by_role"]["shipping"]["stopped"] is False
    # It stands alone for its place and role.
    assert "contact_hid" in errors(make.assign(sam, "shipping", 409, **site))
    assert "stop_inheritance" in errors(
        make.assign(None, "shipping", 409, stop_inheritance=True, **site)
    )
    assert "stop_inheritance" in errors(
        make.assign(sam, "technical", 422, stop_inheritance=True, **site)
    )
    region = {"region_hid": places["americas"]["hid"]}
    assert "stop_inheritance" in errors(
        make.assign(None, "shipping", 409, stop_inheritance=True, **region)
    )
    make.delete(f"/contact-assignments/{stop['hid']}")
    assert [
        one["name"] for one in make.in_force(places["room"])["by_role"]["shipping"]["contacts"]
    ] == ["Sam Okafor"]


def test_a_shipping_address_is_taken_whole_and_instructions_by_themselves(make: Maker) -> None:
    americas = make.region("Americas", ship_instructions="Call the desk a day ahead")
    central = make.region("Central", americas, ship_address1="1 Depot Road", ship_city="Riverton")
    site = make.site("Site-2", central, address1="100 Example Way", city="Springfield")
    building = make.location("Building 1", site)
    room = make.location("Room 102", parent=building)

    found = make.in_force(room)
    # The street address of the site is not a shipping address: the depot of the region is.
    assert found["ship_address"] == {
        "value": {
            "address1": "1 Depot Road",
            "address2": None,
            "city": "Riverton",
            "state": None,
            "postal_code": None,
            "country": None,
            # A blank country of an address is read as the United States (P-321).
            "country_name": "United States",
            "state_name": None,
        },
        "same_as_address": False,
        "source": "region",
        "source_hid": central["hid"],
        "source_path": "Americas > Central",
        "overrides_hid": None,
        "overrides_path": None,
    }
    assert found["ship_instructions"] == {
        "value": "Call the desk a day ahead",
        "source": "region",
        "source_hid": americas["hid"],
        "source_path": "Americas",
        "overrides_hid": None,
        "overrides_path": None,
    }
    # One line of an address on the building makes the building's address the whole of it.
    make.patch(
        f"/locations/{building['hid']}",
        {
            "row_version": building["row_version"],
            "ship_address2": "Dock B",
            "ship_instructions": "Ring twice",
        },
    )
    found = make.in_force(room)
    assert (
        found["ship_address"]["value"]["address1"],
        found["ship_address"]["value"]["address2"],
    ) == (
        None,
        "Dock B",
    )
    assert (found["ship_address"]["source"], found["ship_instructions"]["value"]) == (
        "location",
        "Ring twice",
    )
    nothing = make.in_force(make.region("EMEA"), "regions")
    assert nothing["ship_address"] == {
        "value": None,
        "same_as_address": False,
        "source": "none",
        "source_hid": None,
        "source_path": None,
        "overrides_hid": None,
        "overrides_path": None,
    }


def test_a_shipping_address_is_set_once_and_nothing_is_typed_twice(
    make: Maker, files: Files
) -> None:
    """A region has the shipping address of the sites that share it; one site ticks a
    box because its deliveries go to its own door; one has another destination typed
    in, and is seen to override the region's."""
    metro = make.region(
        "Metro Area", ship_address1="1 Depot Road", ship_city="Riverton", ship_instructions="Call"
    )
    shared = [
        make.site(name, metro, address1=f"{number} Example Way")
        for number, name in (
            (10, "Data Hall"),
            (20, "Research Park"),
        )
    ]
    door = make.site(
        "Operations North", metro, address1="30 Sample Street", city="Northfield",
        ship_same_as_address=True,
    )  # fmt: skip
    other = make.site(
        "Annex",
        metro,
        address1="40 Example Way",
        ship_address1="99 Other Road",
        ship_city="Elsewhere",
    )
    room = make.location("Room 1", door)

    for site in shared:
        found = make.in_force(site, "sites")["ship_address"]
        assert (found["value"]["address1"], found["source"], found["source_path"]) == (
            "1 Depot Road",
            "region",
            "Metro Area",
        )
        assert (found["same_as_address"], found["overrides_path"]) == (False, None)
    # The site that ticked the box: its street address, whole, and the region's overridden.
    found = make.in_force(door, "sites")["ship_address"]
    assert found["value"] == {
        "address1": "30 Sample Street",
        "address2": None,
        "city": "Northfield",
        "state": None,
        "postal_code": None,
        "country": None,
        "country_name": "United States",
        "state_name": None,
    }
    assert (found["same_as_address"], found["source"]) == (True, "own")
    assert (found["overrides_hid"], found["overrides_path"]) == (metro["hid"], "Metro Area")
    # A room of it has it from the site, and the instructions still from the region.
    inside = make.in_force(room)
    assert (inside["ship_address"]["value"]["city"], inside["ship_address"]["source"]) == (
        "Northfield",
        "site",
    )
    assert inside["ship_address"]["same_as_address"] is True
    assert (inside["ship_instructions"]["value"], inside["ship_instructions"]["source"]) == (
        "Call",
        "region",
    )
    # The one with another destination overrides the region's, and says so.
    found = make.in_force(other, "sites")["ship_address"]
    assert (found["value"]["address1"], found["source"], found["overrides_path"]) == (
        "99 Other Road",
        "own",
        "Metro Area",
    )
    # Nothing is copied: the street address is changed, and deliveries go to the new one.
    make.patch(f"/sites/{door['hid']}", {"row_version": door["row_version"], "city": "Southfield"})
    assert make.in_force(room)["ship_address"]["value"]["city"] == "Southfield"

    # The box and a shipping address of its own say two things, and the box needs an
    # address for deliveries to go to.
    both = {"row_version": other["row_version"], "ship_same_as_address": True}
    refused = make.patch(f"/sites/{other['hid']}", both, 422)
    assert set(errors(refused)) == {"ship_address1", "ship_city"}
    bare = {"name": "Kiosk", "region_hid": metro["hid"], "ship_same_as_address": True}
    assert "ship_same_as_address" in errors(make.post("/sites", bare, 422))
    emptied = {"row_version": door["row_version"] + 1, "address1": None, "city": None}
    assert "ship_same_as_address" in errors(make.patch(f"/sites/{door['hid']}", emptied, 422))
    # A role is marked in the same way where a level overrides the one above it.
    dana, lee = make.contact("Dana Whitfield"), make.contact("Lee Marchetti")
    make.assign(dana, "shipping", region_hid=metro["hid"])
    make.assign(lee, "shipping", site_hid=door["hid"])
    role = make.in_force(room)["by_role"]["shipping"]
    assert (role["source"], role["overrides_path"]) == ("site", "Metro Area")
    assert make.in_force(shared[0], "sites")["by_role"]["shipping"]["overrides_path"] is None
    # The box travels in a file, and is found by a filter.
    again = files.preview("sites", files.export("sites", own_values=True))
    assert again["job"]["unchanged"] == again["job"]["row_count"] == 4
    assert make.get("/sites", filter="ship_same_as_address:eq:true")["total"] == 1
    cleared = files.load(
        "sites", "name,region,ship_same_as_address\nOperations North,Metro Area,false\n"
    )
    assert cleared["updated"] == 1
    assert make.in_force(door, "sites")["ship_address"]["source"] == "region"


def test_an_owner_has_one_primary_among_its_people(make: Maker) -> None:
    make.tag("vendor-managed")
    owner = make.owner(tags=["vendor-managed"])
    dana, robin, lee = (
        make.contact(name) for name in ("Dana Whitfield", "Robin Achterberg", "Lee Marchetti")
    )
    path = f"/owners/{owner['hid']}/members"
    assert (owner["members"], owner["tags"]) == ([], ["vendor-managed"])

    assert "role" in errors(make.post(path, {"contact_hid": dana["hid"], "role": "alternate"}, 422))
    first = make.post(path, {"contact_hid": dana["hid"]})
    second = make.post(path, {"contact_hid": robin["hid"]})
    third = make.post(path, {"contact_hid": lee["hid"]})
    assert [(one["role"], one["priority"]) for one in (first, second, third)] == [
        ("primary", 1),
        ("alternate", 1),
        ("alternate", 2),
    ]
    assert "contact_hid" in errors(make.post(path, {"contact_hid": dana["hid"]}, 409))
    # Marking another makes the one that had it an alternate, in the same change.
    promoted = make.patch(
        f"{path}/{third['hid']}", {"row_version": third["row_version"], "role": "primary"}
    )
    assert promoted["role"] == "primary"
    people = make.get(f"/owners/{owner['hid']}")["members"]
    assert [(one["contact"]["name"], one["role"]) for one in people] == [
        ("Lee Marchetti", "primary"),
        ("Dana Whitfield", "alternate"),
        ("Robin Achterberg", "alternate"),
    ]
    assert make.get(path)["items"] == people
    # There is exactly one: it is not made an alternate, nor removed while others remain.
    refused = make.patch(
        f"{path}/{third['hid']}", {"row_version": promoted["row_version"], "role": "alternate"}, 422
    )
    assert "role" in errors(refused)
    nowhere = {"row_version": promoted["row_version"], "priority": None}
    assert set(errors(make.patch(f"{path}/{third['hid']}", nowhere, 422))) == {"priority"}
    assert (
        make.client.delete(f"/api/v1{path}/{third['hid']}", headers=make.headers).status_code == 409
    )
    make.delete(f"{path}/{second['hid']}")
    make.delete(f"{path}/{first['hid']}")
    make.delete(f"{path}/{third['hid']}")
    assert make.get(path)["items"] == []
    removed = make.audit(record_type="owner_member", action="delete")
    assert len(removed) == 3
    assert removed[0]["changes"][2] == {
        "field": "role",
        "old": "primary",
        "new": None,
    }
    assert make.get("/owners", filter="tags:has:vendor-managed")["total"] == 1


def test_what_is_with_an_owner_outside_the_team_is_marked_and_the_owner_says_why(
    make: Maker, files: Files
) -> None:
    team = make.owner()
    reason = "Runs the plant rooms"
    assert "exception_reason" in errors(
        make.post("/owners", {"label": "Facilities", "is_external": True}, 422)
    )
    outside = make.owner("Facilities", is_external=True, exception_reason=reason)

    # The reason is the owner's. The item is marked by having that owner, and is asked
    # for nothing of its own.
    item = make.item(hostname="bms-sw-01", owner_hid=outside["hid"])
    assert (item["owner_exception"], item["owner_exception_reason"]) == (True, reason)
    assert item["owner"] == {"hid": outside["hid"], "label": "Facilities", "is_external": True}
    assert "owner_exception_reason" in errors(
        make.post("/items", {"hostname": "x", "owner_exception_reason": "Mine"}, 422)
    )
    # A minor item of it is marked too, by the owner in force, and so is a group.
    supply = make.item(name="PS-A", parent_item_hid=item["hid"])
    assert (supply["owner_exception"], supply["owner_exception_reason"]) == (True, reason)
    stack = make.group("bms-stack", owner_hid=outside["hid"])
    assert (stack["owner_exception"], stack["owner_exception_reason"]) == (True, reason)
    plain = make.group("core-stack", owner_hid=team["hid"])
    assert (plain["owner_exception"], plain["owner_exception_reason"]) == (False, None)
    assert make.get("/items", filter="owner_exception:eq:true")["total"] == 2
    assert make.get("/items", filter="owner_exception_reason:contains:plant")["total"] == 2
    names = make.get("/device-groups", filter="owner_exception:eq:true")["items"]
    assert [group["name"] for group in names] == ["bms-stack"]

    # The reason is changed in one place, and everything the owner has shows it.
    outside = make.patch(
        f"/owners/{outside['hid']}",
        {"row_version": outside["row_version"], "exception_reason": "Runs the plant"},
    )
    assert make.get(f"/items/{supply['hid']}")["owner_exception_reason"] == "Runs the plant"
    # An export writes the mark and the reason, and an import passes them over.
    exported = files.export("items", columns=["hostname", "owner", "owner_exception_reason"])
    assert "bms-sw-01,Facilities,Runs the plant" in exported
    again = files.preview("items", exported)
    assert (again["job"]["unchanged"], again["job"]["rejected"]) == (2, 0)
    # The owner is taken into the team: nothing it has is an exception any more, and
    # no item was written to.
    make.patch(
        f"/owners/{outside['hid']}", {"row_version": outside["row_version"], "is_external": False}
    )
    now = make.get(f"/items/{item['hid']}")
    assert (now["owner_exception"], now["owner_exception_reason"]) == (False, None)
    assert now["row_version"] == item["row_version"]
    assert make.get("/items", filter="owner_exception:eq:true")["total"] == 0
    # Given back to the team's own owner, as any item is given an owner.
    back = make.patch(
        f"/items/{item['hid']}", {"row_version": now["row_version"], "owner_hid": team["hid"]}
    )
    assert back["owner_exception"] is False


def test_people_travel_in_files(make: Maker, files: Files) -> None:
    places = make.layout()
    make.owner()
    outside = make.owner("Facilities", is_external=True, exception_reason="Runs the plant rooms")
    files.load(
        "contacts",
        "name,email,phone\nDana Whitfield,dana.whitfield@example.net,+1 555 0100\n"
        "Sam Okafor,,\nNetwork Operations Desk,noc@example.net,\n",
    )
    files.load(
        "contact_assignments",
        "region,site,location,role,contact,stop_inheritance\n"
        "Americas,,,technical,dana.whitfield@example.net,\n"
        ",Americas > Central > Site-2,,shipping,Sam Okafor,\n"
        ",,Americas > Central > Site-2 > Building 1,federal,,true\n",
    )
    files.load(
        "owner_members",
        "owner,contact,role\nNetwork Engineering,dana.whitfield@example.net,primary\n"
        "Network Engineering,noc@example.net,alternate\n",
    )
    room = make.in_force(places["room"])
    assert (_names(room, "technical"), _names(room, "shipping")) == (
        ["Dana Whitfield"],
        ["Sam Okafor"],
    )
    assert room["by_role"]["federal"]["stopped"] is True
    owner = make.get("/owners", filter="label:eq:Network Engineering")["items"][0]
    assert [one["contact"]["email"] for one in owner["members"]] == [
        "dana.whitfield@example.net",
        "noc@example.net",
    ]
    # Loaded again, every row finds its record as it is.
    for entity in ("contacts", "contact_assignments", "owners", "owner_members"):
        again = files.preview(entity, files.export(entity, own_values=True))
        assert again["job"]["unchanged"] == again["job"]["row_count"], (entity, again["rows"])
    # A row is matched by its email address: one that nobody has yet is a new contact,
    # also where somebody of that name is there. A row with none is matched by name.
    renamed = files.preview("contacts", "name,email\nD. Whitfield,dana.whitfield@example.net\n")
    assert renamed["rows"][0]["outcome"] == "update"
    by_name = files.preview("contacts", "name,phone\nSam Okafor,+1 555 0110\n")
    assert by_name["rows"][0]["outcome"] == "update"
    files.load("contacts", "name,email\nSam Okafor,sam.okafor@example.net\n")
    assert make.get("/contacts", filter="name:eq:Sam Okafor")["total"] == 2
    # Of two of one name, a row with no email address is the one that has none; of
    # two with none, it is no answer.
    bare = files.preview("contacts", "name,phone\nSam Okafor,+1 555 0199\n")
    assert bare["rows"][0]["outcome"] == "update"
    make.post("/contacts", {"name": "Sam Okafor"})
    twins = files.preview("contacts", "name,phone\nSam Okafor,+1 555 0199\n")
    assert twins["rows"][0]["reasons"][0]["field"] == "name"
    # An item that a file gives to an owner outside the team is marked by that alone.
    rows = files.preview("items", "hostname,owner\nbms-sw-01,Facilities\n")["rows"]
    assert [row["outcome"] for row in rows] == ["create"]
    assert outside["is_external"] is True


def test_contacts_and_owners_are_sorted_by_what_their_columns_show(make: Maker) -> None:
    places = make.layout()
    for label in ("Zulu", "beta", "alpha"):
        make.tag(label)
    dana = make.contact("dana Whitfield", tags=["Zulu", "beta"])
    robin = make.contact("Robin Achterberg", tags=["alpha"])
    make.contact("Lee Marchetti")
    ours = make.owner("Network Engineering", tags=["beta"])
    theirs = make.owner("Voice Services", tags=["Zulu", "alpha"])
    make.owner("Lab Team")
    # Robin is the primary of the first owner, where Dana is an alternate.
    for owner, contact in ((ours, robin), (ours, dana), (theirs, dana)):
        make.post(f"/owners/{owner['hid']}/members", {"contact_hid": contact["hid"]})
    # Dana is named by two places, two owners and an operator: five in all.
    make.assign(dana, "technical", region_hid=places["americas"]["hid"])
    make.assign(dana, "shipping", site_hid=places["site"]["hid"])
    make.post("/operators", {"label": "DW", "contact_hid": dana["hid"]})

    def contacts(sort: str) -> list[tuple[str, int]]:
        found = make.get("/contacts", sort=sort)["items"]
        return [(row["name"].split()[0], row["uses"]) for row in found]

    # The number is the one the record shows, and is sorted as a number.
    assert contacts("uses") == [("Lee", 0), ("Robin", 1), ("dana", 5)]
    assert contacts("-uses") == [("dana", 5), ("Robin", 1), ("Lee", 0)]
    # The first tag without regard to case, and a contact with none last either way.
    assert [name for name, _ in contacts("tags")] == ["Robin", "dana", "Lee"]
    assert [name for name, _ in contacts("-tags")] == ["dana", "Robin", "Lee"]

    def owners(sort: str) -> list[str]:
        return [row["label"] for row in make.get("/owners", sort=sort)["items"]]

    # The primary of its people by name, and never an alternate.
    assert owners("primary.name") == ["Voice Services", "Network Engineering", "Lab Team"]
    assert owners("-primary.name") == ["Network Engineering", "Voice Services", "Lab Team"]
    assert owners("tags") == ["Voice Services", "Network Engineering", "Lab Team"]
    assert owners("-tags") == ["Network Engineering", "Voice Services", "Lab Team"]
    for path, field in (("/contacts", "uses"), ("/owners", "primary.name")):
        problem = make.get(path, 422, filter=f"{field}:empty:true")
        assert f"{field} is not a field" in errors(problem)["filter"]
