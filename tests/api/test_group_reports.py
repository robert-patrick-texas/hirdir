"""A file of device groups as what a tool reports (P-333): a stack is one device to a
monitor, is found by the monitor's own identifier, and is marked where it is reported no
more, as an item is."""

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api import test_cli
from tests.api.inventory import Maker, errors
from tests.api.test_files import Files, changes, counts, table
from tests.api.test_what_a_tool_reports import SYSTEM, _system

# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def switches(make: Maker) -> list[dict[str, Any]]:
    return make.switches(make.entry(make.vendor()), "site2-sw", 4)


def lines(*rows: str) -> str:
    return "\n".join(rows) + "\n"


def register(
    make: Maker, system: dict[str, Any], group: dict[str, Any], external_id: str | None, **more: Any
) -> dict[str, Any]:
    body = {"system_hid": system["hid"], "group_hid": group["hid"], "external_id": external_id}
    return make.post("/registrations", {**body, **more})


def registration(make: Maker, system: dict[str, Any], group: dict[str, Any]) -> dict[str, Any]:
    found = make.get(f"/device-groups/{group['hid']}")["registrations"]
    shown = next(one for one in found if one["system"]["hid"] == system["hid"])
    return make.get(f"/registrations/{shown['hid']}")


def retire(make: Maker, group: dict[str, Any]) -> None:
    now = make.get(f"/device-groups/{group['hid']}")
    make.post(f"/device-groups/{group['hid']}/retire", {"row_version": now["row_version"]}, 200)


# --- how a row finds its group -------------------------------------------------------


