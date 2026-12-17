"""The order in which a sentence names two records (P-383 (3)).

Pins today's answer for 0.9.27, so that the lane that orders the names in one place sees
each answer that moves. Two places are pinned.

`systems.registered()` says which records are registered with a system under one
identifier, and each of its three callers orders the records itself. `registered_as`, for
a row found by the identifier alone, orders them by what the sentence says of each, in
reverse and with case: so "the item site1-b" comes before "the item Site1-A", and "the item
site2-a" before "the item Site2-B". `known_now`, for a row whose HID names no record, puts
the items first, then orders by the name without case. `reported`, for a row found by its
HID, orders by the name without case. Where an item and a device group have the
identifier, both callers that meet that name the item first.

`contacts._circuits` lists the circuits that name a contact by what each is called, its
enterprise circuit ID or else its name, without case, then by the side, the carrier's
contact first, then by the role. It orders them in its query, which has a limit.
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker
from tests.api.test_circuits import Desk
from tests.api.test_files import Files
from tests.api.test_removal import _delete

SYSTEM = "Example vCenter"
KINDS = {
    "items": ("/items", "item", "item", "items"),
    "device_groups": ("/device-groups", "group", "device group", "device groups"),
}


def _other(kind: str) -> str:
    return "device_groups" if kind == "items" else "items"


def _record(make: Maker, kind: str, name: str) -> dict[str, Any]:
    return make.item(name=name) if kind == "items" else make.group(name, "stack")


def _known(files: Files, kind: str, record: dict[str, Any], ident: str) -> None:
    """Register a record under an identifier by a file: a person is refused an identifier
    that another record has (P-349), and a file is not."""
    holder = KINDS[kind][1]
    files.load("registrations", f"system,{holder},external_id\n{SYSTEM},{record['hid']},{ident}\n")


def _said(kind: str, name: str) -> str:
    return f"the {KINDS[kind][2]} {name}"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def system(make: Maker) -> dict[str, Any]:
    return make.post(
        "/external-systems", {"name": SYSTEM, "kind": "other", "integration": "registered"}
    )


# Pins today's answer for 0.9.27 (P-383 (3)).
@pytest.mark.parametrize("kind", list(KINDS))
def test_a_row_found_by_its_identifier_names_two_records_in_reverse_with_case(
    make: Maker, files: Files, system: dict[str, Any], kind: str
) -> None:
    """`registered_as`: two records of the other kind, and one of each kind."""
    other = _other(kind)
    for ident, names in (("node-1", ("site1-b", "Site1-A")), ("node-2", ("site2-a", "Site2-B"))):
        for name in names:
            _known(files, other, _record(make, other, name), ident)
    _known(files, kind, _record(make, kind, "site3-d"), "node-3")
    _known(files, other, _record(make, other, "site3-c"), "node-3")

    preview = files.preview(kind, "external_id\nnode-1\nnode-2\nnode-3\n", system=SYSTEM)

    under = "registered with the system under this"
    goes = f"what the system reports of it goes in a file of {KINDS[other][3]}"
    two = [_said(kind, "site3-d"), _said(other, "site3-c")]
    if kind == "device_groups":
        two.reverse()
    assert [row["reasons"] for row in preview["rows"]] == [
        [
            {
                "field": "external_id",
                "message": f"{_said(other, 'site1-b')} and {_said(other, 'Site1-A')} are "
                f"{under}: {goes}",
            }
        ],
        [
            {
                "field": "external_id",
                "message": f"{_said(other, 'site2-a')} and {_said(other, 'Site2-B')} are "
                f"{under}: {goes}",
            }
        ],
        # The item first, whichever kind the file is of.
        [{"field": "external_id", "message": f"{two[0]} and {two[1]} are {under}"}],
    ]


# Pins today's answer for 0.9.27 (P-383 (3)).
@pytest.mark.parametrize("kind", list(KINDS))
def test_a_row_whose_hid_names_no_record_names_two_records_by_kind_then_name(
    make: Maker, files: Files, system: dict[str, Any], admin: dict[str, str], kind: str
) -> None:
    """`known_now`: two records of the row's kind, and one of each kind."""
    gone = _record(make, kind, "site-old")
    _delete(make.client, admin, KINDS[kind][0], [gone["hid"]])
    made = {}
    for ident, held in (
        ("node-1", ((kind, "site1-b"), (kind, "Site1-A"))),
        ("node-2", ((kind, "site2-a"), (kind, "Site2-B"))),
        ("node-3", ((kind, "site3-d"), (_other(kind), "site3-c"))),
    ):
        for of, name in held:
            made[name] = _record(make, of, name)
            _known(files, of, made[name], ident)
    text = "".join(f"{gone['hid']},node-{number}\n" for number in (1, 2, 3))

    preview = files.preview(kind, f"hid,external_id\n{text}", mode="update", system=SYSTEM)

    def named(of: str, name: str) -> str:
        return f"{_said(of, name)} ({made[name]['hid']})"

    keep = f"leave only the right one registered, then give {SYSTEM} its HID"
    two = [named("items", "site3-d"), named("device_groups", "site3-c")]
    if kind == "device_groups":
        two = [named("items", "site3-c"), named("device_groups", "site3-d")]
    of_other = "a device group" if kind == "items" else "an item"
    assert [row["notes"] for row in preview["rows"]] == [
        [
            f"{named(kind, 'Site1-A')} and {named(kind, 'site1-b')} are registered with "
            f"{SYSTEM} as node-1: {keep}"
        ],
        [
            f"{named(kind, 'site2-a')} and {named(kind, 'Site2-B')} are registered with "
            f"{SYSTEM} as node-2: {keep}"
        ],
        [
            f"{two[0]} and {two[1]} are registered with {SYSTEM} as node-3: {keep}. What "
            f"{SYSTEM} reports of {of_other} goes in a file of {KINDS[_other(kind)][3]}"
        ],
    ]


