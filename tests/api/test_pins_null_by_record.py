"""What a `PATCH` answers to null, and to a valid value, on each kind of record (P-383 (1)).

Pins today's answer for 0.9.27, so that the lane that marks `NOT_NULL` on each required
field whose read is never null sees at once if an answer moves that should not.
`test_pins_patch_null.py` tries each field on one record of each route. A mark that is
wrong shows only on a record whose state or kind leaves the field blank, or on one whose
only valid value the mark then refuses: in 0.9.25 `expected_online` and `quantity` were
marked so, and refused every value for some records.

So here each route that has such records is tried on one record of each kind: a capacity
line that adds, one that multiplies and one that counts people; a circuit with a network
at its Z side, with a note alone, with no carrier; an item with no lifecycle state, a
minor item, a draft and a retired one; a stack and a cluster; a contact's assignment that
stops inheritance; a person's and an agent's account; an external system of each level;
and others where the code reads a field by the kind of record. Each is a record of the
examples, as `hirdir admin load-examples` loads them, or one made beside them.

The table, `tests/pins/null_by_record.json`, says for each route, kind of record and field:
`read`, whether the record shows the field `blank` or with `a value`; `null`, what a
`PATCH` of null in that field alone answers; and `value`, what a `PATCH` of a valid value
answers: the value the record has, or, where it has none, the value of `VALUES`. An answer
is the status and what the refusal says of each field, or else: `cleared`, blank after;
`blank, as it was`; `kept`, the value it had; `set`, a value it did not have; `not shown`.
What changed is given its value back before the next field.

A field whose read is `blank` for some kind of record, or whose only valid value there is
null, is one that `NOT_NULL` must not mark.
"""

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.api.test_pins_patch_null import (
    BLANK,
    Body,
    Patcher,
    _first,
    _made,
    _patched,
    _rows,
    admin_client,  # noqa: F401 - the fixture of a client of the examples, as an Admin
    config,  # noqa: F401 - the fixture of a database that holds the examples
    examples_db,  # noqa: F401 - the fixture that config is given
)
from tests.conftest import ADMIN_CODE, sign_in

TABLE: dict[str, dict[str, dict[str, dict[str, str]]]] = json.loads(
    (Path(__file__).resolve().parents[1] / "pins" / "null_by_record.json").read_text(
        encoding="utf-8"
    )
)
SEEN = "2026-11-02T15:00:00Z"
Row = dict[str, Any]


def called(row: Row) -> Any:
    """Return what a row of a list is known by, for the tests of `CASES`."""
    for name in ("name", "hostname", "serial_number", "label", "number", "username", "title"):
        if row.get(name):
            return row[name]
    return None


def _is(name: str, **fields: Any) -> Callable[[Row], bool]:
    """Return the test of a row known by name, with these fields."""
    return lambda row: called(row) == name and all(row.get(k) == v for k, v in fields.items())


def _where(**fields: Any) -> Callable[[Row], bool]:
    return lambda row: all(row.get(k) == v for k, v in fields.items())


