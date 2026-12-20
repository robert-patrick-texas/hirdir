"""A text with a character that cannot be seen is refused at its field, by the API, a file
and the command line alike, and one stored before 0.9.27 stays until it is changed (P-390).

Every field of every `PATCH` that takes a text, and every column of every table of a file,
is given one: a field added later is held to the rule by these two sweeps. What makes a
record, and what is kept elsewhere than in a record of its own, is tried route by route.
"""

import csv
import io
import json
from datetime import date
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from hirdir.db.models import Base, ImportRow, ObservedMember, Setting
from hirdir.domain import records
from hirdir.io.entities import LOAD_ORDER
from tests.api import test_cli
from tests.api.inventory import API, Maker, errors, stored_before
from tests.api.test_export_loads_back import (
    assert_loads_back,
    config,  # noqa: F401 - the fixture of a database: the examples, or what a test names
    examples_db,  # noqa: F401 - the fixture that config is given
    export,
    preview,
    richer_db,  # noqa: F401 - the fixture of the examples with what they lack
)
from tests.api.test_files import Files
from tests.api.test_pins_patch_null import TABLE, Patcher, _made, _patched
from tests.conftest import sign_in

run = test_cli.run

UNSEEN = "holds a character that cannot be seen"
# A text with a zero-width space, as one pasted from a web page brings it.
TEXT = "Sp\u200bare"
LINK = "https://example.com/sp\u200bare"
EMPTY = pytest.mark.parametrize("config", ["empty"], indirect=True)

# The fields that refuse it in words of their own: each has a form, of which it is no part.
OWN_WORDS = {
    "username": "1 to 64 letters, digits, dots, hyphens or underscores",
    "email": "as name@host",
    "mac_address": "a MAC address is twelve hex digits, in any common notation",
    "address": "an IPv4 or IPv6 address, such as 192.0.2.10 or 2001:db8::10",
    "time_zone": "the name of a time zone, such as America/New_York or Europe/Berlin",
    "colour": "in the form #1f6feb",
    "short_name": "2 to 40 lower-case letters, digits and hyphens that begin with a letter",
    "sys_object_ids": "is not an SNMP identifier of a model: numbers joined with dots, "
    "beginning with 1.3.6.1.4.1.",
}
# The fields that take what is in a list alone: they are sent something else in no test here.
CHOSEN = frozenset(
    {
        "applies_to",
        "dispositions",
        "entry_disposition",
        "may_be_online",
        "must_be_online",
        "next_states",
        "review_status",
        "shows_on",
        "tags",
    }
)
# The fields whose text is one of a list, which refuses any other in words of its own.
CHOICES = frozenset(
    {
        "category",
        "circuit_type",
        "condition",
        "disposition",
        "function",
        "kind",
        "observed_status",
        "platform",
        "reason",
        "role",
        "type",
    }
)
LISTS = frozenset({"aliases", "pid_aliases", "sys_object_ids"})
# The columns of the tables that hold a text of a person's own, or of a tool's.
FREE_TEXTS = records.LONG_TEXTS | {
    "a_note",
    "asset_tag",
    "carrier_circuit_id",
    "email",
    "enterprise_circuit_id",
    "external_id",
    "fqdn",
    "hostname",
    "interface",
    "label",
    "model_name",
    "name",
    "number",
    "organization",
    "part_number",
    "pid",
    "purchase_reference",
    "reference",
    "serial_number",
    "support_level",
    "z_note",
}


def _value(field: str) -> Any:
    """Return what a field is sent, with the character in it."""
    if field == "links":
        return [{"url": "https://example.com", "text": TEXT}]
    if field == "observed_members":
        return [{"position": 2, "pid": TEXT}]
    if field in ("url", "support_url", "link_template"):
        return LINK
    if field == "email":
        return "k\u200bim@example.com"
    if field == "code":
        return "X\u200b"
    text = f"{TEXT} {field}"
    return [text] if field in LISTS else text


