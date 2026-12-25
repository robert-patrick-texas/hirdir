"""Scenarios S66 to S75, S78 and S79 of docs/build-plan.md, against a real server process: what
hirdir and the tools beside it tell each other. The three levels of an external system and the
box on a record, what a tool reports and what a registration follows through a replacement
and into a stack, the hardware that is seen, how a model is recognized, the segments of a
circuit and the port it lands on, the bundle that another tool reads, held to the shared
format by that format's own checker, the upgrade of an inventory of 0.9.19, whose the
identifier of a record that was deleted is now, the list of what a system does not
report, how a device is watched beside the state that people set in the monitor, and the
catalog that every bundle holds."""

import csv
import io
import json
import re
import subprocess
import sys
import zipfile
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from sqlalchemy import Connection, text

from hirdir.db import migrate
from hirdir.db.engine import make_engine
from hirdir.ids import new_hid
from tests.acceptance.conftest import ADMIN, Server, configured, started
from tests.acceptance.test_circuit_scenarios import Desk as Circuits
from tests.acceptance.test_file_scenarios import ROOT, _cli
from tests.acceptance.test_file_scenarios import Desk as Files
from tests.acceptance.test_item_scenarios import IVY

VIC = ("vic", "acceptance-viewer")
# The checker of the format the projects share, as hirdir keeps its copy (P-352).
CHECKER = ROOT / "contract" / "netops" / "tools" / "contract.py"
MONITOR = "NetWatch"


def at(hours_ago: float) -> str:
    """A moment so many hours ago, as a tool writes one: in UTC, with `Z`."""
    moment = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=hours_ago)
    return moment.isoformat().replace("+00:00", "Z")


def table(*rows: Iterable[Any]) -> str:
    """The text of a CSV file, of its header row and its rows."""
    out = io.StringIO()
    csv.writer(out, lineterminator="\n").writerows(rows)
    return out.getvalue()


class Desk(Circuits):
    """A signed-in person who works with external systems, and sends what a tool reports."""

    def system(self, name: str, integration: str, **more: Any) -> dict[str, Any]:
        return self.post("/external-systems", {"name": name, "integration": integration, **more})

    def monitor(self) -> dict[str, Any]:
        return self.system(MONITOR, "registered", kind="monitoring")

    def systems_of(self, kind: str, record: dict[str, Any]) -> dict[str, dict[str, Any]]:
        """What the page of a record is told of the external systems, by the name of each."""
        found = self.get(f"/{kind}/{record['hid']}/systems")["items"]
        return {one["system"]["name"]: one for one in found}

    def registered(self, system: dict[str, Any], **fields: Any) -> dict[str, Any]:
        return self.post("/registrations", {"system_hid": system["hid"], **fields})

    def refused(self, path: str, body: dict[str, Any], method: str = "POST") -> dict[str, str]:
        """Send a change that is refused for what it says, and return why by its fields.
        The decisions say what is refused and at which field, and leave open whether it is
        a conflict or a value that is not taken."""
        response = self.client.request(method, path, json=body)
        assert response.status_code in (409, 422), response.text
        return {one["field"]: one["message"] for one in response.json()["errors"]}

    def registrations(self, kind: str, record: dict[str, Any]) -> list[tuple[str, str | None]]:
        """The status and the ID of each registration a record has."""
        found = self.get(f"/{kind}/{record['hid']}")["registrations"]
        return [(one["status"], one["external_id"]) for one in found]

    def registration(self, kind: str, record: dict[str, Any]) -> dict[str, Any]:
        """The one registration a record has, whole."""
        [shown] = self.get(f"/{kind}/{record['hid']}")["registrations"]
        return self.get(f"/registrations/{shown['hid']}")

    def stack(self, name: str, hostname: str, members: list[dict[str, Any]]) -> dict[str, Any]:
        listed = [
            {
                "item_hid": member["hid"],
                "role": "master" if place == 1 else "member",
                "position": place,
            }
            for place, member in enumerate(members, start=1)
        ]
        body = {"type": "stack", "name": name, "hostname": hostname, "members": listed}
        return self.post("/device-groups", body)

    def members(self, group: dict[str, Any]) -> list[dict[str, Any]]:
        return self.get(f"/device-groups/{group['hid']}/members")["items"]

    def preview(self, entity: str, content: str, **params: Any) -> dict[str, Any]:
        """Preview a file of a few rows, which the request answers itself."""
        response = self.client.post(
            "/imports/preview",
            params={"entity": entity, **params},
            content=content,
            headers={"Content-Type": "text/csv"},
        )
        assert response.status_code == 201, response.text
        return response.json()

    def apply(self, preview: dict[str, Any]) -> dict[str, Any]:
        job = Files(self.client).apply(preview)
        assert job["status"] == "applied", job
        return job

    def reports(self, entity: str, content: str) -> dict[str, Any]:
        """Preview a file that is everything the monitor reports of one kind, in the mode
        that changes only what is there."""
        return self.preview(entity, content, mode="update", system=MONITOR, complete="true")

    def bundle(self, **params: Any) -> dict[str, Any]:
        return self.get("/exports/netops", **params)


def counts(job: dict[str, Any]) -> tuple[int, int, int, int, int]:
    """Created, updated, unchanged, rejected and unmatched."""
    return (
        job["created"],
        job["updated"],
        job["unchanged"],
        job["rejected"],
        job["unmatched"],
    )


def _signed_in(server: Server, who: tuple[str, str], role: str) -> Desk:
    made = server.sign_in(*ADMIN).post(
        "/users", json={"username": who[0], "access_code": who[1], "role": role}
    )
    assert made.status_code == 201, made.text
    return Desk(server.sign_in(*who))


@pytest.fixture
def admin(server: Server) -> Desk:
    return Desk(server.sign_in(*ADMIN))


@pytest.fixture
def desk(server: Server) -> Desk:
    """The scenarios are worked by a user with the Inventory role, where no Admin is named."""
    return _signed_in(server, IVY, "inventory")


