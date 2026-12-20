"""A file's `!clear` is refused, as the API refuses null, in a field that always has a
value (P-381 (1)): each yes or no field, `true or false`, and an external system's
`kind`, a capacity line's `effect` and an address's `role`, `must not be blank`. A
blank cell leaves the field out, as before."""

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient

from hirdir.domain.errors import REQUIRED
from tests.api.inventory import API, Maker
from tests.api.test_files import Files, counts

YES_OR_NO = "true or false"
BLANK = "must not be blank"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _owner(make: Maker) -> str:
    return make.owner("Network Engineering")["hid"]


def _site(make: Maker) -> str:
    return make.site("Site-2", make.region("Americas"))["hid"]


def _assignment(make: Maker) -> str:
    region = make.region("Americas")
    return make.assign(make.contact("Kim Lee"), "technical", region_hid=region["hid"])["hid"]


def _contract(make: Maker) -> str:
    return make.post("/contracts", {"number": "CON-0001", "vendor_hid": make.vendor()["hid"]})[
        "hid"
    ]


def _coverage(make: Maker) -> str:
    contract = _contract(make)
    item = make.item(hostname="site2-sw-1")
    body = {"items": [{"item_hid": item["hid"]}]}
    make.post(f"/contracts/{contract}/coverage", body)
    return make.get(f"/contracts/{contract}/coverage")["items"][0]["hid"]


def _address(make: Maker) -> str:
    return make.address(make.item(hostname="site2-sw-1"), "192.0.2.10")["hid"]


def _entry(make: Maker) -> str:
    return make.entry(make.vendor())["hid"]


def _system(make: Maker) -> str:
    return make.post("/external-systems", {"name": "Example Monitor"})["hid"]


def _circuit(make: Maker) -> str:
    room = make.layout()["room"]["hid"]
    body = {"name": "Site-2 internet", "a_location_hid": room, "z_note": "carrier network"}
    return make.post("/circuits", body)["hid"]


def _line(make: Maker) -> str:
    body = {"side": "supply", "category": "staff", "name": "Network engineer"}
    return make.post("/capacity-lines", {**body, "quantity": "3", "units_each": "1.0"})["hid"]


def _network(make: Maker) -> str:
    return make.network("Red")["hid"]


def _agreement(make: Maker) -> str:
    return make.post("/agreements", {"name": "Example Cover", "vendor_hid": make.vendor()["hid"]})[
        "hid"
    ]


def _request(make: Maker) -> str:
    return make.post("/purchase-requests", {"reference": "PR-0001"})["hid"]


def _registration(make: Maker) -> str:
    system = {"name": "Example Monitor", "kind": "monitoring", "integration": "registered"}
    body = {"system_hid": make.post("/external-systems", system)["hid"]}
    return make.post(
        "/registrations", {**body, "item_hid": make.item(hostname="site2-sw-1")["hid"]}
    )["hid"]


CASES: list[tuple[str, str, Callable[[Maker], str], str]] = [
    ("owners", "is_external", _owner, YES_OR_NO),
    ("sites", "ship_same_as_address", _site, YES_OR_NO),
    ("contact_assignments", "stop_inheritance", _assignment, YES_OR_NO),
    ("contracts", "ends_with_term", _contract, YES_OR_NO),
    ("contracts", "next_with_agreement", _contract, YES_OR_NO),
    ("contract_coverage", "left_service", _coverage, YES_OR_NO),
    ("addresses", "is_primary", _address, YES_OR_NO),
    ("catalog_entries", "do_not_renew", _entry, YES_OR_NO),
    ("circuits", "production", _circuit, YES_OR_NO),
    ("addresses", "role", _address, REQUIRED),
    ("external_systems", "kind", _system, REQUIRED),
    ("capacity_lines", "effect", _line, REQUIRED),
    # Where a clear set a status or a kind of its own (P-381 (1), the safest reading).
    ("networks", "kind", _network, REQUIRED),
    ("agreements", "status", _agreement, REQUIRED),
    ("contracts", "status", _contract, REQUIRED),
    ("purchase_requests", "status", _request, REQUIRED),
    ("registrations", "status", _registration, REQUIRED),
]