# Each kind of record of each route, and the test of the row its list shows.
CASES: dict[str, dict[str, Callable[[Row], bool]]] = {
    "/api/v1/capacity-lines/{hid}": {
        "a staff line that adds, which counts people": _is("Network engineer"),
        "a tool line that adds": _is("Automation and tooling"),
        "a line that multiplies": _where(effect="multiply"),
        "a demand line": _is("Organization transition"),
        "a draft line": _where(record_status="draft"),
        "a retired line": _where(record_status="retired"),
    },
    "/api/v1/capacity-records/{hid}": {
        "a week kept with no note": lambda row: row.get("note") is None,
    },
    "/api/v1/circuits/{hid}": {
        "a location at each side": _is("Site-1 to Site-2"),
        "a network at its Z side": _is("Site-1 MPLS"),
        "a note alone at its Z side, with a rate": _is("Site-2 internet"),
        "a note beside its A side's location, and a carrier with no ID": _is(
            "Site-2 to Site-1 dark fiber"
        ),
        "no carrier and no port": _is("Lab patch"),
        "a retired circuit": _where(record_status="retired"),
    },
    "/api/v1/circuits/{hid}/contacts/{link_hid}": {
        "a contact at a side": lambda row: row.get("side") == "a",
        "the carrier's contact": lambda row: row.get("side") is None,
    },
    "/api/v1/contact-assignments/{hid}": {
        "an assignment of a contact": _where(role="escalation"),
        "an assignment that stops inheritance": _where(stop_inheritance=True),
    },
    "/api/v1/contracts/{hid}": {
        "a contract in an agreement": _where(number="CON-2025-0001"),
        "a contract alone": _where(number="CON-2026-0107"),
        "a retired contract": _where(record_status="retired"),
    },
    "/api/v1/device-groups/{hid}": {
        "a stack whose status and master were seen": _is("site2-sw-core"),
        "a stack whose members were seen": _is("site2-sw-floor"),
        "a cluster": _is("site2-fw-edge"),
        "a controller domain": _is("site2-wireless"),
        "a retired cluster": _where(record_status="retired"),
    },
    "/api/v1/device-groups/{hid}/members/{member_hid}": {
        "a current member": lambda row: row.get("left_on") is None,
        "a member that left": lambda row: row.get("left_on") is not None,
    },
    "/api/v1/external-systems/{hid}": {
        "a general system": _where(integration="general", record_status="active"),
        "a linked system": _is("Building Desk"),
        "a registered system": _is("NetWatch"),
        "a retired system": _where(record_status="retired"),
    },
    "/api/v1/items/{hid}": {
        "an item in Prod with nothing seen": _is("site2-wlc-01"),
        "an item whose status and hardware were seen": _is("site2-sw-access-01"),
        "an item in Test, whose rule allows one disposition": _is("lab-sw-ex-01"),
        "an item in a state with no disposition": _is("site2-fw-oob-01"),
        "a minor item in a state that keeps its disposition, with none": _is("LIT0000X004"),
        "an item with no lifecycle state": _is("LQ0000X001"),
        "a draft item": _where(record_status="draft"),
        "a retired item": _where(record_status="retired"),
        "a virtual machine that runs on an item": _is("vm-1"),
        "a virtual machine seen on an item": _is("vm-2"),
    },
    "/api/v1/locations/{hid}": {
        "a location at a point of the map": lambda row: row.get("latitude") is not None,
        "a location with no point": _is("Room 201"),
        "a draft location": _where(record_status="draft"),
    },
    "/api/v1/owners/{hid}": {
        "an owner that is an exception": _is("Facilities Management"),
        "an owner that is not": _is("Network Engineering"),
    },
    "/api/v1/reference-files/{hid}": {
        "a link": _where(form="link"),
        "a file": _where(form="file"),
    },
    "/api/v1/sites/{hid}": {
        "a site at a point of the map": _is("Site-2"),
        "a site with no point": _is("Site-1"),
        "a draft site": _where(record_status="draft"),
    },
    "/api/v1/users/{hid}": {
        "a person": _is("kim"),
        "an agent": _is("kim-bot"),
        "a retired agent": _is("kim-old-bot"),
    },
}

