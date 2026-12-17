"""Whether a circuit is costed, in service and carries its weight on a day (P-373 (2),
P-374 (5), P-378): every place that reads the rule answers the one table of cases in
`tests/pins/circuit-days.json`. The web UI keeps no copy: it reads what the server says a
circuit would be at its other side (`at_other_side`, P-374 (5)).

The places: the Python rule (`domain/circuits.py`), the SQL of the same rule
(`costed_column`, `in_service_column`, `carries_weight_column`), the circuit list's
records and its filters, a circuit group's record and the group list's filters, an export
of the circuits and of the groups, the report of what circuits cost in a year and the
filter of its rows, and the capacity balance.
"""

import json
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from hirdir.db.models import Circuit, CircuitCost, CircuitGroup, CircuitGroupMember
from hirdir.domain import circuits
from hirdir.io import balance, entities
from tests.api import pinned_day
from tests.api.inventory import Maker
from tests.conftest import INVENTORY_CODE, sign_in

TABLE = json.loads((pinned_day.PINS / "circuit-days.json").read_text(encoding="utf-8"))
DAY = date.fromisoformat(TABLE["day"])
YEAR = TABLE["fiscal_year"]
MONTHLY = TABLE["monthly_cost"]
CASES: list[dict[str, Any]] = TABLE["cases"]
DATES = (*circuits.A_DATES, *circuits.Z_DATES)


def _circuit(case: dict[str, Any], side: str | None = None, **more: Any) -> Circuit:
    """Return the circuit of a case, counted at its own side or at the one named."""
    return Circuit(
        name=case["name"],
        name_key=case["name"].casefold(),
        record_status=case["record_status"],
        cost_side=side or case["cost_side"],
        **{name: date.fromisoformat(case[name]) if case[name] else None for name in DATES},
        **more,
    )


def _names(answer: str) -> set[str]:
    """Return the cases whose answer is true."""
    return {case["name"] for case in CASES if case[answer]}


def _not_drafts(names: set[str]) -> set[str]:
    """Return the names of those cases that are not drafts: what a view without drafts holds."""
    drafts = {case["name"] for case in CASES if case["record_status"] == "draft"}
    return names - drafts


def _other(side: str) -> str:
    return "z" if side == "a" else "a"


# Pins today's answer for 0.9.25 (P-370).
@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_the_python_rule_of_a_circuit_costed_and_in_service_answers_each_case(
    case: dict[str, Any],
) -> None:
    here = _circuit(case)
    there = _circuit(case, _other(case["cost_side"]))
    first, last = date.fromisoformat(YEAR["starts_on"]), date.fromisoformat(YEAR["ends_on"])
    assert {
        "costed": circuits.costed_on(here, DAY),
        "in_service": circuits.in_service_on(here, DAY),
        "costed_at_other_side": circuits.costed_on(there, DAY),
        "in_service_at_other_side": circuits.in_service_on(there, DAY),
        "in_year": circuits.costed_between(here, first, last) is not None,
    } == {
        name: case[name]
        for name in (
            "costed",
            "in_service",
            "costed_at_other_side",
            "in_service_at_other_side",
            "in_year",
        )
    }


@pytest.fixture
def held(client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch) -> Maker:
    """Every case as a circuit on the day of the table, each with one cost line of the
    table's monthly cost, a support weight of 1 and a group of its own of its name."""
    pinned_day.fix(monkeypatch, DAY)
    make = Maker(client, sign_in(client, "ivy", INVENTORY_CODE))
    room = make.location("Room 1", make.site("Hub", make.region("Americas")))
    for case in CASES:
        circuit = _circuit(case, a_location_hid=room["hid"], support_weight=Decimal(1))
        db.add(circuit)
        group = CircuitGroup(name=case["name"], name_key=case["name"].casefold())
        db.add(group)
        db.flush()
        db.add(
            CircuitCost(
                circuit_hid=circuit.hid,
                description="Port",
                description_key="port",
                monthly_cost=Decimal(MONTHLY),
            )
        )
        db.add(CircuitGroupMember(group_hid=group.hid, circuit_hid=circuit.hid))
    db.commit()
    return make


