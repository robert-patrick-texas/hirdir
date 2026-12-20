"""A change sent from a page that read the record before another person changed it, on
every route that takes a version (P-386 (1)).

The routes are read from the contract: each `POST`, `PATCH`, `PUT` and `DELETE` that
takes `row_version`, in its body or in its query. Each is tried on a record of the
examples, as `hirdir admin load-examples` loads them, or on one made beside them. A page
reads the record. Another request changes it. Then the page sends its change at the
version it read, with a body that a rule of the route refuses at the record's own
version where one can: a retired record, a day out of order, a blank, a value that no
list holds, a record that something still stands on. The answer is the `409` of a stale
page, in the words of `StaleVersion`, and the record is as the other change left it. The
same body sent at the record's own version is answered by the route's rules, with their
words.

The table, `tests/pins/stale.json`, says for each route what the stale page is answered,
`stale`, and what the same body at the record's own version is answered, `own`: the
status, the title, and what the refusal says of each field or else its detail. It pinned
the answers of 0.9.27 before the version was checked first, and only `stale` moved; and
then the `own` of a label that the person is not behind now, which is stale too (the
owner, 2026-12-18).
`NO_RULE` names each route that no rule refuses a body of, with its reason: there `own`
is the change, made.
"""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.api.test_pins_patch_null import (
    admin_client,  # noqa: F401 - the fixture of a client of the examples, as an Admin
    config,  # noqa: F401 - the fixture of a database that holds the examples
    examples_db,  # noqa: F401 - the fixture that config is given
)
from tests.conftest import ADMIN_CODE, sign_in

TABLE: dict[str, dict[str, str]] = json.loads(
    (Path(__file__).resolve().parents[1] / "pins" / "stale.json").read_text(encoding="utf-8")
)
API = "/api/v1"
NAMED = re.compile(r"\{[a-z_]+\}")
HID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}")
STALE = re.compile(
    r"this record is at version (\d+), and the change was made against version (\d+)"
)
WAYS = ("post", "patch", "put", "delete")
# What a request that is not of the contract's shape is answered, before any rule.
SHAPE = "the request has the wrong shape"
Row = dict[str, Any]
# What the test client answers a request with.
Response = Any
NOTE = "Changed by another person"
# A day to come, as a disconnection that is planned.
AHEAD = "2099-12-31"
# A HID that no record has.
NO_SUCH = "0190e2a0-0000-7000-8000-000000000000"
KIM = "kim-access-01"
# The routes that no rule refuses a body of, each with its reason.
NO_RULE = {
    "POST /api/v1/capacity-lines/{hid}/retire": "a capacity line is retired whatever it holds",
    "POST /api/v1/catalog-entries/{hid}/retire": "a model is retired whatever its items are",
    "POST /api/v1/contracts/{hid}/retire": "a contract is retired whatever it covers",
    "POST /api/v1/external-systems/{hid}/retire": "a system is retired whatever it registers",
    "POST /api/v1/items/{hid}/retire": "an item is retired, and what runs on it with it",
    "POST /api/v1/owners/{hid}/retire": "an owner is retired whatever it owns",
    "PATCH /api/v1/circuits/{hid}/devices/{link_hid}": "a device's side is one of two, which "
    "the contract holds, and its interface and notes any text",
}


def routes(app: FastAPI) -> list[str]:
    """Return each route that takes a version, in its query or in a body of any kind, as
    its method and its path."""
    spec = app.openapi()
    schemas = spec["components"]["schemas"]
    found = []
    for path, ways in spec["paths"].items():
        for way in WAYS:
            if way not in ways:
                continue
            taken = {one["name"] for one in ways[way].get("parameters", [])}
            for body in ways[way].get("requestBody", {}).get("content", {}).values():
                shown = body["schema"]
                shown = schemas.get(shown.get("$ref", "").rsplit("/", 1)[-1], shown)
                taken |= set(shown.get("properties", {}))
            if "row_version" in taken:
                found.append(f"{way.upper()} {path}")
    return found