def _texts(spec: dict[str, Any], path: str) -> list[str]:
    """Return the fields of the `PATCH` of a route that take a text of a person's own."""
    body = spec["paths"][path]["patch"]["requestBody"]["content"]["application/json"]["schema"]
    schema = spec["components"]["schemas"][body["$ref"].rsplit("/", 1)[-1]]
    found = []
    for name, field in schema["properties"].items():
        kinds = [field, *field.get("anyOf", [])]
        if name.endswith("_hid") or name in CHOSEN:
            continue
        if any(
            kind.get("type") == "array"
            or (kind.get("type") == "string" and not {"format", "enum", "pattern"} & kind.keys())
            for kind in kinds
        ):
            found.append(name)
    return found


def _patcher(client: TestClient, admin: dict[str, str], path: str) -> tuple[Patcher, list[str]]:
    spec = cast(FastAPI, client.app).openapi()
    _made(client, admin, path)
    return Patcher(client, admin, path, _patched(spec)[path]), _texts(spec, path)


def _said(path: str, field: str) -> str:
    """Return what the refusal of a field says."""
    if field == "code" and path in ("/api/v1/countries/{hid}", "/api/v1/states/{hid}"):
        return "kept in capitals"
    if field == "links":
        return f"link 1: {UNSEEN}"
    if field == "observed_members":
        return f"member 2: pid {UNSEEN}"
    return OWN_WORDS.get(field, UNSEEN)


@pytest.mark.parametrize("path", sorted(TABLE))
def test_a_change_of_any_text_is_refused_at_its_field(
    client: TestClient, admin: dict[str, str], path: str
) -> None:
    patcher, fields = _patcher(client, admin, path)
    list_path, at, _ = patcher.records[0]
    if path == "/api/v1/reference-files/{hid}":
        # A link has an address, and a file none.
        list_path, at, _ = next(one for one in patcher.records if one[2]["url"])
    wrong = {}
    for field in fields:
        before = patcher.read(list_path, at)
        answer = patcher.patch(at, before["row_version"], {field: _value(field)})
        said = errors(answer.json()).get(field, "") if answer.status_code == 422 else answer.text
        wanted = _said(path, field)
        if not said or (field not in CHOICES and not said.endswith(wanted)):
            wrong[field] = said or answer.text
    assert wrong == {}


@pytest.mark.parametrize("path", sorted(TABLE))
def test_a_text_stored_before_stays_until_it_is_changed(
    client: TestClient, admin: dict[str, str], path: str
) -> None:
    """The form sends it back as it is with a field that was changed, and nothing of it is
    refused; another text with such a character is."""
    patcher, fields = _patcher(client, admin, path)
    list_path, at, _ = patcher.records[0]
    if path == "/api/v1/reference-files/{hid}":
        list_path, at, _ = next(one for one in patcher.records if one[2]["url"])
    held = [
        field
        for field in fields
        if field not in CHOICES and (field not in OWN_WORDS or field == "email") and field != "code"
    ]
    for field in held:
        if field in ("observed_members", "position"):
            # The first is kept in rows of their own: see the test of what a tool reports.
            # A major item has no position.
            continue
        stored_before(client, at.rsplit("/", 1)[1], **{field: _value(field)})
        before = patcher.read(list_path, at)
        answer = patcher.patch(at, before["row_version"], {field: _value(field)})
        assert answer.status_code == 200, (field, answer.text)
        after = patcher.read(list_path, at)
        assert after[field] == _value(field)
        # A person who says again what was seen has looked again, and the moment moves.
        assert field.startswith("observed_") or after["row_version"] == before["row_version"]
        before = after
        new = json.loads(json.dumps(_value(field)).replace("are", "are 2").replace("kim", "kim2"))
        if field in ("links", "email") or field.endswith(("url", "template")):
            continue
        answer = patcher.patch(at, before["row_version"], {field: new})
        assert errors(answer.json()) == {field: UNSEEN}, (field, answer.text)


# --- what makes a record, and what is kept elsewhere -----------------------------------


