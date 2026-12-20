"""What a `PATCH` does with null in each field of a record (P-373 (7)).

Pins the answer of 0.9.25 (P-370), where a `PATCH` reads null alike for every record
(P-373 (7)): a clear for an optional field, and a 422 for one that always has a value,
which says "true or false" for a yes or no and "required" for any other. It
leaves out the routes of the signed-in person's own records, which have no list to find
one in.

Each route is tried on the records of the examples, as `hirdir admin load-examples` loads
them, and on a few made beside them. Each field is sent as null by itself, by an Admin, to
a record that has a value in it, so that a clear and a keep differ: the one of its kind
that has the most of the fields its `PATCH` takes, or else the first other that has one.
Where none has, the first is given the value of `FILL` before. What changed is given its
value back before the next field. The table, `tests/pins/patch_null.json`, says for each
route and field: `cleared` where it has no value after; `kept` where the request was
answered 200 and the value stayed; `set to` and the value, where it was answered 200 and
the field took another value; `not shown` where the answer does not hold the field; or the
status and what the refusal says of each field. None may be `blank, as it was`, which a
field with no value before its null would be.

No field is `kept` or `set to` a value since round 2 of 0.9.25, but one: `item` of a member
of a device group, which is no field of the membership but what the item is to have as it
leaves. Null there is none, as when it is left out, and the answer's `item` is the member's.
"""

import json
import re
import shutil
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from hirdir.config import Config
from hirdir.db.engine import make_engine, make_sessions
from hirdir.domain import accounts, audit
from hirdir.io import examples
from tests.conftest import ADMIN_CODE, application, sign_in

TABLE: dict[str, dict[str, str]] = json.loads(
    (Path(__file__).resolve().parents[1] / "pins" / "patch_null.json").read_text(encoding="utf-8")
)
# The routes of the signed-in person's own records, which have no list to find one in:
# they change a contact and an operator by the rules of `PATCH /contacts/{hid}` and
# `PATCH /operators/{hid}`, which the table holds.
CHANGED = re.compile(r"^/api/v1/auth/me/")
NAMED = re.compile(r"\{[a-z_]+\}")
# What a `PATCH` of a route must give beside the field it sends: a correction of a week of
# the capacity balance says why.
ALONG = {"/api/v1/capacity-records/{hid}": {"note": "a correction"}}
HID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}")
# What a list or a record shows for a field that has no value.
BLANK: tuple[Any, ...] = (None, [], "")


@pytest.fixture(scope="module")
def examples_db(tmp_path_factory: pytest.TempPathFactory, migrated: Path) -> Path:
    """A database with the examples loaded: made once, and copied for each test."""
    folder = tmp_path_factory.mktemp("examples")
    made = Config(state_dir=folder)
    assert made.database_path is not None
    shutil.copyfile(migrated, made.database_path)
    engine = make_engine(made.database_url)
    with make_sessions(engine)() as db:
        examples.load(db, examples.folder())
        user, _ = accounts.create_user(db, audit.SYSTEM, username="ada", access_code=ADMIN_CODE)
        accounts.grant_role(db, audit.SYSTEM, role="admin", user_hid=user.hid)
        db.commit()
    engine.dispose()
    return made.database_path


@pytest.fixture
def config(tmp_path: Path, examples_db: Path) -> Config:
    config = Config(state_dir=tmp_path, trusted_proxies=("testclient",))
    assert config.database_path is not None
    shutil.copyfile(examples_db, config.database_path)
    return config


@pytest.fixture
def admin_client(config: Config, built: tuple[FastAPI, Config]) -> Iterator[TestClient]:
    """A client of the examples, signed in as their Admin."""
    app = application(config, built)
    with TestClient(app) as client:
        yield client
    app.state.engine.dispose()


def _patched(spec: dict[str, Any]) -> dict[str, list[str]]:
    """Return each route that `PATCH` changes a record by, with the fields it takes."""
    found = {}
    for path, ways in spec["paths"].items():
        if "patch" not in ways or CHANGED.search(path):
            continue
        body = ways["patch"]["requestBody"]["content"]["application/json"]["schema"]
        schema = spec["components"]["schemas"][body["$ref"].rsplit("/", 1)[-1]]
        found[path] = [name for name in schema["properties"] if name != "row_version"]
    return found


def _rows(answer: Any) -> list[dict[str, Any]]:
    return answer.get("items", []) if isinstance(answer, dict) else answer