class Page:
    """What a signed-in person reads and sends, as a page does."""

    def __init__(self, client: TestClient, headers: dict[str, str]) -> None:
        self.client, self.headers = client, headers
        paths = cast(FastAPI, client.app).openapi()["paths"]
        self.read_alone = {path for path, ways in paths.items() if "get" in ways}

    def get(self, path: str, **params: Any) -> Any:
        response = self.client.get(path, params=params, headers=self.headers)
        assert response.status_code == 200, (path, response.text)
        return response.json()

    def rows(self, path: str, **params: Any) -> list[Row]:
        """Return every row of a list: the retired, the drafts and the past ones too."""
        every = {
            "include_archived": True,
            "include_drafts": True,
            "include_past": True,
            "retired": "yes",
        }
        response = self.client.get(
            path, params={"limit": 1000, **every, **params}, headers=self.headers
        )
        if response.status_code == 422:
            response = self.client.get(path, params=params, headers=self.headers)
        assert response.status_code == 200, (path, response.text)
        answer = response.json()
        return answer.get("items", []) if isinstance(answer, dict) else answer

    def send(self, way: str, path: str, body: Any, expect: int | None = None) -> Response:
        response = self.client.request(way, path, json=body, headers=self.headers)
        if expect is not None:
            assert response.status_code == expect, (path, response.text)
        return response

    def first(self, path: str, test: Callable[[Row], bool] = lambda _: True, **params: Any) -> Row:
        return next(one for one in self.rows(path, **params) if test(one))


@dataclass(frozen=True)
class Record:
    """A record a page reads: the list it is in, and its own path."""

    listed: str
    at: str


def _with(**fields: Any) -> Callable[[Row], bool]:
    """Return the test of a row with these fields."""
    return lambda row: all(row.get(name) == value for name, value in fields.items())


def _located(page: Page, pattern: str, test: Callable[[Row], bool]) -> Record:
    """Return the first record of a pattern of path that the test takes."""
    names = NAMED.findall(pattern)
    head = pattern[: pattern.index(names[0]) - 1]
    if len(names) == 1:
        key = "key" if names[0] == "{key}" else "hid"
        return Record(head, f"{head}/{page.first(head, test)[key]}")
    child = pattern[pattern.index(names[0]) + len(names[0]) : pattern.index(names[1]) - 1]
    for parent in page.rows(head):
        listed = f"{head}/{parent['hid']}{child}"
        row = next((one for one in page.rows(listed) if test(one)), None)
        if row is not None:
            return Record(listed, f"{listed}/{row['hid']}")
    raise AssertionError(f"no record of {pattern}")


def _read(page: Page, pattern: str, record: Record) -> Row:
    """Return a record as a page reads it: by itself, or from its list."""
    if pattern in page.read_alone:
        return page.get(record.at)
    key = record.at.rsplit("/", 1)[1]
    return next(one for one in page.rows(record.listed) if key in (one.get("hid"), one.get("key")))


def _notes(_: Row) -> Row:
    return {"notes": NOTE}


def _priority(record: Row) -> Row:
    return {"priority": record["priority"] + 1}


def _renamed(name: str) -> Callable[[Row], Row]:
    return lambda record: {name: f"{record[name]} 2"}


def _day(record: Row, name: str, days: int) -> str:
    return (date.fromisoformat(record[name]) + timedelta(days=days)).isoformat()


