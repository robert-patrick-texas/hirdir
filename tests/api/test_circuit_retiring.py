"""Retire refuses a circuit whose cost side is disconnected on a day still to come
(P-380), by the API and by the command line. A retired circuit's day is not moved to one
to come. A circuit retired so before stays as it is, and a file that makes one retired
loads, with a note that asks for the date to be corrected."""

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.ids import new_hid
from tests.api import pinned_day, test_cli
from tests.api.inventory import errors
from tests.api.test_circuits import Desk
from tests.api.test_files import Files

# Today, for every test here: the days of the circuits are reckoned from it.
DAY = date(2026, 12, 15)
REFUSED = "the circuit is disconnected on 2027-03-31: retire it on that day or after"
HELD = "the circuit is retired: bring it back first"
NOTE = "the circuit is retired and disconnected on 2027-03-31, a day to come: correct the date"
ROOM = "Americas > Central > Site-2 > Building 1 > Room 102"
ANNEX = "Americas > Central > Site-3 > Annex"

# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture(autouse=True)
def pinned(monkeypatch: pytest.MonkeyPatch) -> None:
    pinned_day.fix(monkeypatch, DAY)


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    return Desk(client, inventory)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def sides(desk: Desk) -> dict[str, Any]:
    """The two sides of every circuit here: Room 102 at Site-2, and the Annex at Site-3."""
    places = desk.places()
    return {"a_location_hid": places["room"]["hid"], "z_location_hid": places["annex"]["hid"]}


def _retire(desk: Desk, circuit: dict[str, Any], expect: int = 200) -> dict[str, Any]:
    body = {"row_version": circuit["row_version"]}
    return desk.post(f"/circuits/{circuit['hid']}/retire", body, expect)


def _change(desk: Desk, circuit: dict[str, Any], expect: int = 200, **fields: Any) -> Any:
    body = {"row_version": desk.again(circuit)["row_version"], **fields}
    return desk.patch(f"/circuits/{circuit['hid']}", body, expect)


@pytest.mark.parametrize(
    "counted",
    [
        {"a_disconnected_on": "2027-03-31", "z_disconnected_on": "2027-06-30"},
        # Counted at the Z side, whose day in force is the A side's.
        {"cost_side": "z", "a_disconnected_on": "2027-03-31"},
        {"cost_side": "z", "a_disconnected_on": "2026-12-01", "z_disconnected_on": "2027-03-31"},
    ],
)
def test_a_circuit_whose_cost_side_is_disconnected_on_a_day_to_come_is_not_retired(
    desk: Desk, sides: dict[str, Any], counted: dict[str, Any]
) -> None:
    made = desk.circuit("Site-2 to Site-3", **sides, **counted)
    refused = _retire(desk, made, 422)
    assert errors(refused) == {"record_status": REFUSED}
    assert desk.again(made)["record_status"] == "active"


@pytest.mark.parametrize(
    "dates",
    [
        {},
        {"a_disconnected_on": "2026-12-15"},
        {"a_disconnected_on": "2026-12-01"},
        # The other side alone is disconnected later.
        {"a_disconnected_on": "2026-12-01", "z_disconnected_on": "2027-06-30"},
        {"z_disconnected_on": "2027-06-30"},
        {"cost_side": "z", "a_disconnected_on": "2027-06-30", "z_disconnected_on": "2026-12-15"},
    ],
)
def test_a_circuit_disconnected_by_today_or_never_or_later_at_its_other_side_is_retired(
    desk: Desk, sides: dict[str, Any], dates: dict[str, Any]
) -> None:
    made = desk.circuit("Site-2 to Site-3", **sides, **dates)
    assert _retire(desk, made)["record_status"] == "retired"


def test_a_draft_is_retired_whatever_its_day(desk: Desk, sides: dict[str, Any]) -> None:
    draft = desk.circuit(
        "Site-2 to Site-3", **sides, record_status="draft", a_disconnected_on="2027-03-31"
    )
    assert _retire(desk, draft)["record_status"] == "retired"


def test_the_command_line_prints_the_refusal(run, desk: Desk, sides: dict[str, Any]) -> None:
    desk.circuit("Site-2 to Site-3", enterprise_circuit_id="EC-0042", **sides)
    desk.circuit(
        "Site-3 uplink", enterprise_circuit_id="EC-0043", **sides, a_disconnected_on="2027-03-31"
    )
    # Said once: a field's line in the very words of the refusal is left out, as the web
    # leaves it out. A field's line in other words is kept.
    assert run("circuits", "retire", "EC-0043", expect=4).stderr == f"hirdir: {REFUSED}\n"
    dates = ["a_activated_on=2026-12-01", "a_disconnected_on=2026-11-01"]
    assert run("circuits", "set", "EC-0042", *dates, expect=4).stderr.splitlines() == [
        "hirdir: the dates are not acceptable",
        "  a_disconnected_on: must not be before the day it was activated, or installed",
    ]
    assert "Site-2 to Site-3: retired" in run("circuits", "retire", "EC-0042").output


