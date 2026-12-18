"""What a tool reports (P-248): a row of a file read from an external system is found by
that system's own identifier, and what a file that is everything the system reports
does not name is marked `not_reported`."""

import shlex
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.io import imports
from tests.api import test_cli
from tests.api.inventory import API, Maker, errors, stored_before, wait_for_job
from tests.api.test_files import Files, changes, counts

SYSTEM = "Example vCenter"
HEAD = "external_id,name,description"
# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _system(make: Maker, name: str = SYSTEM) -> dict[str, Any]:
    return make.post(
        "/external-systems", {"name": name, "kind": "other", "integration": "registered"}
    )


def _vm(make: Maker, name: str) -> dict[str, Any]:
    return make.item(name=name)


def _register(
    make: Maker, system: dict[str, Any], item: dict[str, Any], external_id: str | None, **more: Any
) -> dict[str, Any]:
    body = {"system_hid": system["hid"], "item_hid": item["hid"], "external_id": external_id}
    return make.post("/registrations", {**body, **more})


def _registration(make: Maker, system: dict[str, Any], item: dict[str, Any]) -> dict[str, Any]:
    found = make.get(f"/items/{item['hid']}")["registrations"]
    shown = next(one for one in found if one["system"]["hid"] == system["hid"])
    return make.get(f"/registrations/{shown['hid']}")


def _csv(*rows: str) -> str:
    return "\n".join([HEAD, *rows]) + "\n"


# --- a row found by the tool's own identifier ---------------------------------------


