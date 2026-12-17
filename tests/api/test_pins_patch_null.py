"""What a `PATCH` does with null in each field of a record (P-373 (7)).

Pins today's answer for 0.9.25 (P-370). P-373 (7) makes a `PATCH` read null alike for
every record, a clear for an optional field and a 422 for a required one: a group's
description and a user's fields are read so since round 2. It leaves out the routes of
the signed-in person's own records, which have no list to find one in.

Each route is tried on a record of the examples, the one of its kind that has the most
of the fields its `PATCH` takes, as `hirdir admin load-examples` loads them. Each field
is sent as null by itself, by an Admin; a field that changed is given its value back
before the next. The table, `pins/patch_null.json`, says for each route and field:
`cleared` where it had a value and has none after; `blank, as it was` where it had none;
`kept` where the request was answered 200 and the value stayed; `set to` and the value,
where it was answered 200 and the field took another value; `not shown` where the answer
does not hold the field; or the status and what the refusal says of each field.

A field that is `kept` or `set to` a value reads null as neither a clear nor a 422.
P-373 (7) makes it one of the two, so the table does not hold such a field to today's
answer alone: a clear, or a 422 on the field, passes there too. Any other answer fails.
"""

import json
import re
import shutil
from collections.abc import Iterator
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
    (Path(__file__).parent / "pins" / "patch_null.json").read_text(encoding="utf-8")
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


def agrees(field: str, pinned: str | None, said: str) -> bool:
    """Say whether what a `PATCH` of null did with a field is the pinned answer, or, where
    null is read as neither a clear nor a 422 today, one that P-373 (7) asks for."""
    if pinned == said:
        return True
    ignored = pinned is not None and (pinned == "kept" or pinned.startswith("set to "))
    return ignored and (said == "cleared" or said.startswith(f"422 {field}: "))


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
    """Sends a `PATCH` of null field by field to one record of a route."""

    def __init__(self, client: TestClient, headers: dict[str, str], path: str, fields: list[str]):
        self.client, self.headers, self.fields, self.path = client, headers, fields, path
        self.list_path, self.at = self._record(path)
        self.now = self.read()

    def _get(self, path: str, **params: Any) -> Any:
        response = self.client.get(path, params=params, headers=self.headers)
        if response.status_code == 422 and params:
            response = self.client.get(path, headers=self.headers)
        return response.json() if response.status_code == 200 else None

    def _listed(self, path: str) -> list[dict[str, Any]]:
        return _rows(self._get(path, limit=1000, include_archived=True, include_drafts=True) or [])

    def _record(self, path: str) -> tuple[str, str]:
        """Return the list a record of the route is read from, and the record's path."""
        names = NAMED.findall(path)
        parent = path[: path.index(names[0]) - 1]
        candidates = [(parent, f"{parent}/{one['hid']}", one) for one in self._listed(parent)]
        if len(names) == 2:
            child = path[path.index(names[0]) + len(names[0]) : path.index(names[1]) - 1]
            candidates = [
                (f"{at}{child}", f"{at}{child}/{one['hid']}", one)
                for _, at, _ in candidates
                for one in self._listed(f"{at}{child}")
            ]
        assert candidates, f"the examples have no record of {path}"
        list_path, at, _ = max(candidates, key=lambda found: self._filled(found[2]))
        return list_path, at

    def _filled(self, record: dict[str, Any]) -> tuple[int, str]:
        """Return how many of the fields a record has, as its list shows it, and then what
        they hold with no HID, which the examples are given anew each time they are
        loaded."""
        given = {name: record.get(name) for name in self.fields}
        count = sum(1 for value in given.values() if value not in (None, [], ""))
        return count, HID.sub("", json.dumps(given, sort_keys=True, default=str))

    def _read(self, list_path: str, at: str) -> dict[str, Any] | None:
        hid = at.rsplit("/", 1)[1]
        record = self._get(at) if list_path.count("/") == 3 else None
        if record is None:
            record = next((one for one in self._listed(list_path) if one["hid"] == hid), None)
        return record

    def read(self) -> dict[str, Any]:
        found = self._read(self.list_path, self.at)
        assert found is not None, self.at
        return found

    def patch(self, version: int, body: dict[str, Any]) -> Any:
        body = {"row_version": version, **ALONG.get(self.path, {}), **body}
        return self.client.patch(self.at, json=body, headers=self.headers)

    def null(self, field: str) -> str:
        """Send one field as null, say what became of it, and give it its value back."""
        before = self.now
        answer = self.patch(before["row_version"], {field: None})
        if answer.status_code != 200:
            problem = answer.json()
            said = "; ".join(f"{one['field']}: {one['message']}" for one in problem["errors"])
            return f"{answer.status_code} {said or problem['detail']}"
        self.now = after = answer.json()
        if field not in after:
            return "not shown"
        if after[field] == before.get(field) and after[field] not in (None, [], ""):
            return "kept"
        if after[field] not in (None, [], ""):
            said = f"set to {json.dumps(after[field])}"
        elif before.get(field) in (None, [], ""):
            return "blank, as it was"
        else:
            said = "cleared"
        restored = self.patch(after["row_version"], {field: before[field]})
        assert restored.status_code == 200, (field, restored.text)
        self.now = restored.json()
        return said


def _made(client: TestClient, headers: dict[str, str], path: str) -> None:
    """Make a record of a kind that the examples have none of: a week of the capacity
    balance, a user with a contact and notes, a group of users, and a link to a file kept
    elsewhere, put on an item."""
    if path == "/api/v1/capacity-records/{hid}":
        response = client.post(path[:-6], json={"note": "the first week"}, headers=headers)
    elif path == "/api/v1/users/{hid}":
        body = {
            "username": "kim",
            "kind": "person",
            "role": "viewer",
            "contact": {"name": "Kim Lee", "email": "kim@example.com"},
            "notes": "On call in the first week",
        }
        response = client.post(path[:-6], json=body, headers=headers)
    elif path == "/api/v1/user-groups/{hid}":
        body = {"name": "Example operations", "description": "The team on call"}
        response = client.post(path[:-6], json=body, headers=headers)
    elif path == "/api/v1/reference-files/{hid}":
        item = client.get("/api/v1/items", params={"limit": 1}, headers=headers).json()
        kinds = client.get("/api/v1/choices", params={"list": "reference_kind"}, headers=headers)
        body = {
            "title": "Example datasheet",
            "kind": _rows(kinds.json())[0]["value"],
            "url": "https://example.com/datasheet.pdf",
            "notes": "a note",
            "attach_to": [item["items"][0]["hid"]],
        }
        response = client.post(f"{path[:-6]}/links", json=body, headers=headers)
    else:
        return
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
            if field not in answers or not agrees(field, TABLE[path].get(field), answers[field])
        }
        for path, answers in found.items()
    }
    wrong = {path: fields for path, fields in wrong.items() if fields}
    assert not wrong, wrong