@EMPTY
def test_what_makes_a_record_is_refused_at_its_field(
    make: Maker, client: TestClient, admin: dict[str, str]
) -> None:
    places = make.layout()
    vendor = make.vendor("Example Carrier")
    entry = make.entry(vendor)
    item, other = make.item(name="sw-1"), make.item(name="sw-2")
    circuit = make.post(
        "/circuits",
        {
            "name": "WAN 1",
            "a_location_hid": places["room"]["hid"],
            "z_note": "The far end",
            "carrier_hid": vendor["hid"],
            "port_mbps": "100",
        },
    )
    at_circuit = f"/circuits/{circuit['hid']}"
    linked = make.post(
        "/external-systems",
        {"name": "Building desk", "integration": "linked", "shows_on": ["sites"]},
    )
    watch = make.post("/external-systems", {"name": "NetWatch", "integration": "registered"})
    kinds = make.get("/choices", list="reference_kind")
    contract = make.post("/contracts", {"vendor_hid": vendor["hid"], "number": "C-1"})
    agreement = make.post("/agreements", {"vendor_hid": vendor["hid"], "name": "Example"})
    member = make.post(
        "/contracts",
        {"vendor_hid": vendor["hid"], "number": "C-2", "agreement_hid": agreement["hid"]},
    )
    request = make.post("/purchase-requests", {"reference": "PR-1", "status": "ordered"})
    line = make.post(
        f"/purchase-requests/{request['hid']}/lines",
        {"catalog_entry_hid": entry["hid"], "quantity": 2},
    )
    site = places["site"]["hid"]
    agent = {"username": "bot", "kind": "service", "role": "viewer"}
    service = client.post(f"{API}/users", json=agent, headers=admin).json()["user"]["hid"]
    cases: list[tuple[str, dict[str, Any], str]] = [
        ("/vendors", {"name": TEXT}, "name"),
        ("/vendors", {"name": "Vendor", "aliases": ["V", TEXT]}, "aliases"),
        ("/items", {"name": TEXT}, "name"),
        ("/items", {"name": "sw", "comments": TEXT}, "comments"),
        ("/tags", {"label": TEXT}, "label"),
        ("/owners", {"label": TEXT}, "label"),
        ("/networks", {"label": TEXT, "kind": "vrf"}, "label"),
        ("/contacts", {"name": TEXT}, "name"),
        ("/operators", {"label": TEXT}, "label"),
        ("/circuit-groups", {"name": TEXT, "kind": "collection"}, "name"),
        ("/device-groups", {"type": "stack", "name": TEXT}, "name"),
        (
            f"{at_circuit}/carriers",
            {"role": "last_mile", "carrier_circuit_id": TEXT},
            "carrier_circuit_id",
        ),
        (f"{at_circuit}/carriers", {"role": "last_mile", "notes": TEXT}, "notes"),
        (f"{at_circuit}/costs", {"description": TEXT, "monthly_cost": "1"}, "description"),
        # The description of a cost line is its name, on one line.
        (f"{at_circuit}/costs", {"description": "A\nB", "monthly_cost": "1"}, "description"),
        (
            f"{at_circuit}/devices",
            {"devices": [{"item_hid": item["hid"], "side": "a", "interface": TEXT}]},
            "interface",
        ),
        (
            f"{at_circuit}/devices",
            {"devices": [{"item_hid": item["hid"], "side": "a", "notes": TEXT}]},
            "notes",
        ),
        (
            "/external-ids",
            {"system_hid": linked["hid"], "record_type": "site", "record_hid": site}
            | {"external_id": TEXT},
            "external_id",
        ),
        (
            "/registrations",
            {"system_hid": watch["hid"], "item_hid": item["hid"], "external_id": TEXT},
            "external_id",
        ),
        (
            f"/items/{item['hid']}/replace",
            {
                "row_version": 1,
                "new_item_hid": other["hid"],
                "reason": "rma",
                "reference": TEXT,
            },
            "reference",
        ),
        (
            f"/items/{item['hid']}/make-stack",
            {"row_version": 1, "name": TEXT},
            "name",
        ),
        ("/capacity-records", {"note": TEXT}, "note"),
        (f"/contracts/{contract['hid']}/renew", {"row_version": 1, "number": TEXT}, "number"),
        (
            f"/contracts/{contract['hid']}/renew",
            {"row_version": 1, "starts_on": "2099-01-01", "number": TEXT},
            "number",
        ),
        (
            f"/agreements/{agreement['hid']}/renew",
            {
                "row_version": 1,
                "starts_on": "2099-01-01",
                "ends_on": "2099-12-31",
                "members": [
                    {"contract_hid": member["hid"], "renewal": "new_number", "number": TEXT}
                ],
            },
            "members.0.number",
        ),
        (
            "/reports/capacity/try",
            {"staff": {"add": [{"name": TEXT, "units_each": "1"}]}},
            "staff.add.0.name",
        ),
        (
            f"/purchase-lines/{line['hid']}/receive",
            {"row_version": 1, "items": [{"serial_number": "S-1"}, {"serial_number": TEXT}]},
            "items.1.serial_number",
        ),
        (
            "/reference-files/links",
            {"title": TEXT, "kind": kinds[0]["value"], "url": "https://example.com"}
            | {"attach_to": [item["hid"]]},
            "title",
        ),
        (
            "/reference-files/links",
            {"title": "Map", "kind": kinds[0]["value"], "url": LINK, "attach_to": [item["hid"]]},
            "url",
        ),
    ]
    by_an_admin: list[tuple[str, dict[str, Any], str]] = [
        ("/choices", {"list": "location_kind", "value": "shed", "label": TEXT}, "label"),
        ("/user-groups", {"name": TEXT}, "name"),
        ("/user-groups", {"name": "Operations", "description": TEXT}, "description"),
        (f"/users/{service}/service-tokens", {"name": TEXT}, "name"),
        ("/users", {"username": "kim", "role": "viewer", "notes": TEXT}, "notes"),
        (
            "/users",
            {"username": "kim", "role": "viewer", "contact": {"name": TEXT}},
            "contact.name",
        ),
        (
            "/users",
            {"username": "kim", "role": "viewer", "contact": {"name": "Kim Lee"}}
            | {"operator": {"label": TEXT}},
            "operator.label",
        ),
        ("/items/delete", {"hids": [other["hid"]], "reason": TEXT}, "reason"),
        ("/countries", {"code": "XA", "name": TEXT}, "name"),
        ("/states", {"country": "CA", "code": "XA", "name": TEXT}, "name"),
    ]
    found = {}
    for headers, tried in ((make.headers, cases), (admin, by_an_admin)):
        for path, body, field in tried:
            answer = client.post(API + path, json=body, headers=headers)
            if answer.status_code != 422 or errors(answer.json()) != {field: UNSEEN}:
                found[path, field] = answer.text
    assert found == {}
    # A bulk edit says it at each item, as a file does.
    body = {"hids": [item["hid"]], "set": {"comments": TEXT}}
    (row,) = make.post("/items/bulk-update", body)["rows"]
    assert (row["outcome"], row["reasons"]) == (
        "rejected",
        [{"field": "comments", "message": UNSEEN}],
    )