def test_a_row_finds_the_item_its_system_knows_by_its_identifier_whatever_it_is_called(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    app = _vm(make, "site2-vm-app01")
    registration = _register(make, system, app, "vm-101")

    preview = files.preview("items", _csv("vm-101,site2-vm-app01-renamed,"), system=SYSTEM)

    assert counts(preview["job"]) == (0, 1, 0, 0)
    assert (preview["job"]["system_hid"], preview["job"]["system"]["name"]) == (
        system["hid"],
        SYSTEM,
    )
    [row] = preview["rows"]
    assert row["record_hid"] == app["hid"]
    assert changes(row) == {"name": ("site2-vm-app01", "site2-vm-app01-renamed")}
    files.apply(preview)
    assert make.get(f"/items/{app['hid']}")["name"] == "site2-vm-app01-renamed"
    assert make.get("/items", limit=1)["total"] == 1
    confirmed = make.get(f"/registrations/{registration['hid']}")
    assert (confirmed["status"], confirmed["external_id"]) == ("registered", "vm-101")
    assert confirmed["confirmed_at"] is not None


def test_a_row_no_registration_answers_is_matched_as_any_row_and_registers_its_item(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    web = _vm(make, "site2-vm-web01")
    text = _csv("vm-102,site2-vm-web01,", "vm-103,site2-ctr-dns1,a container")

    preview = files.preview("items", text, system=system["hid"])

    assert counts(preview["job"]) == (1, 1, 0, 0)
    first, second = preview["rows"]
    # A registration made says so, in the file's own words.
    assert (first["record_hid"], changes(first)) == (
        web["hid"],
        {"external_id": (None, "vm-102"), "registration": (None, "registered")},
    )
    assert changes(second)["external_id"] == (None, "vm-103")
    assert changes(second)["registration"] == (None, "registered")
    files.apply(preview)
    assert _registration(make, system, web)["external_id"] == "vm-102"
    made = make.get("/items", filter="name:eq:site2-ctr-dns1")["items"]
    [dns] = made
    assert _registration(make, system, dns)["external_id"] == "vm-103"

    # Loaded again, nothing changes but when the system last agreed.
    before = [_registration(make, system, one) for one in (web, dns)]
    events_before = make.audit(record_type="registration", limit=1000)
    again = files.preview("items", text, system=SYSTEM)
    assert counts(again["job"]) == (0, 0, 2, 0)
    job = files.apply(again)
    after = [_registration(make, system, one) for one in (web, dns)]
    # Each confirmation moves when the system last agreed, and nothing else: no version,
    # and no event of its own. The import's event of its apply counts them.
    for was, now in zip(before, after, strict=True):
        assert now["row_version"] == was["row_version"]
        assert now["updated_at"] == was["updated_at"]
        assert now["confirmed_at"] > was["confirmed_at"]
    assert make.audit(record_type="registration", limit=1000) == events_before
    [applied] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply")
    told = {entry["field"]: entry["new"] for entry in applied["changes"]}
    assert (told["system"], told["confirmed"]) == (system["hid"], 2)
    assert make.get("/items", limit=1)["total"] == 2


def test_a_row_with_no_identifier_is_matched_as_any_row_and_registers_nothing(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    web = _vm(make, "site2-vm-web01")

    files.load("items", _csv(",site2-vm-web01,a web server"), system=SYSTEM)

    assert make.get(f"/items/{web['hid']}")["description"] == "a web server"
    assert make.get(f"/items/{web['hid']}")["registrations"] == []
    assert system["hid"]


def test_an_identifier_two_items_have_and_an_item_known_otherwise_are_errors_on_the_row(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    one, two, known = (_vm(make, f"site2-vm-app0{number}") for number in (1, 2, 3))
    _register(make, system, one, "vm-201")
    _register(make, system, known, "vm-203")
    # A person is refused the second (P-349): a file of registrations brings it.
    rows = f"system,item,external_id\n{SYSTEM},{two['name']},vm-201\n"
    files.apply(files.preview("registrations", rows))

    preview = files.preview(
        "items", _csv("vm-201,site2-vm-app01,", "vm-299,site2-vm-app03,"), system=SYSTEM
    )

    first, second = preview["rows"]
    assert first["outcome"] == second["outcome"] == "rejected"
    assert {reason["field"] for reason in first["reasons"]} == {"external_id"}
    assert "more than one item" in first["reasons"][0]["message"]
    assert {reason["field"] for reason in second["reasons"]} == {"external_id"}
    assert "vm-203" in second["reasons"][0]["message"]


def test_a_row_the_system_reports_for_a_retired_item_is_rejected_and_changes_nothing(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    app = _vm(make, "site2-vm-app01")
    registration = _register(make, system, app, "vm-101")
    now = make.get(f"/items/{app['hid']}")
    make.post(f"/items/{app['hid']}/retire", {"row_version": now["row_version"]}, 200)
    before = make.get(f"/items/{app['hid']}")
    text = _csv("vm-101,site2-vm-app01-renamed,")

    preview = files.preview("items", text, system=SYSTEM)

    [row] = preview["rows"]
    assert row["outcome"] == "rejected"
    assert {reason["field"] for reason in row["reasons"]} == {"external_id"}
    assert row["reasons"][0]["message"] == (
        "the item site2-vm-app01 is retired: bring it back first, or remove its registration "
        "so that the row makes a new record"
    )
    files.apply(preview, skip_rejected="true")
    assert make.get(f"/items/{app['hid']}") == before
    kept = make.get(f"/registrations/{registration['hid']}")
    assert (kept["row_version"], kept["confirmed_at"]) == (
        registration["row_version"],
        registration["confirmed_at"],
    )

    # Brought back, the same row changes it.
    back = make.get(f"/items/{app['hid']}")
    make.patch(
        f"/items/{app['hid']}", {"row_version": back["row_version"], "record_status": "active"}
    )
    files.load("items", text, system=SYSTEM)
    assert make.get(f"/items/{app['hid']}")["name"] == "site2-vm-app01-renamed"


def test_a_retired_item_whose_registration_is_removed_leaves_the_row_a_new_record(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    app = _vm(make, "site2-vm-app01")
    registration = _register(make, system, app, "vm-101")
    now = make.get(f"/items/{app['hid']}")
    make.post(f"/items/{app['hid']}/retire", {"row_version": now["row_version"]}, 200)
    make.delete(f"/registrations/{registration['hid']}")

    files.load("items", _csv("vm-101,site2-vm-app01,"), system=SYSTEM)

    made = make.get("/items", filter="name:eq:site2-vm-app01")["items"]
    [new] = [one for one in made if one["hid"] != app["hid"]]
    assert _registration(make, system, new)["external_id"] == "vm-101"
    assert make.get(f"/items/{app['hid']}")["record_status"] == "retired"


def test_a_row_that_names_its_item_by_hid_is_held_to_the_identifier_as_any_row(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    same, other, known = (_vm(make, f"site2-vm-app0{number}") for number in (1, 2, 3))
    _register(make, system, same, "vm-101")
    _register(make, system, other, "vm-103")
    _register(make, system, known, "vm-104")
    text = "\n".join(
        [
            "hid,external_id,description",
            f"{same['hid']},vm-101,the same item",
            # Another item's identifier, given to this one by its HID.
            f"{known['hid']},vm-103,",
            # An item the system knows under another identifier.
            f"{other['hid']},vm-199,",
        ]
    )

    preview = files.preview("items", text + "\n", system=SYSTEM)

    first, second, third = preview["rows"]
    assert first["outcome"] == "update"
    assert second["outcome"] == third["outcome"] == "rejected"
    assert {reason["field"] for reason in second["reasons"]} == {"external_id"}
    assert "site2-vm-app02" in second["reasons"][0]["message"]
    assert {reason["field"] for reason in third["reasons"]} == {"external_id"}
    assert "vm-103" in third["reasons"][0]["message"]
    files.apply(preview, skip_rejected="true")
    assert _registration(make, system, known)["external_id"] == "vm-104"
    assert _registration(make, system, other)["external_id"] == "vm-103"
    # The identifier stays one item's: a row that gives it finds that one.
    again = files.preview("items", _csv("vm-103,site2-vm-app02,"), system=SYSTEM)
    assert [row["outcome"] for row in again["rows"]] == ["unchanged"]


# --- a registration that is removed (P-349) -----------------------------------------


def _reports(*rows: str) -> str:
    """A file of a monitor: what it knows each thing by, and what it saw of it."""
    return "\n".join(["hid,external_id,observed_status", *rows]) + "\n"


def _handed_on(
    make: Maker, system: dict[str, Any], external_id: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Two switches as a replacement leaves them: the one that left has its registration
    removed, and the one that came has one under the same identifier, not confirmed."""
    left, came = _vm(make, "site2-sw-old"), _vm(make, "site2-sw-new")
    _register(make, system, left, external_id, status="removed")
    _register(make, system, came, external_id)
    return left, came


def test_an_identifier_finds_the_live_registration_and_not_the_one_that_is_removed(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    left, came = _handed_on(make, system, "node-1")
    before = _registration(make, system, left)

    preview = files.preview("items", _reports(",node-1,online"), system=SYSTEM)

    [row] = preview["rows"]
    assert (row["outcome"], row["record_hid"], row["notes"]) == ("update", came["hid"], [])
    files.apply(preview)
    assert make.get(f"/items/{came['hid']}")["observed_status"] == "online"
    assert _registration(make, system, came)["confirmed_at"] is not None
    assert make.get(f"/items/{left['hid']}")["observed_status"] is None
    assert _registration(make, system, left) == before


def test_a_removed_registration_refuses_no_row_and_a_live_one_does(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    left, came = _handed_on(make, system, "node-1")

    # The item that came, named by its HID: that the other had the identifier is no matter.
    named = files.preview("items", _reports(f"{came['hid']},node-1,online"), system=SYSTEM)
    assert counts(named["job"]) == (0, 1, 0, 0)
    # The one that left, named by its HID: the identifier is another item's now.
    stale = files.preview("items", _reports(f"{left['hid']},node-1,online"), system=SYSTEM)
    [row] = stale["rows"]
    assert row["outcome"] == "rejected"
    assert "site2-sw-new" in row["reasons"][0]["message"]


def test_a_report_leaves_a_removed_registration_removed_and_keeps_what_was_seen(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    cleared, other = _vm(make, "site2-sw-01"), _vm(make, "site2-sw-02")
    _register(make, system, cleared, "node-1", status="removed")
    _register(make, system, other, "node-2")
    before = _registration(make, system, cleared)
    text = _reports(",node-1,unreachable", ",node-2,online")

    preview = files.preview("items", text, system=SYSTEM, complete="true")

    first, second = preview["rows"]
    assert (first["outcome"], first["record_hid"]) == ("update", cleared["hid"])
    assert changes(first) == {"observed_status": (None, "unreachable")}
    assert first["notes"] == [
        f"its registration with {SYSTEM} is removed, and stays so until a person registers it again"
    ]
    assert second["notes"] == []
    job = files.apply(preview)
    assert (job["status"], job["applied"], job["not_reported"]) == ("applied", 2, 0)
    assert make.get(f"/items/{cleared['hid']}")["observed_status"] == "unreachable"
    assert _registration(make, system, cleared) == before
    # The import's event counts what it confirmed: the other one alone.
    [applied] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply")
    assert {"field": "confirmed", "old": None, "new": 1} in applied["changes"]


def test_a_removed_registration_under_another_identifier_refuses_no_row(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    spare = _vm(make, "site2-sw-01")
    _register(make, system, spare, "node-1", status="removed")
    before = _registration(make, system, spare)

    for text in (_csv("node-9,site2-sw-01,a spare"), _reports(f"{spare['hid']},node-9,online")):
        preview = files.preview("items", text, system=SYSTEM)
        [row] = preview["rows"]
        assert (row["outcome"], row["record_hid"]) == ("update", spare["hid"])
        assert len(row["notes"]) == 1
        files.apply(preview)
        assert _registration(make, system, spare) == before


def test_of_several_removed_registrations_the_one_changed_last_is_found(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    first, second = _vm(make, "site2-sw-01"), _vm(make, "site2-sw-02")
    changed = _register(make, system, first, "node-1")
    _register(make, system, second, "node-1", status="removed")
    make.patch(
        f"/registrations/{changed['hid']}",
        {"row_version": changed["row_version"], "status": "removed"},
    )

    preview = files.preview("items", _reports(",node-1,online"), system=SYSTEM)

    assert preview["rows"][0]["record_hid"] == first["hid"]


def test_a_removed_registration_finds_no_retired_item(make: Maker, files: Files) -> None:
    system = _system(make)
    gone = _vm(make, "site2-sw-01")
    _register(make, system, gone, "node-1", status="removed")
    now = make.get(f"/items/{gone['hid']}")
    make.post(f"/items/{gone['hid']}/retire", {"row_version": now["row_version"]}, 200)

    preview = files.preview("items", _csv("node-1,site2-sw-01,"), system=SYSTEM)

    [row] = preview["rows"]
    assert (row["outcome"], row["record_hid"]) == ("create", None)


def test_a_report_makes_a_pending_registration_registered(make: Maker, files: Files) -> None:
    system = _system(make)
    asked = _vm(make, "site2-sw-01")
    _register(make, system, asked, None, status="pending")

    files.load("items", _csv("node-1,site2-sw-01,"), system=SYSTEM)

    taken = _registration(make, system, asked)
    assert (taken["status"], taken["external_id"]) == ("registered", "node-1")
    assert taken["confirmed_at"] is not None


def test_what_a_file_read_from_a_system_needs(make: Maker, files: Files) -> None:
    _system(make)
    retired = _system(make, "Example Discovery")
    make.post(f"/external-systems/{retired['hid']}/retire", {"row_version": 1}, 200)

    no_system = files.preview("items", _csv("vm-1,site2-vm-app01,"), 422)
    assert "external_id" in errors(no_system)
    complete = files.preview("items", _csv(",site2-vm-app01,"), 422, complete="true")
    assert "complete" in errors(complete)
    # A report that came out empty would mark everything the system has: it is refused.
    empty = files.preview("items", _csv(), 422, system=SYSTEM, complete="true")
    assert errors(empty)["complete"] == (
        "a file that is everything a system reports names at least one thing"
    )
    assert "system" in errors(files.preview("items", _csv(",a,"), 422, system="Example Nothing"))
    assert "system" in errors(files.preview("items", _csv(",a,"), 422, system="Example Discovery"))
    assert "system" in errors(
        files.preview("vendors", "name\nExample Virtual\n", 422, system=SYSTEM)
    )
    # A file whose column is blank throughout, as an export loaded back, is no file of a
    # system's identifiers.
    blank = files.preview("items", _csv(",site2-vm-app01,"))
    assert (blank["job"]["system"], blank["job"]["complete"]) == (None, None)
    assert make.audit(record_type="registration") == []


# --- what a tool reports no more ----------------------------------------------------


def _reported(make: Maker) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """A system that knows five items: three registered, one pending, one retired."""
    system = _system(make)
    made = {name: _vm(make, f"site2-vm-{name}") for name in ("app", "web", "db", "old", "new")}
    for name, ident in (("app", "vm-1"), ("web", "vm-2"), ("db", "vm-3"), ("old", "vm-4")):
        _register(make, system, made[name], ident)
    _register(make, system, made["new"], "vm-5", status="pending")
    old = make.get(f"/items/{made['old']['hid']}")
    make.post(f"/items/{old['hid']}/retire", {"row_version": old["row_version"]}, 200)
    return system, made


def test_a_file_that_is_everything_its_system_reports_marks_what_it_does_not_name(
    make: Maker, files: Files
) -> None:
    system, made = _reported(make)
    group = make.group("site2-esx-cluster", "cluster", [])
    make.post("/registrations", {"system_hid": system["hid"], "group_hid": group["hid"]})
    text = _csv("vm-1,site2-vm-app,", "vm-2,site2-vm-web,")

    preview = files.preview("items", text, system=SYSTEM, complete="true")

    assert (preview["job"]["complete"], preview["job"]["not_reported"]) == (True, 1)
    first = [{"hid": made["db"]["hid"], "label": "site2-vm-db"}]
    assert preview["not_reported_first"] == first
    # The job says the same when it is read again, while it waits to be applied.
    assert make.get(f"/imports/{preview['job']['hid']}")["not_reported_first"] == first
    assert preview["job"]["not_reported_first"] == first
    job = files.apply(preview)
    assert (job["status"], job["not_reported"]) == ("applied", 1)
    marked = _registration(make, system, made["db"])
    assert marked["status"] == "not_reported"
    # The item is not changed otherwise; what is pending, retired or a group's stays.
    assert make.get(f"/items/{made['db']['hid']}")["record_status"] == "active"
    assert _registration(make, system, made["new"])["status"] == "pending"
    assert _registration(make, system, made["old"])["status"] == "registered"
    assert _registration(make, system, made["app"])["status"] == "registered"
    # By an event of its own, with the request of the apply.
    [event] = [
        one
        for one in make.audit(record_type="registration", record_hid=marked["hid"])
        if one["action"] == "update"
    ]
    # It names the import, and is the import's, as the events of its rows are.
    assert {entry["field"]: entry["new"] for entry in event["changes"]} == {
        "status": "not_reported",
        "import": job["hid"],
    }
    assert event["via"] == "import"
    [started] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply_started")
    assert event["request_id"] == started["request_id"]
    [applied] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply")
    assert {"field": "not_reported", "old": None, "new": 1} in applied["changes"]
    assert make.get(f"/imports/{job['hid']}")["not_reported"] == 1
    # Once applied, the preview names none.
    shown = make.get(f"/imports/{job['hid']}")
    assert (shown["status"], shown["not_reported_first"]) == ("applied", [])

    # The next file that names it makes it registered again.
    named_again = files.preview("items", _csv("vm-3,site2-vm-db,"), system=SYSTEM)
    assert counts(named_again["job"]) == (0, 1, 0, 0)
    assert changes(named_again["rows"][0]) == {"registration": ("not_reported", "registered")}
    files.apply(named_again)
    back = _registration(make, system, made["db"])
    assert back["status"] == "registered"
    # Brought back, it has an event of its own, which holds when it was confirmed too.
    latest = make.audit(record_type="registration", record_hid=back["hid"], action="update")[0]
    assert {entry["field"] for entry in latest["changes"]} == {"status", "confirmed_at"}
    assert {entry["field"]: entry["new"] for entry in latest["changes"]}["status"] == "registered"
    # And a person sets it as any status.
    marked = _registration(make, system, made["web"])
    make.patch(
        f"/registrations/{marked['hid']}",
        {"row_version": marked["row_version"], "status": "not_reported"},
    )
    again = _registration(make, system, made["web"])
    make.patch(
        f"/registrations/{again['hid']}", {"row_version": again["row_version"], "status": "removed"}
    )


def test_a_file_with_a_row_not_applied_marks_nothing(make: Maker, files: Files) -> None:
    system, made = _reported(make)
    other = _vm(make, "site2-vm-other")
    _register(make, system, other, "vm-9")
    # The second row names the item the system knows as vm-9 by another identifier.
    text = _csv("vm-1,site2-vm-app,", "vm-8,site2-vm-other,")

    preview = files.preview("items", text, system=SYSTEM, complete="true")

    assert (preview["job"]["rejected"], preview["job"]["not_reported"]) == (1, 0)
    # It says why it marks nothing, and not only that it does.
    assert preview["job"]["not_reported_held"] == "rejected"
    assert preview["not_reported_first"] == []
    job = files.apply(preview, skip_rejected="true")
    assert (job["status"], job["not_reported"], job["not_reported_held"]) == (
        "applied",
        0,
        "skipped",
    )
    assert _registration(make, system, made["db"])["status"] == "registered"


def test_a_file_with_a_row_left_out_as_stale_marks_nothing_and_says_so(
    run: Any, make: Maker, files: Files
) -> None:
    system, made = _reported(make)
    preview = files.preview(
        "items", _csv("vm-1,site2-vm-app,", "vm-2,site2-vm-web,"), system=SYSTEM, complete="true"
    )
    assert (preview["job"]["not_reported"], preview["job"]["not_reported_held"]) == (1, None)
    app = make.get(f"/items/{made['app']['hid']}")
    make.patch(f"/items/{app['hid']}", {"row_version": app["row_version"], "comments": "moved"})

    applied = run("imports", "apply", preview["job"]["hid"], expect=5)

    assert "nothing marked not reported: a row changed since the preview" in applied.output
    job = make.get(f"/imports/{preview['job']['hid']}")
    assert (job["stale"], job["not_reported"], job["not_reported_held"]) == (1, 0, "stale")
    assert _registration(make, system, made["db"])["status"] == "registered"


def test_an_import_that_stops_partway_and_is_resumed_marks_once_at_its_end(
    make: Maker, client: TestClient, files: Files, monkeypatch: pytest.MonkeyPatch
) -> None:
    system, made = _reported(make)
    text = _csv(
        "vm-1,site2-vm-app,",
        "vm-2,site2-vm-web,",
        *(f"vm-1{number:02d},site2-vm-many{number:02d}," for number in range(60)),
    )
    preview = files.preview("items", text, system=SYSTEM, complete="true")
    assert preview["job"]["not_reported"] == 1
    one = imports._one
    failed: list[int] = []

    def fails_once_at_row_55(run: Any, which: Any, values: Any, result: Any) -> None:
        if result.row == 55 and not failed:
            failed.append(result.row)
            raise RuntimeError("something nobody foresaw")
        one(run, which, values, result)

    monkeypatch.setattr(imports, "_one", fails_once_at_row_55)
    begun = client.post(f"{API}/imports/{preview['job']['hid']}/apply", headers=files.headers)
    assert begun.status_code == 202, begun.text
    stopped = wait_for_job(client, files.headers, preview["job"]["hid"])
    assert stopped["status"] == "stopped"
    assert _registration(make, system, made["db"])["status"] == "registered"

    begun = client.post(f"{API}/imports/{preview['job']['hid']}/apply", headers=files.headers)
    assert begun.status_code == 202, begun.text
    ended = wait_for_job(client, files.headers, preview["job"]["hid"])

    assert (ended["status"], ended["not_reported"]) == ("applied", 1)
    marked = _registration(make, system, made["db"])
    assert marked["status"] == "not_reported"
    events = make.audit(record_type="registration", record_hid=marked["hid"], action="update")
    assert len(events) == 1
    # It names the job, whichever request resumed it.
    assert {"field": "import", "old": None, "new": ended["hid"]} in events[0]["changes"]
    assert events[0]["via"] == "import"


def test_an_item_retired_meanwhile_is_not_marked(make: Maker, files: Files) -> None:
    system, made = _reported(make)
    preview = files.preview("items", _csv("vm-1,site2-vm-app,"), system=SYSTEM, complete="true")
    assert preview["job"]["not_reported"] == 2
    db = make.get(f"/items/{made['db']['hid']}")
    make.post(f"/items/{db['hid']}/retire", {"row_version": db["row_version"]}, 200)

    job = files.apply(preview)

    assert job["not_reported"] == 1
    assert _registration(make, system, made["db"])["status"] == "registered"
    assert _registration(make, system, made["web"])["status"] == "not_reported"


def test_the_command_sends_the_system_and_says_what_the_file_marks(
    run: Any, make: Maker, tmp_path: Path
) -> None:
    system, made = _reported(make)
    report = tmp_path / "vms.csv"
    report.write_text(_csv("vm-1,site2-vm-app,", "vm-2,site2-vm-web,"))

    preview = run("import", str(report), "--entity", "items", "--system", SYSTEM, "--complete")
    assert f"it marks 1 as not reported by {SYSTEM}: site2-vm-db" in preview.stderr
    applied = run(
        "import", str(report), "--entity", "items", "--system", SYSTEM, "--complete", "--apply"
    )
    assert "1 marked not reported" in applied.stderr
    assert _registration(make, system, made["db"])["status"] == "not_reported"
    refused = run("import", str(report), "--entity", "items", "--complete", expect=4)
    assert "complete" in refused.output
    # A file with a row rejected says why it marks nothing.
    held = tmp_path / "held.csv"
    held.write_text(_csv("vm-1,site2-vm-app,", "vm-1,site2-vm-web,"))
    preview = run(
        "import", str(held), "--entity", "items", "--system", SYSTEM, "--complete", expect=4
    )
    assert f"it marks nothing as not reported by {SYSTEM}: a row is rejected" in preview.stderr


# --- the list of what an import marked (P-359) --------------------------------------


# Names that a shell, or the short form of a filter, reads otherwise unless they are quoted.
NAMES = (
    SYSTEM,
    'Kim\'s "NMS": $HOME & `site 2` \\ 100%!',
    "Discovery registration.status:eq:registered",
    "Net\tWatch",
)


def _known(make: Maker, system: dict[str, Any], whose: str, *records: dict[str, Any]) -> None:
    """Register items, or groups, with a system by a file, which registers a minor item
    too, each under its own HID."""
    rows = [f"{system['hid']},{one['hid']},{one['hid']}" for one in records]
    text = "\n".join([f"system,{whose},external_id", *rows]) + "\n"
    Files(make.client, make.headers).load("registrations", text)


def _listing(said: str) -> list[str]:
    """The command that an apply printed, as a shell gives its arguments to `hirdir`."""
    [line] = [line for line in said.splitlines() if " list --filter " in line]
    name, *arguments = shlex.split(line)
    assert name == "hirdir"
    return arguments


@pytest.mark.parametrize("name", NAMES)
def test_the_command_printed_after_an_apply_lists_every_item_that_it_marked(
    run: Any, make: Maker, tmp_path: Path, name: str
) -> None:
    system, other = _system(make), _system(make, "Another")
    # As before 0.9.27, which took a tab in a name (P-390).
    stored_before(make.client, system["hid"], name=name)
    there, before = _vm(make, "there"), _vm(make, "marked before")
    chassis = _vm(make, "chassis")
    marked = [
        _vm(make, "an item"),
        make.item(name="a minor item", parent_item_hid=chassis["hid"]),
        make.item(name="a draft", record_status="draft"),
        make.item(name="an archived item", lifecycle_state="Archived"),
    ]
    elsewhere = _vm(make, "known to both")
    _known(make, system, "item", there, before, *marked, elsewhere)
    _known(make, other, "item", elsewhere)
    for item, its in ((before, system), (elsewhere, other)):
        held = _registration(make, its, item)
        body = {"row_version": held["row_version"], "status": "not_reported"}
        make.patch(f"/registrations/{held['hid']}", body)
    report = tmp_path / "report.csv"
    rows = [f"{one['hid']},{one['hid']}" for one in (there, elsewhere)]
    report.write_text("\n".join(["hid,external_id", *rows]) + "\n")

    applied = run(
        "import", str(report), "--entity", "items", "--system", system["hid"],
        "--mode", "update", "--complete", "--apply",
    )  # fmt: skip

    assert "4 marked not reported" in applied.stderr
    assert " list --filter " not in applied.stdout
    listed = run(*_listing(applied.stderr), "--columns", "name", "--format", "csv").stdout
    names = {line.split(",")[1] for line in listed.splitlines()[1:]}
    assert names == {*(one["name"] for one in marked), "marked before"}


def test_the_words_before_the_command_are_true_of_the_members_of_a_stack_it_does_not_report(
    run: Any, make: Maker, files: Files
) -> None:
    """The list of items finds one by the registration of its stack too, though the file
    that marked the others named the item itself."""
    system = _system(make)
    member, gone = _vm(make, "a member"), _vm(make, "an item")
    stack = make.stack("a stack", [member])
    _known(make, system, "item", member, gone)
    _known(make, system, "group", stack)
    [shown] = make.get(f"/device-groups/{stack['hid']}")["registrations"]
    held = make.get(f"/registrations/{shown['hid']}")
    body = {"row_version": held["row_version"], "status": "not_reported"}
    make.patch(f"/registrations/{held['hid']}", body)
    text = f"hid,external_id\n{member['hid']},{member['hid']}\n"
    preview = files.preview("items", text, system=SYSTEM, complete="true")

    applied = run("imports", "apply", preview["job"]["hid"])

    assert "1 marked not reported" in applied.stderr
    assert _registration(make, system, member)["status"] == "registered"
    assert applied.stderr.splitlines()[-2] == (
        f"every item that {SYSTEM} does not report now, or whose stack or cluster it does not "
        "report, from earlier imports too:"
    )
    listed = run(*_listing(applied.stderr), "--columns", "name", "--format", "csv").stdout
    assert {line.split(",")[1] for line in listed.splitlines()[1:]} == {"a member", "an item"}


def test_the_command_printed_after_a_file_of_groups_lists_the_groups(
    run: Any, make: Maker, tmp_path: Path
) -> None:
    system = _system(make)
    there = make.group("there", "stack")
    marked = [make.group("a stack", "stack"), make.group("a draft", "stack", record_status="draft")]
    _known(make, system, "group", there, *marked)
    report = tmp_path / "report.csv"
    report.write_text(f"external_id,name\n{there['hid']},there\n")

    # The server given by --url is named in the command too (P-364).
    applied = run(
        "import", str(report), "--entity", "device_groups", "--system", SYSTEM,
        "--complete", "--apply", "--url", "http://testserver",
    )  # fmt: skip

    assert applied.stderr.splitlines()[-3:] == [
        "applied: 0 created, 0 updated, 1 unchanged, 2 marked not reported",
        f"everything {SYSTEM} does not report now, from earlier imports too:",
        "  hirdir groups list --filter 'registration.system:eq:Example vCenter "
        "registration.status:eq:not_reported' --include-archived --include-drafts "
        "--url http://testserver",
    ]
    listed = run(*_listing(applied.stderr), "--columns", "name", "--format", "csv").stdout
    names = [line.split(",")[1] for line in listed.splitlines()[1:]]
    assert names == ["a draft", "a stack"]


def test_every_way_an_apply_ends_prints_the_command_and_json_does_not(
    run: Any, make: Maker, files: Files
) -> None:
    _reported(make)
    text = _csv("vm-1,site2-vm-app,", "vm-2,site2-vm-web,")
    first, second = (
        files.preview("items", text, system=SYSTEM, complete="true")["job"]["hid"] for _ in range(2)
    )

    applied = run("imports", "apply", first)
    waited = run("imports", "show", first, "--wait")

    for said in (applied, waited):
        assert "1 marked not reported" in said.stderr
        assert "site2-vm-db" in run(*_listing(said.stderr)).stdout
    shown = run("imports", "show", first, "--wait", "--format", "json")
    assert " list --filter " not in shown.output
    # The second marks nothing more, and names no list.
    nothing = run("imports", "apply", second)
    assert "0 marked not reported" in nothing.stderr
    assert " list --filter " not in nothing.output


@pytest.mark.parametrize("kept", [(), ("--format", "json")])
def test_an_apply_that_marks_nothing_and_says_why_names_no_list(
    run: Any, make: Maker, files: Files, kept: tuple[str, ...]
) -> None:
    _reported(make)
    # The first row is the retired item's, which is rejected.
    text = _csv("vm-4,site2-vm-old,", "vm-1,site2-vm-app,")
    preview = files.preview("items", text, system=SYSTEM, complete="true")

    applied = run("imports", "apply", preview["job"]["hid"], "--skip-rejected", *kept)

    assert "nothing marked not reported: rejected rows were left out" in applied.stderr
    assert " list --filter " not in applied.output