# The other person's change of a record of each pattern of path: the body of a `PATCH`,
# worked out from the record as the page read it.
OTHER: dict[str, Callable[[Row], Row]] = {
    "/api/v1/addresses/{hid}": lambda _: {"address": "192.0.2.250"},
    "/api/v1/agreements/{hid}": _notes,
    "/api/v1/agreements/{hid}/contacts/{link_hid}": _priority,
    "/api/v1/capacity-lines/{hid}": _notes,
    "/api/v1/capacity-records/{hid}": lambda _: {"note": NOTE},
    "/api/v1/catalog-entries/{hid}": lambda _: {"description": NOTE},
    "/api/v1/choices/{hid}": _renamed("label"),
    "/api/v1/circuit-groups/{hid}": _notes,
    "/api/v1/circuits/{hid}": _notes,
    "/api/v1/circuits/{hid}/carriers/{link_hid}": _notes,
    "/api/v1/circuits/{hid}/contacts/{link_hid}": _priority,
    "/api/v1/circuits/{hid}/costs/{line_hid}": _notes,
    "/api/v1/circuits/{hid}/devices/{link_hid}": _notes,
    "/api/v1/contact-assignments/{hid}": _priority,
    "/api/v1/contacts/{hid}": _notes,
    "/api/v1/contracts/{hid}": _notes,
    "/api/v1/contracts/{hid}/contacts/{link_hid}": _priority,
    "/api/v1/contracts/{hid}/coverage/{coverage_hid}": lambda record: {
        "left_service": not record["left_service"]
    },
    "/api/v1/countries/{hid}": _renamed("name"),
    "/api/v1/device-groups/{hid}": _renamed("name"),
    "/api/v1/device-groups/{hid}/members/{member_hid}": lambda record: {
        "joined_on": _day(record, "joined_on", -1)
    },
    "/api/v1/external-ids/{hid}": _renamed("external_id"),
    "/api/v1/external-systems/{hid}": _notes,
    "/api/v1/items/{hid}": lambda _: {"comments": NOTE},
    "/api/v1/lifecycle-rules/{hid}": lambda record: {
        "keeps_disposition": not record["keeps_disposition"]
    },
    "/api/v1/locations/{hid}": _notes,
    "/api/v1/networks/{hid}": _renamed("label"),
    "/api/v1/operators/{hid}": lambda _: {"description": NOTE},
    "/api/v1/owners/{hid}": lambda _: {"organization": NOTE},
    "/api/v1/owners/{hid}/members/{member_hid}": _priority,
    "/api/v1/purchase-lines/{hid}": _notes,
    "/api/v1/purchase-requests/{hid}": _notes,
    "/api/v1/reference-files/{hid}": _notes,
    "/api/v1/regions/{hid}": _notes,
    "/api/v1/registrations/{hid}": lambda _: {"external_id": "node-9001"},
    "/api/v1/sites/{hid}": _notes,
    "/api/v1/states/{hid}": _renamed("name"),
    "/api/v1/tags/{hid}": lambda _: {"description": NOTE},
    "/api/v1/user-groups/{hid}": lambda _: {"description": NOTE},
    "/api/v1/users/{hid}": _notes,
    "/api/v1/vendors/{hid}": _notes,
    "/api/v1/vendors/{hid}/contacts/{link_hid}": _priority,
}

# What the other person's change is, where it is not the `PATCH` of `OTHER`.
Other = Callable[[Page, Record, Row], None]


def _retired(page: Page, record: Record, read: Row) -> None:
    """The other person retires the record."""
    page.send("post", f"{record.at}/retire", {"row_version": read["row_version"]}, 200)


def _put(value: Any) -> Other:
    """The other person gives a setting a value."""

    def put(page: Page, record: Record, read: Row) -> None:
        page.send("put", record.at, {"row_version": read["row_version"], "value": value}, 200)

    return put


def _kims(page: Page) -> None:
    """Make Kim Lee: a person with an account, a contact and an operator, the label KL."""
    made = page.send(
        "post",
        f"{API}/users",
        {
            "username": "kim",
            "kind": "person",
            "role": "viewer",
            "access_code": KIM,
            "contact": {"name": "Kim Lee", "email": "kim@example.com"},
        },
        201,
    ).json()["user"]
    label = page.send(
        "post",
        f"{API}/operators",
        {"label": "KL", "description": "Kim's label", "contact_hid": made["contact_hid"]},
        201,
    ).json()
    assert label["contact_hid"] == made["contact_hid"]


def _kim(page: Page) -> Page:
    """Return Kim's own page."""
    return Page(page.client, sign_in(page.client, "kim", KIM))