# Pins today's answer for 0.9.27 (P-383 (3)).
@pytest.mark.parametrize("kind", list(KINDS))
def test_a_row_found_by_its_hid_names_the_two_records_that_have_its_identifier_by_name(
    make: Maker, files: Files, system: dict[str, Any], kind: str
) -> None:
    """`reported`: two other records of the row's kind."""
    mine = _record(make, kind, "site-mine")
    for ident, names in (("node-1", ("site1-b", "Site1-A")), ("node-2", ("site2-a", "Site2-B"))):
        for name in names:
            _known(files, kind, _record(make, kind, name), ident)
    text = f"hid,external_id\n{mine['hid']},node-1\n{mine['hid']},node-2\n"

    preview = files.preview(kind, text, mode="update", system=SYSTEM)

    under = "registered with the system under this"
    assert [row["reasons"] for row in preview["rows"]] == [
        [
            {
                "field": "external_id",
                "message": f"{_said(kind, 'Site1-A')} and {_said(kind, 'site1-b')} are {under}",
            }
        ],
        [
            {
                "field": "external_id",
                "message": f"{_said(kind, 'site2-a')} and {_said(kind, 'Site2-B')} are {under}",
            }
        ],
    ]


# Pins today's answer for 0.9.27 (P-383 (3)).
def test_the_circuits_of_a_contact_are_listed_by_what_each_is_called_without_case(
    client: TestClient, inventory: dict[str, str]
) -> None:
    """A circuit with an enterprise circuit ID is listed by it, and one without by its
    name: here the order by name alone, or by the ID first, or with case, would differ."""
    desk = Desk(client, inventory)
    room = desk.layout()["room"]
    kim = desk.contact("Kim Lee")
    side: dict[str, Any] = {"a_location_hid": room["hid"], "z_note": "carrier network"}
    circuits = [
        desk.circuit("Zulu backup", enterprise_circuit_id="AA-100", **side),
        desk.circuit("Mid link", **side),
        desk.circuit("Alpha internet", enterprise_circuit_id="ZZ-900", **side),
        desk.circuit("beta voice", **side),
        desk.circuit("Gamma video", **side),
    ]
    technical = {"contact_hid": kim["hid"], "role": "technical"}
    for circuit in circuits:
        desk.part(circuit, "contacts", {**technical, "side": "a"})
    # On one circuit, the contact also on the Z side, and as the carrier's contact.
    first = circuits[0]
    desk.part(first, "contacts", {**technical, "side": "z"})
    desk.part(first, "contacts", {"contact_hid": kim["hid"], "role": "account_manager"})

    found = desk.get(f"/contacts/{kim['hid']}/uses")["circuits"]["records"]

    assert [(one["label"], one["side"], one["role"]) for one in found] == [
        ("AA-100", None, "account_manager"),
        ("AA-100", "a", "technical"),
        ("AA-100", "z", "technical"),
        ("beta voice", "a", "technical"),
        ("Gamma video", "a", "technical"),
        ("Mid link", "a", "technical"),
        ("ZZ-900", "a", "technical"),
    ]