# The fields tried on each route: those the contract shows with null and the server
# refuses null in for some record, and those marked already whose answer differs by record.
FIELDS: dict[str, list[str]] = {
    "/api/v1/capacity-lines/{hid}": [
        "applies_to",
        "category",
        "effect",
        "factor",
        "name",
        "quantity",
        "record_status",
        "share",
        "units_each",
    ],
    "/api/v1/capacity-records/{hid}": ["note"],
    "/api/v1/circuits/{hid}": [
        "a_location_hid",
        "carrier_hid",
        "cost_side",
        "name",
        "port_mbps",
        "production",
        "record_status",
        "z_group_hid",
        "z_location_hid",
        "z_note",
    ],
    "/api/v1/circuits/{hid}/contacts/{link_hid}": ["contact_hid", "priority", "role", "side"],
    "/api/v1/contact-assignments/{hid}": ["contact_hid", "priority", "role", "stop_inheritance"],
    "/api/v1/contracts/{hid}": [
        "ends_with_term",
        "number",
        "record_status",
        "status",
        "vendor_hid",
    ],
    "/api/v1/device-groups/{hid}": [
        "managed_as",
        "master_observed_at",
        "members_observed_at",
        "name",
        "observed_at",
        "record_status",
        "type",
    ],
    # A member that leaves is not brought back: so `left_on` comes last.
    "/api/v1/device-groups/{hid}/members/{member_hid}": ["joined_on", "role", "left_on"],
    "/api/v1/external-systems/{hid}": [
        "identifies",
        "integration",
        "kind",
        "name",
        "record_status",
        "shows_on",
    ],
    # An item given a disposition in a state that keeps it does not go back to none: so
    # `disposition` comes last.
    "/api/v1/items/{hid}": [
        "expected_online",
        "hardware_observed_at",
        "host_observed_at",
        "observed_at",
        "quantity",
        "record_status",
        "disposition",
    ],
    "/api/v1/locations/{hid}": [
        "latitude",
        "longitude",
        "name",
        "record_status",
        "ship_same_as_address",
    ],
    "/api/v1/owners/{hid}": ["exception_reason", "is_external", "label", "record_status"],
    "/api/v1/reference-files/{hid}": ["kind", "title", "url"],
    "/api/v1/sites/{hid}": [
        "latitude",
        "longitude",
        "name",
        "record_status",
        "region_hid",
        "ship_same_as_address",
    ],
    "/api/v1/users/{hid}": ["answerable_hid", "disabled", "kind", "username"],
}

POINT = Body(latitude="40.000000", longitude="-89.000000")


def _staff(patcher: Patcher, record: Row) -> list[str]:
    found = patcher.listed("/api/v1/capacity-lines", filter="category:eq:staff")
    return [found[0]["hid"]]


def _person(patcher: Patcher, record: Row) -> str:
    return next(one["hid"] for one in patcher.listed("/api/v1/users") if one["kind"] == "person")


# The valid value a field is sent where the record has none, by route and field. A
# function is given the Patcher and the record, and returns the value.
VALUES: dict[str, dict[str, Any]] = {
    "/api/v1/capacity-lines/{hid}": {
        "applies_to": _staff,
        "factor": "1.5",
        "share": "0.5",
        "quantity": "2",
        "units_each": "1",
    },
    "/api/v1/capacity-records/{hid}": {"note": "a correction"},
    "/api/v1/circuits/{hid}": {
        "a_location_hid": _first("/api/v1/locations"),
        "carrier_hid": _first("/api/v1/vendors"),
        "port_mbps": "100",
        "z_group_hid": _first("/api/v1/circuit-groups", filter="kind:eq:network"),
        "z_location_hid": _first("/api/v1/locations"),
        "z_note": "carrier network",
    },
    "/api/v1/circuits/{hid}/contacts/{link_hid}": {"side": "z"},
    "/api/v1/contact-assignments/{hid}": {"contact_hid": _first("/api/v1/contacts")},
    "/api/v1/device-groups/{hid}": {
        "managed_as": "members",
        "master_observed_at": SEEN,
        "members_observed_at": SEEN,
        "observed_at": SEEN,
    },
    "/api/v1/device-groups/{hid}/members/{member_hid}": {
        "left_on": lambda _, record: record["joined_on"]
    },
    "/api/v1/external-systems/{hid}": {"shows_on": ["items"]},
    "/api/v1/items/{hid}": {
        "disposition": "Spare",
        "expected_online": True,
        "hardware_observed_at": SEEN,
        "host_observed_at": SEEN,
        "observed_at": SEEN,
    },
    "/api/v1/locations/{hid}": {"latitude": POINT, "longitude": POINT},
    "/api/v1/owners/{hid}": {"exception_reason": "Runs a network of its own"},
    "/api/v1/reference-files/{hid}": {"url": "https://example.com/datasheet.pdf"},
    "/api/v1/sites/{hid}": {"latitude": POINT, "longitude": POINT},
    "/api/v1/users/{hid}": {"answerable_hid": _person},
}
# How a value that a record has is sent back, where its read is not what a change takes.
SENT_BACK: dict[str, dict[str, Callable[[Any], Any]]] = {
    "/api/v1/capacity-lines/{hid}": {"applies_to": lambda read: [one["hid"] for one in read]},
}
# What a `PATCH` of a route must give beside the field it sends: a correction of a week of
# the capacity balance says why.
ALONG = {"/api/v1/capacity-records/{hid}": {"note": "a correction"}}