@EMPTY
def test_a_file_s_name_and_its_title_are_refused_as_any_text(
    make: Maker, client: TestClient
) -> None:
    item = make.item(name="sw-1")
    given = {"title": "Guide", "kind": "other", "file_name": "guide.txt", "attach_to": item["hid"]}
    for field, text in (("title", TEXT), ("file_name", "gu\u200bide.txt")):
        answer = client.post(
            f"{API}/reference-files",
            params={**given, field: text},
            content=b"a guide",
            headers={**make.headers, "Content-Type": "application/octet-stream"},
        )
        assert errors(answer.json()) == {field: UNSEEN}, answer.text
    answer = client.post(
        f"{API}/imports/preview",
        params={"entity": "tags", "file_name": "ta\u200bgs.csv"},
        content=b"label\nspare\n",
        headers={**make.headers, "Content-Type": "text/csv"},
    )
    assert errors(answer.json()) == {"file_name": UNSEEN}


@EMPTY
def test_a_setting_that_holds_a_text_refuses_it_and_keeps_one_stored_before(
    client: TestClient, admin: dict[str, str]
) -> None:
    def put(key: str, value: Any, version: int) -> Any:
        body = {"value": value, "row_version": version}
        return client.put(f"{API}/settings/{key}", json=body, headers=admin)

    for key, text, said in (
        ("help_url", LINK, "an address that begins with https:// or http://, with no space"),
        ("help_email", "to\u200bols@example.net", "a plain email address"),
        ("help_phone", "+1 555\u200b 0100", "a number to call"),
        ("help_phone", "+1 555 0100 \u115f", "a number to call"),
    ):
        answer = put(key, text, 0)
        assert answer.status_code == 422, (key, answer.text)
        assert errors(answer.json())["value"].startswith(said), (key, answer.text)
    assert put("help_url", "https://example.com/help", 0).status_code == 200
    with cast(FastAPI, client.app).state.sessions() as db:
        (hid,) = db.scalars(select(Setting.hid).where(Setting.key == "help_url"))
    stored_before(client, hid, value=LINK)
    answer = put("help_url", LINK, 1)
    assert (answer.status_code, answer.json()["value"], answer.json()["row_version"]) == (
        200,
        LINK,
        1,
    )