class Patcher:
    """Sends a `PATCH` of null field by field to the records of a route."""

    def __init__(self, client: TestClient, headers: dict[str, str], path: str, fields: list[str]):
        self.client, self.headers, self.fields, self.path = client, headers, fields, path
        self.records = self._records(path)

    def get(self, path: str, **params: Any) -> Any:
        response = self.client.get(path, params=params, headers=self.headers)
        if response.status_code == 422 and params:
            response = self.client.get(path, headers=self.headers)
        return response.json() if response.status_code == 200 else None

    def listed(self, path: str, **params: Any) -> list[dict[str, Any]]:
        every = {"include_archived": True, "include_drafts": True, **params}
        return _rows(self.get(path, limit=1000, **every) or [])

    def _records(self, path: str) -> list[tuple[str, str, dict[str, Any]]]:
        """Return each record of the route, as its list shows it, with the list it is read
        from and its own path: the one that has the most of the fields first."""
        names = NAMED.findall(path)
        parent = path[: path.index(names[0]) - 1]
        candidates = [(parent, f"{parent}/{one['hid']}", one) for one in self.listed(parent)]
        if len(names) == 2:
            child = path[path.index(names[0]) + len(names[0]) : path.index(names[1]) - 1]
            candidates = [
                (f"{at}{child}", f"{at}{child}/{one['hid']}", one)
                for _, at, _ in candidates
                for one in self.listed(f"{at}{child}")
            ]
        assert candidates, f"the examples have no record of {path}"
        return sorted(candidates, key=lambda found: self._filled(found[2]), reverse=True)

    def _filled(self, record: dict[str, Any]) -> tuple[int, str]:
        """Return how many of the fields a record has, as its list shows it, and then what
        they hold with no HID, which the examples are given anew each time they are
        loaded."""
        given = {name: record.get(name) for name in self.fields}
        count = sum(1 for value in given.values() if value not in BLANK)
        return count, HID.sub("", json.dumps(given, sort_keys=True, default=str))

    def read(self, list_path: str, at: str) -> dict[str, Any]:
        hid = at.rsplit("/", 1)[1]
        record = self.get(at) if list_path.count("/") == 3 else None
        if record is None:
            # A member that has left the group is listed with the past ones.
            listed = self.listed(list_path, include_past=True)
            record = next((one for one in listed if one["hid"] == hid), None)
        assert record is not None, at
        return record

    def patch(self, at: str, version: int, body: dict[str, Any]) -> Any:
        body = {"row_version": version, **ALONG.get(self.path, {}), **body}
        return self.client.patch(at, json=body, headers=self.headers)

    def _holding(self, field: str) -> tuple[str, str, bool]:
        """Return the record to send a field as null to: the first that has a value in it.
        Where none has, it is the first, given the value of `FILL` first. Say which."""
        for list_path, at, row in self.records:
            if row.get(field) not in BLANK:
                return list_path, at, False
        list_path, at, _ = self.records[0]
        value = FILL.get(self.path, {}).get(field)
        if value is None:
            # A field that no answer shows.
            return list_path, at, False
        record = self.read(list_path, at)
        value = value(self, record) if callable(value) else value
        body = value if isinstance(value, Body) else {field: value}
        filled = self.patch(at, record["row_version"], body)
        assert filled.status_code == 200, (self.path, field, filled.text)
        assert filled.json().get(field) not in BLANK, (self.path, field, filled.text)
        return list_path, at, True

    def null(self, field: str) -> str:
        """Send one field as null, say what became of it, and give it its value back."""
        list_path, at, filled = self._holding(field)
        before = self.read(list_path, at)
        answer = self.patch(at, before["row_version"], {field: None})
        if answer.status_code != 200:
            problem = answer.json()
            said = "; ".join(f"{one['field']}: {one['message']}" for one in problem["errors"])
            return f"{answer.status_code} {said or problem['detail']}"
        after = answer.json()
        if field not in after:
            return "not shown"
        if before.get(field) in BLANK:
            return "blank, as it was"
        if after[field] == before[field]:
            return "kept"
        said = "cleared" if after[field] in BLANK else f"set to {json.dumps(after[field])}"
        if filled and said == "cleared":
            # Blank again, as the examples have it.
            return said
        # What goes with the field moves with it: the position of an item with the item it
        # is in, and the PID with the vendor and the serial number that were seen.
        moved = [name for name in self.fields if after.get(name) != before.get(name)]
        back = {name: before.get(name) for name in moved}
        restored = self.patch(at, after["row_version"], back)
        assert restored.status_code == 200, (field, restored.text)
        return said