def test_a_retired_circuit_is_not_given_a_disconnection_to_come(
    desk: Desk, sides: dict[str, Any]
) -> None:
    gone = desk.circuit(
        "Site-2 to Site-3", **sides, a_disconnected_on="2026-12-01", z_disconnected_on="2027-06-30"
    )
    _retire(desk, gone)
    # Its cost side's day moved to one to come, and its cost side moved to the Z side,
    # which is disconnected later.
    moved = _change(desk, gone, 422, a_disconnected_on="2027-01-31")
    assert errors(moved) == {"a_disconnected_on": HELD}
    assert errors(_change(desk, gone, 422, cost_side="z")) == {"cost_side": HELD}
    # Any other change is taken: its notes, its day to one that has come, the other side's.
    changed = _change(
        desk,
        gone,
        notes="Taken out at the end of the lease",
        a_disconnected_on="2026-12-10",
        z_disconnected_on="2027-07-31",
    )
    assert (changed["record_status"], changed["a_disconnected_on"]) == ("retired", "2026-12-10")
    # Brought back, it takes the day; and it is not retired again before that day.
    back = _change(desk, gone, record_status="active", a_disconnected_on="2027-03-31")
    assert back["record_status"] == "active"
    assert errors(_retire(desk, back, 422)) == {"record_status": REFUSED}


def test_a_z_side_that_reads_the_a_sides_day_is_held_at_the_field_that_moves_it(
    desk: Desk, sides: dict[str, Any]
) -> None:
    gone = desk.circuit("Site-2 to Site-3", **sides, cost_side="z", a_disconnected_on="2026-12-01")
    _retire(desk, gone)
    assert errors(_change(desk, gone, 422, a_disconnected_on="2027-01-31")) == {
        "a_disconnected_on": HELD
    }
    _change(desk, gone, z_disconnected_on="2026-12-01", a_disconnected_on="2027-01-31")
    # The Z side's own day cleared, the A side's, to come, would be in force.
    assert errors(_change(desk, gone, 422, z_disconnected_on=None)) == {"z_disconnected_on": HELD}


def test_a_file_that_makes_such_a_circuit_retired_loads_with_a_note(
    desk: Desk, files: Files, sides: dict[str, Any]
) -> None:
    head = "hid,name,a_location,z_location,a_disconnected_on,z_disconnected_on,record_status"
    hid = new_hid()
    text = f"{head}\n{hid},Site-2 to Site-3,{ROOM},{ANNEX},2027-03-31,2027-06-30,retired\n"
    (row,) = files.preview("circuits", text)["rows"]
    assert (row["outcome"], row["notes"]) == ("create", ["makes the record retired", NOTE])
    files.load("circuits", text)
    held = desk.get(f"/circuits/{hid}")
    assert (held["record_status"], held["a_disconnected_on"]) == ("retired", "2027-03-31")
    # It stays as it is: loaded again, it changes nothing, and retired again, the same.
    assert files.preview("circuits", text)["job"]["unchanged"] == 1
    assert _retire(desk, held)["row_version"] == held["row_version"]
    # Any other change of it is taken, but its day is not moved to another day to come.
    assert _change(desk, held, notes="Lease ends in March")["notes"] == "Lease ends in March"
    assert errors(_change(desk, held, 422, a_disconnected_on="2027-02-28")) == {
        "a_disconnected_on": HELD
    }
    # Nor by a row of a file, which changes the circuit that is there.
    (row,) = files.preview("circuits", f"hid,a_disconnected_on\n{hid},2027-02-28\n", mode="update")[
        "rows"
    ]
    assert row["outcome"] == "rejected"
    assert row["reasons"] == [{"field": "a_disconnected_on", "message": HELD}]
    # A day that has come corrects it.
    assert _change(desk, held, a_disconnected_on="2026-12-15")["a_disconnected_on"] == "2026-12-15"


# What a stale page is told: the circuit has changed since it read it (P-384).
STALE = "Stale version"


def test_a_page_that_read_a_circuit_before_another_retired_it_is_told_it_has_changed(
    desk: Desk, sides: dict[str, Any]
) -> None:
    """Its change and its Retire are each a `409`, before the rules of a retired circuit."""
    read = desk.circuit("Site-2 to Site-3", **sides, a_disconnected_on="2026-12-01")
    gone = _retire(desk, read)
    # Read before: a disconnection to come, then Retire.
    body = {"row_version": read["row_version"], "a_disconnected_on": "2027-01-31"}
    assert desk.patch(f"/circuits/{read['hid']}", body, 409)["title"] == STALE
    assert _retire(desk, read, 409)["title"] == STALE
    assert desk.again(read) == desk.again(gone)
    # At the circuit's own version, the rule refuses as before.
    assert errors(_change(desk, read, 422, a_disconnected_on="2027-01-31")) == {
        "a_disconnected_on": HELD
    }


def test_a_page_that_read_a_circuit_before_its_disconnection_was_set_to_come_is_told_so(
    desk: Desk, sides: dict[str, Any]
) -> None:
    read = desk.circuit("Site-2 to Site-3", **sides)
    _change(desk, read, a_disconnected_on="2027-03-31")
    now = desk.again(read)
    assert _retire(desk, read, 409)["title"] == STALE
    assert desk.again(read) == now
    assert errors(_retire(desk, now, 422)) == {"record_status": REFUSED}
