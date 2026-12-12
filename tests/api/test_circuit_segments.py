"""The segments of a circuit's path (P-347), through the API and in files: one carrier with
several, each told from another by its ID, its role or its side; how a row of a file finds
its segment; and what counted a carrier once counting it once still."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import errors
from tests.api.test_circuits import Desk
from tests.api.test_files import Files, changes, counts, table


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    return Desk(client, inventory)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def carriers(desk: Desk) -> dict[str, str]:
    """The HIDs of a primary carrier, a local carrier and a data centre."""
    named = {
        "telecom": "Example Telecom",
        "local": "Example Local Exchange",
        "colo": "Example Colocation",
    }
    return {key: desk.vendor(name)["hid"] for key, name in named.items()}


@pytest.fixture
def circuit(desk: Desk, carriers: dict[str, str]) -> dict[str, Any]:
    """A circuit between two sites, of the primary carrier, which calls it T-100."""
    places = desk.places()
    return desk.circuit(
        "Site-2 to Site-3",
        enterprise_circuit_id="EC-0007",
        a_location_hid=places["room"]["hid"],
        z_location_hid=places["annex"]["hid"],
        carrier_hid=carriers["telecom"],
        carrier_circuit_id="T-100",
    )


def _other(desk: Desk, circuit: dict[str, Any], name: str, **fields: Any) -> dict[str, Any]:
    return desk.circuit(name, a_location_hid=circuit["a_location_hid"], z_note="x", **fields)


def _segment(
    desk: Desk, circuit: dict[str, Any], vendor_hid: str | None, role: str, **fields: Any
) -> dict[str, Any]:
    named = {} if vendor_hid is None else {"vendor_hid": vendor_hid}
    return desk.part(circuit, "carriers", {**named, "role": role, **fields})


def _refused(
    desk: Desk, circuit: dict[str, Any], vendor_hid: str, role: str, expect: int = 409, **more: Any
) -> dict[str, str]:
    body = {"vendor_hid": vendor_hid, "role": role, **more}
    return errors(desk.part(circuit, "carriers", body, expect))


def _change(desk: Desk, segment: dict[str, Any], expect: int = 200, **fields: Any) -> Any:
    path = f"/circuits/{segment['circuit_hid']}/carriers/{segment['hid']}"
    return desk.patch(path, {"row_version": segment["row_version"], **fields}, expect)


# --- one carrier, several segments ---------------------------------------------------


def test_one_carrier_has_the_last_mile_at_both_ends_and_a_twin_with_no_id_is_refused(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    local, colo = carriers["local"], carriers["colo"]
    first = _segment(desk, circuit, local, "last_mile", side="a", carrier_circuit_id="LEC-1")
    assert (first["side"], first["priority"]) == ("a", 1)
    _segment(desk, circuit, local, "last_mile", side="z", carrier_circuit_id="LEC-2")
    _segment(desk, circuit, colo, "cross_connect", side="z")
    # Another role, or no side, is another segment, with an ID or without.
    _segment(desk, circuit, local, "transit")
    _segment(desk, circuit, local, "last_mile")
    shown = desk.again(circuit)["carriers"]
    assert [
        (one["vendor"], one["role"], one["side"], one["carrier_circuit_id"]) for one in shown
    ] == [
        ("Example Local Exchange", "last_mile", "a", "LEC-1"),
        ("Example Local Exchange", "last_mile", "z", "LEC-2"),
        ("Example Colocation", "cross_connect", "z", None),
        ("Example Local Exchange", "transit", None, None),
        ("Example Local Exchange", "last_mile", None, None),
    ]
    # A second one alike with no ID to tell it by is a twin, whether or not the first has
    # one, and so is one with an ID beside a first that has none.
    for vendor, role, side, given in (
        (colo, "cross_connect", "z", None),
        (local, "last_mile", "a", None),
        (colo, "cross_connect", "z", "XC-2"),
        (local, "last_mile", None, None),
    ):
        assert "carrier_circuit_id" in _refused(
            desk, circuit, vendor, role, side=side, carrier_circuit_id=given
        )
    # Two alike, each with its ID, are two segments.
    _segment(desk, circuit, local, "last_mile", side="a", carrier_circuit_id="LEC-3")
    assert len(desk.again(circuit)["carriers"]) == 6
    assert "side" in _refused(desk, circuit, local, "last_mile", 422, side="b")


def test_a_blank_priority_of_a_segment_is_refused_and_not_passed_over(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    segment = _segment(desk, circuit, carriers["local"], "last_mile", side="a")
    assert "priority" in errors(_change(desk, segment, 422, priority=None))
    assert _change(desk, segment, priority=4)["priority"] == 4


def test_a_change_makes_no_twin_and_what_it_was_is_on_record(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    local = carriers["local"]
    first = _segment(desk, circuit, local, "last_mile", side="a", carrier_circuit_id="LEC-1")
    second = _segment(desk, circuit, local, "last_mile", side="z")
    assert "carrier_circuit_id" in errors(_change(desk, second, 409, side="a"))
    assert "carrier_circuit_id" in errors(_change(desk, second, 409, carrier_circuit_id="lec-1"))
    moved = _change(desk, second, side="a", carrier_circuit_id="LEC-2")
    assert (moved["side"], moved["carrier_circuit_id"]) == ("a", "LEC-2")
    assert "carrier_circuit_id" in errors(_change(desk, first, 409, carrier_circuit_id=None))
    # With another role it is told by that, and its ID may go; its own ID is no twin's.
    other = _change(desk, first, role="transit", carrier_circuit_id=None)
    assert (other["role"], other["carrier_circuit_id"]) == ("transit", None)
    assert _change(desk, moved, notes="In the basement")["notes"] == "In the basement"
    event = desk.audit(record_type="circuit_carrier", record_hid=second["hid"])[1]
    assert {"field": "side", "old": "z", "new": "a"} in event["changes"]
    blank = _change(desk, other, side=None)
    assert blank["side"] is None


def test_a_segment_with_no_carrier_named_is_the_primary_carriers(
    desk: Desk, circuit: dict[str, Any]
) -> None:
    made = _segment(desk, circuit, None, "last_mile", side="a")
    assert made["vendor"] == "Example Telecom"
    nobody = _other(desk, circuit, "Dark fiber")
    refused = desk.part(nobody, "carriers", {"role": "last_mile"}, 422)
    assert "vendor_hid" in errors(refused)
    # A change names the carrier, or leaves it.
    assert "vendor_hid" in errors(_change(desk, made, 422, vendor_hid=None))


def test_an_id_is_one_circuits_and_a_segment_of_the_primary_carrier_may_have_it(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    telecom, local = carriers["telecom"], carriers["local"]
    own = _segment(desk, circuit, telecom, "last_mile", side="a", carrier_circuit_id="t-100")
    _segment(desk, circuit, local, "last_mile", side="z", carrier_circuit_id="LEC-1")
    # Two segments of one circuit do not share it.
    again = _refused(desk, circuit, telecom, "transit", carrier_circuit_id="T-100")
    assert "another segment" in again["carrier_circuit_id"]
    # Nor does another circuit have it, as its own or as a segment's.
    second = _other(desk, circuit, "Second", carrier_hid=telecom)
    for vendor, given in ((telecom, "T-100"), (local, "lec-1")):
        refused = _refused(desk, second, vendor, "other", carrier_circuit_id=given)
        assert "another circuit" in refused["carrier_circuit_id"]
    for vendor, given in ((telecom, "T-100"), (local, "LEC-1")):
        body = {"row_version": second["row_version"], "carrier_hid": vendor}
        refused = desk.patch(
            f"/circuits/{second['hid']}", {**body, "carrier_circuit_id": given}, 409
        )
        assert "carrier_circuit_id" in errors(refused)
        # It names the circuit in words: its HID is in `existing` alone.
        assert refused["detail"] == "this carrier gives circuit EC-0007 this ID already"
        assert refused["existing"]["hid"] == circuit["hid"]
    # The circuit may lose its ID and take it again from its own segment.
    shown = desk.again(circuit)
    for given in (None, "T-100"):
        shown = desk.patch(
            f"/circuits/{circuit['hid']}",
            {"row_version": shown["row_version"], "carrier_circuit_id": given},
        )
    assert _change(desk, own, notes="x")["carrier_circuit_id"] == "t-100"


def test_a_carrier_of_a_segment_may_become_the_primary_one(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    _segment(desk, circuit, carriers["local"], "last_mile", side="a")
    changed = desk.patch(
        f"/circuits/{circuit['hid']}",
        {
            "row_version": circuit["row_version"],
            "carrier_hid": carriers["local"],
            "carrier_circuit_id": None,
        },
    )
    assert changed["carrier"]["name"] == "Example Local Exchange"
    assert [one["vendor"] for one in changed["carriers"]] == ["Example Local Exchange"]


def test_a_cost_line_holds_its_carrier_to_the_circuit_by_any_part_it_has(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    telecom, local = carriers["telecom"], carriers["local"]
    first = _segment(desk, circuit, local, "last_mile", side="a")
    second = _segment(desk, circuit, local, "last_mile", side="z")
    for description, vendor in (("Loop", local), ("Port", telecom)):
        desk.part(
            circuit,
            "costs",
            {"description": description, "monthly_cost": "100", "vendor_hid": vendor},
        )
    # One of two segments may go, or be another carrier's: the line is the other's still.
    other = _change(desk, first, vendor_hid=carriers["colo"])
    path = f"/circuits/{circuit['hid']}/carriers"
    assert "vendor_hid" in errors(_change(desk, second, 422, vendor_hid=carriers["colo"]))
    assert "vendor_hid" in errors(desk.refused_delete(f"{path}/{second['hid']}", 409))
    back = _change(desk, other, vendor_hid=local)
    desk.delete(f"{path}/{second['hid']}")
    assert "vendor_hid" in errors(desk.refused_delete(f"{path}/{back['hid']}", 409))
    # So it is with the primary carrier that a line names.
    body = {"carrier_hid": None, "carrier_circuit_id": None}
    version = desk.again(circuit)["row_version"]
    refused = desk.patch(f"/circuits/{circuit['hid']}", {"row_version": version, **body}, 422)
    assert "carrier_hid" in errors(refused)
    own = _segment(desk, circuit, telecom, "last_mile", side="z")
    assert desk.patch(f"/circuits/{circuit['hid']}", {"row_version": version, **body})
    assert "vendor_hid" in errors(desk.refused_delete(f"{path}/{own['hid']}", 409))


# --- a carrier with two segments is listed and counted once --------------------------


def test_a_carrier_with_several_segments_is_listed_and_counted_once(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    telecom, local = carriers["telecom"], carriers["local"]
    _other(desk, circuit, "Alone", carrier_hid=local, carrier_circuit_id="LEC-0")
    for side, given in (("a", "LEC-1"), ("z", "LEC-2")):
        _segment(desk, circuit, local, "last_mile", side=side, carrier_circuit_id=given)
    _segment(desk, circuit, telecom, "transit")
    for description, vendor in (("Loop, A side", local), ("Loop, Z side", local)):
        body = {"description": description, "monthly_cost": "100", "vendor_hid": vendor}
        desk.part(circuit, "costs", body)
    for hid, names in (
        (local, ["Alone", "Site-2 to Site-3"]),
        (telecom, ["Site-2 to Site-3"]),
    ):
        listed = desk.get("/circuits", filter=f"carriers.vendor_hid:eq:{hid}")
        assert [row["name"] for row in listed["items"]] == names
        assert listed["total"] == len(names)
    assert desk.names(filter="carriers.carrier_circuit_id:prefix:LEC-") == [
        "Alone",
        "Site-2 to Site-3",
    ]
    assert desk.names(sort="carriers.carrier_circuit_id") == ["Alone", "Site-2 to Site-3"]
    # A carrier's row of what circuits cost has the circuit once, and both its lines.
    report = desk.get("/reports/circuit-costs", by="carrier")
    rows = {row["label"]: (row["circuits"], row["monthly_cost"]) for row in report["rows"]}
    assert rows["Example Local Exchange"] == (2, "200.00")
    # The contacts of the circuit are its primary carrier's, and no segment's.
    for vendor, name in ((telecom, "Kim Lee"), (local, "Sam Roe")):
        person = desk.post("/contacts", {"name": name})
        body = {"contact_hid": person["hid"], "role": "support_contact"}
        desk.post(f"/vendors/{vendor}/contacts", body)
    support = desk.again(circuit)["effective"]["support_contacts"]
    assert [one["contact"]["name"] for one in support["value"]] == ["Kim Lee"]


def test_circuits_are_found_by_the_side_of_a_segment(
    desk: Desk, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    second = _other(desk, circuit, "Second", carrier_hid=carriers["telecom"])
    _segment(desk, circuit, carriers["local"], "last_mile", side="a", carrier_circuit_id="1")
    _segment(desk, circuit, carriers["local"], "last_mile", side="z", carrier_circuit_id="2")
    _segment(desk, second, carriers["local"], "last_mile", side="z")
    _other(desk, circuit, "Third", carrier_hid=carriers["telecom"])
    both = ["Second", "Site-2 to Site-3"]
    assert desk.names(filter="carriers.side:eq:a") == ["Site-2 to Site-3"]
    assert desk.names(filter="carriers.side:eq:z") == both
    assert desk.names(filter="carriers.side:empty:true") == ["Third"]
    assert desk.names(sort="carriers.side,name") == ["Site-2 to Site-3", "Second", "Third"]


# --- in files ------------------------------------------------------------------------

HEAD = "circuit,vendor,role,side,carrier_circuit_id,notes"


def test_a_row_finds_its_segment_by_its_id_and_then_by_what_it_is(
    desk: Desk, files: Files, circuit: dict[str, Any]
) -> None:
    text = (
        f"{HEAD}\n"
        "EC-0007,Example Local Exchange,last_mile,a,LEC-1,\n"
        "EC-0007,Example Local Exchange,last_mile,z,LEC-2,\n"
        "EC-0007,Example Colocation,cross_connect,z,,\n"
        "EC-0007,,transit,,,\n"
    )
    made = files.preview("circuit_carriers", text)
    assert counts(made["job"]) == (4, 0, 0, 0), made["rows"]
    files.apply(made)
    shown = desk.again(circuit)["carriers"]
    # A row that names no carrier is a segment of the primary one.
    assert [(one["vendor"], one["role"], one["side"]) for one in shown] == [
        ("Example Local Exchange", "last_mile", "a"),
        ("Example Local Exchange", "last_mile", "z"),
        ("Example Colocation", "cross_connect", "z"),
        ("Example Telecom", "transit", None),
    ]
    again = files.preview("circuit_carriers", text)
    assert counts(again["job"]) == (0, 0, 4, 0), again["rows"]

    found = files.preview(
        "circuit_carriers",
        f"{HEAD}\n"
        # By its carrier and its ID, whatever else the row says of it, and with no circuit.
        "EC-0007,Example Local Exchange,local_exchange,z,LEC-1,\n"
        ",Example Local Exchange,,,LEC-2,found\n"
        # One alike that has no ID takes the row's: it is the ID that was not known yet.
        "EC-0007,Example Colocation,Cross_Connect,z,XC-9,\n",
    )
    assert [(row["outcome"], changes(row)) for row in found["rows"]] == [
        ("update", {"role": ("last_mile", "local_exchange"), "side": ("a", "z")}),
        ("update", {"notes": (None, "found")}),
        ("update", {"carrier_circuit_id": (None, "XC-9")}),
    ]
    files.apply(found)
    # A row with no ID finds the one segment alike, whatever ID that has; one with an ID
    # that the one alike does not have is another segment; a blank side is neither side.
    more = files.preview(
        "circuit_carriers",
        f"{HEAD}\n"
        "EC-0007,Example Colocation,cross_connect,z,,meet-me room\n"
        "EC-0007,Example Colocation,cross_connect,a,XC-7,\n"
        "EC-0007,Example Local Exchange,last_mile,z,LEC-7,\n"
        "EC-0007,Example Local Exchange,last_mile,,,\n",
    )
    assert [row["outcome"] for row in more["rows"]] == ["update", "create", "create", "create"]
    files.apply(more)
    # Two are alike now, so a row must say which of them it means.
    twice = files.preview(
        "circuit_carriers", f"{HEAD}\nEC-0007,Example Local Exchange,last_mile,z,,\n"
    )
    assert [reason["field"] for reason in twice["rows"][0]["reasons"]] == ["carrier_circuit_id"]


def test_a_row_never_takes_the_segment_of_another_circuit(
    desk: Desk, files: Files, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    _segment(desk, circuit, carriers["local"], "last_mile", side="a", carrier_circuit_id="LEC-1")
    second = _other(desk, circuit, "Second")
    _segment(desk, second, carriers["local"], "last_mile", side="a")
    for side in ("a", "z"):
        refused = files.preview(
            "circuit_carriers", f"{HEAD}\nSecond,Example Local Exchange,last_mile,{side},LEC-1,\n"
        )
        (reason,) = refused["rows"][0]["reasons"]
        assert reason["field"] == "carrier_circuit_id"
        assert "another circuit" in reason["message"]


def test_a_row_with_the_hid_of_a_segment_may_give_it_another_carrier(
    desk: Desk, files: Files, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    made = _segment(desk, circuit, carriers["local"], "last_mile", side="a")
    files.load("circuit_carriers", f"hid,vendor,side\n{made['hid']},Example Colocation,!clear\n")
    (shown,) = desk.again(circuit)["carriers"]
    assert (shown["vendor"], shown["side"]) == ("Example Colocation", None)


def test_the_id_of_a_segment_of_the_primary_carrier_finds_no_circuit(
    desk: Desk, files: Files, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    _segment(desk, circuit, carriers["telecom"], "last_mile", carrier_circuit_id="T-101")
    preview = files.preview(
        "circuits", "name,carrier,carrier_circuit_id\nRenamed,Example Telecom,T-101\n"
    )
    assert preview["rows"][0]["outcome"] == "rejected"
    assert preview["job"]["updated"] == 0


def test_a_file_without_hids_makes_segments_alike_again_and_changes_none(
    desk: Desk, files: Files, circuit: dict[str, Any], carriers: dict[str, str]
) -> None:
    # With their HIDs, as an export writes them, test_export_loads_empty.py holds it.
    telecom, local, colo = carriers["telecom"], carriers["local"], carriers["colo"]
    for vendor, role, side, given in (
        (local, "last_mile", "a", "LEC-1"),
        (local, "last_mile", "a", "LEC-2"),
        (local, "last_mile", "z", None),
        (colo, "cross_connect", "z", "XC-1"),
        (colo, "cross_connect", "z", "XC-2"),
        (telecom, "transit", None, "T-100"),
        (telecom, "last_mile", None, None),
    ):
        _segment(desk, circuit, vendor, role, side=side, carrier_circuit_id=given)

    def exported() -> str:
        text = files.export("circuit_carriers", own_values=True)
        assert len(table(text)) == 7
        return "\n".join(line.partition(",")[2] for line in text.splitlines()) + "\n"

    text = exported()
    back = files.preview("circuit_carriers", text)
    assert counts(back["job"]) == (0, 0, 7, 0), back["rows"]
    for one in desk.again(circuit)["carriers"]:
        desk.delete(f"/circuits/{circuit['hid']}/carriers/{one['hid']}")
    files.load("circuit_carriers", text)
    assert exported() == text
