"""A report that moves only the time (P-350): where a row of a file read from a system
finds everything as it was and gives a later moment, the moment moves with no event and no
new version, and the import's event counts the row."""

from datetime import datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from hirdir import clock
from hirdir.db.models import DeviceGroup, Item
from hirdir.domain import audit, health, records
from tests.api.inventory import Maker
from tests.api.test_files import Files, changes, counts
from tests.api.test_group_reports import register
from tests.api.test_what_a_tool_reports import SYSTEM, _register, _system

BEFORE, FIRST, LATER = (f"2026-12-01T{hour}:00:00Z" for hour in ("09", "10", "11"))


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def switch(make: Maker) -> dict[str, Any]:
    """A switch that the system reported online at the first moment."""
    item = make.item(hostname="site2-sw-01", observed_status="online", observed_at=FIRST)
    _register(make, _system(make), item, "node-1")
    return item


def seen(status: str, at: str, *more: str) -> str:
    return "\n".join(["external_id,observed_status,observed_at", f"node-1,{status},{at}", *more])


def told(make: Maker, job: dict[str, Any]) -> dict[str, Any]:
    """What the event of an import's apply says."""
    [event] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply")
    return {entry["field"]: entry["new"] for entry in event["changes"]}


def test_a_later_moment_alone_moves_with_no_event_and_no_new_version(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    before = make.get(f"/items/{switch['hid']}")
    registrations = make.audit(record_type="registration")

    preview = files.preview("items", seen("online", LATER), system=SYSTEM, mode="update")

    [row] = preview["rows"]
    assert (row["outcome"], row["changes"]) == ("unchanged", [])
    job = files.apply(preview)
    assert (job["status"], job["applied"], job["stale"]) == ("applied", 1, 0)
    after = make.get(f"/items/{switch['hid']}")
    assert after["observed_at"] == LATER
    for name in ("row_version", "updated_at", "observed_status"):
        assert after[name] == before[name]
    assert [event["action"] for event in make.audit(record_hid=switch["hid"])] == ["create"]
    assert make.audit(record_type="registration") == registrations
    assert (told(make, job)["confirmed"], told(make, job)["unchanged"]) == (1, 1)
    # So a form that was open all the while is not refused as stale.
    make.patch(f"/items/{switch['hid']}", {"row_version": before["row_version"], "comments": "x"})


def test_a_moment_before_the_one_held_is_passed_over(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    files.load("items", seen("online", BEFORE), system=SYSTEM)

    after = make.get(f"/items/{switch['hid']}")
    assert (after["observed_at"], after["row_version"]) == (FIRST, switch["row_version"])


def test_an_older_reading_takes_the_place_of_no_newer_one(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    text = f"external_id,observed_status,observed_at,comments\nnode-1,unreachable,{BEFORE},x\n"

    preview = files.preview("items", text, system=SYSTEM)

    # What was seen then is passed over whole, and said; the rest of the row stands.
    [row] = preview["rows"]
    assert changes(row) == {"comments": (None, "x")}
    assert row["notes"] == [
        "its observed_at is earlier than the moment on record, and what was seen then is "
        "passed over"
    ]
    files.apply(preview)
    after = make.get(f"/items/{switch['hid']}")
    assert (after["observed_status"], after["observed_at"]) == ("online", FIRST)
    alone = files.preview("items", seen("unreachable", BEFORE), system=SYSTEM)
    assert (alone["rows"][0]["outcome"], len(alone["rows"][0]["notes"])) == ("unchanged", 1)
    # A file that is not read from a system, as a person's own change, is taken as it says.
    files.load("items", f"hostname,observed_status,observed_at\nsite2-sw-01,unreachable,{BEFORE}\n")
    assert make.get(f"/items/{switch['hid']}")["observed_at"] == BEFORE


def test_a_change_of_what_is_seen_is_audited_as_any_change(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    preview = files.preview("items", seen("unreachable", LATER), system=SYSTEM)

    assert changes(preview["rows"][0]) == {
        "observed_status": ("online", "unreachable"),
        "observed_at": (FIRST, LATER),
    }
    files.apply(preview)
    after = make.get(f"/items/{switch['hid']}")
    assert (after["observed_at"], after["row_version"]) == (LATER, switch["row_version"] + 1)
    [event] = make.audit(record_hid=switch["hid"], action="update")
    assert {entry["field"] for entry in event["changes"]} == {"observed_status", "observed_at"}


def test_a_row_that_changes_something_else_too_is_a_change_with_its_moment(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    text = f"external_id,observed_status,observed_at,comments\nnode-1,online,{LATER},moved\n"

    files.load("items", text, system=SYSTEM)

    [event] = make.audit(record_hid=switch["hid"], action="update")
    assert {entry["field"] for entry in event["changes"]} == {"observed_at", "comments"}


def test_a_row_with_no_identifier_is_counted_as_confirmed(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    text = f"hid,observed_status,observed_at\n{switch['hid']},online,{LATER}\n"

    job = files.load("items", text, system=SYSTEM)

    # The moment moved, and the import's event is what is left of it.
    assert told(make, job)["confirmed"] == 1
    assert make.get(f"/items/{switch['hid']}")["observed_at"] == LATER


def test_a_file_of_no_system_and_a_person_move_the_time_as_before(
    make: Maker, files: Files, switch: dict[str, Any]
) -> None:
    preview = files.preview(
        "items", f"hostname,observed_status,observed_at\nsite2-sw-01,online,{LATER}\n"
    )
    assert changes(preview["rows"][0]) == {"observed_at": (FIRST, LATER)}
    files.apply(preview)
    now = make.get(f"/items/{switch['hid']}")
    assert now["row_version"] == switch["row_version"] + 1

    make.patch(
        f"/items/{switch['hid']}",
        {"row_version": now["row_version"], "observed_status": "online", "observed_at": BEFORE},
    )

    after = make.get(f"/items/{switch['hid']}")
    assert (after["observed_at"], after["row_version"]) == (BEFORE, now["row_version"] + 1)
    assert len(make.audit(record_hid=switch["hid"], action="update")) == 2


def test_the_moments_of_a_stack_move_so_too(make: Maker, files: Files) -> None:
    master, other = make.item(hostname="site2-sw-01"), make.item(hostname="site2-sw-02")
    stack = make.stack("site2-stack", [master, other])
    register(make, _system(make), stack, "node-1")
    head = "external_id,observed_status,observed_at,observed_master,master_observed_at\n"
    files.load("device_groups", f"{head}node-1,online,{FIRST},site2-sw-01,{FIRST}\n", system=SYSTEM)
    before = make.get(f"/device-groups/{stack['hid']}")
    events = make.audit(record_hid=stack["hid"])

    # One moment later and the other earlier: the one moves, and the other is passed over.
    text = f"{head}node-1,online,{BEFORE},site2-sw-01,{LATER}\n"
    preview = files.preview("device_groups", text, system=SYSTEM, mode="update")

    assert (counts(preview["job"]), preview["rows"][0]["changes"]) == ((0, 0, 1, 0), [])
    job = files.apply(preview)
    after = make.get(f"/device-groups/{stack['hid']}")
    assert (after["observed_at"], after["master_observed_at"]) == (FIRST, LATER)
    assert (after["row_version"], after["updated_at"]) == (
        before["row_version"],
        before["updated_at"],
    )
    assert make.audit(record_hid=stack["hid"]) == events
    assert told(make, job)["confirmed"] == 1

    # Another master is another thing seen: a change as any.
    files.load("device_groups", f"{head}node-1,online,{LATER},site2-sw-02,{LATER}\n", system=SYSTEM)
    assert make.get(f"/device-groups/{stack['hid']}")["row_version"] == after["row_version"] + 1


def as_it_is(make: Maker, path: str) -> dict[str, Any]:
    """A record but for its registrations, whose `confirmed_at` moves with every report."""
    return {name: value for name, value in make.get(path).items() if name != "registrations"}


def reading(column: str, said: str, moment: str, at: str) -> str:
    cell = said.replace('"', '""')
    return f'external_id,{column},{moment}\nnode-1,"{cell}",{at}\n'


MEMBERS = '[{"role": "Member", "serial_number": "FOC0000X002", "position": 2}, {"position": 1}]'


@pytest.mark.parametrize(
    ("entity", "column", "said", "other", "moment"),
    [
        ("items", "observed_serial_number", "FOC0000X900", "FOC0000X901", "hardware_observed_at"),
        ("items", "observed_host", "site2-esx-01", "site2-esx-02", "host_observed_at"),
        (
            "device_groups",
            "observed_members",
            MEMBERS,
            '[{"position": 1}]',
            "members_observed_at",
        ),
    ],
)
def test_the_other_readings_move_their_moment_alone_and_an_older_one_is_passed_over(
    make: Maker, files: Files, entity: str, column: str, said: str, other: str, moment: str
) -> None:
    model = make.entry(make.vendor("Example Virtual"), "VM", kind="virtual_machine")
    make.item(name="site2-esx-01")
    make.item(name="site2-esx-02")
    system = _system(make)
    if entity == "items":
        made = make.item(name="site2-vm-01", catalog_entry_hid=model["hid"])
        _register(make, system, made, "node-1")
    else:
        made = make.stack("site2-stack", [])
        register(make, system, made, "node-1")
    path = f"/{entity.replace('_', '-')}/{made['hid']}"
    files.load(entity, reading(column, said, moment, FIRST), system=SYSTEM)
    before, events = as_it_is(make, path), make.audit(record_hid=made["hid"])
    assert (before[moment], len(events)) == (FIRST, 2)

    later = files.preview(entity, reading(column, said, moment, LATER), system=SYSTEM)

    assert (later["rows"][0]["outcome"], later["rows"][0]["changes"]) == ("unchanged", [])
    assert told(make, files.apply(later))["confirmed"] == 1
    assert as_it_is(make, path) == {**before, moment: LATER}
    assert make.audit(record_hid=made["hid"]) == events

    # An older reading is passed over whole, and is said where it says something else.
    for what, notes in ((said, 0), (other, 1)):
        older = files.preview(entity, reading(column, what, moment, BEFORE), system=SYSTEM)
        [row] = older["rows"]
        assert (row["outcome"], row["changes"], len(row["notes"])) == ("unchanged", [], notes)
        files.apply(older)
        assert as_it_is(make, path) == {**before, moment: LATER}
    assert make.audit(record_hid=made["hid"]) == events

    # Another thing seen at a later moment is a change, with one event.
    last = LATER.replace("11:00", "11:30")
    files.load(entity, reading(column, other, moment, last), system=SYSTEM)
    assert as_it_is(make, path)["row_version"] == before["row_version"] + 1
    assert len(make.audit(record_hid=made["hid"])) == 3


@pytest.mark.parametrize(
    ("entity", "column", "said", "other", "moment"),
    [
        ("items", "observed_status", "online", "unreachable", "observed_at"),
        ("items", "observed_serial_number", "FOC0000X900", "FOC0000X901", "hardware_observed_at"),
        ("device_groups", "observed_status", "online", "unreachable", "observed_at"),
    ],
)
def test_a_tool_whose_clock_is_fast_hides_no_later_reading(
    make: Maker, files: Files, entity: str, column: str, said: str, other: str, moment: str
) -> None:
    """A moment that is to come is the moment of the report (P-355): it held back every
    true reading until that time came."""
    system = _system(make)
    if entity == "items":
        made = make.item(name="site2-sw-01")
        _register(make, system, made, "node-1")
    else:
        made = make.stack("site2-stack", [])
        register(make, system, made, "node-1")
    path = f"/{entity.replace('_', '-')}/{made['hid']}"

    def at(**from_now: int) -> str:
        return (clock.now() + timedelta(**from_now)).isoformat()

    files.load(entity, reading(column, said, moment, at(hours=3)), system=SYSTEM)

    held = datetime.fromisoformat(as_it_is(make, path)[moment])
    assert abs(clock.now() - held) < timedelta(minutes=5)
    files.load(entity, reading(column, other, moment, at()), system=SYSTEM)
    assert as_it_is(make, path)[column] == other

    # One that is held from before, or that a person entered, hides none either.
    before = as_it_is(make, path)
    body = {"row_version": before["row_version"], column: said, moment: at(hours=3)}
    make.patch(path, body)
    files.load(entity, reading(column, other, moment, at()), system=SYSTEM)
    assert as_it_is(make, path)[column] == other


def test_a_record_that_a_report_makes_is_seen_no_later_than_now(make: Maker, files: Files) -> None:
    _system(make)
    ahead = (clock.now() + timedelta(hours=3)).isoformat()
    text = f"external_id,hostname,observed_status,observed_at\nnode-1,site2-sw-01,online,{ahead}\n"
    files.load("items", text, system=SYSTEM)
    (made,) = make.get("/items")["items"]
    assert abs(clock.now() - datetime.fromisoformat(made["observed_at"])) < timedelta(minutes=5)


def test_a_report_of_another_member_as_the_host_is_of_the_moment_it_gives(
    make: Maker, files: Files
) -> None:
    """A member that a report names as the host is what the item was seen on (P-252): at
    the moment the report gives, and not at the moment of the import."""
    model = make.entry(make.vendor("Example Virtual"), "VDC", kind="virtual_context")
    one, two = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    make.stack("site2-stack", [one, two])
    vdc = make.item(name="site2-vdc-01", catalog_entry_hid=model["hid"])
    _register(make, _system(make), vdc, "node-1")
    head = "external_id,host,host_observed_at\n"
    for member, at in (("site2-sw-01", FIRST), ("site2-sw-02", LATER)):
        files.load("items", f"{head}node-1,{member},{at}\n", system=SYSTEM)
        now = as_it_is(make, f"/items/{vdc['hid']}")
        assert (now["observed_host"]["name"], now["host_observed_at"]) == (member, at)
    # An older one is passed over, as any older reading is.
    files.load("items", f"{head}node-1,site2-sw-01,{BEFORE}\n", system=SYSTEM)
    assert as_it_is(make, f"/items/{vdc['hid']}") == now


def test_an_older_report_of_a_host_in_a_stack_does_not_say_where_it_is_seen_now(
    make: Maker, files: Files
) -> None:
    """A member of a stack that is named as the host is what the item is seen on (P-252):
    not where the row itself says that it was seen there before what is on record."""
    model = make.entry(make.vendor("Example Virtual"), "VDC", kind="virtual_context")
    one, two = make.item(name="site2-sw-01"), make.item(name="site2-sw-02")
    make.stack("site2-stack", [one, two])
    vdc = make.item(name="site2-vdc-01", catalog_entry_hid=model["hid"])
    _register(make, _system(make), vdc, "node-1")
    head = "external_id,host,observed_host,host_observed_at\n"
    files.load("items", f"{head}node-1,site2-sw-02,site2-sw-02,{FIRST}\n", system=SYSTEM)
    before = as_it_is(make, f"/items/{vdc['hid']}")
    assert (before["observed_host"]["name"], before["host_observed_at"]) == ("site2-sw-02", FIRST)

    files.load("items", f"{head}node-1,site2-sw-01,site2-sw-01,{BEFORE}\n", system=SYSTEM)
    assert as_it_is(make, f"/items/{vdc['hid']}") == before
    # And the same again later moves the time alone.
    files.load("items", f"{head}node-1,site2-sw-02,site2-sw-02,{LATER}\n", system=SYSTEM)
    assert as_it_is(make, f"/items/{vdc['hid']}") == {**before, "host_observed_at": LATER}


def test_a_large_file_worked_in_the_background_moves_every_moment_so(
    make: Maker, files: Files
) -> None:
    _system(make)
    names = [f"site2-sw-{number:03d}" for number in range(1, 131)]

    def report(at: str) -> str:
        head = "external_id,hostname,observed_status,observed_at"
        return "\n".join([head, *(f"{name},{name},online,{at}" for name in names)]) + "\n"

    files.load("items", report(FIRST), system=SYSTEM)
    before = {one["hid"]: one for one in make.get("/items", limit=200)["items"]}
    newest = make.audit(record_type="item", limit=1)

    preview = files.preview("items", report(LATER), system=SYSTEM, complete="true")

    assert counts(preview["job"]) == (0, 0, 130, 0)
    job = files.apply(preview)
    assert (job["applied"], told(make, job)["confirmed"]) == (130, 130)
    for now in make.get("/items", limit=200)["items"]:
        was = before[now["hid"]]
        assert (now["observed_at"], now["row_version"]) == (LATER, was["row_version"])
    assert make.audit(record_type="item", limit=1) == newest


@pytest.mark.parametrize(
    ("model", "name"),
    [
        (Item, "observed_at"),
        (Item, "host_observed_at"),
        (Item, "hardware_observed_at"),
        (DeviceGroup, "observed_at"),
        (DeviceGroup, "master_observed_at"),
        (DeviceGroup, "members_observed_at"),
    ],
)
def test_each_of_the_moments_is_moved_by_the_one_rule(
    db: Session, make: Maker, model: Any, name: str
) -> None:
    made = make.item(hostname="site2-sw-01") if model is Item else make.stack("site2-stack", [])
    record = db.get_one(model, made["hid"])
    first = clock.now() - timedelta(hours=3)
    later, earlier = first + timedelta(hours=1), first - timedelta(hours=1)

    def reported(at: datetime, **more: Any) -> bool:
        values, notes = health.without_older({name: at, **more}, record, "UTC")
        assert notes == []
        return records.apply(db, audit.SYSTEM, "x", record, None, values, reported=True)

    for at, held in ((first, first), (later, later), (earlier, later)):
        assert reported(at) is False
        assert (getattr(record, name), record.row_version) == (held, 1)
    db.expire(record)
    assert getattr(record, name) == later
    # With anything else beside it, it is a change of the record.
    assert reported(later + timedelta(hours=1), hostname="site2-sw-02") is True
    assert record.row_version == 2
    # What was seen then goes with its moment, whichever reading it is of.
    seen = records.READINGS[name]
    left, notes = health.without_older(
        {name: earlier, **dict.fromkeys(seen, "another"), "hostname": "x"}, record, "UTC"
    )
    assert left == {"hostname": "x"}
    assert notes == [
        f"its {name} is earlier than the moment on record, and what was seen then is passed over"
    ]