# --- a contact, whose email and numbers take a format ----------------------------------


@EMPTY
def test_an_email_from_before_is_taken_back_also_where_a_format_writes_it_anew(
    make: Maker, client: TestClient
) -> None:
    """`email_lower_case` is on unless an Admin turns it off, and an address held from
    before it has its capitals: sent back as it is, it is written in lower case, as any is."""
    contact = make.contact("Kim Lee", email="kim@example.com")
    stored_before(client, contact["hid"], email="K\u200bim@Example.com")
    path = f"/contacts/{contact['hid']}"
    files = Files(client, make.headers)
    (row,) = files.preview("contacts", files.export("contacts", format="csv"))["rows"]
    assert row["outcome"] == "update", row["reasons"]
    version = contact["row_version"]
    other = make.patch(path, {"row_version": version, "email": "K\u200bim.Lee@Example.com"}, 422)
    assert errors(other) == {"email": "as name@host"}
    same = make.patch(path, {"row_version": version, "email": "K\u200bim@Example.com"})
    assert same["email"] == "k\u200bim@example.com"


@EMPTY
def test_a_person_s_own_profile_refuses_it_and_takes_back_what_is_held(
    make: Maker, client: TestClient, admin: dict[str, str]
) -> None:
    contact = make.contact("Kim Lee")
    label = make.post("/operators", {"label": "KL", "contact_hid": contact["hid"]})
    body = {"username": "kim", "role": "viewer", "access_code": "example-code-01"}
    made = client.post(f"{API}/users", json={**body, "contact_hid": contact["hid"]}, headers=admin)
    assert made.status_code == 201, made.text
    own = sign_in(client, "kim", "example-code-01")
    stored_before(client, contact["hid"], name=TEXT)
    for path, read, field in (
        ("contact", {"contact_hid": contact["hid"], "row_version": contact["row_version"]}, "name"),
        (f"operators/{label['hid']}", {"row_version": label["row_version"]}, "label"),
    ):
        body = {**read, field: f"{TEXT} 2"}
        answer = client.patch(f"{API}/auth/me/{path}", json=body, headers=own)
        assert errors(answer.json()) == {field: UNSEEN}, answer.text
    body = {"contact_hid": contact["hid"], "row_version": contact["row_version"]}
    body |= {"name": TEXT, "organization": "Example Networks"}
    answer = client.patch(f"{API}/auth/me/contact", json=body, headers=own)
    assert answer.status_code == 200, answer.text
    assert answer.json()["contact"]["name"] == TEXT


# --- what moves from one record to another ---------------------------------------------


@EMPTY
def test_what_a_record_holds_from_before_goes_on_with_what_it_is_made_into(make: Maker) -> None:
    """Nobody types it: a stack takes the host name and the name of the item it is made of,
    and a replacement and a stack the ID that a system knows the item by. A number kept for
    the next term begins with the term."""
    watch = make.post("/external-systems", {"name": "NetWatch", "integration": "registered"})
    old, new, alone = (make.item(name=name) for name in ("sw-1", "sw-2", "sw-3"))
    for item in (old, alone):
        body = {"system_hid": watch["hid"], "item_hid": item["hid"], "external_id": "node"}
        known = make.post("/registrations", {**body, "external_id": f"node {item['name']}"})
        stored_before(make.client, known["hid"], external_id=f"{TEXT} {item['name']}")
    stored_before(make.client, alone["hid"], name=TEXT, hostname="sw\u200b3")

    make.post(
        f"/items/{old['hid']}/replace",
        {"row_version": old["row_version"], "new_item_hid": new["hid"], "reason": "rma"},
    )
    (known,) = make.get(f"/items/{new['hid']}")["registrations"]
    assert known["external_id"] == f"{TEXT} sw-1"
    made = make.post(
        f"/items/{alone['hid']}/make-stack", {"row_version": alone["row_version"], "name": TEXT}
    )
    assert (made["name"], made["hostname"]) == (TEXT, "sw\u200b3")
    (known,) = make.get(f"/device-groups/{made['hid']}")["registrations"]
    assert known["external_id"] == f"{TEXT} sw-3"