def test_a_row_finds_its_stack_by_the_identifier_whatever_it_is_called(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    system = _system(make)
    stack, other = make.stack("site2-stack-a", switches[:2]), make.stack("site2-stack-b", [])
    register(make, system, stack, "node-1")
    text = lines(
        "external_id,name,observed_status", "node-1,,online", "node-2,site2-stack-b,online"
    )

    preview = files.preview("device_groups", text, system=SYSTEM, mode="update")

    first, second = preview["rows"]
    assert (first["record_hid"], changes(first)) == (
        stack["hid"],
        {"observed_status": (None, "online")},
    )
    # One that is matched as any row is registered by it, in the file's own words.
    assert (second["record_hid"], changes(second)) == (
        other["hid"],
        {
            "observed_status": (None, "online"),
            "external_id": (None, "node-2"),
            "registration": (None, "registered"),
        },
    )
    job = files.apply(preview)
    assert make.get(f"/device-groups/{stack['hid']}")["observed_status"] == "online"
    for group, ident in ((stack, "node-1"), (other, "node-2")):
        now = registration(make, system, group)
        assert (now["status"], now["external_id"]) == ("registered", ident)
        assert now["confirmed_at"] is not None
    [applied] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply")
    assert {"field": "confirmed", "old": None, "new": 1} in applied["changes"]

    # Loaded again, nothing changes but when the system last agreed.
    again = files.preview("device_groups", text.replace(",online", ","), system=SYSTEM)
    assert counts(again["job"]) == (0, 0, 2, 0)


def test_a_group_is_found_by_its_name_and_only_then_by_its_host_name(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    named = make.stack("site2-stack-a", [], hostname="site2-sw-core")
    other = make.stack("site2-stack-b", [], hostname="site2-sw-edge")
    cluster = make.group("site2-cluster", "cluster", [], hostname="site2-fw")
    text = lines(
        "name,hostname,observed_status",
        # The name decides, whatever the host name says.
        "site2-stack-a,site2-sw-edge,online",
        ",site2-FW,online",
        ",site2-sw-none,online",
    )

    preview = files.preview("device_groups", text, system=_system(make)["hid"], mode="update")

    assert [row["record_hid"] for row in preview["rows"]] == [named["hid"], cluster["hid"], None]
    assert [row["outcome"] for row in preview["rows"]] == ["update", "update", "unmatched"]
    assert preview["unmatched_first"] == [{"row": 3, "key": "site2-sw-none", "note": None}]
    assert other["hid"]


def test_a_host_name_finds_no_retired_group_none_of_another_type_and_never_one_of_two(
    make: Maker, files: Files
) -> None:
    retire(make, make.stack("site2-stack-old", [], hostname="site2-sw-old"))
    make.group("site2-labs", "custom", [], hostname="site2-sw-lab")
    for name in ("site2-stack-a", "site2-stack-b"):
        make.stack(name, [], hostname="site2-sw-core")
    text = lines(
        "hostname,observed_status",
        *(f"{one},online" for one in ("site2-sw-old", "site2-sw-lab", "site2-sw-core")),
    )

    preview = files.preview("device_groups", text, system=_system(make)["hid"], mode="update")

    assert [row["outcome"] for row in preview["rows"]] == ["unmatched", "unmatched", "rejected"]
    [reason] = preview["rows"][2]["reasons"]
    assert reason["field"] == "hostname"
    assert "more than one" in reason["message"]


def test_a_host_name_finds_no_group_in_a_file_that_no_system_reports(
    make: Maker, files: Files
) -> None:
    stack = make.stack("site2-stack-a", [], hostname="site2-sw-core")
    before = make.get(f"/device-groups/{stack['hid']}")
    text = "name,type,hostname\nsite2-cluster,cluster,site2-sw-core\n"

    # A row with a name of its own is a group of its own, and renames and retypes no other.
    files.load("device_groups", text)

    assert make.get(f"/device-groups/{stack['hid']}") == before
    assert make.get("/device-groups", limit=1)["total"] == 2
    unnamed = files.preview(
        "device_groups", "hostname,observed_status\nsite2-sw-core,online\n", mode="update"
    )
    assert unnamed["rows"][0]["outcome"] == "unmatched"


def test_the_errors_of_an_identifier_are_those_of_an_item(make: Maker, files: Files) -> None:
    system = _system(make)
    one, two, old = (make.stack(f"site2-stack-{name}", []) for name in ("a", "b", "c"))
    register(make, system, one, "node-1")
    register(make, system, two, "node-2")
    register(make, system, old, "node-3")
    retire(make, old)
    text = lines(
        "hid,external_id,name,observed_status",
        # The identifier of another group, and a group known under another identifier.
        f"{one['hid']},node-2,,online",
        ",node-9,site2-stack-b,online",
        ",node-3,,online",
    )

    preview = files.preview("device_groups", text, system=SYSTEM, mode="update")

    assert [row["outcome"] for row in preview["rows"]] == ["rejected"] * 3
    said = [row["reasons"][0] for row in preview["rows"]]
    assert {reason["field"] for reason in said} == {"external_id"}
    assert (
        said[0]["message"]
        == "the device group site2-stack-b is registered with the system under this"
    )
    assert (
        "the device group this row finds is registered with the system as node-2"
        in (said[1]["message"])
    )
    # A file that makes nothing makes no new group in its place either (P-363).
    assert said[2]["message"] == "the device group site2-stack-c is retired: bring it back first"


def test_a_removed_registration_of_a_stack_stays_removed(make: Maker, files: Files) -> None:
    system = _system(make)
    stack = make.stack("site2-stack-a", [])
    register(make, system, stack, "node-1", status="removed")
    before = registration(make, system, stack)

    preview = files.preview(
        "device_groups", "external_id,observed_status\nnode-1,online\n", system=SYSTEM
    )

    [row] = preview["rows"]
    assert (row["outcome"], row["record_hid"]) == ("update", stack["hid"])
    assert "is removed, and stays so" in row["notes"][0]
    files.apply(preview)
    assert registration(make, system, stack) == before


def test_what_a_file_of_groups_read_from_a_system_needs(make: Maker, files: Files) -> None:
    _system(make)
    text = "external_id,name\nnode-1,site2-stack-a\n"
    assert "external_id" in errors(files.preview("device_groups", text, 422))
    refused = files.preview("device_group_members", "group,item\na,b\n", 422, system=SYSTEM)
    assert errors(refused) == {"system": "a file of items or of device groups only"}


# --- what a tool reports no more -----------------------------------------------------


def test_each_complete_file_marks_its_own_kind_alone(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    system = _system(make)
    there, gone = make.stack("site2-stack-a", []), make.stack("site2-stack-b", [])
    for group, ident in ((there, "node-1"), (gone, "node-2")):
        register(make, system, group, ident)
    for item, ident in ((switches[0], "node-3"), (switches[1], "node-4")):
        body = {"system_hid": system["hid"], "item_hid": item["hid"], "external_id": ident}
        make.post("/registrations", body)

    def statuses() -> dict[str, str]:
        listed = make.get("/registrations")["items"]
        return {one["external_id"]: one["status"] for one in listed}

    preview = files.preview(
        "device_groups",
        "external_id\nnode-1\nnode-9\n",
        system=SYSTEM,
        mode="update",
        complete="true",
    )
    assert (preview["job"]["not_reported"], preview["job"]["unmatched"]) == (1, 1)
    first = [{"hid": gone["hid"], "label": "site2-stack-b"}]
    assert preview["not_reported_first"] == first
    assert files.apply(preview)["not_reported"] == 1
    assert statuses() == {
        "node-1": "registered",
        "node-2": "not_reported",
        "node-3": "registered",
        "node-4": "registered",
    }
    files.load("items", "external_id\nnode-3\n", system=SYSTEM, complete="true")
    assert statuses()["node-4"] == "not_reported"
    assert statuses()["node-1"] == "registered"


def test_a_group_reported_no_more_is_to_be_looked_at_and_the_list_finds_it(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    gone, there, old = (make.stack(f"site2-stack-{name}", []) for name in ("b", "a", "c"))
    register(make, system, gone, "node-1", status="not_reported")
    register(make, system, there, "node-2")
    register(make, system, old, "node-3", status="not_reported")
    retire(make, old)
    about = {"hid": system["hid"], "record_type": "external_system", "label": SYSTEM}

    assert make.get(f"/device-groups/{gone['hid']}")["review"] == [
        {"reason": "not_reported", "about": about}
    ]
    assert make.get(f"/device-groups/{there['hid']}")["review"] == []
    # A retired group has none, as a retired item.
    assert make.get(f"/device-groups/{old['hid']}")["review"] == []

    def listed(filter_: str, **more: Any) -> list[str]:
        page = make.get("/device-groups", filter=filter_, include_archived="true", **more)
        return [group["name"] for group in page["items"]]

    assert listed("review:eq:not_reported") == ["site2-stack-b"]
    assert listed("review:empty:false") == ["site2-stack-b"]
    assert listed("review:empty:true") == ["site2-stack-a", "site2-stack-c"]
    assert listed("name:prefix:site2-", sort="review")[0] == "site2-stack-b"
    written = table(files.export("device_groups", columns=["name", "review"]))
    assert {row["name"]: row["review"] for row in written} == {
        "site2-stack-a": "",
        "site2-stack-b": "not_reported",
    }


# --- the master that is seen ---------------------------------------------------------


def test_the_master_seen_is_recorded_where_it_is_a_current_member(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    stack = make.stack("site2-stack-a", switches[:2])
    serial = switches[1]["serial_number"]
    text = lines(
        "name,observed_master,master_observed_at",
        f"site2-stack-a,{serial},2026-12-01T10:00:00Z",
    )

    preview = files.preview("device_groups", text, mode="update")

    assert changes(preview["rows"][0]) == {
        "observed_master": (None, serial),
        "master_observed_at": (None, "2026-12-01T10:00:00Z"),
    }
    files.apply(preview)
    seen = make.get(f"/device-groups/{stack['hid']}")
    assert (seen["observed_master"]["hid"], seen["master_observed_at"]) == (
        switches[1]["hid"],
        "2026-12-01T10:00:00Z",
    )
    # One event of the group holds it, and the same file again changes nothing.
    assert len(make.audit(record_hid=stack["hid"], action="update")) == 1
    assert counts(files.preview("device_groups", text)["job"]) == (0, 0, 1, 0)
    asked = table(files.export("device_groups", columns=["name", "observed_master"]))
    assert asked[0]["observed_master"] == serial
    assert "observed_master" not in table(files.export("device_groups"))[0]
    # Cleared, the moment goes with it.
    files.load("device_groups", "name,observed_master\nsite2-stack-a,!clear\n")
    cleared = make.get(f"/device-groups/{stack['hid']}")
    assert (cleared["observed_master"], cleared["master_observed_at"]) == (None, None)


def test_a_master_seen_that_is_no_current_member_is_left_out_with_a_note(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    stack = make.stack("site2-stack-a", switches[:2])
    first = switches[0]["serial_number"]
    files.load(
        "device_groups",
        f"name,observed_master,master_observed_at\nsite2-stack-a,{first},2026-12-01T10:00:00Z\n",
    )

    # A switch on record that is in no stack, and one that hirdir does not have.
    for named in (switches[2]["serial_number"], "FCW0000X999"):
        text = lines(
            "name,observed_master,master_observed_at,observed_status,expected_members",
            f"site2-stack-a,{named},2026-12-02T10:00:00Z,online,2",
        )
        preview = files.preview("device_groups", text, mode="update")
        [row] = preview["rows"]
        assert row["notes"] == [
            f"{named} is seen as its master, and is no current member of it: the master on "
            "record is left as it is"
        ]
        assert "observed_master" not in changes(row)
        assert "master_observed_at" not in changes(row)
        assert row["outcome"] in ("update", "unchanged")
        files.apply(preview)
        now = make.get(f"/device-groups/{stack['hid']}")
        assert now["observed_master"]["hid"] == switches[0]["hid"]
        assert now["master_observed_at"] == "2026-12-01T10:00:00Z"
        # The rest of the row stands.
        assert (now["observed_status"], now["expected_members"]) == ("online", 2)


def test_a_new_stack_has_no_member_yet_and_a_cluster_no_master(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    make.group("site2-cluster", "cluster", [(switches[0], "active")])
    serial = switches[0]["serial_number"]
    text = lines(
        "name,type,observed_master",
        f"site2-stack-new,stack,{serial}",
        f"site2-cluster,,{serial}",
        f"site2-cluster-new,cluster,{serial}",
    )

    preview = files.preview("device_groups", text)

    new, cluster, other = preview["rows"]
    assert (new["outcome"], len(new["notes"])) == ("create", 1)
    for row in (cluster, other):
        assert row["outcome"] == "rejected"
        assert [reason["field"] for reason in row["reasons"]] == ["observed_master"]
    alone = files.preview(
        "device_groups", "name,master_observed_at\nsite2-cluster,2026-12-01T10:00:00Z\n"
    )
    assert alone["rows"][0]["reasons"] == [
        {"field": "master_observed_at", "message": "give observed_master with it"}
    ]


# --- the command line ----------------------------------------------------------------


def test_the_command_loads_a_report_of_groups_and_shows_what_is_to_be_looked_at(
    run: Any, make: Maker, tmp_path: Path
) -> None:
    system = _system(make)
    there, gone = make.stack("site2-stack-a", []), make.stack("site2-stack-b", [])
    register(make, system, there, "node-1")
    register(make, system, gone, "node-2")
    report = tmp_path / "stacks.csv"
    report.write_text("external_id,observed_status\nnode-1,online\n")

    applied = run(
        "import", str(report), "--entity", "device_groups", "--system", SYSTEM,
        "--mode", "update", "--complete", "--apply",
    )  # fmt: skip

    assert "0 unmatched, 1 marked not reported" in applied.stderr
    shown = run("groups", "show", "site2-stack-b").stdout
    assert f"a system it is registered with reports it no more: {SYSTEM}" in shown
    assert "to_review" not in run("groups", "show", "site2-stack-a").stdout


# --- an identifier that is another kind of record's ----------------------------------


@pytest.fixture
def core(make: Maker, switches: list[dict[str, Any]]) -> dict[str, Any]:
    """A stack made of a switch that a system knew as node-7, which the stack then has;
    the switch is then replaced, and has left."""
    system = _system(make)
    left, came = switches[:2]
    body = {"system_hid": system["hid"], "item_hid": left["hid"], "external_id": "node-7"}
    make.post("/registrations", body)
    stack = make.post(
        f"/items/{left['hid']}/make-stack", {"row_version": left["row_version"], "name": "core"}
    )
    now = make.get(f"/items/{left['hid']}")
    make.post(
        f"/items/{left['hid']}/replace",
        {"row_version": now["row_version"], "reason": "rma", "new_item_hid": came["hid"]},
    )
    return {"system": system, "stack": stack, "left": left, "came": came}


IS_A_GROUP = (
    "the device group core is registered with the system under this: what the system reports "
    "of it goes in a file of device groups"
)


def test_the_identifier_of_a_stack_finds_no_switch_that_had_it_before(
    make: Maker, files: Files, core: dict[str, Any], switches: list[dict[str, Any]]
) -> None:
    system, left, other = core["system"], core["left"], switches[2]
    for item, ident in ((other, "node-8"), (switches[3], "node-9")):
        body = {"system_hid": system["hid"], "item_hid": item["hid"], "external_id": ident}
        make.post("/registrations", body)
    before = make.get(f"/items/{left['hid']}")
    text = lines(
        "external_id,hostname,observed_status",
        "node-7,core-renamed,unreachable",
        "node-8,,online",
    )

    preview = files.preview("items", text, system=SYSTEM, mode="update", complete="true")

    # A tool that sends all it has as items is told which of them are groups here, and one
    # of those holds back nothing of the rest.
    first, second = preview["rows"]
    assert (first["outcome"], first["record_hid"], first["changes"]) == ("unmatched", None, [])
    assert first["notes"] == [IS_A_GROUP]
    assert preview["unmatched_first"] == [{"row": 1, "key": "core-renamed", "note": IS_A_GROUP}]
    assert second["outcome"] == "update"
    job = files.apply(preview)
    assert (job["applied"], job["unmatched"], job["not_reported"]) == (1, 1, 1)
    assert make.get(f"/items/{left['hid']}") == before
    assert registration(make, system, core["stack"])["status"] == "registered"

    # In a mode that makes what is not there, it is an error, and makes no second record.
    made = files.preview("items", text, system=SYSTEM)
    assert [row["outcome"] for row in made["rows"]] == ["rejected", "unchanged"]
    assert made["rows"][0]["reasons"] == [{"field": "external_id", "message": IS_A_GROUP}]


@pytest.mark.parametrize("by", ["hid", "hostname"])
def test_a_member_is_not_registered_under_the_identifier_of_its_stack(
    make: Maker, files: Files, core: dict[str, Any], by: str
) -> None:
    came = make.get(f"/items/{core['came']['hid']}")
    if not came["hostname"]:
        came = make.patch(
            f"/items/{came['hid']}", {"row_version": came["row_version"], "hostname": "site2-sw-x"}
        )
    text = lines(f"external_id,{by},observed_status", f"node-7,{came[by]},online")

    updating = files.preview("items", text, system=SYSTEM, mode="update")
    making = files.preview("items", text, system=SYSTEM)

    assert [row["outcome"] for row in updating["rows"]] == ["unmatched"]
    assert updating["job"]["unmatched"] == 1
    assert [row["outcome"] for row in making["rows"]] == ["rejected"]
    files.apply(updating)
    now = make.get(f"/items/{came['hid']}")
    assert (now["registrations"], now["observed_status"]) == ([], None)


def test_the_identifier_of_an_item_finds_no_stack(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    system = _system(make)
    body = {"system_hid": system["hid"], "item_hid": switches[0]["hid"], "external_id": "node-1"}
    make.post("/registrations", body)
    stack = make.stack("site2-stack-a", [])
    text = lines("external_id,name,observed_status", "node-1,site2-stack-a,online")
    said = (
        "the item site2-sw-01 is registered with the system under this: what the system "
        "reports of it goes in a file of items"
    )

    updating = files.preview("device_groups", text, system=SYSTEM, mode="update")
    making = files.preview("device_groups", text, system=SYSTEM)

    assert (updating["rows"][0]["outcome"], updating["rows"][0]["notes"]) == ("unmatched", [said])
    # The list of such rows says it beside what the row named.
    assert [one["note"] for one in updating["unmatched_first"]] == [said]
    assert [one["note"] for one in updating["job"]["unmatched_first"]] == [said]
    assert making["rows"][0]["reasons"] == [{"field": "external_id", "message": said}]
    assert make.get(f"/device-groups/{stack['hid']}")["registrations"] == []


def test_a_stack_that_a_person_cleared_leaves_its_identifier_to_no_switch_before_it(
    make: Maker, files: Files, core: dict[str, Any]
) -> None:
    held = registration(make, core["system"], core["stack"])
    make.patch(
        f"/registrations/{held['hid']}", {"row_version": held["row_version"], "status": "removed"}
    )

    preview = files.preview(
        "items", "external_id,observed_status\nnode-7,online\n", system=SYSTEM, mode="update"
    )

    # The last to have it was the stack: what is reported under it is not of the switch.
    assert preview["rows"][0]["outcome"] == "unmatched"


def test_an_identifier_that_an_item_and_a_stack_both_have_is_an_error_in_every_mode(
    make: Maker, files: Files, switches: list[dict[str, Any]]
) -> None:
    system = _system(make)
    body = {"system_hid": system["hid"], "item_hid": switches[0]["hid"], "external_id": "node-1"}
    make.post("/registrations", body)
    # A person is refused the second (P-349): a file of registrations brings it.
    make.stack("site2-stack-a", [])
    rows = f"system,group,external_id\n{SYSTEM},site2-stack-a,node-1\n"
    files.apply(files.preview("registrations", rows))

    for entity in ("items", "device_groups"):
        for mode in ("update", "upsert"):
            preview = files.preview(
                entity, "external_id,observed_status\nnode-1,online\n", system=SYSTEM, mode=mode
            )
            [row] = preview["rows"]
            assert row["outcome"] == "rejected"
            [reason] = row["reasons"]
            assert reason["field"] == "external_id"
            assert "the item site2-sw-01 and the device group site2-stack-a" in reason["message"]