def _user_retired(page: Page, record: Record, read: Row) -> None:
    """The other person retires Kim's account, and keeps the contact and its label."""
    linked = page.get(f"{record.at}/linked")
    body = {
        "row_version": read["row_version"],
        "linked": {
            "contact": "keep",
            "operators": [{"hid": one["hid"], "action": "keep"} for one in linked["operators"]],
        },
    }
    page.send("post", f"{record.at}/retire", body, 200)


def _label_retired(page: Page, record: Record, read: Row) -> None:
    """The other person retires Kim's label, and keeps her account and her contact."""
    body = {"row_version": read["row_version"], "linked": {"user": "keep", "contact": "keep"}}
    page.send("post", f"{record.at}/retire", body, 200)


def _user_back(page: Page, record: Record, read: Row) -> None:
    """The other person brings Kim's account back."""
    body = {"row_version": read["row_version"], "role": "viewer"}
    page.send("post", f"{record.at}/bring-back", body, 200)


def _kim_retired(page: Page) -> None:
    """Make Kim's account, retired."""
    _kims(page)
    kim = page.first(f"{API}/users", _with(username="kim"))
    _user_retired(page, Record(f"{API}/users", f"{API}/users/{kim['hid']}"), kim)


def _hosted(page: Page) -> None:
    """Make a virtual machine that runs on the cluster site2-fw-edge."""
    model = page.first(f"{API}/catalog-entries", _with(kind="virtual_machine"))
    group = page.first(f"{API}/device-groups", _with(name="site2-fw-edge"))
    body = {"catalog_entry_hid": model["hid"], "name": "vm-1", "host_group_hid": group["hid"]}
    page.send("post", f"{API}/items", body, 201)


def _file(page: Page) -> None:
    """Make a reference that is a file, on an item."""
    item = page.first(f"{API}/items")
    params = {"file_name": "plan.pdf", "attach_to": [item["hid"]], "title": "Plan", "kind": "other"}
    response = page.client.post(
        f"{API}/reference-files",
        params=params,
        content=b"%PDF-1.4 a plan",
        headers=page.headers,
    )
    assert response.status_code == 201, response.text


def _week(page: Page) -> None:
    """Keep a week of the capacity balance."""
    page.send("post", f"{API}/capacity-records", {"note": "the first week"}, 201)


def _group(page: Page) -> None:
    """Make a group of users."""
    page.send("post", f"{API}/user-groups", {"name": "Example operations"}, 201)


def _out_of_order(start: str = "starts_on", end: str = "ends_on") -> Row:
    """Return days that end before they start."""
    return {start: "2027-06-30", end: "2026-06-30"}


Send = Callable[[Page, str, Row], Response]


def _own(path: str) -> Send:
    """Return how Kim sends a change of a record of her own, through the route of path."""

    def send(page: Page, at: str, body: Row) -> Response:
        return _kim(page).send("patch", path.replace("{hid}", at.rsplit("/", 1)[1]), body)

    return send


def _own_contact(page: Page, at: str, body: Row) -> Response:
    """Kim sends a change of her contact through her profile, naming the contact she read."""
    read = {"contact_hid": at.rsplit("/", 1)[1]}
    return _kim(page).send("patch", "/api/v1/auth/me/contact", {**read, **body})


def _content(page: Page, at: str, body: Row) -> Response:
    """Send a new edition of a file, with a name that no file kind has."""
    return page.client.put(
        f"{at}/content",
        params={"row_version": body["row_version"], "file_name": "plan.exe"},
        content=b"%PDF-1.4 another plan",
        headers=page.headers,
    )


@dataclass(frozen=True)
class Case:
    """How one route is tried.

    `body` is what the page sends beside its version, or a function of the record that
    returns it. `find` takes the record from its list. `other` is the other person's
    change: a body of the record's `PATCH` in place of the one of `OTHER`, or a function
    of the page, the record and what was read. `make` makes what the examples lack,
    before the record is found. `record` is the pattern of the record whose version is
    sent, where it is not in the route's path, and `send` how the page sends it, where it
    is not as the route has it."""

    body: Any
    find: Callable[[Row], bool] = lambda _: True
    other: Other | Row | None = None
    make: Callable[[Page], None] | None = None
    record: str | None = None
    send: Send | None = None