class Finder(Patcher):
    """A Patcher that lists the members that have left a group too, and the retired
    accounts."""

    def listed(self, path: str, **params: Any) -> list[Row]:
        return super().listed(path, **{"include_past": True, "retired": "yes", **params})

    def patch(self, at: str, version: int, body: dict[str, Any]) -> Any:
        body = {"row_version": version, **ALONG.get(self.path, {}), **body}
        return self.client.patch(at, json=body, headers=self.headers)


def _answer(before: Row, response: Any, field: str) -> str:
    """Say what a `PATCH` of one field did."""
    if response.status_code != 200:
        problem = response.json()
        said = "; ".join(f"{one['field']}: {one['message']}" for one in problem["errors"])
        return f"{response.status_code} {said or problem['detail']}"
    after = response.json()
    if field not in after:
        return "not shown"
    was, now = before.get(field), after[field]
    if now in BLANK:
        return "blank, as it was" if was in BLANK else "cleared"
    return "kept" if now == was else "set"


def _send(finder: Finder, list_path: str, at: str, field: str, value: Any) -> str:
    """Send one field, say what became of it, and give the record back what changed. Where
    it cannot be given back, say why: the record keeps the change."""
    before = finder.read(list_path, at)
    body = value if isinstance(value, Body) else {field: value}
    response = finder.patch(at, before["row_version"], body)
    said = _answer(before, response, field)
    if response.status_code != 200:
        return said
    after = response.json()
    back = SENT_BACK.get(finder.path, {})
    moved = {
        name: back.get(name, lambda read: read)(before.get(name))
        for name in finder.fields
        if after.get(name) != before.get(name) and name not in ALONG.get(finder.path, {})
    }
    if moved:
        restored = finder.patch(at, after["row_version"], moved)
        if restored.status_code != 200:
            return f"{said}, and not given back: {_answer(after, restored, field)}"
    return said


def _value(finder: Finder, record: Row, field: str) -> Any:
    """Return the valid value a field is sent: the one the record has, or else one of
    `VALUES`."""
    held = record.get(field)
    if held not in BLANK:
        return SENT_BACK.get(finder.path, {}).get(field, lambda read: read)(held)
    value = VALUES[finder.path][field]
    return value(finder, record) if callable(value) else value


