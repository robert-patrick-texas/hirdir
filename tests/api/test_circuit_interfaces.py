"""The interface a circuit lands on (P-330, P-351): on each device of a circuit, in the
record of an item and of a group, in files, kept as it is typed and compared by one rule
(P-331)."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import errors
from tests.api.test_circuits import Desk
from tests.api.test_files import Files, changes, counts, table


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    return Desk(client, inventory)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def wired(desk: Desk) -> dict[str, dict[str, Any]]:
    """A circuit between two sites, a router, and a pair of routers in a group."""
    places = desk.places()
    entry = desk.entry(desk.vendor("Cisco"), pid="C8300-1N1S-6T")
    routers = [
        desk.item(
            catalog_entry_hid=entry["hid"], serial_number=f"FDO0000R00{one}", hostname=f"rtr-0{one}"
        )
        for one in (1, 2)
    ]
    return {
        "circuit": desk.circuit(
            "Site-2 to Site-3",
            enterprise_circuit_id="EC-0007",
            a_location_hid=places["room"]["hid"],
            z_location_hid=places["annex"]["hid"],
        ),
        "router": routers[0],
        "spare": routers[1],
        "pair": desk.group("rtr-pair", "cluster", []),
    }


def _connect(desk: Desk, wired: dict[str, Any], expect: int = 201) -> Any:
    return desk.part(
        wired["circuit"],
        "devices",
        {
            "devices": [
                {"item_hid": wired["router"]["hid"], "side": "a", "interface": " Gi0/0/1 "},
                {"group_hid": wired["pair"]["hid"], "side": "z", "interface": "Te1/1/1.100"},
            ]
        },
        expect,
    )


def test_a_device_has_its_interface_as_typed_and_its_record_lists_it(
    desk: Desk, wired: dict[str, dict[str, Any]]
) -> None:
    made = _connect(desk, wired)
    assert [one["interface"] for one in made] == ["Gi0/0/1", "Te1/1/1.100"]
    assert [one["interface"] for one in desk.again(wired["circuit"])["devices"]] == [
        "Gi0/0/1",
        "Te1/1/1.100",
    ]
    for path, interface in (
        (f"/items/{wired['router']['hid']}", "Gi0/0/1"),
        (f"/device-groups/{wired['pair']['hid']}", "Te1/1/1.100"),
    ):
        (listed,) = desk.get(path)["circuits"]
        assert (listed["name"], listed["interface"]) == ("Site-2 to Site-3", interface)
    # Two circuits may land on one port.
    second = desk.circuit("Second", a_location_hid=wired["circuit"]["a_location_hid"], z_note="x")
    device = {"item_hid": wired["router"]["hid"], "side": "a", "interface": "Gi0/0/1"}
    desk.part(second, "devices", {"devices": [device]})
    # A change by hand is kept as it is typed, also where it spells the same port.
    path = f"/circuits/{wired['circuit']['hid']}/devices/{made[0]['hid']}"
    changed = desk.patch(
        path, {"row_version": made[0]["row_version"], "interface": "GigabitEthernet0/0/1"}
    )
    assert changed["interface"] == "GigabitEthernet0/0/1"
    event = desk.audit(record_type="circuit_device", record_hid=made[0]["hid"])[0]
    assert event["changes"] == [
        {"field": "interface", "old": "Gi0/0/1", "new": "GigabitEthernet0/0/1"}
    ]
    cleared = desk.patch(path, {"row_version": changed["row_version"], "interface": " "})
    assert cleared["interface"] is None
    too_long = {"row_version": cleared["row_version"], "interface": "1" * 101}
    assert "interface" in errors(desk.patch(path, too_long, 422))


def test_a_replacement_hands_on_the_interface_with_the_connection(
    desk: Desk, wired: dict[str, dict[str, Any]]
) -> None:
    _connect(desk, wired)
    router, spare = wired["router"], wired["spare"]
    desk.post(
        f"/items/{router['hid']}/replace",
        {"row_version": router["row_version"], "reason": "rma", "new_item_hid": spare["hid"]},
    )
    (handed,) = desk.get(f"/items/{spare['hid']}")["circuits"]
    assert (handed["side"], handed["interface"]) == ("a", "Gi0/0/1")


HEAD = "circuit,side,item,group,interface"


def test_a_file_that_spells_the_same_port_another_way_changes_nothing(
    desk: Desk, files: Files, wired: dict[str, dict[str, Any]]
) -> None:
    files.load(
        "circuit_devices", f"{HEAD}\nEC-0007,a,rtr-01,,Gi0/0/1\nEC-0007,z,,rtr-pair,Te1/1/1\n"
    )
    for spelled in ("GigabitEthernet0/0/1", "gi 0/0/1", "Gi0/0/1", ""):
        same = files.preview("circuit_devices", f"{HEAD}\nEC-0007,a,rtr-01,,{spelled}\n")
        assert counts(same["job"]) == (0, 0, 1, 0), (spelled, same["rows"])
    other = files.preview(
        "circuit_devices",
        f"{HEAD}\nEC-0007,a,rtr-01,,Gi0/0/1.100\nEC-0007,z,,rtr-pair,!clear\n",
    )
    assert [changes(row) for row in other["rows"]] == [
        {"interface": ("Gi0/0/1", "Gi0/0/1.100")},
        {"interface": ("Te1/1/1", None)},
    ]
    files.apply(other)
    assert [one["interface"] for one in desk.again(wired["circuit"])["devices"]] == [
        "Gi0/0/1.100",
        None,
    ]
    # One that had none is given the name as the file has it.
    files.load("circuit_devices", f"{HEAD}\nEC-0007,z,,rtr-pair,gi 0/0/2\n")
    exported = table(files.export("circuit_devices", own_values=True))
    assert [row["interface"] for row in exported] == ["Gi0/0/1.100", "gi 0/0/2"]


def test_an_export_is_filtered_by_an_interface_in_any_spelling(
    desk: Desk, files: Files, wired: dict[str, dict[str, Any]]
) -> None:
    _connect(desk, wired)

    def found(condition: str) -> list[str]:
        rows = table(files.export("circuit_devices", filter=f"interface:{condition}"))
        return [row["interface"] for row in rows]

    assert found("eq:GigabitEthernet 0/0/1") == ["Gi0/0/1"]
    assert found("prefix:te1/1/1") == ["Te1/1/1.100"]
    assert found("contains:/1") == ["Gi0/0/1", "Te1/1/1.100"]
    assert found("empty:false") == ["Gi0/0/1", "Te1/1/1.100"]
    refused = files.refused_export("circuit_devices", filter="interface:regex:^gi")
    assert "interface does not take regex" in errors(refused)["filter"]
