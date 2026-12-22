"""The circuit commands of the command line (P-154), run against the application itself."""

from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir import clock
from tests.api import test_cli
from tests.api.test_circuits import Desk

# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    return Desk(client, inventory)


@pytest.fixture
def wired(desk: Desk) -> dict[str, Any]:
    """A circuit between two sites with a carrier, a local exchange carrier, two cost
    lines and a router, in a group, and a second circuit."""
    places = desk.places()
    telecom, exchange = desk.vendor("Example Telecom"), desk.vendor("Example Local Exchange")
    desk.owner("Network Engineering")
    entry = desk.entry(desk.vendor("Cisco"), pid="C8300-1N1S-6T")
    router = desk.item(
        catalog_entry_hid=entry["hid"], serial_number="FDO0000R001", hostname="site2-rtr-01"
    )
    made = desk.circuit(
        "Site-2 to Site-3",
        enterprise_circuit_id="EC-0042",
        circuit_type="point_to_point",
        port_mbps="1000",
        down_mbps="200",
        a_location_hid=places["room"]["hid"],
        z_location_hid=places["annex"]["hid"],
        carrier_hid=telecom["hid"],
        carrier_circuit_id="EXT/12345",
    )
    desk.part(
        made,
        "carriers",
        {"vendor_hid": exchange["hid"], "role": "local_exchange", "carrier_circuit_id": "LEC-1"},
    )
    for side, given in (("a", "LEC-2"), ("z", None)):
        desk.part(
            made,
            "carriers",
            {
                "vendor_hid": exchange["hid"],
                "role": "last_mile",
                "side": side,
                "carrier_circuit_id": given,
            },
        )
    desk.part(made, "costs", {"description": "Port", "monthly_cost": "850"})
    desk.part(
        made,
        "costs",
        {"description": "Local loop", "monthly_cost": "150", "vendor_hid": exchange["hid"]},
    )
    pair = desk.group("site3-rtr-pair", "cluster", [])
    devices = [
        {"item_hid": router["hid"], "side": "a", "interface": "Gi0/0/1"},
        {"group_hid": pair["hid"], "side": "z"},
    ]
    desk.part(made, "devices", {"devices": devices})
    second = desk.circuit(
        "Site-3 internet", a_location_hid=places["annex"]["hid"], z_note="carrier network"
    )
    group = desk.post("/circuit-groups", {"name": "Inter-site links"})
    return {"circuit": made, "second": second, "group": group, "places": places}


def test_a_circuit_is_shown_by_what_it_is_known_by_with_its_parts(run, wired: dict) -> None:
    for known_by in ("EC-0042", "Site-2 to Site-3", wired["circuit"]["hid"]):
        assert "EC-0042" in run("circuits", "show", known_by).output
    shown = run("circuits", "show", "ec-0042").output
    assert "speed:               1G / 200M / 1G" in shown
    # A name as long as its column has a space after it too (P-397).
    assert "\nenterprise_circuit_id: EC-0042\n" in shown
    assert "a_side:              Americas > Central > Site-2 > Building 1 > Room 102" in shown
    assert "counts_at:           Americas > Central > Site-2 (the A side)" in shown
    assert "carrier:             Example Telecom EXT/12345" in shown
    assert "segment:             Example Local Exchange (local_exchange) LEC-1\n" in shown
    assert "segment:             Example Local Exchange (last_mile, A side) LEC-2\n" in shown
    assert "segment:             Example Local Exchange (last_mile, Z side)\n" in shown
    assert "device:              site2-rtr-01 on the A side, Gi0/0/1\n" in shown
    assert "device:              site3-rtr-pair on the Z side\n" in shown
    assert "cost:                Local loop: 150.00 a month, billed by Example Local" in shown
    assert "monthly_cost:        1000.00" in shown
    assert "annual_cost:         12000.00" in shown
    run("circuits", "show", "EC-9999", expect=4)


# P-377 (2): a draft says, as its page does, that it is not yet in service and that its
# cost is what it will cost.
def test_a_draft_says_it_is_not_yet_in_service_and_its_cost_is_what_it_will_cost(
    run, desk: Desk, wired: dict
) -> None:
    room = wired["places"]["room"]["hid"]
    made = desk.circuit(
        "Site-2 planned", record_status="draft", a_location_hid=room, z_note="carrier network"
    )
    desk.part(made, "costs", {"description": "Port", "monthly_cost": "100"})
    shown = run("circuits", "show", "Site-2 planned").output
    assert "in_service:          false (a draft is not yet in service)\n" in shown
    assert "monthly_cost:        100.00 (what it will cost)\n" in shown
    assert "annual_cost:         1200.00 (what it will cost)\n" in shown
    # A draft activated later costs 0.00 until then, which is not what it will cost.
    later = clock.today(clock.DEFAULT_ZONE) + timedelta(days=30)
    ordered = desk.circuit(
        "Site-2 ordered",
        record_status="draft",
        a_location_hid=room,
        z_note="carrier network",
        a_activated_on=later.isoformat(),
    )
    desk.part(ordered, "costs", {"description": "Port", "monthly_cost": "100"})
    shown = run("circuits", "show", "Site-2 ordered").output
    assert "in_service:          false (a draft is not yet in service)\n" in shown
    assert "monthly_cost:        0.00\n" in shown
    assert "annual_cost:         0.00\n" in shown
    active = run("circuits", "show", "EC-0042").output
    assert "in_service:          true\n" in active
    assert "monthly_cost:        1000.00\n" in active


