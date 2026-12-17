"""A second reading of P-362, written from the decision and the documents alone.

A draft circuit is in service in no view: not on the list, not on its record, not in a
group's count, not in a file and not in the report. Where drafts are shown, and on a
draft's own record, its `monthly_cost` and `annual_cost` are what it will cost on the
day, by its dates. A retired circuit was in service until its disconnection, and one
retired with none on no day.
"""

import csv
import io
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.ids import new_hid
from tests.api.test_circuits import Desk
from tests.api.test_files import Files

TODAY = date.today()
LONG_AGO = "2020-01-01"
ROOM = "Americas > Central > Site-2 > Building 1 > Room 102"
# The first of a month a little more than two years ahead.
FUTURE = (TODAY + timedelta(days=800)).replace(day=1)


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    return Desk(client, inventory)


@pytest.fixture
def lab(desk: Desk) -> dict[str, dict[str, Any]]:
    """One circuit of each case, each with one line of 100.00 a month, at Room 102."""
    room = desk.places()["room"]["hid"]
    future = FUTURE.isoformat()
    soon_gone = (TODAY + timedelta(days=40)).isoformat()

    def circuit(name: str, **fields: Any) -> dict[str, Any]:
        made = desk.circuit(name, a_location_hid=room, z_note="carrier network", **fields)
        desk.part(made, "costs", {"description": "Port", "monthly_cost": "100.00"})
        return desk.again(made)

    made = {
        "draft_past": circuit("Draft past", record_status="draft", a_activated_on=LONG_AGO),
        "draft_future": circuit("Draft future", record_status="draft", a_activated_on=future),
        "draft_ended": circuit(
            "Draft ended",
            record_status="draft",
            a_activated_on=LONG_AGO,
            a_disconnected_on="2021-06-30",
        ),
        "draft_undated": circuit("Draft undated", record_status="draft"),
        # Counted at its Z side, whose dates are its own: the A side's say nothing.
        "draft_z": circuit(
            "Draft at Z",
            record_status="draft",
            cost_side="z",
            z_activated_on=LONG_AGO,
        ),
        "active": circuit("Active", a_activated_on=LONG_AGO),
        "retired_gone": circuit(
            "Retired gone", a_activated_on=LONG_AGO, a_disconnected_on="2025-06-30"
        ),
        "retired_open": circuit("Retired open", a_activated_on=LONG_AGO),
    }
    for name in ("retired_gone", "retired_open"):
        record = made[name]
        desk.post(f"/circuits/{record['hid']}/retire", {"row_version": record["row_version"]}, 200)
        made[name] = desk.again(record)
    # Retired before its disconnection, as a circuit retired before 0.9.26 may be: since
    # then, a file that makes it retired is the one way to have it (P-380).
    files, hid = Files(desk.client, desk.headers), new_hid()
    files.load(
        "circuits",
        "hid,name,a_location,z_note,a_activated_on,a_disconnected_on,record_status\n"
        f"{hid},Retired later,{ROOM},carrier network,{LONG_AGO},{soon_gone},retired\n",
    )
    files.load("circuit_costs", f"circuit,description,monthly_cost\n{hid},Port,100.00\n")
    made["retired_later"] = desk.get(f"/circuits/{hid}")
    return made


# What each says today: in service, and what it costs a month, where it is shown.
TODAY_SAYS = {
    "Draft past": (False, "100.00", "1200.00"),
    "Draft future": (False, "0.00", "0.00"),
    "Draft ended": (False, "0.00", "0.00"),
    "Draft undated": (False, "100.00", "1200.00"),
    "Draft at Z": (False, "100.00", "1200.00"),
    "Active": (True, "100.00", "1200.00"),
    "Retired gone": (False, "0.00", "0.00"),
    "Retired open": (False, "0.00", "0.00"),
    "Retired later": (True, "100.00", "1200.00"),
}