CASES: dict[str, Case] = {
    "PATCH /api/v1/addresses/{hid}": Case({"address": "not an address"}),
    "PATCH /api/v1/agreements/{hid}": Case(_out_of_order()),
    "PATCH /api/v1/agreements/{hid}/contacts/{link_hid}": Case({"contact_hid": NO_SUCH}),
    "POST /api/v1/agreements/{hid}/renew": Case(
        _out_of_order(), find=_with(name="Cisco Enterprise Agreement")
    ),
    # Contracts are in it, which are not retired.
    "POST /api/v1/agreements/{hid}/retire": Case({}, find=_with(name="Cisco Enterprise Agreement")),
    "PATCH /api/v1/auth/me/contact": Case(
        {"email": "not an email"},
        make=_kims,
        find=_with(name="Kim Lee"),
        record="/api/v1/contacts/{hid}",
        send=_own_contact,
    ),
    # Kim's label is retired meanwhile, and is no longer one she is behind: at its own
    # version too, that is stale (P-386).
    "PATCH /api/v1/auth/me/operators/{hid}": Case(
        {"colour": "#1f6feb"},
        make=_kims,
        find=_with(label="KL"),
        other=_label_retired,
        record="/api/v1/operators/{hid}",
        send=_own("/api/v1/auth/me/operators/{hid}"),
    ),
    "PATCH /api/v1/capacity-lines/{hid}": Case(_out_of_order()),
    "POST /api/v1/capacity-lines/{hid}/retire": Case({}, other=_retired),
    "PATCH /api/v1/capacity-records/{hid}": Case({"note": " "}, make=_week),
    "PATCH /api/v1/catalog-entries/{hid}": Case({"pid": " "}),
    "POST /api/v1/catalog-entries/{hid}/retire": Case({}, other=_retired),
    "PATCH /api/v1/choices/{hid}": Case({"label": " "}),
    "PATCH /api/v1/circuit-groups/{hid}": Case({"name": " "}),
    # A circuit that is not retired names it on its Z side.
    "POST /api/v1/circuit-groups/{hid}/retire": Case({}, find=_with(name="Example Telecom MPLS")),
    # The circuit is retired meanwhile, and its disconnection is not moved to a day to come.
    "PATCH /api/v1/circuits/{hid}": Case(
        {"a_disconnected_on": AHEAD, "z_disconnected_on": AHEAD}, other=_retired
    ),
    "PATCH /api/v1/circuits/{hid}/carriers/{link_hid}": Case({"role": "nobody"}),
    "PATCH /api/v1/circuits/{hid}/contacts/{link_hid}": Case({"role": "nobody"}),
    "PATCH /api/v1/circuits/{hid}/costs/{line_hid}": Case(_out_of_order()),
    "PATCH /api/v1/circuits/{hid}/devices/{link_hid}": Case({"notes": "A change"}),
    # It is given a disconnection to come meanwhile, and is retired on that day or after.
    "POST /api/v1/circuits/{hid}/retire": Case(
        {}, other={"a_disconnected_on": AHEAD, "z_disconnected_on": AHEAD}
    ),
    "PATCH /api/v1/contact-assignments/{hid}": Case({"role": "nobody"}),
    "PATCH /api/v1/contacts/{hid}": Case({"name": " "}),
    # A label stands on the contact, and nothing is said of it.
    "POST /api/v1/contacts/{hid}/retire": Case({}, find=_with(email="priya.raman@example.net")),
    "PATCH /api/v1/contracts/{hid}": Case(_out_of_order()),
    "PATCH /api/v1/contracts/{hid}/contacts/{link_hid}": Case({"contact_hid": NO_SUCH}),
    "PATCH /api/v1/contracts/{hid}/coverage/{coverage_hid}": Case(_out_of_order()),
    # The contract is retired meanwhile, and is not renewed.
    "POST /api/v1/contracts/{hid}/renew": Case(
        {"starts_on": "2027-09-01", "ends_on": "2028-08-31"}, other=_retired
    ),
    "POST /api/v1/contracts/{hid}/retire": Case({}, other=_retired),
    "PATCH /api/v1/countries/{hid}": Case({"name": " "}),
    "PATCH /api/v1/device-groups/{hid}": Case({"name": " "}),
    # A virtual machine runs on it.
    "POST /api/v1/device-groups/{hid}/retire": Case(
        {}, make=_hosted, find=_with(name="site2-fw-edge")
    ),
    # Before the day it joined, which the other change moved a day earlier.
    "PATCH /api/v1/device-groups/{hid}/members/{member_hid}": Case(
        lambda record: {"left_on": _day(record, "joined_on", -2)}
    ),
    "PATCH /api/v1/external-ids/{hid}": Case({"external_id": " "}),
    "PATCH /api/v1/external-systems/{hid}": Case({"name": " "}),
    "POST /api/v1/external-systems/{hid}/retire": Case({}, other=_retired),
    "PATCH /api/v1/items/{hid}": Case(_out_of_order("warranty_start", "warranty_end")),
    # It is a minor item, in another.
    "POST /api/v1/items/{hid}/make-stack": Case(
        {}, find=lambda row: row.get("parent_item_hid") is not None
    ),
    "POST /api/v1/items/{hid}/replace": Case({"reason": " ", "new_item": {"name": "spare-1"}}),
    "POST /api/v1/items/{hid}/retire": Case({}, other=_retired),
    "POST /api/v1/items/{hid}/transition": Case({"to": "Nowhere", "reason": "A move"}),
    "PATCH /api/v1/lifecycle-rules/{hid}": Case(lambda record: {"next_states": [record["state"]]}),
    "PATCH /api/v1/locations/{hid}": Case({"name": " "}),
    # Items are in it.
    "POST /api/v1/locations/{hid}/retire": Case({}, find=_with(name="Room 102")),
    "PATCH /api/v1/networks/{hid}": Case({"label": " "}),
    "PATCH /api/v1/operators/{hid}": Case({"colour": "no colour"}),
    # It stands on a contact, and nothing is said of it.
    "POST /api/v1/operators/{hid}/retire": Case({}, find=_with(label="PR")),
    "PATCH /api/v1/owners/{hid}": Case({"label": " "}),
    "POST /api/v1/owners/{hid}/retire": Case({}, other=_retired),
    # The one primary member of its owner.
    "PATCH /api/v1/owners/{hid}/members/{member_hid}": Case(
        {"role": "alternate"}, find=_with(role="primary")
    ),
    # Another line of its request has the number.
    "PATCH /api/v1/purchase-lines/{hid}": Case(
        {"line": 2}, find=_with(line=1, expected_on="2026-12-01")
    ),
    "POST /api/v1/purchase-lines/{hid}/receive": Case({"quantity": 0}),
    "PATCH /api/v1/purchase-requests/{hid}": Case({"reference": " "}),
    "PATCH /api/v1/reference-files/{hid}": Case({"title": " "}, make=_file),
    "PUT /api/v1/reference-files/{hid}/content": Case({}, make=_file, send=_content),
    "PATCH /api/v1/regions/{hid}": Case({"name": " "}),
    # Sites are in it.
    "POST /api/v1/regions/{hid}/retire": Case({}),
    # Another registration of the system has the ID.
    "PATCH /api/v1/registrations/{hid}": Case(
        {"external_id": "site2-rtr-wan-01"}, find=_with(status="pending")
    ),
    "PUT /api/v1/settings/{key}": Case(
        {"value": -1}, find=_with(key="renewal_warning_days"), other=_put(30)
    ),
    "PATCH /api/v1/sites/{hid}": Case({"name": " "}),
    # Locations are in it.
    "POST /api/v1/sites/{hid}/retire": Case({}),
    "PATCH /api/v1/states/{hid}": Case({"name": " "}),
    "PATCH /api/v1/tags/{hid}": Case({"label": " "}),
    "PATCH /api/v1/user-groups/{hid}": Case({"name": "one; two"}, make=_group),
    # The account is retired meanwhile, and is neither disabled nor enabled.
    "PATCH /api/v1/users/{hid}": Case(
        {"disabled": True}, make=_kims, find=_with(username="kim"), other=_user_retired
    ),
    # The account is brought back meanwhile, and is not retired.
    "POST /api/v1/users/{hid}/bring-back": Case(
        {"role": "viewer"}, make=_kim_retired, find=_with(username="kim"), other=_user_back
    ),
    # The account is retired meanwhile, and is retired already.
    "POST /api/v1/users/{hid}/retire": Case(
        {}, make=_kims, find=_with(username="kim"), other=_user_retired
    ),
    "PATCH /api/v1/vendors/{hid}": Case({"name": " "}),
    "PATCH /api/v1/vendors/{hid}/contacts/{link_hid}": Case({"contact_hid": NO_SUCH}),
}