@EMPTY
@pytest.mark.parametrize("given", ["as it is", "left out", "another"])
def test_a_stack_of_an_item_with_no_name_takes_its_host_name_from_before(
    make: Maker, given: str
) -> None:
    """Make it a stack fills in the host name where the item has no name, and sends it as
    it is. A name that is neither is refused as any."""
    host, entry = "sw\u200b1", make.entry(make.vendor())
    item = make.item(hostname="sw1", serial_number="JN0000X001", catalog_entry_hid=entry["hid"])
    stored_before(make.client, item["hid"], hostname=host)
    path, body = f"/items/{item['hid']}/make-stack", {"row_version": item["row_version"]}
    if given == "another":
        assert errors(make.post(path, {**body, "name": TEXT}, 422)) == {"name": UNSEEN}
        return
    made = make.post(path, body if given == "left out" else {**body, "name": host})
    assert (made["name"], made["hostname"]) == (host, host)


@EMPTY
def test_what_arrives_on_a_request_from_before_is_named_without_the_character(
    make: Maker,
) -> None:
    """hirdir makes the name, and makes no new one that holds what cannot be seen. A place
    on the line is given once, whether an item has it by such a name or by a clean one."""
    entry = make.entry(make.vendor())
    ordered = {"catalog_entry_hid": entry["hid"], "quantity": 4}
    request = make.post("/purchase-requests", {"reference": "RV-3", "lines": [ordered]})
    (line,) = request["lines"]
    path = f"/purchase-lines/{line['hid']}/receive"
    first = make.post(path, {"row_version": line["row_version"], "quantity": 2})
    stored_before(make.client, request["hid"], reference="RV\u200b-3")
    for item in first["items"]:
        stored_before(make.client, item["hid"], name=item["name"].replace("RV", "RV\u200b"))
    # The second is taken off the line, and keeps its name.
    off = make.get(f"/items/{first['items'][1]['hid']}")
    body = {"row_version": off["row_version"], "purchase_line_hid": None}
    assert make.patch(f"/items/{off['hid']}", body)["name"] == "RV\u200b-3/1-002"

    more = make.post(path, {"row_version": first["row_version"], "quantity": 2})

    assert [item["name"] for item in more["items"]] == ["RV-3/1-003", "RV-3/1-004"]
    assert make.get(f"/purchase-requests/{request['hid']}")["reference"] == "RV\u200b-3"


@EMPTY
def test_a_number_kept_from_before_for_the_next_term_begins_with_it(make: Maker) -> None:
    vendor = make.vendor("Example Vendor")
    contract = make.post(
        "/contracts",
        {
            "vendor_hid": vendor["hid"],
            "number": "C-1",
            "starts_on": "2020-01-01",
            "ends_on": "2020-12-31",
        },
    )
    stored_before(
        make.client, contract["hid"], next_number="C\u200b-2", next_starts_on=date(2021, 1, 1)
    )
    path = f"/contracts/{contract['hid']}"
    now = make.get(path)
    assert now["number"] == "C\u200b-2"
    changed = make.patch(path, {"row_version": now["row_version"], "support_level": "8x5"})
    assert (changed["number"], changed["support_level"]) == ("C\u200b-2", "8x5")


@EMPTY
def test_what_a_tool_reports_again_is_taken_as_it_was_stored(make: Maker) -> None:
    """Each report of a monitor says again what it saw before."""
    stack = make.stack(
        "stack-1", [make.item(name="sw-1")], observed_members=[{"position": 2, "pid": "SW-48P"}]
    )
    with cast(FastAPI, make.client.app).state.sessions() as db:
        db.execute(update(ObservedMember).values(pid=TEXT))
        db.commit()
    files = Files(make.client, make.headers)

    def row(members: list[dict[str, Any]]) -> dict[str, Any]:
        record = {"hid": stack["hid"], "observed_members": members}
        envelope = {"schema": "hirdir/1", "entity": "device_groups", "records": [record]}
        return files.preview(None, envelope)["rows"][0]

    assert row([{"position": 2, "pid": TEXT}])["outcome"] == "unchanged"
    refused = row([{"position": 2, "pid": TEXT}, {"position": 3, "pid": f"{TEXT} 3"}])
    assert refused["reasons"] == [
        {"field": "observed_members", "message": f"member 3: pid {UNSEEN}"}
    ]