def _more(client: TestClient, headers: dict[str, str], path: str) -> None:
    """Make the records of a kind that the examples have none of, beyond those that
    `test_pins_patch_null._made` makes."""

    def get(at: str, **params: Any) -> Any:
        response = client.get(at, params={"limit": 1000, **params}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def post(at: str, body: dict[str, Any], expect: int = 201) -> Any:
        response = client.post(at, json=body, headers=headers)
        assert response.status_code == expect, response.text
        return response.json()

    def retire(base: str, test: Callable[[Row], bool]) -> None:
        found = next(one for one in _rows(get(base, include_drafts=True)) if test(one))
        version = get(f"{base}/{found['hid']}")["row_version"]
        post(f"{base}/{found['hid']}/retire", {"row_version": version}, 200)

    base = path[: path.index("{") - 1]
    if path == "/api/v1/capacity-lines/{hid}":
        retire(base, _is("Escalation partner"))
    elif path == "/api/v1/circuits/{hid}":
        room = _rows(get("/api/v1/locations"))[0]["hid"]
        post(base, {"name": "Lab patch", "a_location_hid": room, "z_note": "the lab bench"})
        post(base, {"name": "Old link", "a_location_hid": room, "z_note": "carrier network"})
        retire(base, _is("Old link"))
    elif path == "/api/v1/circuits/{hid}/contacts/{link_hid}":
        circuit = next(
            one for one in _rows(get("/api/v1/circuits")) if called(one) == "Site-2 internet"
        )
        contact = _rows(get("/api/v1/contacts"))[0]["hid"]
        post(
            f"{base}/{circuit['hid']}/contacts", {"contact_hid": contact, "role": "account_manager"}
        )
    elif path == "/api/v1/contracts/{hid}":
        retire(base, _where(number="PAN-2026-0042"))
    elif path == "/api/v1/device-groups/{hid}":
        post(base, {"name": "site2-old-cluster", "type": "cluster", "members": []})
        retire(base, _is("site2-old-cluster"))
    elif path == "/api/v1/device-groups/{hid}/members/{member_hid}":
        group = next(one for one in _rows(get(base)) if called(one) == "site2-fw-edge")
        members = _rows(get(f"{base}/{group['hid']}/members"))
        member = members[-1]
        body = {"row_version": member["row_version"], "left_on": member["joined_on"]}
        response = client.patch(
            f"{base}/{group['hid']}/members/{member['hid']}", json=body, headers=headers
        )
        assert response.status_code == 200, response.text
    elif path == "/api/v1/external-systems/{hid}":
        post(base, {"name": "Old Wiki", "kind": "other", "integration": "general"})
        retire(base, _is("Old Wiki"))
    elif path == "/api/v1/items/{hid}":
        retire(base, _is("site2-phone-03"))
    elif path == "/api/v1/locations/{hid}":
        room = next(one for one in _rows(get(base)) if called(one) == "Room 102")
        body = {
            "row_version": room["row_version"],
            "latitude": "40.000000",
            "longitude": "-89.000000",
        }
        response = client.patch(f"{base}/{room['hid']}", json=body, headers=headers)
        assert response.status_code == 200, response.text
    elif path == "/api/v1/reference-files/{hid}":
        item = _rows(get("/api/v1/items"))[0]["hid"]
        response = client.post(
            base,
            params={"file_name": "plan.pdf", "attach_to": [item], "title": "Plan", "kind": "other"},
            content=b"%PDF-1.4 a plan",
            headers=headers,
        )
        assert response.status_code == 201, response.text
    elif path == "/api/v1/users/{hid}":
        kim = next(one for one in _rows(get(base, retired="yes")) if one["username"] == "kim")
        made = post(
            base,
            {
                "username": "kim-old-bot",
                "kind": "agent",
                "role": "viewer",
                "answerable_hid": kim["hid"],
            },
        )
        agent = made["user"]
        post(f"{base}/{agent['hid']}/retire", {"row_version": agent["row_version"]}, 200)


def observe(client: TestClient, path: str) -> dict[str, dict[str, dict[str, str]]]:
    """Return, for each kind of record of a route, what null and a valid value do in each
    field of `FIELDS`."""
    headers = sign_in(client, "ada", ADMIN_CODE)
    if path != "/api/v1/capacity-records/{hid}":
        _made(client, headers, path)
    else:
        response = client.post("/api/v1/capacity-records", json={}, headers=headers)
        assert response.status_code == 201, response.text
    _more(client, headers, path)
    fields = _patched(cast(FastAPI, client.app).openapi())[path]
    finder = Finder(client, headers, path, fields)
    found = {}
    for case, test in CASES[path].items():
        list_path, at, _ = next(one for one in finder.records if test(one[2]))
        record = finder.read(list_path, at)
        found[case] = {
            field: {
                "read": "blank" if record.get(field) in BLANK else "a value",
                "null": _send(finder, list_path, at, field, None),
                "value": _send(finder, list_path, at, field, _value(finder, record, field)),
            }
            for field in FIELDS[path]
        }
    return found


# Pins today's answer for 0.9.27 (P-383 (1)).
@pytest.mark.parametrize("path", list(CASES))
def test_a_patch_answers_null_and_a_valid_value_on_each_kind_of_record(
    admin_client: TestClient,  # noqa: F811
    path: str,
) -> None:
    assert sorted(CASES) == sorted(TABLE), "a route was added to the table or taken from it"
    found = observe(admin_client, path)
    assert list(found) == list(TABLE[path]), "a kind of record was added or taken away"
    wrong = {
        case: {
            field: (TABLE[path].get(case, {}).get(field), answers.get(field))
            for field in {*answers, *TABLE[path].get(case, {})}
            if TABLE[path].get(case, {}).get(field) != answers.get(field)
        }
        for case, answers in found.items()
    }
    wrong = {case: fields for case, fields in wrong.items() if fields}
    assert not wrong, wrong