@pytest.mark.parametrize(("entity", "column", "made", "said"), CASES)
def test_a_clear_is_refused_in_a_field_that_always_has_a_value(
    make: Maker,
    files: Files,
    entity: str,
    column: str,
    made: Callable[[Maker], str],
    said: str,
) -> None:
    hid = made(make)
    (row,) = files.preview(entity, f"hid,{column}\n{hid},!clear\n", mode="update")["rows"]
    assert (row["outcome"], row["reasons"]) == ("rejected", [{"field": column, "message": said}])
    # A blank cell leaves the field out, and the row changes nothing.
    left = files.preview(entity, f"hid,{column}\n{hid},\n", mode="update")
    assert counts(left["job"]) == (0, 0, 1, 0), left["rows"]


def test_the_api_refuses_null_in_the_same_fields(make: Maker, client: TestClient) -> None:
    """What the file now does is what the API did already: a `PATCH` with null there is a
    `422` with the same words (P-373 (7))."""
    hid = _address(make)
    now = make.get(f"/addresses/{hid}")
    response = client.patch(
        f"{API}/addresses/{hid}",
        json={"row_version": now["row_version"], "is_primary": None, "role": None},
        headers=make.headers,
    )
    assert response.status_code == 422, response.text
    told = {one["field"]: one["message"] for one in response.json()["errors"]}
    assert told == {"is_primary": YES_OR_NO, "role": REQUIRED}


def _owner_member(make: Maker) -> str:
    owner, person = make.owner(), make.contact("Kim Lee")
    return make.post(f"/owners/{owner['hid']}/members", {"contact_hid": person["hid"]})["hid"]


def _group_member(make: Maker) -> str:
    stack = make.stack("site2-stack", [make.item(hostname="site2-sw-1")])
    return make.members(stack)[0]["hid"]


@pytest.mark.parametrize(
    ("entity", "column", "made", "said"),
    [
        ("owner_members", "owner", _owner_member, "remove this member and add the other"),
        ("owner_members", "contact", _owner_member, "remove this member and add the other"),
        ("device_group_members", "group", _group_member, "end this membership and add the other"),
        ("device_group_members", "item", _group_member, "end this membership and add the other"),
    ],
)
def test_a_clear_of_what_a_member_is_of_is_refused(
    make: Maker,
    files: Files,
    entity: str,
    column: str,
    made: Callable[[Maker], str],
    said: str,
) -> None:
    """What a member is of always has a value: a clear in it names none, and is refused
    as a change of it, where it was a server error (P-381 (1))."""
    hid = made(make)
    (row,) = files.preview(entity, f"hid,{column}\n{hid},!clear\n", mode="update")["rows"]
    assert (row["outcome"], row["reasons"]) == ("rejected", [{"field": column, "message": said}])


@pytest.mark.parametrize("kind", ["contracts", "agreements"])
def test_a_renewal_reads_a_null_status_as_left_out(make: Maker, kind: str) -> None:
    """A renewal makes a new term, as a row that makes a record does, where a clear leaves a
    field out: null in its status is left out, as the contract says. In force at once, the
    term is active; kept as the next term, the present status stays (P-381 (1))."""
    vendor = make.vendor()["hid"]
    named = {"contracts": {"number": "CON-0001"}, "agreements": {"name": "Example Cover"}}[kind]
    term = {"starts_on": "2025-01-01", "ends_on": "2025-12-31", "status": "renewal_pending"}
    made = make.post(f"/{kind}", {**named, "vendor_hid": vendor, **term})
    renewed = make.post(
        f"/{kind}/{made['hid']}/renew",
        {"row_version": made["row_version"], "ends_on": "2026-12-31", "status": None},
        200,
    )
    assert (renewed["ends_on"], renewed["status"]) == ("2026-12-31", "active")
    make.patch(f"/{kind}/{made['hid']}", {"row_version": renewed["row_version"], **term})
    now = make.get(f"/{kind}/{made['hid']}")
    ahead = {"starts_on": "2099-01-01", "ends_on": "2099-12-31", "status": None}
    later = make.post(
        f"/{kind}/{made['hid']}/renew", {"row_version": now["row_version"], **ahead}, 200
    )
    assert (later["next_term"]["starts_on"], later["status"]) == ("2099-01-01", "renewal_pending")