@EMPTY
def test_a_report_names_its_system_by_the_name_it_has_from_before(make: Maker) -> None:
    """The name is looked for, and stored nowhere. A NUL is in no name, and no database
    looks for one."""
    watch = make.post("/external-systems", {"name": "NetWatch", "integration": "registered"})
    stored_before(make.client, watch["hid"], name=TEXT)
    files = Files(make.client, make.headers)
    text = "name,external_id\nsw-1,node-1\n"
    assert files.preview("items", text, system=TEXT)["job"]["system_hid"] == watch["hid"]
    refused = files.preview("items", text, expect=422, system="Net\x00Watch")
    assert errors(refused) == {"system": UNSEEN}


# --- a file ----------------------------------------------------------------------------

# The columns of a file that are read with another, and store nothing by themselves.
PASSED_OVER = {
    ("circuit_carriers", "circuit"),
    ("circuit_costs", "circuit"),
    ("circuit_devices", "circuit"),
    ("contract_contacts", "vendor"),
    ("contract_coverage", "vendor"),
}


def _row(client: TestClient, admin: dict[str, str], entity: str, row: dict[str, str]) -> Any:
    text = io.StringIO()
    writer = csv.DictWriter(text, list(row), lineterminator="\n")
    writer.writeheader()
    writer.writerow(row)
    job = preview(client, admin, entity, "csv", text.getvalue())["job"]
    (found,) = client.get(f"{API}/imports/{job['hid']}/rows", headers=admin).json()["items"]
    return found


@pytest.mark.parametrize("config", ["richer_db"], indirect=True)
@pytest.mark.parametrize("entity", LOAD_ORDER)
def test_a_text_in_any_column_of_a_file_is_refused_at_the_column(
    client: TestClient, admin: dict[str, str], entity: str
) -> None:
    """The record that holds the first value of each column is given it with the character
    in it. A column that is no text refuses it as what it is no form of."""
    rows = list(csv.DictReader(io.StringIO(export(client, admin, entity, "csv"))))
    wrong = {}
    for column in rows[0]:
        held = next((row for row in rows if row[column] != ""), None)
        if column == "hid" or held is None:
            continue
        text = f"{held[column][:1]}\u200b{held[column][1:]}"
        found = _row(client, admin, entity, {"hid": held["hid"], column: text})
        if (entity, column) in PASSED_OVER:
            assert found["outcome"] == "unchanged", column
            continue
        at = [one["field"] for one in found["reasons"]]
        if found["outcome"] != "rejected" or (
            column not in at and at not in (["pid"], ["record_type"])
        ):
            wrong[column] = found
    assert wrong == {}


@EMPTY
def test_a_row_is_refused_at_the_column_it_names_a_record_to_make_in(make: Maker) -> None:
    """A vendor or a model that a row makes is refused at the row's own column, which is
    not the name the record has it under."""
    request = make.post("/purchase-requests", {"reference": "PR-1", "status": "ordered"})
    files = Files(make.client, make.headers)
    for entity, row, column in (
        ("items", {"name": "sw-1", "vendor": TEXT, "pid": "SW-48P"}, "vendor"),
        ("items", {"name": "sw-1", "vendor": "Example", "pid": TEXT}, "pid"),
        (
            "catalog_entries",
            {"vendor": "Example", "pid": "A", "successor_vendor": TEXT, "successor_pid": "B"},
            "successor_vendor",
        ),
        (
            "catalog_entries",
            {"vendor": "Example", "pid": "A", "successor_pid": TEXT},
            "successor_pid",
        ),
        ("circuits", {"name": "WAN 1", "a_note": "here", "carrier": TEXT}, "carrier"),
        (
            "purchase_lines",
            {"request": request["reference"], "quantity": "1", "pid": TEXT},
            "pid",
        ),
    ):
        text = f"{','.join(row)}\n{','.join(row.values())}\n"
        found = files.preview(entity, text)["rows"][0]
        assert (found["outcome"], found["reasons"]) == (
            "rejected",
            [{"field": column, "message": UNSEEN}],
        )