class Body(dict[str, Any]):
    """The fields that give a field its value together, as a latitude with a longitude."""


def _first(path: str, key: str = "hid", **params: Any) -> Callable[[Patcher, dict[str, Any]], str]:
    """Return what gives the HID, or another field, of the first record of a list that the
    record does not name already."""

    def first(patcher: Patcher, record: dict[str, Any]) -> str:
        held = {value for value in record.values() if isinstance(value, str)}
        found = _rows(patcher.get(path, limit=100, **params) or [])
        return next(one[key] for one in found if one["hid"] not in held)

    return first


def _tags(patcher: Patcher, record: dict[str, Any]) -> list[str]:
    return [_first("/api/v1/tags", "label")(patcher, record)]


A_NOTE = "a note"
TAGS = _tags
# The value a field is given first where no record of its route has one, by route and
# field, so that a clear and a keep differ. A function is given the Patcher and the record,
# and returns the value.
FILL: dict[str, dict[str, Any]] = {
    "/api/v1/agreements/{hid}": {"notes": A_NOTE, "tags": TAGS},
    "/api/v1/capacity-lines/{hid}": {
        "region_hid": _first("/api/v1/regions"),
        "starts_on": "2026-01-01",
        "ends_on": "2027-12-31",
    },
    "/api/v1/catalog-entries/{hid}": {
        "description": "A switch of 48 ports",
        "platform": "cisco_ios",
    },
    "/api/v1/circuit-groups/{hid}": {"notes": A_NOTE, "tags": TAGS},
    "/api/v1/circuits/{hid}": {
        "description": "A link between two rooms",
        "a_disconnected_on": "2027-12-31",
        "z_activated_on": "2026-02-01",
        "z_disconnected_on": "2027-12-31",
        "support_weight": "2",
    },
    "/api/v1/circuits/{hid}/carriers/{link_hid}": {"notes": A_NOTE},
    "/api/v1/circuits/{hid}/costs/{line_hid}": {"notes": A_NOTE},
    "/api/v1/circuits/{hid}/devices/{link_hid}": {"notes": A_NOTE},
    "/api/v1/contacts/{hid}": {"phone2": "+1 555 0100", "notes": A_NOTE, "tags": TAGS},
    "/api/v1/contracts/{hid}": {"support_contact": "Kim Lee, kim@example.com", "tags": TAGS},
    "/api/v1/contracts/{hid}/coverage/{coverage_hid}": {"starts_on": "2026-01-01"},
    "/api/v1/device-groups/{hid}": {
        "owner_hid": _first("/api/v1/owners"),
        # A place that is not in use yet.
        "planned_location_hid": _first(
            "/api/v1/locations", filter="record_status:eq:draft", include_drafts=True
        ),
    },
    "/api/v1/device-groups/{hid}/members/{member_hid}": {
        "left_on": lambda _, record: record["joined_on"]
    },
    "/api/v1/external-systems/{hid}": {"notes": A_NOTE},
    "/api/v1/items/{hid}": {
        "support_weight": "2",
        "end_of_sale": "2027-01-31",
        "end_of_sw_support": "2028-01-31",
        "end_of_hw_support": "2029-01-31",
        "ldos": "2030-01-31",
        "platform": "cisco_nxos",
    },
    "/api/v1/locations/{hid}": {
        "address1": "1 Example Street",
        "address2": "Floor 2",
        "city": "Springfield",
        "state": "IL",
        "postal_code": "00000",
        "country": "US",
        "ship_address1": "2 Example Street",
        "ship_address2": "Dock 1",
        "ship_city": "Springfield",
        "ship_state": "IL",
        "ship_postal_code": "00000",
        "ship_country": "US",
        "latitude": Body(latitude="40.000000", longitude="-89.000000"),
        "longitude": Body(latitude="40.000000", longitude="-89.000000"),
        "support_weight": "2",
        "tags": TAGS,
    },
    "/api/v1/owners/{hid}": {"tags": TAGS},
    "/api/v1/purchase-lines/{hid}": {"notes": A_NOTE},
    "/api/v1/regions/{hid}": {
        "ship_address2": "Dock 1",
        "operator_hid": _first("/api/v1/operators"),
        "support_weight": "2",
        "links": [{"url": "https://www.example.com/region", "text": "Region page"}],
        "notes": A_NOTE,
        "tags": TAGS,
    },
    "/api/v1/sites/{hid}": {"address2": "Floor 2", "support_weight": "2"},
}