def said(response: Response) -> str:
    """Say what a request was answered: its status, and of a refusal its title and what it
    says of each field, or else its detail. A stale refusal is said by its title alone,
    since its detail names the versions."""
    if response.status_code < 300:
        return str(response.status_code)
    problem = response.json()
    if problem["title"] == "Stale version":
        return f"{response.status_code} Stale version"
    fields = "; ".join(f"{one['field']}: {one['message']}" for one in problem["errors"])
    return HID.sub(
        "<hid>", f"{response.status_code} {problem['title']}: {fields or problem['detail']}"
    )


@dataclass(frozen=True)
class Tried:
    """What a route answered the stale page and the same body at the record's own
    version, and the two versions: the record's own, then the one the page read."""

    stale: Response
    own: Response
    versions: tuple[int, int]

    def said(self) -> dict[str, str]:
        return {"stale": said(self.stale), "own": said(self.own)}


def tried(client: TestClient, route: str) -> Tried:
    """Try a route as the stale page and at the record's own version. Check that the stale
    page changed nothing, and that the request is of the contract's shape, so that what
    answers it is the route's rules."""
    way, path = route.split(" ", 1)
    case = CASES[route]
    page = Page(client, sign_in(client, "ada", ADMIN_CODE))
    if case.make is not None:
        case.make(page)
    pattern = case.record or path[: path.rindex("}") + 1]
    record = _located(page, pattern, case.find)
    read = _read(page, pattern, record)
    if callable(case.other):
        case.other(page, record, read)
    else:
        changes = OTHER[pattern](read) if case.other is None else case.other
        page.send("patch", record.at, {"row_version": read["row_version"], **changes}, 200)
    changed = _read(page, pattern, record)
    assert changed["row_version"] != read["row_version"], route
    body = case.body(read) if callable(case.body) else case.body

    def send(version: int) -> Response:
        sent = {"row_version": version, **body}
        if case.send is not None:
            return case.send(page, record.at, sent)
        return page.send(way.lower(), record.at + path[len(pattern) :], sent)

    stale = send(read["row_version"])
    assert _read(page, pattern, record) == changed, f"{route} changed the record"
    own = send(changed["row_version"])
    assert own.status_code < 300 or own.json()["detail"] != SHAPE, own.text
    return Tried(stale, own, (changed["row_version"], read["row_version"]))


def test_every_route_that_takes_a_version_is_tried(admin_client: TestClient) -> None:  # noqa: F811
    found = routes(cast(FastAPI, admin_client.app))
    assert sorted(found) == sorted(CASES), "a route that takes a version was added or taken away"
    assert sorted(CASES) == sorted(TABLE)
    assert set(NO_RULE) <= set(CASES)


@pytest.mark.parametrize("route", list(CASES))
def test_a_stale_page_is_told_so_before_any_rule(admin_client: TestClient, route: str) -> None:  # noqa: F811
    found = tried(admin_client, route)
    answers = found.said()
    assert answers == TABLE[route], answers
    assert answers["stale"] == "409 Stale version"
    versions = STALE.fullmatch(found.stale.json()["detail"])
    assert versions is not None, found.stale.text
    assert tuple(map(int, versions.groups())) == found.versions
    assert (answers["own"] == "200") == (route in NO_RULE), answers["own"]