def held_to_the_contract(bundle: dict[str, Any], path: Path) -> None:
    """Run the shared format's own checker on a bundle, in its strict mode."""
    path.write_text(json.dumps(bundle), encoding="utf-8")
    result = subprocess.run(  # noqa: S603 - the copy of the checker this repository holds
        [sys.executable, str(CHECKER), "validate", "--strict", str(path)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_s66_a_system_shows_by_its_level_and_the_box_is_ticked_where_it_works(
    admin: Desk, desk: Desk
) -> None:
    places = desk.layout()
    telecom, partner = desk.vendor("Example Telecom"), desk.vendor("Northwind Fiber")
    admin.system("Example Wiki", "general", url="https://wiki.example.net")
    building_desk = admin.system(
        "Building Desk",
        "linked",
        shows_on=["sites", "locations"],
        link_template="https://building.example/detail/{external_id}",
    )
    admin.system(
        "Carrier Portal",
        "linked",
        vendor_hid=telecom["hid"],
        shows_on=["circuits"],
        link_template="https://carrier.example/portal/circuits/{carrier_circuit_id}",
    )
    monitor = admin.monitor()
    assert (monitor["integration"], monitor["short_name"], monitor["identifies"]) == (
        "registered",
        "netwatch",
        "node",
    )
    assert {"items", "device_groups"} <= set(monitor["shows_on"])

    # The site is given its ID in the building system, and has its link, with the ID
    # written for an address. The room in it has none: the ID stays on the site.
    desk.post(
        "/external-ids",
        {
            "system_hid": building_desk["hid"],
            "record_type": "site",
            "record_hid": places["site"]["hid"],
            "external_id": "B 42/7",
        },
    )
    shown = desk.systems_of("sites", places["site"])
    assert list(shown) == ["Building Desk"]
    assert shown["Building Desk"]["external_id"]["external_id"] == "B 42/7"
    assert shown["Building Desk"]["links"] == [
        {"url": "https://building.example/detail/B%2042%2F7", "label": None}
    ]
    assert desk.systems_of("locations", places["room"])["Building Desk"]["links"] == []

    # The portal shows on that carrier's circuits alone.
    circuits = {
        name: desk.circuit(
            name,
            a_location_hid=places["room"]["hid"],
            z_note="carrier network",
            carrier_hid=carrier["hid"],
            carrier_circuit_id=given,
        )
        for name, carrier, given in (
            ("Site-2 internet", telecom, "EXT/12345/000/EXTL"),
            ("Site-2 dark fiber", partner, "NF-0103"),
        )
    }
    portal = desk.systems_of("circuits", circuits["Site-2 internet"])
    assert list(portal) == ["Carrier Portal"]
    assert [link["url"] for link in portal["Carrier Portal"]["links"]] == [
        "https://carrier.example/portal/circuits/EXT%2F12345%2F000%2FEXTL"
    ]
    assert desk.systems_of("circuits", circuits["Site-2 dark fiber"]) == {}

    # A switch, a power supply in it, and a stack.
    switch = desk.switch("FCW0000X001", places["room"], hostname="site2-sw-01")
    supply = desk.post(
        "/items",
        {
            "catalog_entry_hid": desk.entry("PWR-C1-715WAC-P", type="power-supply")["hid"],
            "serial_number": "LIT0000X001",
            "parent_item_hid": switch["hid"],
            "position": "PS-A",
        },
    )
    member, other = (desk.switch(f"FCW0000X01{number}", None) for number in (1, 2))
    stack = desk.stack("Site-2 access", "site2-sw-stack1", [member, other])
    for kind, record in (("items", switch), ("device-groups", stack)):
        box = desk.systems_of(kind, record)[MONITOR]
        assert (box["box"], box["no_box"], box["registration"]) == (True, None, None), kind
    # The power supply and a member of the stack have no box, and say why.
    without = desk.systems_of("items", supply)[MONITOR]
    assert (without["box"], without["no_box"]["reason"]) == (False, "minor_item")
    assert without["no_box"]["message"]
    without = desk.systems_of("items", member)[MONITOR]
    assert (without["box"], without["no_box"]["reason"]) == (False, "member")
    assert without["no_box"]["group"] == {
        "hid": stack["hid"],
        "name": "Site-2 access",
        "type": "stack",
    }
    ticked = {"system_hid": monitor["hid"], "item_hid": member["hid"], "status": "pending"}
    assert "item_hid" in desk.refused("/registrations", ticked)

    # The box is ticked on the switch and on the stack: each waits for the monitor.
    desk.registered(monitor, item_hid=switch["hid"], status="pending")
    desk.registered(monitor, group_hid=stack["hid"], status="pending")
    for kind, record in (("items", switch), ("device-groups", stack)):
        box = desk.systems_of(kind, record)[MONITOR]
        assert (box["box"], box["registration"]["status"]) == (True, "pending"), kind

    # The wiki shows on no record of any kind, and nothing is registered with it.
    network = desk.post("/circuit-groups", {"name": "Wide area network"})
    for kind, record in (
        ("items", switch),
        ("device-groups", stack),
        ("regions", places["central"]),
        ("sites", places["site"]),
        ("locations", places["room"]),
        ("circuits", circuits["Site-2 internet"]),
        ("circuit-groups", network),
        ("vendors", telecom),
    ):
        assert "Example Wiki" not in desk.systems_of(kind, record), kind
    wiki = desk.get("/external-systems", filter="name:eq:Example Wiki")["items"][0]
    why = desk.refused("/registrations", {"system_hid": wiki["hid"], "item_hid": switch["hid"]})
    assert "integration" in why["system_hid"]
    assert desk.registrations("items", switch) == [("pending", None)]
    # And the monitor is not made general while the two are registered with it.
    lowered = {"row_version": monitor["row_version"], "integration": "general"}
    assert "integration" in admin.refused(
        f"/external-systems/{monitor['hid']}", lowered, method="PATCH"
    )
    assert admin.get(f"/external-systems/{monitor['hid']}")["integration"] == "registered"


def test_s67_what_the_monitor_reports_confirms_and_never_ticks_a_cleared_box(
    admin: Desk, desk: Desk
) -> None:
    monitor = admin.monitor()
    switch = desk.switch("FCW0000X001", None, hostname="site2-sw-01")
    gone = desk.switch("FCW0000X009", None, hostname="site2-sw-09")
    stack = desk.stack(
        "Site-2 access",
        "site2-sw-stack1",
        [desk.switch(f"FCW0000X01{number}", None) for number in (1, 2)],
    )
    desk.registered(monitor, item_hid=switch["hid"], status="pending")
    desk.registered(monitor, group_hid=stack["hid"], status="pending")
    # One the monitor had, and reports no more: what is not matched holds nothing back.
    desk.registered(monitor, item_hid=gone["hid"], external_id="node-9")
    held = desk.get("/items", limit=1)["total"]

    head = ("external_id", "hostname", "observed_status", "observed_at")

    def both(status: str, moment: str) -> tuple[str, str]:
        """The file of items, which names a host that hirdir does not have, and the file
        of device groups."""
        return (
            table(
                head,
                ("node-1", "site2-sw-01", status, moment),
                ("node-7", "site2-sw-unknown", "online", moment),
            ),
            table(head, ("node-2", "site2-sw-stack1", status, moment)),
        )

    first, second, third = at(3), at(2), at(1)
    items, groups = both("online", first)
    preview = desk.reports("items", items)
    assert counts(preview["job"]) == (0, 1, 0, 0, 1)
    found, unknown = preview["rows"]
    assert (found["outcome"], found["record_hid"]) == ("update", switch["hid"])
    assert (unknown["outcome"], unknown["record_hid"]) == ("unmatched", None)
    [named] = preview["job"]["unmatched_first"]
    assert named["row"] == unknown["row"]
    assert "site2-sw-unknown" in named["key"]
    job = desk.apply(preview)
    assert (job["unmatched"], job["rejected"], job["not_reported"], job["not_reported_held"]) == (
        1,
        0,
        1,
        None,
    )
    assert [one["key"] for one in job["unmatched_first"]] == [named["key"]]
    preview = desk.reports("device_groups", groups)
    assert counts(preview["job"]) == (0, 1, 0, 0, 0)
    assert preview["rows"][0]["record_hid"] == stack["hid"]
    desk.apply(preview)

    # Both are registered and confirmed, under the monitor's own IDs, and nothing is made.
    records = (("items", switch, "node-1"), ("device-groups", stack, "node-2"))
    for kind, record, given in records:
        registration = desk.registration(kind, record)
        assert (registration["status"], registration["external_id"]) == ("registered", given)
        assert registration["confirmed_at"] is not None
        seen = desk.get(f"/{kind}/{record['hid']}")
        assert (seen["observed_status"], seen["observed_at"]) == ("online", first)
    assert desk.registrations("items", gone) == [("not_reported", "node-9")]
    assert desk.get("/items", limit=1)["total"] == held

    # An hour later, with later moments alone: no version moves, and the only events are
    # the imports' own. The moments are the later ones.
    def versions() -> list[int]:
        return [
            one["row_version"]
            for kind, record, _ in records
            for one in (desk.get(f"/{kind}/{record['hid']}"), desk.registration(kind, record))
        ]

    before = versions()
    events = desk.get("/audit-events", limit=1)["total"]
    items, groups = both("online", second)
    preview = desk.reports("items", items)
    assert counts(preview["job"]) == (0, 0, 1, 0, 1)
    job = desk.apply(preview)
    preview = desk.reports("device_groups", groups)
    assert counts(preview["job"]) == (0, 0, 1, 0, 0)
    desk.apply(preview)
    assert versions() == before
    since = desk.get("/audit-events", limit=200)
    written = since["items"][: since["total"] - events]
    assert {event["record_type"] for event in written} == {"import_job"}
    [applied] = desk.get(
        "/audit-events", record_type="import_job", record_hid=job["hid"], action="apply"
    )["items"]
    assert {"field": "confirmed", "old": None, "new": 1} in applied["changes"]
    for kind, record, _ in records:
        assert desk.get(f"/{kind}/{record['hid']}")["observed_at"] == second, kind

    # The switch's box is cleared, and the files are sent once more.
    registration = desk.registration("items", switch)
    desk.patch(
        f"/registrations/{registration['hid']}",
        {"row_version": registration["row_version"], "status": "removed"},
    )
    items, groups = both("degraded", third)
    preview = desk.reports("items", items)
    row = preview["rows"][0]
    assert (row["outcome"], row["record_hid"]) == ("update", switch["hid"])
    # The row says that the box was cleared.
    assert any("removed" in note or "box" in note for note in row["notes"]), row["notes"]
    desk.apply(preview)
    desk.apply(desk.reports("device_groups", groups))
    assert desk.registrations("items", switch) == [("removed", "node-1")]
    assert desk.registrations("device-groups", stack) == [("registered", "node-2")]
    # What was seen of the switch is kept all the same.
    seen = desk.get(f"/items/{switch['hid']}")
    assert (seen["observed_status"], seen["observed_at"]) == ("degraded", third)


def test_s68_a_registration_follows_the_node_to_new_hardware_and_into_a_stack(
    admin: Desk, desk: Desk, tmp_path: Path
) -> None:
    monitor = admin.monitor()
    old = desk.switch("FCW0000X001", None, hostname="site2-sw-01", name="site2-sw-01")
    desk.registered(monitor, item_hid=old["hid"], external_id="node-1", confirmed_at=at(5))

    made = desk.post(
        f"/items/{old['hid']}/replace",
        {
            "row_version": old["row_version"],
            "reason": "rma",
            "new_item": {
                "catalog_entry_hid": old["catalog_entry_hid"],
                "serial_number": "FCW0000X002",
                "name": "site2-sw-01-new",
            },
        },
    )
    new = made["new_item"]
    # The new switch has it under the same ID, and the monitor has not confirmed it yet.
    registration = desk.registration("items", new)
    assert (registration["status"], registration["external_id"], registration["confirmed_at"]) == (
        "registered",
        "node-1",
        None,
    )
    assert desk.registrations("items", old) == [("removed", "node-1")]

    # The monitor's next file names its ID alone, and finds the new switch.
    before = desk.get(f"/items/{old['hid']}")
    preview = desk.reports(
        "items",
        table(("external_id", "observed_status", "observed_at"), ("node-1", "online", at(1))),
    )
    assert [row["record_hid"] for row in preview["rows"]] == [new["hid"]]
    desk.apply(preview)
    assert desk.registration("items", new)["confirmed_at"] is not None
    assert desk.get(f"/items/{new['hid']}")["observed_status"] == "online"
    assert desk.get(f"/items/{old['hid']}") == before

    # The new switch is made into a stack, which is the managed node from then on.
    now = desk.get(f"/items/{new['hid']}")
    stack = desk.post(
        f"/items/{new['hid']}/make-stack",
        {"row_version": now["row_version"], "name": "site2-sw-stack1"},
    )
    assert stack["made_of_item_hid"] == new["hid"]
    registration = desk.registration("device-groups", stack)
    assert (registration["status"], registration["external_id"], registration["confirmed_at"]) == (
        "registered",
        "node-1",
        None,
    )
    assert desk.registrations("items", new) == [("removed", "node-1")]

    # The bundle for the monitor: one device, which names each HID that was replaced, the
    # newest first, and what became of each of those.
    bundle = desk.bundle(audience="netwatch")
    held_to_the_contract(bundle, tmp_path / "netwatch.json")
    assert bundle["audience"] == "netwatch"
    [device] = bundle["devices"]
    assert (device["id"], device["hid"], device["form"]) == (stack["hid"], stack["hid"], "stack")
    assert device["replaces"] == [new["hid"], old["hid"]]
    assert [(one["system"], one["status"], one["id"]) for one in device["registrations"]] == [
        ("netwatch", "registered", "node-1")
    ]
    ended = {one["id"]: one for one in bundle["tombstones"] if one["entity"] == "device"}
    assert {hid: one["reason"] for hid, one in ended.items()} == {
        new["hid"]: "replaced",
        old["hid"]: "replaced",
    }
    assert ended[new["hid"]]["replaced_by"] == stack["hid"]
    # What took the place of the first: the switch that came, or what has its place now.
    assert ended[old["hid"]]["replaced_by"] in (new["hid"], stack["hid"])


def test_s69_the_hardware_that_is_seen_marks_a_record_and_changes_none(
    admin: Desk, desk: Desk
) -> None:
    monitor = admin.monitor()
    entry = desk.entry("C9300-48P", pid_aliases=["C9300-48P-A"])
    switch, right = (
        desk.switch(f"FCW0000X00{number}", None, hostname=f"site2-sw-0{number}")
        for number in (1, 2)
    )
    members = [desk.switch(f"FCW0000X01{number}", None) for number in (1, 2, 3, 4)]
    stack = desk.stack("Site-2 access", "site2-sw-stack1", members)
    for given, holder in (
        ("node-1", {"item_hid": switch["hid"]}),
        ("node-2", {"item_hid": right["hid"]}),
        ("node-3", {"group_hid": stack["hid"]}),
    ):
        desk.registered(monitor, external_id=given, **holder)
    assert desk.get(f"/items/{switch['hid']}")["hardware_differs"] is None
    assert desk.get(f"/device-groups/{stack['hid']}")["members_differ"] is None

    seen_at = at(1)
    seen = ("observed_vendor", "observed_pid", "observed_serial_number", "hardware_observed_at")
    desk.apply(
        desk.reports(
            "items",
            table(
                ("external_id", *seen),
                # Another serial number, and the model by another spelling of its PID.
                ("node-1", "Cisco", "C9300-48P-A", "FCW0000X777", seen_at),
                # The same spelling, and the serial number on record.
                ("node-2", "Cisco", "C9300-48P-A", "FCW0000X002", seen_at),
            ),
        )
    )
    # The stack with its second member swapped for another, and its fourth not seen.
    units = [
        {
            "position": position,
            "serial_number": serial,
            "vendor": "Cisco",
            "pid": "C9300-48P",
            "role": "master" if position == 1 else "member",
        }
        for position, serial in ((1, "FCW0000X011"), (2, "FCW0000X888"), (3, "FCW0000X013"))
    ]
    desk.apply(
        desk.reports(
            "device_groups",
            table(
                ("external_id", "observed_members", "members_observed_at"),
                ("node-3", json.dumps(units), seen_at),
            ),
        )
    )

    # The switch is marked by its serial number and not by its model, which is recognized.
    marked = desk.get(f"/items/{switch['hid']}")
    assert (marked["hardware_differs"], marked["observed_serial_number"]) == (True, "FCW0000X777")
    assert marked["observed_model"]["hid"] == entry["hid"]
    assert "hardware_differs" in [one["reason"] for one in marked["review"]]
    same = desk.get(f"/items/{right['hid']}")
    assert (same["hardware_differs"], same["review"]) == (False, [])
    # The stack says which member is another, and which was not seen.
    group = desk.get(f"/device-groups/{stack['hid']}")
    assert group["members_observed_at"] == seen_at
    assert [
        (
            one["position"],
            one["reason"],
            (one["member"] or {}).get("hid"),
            (one["seen"] or {}).get("serial_number"),
        )
        for one in group["members_differ"]
    ] == [
        (2, "other", members[1]["hid"], "FCW0000X888"),
        (4, "not_seen", members[3]["hid"], None),
    ]
    assert "members_differ" in [one["reason"] for one in group["review"]]
    # Both are found by a filter.
    for path, named, wanted in (
        ("/items", "hardware_differs:eq:true", switch),
        ("/items", "review:eq:hardware_differs", switch),
        ("/device-groups", "members_differ:eq:true", stack),
        ("/device-groups", "review:eq:members_differ", stack),
    ):
        found = desk.get(path, filter=named)["items"]
        assert [one["hid"] for one in found] == [wanted["hid"]], named
    # Neither record is changed: its serial number, its model and its members are its own.
    assert (marked["serial_number"], marked["catalog_entry_hid"]) == ("FCW0000X001", entry["hid"])
    assert [(one["item_hid"], one["position"]) for one in desk.members(stack)] == [
        (member["hid"], position) for position, member in enumerate(members, start=1)
    ]
    assert desk.get(f"/items/{members[1]['hid']}")["serial_number"] == "FCW0000X012"
    assert desk.get("/catalog-entries", limit=1)["total"] == 1

    # Put right by hand, the marks are gone: the two serial numbers are taken in, and the
    # member that is not there is taken out.
    for item, serial in ((marked, "FCW0000X777"), (members[1], "FCW0000X888")):
        now = desk.get(f"/items/{item['hid']}")
        desk.patch(
            f"/items/{item['hid']}", {"row_version": now["row_version"], "serial_number": serial}
        )
    [last] = [one for one in desk.members(stack) if one["position"] == 4]
    desk.patch(
        f"/device-groups/{stack['hid']}/members/{last['hid']}",
        {"row_version": last["row_version"], "left_on": last["joined_on"]},
    )
    again = desk.get(f"/items/{switch['hid']}")
    assert (again["hardware_differs"], again["review"]) == (False, [])
    group = desk.get(f"/device-groups/{stack['hid']}")
    assert (group["members_differ"], group["review"]) == ([], [])
    assert desk.get("/items", filter="hardware_differs:eq:true")["total"] == 0
    assert desk.get("/device-groups", filter="members_differ:eq:true")["total"] == 0


def test_s70_a_model_is_found_by_every_spelling_of_its_pid(desk: Desk) -> None:
    cisco = desk.vendor("Cisco")
    cisco = desk.patch(
        f"/vendors/{cisco['hid']}", {"row_version": cisco["row_version"], "enterprise_number": 9}
    )
    assert cisco["enterprise_number"] == 9
    model = desk.entry("C9300-48P")
    model = desk.patch(
        f"/catalog-entries/{model['hid']}",
        {
            "row_version": model["row_version"],
            "pid_aliases": ["C9300-48P-A", "C9300-48P-E"],
            # As a device writes it: the leading dot is taken off.
            "sys_object_ids": [".1.3.6.1.4.1.9.1.99001"],
        },
    )
    assert model["pid_aliases"] == ["C9300-48P-A", "C9300-48P-E"]
    assert model["sys_object_ids"] == ["1.3.6.1.4.1.9.1.99001"]

    # A file of items, and a purchase line, name the model by a spelling.
    preview = desk.preview(
        "items", table(("vendor", "pid", "serial_number"), ("Cisco", "C9300-48P-A", "FCW0000X001"))
    )
    assert counts(preview["job"]) == (1, 0, 0, 0, 0)
    desk.apply(preview)
    [item] = desk.get("/items", filter="serial_number:eq:FCW0000X001")["items"]
    request = desk.post("/purchase-requests", {"reference": "RITM0012345", "status": "ordered"})
    preview = desk.preview(
        "purchase_lines",
        table(("request", "part_number", "quantity"), ("RITM0012345", "C9300-48P-E", 2)),
    )
    assert counts(preview["job"]) == (1, 0, 0, 0, 0)
    desk.apply(preview)
    [line] = desk.get(f"/purchase-requests/{request['hid']}/lines")["items"]
    # Each finds the one model, whose PID is as it was, and none is made.
    for found in (item, line):
        assert (found["catalog_entry_hid"], found["catalog"]["pid"]) == (model["hid"], "C9300-48P")
    assert desk.get(f"/catalog-entries/{model['hid']}")["pid"] == "C9300-48P"
    assert desk.get("/catalog-entries", limit=1)["total"] == 1

    # Another model is not given the spelling, as its alias or as its PID, and the refusal
    # names the one that has it.
    for body, field in (
        ({"pid": "C9300-24P", "pid_aliases": ["C9300-48P-A"]}, "pid_aliases"),
        ({"pid": "C9300-48P-A"}, "pid"),
    ):
        why = desk.refused("/catalog-entries", {"vendor_hid": cisco["hid"], **body})
        assert "C9300-48P" in why[field].replace("C9300-48P-A", "")
    # An identifier outside the vendor's number is refused.
    outside = {
        "vendor_hid": cisco["hid"],
        "pid": "C9300-24P",
        "sys_object_ids": ["1.3.6.1.4.1.99999.1.1"],
    }
    assert "sys_object_ids" in desk.refused("/catalog-entries", outside)
    assert desk.get("/catalog-entries", limit=1)["total"] == 1


def test_s71_the_segments_of_a_circuit_and_its_ports_go_to_an_empty_inventory(
    desk: Desk, tmp_path: Path
) -> None:
    places = desk.layout()
    site3 = desk.site("Site-3", places["central"])
    annex = desk.location("Annex", site3, kind="building")
    telecom, exchange, centre = (
        desk.vendor(name)
        for name in ("Example Telecom", "Example Local Exchange", "Example Data Centre")
    )
    model = desk.entry("C8300-1N1S-6T")
    routers = [
        desk.post(
            "/items",
            {
                "catalog_entry_hid": model["hid"],
                "serial_number": f"FDO0000R00{number}",
                "asset_tag": f"AT-00014{number}",
                "hostname": hostname,
            },
        )
        for number, hostname in ((1, "site2-rtr-01"), (2, "site3-rtr-01"))
    ]
    circuit = desk.circuit(
        "Site-2 to Site-3",
        enterprise_circuit_id="EC-0042",
        a_location_hid=places["room"]["hid"],
        z_location_hid=annex["hid"],
        carrier_hid=telecom["hid"],
        carrier_circuit_id="EXT/12345/000/EXTL",
    )
    for vendor, role, side, given in (
        (exchange, "last_mile", "a", "LEC-778-0001"),
        (exchange, "last_mile", "z", "LEC-778-0002"),
        (centre, "cross_connect", "z", "XC-0019"),
    ):
        made = desk.part(
            circuit,
            "carriers",
            {
                "vendor_hid": vendor["hid"],
                "role": role,
                "side": side,
                "carrier_circuit_id": given,
            },
        )
        assert (made["vendor_hid"], made["side"]) == (vendor["hid"], side)
    # A twin of the first, with no ID to tell it by, is refused.
    twin = {"vendor_hid": exchange["hid"], "role": "last_mile", "side": "a"}
    assert desk.refused(f"/circuits/{circuit['hid']}/carriers", twin)
    desk.part(
        circuit,
        "devices",
        {
            "devices": [
                {"item_hid": routers[0]["hid"], "side": "a", "interface": "Gi0/0/1"},
                {
                    "item_hid": routers[1]["hid"],
                    "side": "z",
                    "interface": "TenGigabitEthernet1/1/1",
                },
            ]
        },
    )
    segments = [
        ("Example Local Exchange", "last_mile", "a", "LEC-778-0001"),
        ("Example Local Exchange", "last_mile", "z", "LEC-778-0002"),
        ("Example Data Centre", "cross_connect", "z", "XC-0019"),
    ]
    ports = [
        ("site2-rtr-01", "a", "Gi0/0/1"),
        ("site3-rtr-01", "z", "TenGigabitEthernet1/1/1"),
    ]

    def held(one: Desk) -> tuple[list[Any], list[Any]]:
        shown = one.get(f"/circuits/{circuit['hid']}")
        return (
            [
                (part["vendor"], part["role"], part["side"], part["carrier_circuit_id"])
                for part in shown["carriers"]
            ],
            [(part["name"], part["side"], part["interface"]) for part in shown["devices"]],
        )

    assert held(desk) == (segments, ports)
    [on] = desk.get(f"/items/{routers[0]['hid']}")["circuits"]
    assert (on["side"], on["interface"]) == ("a", "Gi0/0/1")

    # A file that spells the first port out changes nothing.
    preview = desk.preview(
        "circuit_devices",
        table(
            ("circuit", "side", "item", "interface"),
            ("EC-0042", "a", "AT-000141", "GigabitEthernet0/0/1"),
        ),
    )
    assert counts(preview["job"]) == (0, 0, 1, 0, 0)
    desk.apply(preview)
    assert held(desk) == (segments, ports)

    # Everything is exported, and loaded into an empty inventory in the order of loading.
    taken = desk.client.post("/exports/all", json={"format": "csv"})
    assert taken.status_code == 200, taken.text
    archive = zipfile.ZipFile(io.BytesIO(taken.content))
    files = {
        one["entity"]: archive.read(f"{one['entity'].replace('_', '-')}.csv").decode()
        for one in desk.get("/exports/tables")
    }
    with started(tmp_path / "empty") as other:
        empty = _signed_in(other, IVY, "inventory")
        loading = Files(empty.client)
        for entity, content in files.items():
            if len(content.splitlines()) == 1:
                continue  # A table with no rows.
            preview = loading.preview(entity, content)
            assert preview["job"]["rejected"] == 0, (entity, preview["rows"])
            assert loading.apply(preview)["status"] == "applied", entity
        assert held(empty) == (segments, ports)
        # Loaded a second time, it changes nothing.
        for entity in ("circuits", "circuit_carriers", "circuit_devices"):
            job = loading.preview(entity, files[entity])["job"]
            assert job["unchanged"] == job["row_count"] > 0, entity


# --- S72: the bundle -----------------------------------------------------------------


def _keys(node: Any) -> set[str]:
    """Every name of a field in a bundle's records, however deep."""
    if isinstance(node, dict):
        return set(node) | {name for value in node.values() for name in _keys(value)}
    if isinstance(node, list):
        return {name for value in node for name in _keys(value)}
    return set()


def _is_counted(settings: dict[str, Any], item: dict[str, Any]) -> bool:
    """Whether the summary counts an item, as the settings say."""
    kind = item["catalog"]["kind"] if item["catalog"] else "hardware"
    state = item["lifecycle_state"]
    return (
        item["is_major"]
        and item["record_status"] == "active"
        and kind in settings["count_kinds"]
        and (state is None or state in settings["count_states"])
    )


def _settings(desk: Desk) -> dict[str, Any]:
    return {one["key"]: one["value"] for one in desk.get("/settings")}


def _replaced_and_not_moved(desk: Desk) -> set[str]:
    """The items the summary counts that left by a replacement and were not moved since."""
    settings = _settings(desk)
    found = set()
    for one in desk.get("/reports/replacements", limit=1000)["items"]:
        old = desk.get(f"/items/{one['old_item_hid']}")
        moved = old["state_changed_at"]
        if _is_counted(settings, old) and (moved is None or moved <= one["created_at"]):
            found.add(old["hid"])
    return found


def _beside(desk: Desk, bundle: dict[str, Any]) -> set[str]:
    """The devices of a whole bundle that are there because they are registered with a
    system, and not because the summary counts them."""
    settings = _settings(desk)
    devices = {one["id"] for one in bundle["devices"]}
    found = set()
    for one in desk.get("/registrations", limit=1000)["items"]:
        if one["item_hid"] in devices:
            items = [desk.get(f"/items/{one['item_hid']}")]
        elif one["group_hid"] in devices:
            items = [
                desk.get(f"/items/{member['item_hid']}")
                for member in desk.members({"hid": one["group_hid"]})
            ]
        else:
            continue
        if not any(_is_counted(settings, item) for item in items):
            found.add(one["item_hid"] or one["group_hid"])
    return found


def test_s72_the_examples_as_a_bundle_whole_and_for_the_monitor(tmp_path: Path) -> None:
    state = tmp_path / "inventory"
    with started(state):
        pass
    configured(state).admin("load-examples")
    with started(state, first_admin=False) as server:
        desk = _signed_in(server, IVY, "inventory")
        viewer = _signed_in(server, VIC, "viewer")
        monitor = desk.get("/external-systems", filter=f"name:eq:{MONITOR}")["items"][0]
        assert monitor["integration"] == "registered"
        # One more is registered that the summary does not count: it has not arrived.
        ordered = desk.switch(
            "FCW0000X901", None, hostname="site2-sw-ordered", lifecycle_state="Purchased"
        )
        nodes = desk.get("/reports/summary")["totals"]["managed_node_count"]
        desk.registered(monitor, item_hid=ordered["hid"], status="pending")
        assert desk.get("/reports/summary")["totals"]["managed_node_count"] == nodes

        # As View-only, whole and for the monitor: both are held to the shared format.
        whole, watched = viewer.bundle(), viewer.bundle(audience=monitor["short_name"])
        held_to_the_contract(whole, tmp_path / "whole.json")
        held_to_the_contract(watched, tmp_path / "netwatch.json")
        assert ("audience" in whole, watched["audience"]) == (False, "netwatch")
        assert whole["mode"] == watched["mode"] == "full"
        # And by the command: the same bundles.
        token = viewer.client.headers["authorization"].removeprefix("Bearer ")
        for bundle, arguments in ((whole, ()), (watched, ("--audience", MONITOR))):
            target = tmp_path / "by-command.json"
            said = _cli(
                server, token, "export", "--format", "netops", *arguments, "--output", str(target)
            )
            assert said.returncode == 0, said.stderr
            written = json.loads(target.read_text(encoding="utf-8"))
            assert {**written, "generated_at": ""} == {**bundle, "generated_at": ""}, arguments

        # The whole one has a device for each managed node the summary counts, and one for
        # each that is registered beside them.
        beside = _beside(desk, whole)
        assert ordered["hid"] in beside
        # The summary counts an item that was replaced until it is moved out; the bundle
        # says that it was replaced.
        waiting = _replaced_and_not_moved(desk)
        assert len(whole["devices"]) == nodes + len(beside) - len(waiting)
        ended = {one["id"]: one["reason"] for one in whole["tombstones"]}
        assert {ended[hid] for hid in waiting} <= {"replaced"}
        # The monitor's has what is registered with it, and nothing else.
        registered = {
            one["item_hid"] or one["group_hid"]
            for one in desk.get("/registrations", limit=1000)["items"]
            if one["system_hid"] == monitor["hid"]
        }
        assert {one["id"] for one in watched["devices"]} <= registered
        assert ordered["hid"] in {one["id"] for one in watched["devices"]}

        # No contact, contract or cost is in it, by name or by value.
        records = [value for value in whole.values() if isinstance(value, list)]
        words = ("contact", "contract", "cost", "email", "phone", "billing", "owner")
        assert [name for name in _keys(records) if any(word in name for word in words)] == []
        raw = json.dumps(whole)
        private = [one["email"] for one in desk.get("/contacts", limit=1000)["items"]]
        private += [one["number"] for one in desk.get("/contracts", limit=1000)["items"]]
        assert [one for one in private if one and one in raw] == []
        # A circuit names its primary carrier alone.
        assert whole["circuits"]
        for shared in whole["circuits"]:
            record = desk.get(f"/circuits/{shared['id']}")
            assert "carriers" not in shared
            assert (shared["carrier_hid"], shared["carrier_circuit_id"]) == (
                record["carrier_hid"],
                record["carrier_circuit_id"],
            )

        # A site loses its code, and a circuit is moved off a switch the monitor has.
        placed = {one["site_id"] for one in whole["devices"] if one.get("site_id")}
        site = desk.get(f"/sites/{min(placed)}")
        there = {one["id"] for one in whole["devices"] if one.get("site_id") == site["hid"]}
        desk.patch(f"/sites/{site['hid']}", {"row_version": site["row_version"], "code": None})
        circuit = watched["circuits"][0]
        spare = desk.switch("FDO0000X902", None, hostname="site2-rtr-spare")
        sides = {
            one["side"]: desk.client.delete(f"/circuits/{circuit['id']}/devices/{one['hid']}")
            for one in desk.get(f"/circuits/{circuit['id']}/devices")["items"]
        }
        assert {answer.status_code for answer in sides.values()} == {204}
        desk.part(
            circuit,
            "devices",
            {"devices": [{"item_hid": spare["hid"], "side": side} for side in sorted(sides)[:1]]},
        )

        target = tmp_path / "after.json"
        said = _cli(server, token, "export", "--format", "netops", "--output", str(target))
        assert said.returncode == 0, said.stderr
        assert site["name"] in said.stderr
        after = json.loads(target.read_text(encoding="utf-8"))
        held_to_the_contract(after, tmp_path / "after.json")
        # Its devices are sent with no site, and the site itself is shared no more.
        assert there
        assert {one.get("site_id") for one in after["devices"] if one["id"] in there} == {None}
        assert {one["id"] for one in after["devices"]} >= there
        assert site["hid"] not in {one["id"] for one in after["sites"]}
        ended = {one["id"]: (one["entity"], one["reason"]) for one in after["tombstones"]}
        assert ended[site["hid"]] == ("site", "not_shared")
        left_out = viewer.get("/exports/netops/left-out")["items"]
        assert [bool(one["reason"]) for one in left_out if one["hid"] == site["hid"]] == [True]
        # The circuit is shared still, and not with the monitor.
        assert circuit["id"] in {one["id"] for one in after["circuits"]}
        watched = viewer.bundle(audience=monitor["hid"])
        held_to_the_contract(watched, tmp_path / "netwatch-after.json")
        assert circuit["id"] not in {one["id"] for one in watched["circuits"]}
        ended = {one["id"]: (one["entity"], one["reason"]) for one in watched["tombstones"]}
        assert ended[circuit["id"]] == ("circuit", "not_shared")


# --- S73: the upgrade ----------------------------------------------------------------

KEPT = {"created_at": "2026-11-20", "updated_at": "2026-11-20", "row_version": 1}
# The columns of a file of circuits that 0.9.19 exported.
SAVED_HEAD = (
    "hid,name,enterprise_circuit_id,description,circuit_type,port_mbps,down_mbps,up_mbps,"
    "a_location,a_note,z_location,z_group,z_note,cost_side,carrier,carrier_circuit_number,"
    "billing_account,billing_contract,a_installed_on,a_activated_on,a_disconnected_on,"
    "z_installed_on,z_activated_on,z_disconnected_on,production,support_weight,owner,groups,"
    "notes,record_status,tags"
)


def _insert(connection: Connection, table_name: str, **values: Any) -> str:
    """Write one row as 0.9.19 kept it, and return its HID."""
    values = {"hid": new_hid(), **values, **KEPT}
    names = ", ".join(values)
    given = ", ".join(f":{name}" for name in values)
    connection.execute(
        text(f"INSERT INTO {table_name} ({names}) VALUES ({given})"),  # noqa: S608 - the scenario's own names
        values,
    )
    return values["hid"]


def _of_0_9_19(folder: Path) -> dict[str, str]:
    """Write a database at 0020, the schema of 0.9.19: a switch that a monitor has, a cloud
    service that nothing is registered with, and a circuit. Return the HID of each."""
    url = f"sqlite:///{folder / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0020")
    active = {"record_status": "active"}
    place = {"ship_same_as_address": True, **active}
    engine = make_engine(url)
    hids = {}
    with engine.begin() as connection:
        region = _insert(connection, "regions", name="Americas", name_key="americas", **active)
        site = _insert(
            connection, "sites", name="Site-1", name_key="site-1", region_hid=region, **place
        )
        room = _insert(
            connection, "locations", name="Room 1", name_key="room 1", site_hid=site, **place
        )
        carrier = _insert(
            connection, "vendors", name="Example Telecom", name_key="example telecom", aliases="[]"
        )
        hids["switch"] = _insert(
            connection, "items", quantity=1, hostname="site1-sw-01", name="site1-sw-01", **active
        )
        for key, name, kind in (
            ("monitor", "NetWatch", "monitoring"),
            ("cloud", "Example Cloud", "cloud_service"),
        ):
            hids[key] = _insert(
                connection,
                "external_systems",
                name=name,
                name_key=name.casefold(),
                kind=kind,
                **active,
            )
        hids["registration"] = _insert(
            connection,
            "registrations",
            system_hid=hids["monitor"],
            item_hid=hids["switch"],
            external_id="node-1",
            status="registered",
        )
        hids["circuit"] = _insert(
            connection,
            "circuits",
            name="Site-1 internet",
            name_key="site-1 internet",
            enterprise_circuit_id="EC-0101",
            enterprise_circuit_id_key="ec-0101",
            a_location_hid=room,
            z_note="carrier network",
            cost_side="a",
            carrier_hid=carrier,
            carrier_circuit_number="EXT/10001/000/EXTL",
            carrier_number_key="ext/10001/000/extl",
            **active,
        )
    engine.dispose()
    return hids


def test_s73_an_inventory_of_0_9_19_is_upgraded_and_a_saved_file_loads_once_renamed(
    tmp_path: Path,
) -> None:
    hids = _of_0_9_19(tmp_path)
    given = {
        "hid": hids["circuit"],
        "name": "Site-1 internet",
        "enterprise_circuit_id": "EC-0101",
        "a_location": "Americas > Site-1 > Room 1",
        "z_note": "carrier network",
        "cost_side": "a",
        "carrier": "Example Telecom",
        "carrier_circuit_number": "EXT/10001/000/EXTL",
        "record_status": "active",
    }
    head = SAVED_HEAD.split(",")
    # What 0.9.19 exported, and a circuit a person added to the file since.
    added = {**given, "hid": "", "name": "Site-1 voice", "enterprise_circuit_id": "EC-0102"}
    added["carrier_circuit_number"] = "EXT/10002/000/EXTL"
    saved = table(head, *([row.get(name, "") for name in head] for row in (given, added)))

    # The server of 0.9.20 starts on it, and the upgrade is made as it starts.
    with started(tmp_path) as server:
        desk = _signed_in(server, IVY, "inventory")
        monitor, cloud = (
            desk.get(f"/external-systems/{hids[key]}") for key in ("monitor", "cloud")
        )
        assert (monitor["integration"], monitor["identifies"], monitor["short_name"]) == (
            "registered",
            "node",
            "netwatch",
        )
        assert {"items", "device_groups"} <= set(monitor["shows_on"])
        assert (cloud["integration"], cloud["identifies"], cloud["short_name"]) == (
            "general",
            "hardware",
            "example-cloud",
        )
        # The switch is registered as it was, and its page has the monitor's box alone.
        registration = desk.registration("items", {"hid": hids["switch"]})
        assert registration["hid"] == hids["registration"]
        assert (registration["status"], registration["external_id"]) == ("registered", "node-1")
        assert list(desk.systems_of("items", {"hid": hids["switch"]})) == ["NetWatch"]
        assert desk.get(f"/circuits/{hids['circuit']}")["carrier_circuit_id"] == (
            "EXT/10001/000/EXTL"
        )

        # The saved file is refused, naming the column that has another name now.
        refused = desk.client.post(
            "/imports/preview",
            params={"entity": "circuits"},
            content=saved,
            headers={"Content-Type": "text/csv"},
        )
        assert refused.status_code == 422, refused.text
        assert "carrier_circuit_number" in str(refused.json()["errors"])
        # With its column renamed it loads: the circuit there was is as it was.
        renamed = saved.replace("carrier_circuit_number", "carrier_circuit_id", 1)
        preview = desk.preview("circuits", renamed)
        assert counts(preview["job"]) == (1, 0, 1, 0, 0), preview["rows"]
        desk.apply(preview)
        assert desk.names(filter="carrier_circuit_id:eq:EXT/10002/000/EXTL") == ["Site-1 voice"]


# --- S74: the HID of a record that was deleted ----------------------------------------

# An HID as the server makes one, which no record has.
NOWHERE = "01900000-0000-7000-8000-000000000000"


def _notes(desk: Desk, answer: dict[str, Any], row: int) -> list[str | None]:
    """The one note of a row that found no record, or None, in each place that tells of
    it: in the rows and in the first ten, as a preview answers them and as they are read
    afterwards. `answer` is a preview, or the job of one that was applied."""
    job = answer.get("job", answer)
    read = desk.get(f"/imports/{job['hid']}")
    rows = [desk.get(f"/imports/{job['hid']}/rows", limit=100)["items"]]
    firsts = [job["unmatched_first"], read["unmatched_first"]]
    if answer is not job:
        rows.append(answer["rows"])
        firsts.append(answer["unmatched_first"])
    found: list[str | None] = []
    for listed in rows:
        [one] = [one for one in listed if one["row"] == row]
        assert (one["outcome"], one["record_hid"], one["changes"], one["reasons"]) == (
            "unmatched",
            None,
            [],
            [],
        )
        assert len(one["notes"]) <= 1, one["notes"]
        found.append(one["notes"][0] if one["notes"] else None)
    for first in firsts:
        [told] = [one for one in first if one["row"] == row]
        found.append(told["note"])
    return found


@pytest.mark.parametrize("entity", ["items", "device_groups"])
def test_s74_a_row_with_the_hid_of_a_deleted_record_says_whose_its_identifier_is_now(
    server: Server, admin: Desk, desk: Desk, tmp_path: Path, entity: str
) -> None:
    monitor = admin.monitor()
    vault = admin.system("Config Vault", "registered", kind="other")
    serials = iter(range(1, 100))

    def entered(
        kind: str, name: str, external_id: str, system: dict[str, Any] = monitor
    ) -> dict[str, Any]:
        """Enter an item, or a stack of one switch, and register it with a system."""
        if kind == "items":
            record = desk.switch(f"FCW0000X{next(serials):03d}", None, hostname=name)
        else:
            member = desk.switch(f"FCW0000X{next(serials):03d}", None)
            record = desk.stack(name, name, [member])
        holder = "item_hid" if kind == "items" else "group_hid"
        desk.registered(system, **{holder: record["hid"]}, external_id=external_id)
        return record

    other_kind = "device_groups" if entity == "items" else "items"
    route = entity.replace("_", "-")
    head = ("hid", "external_id", "observed_status")
    old, there = entered(entity, "site2-sw-01", "node-1"), entered(entity, "site2-sw-02", "node-2")

    def report(hid: str) -> str:
        """The monitor's complete file, which gives the HID it holds for its node-1."""
        return table(head, (hid, "node-1", "online"), (there["hid"], "node-2", "online"))

    job = desk.apply(desk.reports(entity, report(old["hid"])))
    assert (counts(job), job["not_reported"]) == ((0, 2, 0, 0, 0), 0)

    # An Admin deletes the first, and it is entered anew under the same identifier. The
    # monitor holds the old HID still.
    admin.post(f"/{route}/delete", {"hids": [old["hid"]], "reason": "entered twice"}, 200)
    anew = entered(entity, "site2-sw-01", "node-1")
    before = desk.registration(route, anew)
    preview = desk.reports(entity, report(old["hid"]))
    assert counts(preview["job"])[3:] == (0, 1)
    assert preview["job"]["not_reported"] == 0
    for note in _notes(desk, preview, 1):
        assert note is not None
        assert anew["hid"] in note
        assert "site2-sw-01" in note
        assert old["hid"] not in note
    job = desk.apply(preview)
    assert (job["unmatched"], job["not_reported"], job["not_reported_held"]) == (1, 0, None)
    assert set(_notes(desk, job, 1)) == set(_notes(desk, preview, 1))
    # The new record is not marked, and nothing of the row is applied to it.
    assert desk.registration(route, anew) == before
    assert desk.get(f"/{route}/{anew['hid']}")["observed_status"] is None
    # The command prints the HID that the monitor is to be given.
    path = tmp_path / "report.csv"
    path.write_text(report(old["hid"]), encoding="utf-8")
    token = desk.client.headers["authorization"].removeprefix("Bearer ")
    said = _cli(
        server, token, "import", str(path), "--entity", entity, "--mode", "update",
        "--system", MONITOR, "--complete",
    )  # fmt: skip
    assert said.returncode == 0, said.stderr
    assert anew["hid"] in said.stdout + said.stderr

    # Given that HID, the row finds the record, and confirms it.
    preview = desk.reports(entity, report(anew["hid"]))
    assert counts(preview["job"])[3:] == (0, 0)
    assert (preview["rows"][0]["record_hid"], preview["rows"][0]["notes"]) == (anew["hid"], [])
    desk.apply(preview)
    assert desk.registration(route, anew)["confirmed_at"] is not None
    assert desk.get(f"/{route}/{anew['hid']}")["observed_status"] == "online"

    # Whose each identifier is: the registration that is live, of whichever kind, with the
    # system that the file was read from.
    entered(entity, "site2-sw-07", "node-7", system=vault)
    left = entered(entity, "site2-sw-08", "node-8")
    also_left = entered(entity, "site2-sw-09", "node-9")
    for record in (left, also_left):
        registration = desk.registration(route, record)
        desk.patch(
            f"/registrations/{registration['hid']}",
            {"row_version": registration["row_version"], "status": "removed"},
        )
    taken_up = entered(entity, "site2-sw-10", "node-9")
    of_other_kind = entered(other_kind, "site2-sw-11", "node-11")
    retired = entered(entity, "site2-sw-12", "node-12")
    desk.post(
        f"/{route}/{retired['hid']}/retire",
        {"row_version": desk.get(f"/{route}/{retired['hid']}")["row_version"]},
        200,
    )
    gone = old["hid"]
    rows: tuple[tuple[str, str, dict[str, Any] | None], ...] = (
        (NOWHERE, "node-1", anew),  # an HID that no record ever had
        (gone, "node-77", None),  # nobody has it
        (gone, "node-7", None),  # only a record of another system has it
        (gone, "node-8", None),  # only a registration that is removed has it
        (gone, "node-9", taken_up),  # a removed one, and one that is live
        (gone, "node-11", of_other_kind),
        (gone, "node-12", retired),
        (gone, "", None),
        ("", "node-77", None),
    )
    preview = desk.reports(entity, table(head, *((*row[:2], "online") for row in rows)))
    assert counts(preview["job"]) == (0, 0, 0, 0, len(rows))
    for number, (_, identifier, whose) in enumerate(rows, start=1):
        for note in _notes(desk, preview, number):
            if whose is None:
                assert note is None, (identifier, note)
                continue
            assert note is not None, identifier
            assert whose["hid"] in note
            assert whose["hostname"] in note
            # A retired one is brought back first, which the others need not be.
            assert ("retired" in note) == (whose is retired), note
            assert left["hid"] not in note
            assert also_left["hid"] not in note


# --- S75: the list of what a system does not report -----------------------------------


def _printed(said: subprocess.CompletedProcess[str], command: str) -> list[str]:
    """Each command that begins so, as it is printed: to the end of its line, or to the
    mark that closes it."""
    return re.findall(rf"hirdir {command} list [^`\n]*", said.stdout + said.stderr)


def test_s75_what_an_import_marked_is_found_by_the_list_of_what_its_system_does_not_report(
    server: Server, admin: Desk, desk: Desk, tmp_path: Path
) -> None:
    night = "Site-2's Night Watch"
    # It follows the hardware, so that a power supply in a switch is registered with it too.
    watch = admin.system(night, "registered", kind="monitoring", identifies="hardware")
    monitor = admin.monitor()
    token = desk.client.headers["authorization"].removeprefix("Bearer ")

    chassis = desk.switch("FCW0000X001", None, hostname="site2-sw-01")
    supply = desk.entry("PWR-C1-715WAC")
    records = {
        "night-1": chassis,
        "night-2": desk.switch("FCW0000X002", None, hostname="site2-sw-02"),
        "night-3": desk.switch("FCW0000X003", None, hostname="site2-sw-03", record_status="draft"),
        "night-4": desk.switch(
            "FCW0000X004", None, hostname="site2-sw-04", lifecycle_state="Archived"
        ),
        "night-5": desk.post(
            "/items",
            {
                "catalog_entry_hid": supply["hid"],
                "serial_number": "PSU0000X005",
                "hostname": "site2-psu-05",
                "parent_item_hid": chassis["hid"],
            },
        ),
    }
    of_the_other = desk.switch("FCW0000X009", None, hostname="site2-sw-09")
    for external_id, record in records.items():
        desk.registered(watch, item_hid=record["hid"], external_id=external_id)
    desk.registered(monitor, item_hid=of_the_other["hid"], external_id="node-9")
    # The other system knows one of them too, and reports it still.
    desk.registered(monitor, item_hid=chassis["hid"], external_id="node-1")

    def names(*external_ids: str) -> str:
        return table(("external_id",), *((one,) for one in external_ids))

    def listed(system: str, path: str = "/items") -> set[str]:
        """What the list holds of what a system does not report, with every record that
        can be marked on show."""
        conditions = f"registration.system:eq:{system} registration.status:eq:not_reported"
        found = desk.get(
            path, filter=conditions, include_archived=True, include_drafts=True, limit=100
        )
        assert found["total"] == len(found["items"])
        return {one["hid"] for one in found["items"]}

    def sent(content: str, entity: str = "items") -> subprocess.CompletedProcess[str]:
        """Send a complete file by the command line, and apply it."""
        path = tmp_path / "night.csv"
        path.write_text(content, encoding="utf-8")
        done = _cli(
            server, token, "import", str(path), "--entity", entity, "--mode", "update",
            "--system", night, "--complete", "--apply",
        )  # fmt: skip
        assert done.returncode == 0, done.stderr
        return done

    def as_printed(line: str) -> subprocess.CompletedProcess[str]:
        """Run a command as a person would who copies it into a shell."""
        done = subprocess.run(  # noqa: S603 - a command that our own command printed
            ["/bin/bash", "-c", line],
            capture_output=True,
            text=True,
            check=False,
            env={
                **server.env,
                "PATH": f"{Path(sys.executable).parent}:/usr/bin:/bin",
                "XDG_CONFIG_HOME": str(tmp_path),
                "HIRDIR_URL": server.url.removesuffix("/api/v1"),
                "HIRDIR_TOKEN": token,
            },
        )
        assert done.returncode == 0, (line, done.stderr)
        return done

    # Another system's complete file marks what it does not name, and an import of each
    # system before the last one marks the first of its own.
    preview = desk.reports("items", names("node-1"))
    assert desk.apply(preview)["not_reported"] == 1
    everything = {"mode": "update", "system": night, "complete": "true"}
    preview = desk.preview("items", names("night-1", "night-3", "night-4", "night-5"), **everything)
    assert desk.apply(preview)["not_reported"] == 1
    assert listed(night) == {records["night-2"]["hid"]}

    # The last file marks a draft, an item in Archived and a minor item, and the list holds
    # them with the one of the import before: not what the other system does not report.
    done = sent(names("night-1"))
    unreported = {records[one]["hid"] for one in ("night-2", "night-3", "night-4", "night-5")}
    assert listed(night) == unreported
    assert listed(MONITOR) == {of_the_other["hid"]}

    # The command prints that list as a command to run. Run as it is printed it names each
    # record, and no other; and written as a file it holds the very records of the list.
    [command] = _printed(done, "items")
    table_of_it = as_printed(command).stdout
    for external_id, record in records.items():
        assert (record["hostname"] in table_of_it) == (external_id != "night-1"), external_id
    assert of_the_other["hostname"] not in table_of_it
    rows = csv.DictReader(io.StringIO(as_printed(f"{command} --format csv").stdout))
    assert {one["hid"] for one in rows} == unreported

    # A record leaves the list once it is reported again, and an import that marks nothing
    # prints no list.
    done = sent(names(*records))
    assert listed(night) == set()
    assert _printed(done, "items") == []

    # So with device groups.
    stacks = {}
    for number in (1, 2, 3):
        member = desk.switch(f"FCW0000X01{number}", None)
        name = f"Site-2 access {number}"
        stacks[f"stack-{number}"] = desk.stack(name, f"site2-sw-stack{number}", [member])
    for external_id, stack in stacks.items():
        desk.registered(watch, group_hid=stack["hid"], external_id=external_id)
    preview = desk.preview("device_groups", names("stack-1", "stack-2"), **everything)
    assert desk.apply(preview)["not_reported"] == 1
    done = sent(names("stack-1"), "device_groups")
    unreported = {stacks[one]["hid"] for one in ("stack-2", "stack-3")}
    assert listed(night, "/device-groups") == unreported
    [command] = _printed(done, "groups")
    table_of_it = as_printed(command).stdout
    for external_id, stack in stacks.items():
        assert (stack["name"] in table_of_it) == (external_id != "stack-1"), external_id
    rows = csv.DictReader(io.StringIO(as_printed(f"{command} --format csv").stdout))
    assert {one["hid"] for one in rows} == unreported


# --- S78: how a device is watched, and the state that people set in the monitor ----------


def test_s78_a_device_is_watched_by_ping_only_and_shows_the_state_that_people_set_in_the_monitor(
    server: Server, admin: Desk, desk: Desk, tmp_path: Path
) -> None:
    admin.monitor()
    token = desk.client.headers["authorization"].removeprefix("Bearer ")
    first, second, member, other, lone = (
        desk.switch(
            f"FCW0000X00{number}", None, hostname=f"site2-sw-0{number}", lifecycle_state="Prod"
        )
        for number in range(1, 6)
    )
    core = desk.stack("Site-2 core", "site2-sw-core", [member, other])
    edge = desk.stack("Site-2 edge", "site2-sw-edge", [lone])

    # The first is set to be watched by ping only by the command line, the member of the
    # stack by a file, and the second, which is in maintenance, by the API.
    said = _cli(server, token, "items", "set", "site2-sw-01", "watch=ping")
    assert "watch: full → ping" in said.stdout, said.stderr
    preview = desk.preview("items", table(("hid", "watch"), (member["hid"], "ping")))
    assert counts(desk.apply(preview)) == (0, 1, 0, 0, 0)
    path = f"/items/{second['hid']}"
    down = {"row_version": 1, "to": "Down", "reason": "maintenance"}
    moved = desk.post(f"{path}/transition", down, 200)
    kept = desk.patch(path, {"row_version": moved["row_version"], "watch": "ping"})
    assert (kept["watch"], kept["expected_online"]) == ("ping", False)
    trail = desk.get("/audit-events", record_hid=first["hid"], action="update")["items"]
    assert [event["changes"] for event in trail] == [
        [{"field": "watch", "old": "full", "new": "ping"}]
    ]

    # The monitor takes its bundle.
    system = desk.get("/external-systems")["items"][0]
    known = {"node-1": first, "node-2": second}
    stacks = {"node-3": core, "node-4": edge}
    for external_id, item in known.items():
        desk.registered(system, item_hid=item["hid"], external_id=external_id)
    for external_id, stack in stacks.items():
        desk.registered(system, group_hid=stack["hid"], external_id=external_id)

    def states() -> dict[str, str]:
        """How the monitor is to watch each device, by the bundle it reads."""
        bundle = desk.bundle(audience="netwatch")
        held_to_the_contract(bundle, tmp_path / "bundle.json")
        # 1.1.0 or later, by which the monitor knows to send its state.
        assert [int(n) for n in bundle["contract_version"].split(".")] >= [1, 1, 0]
        return {one["hostname"]: one["admin_state"] for one in bundle["devices"]}

    assert states() == {
        "site2-sw-01": "ping",
        "site2-sw-02": "maintenance",
        # The other member is watched in full, and a stack as its most watched member.
        "site2-sw-core": "enabled",
        "site2-sw-edge": "enabled",
    }
    desk.post(f"/items/{other['hid']}/transition", {"row_version": 1, "to": "Down"}, 200)
    assert states()["site2-sw-core"] == "ping"

    # It reports what it sees, and then the same with the state that its people set.
    moment = at(1)
    seen = {
        "node-1": "unreachable",
        "node-2": "unreachable",
        "node-3": "online",
        "node-4": "online",
    }
    own = {"node-1": "maintenance", "node-2": "ping", "node-3": "enabled", "node-4": "paused"}

    def report(with_state: bool, *external_ids: str) -> str:
        rows = ((one, seen[one], moment, own[one] if with_state else "") for one in external_ids)
        return table(("external_id", "observed_status", "observed_at", "own_admin_state"), *rows)

    for entity, names in (("items", known), ("device_groups", stacks)):
        desk.apply(desk.reports(entity, report(False, *names)))

    def records() -> dict[str, dict[str, Any]]:
        """Each record as it is read, without its registrations."""
        found = {one: desk.get(f"/items/{item['hid']}") for one, item in known.items()}
        for one, stack in stacks.items():
            found[one] = desk.get(f"/device-groups/{stack['hid']}")
        return {
            one: {name: value for name, value in record.items() if name != "registrations"}
            for one, record in found.items()
        }

    before, intent = records(), states()
    assert before["node-1"]["health"]["value"] == "failed"
    preview = desk.reports("items", report(True, *known))
    assert (preview["job"]["updated"], preview["job"]["rejected"]) == (2, 0)
    desk.apply(preview)
    preview = desk.reports("device_groups", report(True, *stacks))
    assert [row["reasons"] for row in preview["rows"]] == [
        [],
        [
            {
                "field": "own_admin_state",
                "message": "one of enabled, maintenance, ping, disabled, retired",
            }
        ],
    ]
    files = Files(desk.client)
    begun = files.post(f"/imports/{preview['job']['hid']}/apply", expect=202, skip_rejected="true")
    assert files.wait(begun["hid"])["applied"] == 1
    # What is meant of each, what was seen of it and its health are as they were.
    assert (records(), states()) == (before, intent)

    # The state is shown beside what was seen, with the name of the monitor: by the API, in
    # the list, and by the command line.
    def shown(kind: str, record: dict[str, Any]) -> list[tuple[str, str | None]]:
        found = desk.get(f"/{kind}/{record['hid']}")["registrations"]
        return [(one["system"]["name"], one["own_admin_state"]) for one in found]

    assert shown("items", first) == [(MONITOR, "maintenance")]
    assert shown("items", second) == [(MONITOR, "ping")]
    assert shown("device-groups", core) == [(MONITOR, "enabled")]
    assert shown("device-groups", edge) == [(MONITOR, None)]
    asked = f"registration.system:eq:{MONITOR} registration.own_admin_state:eq:maintenance"
    listed = desk.get("/items", filter=asked)["items"]
    assert [(one["hostname"], one["registrations"][0]["own_admin_state"]) for one in listed] == [
        ("site2-sw-01", "maintenance")
    ]
    for arguments, words in (
        (("items", "show", "site2-sw-01"), "Maintenance"),
        (("groups", "show", "Site-2 core"), "Active"),
    ):
        said = _cli(server, token, *arguments)
        lines = [line.split(None, 1) for line in said.stdout.splitlines()]
        assert ["own_admin_state:", f"{MONITOR}: {words}"] in lines, said.stderr

    # The same file without the first switch: the monitor reports it no more, so nothing is
    # known of its state there, and the trail says what it was.
    done = desk.apply(desk.reports("items", report(True, "node-2")))
    assert done["not_reported"] == 1
    assert (shown("items", first), shown("items", second)) == (
        [(MONITOR, None)],
        [(MONITOR, "ping")],
    )
    registration = desk.registration("items", first)
    trail = desk.get("/audit-events", record_hid=registration["hid"])["items"]
    changes = {one["field"]: (one["old"], one["new"]) for one in trail[0]["changes"]}
    assert changes["status"] == ("registered", "not_reported")
    assert changes["own_admin_state"] == ("maintenance", None)
    assert records()["node-1"] == {
        **before["node-1"],
        "review": records()["node-1"]["review"],
    }


# --- S79: the catalog in the bundle --------------------------------------------------------


def test_s79_every_bundle_holds_the_catalog_by_which_a_tool_recognizes_a_model(
    admin: Desk, desk: Desk, tmp_path: Path
) -> None:
    monitor = admin.monitor()
    aliases = ["Cisco Systems", "Cisco Systems, Inc."]
    cisco = desk.post("/vendors", {"name": "Cisco", "aliases": aliases, "enterprise_number": 9})
    carrier = desk.vendor("Example Telecom")
    model = desk.entry(
        "C9300-48P",
        pid_aliases=["C9300-48P-A", "C9300-48P-E"],
        sys_object_ids=["1.3.6.1.4.1.9.1.2494"],
        model_name="Catalyst 9300",
        type="switch",
        function="access",
        description="a model for the shelf",
        end_of_sale="2030-01-31",
        est_value="18000.00",
    )
    desk.entry("C9500-48Y4C", review_status="unreviewed")
    named, unnamed = desk.entry("C9300-24P"), desk.entry("C9200-24P")
    drafted = desk.entry("C9500-24Y4C", record_status="draft")
    desk.entry("C9500-48Y4C-A", record_status="draft")
    for number, entry in ((1, named), (2, drafted)):
        switch = desk.post(
            "/items",
            {
                "catalog_entry_hid": entry["hid"],
                "serial_number": f"FCW0000X00{number}",
                "hostname": f"site2-sw-0{number}",
                "lifecycle_state": "Prod",
            },
        )
        desk.registered(monitor, item_hid=switch["hid"], external_id=f"node-{number}")
    for entry in (named, unnamed):
        desk.post(f"/catalog-entries/{entry['hid']}/retire", {"row_version": 1}, 200)

    whole, watched = desk.bundle(), desk.bundle(audience=monitor["short_name"])
    for name, bundle in (("whole", whole), ("monitor", watched)):
        held_to_the_contract(bundle, tmp_path / f"{name}.json")
        # 1.2.0 or later, the first that carries the catalog.
        assert [int(n) for n in bundle["contract_version"].split(".")] >= [1, 2, 0], name
    # The monitor has two devices, and the whole catalog all the same.
    assert [one["hostname"] for one in watched["devices"]] == ["site2-sw-01", "site2-sw-02"]
    assert (watched["vendors"], watched["catalog_entries"]) == (
        whole["vendors"],
        whole["catalog_entries"],
    )
    assert {one["name"]: one for one in whole["vendors"]} == {
        "Cisco": {
            "id": cisco["hid"],
            "hid": cisco["hid"],
            "name": "Cisco",
            "aliases": aliases,
            "enterprise_number": 9,
        },
        "Example Telecom": {
            "id": carrier["hid"],
            "hid": carrier["hid"],
            "name": "Example Telecom",
            "aliases": [],
            "enterprise_number": None,
        },
    }
    # Every active model, the one not yet reviewed too, and the retired one and the draft
    # that a switch names; not the retired one or the draft that nothing names.
    entries = {one["pid"]: one for one in whole["catalog_entries"]}
    assert set(entries) == {"C9300-48P", "C9500-48Y4C", "C9300-24P", "C9500-24Y4C"}
    assert entries["C9300-48P"] == {
        "id": model["hid"],
        "hid": model["hid"],
        "vendor_id": cisco["hid"],
        "pid": "C9300-48P",
        "pid_aliases": ["C9300-48P-A", "C9300-48P-E"],
        "model_name": "Catalyst 9300",
        "kind": "hardware",
        "type": "switch",
        "function": "access",
        # A model with no one platform it usually runs (P-393).
        "platform": None,
        "sys_object_ids": ["1.3.6.1.4.1.9.1.2494"],
    }
    assert (entries["C9500-48Y4C"]["pid_aliases"], entries["C9500-48Y4C"]["sys_object_ids"]) == (
        [],
        [],
    )
    assert watched["devices"][0]["catalog_entry_hid"] == entries["C9300-24P"]["id"] == named["hid"]
    assert watched["devices"][1]["catalog_entry_hid"] == entries["C9500-24Y4C"]["id"]


# --- S80: the platform of a model and of an item ---------------------------------------------


def test_s80_a_model_and_an_item_have_a_platform_that_the_files_and_every_bundle_carry(
    admin: Desk, desk: Desk, tmp_path: Path
) -> None:
    monitor = admin.monitor()
    # A model is given the platform cisco_ios, and a second model none.
    catalyst = desk.entry("C9300-48P", model_name="Catalyst 9300", platform="cisco_ios")
    nexus = desk.entry("N9K-C93180YC-FX", model_name="Nexus 93180YC-FX")
    assert (catalyst["platform"], nexus["platform"]) == ("cisco_ios", None)
    # A switch of each is registered with the monitor.
    switches = []
    for number, entry, hostname in ((1, catalyst, "site2-sw-01"), (2, nexus, "site2-nx-01")):
        switch = desk.post(
            "/items",
            {
                "catalog_entry_hid": entry["hid"],
                "serial_number": f"FCW0000X00{number}",
                "hostname": hostname,
                "lifecycle_state": "Prod",
            },
        )
        desk.registered(monitor, item_hid=switch["hid"], external_id=f"node-{number}")
        switches.append(switch)
    first, second = switches
    # The second is given its own platform, cisco_nxos.
    path = f"/items/{second['hid']}"
    own = desk.patch(path, {"row_version": desk.get(path)["row_version"], "platform": "cisco_nxos"})
    assert own["platform"] == "cisco_nxos"

    def platform(item: dict[str, Any]) -> tuple[str | None, str, str | None]:
        """The platform in force that the page of an item shows, and where it comes from."""
        found = desk.get(f"/items/{item['hid']}")["effective"]["platform"]
        return found["value"], found["source"], found["source_hid"]

    assert platform(first) == ("cisco_ios", "catalog", catalyst["hid"])
    assert platform(second) == ("cisco_nxos", "own", second["hid"])

    # A file of models and a file of items are written, and load back with no change.
    def exported(entity: str, **more: Any) -> str:
        response = desk.client.post("/exports", json={"entity": entity, "format": "csv", **more})
        assert response.status_code == 200, response.text
        return response.text

    models, items = exported("catalog_entries"), exported("items", include_sources=True)
    heads = next(csv.reader(io.StringIO(models)))
    assert heads.index("platform") == heads.index("function") + 1
    rows = {row["hostname"]: row for row in csv.DictReader(io.StringIO(items))}
    assert {name: (row["platform"], row["platform_source"]) for name, row in rows.items()} == {
        "site2-sw-01": ("cisco_ios", "catalog"),
        "site2-nx-01": ("cisco_nxos", "own"),
    }
    for entity, written in (("catalog_entries", models), ("items", items)):
        assert counts(desk.apply(desk.preview(entity, written))) == (0, 0, 2, 0, 0), entity
    assert platform(first) == ("cisco_ios", "catalog", catalyst["hid"])
    assert desk.get(f"/items/{first['hid']}")["platform"] is None

    # The bundle is written whole and for the monitor.
    whole, watched = desk.bundle(), desk.bundle(audience=monitor["short_name"])
    for name, bundle in (("whole", whole), ("monitor", watched)):
        held_to_the_contract(bundle, tmp_path / f"{name}.json")
        assert bundle["contract_version"] == "1.4.1", name
        entries = {one["pid"]: one["platform"] for one in bundle["catalog_entries"]}
        assert entries == {"C9300-48P": "cisco_ios", "N9K-C93180YC-FX": None}, name
        devices = {one["hostname"]: one["platform"] for one in bundle["devices"]}
        assert devices == {"site2-sw-01": "cisco_ios", "site2-nx-01": "cisco_nxos"}, name

    # A platform that is not on the list is refused at the field.
    for kind, record in (("items", first), ("catalog-entries", nexus)):
        where = f"/{kind}/{record['hid']}"
        body = {"row_version": desk.get(where)["row_version"], "platform": "cisco_xe"}
        assert set(desk.refused(where, body, "PATCH")) == {"platform"}, kind