# Pins today's answer for 0.9.25 (P-370).
def test_the_sql_of_a_circuit_costed_in_service_and_carrying_weight_answers_each_case(
    held: Maker, db: Session
) -> None:
    def where(condition: Any) -> set[str]:
        return set(db.scalars(select(Circuit.name).where(condition)))

    assert where(circuits.costed_column(day=DAY)) == _names("costed")
    assert where(circuits.in_service_column(day=DAY)) == _names("in_service")
    # Today in SQL is the day of the table.
    assert where(circuits.costed_column()) == _names("costed")
    assert where(circuits.in_service_column()) == _names("in_service")
    assert where(circuits.carries_weight_column(DAY)) == _names("carries_weight")
    assert where(circuits.carries_weight_column(DAY, True)) == _names("carries_weight_with_drafts")


def _listed(make: Maker, path: str, condition: str, **params: Any) -> set[str]:
    page = make.get(path, filter=condition, limit=500, fields="name", **params)
    assert page["total"] == len(page["items"])
    return {row["name"] for row in page["items"]}


# Pins today's answer for 0.9.25 (P-370).
def test_the_circuit_list_answers_each_case_in_its_records_and_its_filters(held: Maker) -> None:
    every: dict[str, Any] = {"include_archived": "true", "include_drafts": "true"}
    page = held.get("/circuits", limit=500, **every)
    assert page["total"] == len(CASES)
    found = {
        row["name"]: (row["in_service"], row["monthly_cost"], row["annual_cost"])
        for row in page["items"]
    }
    assert found == {
        case["name"]: (
            case["in_service"],
            MONTHLY if case["costed"] else "0.00",
            str(Decimal(MONTHLY) * 12) if case["costed"] else "0.00",
        )
        for case in CASES
    }
    # Each record read by itself answers as the list does.
    assert {
        row["name"]: (one["in_service"], one["monthly_cost"], one["annual_cost"])
        for row in page["items"]
        for one in [held.get(f"/circuits/{row['hid']}")]
    } == found
    # The filters are the SQL of the rule.
    assert _listed(held, "/circuits", "in_service:eq:true", **every) == _names("in_service")
    assert _listed(held, "/circuits", "monthly_cost:gt:0", **every) == _names("costed")
    assert _listed(held, "/circuits", "annual_cost:gt:0", **every) == _names("costed")
    # Without the drafts, the drafts are left out and the others answer the same.
    archived: dict[str, Any] = {"include_archived": "true"}
    assert _listed(held, "/circuits", "in_service:eq:true", **archived) == _not_drafts(
        _names("in_service")
    )
    assert _listed(held, "/circuits", "monthly_cost:gt:0", **archived) == _not_drafts(
        _names("costed")
    )


# The web UI's table of 0.9.25's round 1 moved here (P-374 (5)): the server says, on each
# circuit, what it would be at its other side, and the web UI keeps no copy of the rule.
def test_a_circuit_says_what_it_would_be_at_its_other_side_in_each_case(held: Maker) -> None:
    every: dict[str, Any] = {"include_archived": "true", "include_drafts": "true"}
    page = held.get("/circuits", limit=500, **every)
    expected = {
        case["name"]: {
            "in_service": case["in_service_at_other_side"],
            "monthly_cost": MONTHLY if case["costed_at_other_side"] else "0.00",
        }
        for case in CASES
    }
    assert {row["name"]: row["at_other_side"] for row in page["items"]} == expected
    assert {
        row["name"]: held.get(f"/circuits/{row['hid']}")["at_other_side"] for row in page["items"]
    } == expected