def test_a_circuit_is_set_listed_retired_and_put_into_a_group(run, desk: Desk, wired: dict) -> None:
    said = run(
        "circuits", "set", "EC-0042", "cost_side=z", "owner=Network Engineering", "down_mbps="
    ).output
    assert "1G, counted at Americas > Central > Site-3 (the Z side), 1000.00 a month" in said
    changed = desk.again(wired["circuit"])
    assert (changed["cost_side"], changed["owner"]["label"], changed["down_mbps"]) == (
        "z",
        "Network Engineering",
        None,
    )
    run("circuits", "set", "EC-0042", "colour=blue", expect=2)
    run("circuits", "set", "EC-0042", "up_mbps=5000", expect=4)
    listed = run("circuits", "list", "--filter", "circuit_type:eq:point_to_point").output
    assert "Site-2 to Site-3" in listed
    assert "Site-3 internet" not in listed
    as_csv = run("circuits", "list", "--format", "csv", "--columns", "name,speed").output
    assert as_csv.splitlines()[1:] == [
        f"{wired['circuit']['hid']},Site-2 to Site-3,1G",
        f"{wired['second']['hid']},Site-3 internet,",
    ]

    added = run("circuit-groups", "add", "Inter-site links", "EC-0042", "Site-3 internet").output
    assert "Inter-site links: 2 added, 2 circuits in all" in added
    run("circuit-groups", "add", "Inter-site links", "EC-0042", expect=5)
    group = run("circuit-groups", "show", "Inter-site links").output
    assert "monthly_cost:        1000.00" in group
    assert "Site-3 internet" in group
    assert "Inter-site links" in run("circuit-groups", "list").output
    taken = run("circuit-groups", "remove", "Inter-site links", "Site-3 internet").output
    assert "1 removed, 1 circuit in all" in taken
    run("circuit-groups", "remove", "Inter-site links", "Site-3 internet", expect=4)

    assert "Site-3 internet: retired" in run("circuits", "retire", "Site-3 internet").output
    assert "Site-3 internet" not in run("circuits", "list").output


def test_a_z_side_is_given_its_network_and_its_dates_and_a_network_shows_what_reaches_it(
    run, desk: Desk, wired: dict
) -> None:
    telecom = desk.get("/vendors", filter="name:eq:Example Telecom")["items"][0]
    desk.post(
        "/circuit-groups",
        {"name": "Example MPLS East", "kind": "network", "carrier_hid": telecom["hid"]},
    )
    said = run(
        "circuits",
        "set",
        "Site-3 internet",
        "z_group=Example MPLS East",
        "z_note=",
        "a_installed_on=2027-03-29",
        "a_activated_on=2027-04-10",
        "z_installed_on=2027-04-02",
    ).output
    assert "Site-3 internet" in said
    shown = run("circuits", "show", "Site-3 internet").output
    assert "z_side:              the network Example MPLS East" in shown
    assert "a_activated_on:      2027-04-10" in shown
    assert "z_installed_on:      2027-04-02" in shown
    assert "z_activated_on:      2027-04-10 (A side)" in shown
    assert "group:               Example MPLS East (Z side)" in shown
    # A network shows its kind, its carrier, and which circuits its Z sides name.
    run("circuit-groups", "add", "Example MPLS East", "EC-0042")
    group = run("circuit-groups", "show", "Example MPLS East").output
    assert "kind:                network" in group
    assert "carrier:             Example Telecom" in group
    assert "circuits:            2" in group
    rows = {line.split()[0]: line for line in group.splitlines() if line.startswith("Site-")}
    assert rows["Site-3"].split()[-2:] == ["true", "active"]
    # One that is there by its Z side alone is not taken out by hand.
    refused = run("circuit-groups", "remove", "Example MPLS East", "Site-3 internet", expect=4)
    assert "its Z side names it" in refused.output
    taken = run("circuit-groups", "remove", "Example MPLS East", "EC-0042").output
    assert "1 removed, 1 circuit in all" in taken
    # A collection is no network for a Z side; the refusal names the field.
    run("circuits", "set", "EC-0042", "z_location=", "z_group=Inter-site links", expect=4)
    listed = run("circuit-groups", "list").output
    assert "network" in listed
    assert "collection" in listed
