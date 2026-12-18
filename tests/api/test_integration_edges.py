"""Where the parts of the integration meet (P-329 to P-352): a registration that follows its
node through one replacement after another, into a stack and back, and what the next report
and the next bundle then say of it; a box that was cleared; a file that is everything a
tool reports, of one kind and not of the other; moments that come late; every record of it
exported and loaded into an empty inventory; and who may write each, with its event.

Written from the words of the decisions, and not from the code."""

import json
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.io import examples
from hirdir.io.entities import LISTS, LOAD_ORDER
from tests.api import test_cli
from tests.api.inventory import API, Maker, errors
from tests.api.sharing import check
from tests.api.test_export_loads_empty import _emptied, _rows, _zip
from tests.api.test_files import Files

MONITOR = "NetWatch"
CONTROLLER = "Fabric Director"
# The fixture that runs `hirdir` against the test client.
run = test_cli.run


def at(hours_ago: float) -> str:
    """A moment so many hours ago, as a tool writes one: in UTC, with `Z`."""
    moment = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=hours_ago)
    return moment.isoformat().replace("+00:00", "Z")


def path_of(record: dict[str, Any]) -> str:
    """The route of an item, or of a group."""
    return f"/{'device-groups' if 'member_count' in record else 'items'}/{record['hid']}"


class Lab:
    """Switches of one model, the monitor, and what each of the two does with them."""

    def __init__(
        self,
        client: TestClient,
        inventory: dict[str, str],
        admin: dict[str, str],
        folder: Path,
    ) -> None:
        self.client = client
        self.folder = folder
        self.make = Maker(client, inventory)
        self.admin = Maker(client, admin)
        self.files = Files(client, inventory)
        self.vendor = self.make.vendor()
        self.entry = self.make.entry(self.vendor)
        self.monitor = self.system(MONITOR, kind="monitoring")

    def system(self, name: str, integration: str = "registered", **more: Any) -> dict[str, Any]:
        body = {"name": name, "integration": integration, **more}
        return self.make.post("/external-systems", body)

    def switches(self, count: int, prefix: str = "site2-sw") -> list[dict[str, Any]]:
        """Switches known by `site2-sw-01` and on, each with a serial number of its own."""
        return self.make.switches(self.entry, prefix, count)

    def now(self, record: dict[str, Any]) -> dict[str, Any]:
        return self.make.get(path_of(record))

    def change(self, record: dict[str, Any], expect: int = 200, **fields: Any) -> dict[str, Any]:
        body = {"row_version": self.now(record)["row_version"], **fields}
        return self.make.patch(path_of(record), body, expect)

    def refused(self, path: str, body: dict[str, Any]) -> dict[str, str]:
        """Send what is refused for what it says, and return why by its fields. The
        decisions leave open whether it is a conflict or a value that is not taken."""
        response = self.client.post(API + path, json=body, headers=self.make.headers)
        assert response.status_code in (409, 422), response.text
        return errors(response.json())

    # --- registrations

    def register(
        self,
        holder: dict[str, Any],
        external_id: str | None = None,
        system: dict[str, Any] | None = None,
        **more: Any,
    ) -> dict[str, Any]:
        whose = "group_hid" if "member_count" in holder else "item_hid"
        body = {
            "system_hid": (system or self.monitor)["hid"],
            whose: holder["hid"],
            "external_id": external_id,
            **more,
        }
        return self.make.post("/registrations", body)

    def registration(
        self, holder: dict[str, Any], system: dict[str, Any] | None = None
    ) -> dict[str, Any] | None:
        """The registration a record has with the monitor, or with another system."""
        wanted = (system or self.monitor)["hid"]
        shown = [one for one in self.now(holder)["registrations"] if one["system_hid"] == wanted]
        return self.make.get(f"/registrations/{shown[0]['hid']}") if shown else None

    def held(
        self, holder: dict[str, Any], system: dict[str, Any] | None = None
    ) -> tuple[str, str | None] | None:
        """The status and the ID of that registration, or None where there is none."""
        found = self.registration(holder, system)
        return (found["status"], found["external_id"]) if found else None

    def box(self, holder: dict[str, Any], ticked: bool) -> dict[str, Any]:
        """Tick the monitor's box on a record, or clear it, as its page does."""
        status = "pending" if ticked else "removed"
        found = self.registration(holder)
        if found is None:
            return self.register(holder, status=status)
        body = {"row_version": found["row_version"], "status": status}
        return self.make.patch(f"/registrations/{found['hid']}", body)

    def shown(self, record: dict[str, Any], system: str = MONITOR) -> dict[str, Any]:
        """What the page of a record is told of one system."""
        found = self.make.get(f"{path_of(record)}/systems")["items"]
        [one] = [one for one in found if one["system"]["name"] == system]
        return one

    # --- what happens to a switch

    def replace(self, old: dict[str, Any], new: dict[str, Any], **more: Any) -> dict[str, Any]:
        body = {
            "row_version": self.now(old)["row_version"],
            "reason": "rma",
            "new_item_hid": new["hid"],
            **more,
        }
        return self.make.post(f"/items/{old['hid']}/replace", body)

    def make_stack(self, item: dict[str, Any], name: str, *members: dict[str, Any]) -> Any:
        body = {
            "row_version": self.now(item)["row_version"],
            "name": name,
            "members": [{"item_hid": member["hid"]} for member in members],
        }
        return self.make.post(f"/items/{item['hid']}/make-stack", body)

    # --- files and the bundle

    def preview(self, entity: str, *rows: dict[str, Any], **params: Any) -> dict[str, Any]:
        """Preview what the monitor reports, each row saying only what it gives."""
        params = {"system": MONITOR, "mode": "update", **params}
        envelope = {
            "schema": "hirdir/1",
            "entity": entity,
            "mode": params["mode"],
            "records": list(rows),
        }
        return self.files.preview(entity, envelope, **params)

    def report(self, entity: str, *rows: dict[str, Any], **params: Any) -> dict[str, Any]:
        """Preview a report with no row rejected, apply it, and return the preview."""
        preview = self.preview(entity, *rows, **params)
        assert preview["job"]["rejected"] == 0, preview["rows"]
        job = self.files.apply(preview)
        assert job["status"] == "applied", job
        return {**preview, "job": job}

    def events(self) -> int:
        return self.make.get("/audit-events", limit=1)["total"]

    def written_since(self, count: int) -> list[dict[str, Any]]:
        """The events written since there were `count`, but for those of imports."""
        since = self.events() - count
        found = self.make.audit(limit=since) if since else []
        return [event for event in found if event["record_type"] != "import_job"]

    def bundle(self, audience: str | None = "netwatch") -> dict[str, Any]:
        """A bundle, for the monitor unless another is named, held to the shared format by
        its checker. Whatever is in it, each key is there once, as a record or as a
        tombstone, and an ID of a system is on one device alone."""
        params: dict[str, Any] = {"audience": audience} if audience else {}
        found = check(json.dumps(self.make.get("/exports/netops", **params)), self.folder)
        ids = [
            (one["system"], one["id"])
            for device in found["devices"]
            for one in device.get("registrations", [])
            if one.get("id")
        ]
        assert len(ids) == len(set(ids)), ids
        return found


