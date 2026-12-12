"""Every table exported from one place, all of them at once, and the users (P-286, P-288)."""

import csv
import io
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from hirdir.db.models import AuditEvent, ServiceToken, User
from hirdir.io import kept
from hirdir.io.entities import LISTS, LOAD_ORDER
from tests.api.inventory import API, Maker


def tables(client: TestClient, headers: dict[str, str]) -> list[dict]:
    response = client.get(f"{API}/exports/tables", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def test_every_table_is_listed_in_the_order_of_loading_with_its_count_and_columns(
    client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    make.vendor("Juniper")
    make.vendor("Cisco")
    listed = tables(client, viewer)
    assert [table["entity"] for table in listed] == list(LOAD_ORDER)
    by_entity = {table["entity"]: table for table in listed}
    assert by_entity["vendors"] == {
        "entity": "vendors",
        "label": "Vendors",
        "file": "vendors",
        "count": 2,
        "columns": ["hid", "name", "aliases", "enterprise_number", "notes", "review_status"],
    }
    assert by_entity["catalog_entries"]["file"] == "catalog-entries"
    assert by_entity["items"]["count"] == 0
    assert all(table["columns"][0] == "hid" for table in listed)


def test_an_empty_table_exports_as_its_template(client: TestClient, viewer: dict[str, str]) -> None:
    """Every table of a new inventory is empty but the lists of countries and states,
    which it starts with (P-321)."""
    listed = tables(client, viewer)
    assert [table["count"] for table in listed if table["entity"] in LISTS] == [55, 633]
    for table in (table for table in listed if table["entity"] not in LISTS):
        response = client.post(
            f"{API}/exports",
            json={"entity": table["entity"], "own_values": True},
            headers=viewer,
        )
        assert response.status_code == 200, response.text
        assert list(csv.reader(io.StringIO(response.text))) == [table["columns"]]
        as_json = client.post(
            f"{API}/exports",
            json={"entity": table["entity"], "format": "json"},
            headers=viewer,
        ).json()
        assert as_json["records"] == []
        assert as_json["entity"] == table["entity"]


def test_every_table_is_one_zip_named_as_the_examples_are(
    client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    make.vendor("Juniper")
    for format_ in ("csv", "json"):
        response = client.post(f"{API}/exports/all", json={"format": format_}, headers=viewer)
        assert response.status_code == 200, response.text
        assert response.headers["content-type"] == "application/zip"
        name = response.headers["content-disposition"]
        assert name.startswith(f'attachment; filename="hirdir-all-{format_}-')
        assert name.endswith('.zip"')
        archive = zipfile.ZipFile(io.BytesIO(response.content))
        assert archive.namelist() == [
            f"{entity.replace('_', '-')}.{format_}" for entity in LOAD_ORDER
        ]
        alone = client.post(
            f"{API}/exports",
            json={
                "entity": "vendors",
                "format": format_,
                "own_values": True,
                "include_archived": True,
                "include_drafts": True,
            },
            headers=viewer,
        )
        assert archive.read(f"vendors.{format_}").decode() == alone.text


def test_the_zip_takes_a_format_it_knows(client: TestClient, viewer: dict[str, str]) -> None:
    response = client.post(f"{API}/exports/all", json={"format": "xlsx"}, headers=viewer)
    assert response.status_code == 422, response.text


# --- the users, for an Admin (P-288) ---------------------------------------------------

USER_COLUMNS = [
    "username",
    "name",
    "email",
    "phone",
    "phone2",
    "role",
    "groups",
    "operators",
    "kind",
    "answerable",
    "state",
    "record_status",
    "last_sign_in_at",
    "notes",
]


def export_users(client: TestClient, headers: dict[str, str], expect: int = 200) -> str:
    response = client.post(f"{API}/users/export", headers=headers)
    assert response.status_code == expect, response.text
    return response.text


def test_the_users_are_a_file_for_an_admin_alone(
    client: TestClient, admin: dict[str, str], inventory: dict[str, str], viewer: dict[str, str]
) -> None:
    export_users(client, inventory, expect=403)
    export_users(client, viewer, expect=403)
    response = client.post(f"{API}/users/export", headers=admin)
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    name = response.headers["content-disposition"]
    assert name.startswith('attachment; filename="hirdir-users-')
    assert name.endswith('.csv"')
    rows = list(csv.DictReader(io.StringIO(response.text)))
    assert [row["username"] for row in rows] == ["ada", "ivy", "vic"]
    assert [row["role"] for row in rows] == ["admin", "inventory", "viewer"]


def test_a_row_tells_the_person_the_role_in_force_the_groups_and_the_operators(
    client: TestClient, admin: dict[str, str], make: Maker
) -> None:
    people = Maker(client, admin)
    made = people.post(
        "/users",
        {
            "role": "viewer",
            "username": "ex-ops",
            "contact": {
                "name": "Example Person",
                "email": "example.person@example.net",
                "phone": "+1 555 0100",
                "phone2": "@desk",
            },
        },
    )["user"]
    service = people.post("/users", {"username": "ex-service", "kind": "service"})
    people.post(f"/users/{service['user']['hid']}/service-tokens", {"name": "monitoring"})
    for name, role in (("Example Team East", "inventory"), ("Example Readers", "viewer")):
        group = people.post("/user-groups", {"name": name})
        people.post("/role-grants", {"role": role, "group_hid": group["hid"]})
        response = client.put(
            f"{API}/user-groups/{group['hid']}/members/{made['hid']}", headers=admin
        )
        assert response.status_code == 204, response.text
    people.post("/users", {"username": "ex-agent", "kind": "agent", "answerable_hid": made["hid"]})
    contact = made["contact_hid"]
    make.post("/operators", {"label": "EP", "contact_hid": contact})
    make.post("/operators", {"label": "ex-ops", "contact_hid": contact})
    gone = make.post("/operators", {"label": "EP-old", "contact_hid": contact})
    make.release(gone)
    people.patch(f"/users/{made['hid']}", {"row_version": made["row_version"], "disabled": True})
    rows = {
        row["username"]: row for row in csv.DictReader(io.StringIO(export_users(client, admin)))
    }
    assert list(rows["ex-ops"]) == USER_COLUMNS
    assert rows["ex-ops"] == {
        "username": "ex-ops",
        "name": "Example Person",
        "email": "example.person@example.net",
        # A cell that a spreadsheet would run as a formula is guarded, as in every file.
        "phone": "'+1 555 0100",
        "phone2": "'@desk",
        "role": "inventory",
        "groups": "Example Readers;Example Team East",
        "operators": "EP;ex-ops",
        "kind": "person",
        "answerable": "",
        "state": "disabled",
        "record_status": "active",
        "last_sign_in_at": "",
        "notes": "",
    }
    assert rows["ex-service"] == {
        **dict.fromkeys(USER_COLUMNS, ""),
        "username": "ex-service",
        "kind": "service",
        "state": "enabled",
        "record_status": "active",
    }
    # An agent, with the username of the person answerable for it (P-316).
    assert rows["ex-agent"] == {
        **dict.fromkeys(USER_COLUMNS, ""),
        "username": "ex-agent",
        "kind": "agent",
        "answerable": "ex-ops",
        "state": "enabled",
        "record_status": "active",
    }
    # A time is written in the one form the API gives it, in UTC: ...Z.
    ada = next(one for one in people.get("/users")["items"] if one["username"] == "ada")
    assert rows["ada"]["last_sign_in_at"] == ada["last_sign_in_at"]
    assert rows["ada"]["last_sign_in_at"].endswith("Z")


def test_the_users_file_holds_no_access_code_token_or_hash_and_is_audited(
    client: TestClient, admin: dict[str, str], db: Session
) -> None:
    people = Maker(client, admin)
    made = people.post(
        "/users", {"role": "viewer", "username": "ex-person", "access_code": "a-secret-code-1"}
    )
    service = people.post("/users", {"username": "ex-service", "kind": "service"})
    token = people.post(f"/users/{service['user']['hid']}/service-tokens", {"name": "a tool"})
    text = export_users(client, admin)
    db.expire_all()
    secrets = [made["access_code"], token["secret"], admin["Authorization"].split()[1]]
    secrets += [hashed for hashed in db.scalars(select(User.access_code_hash)) if hashed]
    secrets += list(db.scalars(select(ServiceToken.token_hash)))
    # The new person's code, the token's secret, the Admin's own session, and the hashes
    # of the codes of the four people and of the token.
    assert len(secrets) >= 3 + 4 + 1
    for secret in secrets:
        assert secret not in text
    header, *rows = list(csv.reader(io.StringIO(text)))
    assert header == USER_COLUMNS
    assert len(rows) == 5
    assert all(len(row) == len(USER_COLUMNS) for row in rows)
    events = list(db.scalars(select(AuditEvent).where(AuditEvent.action == "export")))
    assert len(events) == 1
    assert (events[0].record_type, events[0].record_hid) == ("user", None)
    assert events[0].actor_hid == db.scalar(select(User.hid).where(User.username == "ada"))
    told = {entry["field"]: entry["new"] for entry in events[0].changes}
    assert told["users"] == 5
    assert told["file_name"].startswith("hirdir-users-")


def test_taking_every_table_out_is_audited_once_and_one_table_is_not(
    client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    """The owner's answer (P-286): the whole inventory taken out is in the trail, with
    who took it and in which format; the export of one table is not, as it never was."""
    make.vendor("Juniper")
    before = len(make.audit())
    alone = client.post(
        f"{API}/exports", json={"entity": "vendors", "format": "csv"}, headers=viewer
    )
    assert alone.status_code == 200, alone.text
    assert len(make.audit()) == before

    whoami = client.get(f"{API}/auth/me", headers=viewer).json()
    response = client.post(f"{API}/exports/all", json={"format": "json"}, headers=viewer)
    assert response.status_code == 200, response.text
    events = make.audit()
    assert len(events) == before + 1
    event = events[0]
    assert (event["action"], event["record_type"], event["record_hid"]) == (
        "export",
        "inventory",
        None,
    )
    assert event["actor_hid"] == whoami["hid"]
    said = {change["field"]: change["new"] for change in event["changes"]}
    name = response.headers["content-disposition"].split('"')[1]
    assert said == {"file_name": name, "format": "json", "tables": len(LOAD_ORDER)}

    # A format that is refused takes nothing out and writes nothing.
    refused = client.post(f"{API}/exports/all", json={"format": "xlsx"}, headers=viewer)
    assert refused.status_code == 422
    assert len(make.audit()) == before + 1


def test_an_export_leaves_the_kept_answers_good(
    make: Maker, client: TestClient, admin: dict[str, str], db: Session
) -> None:
    """An export is noted and changes nothing: no report is worked out again for one."""
    stamp = kept.stamp(db)
    for path, body in (("/exports/all", {"format": "csv"}), ("/users/export", None)):
        assert client.post(f"{API}{path}", json=body, headers=admin).status_code == 200
    db.rollback()
    assert kept.stamp(db) == stamp
    assert [event["action"] for event in make.audit()[:2]] == ["export", "export"]
    make.vendor("Juniper")
    db.rollback()
    assert kept.stamp(db) != stamp


def test_a_whole_table_is_asked_for_by_one_word_and_is_what_the_zip_holds(
    client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    """`whole` is the server's rule of what loads back, so that no page copies it: the
    items among them, which the zip writes with each before the minor items in it."""
    chassis = make.item(name="ex-chassis-01")
    make.item(name="a-card-of-it", parent_item_hid=chassis["hid"], position="slot 1")
    retired = make.contact("Example Retired")
    make.post(f"/contacts/{retired['hid']}/retire", {"row_version": retired["row_version"]}, 200)
    zipped = client.post(f"{API}/exports/all", json={"format": "csv"}, headers=viewer)
    archive = zipfile.ZipFile(io.BytesIO(zipped.content))
    for entity in ("items", "contacts"):
        alone = client.post(
            f"{API}/exports", json={"entity": entity, "whole": True}, headers=viewer
        )
        assert alone.status_code == 200, alone.text
        assert alone.text == archive.read(f"{entity}.csv").decode(), entity
    names = [row["name"] for row in csv.DictReader(io.StringIO(alone.text))]
    assert "Example Retired" in names
    # Narrowed, it would be no whole table: refused, and not passed over.
    for beside in (
        {"filter": "name:eq:x"},
        {"sort": ["name"]},
        {"columns": ["name"]},
        {"hids": [retired["hid"]]},
        {"include_sources": True},
        {"place_codes": True},
    ):
        refused = client.post(
            f"{API}/exports", json={"entity": "contacts", "whole": True, **beside}, headers=viewer
        )
        assert refused.status_code == 422, beside
        (error,) = refused.json()["errors"]
        assert error["field"] == "whole", beside
        assert next(iter(beside)) in error["message"], beside
    # What says the same as whole does is taken with it.
    same = client.post(
        f"{API}/exports",
        json={"entity": "contacts", "whole": True, "own_values": True, "include_archived": True},
        headers=viewer,
    )
    assert same.text == alone.text
