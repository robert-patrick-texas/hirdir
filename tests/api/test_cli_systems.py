"""The external systems of a record on the command line, and the IDs entered for them
(P-341), run against the application itself."""

import csv
import io
import json
from typing import Any

import pytest

from tests.api import test_cli
from tests.api.inventory import Maker

# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def shown(make: Maker) -> dict[str, Any]:
    """A switch, its stack, its site and a circuit, each with what two systems know of it."""
    places = make.layout()
    carrier = make.vendor("Example Carrier")
    switch = make.item(name="sw-1", serial_number="FCW0000X001")
    stack = make.stack("stack-1", [make.item(name="sw-2")])
    circuit = make.post(
        "/circuits",
        {
            "name": "WAN 1",
            "a_location_hid": places["room"]["hid"],
            "z_note": "The far end",
            "carrier_hid": carrier["hid"],
            "carrier_circuit_id": "EC-1",
        },
    )

    def system(name: str, **more: Any) -> dict[str, Any]:
        return make.post("/external-systems", {"name": name, **more})

    watch = system(
        "NetWatch",
        integration="registered",
        link_template="https://netwatch.example/{external_id}",
    )
    desk = system(
        "Building desk",
        integration="linked",
        shows_on=["items", "sites"],
        link_template="https://building.example/{external_id}",
    )
    system(
        "Carrier portal",
        integration="linked",
        shows_on=["circuits"],
        vendor_hid=carrier["hid"],
        link_template="https://carrier.example/{carrier_circuit_id}",
    )
    vault = system("Vault", integration="registered", url="https://vault.example")
    for one, holder in ((watch, {"item_hid": switch["hid"]}), (vault, {"group_hid": stack["hid"]})):
        make.post("/registrations", {"system_hid": one["hid"], "external_id": "node-1", **holder})
    make.post(
        "/external-ids",
        {
            "system_hid": desk["hid"],
            "record_type": "site",
            "record_hid": places["site"]["hid"],
            "external_id": "B-1042",
        },
    )
    return {"switch": switch, "stack": stack, "circuit": circuit, **places}


def test_the_systems_of_a_record_are_shown_with_its_id_and_its_links(
    run, shown: dict[str, Any]
) -> None:
    item = run("items", "show", "sw-1").stdout
    assert "system:              NetWatch: registered, node-1\n" in item
    assert "link:                NetWatch <https://netwatch.example/node-1>\n" in item
    # One that has nothing of the item, and nothing to link to, is not said.
    assert "Building desk" not in item
    group = run("groups", "show", "stack-1").stdout
    assert "system:              Vault: registered, node-1\n" in group
    assert "link:                Vault <https://vault.example>\n" in group
    site = run("sites", "show", shown["site"]["hid"]).stdout
    assert "system:              Building desk: B-1042\n" in site
    assert "link:                Building desk <https://building.example/B-1042>\n" in site
    circuit = run("circuits", "show", "WAN 1").stdout
    assert "link:                Carrier portal <https://carrier.example/EC-1>\n" in circuit
    for command, known_as in (
        ("items", "sw-1"),
        ("groups", "stack-1"),
        ("sites", shown["site"]["hid"]),
        ("circuits", "WAN 1"),
    ):
        found = json.loads(run(command, "show", known_as, "--format", "json").stdout)
        assert [link["url"] for one in found["systems"] for link in one["links"]]


def test_the_ids_in_external_systems_are_listed(run, shown: dict[str, Any]) -> None:
    table = run("external-ids", "list").stdout.splitlines()
    assert table[0].split() == ["HID", "SYSTEM", "RECORD_TYPE", "RECORD", "EXTERNAL_ID"]
    assert table[1].endswith("Americas > Central > Site-2  B-1042")
    listed = run("external-ids", "list", "--filter", "record_type:eq:site", "--format", "csv")
    [row] = csv.DictReader(io.StringIO(listed.stdout))
    assert (row["system"], row["record_type"], row["external_id"]) == (
        "Building desk",
        "site",
        "B-1042",
    )
    systems = run("systems", "list", "--columns", "name,short_name,integration").stdout
    assert "Building desk   building-desk   linked" in systems
