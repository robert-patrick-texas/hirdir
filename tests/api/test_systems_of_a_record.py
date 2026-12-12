"""The external systems that show on a record, `GET /{kind}/{hid}/systems` (P-341,
P-349): the links into each, the record's ID in it and its registration with it."""

from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event

from hirdir.db.engine import make_sessions
from hirdir.db.models import CircuitCarrier
from tests.api.inventory import API, Maker


def _system(make: Maker, name: str, shows_on: list[str], **more: Any) -> dict[str, Any]:
    body = {"name": name, "integration": "linked", "shows_on": shows_on, **more}
    return make.post("/external-systems", body)


def _of(make: Maker, kind: str, record: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """What a record answers of its systems, by the name of the system."""
    found = make.get(f"/{kind}/{record['hid']}/systems")["items"]
    return {one["system"]["name"]: one for one in found}


def _urls(one: dict[str, Any]) -> list[str]:
    return [link["url"] for link in one["links"]]


def _id(make: Maker, system: dict, kind: str, record: dict, text: str) -> dict[str, Any]:
    return make.post(
        "/external-ids",
        {
            "system_hid": system["hid"],
            "record_type": kind,
            "record_hid": record["hid"],
            "external_id": text,
        },
    )


@pytest.fixture
def switch(make: Maker) -> dict[str, Any]:
    entry = make.entry(make.vendor("Cisco"), "C9300-48P")
    return make.item(
        catalog_entry_hid=entry["hid"],
        serial_number="FCW/0001",
        asset_tag="T 1",
        hostname="sw-1",
        fqdn="sw-1.example.net",
    )


def test_every_kind_of_record_answers_its_systems(
    client: TestClient, make: Maker, switch: dict[str, Any], viewer: dict[str, str]
) -> None:
    places = make.layout()
    room = places["room"]
    of = {
        "items": switch,
        "device-groups": make.group("Core", "custom"),
        "regions": places["central"],
        "sites": places["site"],
        "locations": room,
        "circuits": make.post(
            "/circuits", {"name": "WAN 1", "a_location_hid": room["hid"], "z_note": "The far end"}
        ),
        "circuit-groups": make.post("/circuit-groups", {"name": "East ring"}),
        "vendors": make.vendor("Example Maker"),
    }
    _system(
        make,
        "Map",
        [kind.replace("-", "_") for kind in of],
        link_template="https://map.example/{hid}",
    )
    nothing = "0199a0b0-0000-7000-8000-000000000000"
    for kind, record in of.items():
        answer = client.get(f"{API}/{kind}/{record['hid']}/systems", headers=viewer)
        assert answer.status_code == 200, answer.text
        [one] = answer.json()["items"]
        assert (one["system"]["name"], one["system"]["short_name"]) == ("Map", "map")
        assert (one["system"]["integration"], one["system"]["identifies"]) == ("linked", "node")
        assert one["links"] == [{"url": f"https://map.example/{record['hid']}", "label": None}]
        # The address takes the HID alone, and so an ID there would be of no use.
        assert (one["takes_external_id"], one["external_id"], one["registration"]) == (
            False,
            None,
            None,
        )
        assert (one["box"], one["no_box"], one["no_link"]) == (False, None, None)
        assert client.get(f"{API}/{kind}/{nothing}/systems", headers=viewer).status_code == 404
        assert client.get(f"{API}/{kind}/{record['hid']}/systems").status_code == 401


def test_a_system_shows_on_the_kinds_it_names_by_name(make: Maker, switch: dict) -> None:
    _system(make, "support", ["items"], url="https://support.example")
    _system(make, "Building", ["sites"], url="https://building.example")
    make.post(
        "/external-systems",
        {"name": "Wiki", "shows_on": ["items"], "url": "https://wiki.example"},
    )
    _system(make, "Atlas", ["items"], record_status="draft", url="https://atlas.example")
    old = _system(make, "Old", ["items"], url="https://old.example")
    make.post(f"/external-systems/{old['hid']}/retire", {"row_version": 1}, 200)
    _system(make, "Bare", ["items"])
    found = make.get(f"/items/{switch['hid']}/systems")["items"]
    assert [one["system"]["name"] for one in found] == ["Bare", "support"]
    # With no template the link is the system's own address, and with neither there is none.
    assert [_urls(one) for one in found] == [[], ["https://support.example"]]
    assert [one["no_link"] for one in found] == ["the system has no address", None]
    # An ID may be kept all the same where the address of a link says nothing of it.
    assert [one["takes_external_id"] for one in found] == [True, True]


def test_a_template_takes_the_fields_of_the_record_each_encoded_whole(
    make: Maker, switch: dict[str, Any]
) -> None:
    every = "{hid}/{name}/{hostname}/{fqdn}/{serial_number}/{asset_tag}/{pid}"
    _system(make, "All", ["items"], link_template=f"https://x.example/{every}")
    _system(make, "Code", ["items", "sites"], link_template="https://x.example/{code}")
    _system(make, "Theirs", ["items"], link_template="https://x.example/?id={external_id}&b=1")
    found = _of(make, "items", switch)
    assert _urls(found["All"]) == [
        f"https://x.example/{switch['hid']}/sw-1/sw-1/sw-1.example.net/FCW%2F0001/T%201/C9300-48P"
    ]
    # A value the record has not: no link, and the system is there all the same.
    assert _urls(found["Code"]) == []
    assert (_urls(found["Theirs"]), found["Theirs"]["takes_external_id"]) == ([], True)
    held = _id(make, found["Theirs"]["system"], "item", switch, "a&b=c/é #1")
    theirs = _of(make, "items", switch)["Theirs"]
    assert _urls(theirs) == ["https://x.example/?id=a%26b%3Dc%2F%C3%A9%20%231&b=1"]
    assert theirs["external_id"] == {
        "hid": held["hid"],
        "row_version": 1,
        "external_id": "a&b=c/é #1",
    }
    bare = make.item(name="spare")
    assert _urls(_of(make, "items", bare)["All"]) == []


def test_each_device_links_to_its_own_page(make: Maker, switch: dict[str, Any]) -> None:
    _system(make, "Page", ["items", "device_groups"], link_template="https://{fqdn}:8443/ui")
    _system(
        make,
        "Console",
        ["items", "device_groups"],
        link_template="https://{hostname}.mgmt.example.net/?who={name}",
    )
    found = _of(make, "items", switch)
    assert _urls(found["Page"]) == ["https://sw-1.example.net:8443/ui"]
    assert _urls(found["Console"]) == ["https://sw-1.mgmt.example.net/?who=sw-1"]
    stack = make.group("Core", "stack", hostname="core-1", fqdn="CORE-1.example.net")
    assert _urls(_of(make, "device-groups", stack)["Page"]) == [
        "https://CORE-1.example.net:8443/ui"
    ]
    # With no FQDN there is no link, and it is said what it needs.
    bare = make.item(name="spare", hostname="spare-1")
    found = _of(make, "items", bare)
    assert (_urls(found["Page"]), found["Page"]["no_link"]) == ([], "it needs the FQDN")
    assert _urls(found["Console"]) == ["https://spare-1.mgmt.example.net/?who=spare"]


@pytest.mark.parametrize(
    "hostname",
    [
        "other.example.com/",
        "other.example.com#",
        "other.example.com?",
        "other.example.com\\",
        "user@other.example.com",
        "other.example.com:8443",
        "sw 1",
        "sw_1",
        "-sw-1",
        "sw-1-",
        ".sw-1",
        "sw-1.",
        "sw..1",
        "switché",
        "%6f%74",
        "[2001:db8::1]",
        ".",
        "..",
    ],
)
def test_the_site_of_a_device_is_a_host_name_and_nothing_else(make: Maker, hostname: str) -> None:
    """What a person types as a host name sends nobody elsewhere than to a host of that
    name: any other has no link."""
    template = "https://{hostname}.mgmt.example.net/"
    _system(make, "Console", ["items"], link_template=template)
    _system(make, "Notes", ["items"], link_template="https://notes.example/?of={hostname}")
    found = _of(make, "items", make.item(name="sw", hostname=hostname))
    assert (_urls(found["Console"]), found["Console"]["no_link"]) == (
        [],
        "the host name is not one that an address takes: letters, digits and hyphens, with one "
        "dot between two parts and no hyphen at either end",
    )
    # Elsewhere in the address it is a value as any, encoded whole.
    assert len(found["Notes"]["links"]) == (0 if hostname in (".", "..") else 1)


AN_ADDRESS = "a browser takes {} for an IP address, since it ends in a number"
ITSELF = "a browser takes {} for the computer it runs on"


@pytest.mark.parametrize(
    ("value", "why"),
    [
        # What a browser reads as 192.168.1.1, a store's number, and as the reader's own.
        ("3232235777", AN_ADDRESS),
        ("40532817", AN_ADDRESS),
        ("0", AN_ADDRESS),
        ("127.1", AN_ADDRESS),
        ("0x7f.1", AN_ADDRESS),
        ("0X7F000001", AN_ADDRESS),
        ("0x", AN_ADDRESS),
        ("017700000001", AN_ADDRESS),
        ("192.0.2.7", AN_ADDRESS),
        ("1.2.3.4.5", AN_ADDRESS),
        ("sw-1.40532", AN_ADDRESS),
        ("localhost", ITSELF),
        ("LocalHost", ITSELF),
        ("sw-1.localhost", ITSELF),
    ],
)
def test_a_host_name_that_a_browser_takes_for_another_host_gives_no_link(
    make: Maker, value: str, why: str
) -> None:
    """The whole site is judged as a browser reads it, once the value is in it."""
    _system(make, "Name", ["items"], link_template="https://{hostname}:8443/")
    _system(make, "Full", ["items"], link_template="https://{fqdn}/")
    _system(make, "Domain", ["items"], link_template="https://{hostname}.mgmt.example.net/")
    found = _of(make, "items", make.item(name="sw", hostname=value, fqdn=value))
    assert (_urls(found["Name"]), found["Name"]["no_link"]) == ([], why.format("the host name"))
    assert (_urls(found["Full"]), found["Full"]["no_link"]) == ([], why.format("the FQDN"))
    # With a domain after it, it is a host of that domain, and of no other.
    assert _urls(found["Domain"]) == [f"https://{value}.mgmt.example.net/"]


@pytest.mark.parametrize("value", ["40532a", "sw-40532", "0x7g", "a0x7f", "my-localhost", "10.sw"])
def test_a_host_name_with_a_number_in_it_is_a_name(make: Maker, value: str) -> None:
    _system(make, "Name", ["items"], link_template="https://{hostname}/")
    found = _of(make, "items", make.item(name="sw", hostname=value))
    assert _urls(found["Name"]) == [f"https://{value}/"]


def test_the_dot_at_the_end_of_an_fqdn_is_taken_off(make: Maker) -> None:
    """It says that the name is whole, and is no part of it: one, and no more."""
    _system(make, "Page", ["items"], link_template="https://{fqdn}:8443/?of={fqdn}")
    whole = make.item(name="whole", fqdn="sw-1.example.net.")
    assert _urls(_of(make, "items", whole)["Page"]) == [
        "https://sw-1.example.net:8443/?of=sw-1.example.net."
    ]
    for fqdn, why in (
        ("sw-1.example.net..", "the FQDN is not one that an address takes"),
        ("127.1.", "a browser takes the FQDN for an IP address"),
        ("localhost.", "a browser takes the FQDN for the computer it runs on"),
        (".", "the FQDN is not one that an address takes"),
    ):
        found = _of(make, "items", make.item(name=f"of {fqdn}", fqdn=fqdn))["Page"]
        assert _urls(found) == [], fqdn
        assert found["no_link"].startswith(why), fqdn


def test_where_there_is_no_link_it_is_said_what_the_link_needs(make: Maker) -> None:
    """The link of a carrier's portal is made of the ID the carrier gives a circuit: an ID
    of the record there is not what it lacks, and is not asked for."""
    carrier = make.vendor("Example Telecom")
    _system(
        make,
        "Portal",
        ["circuits", "circuit_groups"],
        vendor_hid=carrier["hid"],
        link_template="https://carrier.example/?id={carrier_circuit_id}",
    )
    _system(
        make,
        "Desk",
        ["circuits"],
        link_template="https://desk.example/{enterprise_circuit_id}/{external_id}",
    )
    room = make.layout()["room"]
    body = {"name": "WAN 1", "carrier_hid": carrier["hid"], "z_note": "There"}
    circuit = make.post("/circuits", {**body, "a_location_hid": room["hid"]})
    found = _of(make, "circuits", circuit)
    assert {name: (one["no_link"], one["takes_external_id"]) for name, one in found.items()} == {
        "Portal": ("it needs the carrier circuit ID", False),
        "Desk": ("it needs the enterprise circuit ID and its ID there", True),
    }
    version = circuit["row_version"]
    given = {"row_version": version, "carrier_circuit_id": "EX-1"}
    make.patch(f"/circuits/{circuit['hid']}", given)
    portal = _of(make, "circuits", circuit)["Portal"]
    assert (_urls(portal), portal["no_link"]) == (["https://carrier.example/?id=EX-1"], None)

    # What a record of this kind never has is not asked for either.
    network = make.post(
        "/circuit-groups",
        {"name": "Example MPLS", "kind": "network", "carrier_hid": carrier["hid"]},
    )
    portal = _of(make, "circuit-groups", network)["Portal"]
    assert (portal["no_link"], portal["takes_external_id"]) == (
        "it is made of the carrier circuit ID, which a circuit group has not",
        False,
    )


@pytest.mark.parametrize("name", [".", ".."])
def test_a_value_that_names_a_step_of_a_path_gives_no_link(make: Maker, name: str) -> None:
    # A browser would take it for the folder it is in, or the one above.
    _system(make, "Map", ["items"], link_template="https://map.example/devices/{name}/edit")
    found = _of(make, "items", make.item(name=name))["Map"]
    assert (_urls(found), found["no_link"]) == (
        [],
        "a browser takes the name for a step of the path",
    )
    assert _urls(_of(make, "items", make.item(name=f"{name}x"))["Map"]) == [
        f"https://map.example/devices/{name}x/edit"
    ]


def test_a_place_has_its_own_id_and_none_from_above(make: Maker) -> None:
    places = make.layout()
    site = make.site("Site-3", places["central"], code="S3")
    desk = _system(
        make,
        "Building desk",
        ["sites", "locations"],
        link_template="https://building.example/detail/{external_id}",
    )
    _system(make, "By code", ["sites"], link_template="https://x.example/{code}/{name}")
    _id(make, desk, "site", places["site"], "B-1042")
    assert _urls(_of(make, "sites", places["site"])["Building desk"]) == [
        "https://building.example/detail/B-1042"
    ]
    assert _urls(_of(make, "locations", places["room"])["Building desk"]) == []
    assert _urls(_of(make, "sites", places["site"])["By code"]) == []
    assert _urls(_of(make, "sites", site)["By code"]) == ["https://x.example/S3/Site-3"]


# --- a vendor's system ---------------------------------------------------------------


def test_a_makers_system_shows_on_its_items_and_their_groups(
    make: Maker, switch: dict[str, Any]
) -> None:
    cisco = make.get("/vendors", filter="name:eq:Cisco")["items"][0]
    other = make.item(
        catalog_entry_hid=make.entry(make.vendor("Juniper"), "EX4400")["hid"], serial_number="J1"
    )
    every = ["items", "device_groups", "sites", "circuit_groups", "vendors"]
    _system(make, "Support", every, vendor_hid=cisco["hid"], url="https://support.example")
    stack = make.stack("stack-1", [switch])
    theirs = make.stack("stack-2", [other])
    site = make.layout()["site"]
    assert set(_of(make, "items", switch)) == {"Support"}
    assert set(_of(make, "device-groups", stack)) == {"Support"}
    assert set(_of(make, "vendors", cisco)) == {"Support"}
    juniper = make.get("/vendors", filter="name:eq:Juniper")["items"][0]
    for kind, record in (
        ("items", other),
        ("items", make.item(name="no model")),
        ("device-groups", theirs),
        ("vendors", juniper),
        ("sites", site),
        ("circuit-groups", make.post("/circuit-groups", {"name": "Ring"})),
    ):
        assert _of(make, kind, record) == {}, kind
    # A member that has left says nothing of the group.
    pair = make.group("pair", "custom", [(switch, "member"), (other, "member")])
    member = next(one for one in make.members(pair) if one["item"]["hid"] == switch["hid"])
    assert set(_of(make, "device-groups", pair)) == {"Support"}
    body = {"row_version": member["row_version"], "left_on": member["joined_on"]}
    make.patch(f"/device-groups/{pair['hid']}/members/{member['hid']}", body)
    assert _of(make, "device-groups", pair) == {}


def test_a_carriers_portal_has_a_link_for_each_id_the_carrier_gives(make: Maker) -> None:
    room = make.layout()["room"]
    carrier, local = make.vendor("Example Carrier"), make.vendor("Local Carrier")
    circuit = make.post(
        "/circuits",
        {
            "name": "WAN 1",
            "a_location_hid": room["hid"],
            "z_note": "The far end",
            "carrier_hid": carrier["hid"],
            "carrier_circuit_id": "EC/1",
        },
    )
    make.post(
        f"/circuits/{circuit['hid']}/carriers",
        {"vendor_hid": local["hid"], "role": "last_mile", "carrier_circuit_id": "LC-9"},
    )
    kinds = ["circuits", "circuit_groups", "vendors"]
    by_id = "https://{}.example/portal/{{carrier_circuit_id}}"
    _system(make, "A", kinds, vendor_hid=carrier["hid"], link_template=by_id.format("a"))
    _system(make, "B", kinds, vendor_hid=local["hid"], link_template=by_id.format("b"))
    _system(make, "C", kinds, vendor_hid=local["hid"], link_template="https://c.example/portal/")
    # A system that is no vendor's takes the ID of the primary carrier.
    _system(make, "D", ["circuits"], link_template=by_id.format("d"))
    other = make.vendor("Third Carrier")
    _system(make, "E", kinds, vendor_hid=other["hid"], url="https://e.example")
    found = _of(make, "circuits", circuit)
    assert {name: one["links"] for name, one in found.items()} == {
        "A": [{"url": "https://a.example/portal/EC%2F1", "label": None}],
        "B": [{"url": "https://b.example/portal/LC-9", "label": "Last mile"}],
        "C": [{"url": "https://c.example/portal/", "label": None}],
        "D": [{"url": "https://d.example/portal/EC%2F1", "label": None}],
    }
    # A carrier network is its carrier's, and a collection nobody's.
    network = make.post(
        "/circuit-groups", {"name": "MPLS", "kind": "network", "carrier_hid": local["hid"]}
    )
    assert set(_of(make, "circuit-groups", network)) == {"B", "C"}
    assert set(_of(make, "vendors", local)) == {"B", "C"}


def test_each_segment_of_a_carrier_is_told_from_the_others(client: TestClient, make: Maker) -> None:
    room = make.layout()["room"]
    carrier, local = make.vendor("Example Carrier"), make.vendor("Local Carrier")
    circuit = make.post(
        "/circuits",
        {
            "name": "WAN 1",
            "a_location_hid": room["hid"],
            "z_note": "The far end",
            "carrier_hid": carrier["hid"],
            "carrier_circuit_id": "EC-1",
        },
    )
    segments = (
        (local, "last_mile", "a", "LC-1", 1),
        (local, "last_mile", "z", "LC-2", 2),
        (local, "other", None, None, 3),
        # A segment of the primary carrier may have the circuit's own ID.
        (carrier, "last_mile", "z", "EC-1", 4),
        (carrier, "off_the_list", None, "EC-2", 5),
    )
    with make_sessions(cast(FastAPI, client.app).state.engine)() as db:
        db.add_all(
            CircuitCarrier(
                circuit_hid=circuit["hid"],
                vendor_hid=vendor["hid"],
                role=role,
                side=side,
                carrier_circuit_id=text,
                carrier_circuit_id_key=text and text.casefold(),
                priority=priority,
            )
            for vendor, role, side, text, priority in segments
        )
        db.commit()
    by_id = "https://{}.example/{{carrier_circuit_id}}"
    _system(make, "A", ["circuits"], vendor_hid=carrier["hid"], link_template=by_id.format("a"))
    _system(make, "B", ["circuits"], vendor_hid=local["hid"], link_template=by_id.format("b"))
    found = _of(make, "circuits", circuit)
    assert [tuple(link.values()) for link in found["A"]["links"]] == [
        ("https://a.example/EC-1", None),
        ("https://a.example/EC-2", "off_the_list"),
    ]
    assert [tuple(link.values()) for link in found["B"]["links"]] == [
        ("https://b.example/LC-1", "Last mile, A side"),
        ("https://b.example/LC-2", "Last mile, Z side"),
    ]


# --- a registered system -------------------------------------------------------------


def test_a_registered_system_links_to_what_it_has(make: Maker, switch: dict[str, Any]) -> None:
    watch = _system(
        make,
        "NetWatch",
        ["items"],
        integration="registered",
        link_template="https://netwatch.example/node/{external_id}",
    )
    one = _of(make, "items", switch)["NetWatch"]
    # Its ID there is on its registration, and is not entered by itself.
    assert (one["links"], one["takes_external_id"], one["registration"]) == ([], False, None)
    # It has no page of what it has not got, which is no fault of the record.
    assert one["no_link"] is None
    body = {"system_hid": watch["hid"], "item_hid": switch["hid"], "external_id": "node-1"}
    held = make.post("/registrations", {**body, "status": "pending"})
    link = [{"url": "https://netwatch.example/node/node-1", "label": None}]
    for version, (status, links) in enumerate(
        (("pending", []), ("registered", link), ("not_reported", link), ("removed", [])), start=1
    ):
        if status != "pending":
            make.patch(
                f"/registrations/{held['hid']}", {"row_version": version - 1, "status": status}
            )
        one = _of(make, "items", switch)["NetWatch"]
        assert (one["registration"]["status"], one["links"]) == (status, links)
        assert one["registration"]["external_id"] == "node-1"
        assert one["external_id"] is None


def test_a_registration_is_listed_wherever_its_system_shows(
    make: Maker, switch: dict[str, Any]
) -> None:
    template = "https://netwatch.example/{hid}"
    watch = _system(make, "NetWatch", [], integration="registered", link_template=template)
    make.post("/registrations", {"system_hid": watch["hid"], "item_hid": switch["hid"]})
    now = make.get(f"/external-systems/{watch['hid']}")["row_version"]
    make.post(f"/external-systems/{watch['hid']}/retire", {"row_version": now}, 200)
    one = _of(make, "items", switch)["NetWatch"]
    assert (one["registration"]["status"], one["links"]) == ("registered", [])
    assert one["takes_external_id"] is False
    assert _of(make, "items", make.item(name="other")) == {}


def test_a_retired_record_shows_its_systems_and_takes_no_id(
    make: Maker, switch: dict[str, Any]
) -> None:
    _system(make, "Map", ["items"], link_template="https://map.example/{hid}")
    make.post(f"/items/{switch['hid']}/retire", {"row_version": 1}, 200)
    one = _of(make, "items", switch)["Map"]
    assert (len(one["links"]), one["takes_external_id"]) == (1, False)


def test_the_links_of_a_record_are_read_in_a_bounded_number_of_statements(
    client: TestClient, make: Maker
) -> None:
    room = make.layout()["room"]
    carrier = make.vendor("Example Carrier")
    circuit = make.post(
        "/circuits",
        {
            "name": "WAN 1",
            "a_location_hid": room["hid"],
            "z_note": "The far end",
            "carrier_hid": carrier["hid"],
        },
    )

    def statements() -> int:
        seen: list[str] = []

        def note(*args: Any) -> None:
            seen.append(args[2])

        engine = cast(FastAPI, client.app).state.engine
        event.listen(engine, "before_cursor_execute", note)
        try:
            make.get(f"/circuits/{circuit['hid']}/systems")
        finally:
            event.remove(engine, "before_cursor_execute", note)
        return len(seen)

    def add(count: int, at: int) -> None:
        for number in range(at, at + count):
            system = _system(
                make,
                f"System {number}",
                ["circuits"],
                vendor_hid=carrier["hid"] if number % 2 else None,
                link_template="https://x.example/{external_id}/{carrier_circuit_id}",
            )
            _id(make, system, "circuit", circuit, f"X-{number}")
            vendor = make.vendor(f"Segment {number}")
            make.post(
                f"/circuits/{circuit['hid']}/carriers",
                {"vendor_hid": vendor["hid"], "role": "last_mile"},
            )

    add(2, 1)
    few = statements()
    add(20, 10)
    assert statements() == few