# Pins today's answer for 0.9.25 (P-370).
def test_a_circuit_group_answers_each_case_in_its_record_its_members_and_the_list(
    held: Maker,
) -> None:
    page = held.get("/circuit-groups", limit=500)
    assert page["total"] == len(CASES)
    # A group counts its circuits whatever their status, and the cost of those in service.
    summed = {
        case["name"]: (
            1,
            int(case["in_service"]),
            MONTHLY if case["in_service"] else "0.00",
            str(Decimal(MONTHLY) * 12) if case["in_service"] else "0.00",
        )
        for case in CASES
    }
    assert {
        row["name"]: (row["circuits"], row["in_service"], row["monthly_cost"], row["annual_cost"])
        for row in page["items"]
    } == summed
    # Each group's record, read by itself, answers the same.
    assert {
        row["name"]: (one["circuits"], one["in_service"], one["monthly_cost"], one["annual_cost"])
        for row in page["items"]
        for one in [held.get(f"/circuit-groups/{row['hid']}")]
    } == summed
    # The circuit of each, as the group lists it: what it costs where it is costed.
    members = {
        row["name"]: held.get(f"/circuit-groups/{row['hid']}/members")["items"]
        for row in page["items"]
    }
    assert {
        name: [(one["circuit"]["in_service"], one["circuit"]["monthly_cost"]) for one in listed]
        for name, listed in members.items()
    } == {
        case["name"]: [(case["in_service"], MONTHLY if case["costed"] else "0.00")]
        for case in CASES
    }
    # The filters of the list are the SQL that works the same out again.
    assert _listed(held, "/circuit-groups", "in_service:eq:1") == _names("in_service")
    assert _listed(held, "/circuit-groups", "monthly_cost:gt:0") == _names("in_service")
    assert _listed(held, "/circuit-groups", "annual_cost:gt:0") == _names("in_service")
    assert _listed(held, "/circuit-groups", "circuits:eq:1") == _names("name")


# Pins today's answer for 0.9.25 (P-370).
def test_an_export_of_the_circuits_and_of_their_groups_answers_each_case(
    held: Maker, db: Session
) -> None:
    monthly = Decimal(MONTHLY)
    nothing = Decimal("0.00")
    rows = entities.entity("circuits").read(db, list(db.scalars(select(Circuit))))
    assert {
        row["name"]: (row["in_service"], row["monthly_cost"], row["annual_cost"]) for row in rows
    } == {
        case["name"]: (
            case["in_service"],
            monthly if case["costed"] else nothing,
            monthly * 12 if case["costed"] else nothing,
        )
        for case in CASES
    }
    rows = entities.entity("circuit_groups").read(db, list(db.scalars(select(CircuitGroup))))
    assert {
        row["name"]: (row["circuits"], row["monthly_cost"], row["annual_cost"]) for row in rows
    } == {
        case["name"]: (
            1,
            monthly if case["in_service"] else nothing,
            monthly * 12 if case["in_service"] else nothing,
        )
        for case in CASES
    }


# Pins today's answer for 0.9.25 (P-370).
def test_the_report_of_what_circuits_cost_answers_each_case_and_its_filter_lists_them(
    held: Maker,
) -> None:
    def report(**params: Any) -> dict[str, Any]:
        found = held.get("/reports/circuit-costs", fiscal_year=YEAR["year"], by="group", **params)
        assert (found["starts_on"], found["ends_on"], found["as_of"]) == (
            YEAR["starts_on"],
            YEAR["ends_on"],
            TABLE["day"],
        )
        return found

    def rows(found: dict[str, Any]) -> dict[str, tuple[int, str, str, str]]:
        return {
            row["label"]: (row["circuits"], row["cost"], row["monthly_cost"], row["annual_cost"])
            for row in found["rows"]
        }

    expected = {
        case["name"]: (
            1,
            case["year_cost"],
            MONTHLY if case["costed"] else "0.00",
            str(Decimal(MONTHLY) * 12) if case["costed"] else "0.00",
        )
        for case in CASES
        if case["in_year"]
    }
    with_drafts = report(include_drafts="true")
    assert rows(with_drafts) == expected
    assert rows(report()) == {name: expected[name] for name in _not_drafts(set(expected))}
    # The filter of the totals lists, on the circuit list, the circuits the report counted.
    listed = held.post(
        "/circuits/query",
        {
            "filter": with_drafts["totals"]["filter"],
            "include_archived": True,
            "include_drafts": True,
            "limit": 500,
        },
        200,
    )
    assert {row["name"] for row in listed["items"]} == _names("in_year")


# Pins today's answer for 0.9.25 (P-370).
def test_the_capacity_balance_weighs_the_circuits_that_carry_their_weight(
    held: Maker, db: Session
) -> None:
    found = balance.balance(db)
    assert found.as_of == DAY
    assert found.active.circuits_weight == len(_names("carries_weight"))
    assert found.with_drafts.circuits_weight == len(_names("carries_weight_with_drafts"))