def _says(row: dict[str, Any]) -> tuple[Any, Any, Any]:
    return (row["in_service"], row["monthly_cost"], row["annual_cost"])


def test_the_record_of_each_says_whether_it_is_in_service_and_what_it_costs(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    for record in lab.values():
        again = desk.again(record)
        assert _says(again) == TODAY_SAYS[again["name"]], again["name"]


def test_the_list_with_drafts_says_as_the_record_does(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    rows = desk.get("/circuits", include_drafts=True, include_archived=True, limit=100)["items"]
    assert {row["name"]: _says(row) for row in rows} == TODAY_SAYS
    # Without drafts, no draft is listed at all.
    plain = desk.names("/circuits", include_archived=True, limit=100)
    assert not [name for name in plain if name.startswith("Draft")]


def test_a_filter_by_in_service_and_by_cost_keeps_to_what_the_rows_say(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    """The filter is worked in SQL and the column in Python: P-362 has one rule for each
    say the same."""
    view = {"include_drafts": True, "include_archived": True, "limit": 100}
    in_service = desk.names("/circuits", filter="in_service:eq:true", **view)
    assert sorted(in_service) == ["Active", "Retired later"]
    not_in_service = desk.names("/circuits", filter="in_service:eq:false", **view)
    assert sorted(not_in_service) == sorted(
        name for name, said in TODAY_SAYS.items() if not said[0]
    )
    costing = desk.names("/circuits", filter="monthly_cost:gt:0", **view)
    assert sorted(costing) == sorted(name for name, said in TODAY_SAYS.items() if said[1] != "0.00")
    # Sorted by what it costs, the order is that of the column.
    rows = desk.get("/circuits", sort="-monthly_cost,name", **view)["items"]
    costs = [row["monthly_cost"] for row in rows]
    assert costs == sorted(costs, key=float, reverse=True)


def test_a_group_counts_no_draft_and_its_members_show_what_a_draft_will_cost(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    group = desk.post("/circuit-groups", {"name": "Every way out"})
    members = [lab[key]["hid"] for key in ("draft_past", "draft_future", "draft_z", "active")]
    desk.post(f"/circuit-groups/{group['hid']}/members", {"circuit_hids": members})
    again = desk.get(f"/circuit-groups/{group['hid']}")
    assert (
        again["circuits"],
        again["in_service"],
        again["monthly_cost"],
        again["annual_cost"],
    ) == (
        4,
        1,
        "100.00",
        "1200.00",
    )
    listed = desk.get(f"/circuit-groups/{group['hid']}/members")["items"]
    said = {
        one["circuit"]["name"]: (one["circuit"]["in_service"], one["circuit"]["monthly_cost"])
        for one in listed
    }
    assert said == {
        "Draft past": (False, "100.00"),
        "Draft future": (False, "0.00"),
        "Draft at Z": (False, "100.00"),
        "Active": (True, "100.00"),
    }
    # The list of groups says what the record says.
    (row,) = desk.get("/circuit-groups", filter="name:eq:Every way out")["items"]
    assert (row["circuits"], row["in_service"], row["monthly_cost"]) == (4, 1, "100.00")


def test_a_file_of_circuits_says_as_the_list_does(
    client: TestClient, inventory: dict[str, str], lab: dict[str, dict[str, Any]]
) -> None:
    body = {
        "entity": "circuits",
        "include_drafts": True,
        "include_archived": True,
        "columns": ["name", "record_status", "in_service", "monthly_cost", "annual_cost"],
    }
    response = client.post("/api/v1/exports", json=body, headers=inventory)
    assert response.status_code == 200, response.text
    rows = list(csv.DictReader(io.StringIO(response.text)))
    truth = {"true": True, "false": False}
    written = {
        row["name"]: (truth[row["in_service"].lower()], row["monthly_cost"], row["annual_cost"])
        for row in rows
    }
    assert written == TODAY_SAYS
    as_json = client.post("/api/v1/exports", json={**body, "format": "json"}, headers=inventory)
    assert as_json.status_code == 200, as_json.text
    records = as_json.json()["records"]
    assert {one["name"]: one["in_service"] for one in records} == {
        name: said[0] for name, said in TODAY_SAYS.items()
    }


def _report(desk: Desk, **params: Any) -> dict[str, Any]:
    return desk.get("/reports/circuit-costs", **params)


def test_the_report_of_this_year_adds_a_draft_only_with_drafts(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    without = _report(desk)
    with_drafts = _report(desk, include_drafts=True)
    assert (without["include_drafts"], with_drafts["include_drafts"]) == (False, True)
    starts_on = date.fromisoformat(without["starts_on"])
    ends_on = date.fromisoformat(without["ends_on"])
    # The drafts whose dates hold a day of this year: the one long active, the undated
    # one and the one at its Z side. Each runs the whole year at 100 a month.
    extra = 3
    assert with_drafts["totals"]["circuits"] == without["totals"]["circuits"] + extra
    assert float(with_drafts["totals"]["cost"]) == pytest.approx(
        float(without["totals"]["cost"]) + extra * 1200
    )
    assert float(with_drafts["totals"]["monthly_cost"]) == pytest.approx(
        float(without["totals"]["monthly_cost"]) + extra * 100
    )
    # Of the others, those in service on a day of the year: the active one, and the one
    # retired with a disconnection, by its days; and the one disconnected in mid-2025
    # where the year holds a day before that.
    counted = 2 + (1 if starts_on <= date(2025, 6, 30) else 0)
    assert without["totals"]["circuits"] == counted, (starts_on, ends_on, without["totals"])


def test_the_report_of_a_past_year_costs_a_draft_by_its_own_dates(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    """In the past year that holds 30 June 2021, the draft that ended that day is
    costed for the months it ran in the year, beside the drafts that ran all year."""
    ended = date(2021, 6, 30)
    for fiscal_year in (2021, 2022):
        year = _report(desk, fiscal_year=fiscal_year)
        if date.fromisoformat(year["starts_on"]) <= ended <= date.fromisoformat(year["ends_on"]):
            break
    starts_on = date.fromisoformat(year["starts_on"])
    params = {"fiscal_year": year["fiscal_year"]}
    without = _report(desk, **params)
    with_drafts = _report(desk, include_drafts=True, **params)
    # Drafts that ran the year: past, undated, at Z; and the one that ended, for a part.
    assert with_drafts["totals"]["circuits"] - without["totals"]["circuits"] == 4
    months = (ended.year - starts_on.year) * 12 + ended.month - starts_on.month + 1
    assert float(with_drafts["totals"]["cost"]) - float(without["totals"]["cost"]) == (
        pytest.approx(3 * 1200 + months * 100)
    )
    # Of a past year, what is billed for a month on its last day: the drafts that run on.
    assert float(with_drafts["totals"]["monthly_cost"]) - float(
        without["totals"]["monthly_cost"]
    ) == pytest.approx(300)


def test_the_report_of_a_year_to_come_costs_the_draft_that_begins_in_it(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    future = FUTURE
    year = _report(desk)["fiscal_year"]
    found = None
    for ahead in range(1, 5):
        report = _report(desk, fiscal_year=year + ahead, include_drafts=True)
        if (
            date.fromisoformat(report["starts_on"])
            <= future
            <= date.fromisoformat(report["ends_on"])
        ):
            found = report
            break
    assert found is not None
    without = _report(desk, fiscal_year=found["fiscal_year"])
    # The draft that begins in that year, and the three that run on.
    assert found["totals"]["circuits"] - without["totals"]["circuits"] == 4


def test_the_command_line_shows_a_draft_member_as_planned(
    desk: Desk,
    lab: dict[str, dict[str, Any]],
    client: TestClient,
    inventory: dict,
    monkeypatch,
    tmp_path,
) -> None:
    from typer.testing import CliRunner

    from hirdir.cli import client as cli_client
    from hirdir.cli.main import app

    monkeypatch.setattr(
        cli_client.httpx2,
        "request",
        lambda method, url, timeout=None, **more: client.request(method, url, **more),
    )
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("HIRDIR_URL", "http://testserver")
    monkeypatch.setenv("HIRDIR_TOKEN", inventory["Authorization"].removeprefix("Bearer "))
    group = desk.post("/circuit-groups", {"name": "Planned links"})
    desk.post(
        f"/circuit-groups/{group['hid']}/members",
        {"circuit_hids": [lab["draft_past"]["hid"], lab["active"]["hid"]]},
    )
    result = CliRunner().invoke(app, ["circuit-groups", "show", "Planned links"])
    assert result.exit_code == 0, result.output
    draft_lines = [line for line in result.stdout.splitlines() if "Draft past" in line]
    assert draft_lines, result.stdout
    assert "100.00" in draft_lines[0], result.stdout


@pytest.mark.parametrize("disconnected", [None, "2025-06-30"], ids=["open", "disconnected"])
def test_a_draft_that_is_retired_is_read_as_a_retired_circuit(
    desk: Desk, disconnected: str | None
) -> None:
    """A draft that is retired, an order given up, is a retired circuit: one with no
    disconnection is in service on no day, and costs nothing today."""
    room = desk.places()["room"]["hid"]
    draft = desk.circuit(
        "Given up",
        a_location_hid=room,
        z_note="carrier network",
        record_status="draft",
        a_activated_on=LONG_AGO,
        a_disconnected_on=disconnected,
    )
    desk.part(draft, "costs", {"description": "Port", "monthly_cost": "100.00"})
    draft = desk.again(draft)
    desk.post(f"/circuits/{draft['hid']}/retire", {"row_version": draft["row_version"]}, 200)
    again = desk.again(draft)
    assert again["record_status"] == "retired"
    assert _says(again) == (False, "0.00", "0.00")


def test_the_report_by_group_counts_a_draft_member_only_with_drafts(
    desk: Desk, lab: dict[str, dict[str, Any]]
) -> None:
    group = desk.post("/circuit-groups", {"name": "Planned"})
    desk.post(
        f"/circuit-groups/{group['hid']}/members",
        {"circuit_hids": [lab["draft_past"]["hid"], lab["active"]["hid"]]},
    )

    def row(**params: Any) -> dict[str, Any]:
        (found,) = [
            one for one in _report(desk, by="group", **params)["rows"] if one["label"] == "Planned"
        ]
        return found

    assert (row()["circuits"], row()["monthly_cost"]) == (1, "100.00")
    assert (row(include_drafts=True)["circuits"], row(include_drafts=True)["monthly_cost"]) == (
        2,
        "200.00",
    )


@pytest.mark.parametrize("drafts", [False, True], ids=["without_drafts", "with_drafts"])
@pytest.mark.parametrize("year_from_now", [-5, -1, 0, 3])
def test_the_filter_of_the_totals_lists_the_circuits_the_report_counts(
    desk: Desk, lab: dict[str, dict[str, Any]], drafts: bool, year_from_now: int
) -> None:
    """A row's filter lists its circuits on `GET /circuits`, in the view of the report:
    the archived always, and the drafts where the report has them."""
    this_year = _report(desk)["fiscal_year"]
    report = _report(desk, fiscal_year=this_year + year_from_now, include_drafts=drafts)
    import json

    listed = desk.get(
        "/circuits",
        filter=json.dumps(report["totals"]["filter"]),
        include_archived=True,
        include_drafts=drafts,
        limit=100,
    )
    assert listed["total"] == report["totals"]["circuits"], (
        report["starts_on"],
        sorted(row["name"] for row in listed["items"]),
        report["totals"],
    )


def test_every_way_of_reading_agrees_over_the_dates_of_either_side(desk: Desk) -> None:
    """The record, the list, its filters and a group's count, worked out in Python and in
    SQL, over the statuses, the side the cost counts at and the dates of each side, set
    against the rule of the documents."""
    import itertools
    import json

    room = desk.places()["room"]["hid"]
    past, gone, ahead = "2020-01-01", "2025-06-30", (TODAY + timedelta(days=90)).isoformat()
    expected: dict[str, tuple[bool, str]] = {}
    group = desk.post("/circuit-groups", {"name": "All of them"})
    retiring = []
    grid = itertools.product(
        ("draft", "active", "retired"),
        ("a", "z"),
        (past, ahead, None),  # A activated
        (None, gone),  # A disconnected
        (None, past, ahead),  # Z activated, its own
        (None, gone),  # Z disconnected, its own
    )
    for number, (status, side, a_on, a_off, z_on, z_off) in enumerate(grid):
        body = {
            "a_location_hid": room,
            "z_note": "carrier network",
            "cost_side": side,
            "record_status": "draft" if status == "draft" else "active",
            "a_activated_on": a_on,
            "a_disconnected_on": a_off,
            "z_activated_on": z_on,
            "z_disconnected_on": z_off,
        }
        response = desk.client.post(
            "/api/v1/circuits", json={"name": f"C{number:03d}", **body}, headers=desk.headers
        )
        if response.status_code == 422:
            continue  # dates out of order, on one side or as the Z side has them in force
        assert response.status_code == 201, response.text
        made = response.json()
        desk.part(made, "costs", {"description": "Port", "monthly_cost": "100.00"})
        desk.post(f"/circuit-groups/{group['hid']}/members", {"circuit_hids": [made["hid"]]})
        if status == "retired":
            retiring.append(made["hid"])
        on, off = (a_on, a_off) if side == "a" else (z_on or a_on, z_off or a_off)
        today = TODAY.isoformat()
        within = (on is None or on <= today) and (off is None or today <= off)
        if status == "draft":
            said = (False, within)
        elif status == "active":
            said = (within, within)
        else:
            said = (within and off is not None, within and off is not None)
        expected[made["name"]] = (said[0], "100.00" if said[1] else "0.00")
    for hid in retiring:
        record = desk.get(f"/circuits/{hid}")
        desk.post(f"/circuits/{hid}/retire", {"row_version": record["row_version"]}, 200)
    assert len(expected) > 60

    view = {"include_drafts": True, "include_archived": True, "limit": 500}
    rows = desk.get("/circuits", **view)["items"]
    listed = {row["name"]: (row["in_service"], row["monthly_cost"]) for row in rows}
    assert listed == expected
    for name in list(expected)[::7]:
        (row,) = [one for one in rows if one["name"] == name]
        again = desk.get(f"/circuits/{row['hid']}")
        assert (again["in_service"], again["monthly_cost"]) == expected[name], name
    assert sorted(desk.names("/circuits", filter="in_service:eq:true", **view)) == sorted(
        name for name, said in expected.items() if said[0]
    )
    assert sorted(desk.names("/circuits", filter="monthly_cost:gt:0", **view)) == sorted(
        name for name, said in expected.items() if said[1] != "0.00"
    )
    in_group = desk.get(f"/circuit-groups/{group['hid']}")
    serving = sum(1 for said in expected.values() if said[0])
    assert (in_group["circuits"], in_group["in_service"], in_group["monthly_cost"]) == (
        len(expected),
        serving,
        f"{serving * 100}.00",
    )
    members = []
    offset = 0
    while True:
        page = desk.get(f"/circuit-groups/{group['hid']}/members", limit=100, offset=offset)
        members += page["items"]
        offset += 100
        if offset >= page["total"]:
            break
    assert {
        one["circuit"]["name"]: (one["circuit"]["in_service"], one["circuit"]["monthly_cost"])
        for one in members
    } == expected
    del json