def devices(bundle: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {one["id"]: one for one in bundle["devices"]}


def ended(bundle: dict[str, Any], entity: str = "device") -> dict[str, tuple[str, str | None]]:
    """Why each record of one kind has ended, and what took its place."""
    return {
        one["id"]: (one["reason"], one.get("replaced_by"))
        for one in bundle["tombstones"]
        if one["entity"] == entity
    }


def outcomes(preview: dict[str, Any]) -> list[tuple[str, str | None]]:
    return [(row["outcome"], row["record_hid"]) for row in preview["rows"]]


@pytest.fixture
def lab(
    client: TestClient, inventory: dict[str, str], admin: dict[str, str], tmp_path: Path
) -> Lab:
    return Lab(client, inventory, admin, tmp_path)


# --- what a registration follows, and what the next report then finds ----------------


@pytest.mark.parametrize("mode", ["update", "upsert"])
def test_a_switch_replaced_twice_is_found_under_its_id_as_the_last_one(lab: Lab, mode: str) -> None:
    first, second, third = lab.switches(3)
    lab.register(first, "node-1", confirmed_at=at(9))
    lab.replace(first, second)
    lab.replace(second, third)
    assert [lab.held(one) for one in (first, second, third)] == [
        ("removed", "node-1"),
        ("removed", "node-1"),
        ("registered", "node-1"),
    ]
    moved = lab.registration(third)
    assert moved is not None
    assert moved["confirmed_at"] is None
    before = [lab.now(one) for one in (first, second)]

    done = lab.report(
        "items",
        {"external_id": "node-1", "observed_status": "online", "observed_at": at(1)},
        mode=mode,
        complete="true",
    )

    assert outcomes(done) == [("update", third["hid"])]
    assert (done["job"]["created"], done["job"]["not_reported"]) == (0, 0)
    assert lab.now(third)["observed_status"] == "online"
    confirmed = lab.registration(third)
    assert confirmed is not None
    assert confirmed["confirmed_at"] is not None
    assert [lab.now(one) for one in (first, second)] == before
    # And the bundle has one device, which took the place of both, the newest first.
    bundle = lab.bundle()
    assert list(devices(bundle)) == [third["hid"]]
    assert devices(bundle)[third["hid"]]["replaces"] == [second["hid"], first["hid"]]
    assert {hid: why for hid, (why, _) in ended(bundle).items()} == {
        first["hid"]: "replaced",
        second["hid"]: "replaced",
    }


def test_each_change_a_replacement_makes_of_a_registration_names_the_replacement(
    lab: Lab,
) -> None:
    old, new = lab.switches(2)
    lab.register(old, "node-1")
    made = lab.replace(old, new)
    for holder in (old, new):
        registration = lab.registration(holder)
        assert registration is not None
        event = lab.make.audit(record_type="registration", record_hid=registration["hid"])[0]
        told = {entry["field"]: entry["new"] for entry in event["changes"]}
        assert told["replacing"] == made["hid"]


def test_a_cleared_box_is_not_handed_on_and_is_ticked_anew_on_the_switch_that_came(
    lab: Lab,
) -> None:
    old, new = lab.switches(2)
    lab.register(old, "node-1")
    lab.box(old, ticked=False)
    lab.replace(old, new)
    # What a person cleared is cleared on the new one too, until a person ticks it.
    assert (lab.held(old), lab.held(new)) == (("removed", "node-1"), None)
    ticked = lab.box(new, ticked=True)
    assert (ticked["status"], ticked["external_id"], ticked["confirmed_at"]) == (
        "pending",
        None,
        None,
    )
    assert list(devices(lab.bundle())) == [new["hid"]]

    # The monitor took the new one from its bundle, kept its own ID for the node, and
    # names both. The registration that is removed refuses nothing.
    done = lab.report(
        "items",
        {"hid": new["hid"], "external_id": "node-1", "observed_status": "online"},
        complete="true",
    )

    assert outcomes(done) == [("update", new["hid"])]
    assert (lab.held(old), lab.held(new)) == (("removed", "node-1"), ("registered", "node-1"))
    again = lab.report("items", {"external_id": "node-1", "observed_status": "degraded"})
    assert outcomes(again) == [("update", new["hid"])]


def test_a_stack_made_of_a_registered_switch_keeps_its_registration_as_a_member_is_replaced(
    lab: Lab,
) -> None:
    switch, second, spare = lab.switches(3)
    lab.register(switch, "node-1")
    stack = lab.make_stack(switch, "site2-sw-stack1", second)
    assert (lab.held(switch), lab.held(stack)) == (("removed", "node-1"), ("registered", "node-1"))
    before = lab.registration(stack)

    lab.replace(switch, spare)

    # The stack is the node: what is in it changed, and it did not.
    assert lab.registration(stack) == before
    assert (lab.held(switch), lab.held(spare)) == (("removed", "node-1"), None)
    assert lab.now(stack)["made_of_item_hid"] == switch["hid"]
    done = lab.report("device_groups", {"external_id": "node-1", "observed_status": "online"})
    assert outcomes(done) == [("update", stack["hid"])]
    bundle = lab.bundle()
    assert list(devices(bundle)) == [stack["hid"]]
    assert devices(bundle)[stack["hid"]]["replaces"] == [switch["hid"]]
    # A tool that has its state under the switch moves it to the stack, which is a device
    # it knows, and not to the spare, which is a unit of it.
    assert ended(bundle) == {switch["hid"]: ("replaced", stack["hid"])}
    [group] = [one for one in bundle["device_groups"] if one["id"] == stack["hid"]]
    assert [unit["id"] for unit in group["members"]] == [spare["hid"], second["hid"]]


def test_a_switch_that_comes_back_takes_its_registration_up_again(lab: Lab) -> None:
    switch, loan = lab.switches(2)
    lab.register(switch, "node-1")
    lab.replace(switch, loan)
    lab.replace(loan, switch)
    # The same record begins again, and the switch on loan has none that is live.
    assert (lab.held(switch), lab.held(loan)) == (("registered", "node-1"), ("removed", "node-1"))
    assert lab.make.get("/registrations", limit=1)["total"] == 2
    bundle = lab.bundle()
    assert list(devices(bundle)) == [switch["hid"]]
    assert devices(bundle)[switch["hid"]]["replaces"] == [loan["hid"]]
    assert {hid: why for hid, (why, _) in ended(bundle).items()} == {loan["hid"]: "replaced"}


def test_a_box_ticked_again_leaves_the_id_to_the_one_that_has_it_now(lab: Lab) -> None:
    old, new, other = lab.switches(3)
    lab.register(old, "node-1")
    lab.register(other, "node-2", confirmed_at=at(1))
    lab.replace(old, new)

    # The switch that left is put to use elsewhere, and its box is ticked again.
    lab.box(old, ticked=True)
    assert (lab.held(old), lab.held(new)) == (("pending", None), ("registered", "node-1"))
    # One whose ID nobody took has it still, and waits to be confirmed.
    lab.box(other, ticked=False)
    again = lab.box(other, ticked=True)
    assert (again["status"], again["external_id"], again["confirmed_at"]) == (
        "pending",
        "node-2",
        None,
    )


def test_what_follows_the_hardware_or_is_kept_by_request_stays_where_it_is(lab: Lab) -> None:
    controller = lab.system(CONTROLLER, kind="sdn_controller")
    assert controller["identifies"] == "hardware"
    closed = lab.system("Old NetWatch", kind="monitoring")
    old, new, third = lab.switches(3)
    lab.register(old, "node-1")
    lab.register(old, "serial-1", controller)
    lab.register(old, "old-1", closed)
    lab.make.post(f"/external-systems/{closed['hid']}/retire", {"row_version": 1}, 200)

    lab.replace(old, new)

    # The monitor knows the node. The controller knows the hardware, and the system that
    # is retired takes no new registration: each of those stays with the switch.
    assert [lab.held(new, one) for one in (lab.monitor, controller, closed)] == [
        ("registered", "node-1"),
        None,
        None,
    ]
    assert [lab.held(old, one) for one in (lab.monitor, controller, closed)] == [
        ("removed", "node-1"),
        ("registered", "serial-1"),
        ("registered", "old-1"),
    ]

    # And nothing moves where the request says so, or before the day has come.
    to_come = (date.today() + timedelta(days=30)).isoformat()
    body = {"reason": "rma", "new_item_hid": third["hid"], "replaced_on": to_come}
    body["row_version"] = lab.now(new)["row_version"]
    assert "replaced_on" in lab.refused(f"/items/{new['hid']}/replace", body)
    lab.replace(new, third, keep_registrations=True)
    assert (lab.held(new), lab.held(third)) == (("registered", "node-1"), None)
    # The monitor has the one it is registered with, and no other.
    assert list(devices(lab.bundle())) == [new["hid"]]


def test_a_replacement_that_would_choose_between_two_registrations_is_refused(lab: Lab) -> None:
    old, new = lab.switches(2)
    lab.register(old, "node-1")
    lab.register(new, "node-2")
    body = {"row_version": lab.now(old)["row_version"], "reason": "rma", "new_item_hid": new["hid"]}
    # It names the registration there is.
    assert MONITOR in lab.refused(f"/items/{old['hid']}/replace", body)["new_item_hid"]
    assert (lab.held(old), lab.held(new)) == (("registered", "node-1"), ("registered", "node-2"))
    assert lab.make.get("/reports/replacements")["total"] == 0


def test_a_replacement_removed_as_a_mistake_leaves_what_it_handed_on(lab: Lab) -> None:
    old, new = lab.switches(2)
    lab.register(old, "node-1")
    made = lab.replace(old, new)
    removed = lab.client.post(
        f"{API}/item-replacements/{made['hid']}/remove",
        json={"reason": "wrong switch"},
        headers=lab.admin.headers,
    )
    assert removed.status_code == 204, removed.text
    assert (lab.held(old), lab.held(new)) == (("removed", "node-1"), ("registered", "node-1"))


# --- a file that is everything a tool reports ----------------------------------------


def _four(lab: Lab) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Two switches and two stacks, all registered, as node-1 to node-4."""
    switches = lab.switches(2)
    units = lab.switches(2, "site2-unit")
    stacks = [
        lab.make.stack(f"site2-stack-{number}", [unit]) for number, unit in enumerate(units, 1)
    ]
    for number, holder in enumerate((*switches, *stacks), start=1):
        lab.register(holder, f"node-{number}")
    return switches, stacks


def test_a_complete_file_marks_its_own_kind_and_never_the_other(lab: Lab) -> None:
    switches, stacks = _four(lab)

    preview = lab.preview("items", {"external_id": "node-1"}, complete="true")
    assert preview["not_reported_first"] == [{"hid": switches[1]["hid"], "label": "site2-sw-02"}]
    lab.files.apply(preview)

    assert [lab.held(one) for one in (*switches, *stacks)] == [
        ("registered", "node-1"),
        ("not_reported", "node-2"),
        ("registered", "node-3"),
        ("registered", "node-4"),
    ]

    preview = lab.preview("device_groups", {"external_id": "node-3"}, complete="true")
    assert [one["hid"] for one in preview["not_reported_first"]] == [stacks[1]["hid"]]
    lab.files.apply(preview)

    assert [lab.held(one) for one in (*switches, *stacks)] == [
        ("registered", "node-1"),
        ("not_reported", "node-2"),
        ("registered", "node-3"),
        ("not_reported", "node-4"),
    ]
    # Each is marked for review on its own list.
    for path, marked in (("/items", switches[1]), ("/device-groups", stacks[1])):
        found = lab.make.get(path, filter="review:eq:not_reported")["items"]
        assert [one["hid"] for one in found] == [marked["hid"]], path


def test_an_id_in_the_file_of_the_other_kind_finds_nothing(lab: Lab) -> None:
    switches, stacks = _four(lab)
    done = lab.report("items", {"external_id": "node-3", "observed_status": "unreachable"})
    assert outcomes(done) == [("unmatched", None)]
    assert lab.held(stacks[0]) == ("registered", "node-3")
    assert lab.now(stacks[0])["observed_status"] is None
    done = lab.report("device_groups", {"external_id": "node-1", "observed_status": "unreachable"})
    assert outcomes(done) == [("unmatched", None)]
    assert lab.now(switches[0])["observed_status"] is None


def test_the_id_of_a_switch_made_into_a_stack_in_a_file_of_items_is_not_the_switchs(
    lab: Lab,
) -> None:
    # The stack has it now, and the registration that is removed finds its record only where
    # no live one has the ID. The monitor sent the stack in the wrong file.
    switch = lab.switches(1)[0]
    lab.register(switch, "node-1")
    stack = lab.make_stack(switch, "site2-sw-stack1")
    row = {"external_id": "node-1", "observed_status": "unreachable", "observed_at": at(1)}
    preview = lab.preview("items", row)
    [answer] = preview["rows"]
    assert answer["record_hid"] is None, answer
    assert answer["outcome"] == "unmatched" or (
        answer["outcome"] == "rejected"
        and [reason["field"] for reason in answer["reasons"]] == ["external_id"]
    )
    assert lab.now(switch)["observed_status"] is None
    assert lab.held(stack) == ("registered", "node-1")


def test_a_complete_file_in_which_no_row_finds_a_record_marks_nothing_and_says_why(
    lab: Lab,
) -> None:
    switches, stacks = _four(lab)
    every = [("registered", f"node-{number}") for number in (1, 2, 3, 4)]
    rows = [{"external_id": f"other-{n}", "hostname": f"site9-sw-{n}"} for n in (1, 2)]

    for entity in ("items", "device_groups"):
        preview = lab.preview(entity, *rows, complete="true")
        job = preview["job"]
        assert (job["unmatched"], job["rejected"]) == (2, 0)
        assert (job["not_reported"], job["not_reported_held"]) == (0, "none_found")
        assert preview["not_reported_first"] == []
        assert [one["row"] for one in job["unmatched_first"]] == [
            row["row"] for row in preview["rows"]
        ]
        for number, one in enumerate(job["unmatched_first"], start=1):
            assert f"site9-sw-{number}" in one["key"]
        job = lab.files.apply(preview)
        assert (job["status"], job["unmatched"]) == ("applied", 2)
        assert (job["not_reported"], job["not_reported_held"]) == (0, "none_found")
        assert [lab.held(one) for one in (*switches, *stacks)] == every

    # With one row that finds its record, those that find none hold nothing back.
    done = lab.report("items", *rows, {"external_id": "node-1"}, complete="true")
    assert (done["job"]["not_reported"], done["job"]["not_reported_held"]) == (1, None)
    assert [lab.held(one) for one in switches] == [
        ("registered", "node-1"),
        ("not_reported", "node-2"),
    ]


@pytest.mark.parametrize("entity", ["items", "device_groups"])
def test_two_rows_of_one_file_that_give_one_id_are_never_both_taken(lab: Lab, entity: str) -> None:
    one, other = lab.switches(2)
    if entity == "device_groups":
        one, other = (
            lab.make.stack(name, [unit], hostname=name)
            for name, unit in (("site2-stack-1", one), ("site2-stack-2", other))
        )
    gone = lab.switches(1, "site2-gone")[0]
    lab.register(gone, "node-9")

    preview = lab.preview(
        entity,
        {"external_id": "node-1", "hostname": one["hostname"]},
        {"external_id": "node-1", "hostname": other["hostname"]},
        complete="true",
    )

    rejected = [row for row in preview["rows"] if row["outcome"] == "rejected"]
    assert rejected, preview["rows"]
    assert all(row["reasons"] for row in rejected)
    assert preview["job"]["not_reported_held"] == "rejected"
    lab.files.apply(preview, skip_rejected="true")
    assert [lab.held(one), lab.held(other)].count(("registered", "node-1")) <= 1
    assert lab.make.get("/registrations", filter="external_id:eq:node-1")["total"] <= 1
    assert lab.held(gone) == ("registered", "node-9")


@pytest.mark.parametrize("by", ["external_id", "hostname"])
def test_no_report_ticks_the_box_of_a_stack_that_a_person_cleared(lab: Lab, by: str) -> None:
    unit = lab.switches(1)[0]
    stack = lab.make.stack("Site-2 access", [unit], hostname="site2-sw-stack1")
    if by == "external_id":
        lab.register(stack, "node-1")
    else:
        # Ticked, and cleared before the monitor answered: it has no ID there.
        lab.box(stack, ticked=True)
    lab.box(stack, ticked=False)

    done = lab.report(
        "device_groups",
        {"external_id": "node-1", "hostname": "site2-sw-stack1", "observed_status": "degraded"},
        complete="true",
    )

    assert outcomes(done) == [("update", stack["hid"])]
    assert done["rows"][0]["notes"]
    held = lab.registration(stack)
    assert held is not None
    assert held["status"] == "removed"
    assert lab.now(stack)["observed_status"] == "degraded"


# --- the moments ----------------------------------------------------------------------


def _units(*serials: str) -> list[dict[str, Any]]:
    """What a tool sees of the members of a stack, at the positions from 1."""
    return [
        {
            "position": position,
            "serial_number": serial,
            "vendor": "Cisco",
            "pid": "C9300-48P",
            "role": "master" if position == 1 else "member",
        }
        for position, serial in enumerate(serials, start=1)
    ]


def _hardware(serial: str) -> dict[str, Any]:
    return {
        "observed_vendor": "Cisco",
        "observed_pid": "C9300-48P",
        "observed_serial_number": serial,
    }


# What a tool sees: the entity of its file, the moment it is seen, and two readings, made
# from two switches, which are the members of the stack and the hosts of the machine.
Readings = Callable[[dict[str, Any], dict[str, Any]], tuple[dict[str, Any], dict[str, Any]]]


def _status(one: dict[str, Any], other: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    return {"observed_status": "online"}, {"observed_status": "degraded"}


SEEN: dict[str, tuple[str, str, Readings]] = {
    "the status of an item": ("items", "observed_at", _status),
    "the hardware of an item": (
        "items",
        "hardware_observed_at",
        lambda one, other: (_hardware("FCW0000X777"), _hardware("FCW0000X888")),
    ),
    "the host of a machine": (
        "items",
        "host_observed_at",
        lambda one, other: ({"observed_host": one["hid"]}, {"observed_host": other["hid"]}),
    ),
    "the status of a stack": ("device_groups", "observed_at", _status),
    "the master of a stack": (
        "device_groups",
        "master_observed_at",
        lambda one, other: ({"observed_master": one["hid"]}, {"observed_master": other["hid"]}),
    ),
    "the members of a stack": (
        "device_groups",
        "members_observed_at",
        lambda one, other: (
            {"observed_members": _units(one["serial_number"], other["serial_number"])},
            {"observed_members": _units(other["serial_number"], one["serial_number"])},
        ),
    ),
}


def _itself(record: dict[str, Any]) -> dict[str, Any]:
    """A record without its registrations, whose `confirmed_at` each report moves."""
    return {name: value for name, value in record.items() if name != "registrations"}


@pytest.mark.parametrize("what", SEEN)
def test_a_report_moves_a_moment_quietly_and_only_forward_and_an_older_one_is_passed_over(
    lab: Lab, what: str
) -> None:
    entity, moment, readings = SEEN[what]
    one, other = lab.switches(2)
    if entity == "device_groups":
        holder = lab.make.stack("site2-sw-stack1", [one, other])
    else:
        machine = lab.make.entry(lab.vendor, "EX-VM", kind="virtual_machine")
        holder = lab.make.item(catalog_entry_hid=machine["hid"], name="site2-vm-01")
    lab.register(holder, "node-1")
    seen, another = readings(one, other)
    early, held, late = at(5), at(3), at(1)
    first = lab.report(entity, {"external_id": "node-1", **seen, moment: held})
    assert outcomes(first) == [("update", holder["hid"])]
    before = lab.now(holder)
    assert before[moment] == held

    events = lab.events()
    later = lab.report(entity, {"external_id": "node-1", **seen, moment: late})
    assert outcomes(later) == [("unchanged", holder["hid"])]
    now = lab.now(holder)
    assert now[moment] == late
    # No version, no day of a change, and no event but the import's.
    assert (now["row_version"], now["updated_at"]) == (before["row_version"], before["updated_at"])
    assert lab.written_since(events) == []

    # A reading older than the one held is passed over whole, the same or another, and a row
    # that saw something else says so. The monitor reports the thing all the same: its
    # registration is confirmed.
    for reading in (seen, another):
        stale = lab.report(entity, {"external_id": "node-1", **reading, moment: early})
        assert outcomes(stale) == [("unchanged", holder["hid"])]
        assert stale["rows"][0]["notes"] or reading is seen
        assert _itself(lab.now(holder)) == _itself(now)
        assert lab.held(holder) == ("registered", "node-1")
        assert lab.written_since(events) == []

    # A newer reading of something else is a change as any.
    changed = lab.report(entity, {"external_id": "node-1", **another, moment: at(0)})
    assert outcomes(changed) == [("update", holder["hid"])]
    assert lab.now(holder)["row_version"] == now["row_version"] + 1
    assert [event["record_hid"] for event in lab.written_since(events)] == [holder["hid"]]


def test_each_reading_of_a_row_is_old_or_new_by_its_own_moment(lab: Lab) -> None:
    switch = lab.switches(1)[0]
    lab.register(switch, "node-1")
    newer, older = at(1), at(3)
    lab.report(
        "items",
        {
            "external_id": "node-1",
            "observed_status": "online",
            "observed_at": newer,
            **_hardware("FCW0000X777"),
            "hardware_observed_at": older,
        },
    )
    done = lab.report(
        "items",
        {
            "external_id": "node-1",
            "observed_status": "unreachable",
            "observed_at": older,
            **_hardware("FCW0000X888"),
            "hardware_observed_at": newer,
            "comments": "in the rack",
        },
    )
    assert outcomes(done) == [("update", switch["hid"])]
    assert done["rows"][0]["notes"]
    now = lab.now(switch)
    assert (now["observed_status"], now["observed_at"]) == ("online", newer)
    assert (now["observed_serial_number"], now["hardware_observed_at"]) == ("FCW0000X888", newer)
    assert now["comments"] == "in the rack"


def test_the_mark_of_other_hardware_goes_once_the_replacement_is_recorded(lab: Lab) -> None:
    old, new, stranger = lab.switches(3)
    lab.register(old, "node-1")
    lab.report(
        "items",
        {
            "external_id": "node-1",
            **_hardware(new["serial_number"]),
            "hardware_observed_at": at(1),
        },
    )
    assert lab.now(old)["hardware_differs"] is True
    lab.replace(old, new)
    # What was seen in the place of the old one is what took its place.
    for holder in (old, new):
        now = lab.now(holder)
        assert not now["hardware_differs"], holder["hostname"]
        assert "hardware_differs" not in [one["reason"] for one in now["review"]]
    assert lab.make.get("/items", filter="hardware_differs:eq:true")["total"] == 0
    # Something else again is seen there since: that is the new one's mark.
    lab.report(
        "items",
        {
            "external_id": "node-1",
            **_hardware(stranger["serial_number"]),
            "hardware_observed_at": at(0),
        },
    )
    found = lab.make.get("/items", filter="hardware_differs:eq:true")["items"]
    assert [one["hid"] for one in found] == [new["hid"]]


def test_a_master_that_is_no_member_is_left_out_and_the_rest_of_the_row_stands(lab: Lab) -> None:
    unit, stranger = lab.switches(2)
    stack = lab.make.stack("site2-sw-stack1", [unit])
    lab.register(stack, "node-1")
    done = lab.report(
        "device_groups",
        {
            "external_id": "node-1",
            "observed_status": "degraded",
            "observed_master": stranger["hid"],
            "master_observed_at": at(1),
            # The stranger is at the place of the member there is, and one more beside it.
            "observed_members": _units(stranger["serial_number"], "FCW0000X888"),
            "members_observed_at": at(1),
        },
    )
    assert done["rows"][0]["notes"]
    now = lab.now(stack)
    assert (now["observed_status"], now["observed_master_hid"]) == ("degraded", None)
    assert [(one["position"], one["reason"]) for one in now["members_differ"]] == [
        (1, "other"),
        (2, "not_recorded"),
    ]
    # An observation adds nothing to the record, and nothing to the catalog.
    assert [one["item_hid"] for one in lab.make.members(stack)] == [unit["hid"]]
    assert lab.make.get("/items", limit=1)["total"] == 2
    assert lab.make.get("/catalog-entries", limit=1)["total"] == 1


# --- the state that people set in the tool (P-389) ------------------------------------

STATES = ("enabled", "maintenance", "ping", "disabled", "retired")


def own_state(lab: Lab, holder: dict[str, Any], system: dict[str, Any] | None = None) -> str | None:
    """The state that a system's report gave a record, the same wherever it is read."""
    wanted = (system or lab.monitor)["hid"]
    found = lab.registration(holder, system)
    [shown] = [one for one in lab.now(holder)["registrations"] if one["system_hid"] == wanted]
    beside = lab.shown(holder, shown["system"]["name"])["registration"]
    assert found is not None
    assert shown["own_admin_state"] == beside["own_admin_state"] == found["own_admin_state"]
    return found["own_admin_state"]


def version_of(lab: Lab, holder: dict[str, Any]) -> int:
    """The version of a record's registration with the monitor."""
    found = lab.registration(holder)
    assert found is not None
    return found["row_version"]


@pytest.mark.parametrize("entity", ["items", "device_groups"])
def test_the_state_of_the_tool_is_kept_on_the_registration_and_changes_nothing_else(
    lab: Lab, entity: str
) -> None:
    switch = lab.switches(1, "core")[0]
    holder = switch if entity == "items" else lab.make.stack("core", [switch])
    other = lab.system("Config Vault", kind="config_backup")
    lab.register(holder, "node-1")
    lab.register(holder, "vault-1", other)
    row = {"external_id": "node-1", "observed_status": "unreachable", "observed_at": at(2)}
    lab.report(entity, row)
    was = lab.now(holder)
    version = version_of(lab, holder)

    for number, state in enumerate(STATES, start=1):
        since = lab.events()
        done = lab.report(entity, {"external_id": "node-1", "own_admin_state": state})
        before = STATES[number - 2] if number > 1 else None
        [told] = done["rows"]
        assert (told["outcome"], told["changes"]) == (
            "update",
            [{"field": "own_admin_state", "old": before, "new": state, "as_in_file": None}],
        )
        assert own_state(lab, holder) == state
        # One event, of the registration: a state that people set, and no quiet reading.
        [event] = lab.written_since(since)
        assert (event["record_type"], event["action"], event["via"]) == (
            "registration",
            "update",
            "import",
        )
        changed = {one["field"]: (one["old"], one["new"]) for one in event["changes"]}
        assert changed.keys() == {"own_admin_state", "confirmed_at"}
        assert changed["own_admin_state"] == (before, state)
        assert version_of(lab, holder) == version + number
        [applied] = lab.make.audit(record_type="import_job", action="apply", limit=1)
        assert {"field": "confirmed", "old": None, "new": 0} in applied["changes"]

    # The other system says nothing of it, and the record is as it was: what is meant, how
    # it is watched, what was seen and its health.
    assert own_state(lab, holder, other) is None
    now = lab.now(holder)
    assert {name for name in was if was[name] != now[name]} == {"registrations"}

    # Given again, left out or blank it is as it is, and the registration is confirmed alone.
    since = lab.events()
    for row in (
        {"external_id": "node-1", "own_admin_state": "Retired"},
        {"external_id": "node-1"},
        {"external_id": "node-1", "own_admin_state": ""},
    ):
        assert lab.report(entity, row)["rows"][0]["outcome"] == "unchanged"
    assert own_state(lab, holder) == "retired"
    assert lab.written_since(since) == []
    # And a clear clears it.
    lab.report(entity, {"external_id": "node-1", "own_admin_state": None})
    assert own_state(lab, holder) is None


@pytest.mark.parametrize("entity", ["items", "device_groups"])
def test_another_word_is_refused_at_its_row_alone(lab: Lab, entity: str) -> None:
    switches = lab.switches(3, "core")
    holders = (
        switches
        if entity == "items"
        else [lab.make.stack(one["hostname"], [one]) for one in switches]
    )
    for number, holder in enumerate(holders, start=1):
        lab.register(holder, f"node-{number}")
    rows = [
        {"external_id": "node-1", "own_admin_state": "ping"},
        {"external_id": "node-2", "own_admin_state": "paused"},
        # A state with no identifier is of no registration.
        {"hid": holders[2]["hid"], "own_admin_state": "ping"},
    ]
    preview = lab.preview(entity, *rows)
    assert [row["reasons"] for row in preview["rows"]] == [
        [],
        [
            {
                "field": "own_admin_state",
                "message": "one of enabled, maintenance, ping, disabled, retired",
            }
        ],
        [{"field": "own_admin_state", "message": "give external_id with it"}],
    ]
    lab.files.apply(preview, skip_rejected="true")
    assert [own_state(lab, holder) for holder in holders] == ["ping", None, None]


def test_a_row_that_registers_a_record_gives_it_the_state_in_the_same_event(lab: Lab) -> None:
    known, asked, new = lab.switches(3)
    lab.register(asked, None, status="pending")
    rows = [
        {"hostname": one["hostname"], "external_id": f"node-{number}", "own_admin_state": "ping"}
        for number, one in enumerate((known, asked), start=1)
    ]
    made = {"hostname": "site2-sw-09", "external_id": "node-9", "own_admin_state": "disabled"}

    done = lab.report("items", *rows, made, mode="upsert")

    assert [row["outcome"] for row in done["rows"]] == ["update", "update", "create"]
    [came] = lab.make.get("/items", filter="hostname:eq:site2-sw-09")["items"]
    actions = []
    for holder, state in ((known, "ping"), (asked, "ping"), (came, "disabled")):
        registration = lab.registration(holder)
        assert registration is not None
        assert (registration["status"], registration["own_admin_state"]) == ("registered", state)
        event = lab.make.audit(record_hid=registration["hid"], limit=1)[0]
        told = {one["field"]: one["new"] for one in event["changes"]}
        assert told["own_admin_state"] == state
        actions.append(event["action"])
    assert actions == ["create", "update", "create"]
    assert lab.registration(new) is None


@pytest.mark.parametrize("entity", ["items", "device_groups"])
def test_only_a_report_of_a_system_sets_the_state(lab: Lab, entity: str) -> None:
    [switch] = lab.switches(1)
    stack = lab.make.stack("core", [])
    holder = switch if entity == "items" else stack
    registration = lab.register(holder, "node-1")
    text = f"hid,own_admin_state\n{holder['hid']},{{}}\n"
    for cell in ("ping", "!clear"):
        refused = lab.files.preview(entity, text.format(cell), 422)
        assert errors(refused) == {
            "own_admin_state": "give system, the external system whose people set it, or leave "
            "the column blank"
        }
    assert lab.files.preview(entity, text.format(""))["job"]["unchanged"] == 1
    # No other door has it.
    body = {"row_version": registration["row_version"], "own_admin_state": "ping"}
    refused = lab.make.patch(f"/registrations/{registration['hid']}", body, 422)
    assert list(errors(refused)) == ["own_admin_state"]
    edit = {"hids": [switch["hid"]], "set": {"own_admin_state": "ping"}}
    assert errors(lab.make.post("/items/bulk-update", edit, 422)) == {
        "set.own_admin_state": "only the report of an external system sets it"
    }
    # The file of registrations shows it, and an import of that file passes it over.
    lab.report(entity, {"external_id": "node-1", "own_admin_state": "ping"})
    columns = ["external_id", "own_admin_state"]
    text = lab.files.export("registrations", columns=columns)
    assert text.splitlines()[1].split(",")[1:] == ["node-1", "ping"]
    changed = lab.files.preview("registrations", text.replace("ping", "retired"))
    assert (changed["job"]["unchanged"], own_state(lab, holder)) == (1, "ping")


def test_the_state_goes_where_the_registration_is_reported_no_more_or_removed(lab: Lab) -> None:
    switches = lab.switches(5)
    stack = lab.make.stack("core", [switches[4]])
    for number, holder in enumerate([*switches[:4], stack], start=1):
        lab.register(holder, f"node-{number}")
    rows = [{"external_id": f"node-{number}", "own_admin_state": "ping"} for number in range(1, 5)]
    lab.report("items", *rows)
    lab.report("device_groups", {"external_id": "node-5", "own_admin_state": "disabled"})

    def last(holder: dict[str, Any]) -> dict[str, tuple[Any, Any]]:
        """What the last event of a record's registration changed, without its cause."""
        registration = lab.registration(holder)
        assert registration is not None
        [event] = lab.make.audit(record_hid=registration["hid"], limit=1)
        changed = [one for one in event["changes"] if one["field"] != "import"]
        return {one["field"]: (one["old"], one["new"]) for one in changed}

    # The report does not name the first any more.
    lab.report("items", *rows[1:], complete="true")
    gone = {"status": ("registered", "not_reported"), "own_admin_state": ("ping", None)}
    assert (lab.held(switches[0]), own_state(lab, switches[0])) == (
        ("not_reported", "node-1"),
        None,
    )
    assert last(switches[0]) == gone
    # Reported again, it has none until the report gives one.
    lab.report("items", {"external_id": "node-1"})
    assert (lab.held(switches[0]), own_state(lab, switches[0])) == (("registered", "node-1"), None)

    # A person clears the box of the second, and of the stack.
    for holder, state in ((switches[1], "ping"), (stack, "disabled")):
        lab.box(holder, ticked=False)
        assert own_state(lab, holder) is None
        removed = {"status": ("registered", "removed"), "own_admin_state": (state, None)}
        assert last(holder) == removed
    # What the tool goes on to report of it sets none while it is removed.
    done = lab.report("items", rows[1])
    assert (own_state(lab, switches[1]), done["rows"][0]["outcome"]) == (None, "unchanged")
    assert "stays so until a person registers it again" in done["rows"][0]["notes"][0]

    # A replacement hands the third's registration on, with no state of what came.
    [spare] = lab.switches(1, "spare")
    lab.replace(switches[2], spare)
    assert (own_state(lab, switches[2]), own_state(lab, spare)) == (None, None)

    # And a registration removed as a mistake says in its event what it was.
    registration = lab.registration(switches[3])
    assert registration is not None
    lab.make.delete(f"/registrations/{registration['hid']}")
    [event] = lab.make.audit(record_hid=registration["hid"], action="delete")
    assert {"field": "own_admin_state", "old": "ping", "new": None} in event["changes"]


@pytest.mark.parametrize("by", ["the API", "a file"])
def test_the_state_goes_where_a_person_sets_the_registration_back_to_pending(
    lab: Lab, by: str
) -> None:
    """Pending says that the system has not taken the device yet, so it can hold no state
    for it, and a complete report marks a registered one alone."""
    asked, other = lab.switches(2)
    for number, holder in enumerate((asked, other), start=1):
        lab.register(holder, f"node-{number}")
    rows = [{"external_id": f"node-{number}", "own_admin_state": "ping"} for number in (1, 2)]
    lab.report("items", *rows)
    registration = lab.registration(asked)
    assert registration is not None

    if by == "the API":
        lab.box(asked, ticked=True)
    else:
        lab.files.load("registrations", f"hid,status\n{registration['hid']},pending\n")

    assert (lab.held(asked), own_state(lab, asked)) == (("pending", "node-1"), None)
    [event] = lab.make.audit(record_hid=registration["hid"], limit=1)
    changed = {one["field"]: (one["old"], one["new"]) for one in event["changes"]}
    assert changed["status"] == ("registered", "pending")
    assert changed["own_admin_state"] == ("ping", None)
    # A complete report without the device leaves it pending, and the next that names it
    # registers it, with the state that the system has then.
    lab.report("items", rows[1], complete="true")
    assert (lab.held(asked), own_state(lab, asked)) == (("pending", "node-1"), None)
    lab.report("items", {"external_id": "node-1", "own_admin_state": "disabled"}, rows[1])
    assert (lab.held(asked), own_state(lab, asked)) == (("registered", "node-1"), "disabled")
    assert own_state(lab, other) == "ping"


def test_the_lists_find_and_sort_by_the_state_of_a_system(lab: Lab) -> None:
    other = lab.system("Config Vault", kind="config_backup")
    switches = lab.switches(4)
    stack = lab.make.stack("core", [switches[3]])
    for number, switch in enumerate(switches[:3], start=1):
        lab.register(switch, f"node-{number}")
        lab.register(switch, f"vault-{number}", other)
    lab.register(stack, "node-4")
    for number, state in ((1, "ping"), (2, "disabled")):
        lab.report("items", {"external_id": f"node-{number}", "own_admin_state": state})
    lab.report("items", {"external_id": "vault-3", "own_admin_state": "ping"}, system=other["name"])
    lab.report("device_groups", {"external_id": "node-4", "own_admin_state": "ping"})

    def found(*conditions: str, path: str = "/items", **params: Any) -> list[str]:
        shown = lab.make.get(path, filter=" ".join(conditions), **params)["items"]
        return [one["hostname"] or one["name"] for one in shown]

    by_name = {"sort": "hostname"}
    ping, monitored = "registration.own_admin_state:eq:ping", f"registration.system:eq:{MONITOR}"
    # A member is found by the state of its stack, as by the system that knows it.
    assert found(ping, **by_name) == ["site2-sw-01", "site2-sw-03", "site2-sw-04"]
    # With the system, of one registration.
    assert found(monitored, ping, **by_name) == ["site2-sw-01", "site2-sw-04"]
    live = "registration.status:eq:registered"
    assert found(monitored, live, ping, **by_name) == ["site2-sw-01", "site2-sw-04"]
    assert found(monitored, "registration.own_admin_state:in:ping,disabled", **by_name) == [
        "site2-sw-01",
        "site2-sw-02",
        "site2-sw-04",
    ]
    assert found("registration.own_admin_state:empty:true", **by_name) == []
    assert found(ping, path="/device-groups") == ["core"]
    sort = "registration.own_admin_state,hostname"
    assert found(sort=sort)[0] == "site2-sw-02"
    in_monitor = lab.make.get(
        "/registrations", filter="own_admin_state:eq:ping", sort="-own_admin_state,external_id"
    )["items"]
    assert [one["external_id"] for one in in_monitor] == ["node-1", "node-4", "vault-3"]
    # One that was removed counts only where a status is named, whatever is asked of its state.
    lab.box(switches[0], ticked=False)
    others = "registration.own_admin_state:ne:disabled"
    assert found(monitored, others, **by_name) == ["site2-sw-03", "site2-sw-04"]
    assert found(monitored, others, "registration.status:eq:removed") == ["site2-sw-01"]


def test_the_command_line_says_the_state_of_a_system_beside_what_was_seen(run, lab: Lab) -> None:
    switch, member = lab.switches(2)
    stack = lab.make.stack("core", [member])
    lab.register(switch, "node-1")
    lab.register(stack, "node-2")
    assert "own_admin_state" not in run("items", "show", "site2-sw-01").stdout
    seen = {"observed_status": "online", "observed_at": at(1)}
    lab.report("items", {"external_id": "node-1", "own_admin_state": "maintenance", **seen})
    lab.report("device_groups", {"external_id": "node-2", "own_admin_state": "enabled", **seen})
    for shown, said in (
        (run("items", "show", "site2-sw-01").stdout, "Maintenance"),
        (run("groups", "show", "core").stdout, "Active"),
    ):
        lines = shown.splitlines()
        [place] = [at for at, line in enumerate(lines) if line.startswith("observed_status:")]
        assert lines[place + 1] == f"{'own_admin_state:':<21}{MONITOR}: {said}"
    listed = run("registrations", "list", "--sort", "external_id").stdout.splitlines()
    assert [line.split()[-1] for line in listed] == ["OWN_ADMIN_STATE", "maintenance", "enabled"]


# --- the mode that changes only what is there ----------------------------------------


def test_the_mode_update_makes_nothing_and_tells_unmatched_from_rejected(lab: Lab) -> None:
    switch, wrong, twin, other, unknown = lab.switches(5)
    for one in (twin, other):
        lab.change(one, hostname="site2-twin")
    gone = lab.admin.post("/items/delete", {"hids": [wrong["hid"]], "reason": "entered twice"}, 200)
    assert [one["hid"] for one in gone["deleted"]] == [wrong["hid"]]

    preview = lab.preview(
        "items",
        {"hostname": "site2-sw-01", "comments": "seen"},
        {"hid": wrong["hid"], "comments": "seen"},
        {"hostname": "site2-sw-99", "comments": "seen"},
        {"hostname": "site2-twin", "comments": "seen"},
        {"hid": unknown["hid"], "vendor": "Cisco", "pid": "C9999-1X"},
    )

    assert [row["outcome"] for row in preview["rows"]] == [
        "update",
        "unmatched",
        "unmatched",
        "rejected",
        "rejected",
    ]
    assert "pid" in {reason["field"] for reason in preview["rows"][4]["reasons"]}
    assert (preview["job"]["unmatched"], preview["job"]["rejected"]) == (2, 2)
    lab.files.apply(preview, skip_rejected="true")
    assert lab.now(switch)["comments"] == "seen"
    assert lab.make.get("/items", limit=1)["total"] == 4
    assert lab.make.get("/catalog-entries", limit=1)["total"] == 1

    # A row whose key names a record that is not there finds none either.
    lab.make.post("/contracts", {"number": "CON-2026-0001", "vendor_hid": lab.vendor["hid"]})
    covered = lab.files.preview(
        "contract_coverage",
        "contract,vendor,item\nCON-2026-0001,Cisco,site2-sw-99\n",
        mode="update",
    )
    assert [row["outcome"] for row in covered["rows"]] == ["unmatched"]


def test_the_command_ends_well_with_rows_unmatched_and_names_them(
    lab: Lab, run: Any, tmp_path: Any
) -> None:
    switch = lab.switches(1)[0]
    report = tmp_path / "netwatch.csv"
    report.write_text(
        "external_id,hostname,observed_status\n"
        "node-1,site2-sw-01,online\nnode-7,site2-sw-unknown,online\n"
    )
    arguments = ("import", str(report), "--entity", "items", "--mode", "update")
    said = run(*arguments, "--system", MONITOR, "--complete", "--apply")
    assert "unmatched" in said.output
    assert "site2-sw-unknown" in said.output
    assert lab.held(switch) == ("registered", "node-1")
    assert lab.make.get("/items", limit=1)["total"] == 1


# --- the box and what may be registered ----------------------------------------------


def test_a_box_shows_only_where_ticking_it_does_something(lab: Lab) -> None:
    controller = lab.system(CONTROLLER, kind="sdn_controller")
    stacked, one, both, apart, alone = lab.switches(5)
    part = lab.make.item(name="PS-A", parent_item_hid=alone["hid"])
    stack = lab.make.stack("site2-stack", [stacked])
    managed = {
        how: lab.make.group(f"site2-{how}", "cluster", [(member, "active")], managed_as=how)
        for how, member in (("one", one), ("members", apart), ("members_and_cluster", both))
    }
    pool = lab.make.group("site2-pool", "custom", [(alone, "member")])

    def why(record: dict[str, Any], system: str = MONITOR) -> str | None:
        """Why a record has no box, or None where it has one."""
        shown = lab.shown(record, system)
        assert shown["box"] == (shown["no_box"] is None)
        return None if shown["box"] else shown["no_box"]["reason"]

    assert [why(one) for one in (alone, apart, both)] == [None] * 3
    assert [why(one) for one in (part, stacked, one)] == ["minor_item", "member", "member"]
    assert lab.shown(one)["no_box"]["group"]["hid"] == managed["one"]["hid"]
    # A system that knows the hardware takes each of them.
    assert [why(one, CONTROLLER) for one in (part, stacked, one, alone)] == [None] * 4
    assert [why(stack), why(managed["one"]), why(managed["members_and_cluster"])] == [None] * 3
    assert [why(managed["members"]), why(pool)] == ["not_a_device"] * 2

    # Where no box shows, none is ticked: by its page, in a bulk edit, or for many groups.
    for whose, holder in (("item_hid", part), ("item_hid", stacked), ("group_hid", pool)):
        body = {"system_hid": lab.monitor["hid"], whose: holder["hid"], "status": "pending"}
        assert whose in lab.refused("/registrations", body), holder["name"]
    preview = lab.make.post(
        "/items/bulk-update",
        {
            "hids": [alone["hid"], stacked["hid"], part["hid"]],
            "register_with": [lab.monitor["hid"]],
        },
    )
    by_item = {row["record_hid"]: row for row in preview["rows"]}
    assert {hid: row["outcome"] for hid, row in by_item.items()} == {
        alone["hid"]: "update",
        stacked["hid"]: "rejected",
        part["hid"]: "rejected",
    }
    assert "site2-stack" in by_item[stacked["hid"]]["reasons"][0]["message"]
    path = f"/items/bulk-update/{preview['job']['hid']}/apply"
    assert lab.make.apply(path, skip_rejected="true")["status"] == "applied"
    assert [lab.held(one) for one in (alone, stacked, part)] == [("pending", None), None, None]
    assert lab.held(alone, controller) is None


def test_the_boxes_of_many_groups_are_ticked_each_by_itself(lab: Lab) -> None:
    first, second, third = lab.switches(3)
    stacks = [
        lab.make.stack(name, [unit]) for name, unit in (("site2-a", first), ("site2-b", second))
    ]
    pool = lab.make.group("site2-pool", "custom", [(third, "member")])
    lab.box(stacks[1], ticked=True)
    nobody = "01900000-0000-7000-8000-000000000000"

    def ask(hids: list[str], **lists: Any) -> dict[str, Any]:
        body = {"groups": [{"hid": hid} for hid in hids], **lists}
        return lab.make.post("/device-groups/registrations", body, 200)

    events = lab.events()
    done = ask(
        [stacks[0]["hid"], pool["hid"], stacks[1]["hid"], nobody],
        register_with=[lab.monitor["hid"]],
    )
    assert done["changed"] == [
        {"hid": stacks[0]["hid"], "label": "site2-a", "systems": [lab.monitor["hid"]]}
    ]
    assert done["already"] == [{"hid": stacks[1]["hid"], "label": "site2-b"}]
    assert [(one["hid"], one["label"]) for one in done["refused"]] == [(pool["hid"], "site2-pool")]
    assert done["refused"][0]["detail"]
    assert done["missing"] == [nobody]
    # The one refused leaves the others as they went, and one event says what changed.
    assert [lab.held(one) for one in (*stacks, pool)] == [("pending", None)] * 2 + [None]
    assert len(lab.written_since(events)) == 1
    ask([one["hid"] for one in stacks], unregister_from=[lab.monitor["hid"]])
    assert [lab.held(one) for one in stacks] == [("removed", None)] * 2


def test_a_vendors_system_shows_no_box_on_another_vendors_record(lab: Lab) -> None:
    juniper = lab.make.vendor("Juniper")
    maker = lab.system("Maker Cloud", kind="cloud_service", vendor_hid=lab.vendor["hid"])
    ours, unit = lab.switches(2)
    theirs, its_unit = lab.make.switches(lab.make.entry(juniper, "EX4400-48P"), "site2-ex", 2)
    stacks = lab.make.stack("site2-a", [unit]), lab.make.stack("site2-b", [its_unit])
    for record, reason in (
        (ours, None),
        (stacks[0], None),
        (theirs, "other_vendor"),
        (stacks[1], "other_vendor"),
    ):
        found = lab.make.get(f"{path_of(record)}/systems")["items"]
        boxes = {one["system"]["name"]: one for one in found}
        # The monitor, which is no vendor's, takes each of them.
        assert boxes[MONITOR]["box"] is True
        if reason is None:
            assert boxes["Maker Cloud"]["box"] is True
            continue
        # It shows no box there, whether the system is listed at all or not.
        if "Maker Cloud" in boxes:
            shown = boxes["Maker Cloud"]
            assert (shown["box"], shown["no_box"]["reason"]) == (False, reason)
        whose = "group_hid" if "member_count" in record else "item_hid"
        body = {"system_hid": maker["hid"], whose: record["hid"], "status": "pending"}
        assert whose in lab.refused("/registrations", body)
    preview = lab.make.post(
        "/items/bulk-update",
        {"hids": [ours["hid"], theirs["hid"]], "register_with": [maker["hid"]]},
    )
    assert {row["record_hid"]: row["outcome"] for row in preview["rows"]} == {
        ours["hid"]: "update",
        theirs["hid"]: "rejected",
    }


@pytest.mark.parametrize(
    "template",
    [
        "https://{name}.example.net/",
        "https://{serial_number}/status",
        "https://{external_id}@portal.example.net/",
        "https://{hostname}@portal.example.net/",
        "https://portal.example.net:{external_id}/",
        "{external_id}",
    ],
)
def test_a_link_leads_to_the_system_or_to_the_device_itself_alone(lab: Lab, template: str) -> None:
    body = {
        "name": "Example Portal",
        "integration": "linked",
        "shows_on": ["items"],
        "link_template": template,
    }
    assert "link_template" in lab.refused("/external-systems", body)


def test_the_two_filters_of_a_registration_are_about_one_registration(lab: Lab) -> None:
    other = lab.system("Config Vault", kind="config_backup")
    old, new, plain = lab.switches(3)
    lab.register(old, "node-1")
    lab.register(old, None, other, status="pending")
    lab.register(plain, "plain-1", other)
    lab.replace(old, new)

    def found(*conditions: str) -> list[str]:
        items = lab.make.get("/items", filter=" ".join(conditions), sort="hostname")["items"]
        return [one["hostname"] for one in items]

    monitored, vaulted = "registration.system:eq:NetWatch", "registration.system:eq:Config Vault"
    # What was pending is pending on the switch that came, and what was registered is so.
    assert found(monitored, "registration.status:eq:registered") == ["site2-sw-02"]
    assert found(monitored, "registration.status:eq:pending") == []
    assert found(vaulted, "registration.status:eq:pending") == ["site2-sw-02"]
    assert found(vaulted, "registration.status:eq:registered") == ["site2-sw-03"]
    # The one that left is found where the status is named, and not by the system alone.
    assert found(monitored) == ["site2-sw-02"]
    assert found(monitored, "registration.status:eq:removed") == ["site2-sw-01"]


def test_a_general_system_is_named_by_a_file_and_takes_no_registration(lab: Lab) -> None:
    wiki = lab.system("Example Wiki", "general")
    lab.switches(1)
    for body, params in (
        ("external_id,hostname\nnode-1,site2-sw-01\n", {}),
        ("hostname,comments\nsite2-sw-01,seen\n", {"complete": "true"}),
    ):
        refused = lab.files.preview("items", body, 422, system="Example Wiki", **params)
        assert "integration" in json.dumps(refused["errors"])
    named = lab.files.preview(
        "items", "hostname,comments\nsite2-sw-01,seen\n", system="example-wiki"
    )
    assert named["job"]["system"]["hid"] == wiki["hid"]
    assert lab.make.get("/registrations", limit=1)["total"] == 0
    # A bundle is written for a system that takes one.
    response = lab.client.get(
        f"{API}/exports/netops", params={"audience": "example-wiki"}, headers=lab.make.headers
    )
    assert (response.status_code, list(errors(response.json()))) == (422, ["audience"])


# --- the bundle beside the rest ------------------------------------------------------


def test_a_switch_that_joins_a_registered_stack_is_merged_into_it_for_the_monitor(
    lab: Lab,
) -> None:
    unit, joins, mistake, wrong = lab.switches(4)
    stack = lab.make.stack("site2-sw-stack1", [unit])
    for holder, given in ((stack, "node-1"), (joins, "node-2"), (mistake, "node-3")):
        lab.register(holder, given)
    lab.register(wrong, "node-4")
    lab.make.add(stack, [{"item_hid": joins["hid"]}])
    registration = lab.registration(mistake)
    assert registration is not None
    lab.make.delete(f"/registrations/{registration['hid']}")
    lab.admin.post("/items/delete", {"hids": [wrong["hid"]], "reason": "entered twice"}, 200)

    bundle = lab.bundle()

    # The one that joined keeps its registration until a person clears it, and is no
    # device of its own; one registered by mistake, and one that was a mistake itself,
    # each end with their own reason.
    assert lab.held(joins) == ("registered", "node-2")
    assert list(devices(bundle)) == [stack["hid"]]
    assert ended(bundle) == {
        joins["hid"]: ("merged", stack["hid"]),
        mistake["hid"]: ("not_shared", None),
        wrong["hid"]: ("deleted", None),
    }
    left_out = lab.make.get("/exports/netops/left-out", audience=MONITOR)["items"]
    assert joins["hid"] in {one["hid"] for one in left_out}
    # The switch that is no longer registered is a device of the whole bundle still, and
    # that bundle says what became of the one that joined too.
    whole = lab.bundle(None)
    assert mistake["hid"] in devices(whole)
    assert ended(whole)[joins["hid"]] == ("merged", stack["hid"])
    # The system is found by its HID, its name and its short name.
    for named in (lab.monitor["hid"], MONITOR, "netwatch"):
        assert lab.make.get("/exports/netops", audience=named)["audience"] == "netwatch"


def test_a_cluster_that_is_one_device_from_now_on_takes_its_members_in(lab: Lab) -> None:
    active, standby = lab.switches(2)
    pair = lab.make.group(
        "site2-pair", "cluster", [(active, "active"), (standby, "standby")], managed_as="members"
    )
    lab.register(active, "node-1")
    lab.register(standby, "node-2")
    assert set(devices(lab.bundle())) == {active["hid"], standby["hid"]}
    assert lab.shown(active)["box"] is True

    lab.change(pair, managed_as="one")

    # Their registrations stand until a person clears them, and no box is there to tick.
    assert [lab.held(one) for one in (active, standby)] == [
        ("registered", "node-1"),
        ("registered", "node-2"),
    ]
    assert lab.shown(active)["no_box"]["group"]["hid"] == pair["hid"]
    for audience, held in (("netwatch", set()), (None, {pair["hid"]})):
        bundle = lab.bundle(audience)
        assert set(devices(bundle)) == held, audience
        assert ended(bundle) == {
            one["hid"]: ("merged", pair["hid"]) for one in (active, standby)
        }, audience
    # Registered itself, it is the monitor's one device.
    lab.box(pair, ticked=True)
    for one in (active, standby):
        lab.box(one, ticked=False)
    assert list(devices(lab.bundle())) == [pair["hid"]]


def test_a_switch_that_was_replaced_is_no_device_until_it_is_put_to_use_again(lab: Lab) -> None:
    old, new = lab.make.switches(lab.entry, "site2-sw", 2, lifecycle_state="Prod")
    lab.replace(old, new)

    def nodes() -> int:
        return lab.make.get("/reports/summary")["totals"]["managed_node_count"]

    # The summary counts both until the old one is moved out. The bundle has one.
    assert nodes() == 2
    whole = lab.bundle(None)
    assert list(devices(whole)) == [new["hid"]]
    assert ended(whole) == {old["hid"]: ("replaced", new["hid"])}
    # On its way out it is replaced still.
    moved = lab.make.move(lab.now(old), "Pending-Removal")
    whole = lab.bundle(None)
    assert list(devices(whole)) == [new["hid"]]
    assert ended(whole) == {old["hid"]: ("replaced", new["hid"])}
    # Put to use somewhere else, it is a device again, and what it was is said no more.
    for state in ("Assigned", "Test", "Prod"):
        moved = lab.admin.move(moved, state, force=True)
    whole = lab.bundle(None)
    assert set(devices(whole)) == {old["hid"], new["hid"]}
    assert ended(whole) == {}


def test_the_port_of_a_circuit_follows_its_device_into_the_bundle(lab: Lab) -> None:
    places = lab.make.layout()
    site = places["site"]
    lab.make.patch(f"/sites/{site['hid']}", {"row_version": site["row_version"], "code": "S2"})
    old, new, first, second, active, standby = lab.switches(6)
    stack = lab.make.stack("site2-sw-stack1", [first, second])
    pair = lab.make.group(
        "site2-pair", "cluster", [(active, "active"), (standby, "standby")], managed_as="members"
    )

    def circuit(name: str, *ends: dict[str, Any]) -> dict[str, Any]:
        made = lab.make.post(
            "/circuits",
            {"name": name, "a_location_hid": places["room"]["hid"], "z_note": "carrier network"},
        )
        lab.make.post(
            f"/circuits/{made['hid']}/devices", {"devices": [{"side": "a", **end} for end in ends]}
        )
        return made

    replaced = circuit("Replaced", {"item_hid": old["hid"], "interface": "Gi0/0/1.100"})
    lab.replace(old, new)
    stacked = circuit(
        "Stacked",
        {"item_hid": first["hid"], "interface": "Gi1/0/1"},
        {"item_hid": second["hid"], "interface": "Gi2/0/1"},
    )
    paired = circuit("Paired", {"group_hid": pair["hid"], "interface": "Gi0/0/1"})

    # The connection is handed on whole, the port as it was typed.
    [on] = lab.now(new)["circuits"]
    assert (on["hid"], on["interface"]) == (replaced["hid"], "Gi0/0/1.100")
    sides = {one["id"]: one["a"] for one in lab.bundle(None)["circuits"]}
    assert (sides[replaced["hid"]]["device_id"], sides[replaced["hid"]]["interface"]) == (
        new["hid"],
        "Gi0/0/1.100",
    )
    # Two units of one stack are one device, and are sent once.
    assert sides[stacked["hid"]]["device_id"] == stack["hid"]
    assert not sides[stacked["hid"]].get("other_devices")
    # A pair that is not one device is sent as its members, and the port typed for the
    # pair is neither's.
    side = sides[paired["hid"]]
    others = side.get("other_devices") or []
    assert {side["device_id"], *(one["device_id"] for one in others)} == {
        active["hid"],
        standby["hid"],
    }
    assert [one.get("interface") for one in (side, *others)] == [None, None]


def test_a_carriers_portal_links_each_id_that_carrier_gives_the_circuit(lab: Lab) -> None:
    places = lab.make.layout()
    telecom, exchange = lab.make.vendor("Example Telecom"), lab.make.vendor("Example Exchange")
    portal = "https://carrier.example/circuits/{carrier_circuit_id}"
    for name, vendor in (("Telecom Portal", telecom), ("Exchange Portal", exchange)):
        lab.system(
            name, "linked", vendor_hid=vendor["hid"], shows_on=["circuits"], link_template=portal
        )

    def circuit(name: str, given: str) -> dict[str, Any]:
        return lab.make.post(
            "/circuits",
            {
                "name": name,
                "a_location_hid": places["room"]["hid"],
                "z_note": "carrier network",
                "carrier_hid": telecom["hid"],
                "carrier_circuit_id": given,
            },
        )

    one, other = circuit("Site-2 internet", "EXT-1"), circuit("Site-2 voice", "EXT-2")

    def segment(body: dict[str, Any]) -> dict[str, Any]:
        return lab.make.post(f"/circuits/{one['hid']}/carriers", body)

    last_mile = {"vendor_hid": exchange["hid"], "role": "last_mile"}
    segment({**last_mile, "side": "z", "carrier_circuit_id": "LEC-2"})
    # One of the primary carrier, which is not named, with the circuit's own ID.
    own = segment({"role": "transit", "carrier_circuit_id": "EXT-1"})
    assert own["vendor_hid"] == telecom["hid"]
    # The ID that carrier gives another circuit is that circuit's.
    body = {"role": "other", "carrier_circuit_id": "EXT-2"}
    assert "carrier_circuit_id" in lab.refused(f"/circuits/{one['hid']}/carriers", body)

    def links(circuit: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
        found = lab.make.get(f"/circuits/{circuit['hid']}/systems")["items"]
        return {one["system"]["name"]: one["links"] for one in found}

    assert links(one)["Exchange Portal"] == [
        {"url": "https://carrier.example/circuits/LEC-2", "label": "Last mile, Z side"}
    ]
    assert links(one)["Telecom Portal"][0] == {
        "url": "https://carrier.example/circuits/EXT-1",
        "label": None,
    }
    assert links(other) == {
        "Telecom Portal": [{"url": "https://carrier.example/circuits/EXT-2", "label": None}]
    }


def test_a_row_finds_a_switch_by_an_alias_and_a_spares_part_number_is_one_too(lab: Lab) -> None:
    now = lab.make.get(f"/catalog-entries/{lab.entry['hid']}")
    lab.make.patch(
        f"/catalog-entries/{now['hid']}",
        {"row_version": now["row_version"], "pid_aliases": ["C9300-48P-A"]},
    )
    switch = lab.switches(1)[0]
    done = lab.report(
        "items",
        {
            "vendor": "Cisco",
            "pid": "c9300-48p-a",
            "serial_number": switch["serial_number"],
            "external_id": "node-1",
            "observed_pid": "C9300-48P-A",
            "observed_vendor": "cisco",
            "observed_serial_number": switch["serial_number"],
        },
    )
    assert outcomes(done) == [("update", switch["hid"])]
    seen = lab.now(switch)
    assert (seen["catalog"]["pid"], seen["hardware_differs"]) == ("C9300-48P", False)
    lab.make.post("/purchase-requests", {"reference": "RITM0012345"})
    lab.files.load("purchase_lines", "request,part_number,quantity\nRITM0012345,C9300-48P-A=,2\n")
    [line] = lab.make.get("/purchase-lines")["items"]
    assert line["catalog_entry_hid"] == lab.entry["hid"]
    # A filter on a PID compares the PID alone.
    assert lab.make.get("/items", filter="catalog.pid:eq:C9300-48P-A")["total"] == 0
    assert lab.make.get("/catalog-entries", limit=1)["total"] == 1


# --- all of it, exported and loaded into an empty inventory --------------------------


def _all_of_it(lab: Lab) -> dict[str, dict[str, Any]]:
    """Enter every kind of record and value that 0.9.20 adds. Return what to look at."""
    make = lab.make
    places = make.layout()
    site = places["site"]
    make.patch(
        f"/sites/{site['hid']}",
        {"row_version": site["row_version"], "code": "S2", "time_zone": "America/Chicago"},
    )
    vendor = make.get(f"/vendors/{lab.vendor['hid']}")
    make.patch(
        f"/vendors/{vendor['hid']}", {"row_version": vendor["row_version"], "enterprise_number": 9}
    )
    make.patch(
        f"/catalog-entries/{lab.entry['hid']}",
        {
            "row_version": lab.entry["row_version"],
            "pid_aliases": ["C9300-48P-A", "C9300-48P-E"],
            "sys_object_ids": ["1.3.6.1.4.1.9.1.99001"],
        },
    )
    telecom, exchange = make.vendor("Example Telecom"), make.vendor("Example Local Exchange")
    building = lab.system(
        "Building Desk",
        "linked",
        shows_on=["sites", "vendors", "circuits"],
        link_template="https://building.example/detail/{external_id}",
    )
    lab.system("Carrier Portal", "linked", vendor_hid=telecom["hid"], shows_on=["circuits"])
    lab.system("Example Wiki", "general", url="https://wiki.example.net")
    # What an Admin changed from what its kind gave it.
    vault = lab.system("Config Vault", kind="config_backup")
    lab.admin.patch(
        f"/external-systems/{vault['hid']}",
        {"row_version": vault["row_version"], "identifies": "hardware"},
    )

    # A switch replaced twice, three registrations with one ID; one made into a stack; and
    # a registration of each other status.
    first, second, third, stacked, waits, lost = lab.switches(6)
    lab.register(first, "node-1", confirmed_at=at(9))
    lab.replace(first, second)
    lab.replace(second, third)
    lab.register(stacked, "node-2")
    stack = lab.make_stack(stacked, "site2-sw-stack1")
    lab.register(waits, status="pending")
    lab.register(lost, "node-3", status="not_reported")
    lab.register(third, "serial-3", vault)
    lab.change(
        third,
        observed_vendor="Cisco",
        observed_pid="C9300-48P-A",
        observed_serial_number="FCW0000X777",
        hardware_observed_at=at(2),
    )
    lab.change(
        stack,
        observed_members=_units(stacked["serial_number"], "FCW0000X888"),
        members_observed_at=at(2),
    )

    circuit = make.post(
        "/circuits",
        {
            "name": "Site-2 internet",
            "enterprise_circuit_id": "EC-0101",
            "a_location_hid": places["room"]["hid"],
            "z_note": "carrier network",
            "carrier_hid": telecom["hid"],
            "carrier_circuit_id": "EXT/10001/000/EXTL",
        },
    )
    for side, given in (("a", "LEC-778-0001"), ("a", "LEC-778-0002"), ("z", None)):
        make.post(
            f"/circuits/{circuit['hid']}/carriers",
            {
                "vendor_hid": exchange["hid"],
                "role": "last_mile",
                "side": side,
                "carrier_circuit_id": given,
            },
        )
    make.post(
        f"/circuits/{circuit['hid']}/devices",
        {"devices": [{"item_hid": third["hid"], "side": "a", "interface": " gi 0/0/1"}]},
    )
    for kind, record, given in (
        ("site", site, "B 42/7"),
        ("vendor", telecom, "V;1"),
        ("circuit", circuit, "=C1"),
    ):
        make.post(
            "/external-ids",
            {
                "system_hid": building["hid"],
                "record_type": kind,
                "record_hid": record["hid"],
                "external_id": given,
            },
        )
    return {"third": third, "stack": stack, "circuit": circuit, "site": site}


@pytest.mark.parametrize("format_", ["csv", "json"])
def test_all_of_it_is_exported_and_loaded_into_an_empty_inventory_as_it_was(
    lab: Lab, client: TestClient, admin: dict[str, str], format_: str
) -> None:
    it = _all_of_it(lab)

    def seen() -> dict[str, Any]:
        """What a person and the monitor see of it, without the days it was entered."""
        third, stack, site = lab.now(it["third"]), lab.now(it["stack"]), it["site"]
        circuit = lab.make.get(f"/circuits/{it['circuit']['hid']}")
        bundle = lab.bundle()
        assert len(lab.bundle(None)["devices"]) == 4
        return {
            "registrations": {
                one["hid"]: (one["system"]["name"], one["status"], one["external_id"])
                for one in lab.make.get("/registrations", limit=100)["items"]
            },
            "hardware": (third["observed_serial_number"], third["hardware_differs"]),
            "members": stack["observed_members"],
            "differ": stack["members_differ"],
            "made of": stack["made_of_item_hid"],
            "segments": [
                (one["vendor"], one["role"], one["side"], one["carrier_circuit_id"])
                for one in circuit["carriers"]
            ],
            "ports": [(one["name"], one["interface"]) for one in circuit["devices"]],
            "links": lab.make.get(f"/sites/{site['hid']}/systems")["items"],
            "zone": lab.make.get(f"/sites/{site['hid']}")["effective"]["time_zone"],
            "devices": {
                hid: (one.get("replaces"), one["registrations"])
                for hid, one in devices(bundle).items()
            },
            "replaced": {hid: what for hid, what in ended(bundle).items() if what[0] == "replaced"},
        }

    before = seen()
    assert len(before["registrations"]) == 8
    assert len(before["segments"]) == 3
    assert len(before["replaced"]) == 3
    first = _zip(client, admin, format_)
    _emptied(client)
    # An Admin loads it: what a system identifies was changed, which is an Admin's to say.
    files = Files(client, admin)
    for name in LOAD_ORDER:
        content = first.read(examples.file_name(name, format_)).decode("utf-8")
        preview = files.preview(name, json.loads(content) if format_ == "json" else content)
        assert preview["job"]["rejected"] == 0, (name, preview["rows"])
        made = "unchanged" if name in LISTS else "created"
        assert preview["job"][made] == preview["job"]["row_count"], (name, preview["rows"])
        assert files.apply(preview)["status"] == "applied", name

    again = _zip(client, admin, format_)
    for name in LOAD_ORDER:
        assert _rows(again, name, format_) == _rows(first, name, format_), name
    assert seen() == before
    # And loaded back once more, it changes nothing.
    for name in LOAD_ORDER:
        content = again.read(examples.file_name(name, format_)).decode("utf-8")
        job = files.preview(name, json.loads(content) if format_ == "json" else content)["job"]
        assert job["unchanged"] == job["row_count"], name


# --- who may, and what the trail holds -----------------------------------------------


def _world(lab: Lab) -> dict[str, dict[str, Any]]:
    """One of each record that a new write changes."""
    make = lab.make
    places = make.layout()
    wiki = lab.system("Example Wiki", "general")
    desk = lab.system("Building Desk", "linked", shows_on=["sites", "locations"])
    switch, waits, unit = lab.switches(3)
    stack = make.stack("site2-sw-stack1", [unit])
    circuit = make.post(
        "/circuits",
        {"name": "Site-2 internet", "a_location_hid": places["room"]["hid"], "z_note": "carrier"},
    )
    exchange = make.vendor("Example Local Exchange")
    segment = make.post(
        f"/circuits/{circuit['hid']}/carriers",
        {"vendor_hid": exchange["hid"], "role": "last_mile", "side": "a"},
    )
    ends = {"devices": [{"item_hid": switch["hid"], "side": "a"}]}
    ports: Any = make.post(f"/circuits/{circuit['hid']}/devices", ends)
    given = {
        "system_hid": desk["hid"],
        "record_type": "site",
        "record_hid": places["site"]["hid"],
        "external_id": "B-1",
    }
    return {
        **places,
        "wiki": wiki,
        "desk": desk,
        "switch": lab.now(switch),
        "stack": lab.now(stack),
        "circuit": circuit,
        "exchange": exchange,
        "segment": segment,
        "port": ports[0],
        "monitor": lab.monitor,
        "vendor": make.get(f"/vendors/{lab.vendor['hid']}"),
        "entry": make.get(f"/catalog-entries/{lab.entry['hid']}"),
        "site": make.get(f"/sites/{places['site']['hid']}"),
        "given": make.post("/external-ids", given),
        "waiting": lab.register(waits, status="pending"),
    }


# Each new write: the method, the path, the body, and the field its event holds. In a path
# and in a body, a name in braces stands for the HID of that record.
WRITES: dict[str, tuple[str, str, dict[str, Any], str]] = {
    "a system is made": (
        "POST",
        "/external-systems",
        {"name": "Example Portal", "integration": "linked", "shows_on": ["sites"]},
        "integration",
    ),
    "a system is linked": (
        "PATCH",
        "/external-systems/{wiki}",
        {"integration": "linked", "shows_on": ["vendors"]},
        "integration",
    ),
    "an ID is entered": (
        "POST",
        "/external-ids",
        {
            "system_hid": "{desk}",
            "record_type": "location",
            "record_hid": "{building}",
            "external_id": "B-2",
        },
        "external_id",
    ),
    "an ID is changed": ("PATCH", "/external-ids/{given}", {"external_id": "B-3"}, "external_id"),
    "an ID is removed": ("DELETE", "/external-ids/{given}", {}, "external_id"),
    "a box is ticked": (
        "POST",
        "/registrations",
        {"system_hid": "{monitor}", "item_hid": "{switch}", "status": "pending"},
        "status",
    ),
    "a box is cleared": ("PATCH", "/registrations/{waiting}", {"status": "removed"}, "status"),
    "a segment is added": (
        "POST",
        "/circuits/{circuit}/carriers",
        {"vendor_hid": "{exchange}", "role": "transit", "side": "z"},
        "side",
    ),
    "a segment is moved": (
        "PATCH",
        "/circuits/{circuit}/carriers/{segment}",
        {"side": "z"},
        "side",
    ),
    "a port is named": (
        "PATCH",
        "/circuits/{circuit}/devices/{port}",
        {"interface": "Gi0/0/1"},
        "interface",
    ),
    "a vendor's number": (
        "PATCH",
        "/vendors/{vendor}",
        {"enterprise_number": 9},
        "enterprise_number",
    ),
    "a model's spellings": (
        "PATCH",
        "/catalog-entries/{entry}",
        {"pid_aliases": ["C9300-48P-A"]},
        "pid_aliases",
    ),
    "a model's identifiers": (
        "PATCH",
        "/catalog-entries/{entry}",
        {"sys_object_ids": ["1.3.6.1.4.1.9.1.99001"]},
        "sys_object_ids",
    ),
    "a site's zone": ("PATCH", "/sites/{site}", {"time_zone": "America/Chicago"}, "time_zone"),
    "what is seen of an item": (
        "PATCH",
        "/items/{switch}",
        {"observed_serial_number": "FCW0000X777", "hardware_observed_at": "2026-11-02T15:00:00Z"},
        "observed_serial_number",
    ),
    "what is seen of a stack": (
        "PATCH",
        "/device-groups/{stack}",
        {"observed_members": _units("FCW0000X888"), "members_observed_at": "2026-11-02T15:00:00Z"},
        "observed_members",
    ),
}


@pytest.mark.parametrize("what", WRITES)
def test_a_new_write_is_refused_to_view_only_taken_from_inventory_and_audited(
    lab: Lab, viewer: dict[str, str], what: str
) -> None:
    method, path, body, field = WRITES[what]
    world = _world(lab)
    hids = {name: record["hid"] for name, record in world.items()}
    # The record that a change is of is the last that its path names.
    changed = path.rsplit("{", 1)[-1].rstrip("}")
    path = path.format(**hids)
    body = {
        name: value.format(**hids) if isinstance(value, str) else value
        for name, value in body.items()
    }
    if method == "PATCH":
        body["row_version"] = world[changed]["row_version"]

    def ask(headers: dict[str, str]) -> Any:
        sent = None if method == "DELETE" else body
        return lab.client.request(method, API + path, json=sent, headers=headers)

    events = lab.events()
    assert ask(viewer).status_code == 403
    assert lab.events() == events
    done = ask(lab.make.headers)
    assert done.is_success, done.text
    hid = done.json()["hid"] if method == "POST" else path.rsplit("/", 1)[1]
    written = [one for one in lab.written_since(events) if one["record_hid"] == hid]
    assert len(written) == 1, written
    assert written[0]["actor_name"] == "ivy"
    assert field in {entry["field"] for entry in written[0]["changes"]}


def test_the_writes_of_many_are_refused_to_view_only_and_audited_one_by_one(
    lab: Lab, viewer: dict[str, str]
) -> None:
    old, new, unit = lab.switches(3)
    stack = lab.make.stack("site2-sw-stack1", [unit])
    lab.register(old, "node-1")
    with_monitor = [lab.monitor["hid"]]
    asked: dict[str, dict[str, Any]] = {
        "/items/bulk-update": {"hids": [old["hid"]], "unregister_from": with_monitor},
        "/device-groups/registrations": {
            "groups": [{"hid": stack["hid"]}],
            "register_with": with_monitor,
        },
        f"/items/{old['hid']}/replace": {
            "row_version": old["row_version"],
            "reason": "rma",
            "new_item_hid": new["hid"],
        },
        "/imports/preview?entity=items&mode=update&system=NetWatch": {
            "schema": "hirdir/1",
            "entity": "items",
            "mode": "update",
            "records": [{"external_id": "node-1", "observed_status": "online"}],
        },
    }
    events = lab.events()
    for path, body in asked.items():
        answer = lab.client.post(API + path, json=body, headers=viewer)
        assert answer.status_code == 403, (path, answer.text)
    assert lab.events() == events
    assert (lab.held(old), lab.held(stack)) == (("registered", "node-1"), None)

    def changed(action: Callable[[], Any]) -> list[tuple[str, str]]:
        """What an action writes of registrations: the action and the status given."""
        before = lab.events()
        action()
        return sorted(
            (one["action"], entry["new"])
            for one in lab.written_since(before)
            if one["record_type"] == "registration"
            for entry in one["changes"]
            if entry["field"] == "status"
        )

    many = asked["/device-groups/registrations"]
    assert changed(lambda: lab.make.post("/device-groups/registrations", many, 200)) == [
        ("create", "pending")
    ]
    assert changed(lambda: lab.replace(old, new)) == [
        ("create", "registered"),
        ("update", "removed"),
    ]
    preview = lab.make.post(
        "/items/bulk-update", {"hids": [new["hid"]], "unregister_from": with_monitor}
    )
    path = f"/items/bulk-update/{preview['job']['hid']}/apply"
    assert changed(lambda: lab.make.apply(path)) == [("update", "removed")]
    assert lab.held(new) == ("removed", "node-1")


def test_what_a_system_identifies_is_an_admins_to_change_by_every_door(lab: Lab) -> None:
    path = f"/external-systems/{lab.monitor['hid']}"
    body = {"row_version": lab.monitor["row_version"], "identifies": "hardware"}
    lab.make.patch(path, body, 403)
    # Nor when a system is made, where its kind gives another.
    made = {"name": "Config Vault", "kind": "config_backup", "integration": "registered"}
    lab.make.post("/external-systems", {**made, "identifies": "hardware"}, 403)
    # Nor by a file.
    preview = lab.files.preview("external_systems", "name,identifies\nNetWatch,hardware\n")
    assert [row["outcome"] for row in preview["rows"]] == ["rejected"]
    assert "identifies" in preview["rows"][0]["reasons"][0]["message"]
    assert lab.make.get(path)["identifies"] == "node"

    events = lab.events()
    assert lab.admin.patch(path, body)["identifies"] == "hardware"
    [event] = lab.written_since(events)
    assert (event["actor_name"], event["changes"]) == (
        "ada",
        [{"field": "identifies", "old": "node", "new": "hardware"}],
    )
    # Anything else of the system is Inventory's still, the kind too, which moves it not.
    now = lab.make.get(path)
    after = lab.make.patch(path, {"row_version": now["row_version"], "kind": "discovery"})
    assert (after["kind"], after["identifies"]) == ("discovery", "hardware")


def test_a_bundle_is_read_as_view_only_and_leaves_no_event(
    lab: Lab, viewer: dict[str, str], client: TestClient
) -> None:
    switch = lab.switches(1)[0]
    lab.register(switch, "node-1")
    events = lab.events()
    for path in ("/exports/netops", "/exports/netops/left-out"):
        for params in ({}, {"audience": "netwatch"}):
            assert client.get(API + path, params=params).status_code == 401
            answer = client.get(API + path, params=params, headers=viewer)
            assert answer.status_code == 200, answer.text
    assert lab.events() == events