@EMPTY
def test_a_row_that_waits_from_before_is_refused_alone_when_it_is_applied(make: Maker) -> None:
    """As the notes of the upgrade say: a preview that 0.9.26 made is applied without it."""
    files = Files(make.client, make.headers)
    waiting = files.preview("items", "name,comments\nsw-1,one\nsw-2,two\nsw-3,three\n")
    with cast(FastAPI, make.client.app).state.sessions() as db:
        row = db.get_one(ImportRow, (waiting["job"]["hid"], 2))
        row.values = {**row.values, "comments": TEXT}
        row.changes = [
            {**one, "new": TEXT} if one["field"] == "comments" else one for one in row.changes
        ]
        db.commit()

    job = files.apply(waiting)

    assert (job["status"], job["applied"]) == ("applied", 2)
    rows = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert [row["applied_outcome"] for row in rows] == ["create", "rejected", "create"]
    assert rows[1]["applied_reasons"] == [{"field": "comments", "message": UNSEEN}]


@EMPTY
def test_an_export_loads_back_where_it_is_stored_and_not_into_another_inventory(
    make: Maker, client: TestClient
) -> None:
    """A text from before stays in its record when its own file is loaded over it. A record
    that the file makes is refused at the field: one such name would be a new one."""
    item = make.item(name="sw-1", comments="kept\nas it is")
    stored_before(client, item["hid"], name=TEXT)
    files = Files(client, make.headers)
    text = files.export("items", format="csv", own_values=True)
    assert TEXT in text
    preview = files.preview("items", text)
    assert [row["outcome"] for row in preview["rows"]] == ["unchanged"]
    changed = files.load("items", text.replace("as it is", "as it was"))
    assert changed["updated"] == 1
    assert make.get(f"/items/{item['hid']}")["name"] == TEXT

    elsewhere = f"name,comments\n{TEXT} 2,new\nsw-2,new\n"
    refused, taken = files.preview("items", elsewhere)["rows"]
    assert (refused["outcome"], refused["reasons"]) == (
        "rejected",
        [{"field": "name", "message": UNSEEN}],
    )
    assert taken["outcome"] == "create"


@pytest.mark.parametrize("config", ["richer_db"], indirect=True)
def test_every_text_from_before_loads_back_from_its_own_file(
    client: TestClient, admin: dict[str, str]
) -> None:
    """Every name and long text of every table holds one, with what each is compared by, so
    that each row names the others by such texts too: each file changes nothing."""
    held = 0
    with cast(FastAPI, client.app).state.sessions() as db:
        for mapper in Base.registry.mappers:
            names = [column.key for column in mapper.column_attrs if column.key in FREE_TEXTS]
            for record in db.scalars(select(mapper.class_)) if names else ():
                for name in names:
                    if (text := getattr(record, name)) is None:
                        continue
                    setattr(record, name, f"{text[:1]}\u200b{text[1:]}")
                    if hasattr(record, f"{name}_key"):
                        setattr(record, f"{name}_key", records.key(getattr(record, name)))
                    held += 1
        db.commit()
    assert held > 300
    for entity in LOAD_ORDER:
        assert_loads_back(client, admin, entity, "csv")


# --- the command line ------------------------------------------------------------------


@EMPTY
def test_the_command_line_says_which_field_is_refused(
    run: Any, make: Maker, tmp_path: Path
) -> None:
    item = make.item(name="sw-1")
    said = run("items", "set", "sw-1", f"hostname={TEXT}", expect=4)
    assert f"hostname: {UNSEEN}" in said.stdout + said.stderr
    assert make.get(f"/items/{item['hid']}")["hostname"] is None
    run("items", "set", "sw-1", "comments=one\ntwo")
    path = tmp_path / "tags.csv"
    path.write_text(f"label\n{TEXT}\n", encoding="utf-8")
    said = run("import", str(path), "--entity", "tags", "--apply", expect=4)
    assert UNSEEN in said.stdout + said.stderr
    assert make.get("/tags") == []