def _made(client: TestClient, headers: dict[str, str], path: str) -> None:
    """Make the records of a kind, or of a shape, that the examples have none of: a week of
    the capacity balance, a user with a contact and notes and an agent answerable to it, a
    group of users, a link to a file kept elsewhere put on an item, a capacity line that
    multiplies, and three virtual machines: one that runs on an item, one that was seen on
    it, and one that runs on a group."""
    made: list[tuple[str, dict[str, Any]]] = []
    base = path[: path.index("{") - 1]

    def listed(at: str, **params: Any) -> list[dict[str, Any]]:
        return _rows(client.get(at, params={"limit": 1000, **params}, headers=headers).json())

    def first(at: str, **params: Any) -> str:
        return listed(at, **params)[0]["hid"]

    if path == "/api/v1/capacity-records/{hid}":
        made.append((base, {"note": "the first week"}))
    elif path == "/api/v1/users/{hid}":
        body = {
            "username": "kim",
            "kind": "person",
            "role": "viewer",
            "contact": {"name": "Kim Lee", "email": "kim@example.com"},
            "notes": "On call in the first week",
        }
        response = client.post(base, json=body, headers=headers)
        assert response.status_code == 201, response.text
        agent = {"username": "kim-bot", "kind": "agent", "role": "viewer"}
        made.append((base, agent | {"answerable_hid": response.json()["user"]["hid"]}))
    elif path == "/api/v1/user-groups/{hid}":
        made.append((base, {"name": "Example operations", "description": "The team on call"}))
    elif path == "/api/v1/reference-files/{hid}":
        kinds = client.get("/api/v1/choices", params={"list": "reference_kind"}, headers=headers)
        body = {
            "title": "Example datasheet",
            "kind": _rows(kinds.json())[0]["value"],
            "url": "https://example.com/datasheet.pdf",
            "notes": "a note",
            "attach_to": [first("/api/v1/items")],
        }
        made.append((f"{base}/links", body))
    elif path == "/api/v1/capacity-lines/{hid}":
        body = {
            "side": "supply",
            "category": "tools",
            "name": "Runbook automation",
            "effect": "multiply",
            "factor": "1.5",
            "share": "0.5",
            "applies_to": [first(base, filter="category:eq:staff")],
        }
        made.append((base, body))
    elif path == "/api/v1/items/{hid}":
        model = first("/api/v1/catalog-entries", filter="kind:eq:virtual_machine")
        models = listed("/api/v1/catalog-entries", filter="kind:eq:hardware")
        hardware = {one["hid"] for one in models}
        host = next(one["hid"] for one in listed(base) if one["catalog_entry_hid"] in hardware)
        seen = {"observed_host_hid": host, "host_observed_at": "2026-11-02T15:00:00Z"}
        made.append((base, {"catalog_entry_hid": model, "name": "vm-1", "host_item_hid": host}))
        made.append((base, {"catalog_entry_hid": model, "name": "vm-2", **seen}))
        group = first("/api/v1/device-groups", filter="type:eq:cluster")
        made.append((base, {"catalog_entry_hid": model, "name": "vm-3", "host_group_hid": group}))
    for at, body in made:
        response = client.post(at, json=body, headers=headers)
        assert response.status_code == 201, response.text


def observe(client: TestClient, path: str, fields: list[str]) -> dict[str, str]:
    """Return what a `PATCH` of null does with each field of a record of a route."""
    headers = sign_in(client, "ada", ADMIN_CODE)
    _made(client, headers, path)
    patcher = Patcher(client, headers, path, fields)
    return {field: patcher.null(field) for field in fields}


# Pins today's answer for 0.9.25 (P-370).
def test_a_patch_with_null_clears_or_refuses_each_field_of_every_record(
    admin_client: TestClient,
) -> None:
    routes = _patched(cast(FastAPI, admin_client.app).openapi())
    assert sorted(routes) == sorted(TABLE), "a route was added or taken away"
    found = {path: observe(admin_client, path, fields) for path, fields in routes.items()}
    wrong = {
        path: {
            field: (TABLE[path].get(field), answers.get(field))
            for field in {*answers, *TABLE[path]}
            if TABLE[path].get(field) != answers.get(field)
        }
        for path, answers in found.items()
    }
    wrong = {path: fields for path, fields in wrong.items() if fields}
    assert not wrong, wrong
    # Each field had a value before its null, so that a clear and a keep differ.
    unfilled = [
        (path, field)
        for path, answers in found.items()
        for field, answer in answers.items()
        if answer == "blank, as it was"
    ]
    assert unfilled == []
