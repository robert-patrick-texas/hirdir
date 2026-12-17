"""Circuits: telecommunication circuits beside the inventory (D-157, D-158, P-145 to P-154).

A circuit shares what the inventory holds: its two sides are locations, its carriers
vendors, its contacts contact records, its owner an owner, the network its Z side
reaches a circuit group, and its devices items and device groups. This module holds the
rules of a circuit that the reports, the capacity balance and the records all read:
which side it counts at, the dates of each side, and when it is costed and in service.

Each side has its dates (P-317, P-320): the A side's are `a_installed_on`,
`a_activated_on` and `a_disconnected_on`, and the Z side's, `z_installed_on` and the
rest, are each read as the A side's where blank, never copied. The dates that decide
whether a circuit is in service, the months its cost counts and whether it carries its
weight are those of the side `cost_side` names, the Z side's in force where it is `z`.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from enum import Enum
from typing import Any

from sqlalchemy import ColumnElement, and_, case, func, or_

from hirdir.db import dialect
from hirdir.db.models import Circuit
from hirdir.domain import records
from hirdir.domain.inheritance import NOTHING, Effective

# The two sides: the A side, the source, and the Z side, the destination.
SIDES = ("a", "z")
# The roles of a carrier's own contacts, named on the vendor or on the circuit (P-149).
CARRIER_CONTACT_ROLES = ("account_manager", "support_contact")
# The kinds of a circuit group (P-319): a carrier's network, which a Z side may name, or
# a collection of circuits for the enterprise's own purpose.
NETWORK = "network"
COLLECTION = "collection"
GROUP_KINDS = (NETWORK, COLLECTION)
# The dates each side has, in the order they come (P-317).
DAYS = ("installed_on", "activated_on", "disconnected_on")
A_DATES = tuple(f"a_{day}" for day in DAYS)
Z_DATES = tuple(f"z_{day}" for day in DAYS)


def other_side(side: str) -> str:
    """Return the side that is not `side`."""
    return "z" if side == "a" else "a"


def cost_location_hid(circuit: Circuit) -> str | None:
    """Return the location whose site the circuit's cost and weight count at.

    It is that of the side `cost_side` names, or of the other side where that one has
    no location (P-150): a Z side that names a network has none. At least one side has
    a location.
    """
    named = circuit.a_location_hid if circuit.cost_side == "a" else circuit.z_location_hid
    if named is not None:
        return named
    return circuit.z_location_hid if circuit.cost_side == "a" else circuit.a_location_hid


def cost_location_column() -> ColumnElement[str | None]:
    """Return, as SQL, the location a circuit counts at, as `cost_location_hid` does."""
    return case(
        (
            and_(Circuit.cost_side == "a", Circuit.a_location_hid.is_not(None)),
            Circuit.a_location_hid,
        ),
        (
            and_(Circuit.cost_side == "z", Circuit.z_location_hid.is_not(None)),
            Circuit.z_location_hid,
        ),
        else_=case(
            (Circuit.a_location_hid.is_not(None), Circuit.a_location_hid),
            else_=Circuit.z_location_hid,
        ),
    )


# --- the dates of each side (P-317, P-320) -------------------------------------------


def z_dates_in_force(circuit: Any) -> dict[str, Effective]:
    """Return the Z side's dates in force, by the names of its own: each its own with the
    source `own`, or the A side's of the same name with the source `a_side`, or blank
    with `none`. `circuit` is a circuit, or anything with the six dates."""
    found: dict[str, Effective] = {}
    for day in DAYS:
        own, a_side = getattr(circuit, f"z_{day}"), getattr(circuit, f"a_{day}")
        if own is not None:
            found[f"z_{day}"] = Effective(own, "own", None)
        elif a_side is not None:
            found[f"z_{day}"] = Effective(a_side, "a_side", None)
        else:
            found[f"z_{day}"] = NOTHING
    return found


def side_dates(circuit: Any, side: str) -> tuple[date | None, date | None, date | None]:
    """Return the installation, the activation and the disconnection in force of one
    side: the A side's own, or the Z side's, each its own or the A side's."""
    if side == "a":
        return circuit.a_installed_on, circuit.a_activated_on, circuit.a_disconnected_on
    found = z_dates_in_force(circuit)
    installed, activated, disconnected = (found[name].value for name in Z_DATES)
    return installed, activated, disconnected


def deciding_dates(circuit: Any) -> tuple[date | None, date | None]:
    """Return the activation and the disconnection that decide whether a circuit is in
    service: those in force of the side `cost_side` names (P-320)."""
    _, activated, disconnected = side_dates(circuit, circuit.cost_side)
    return activated, disconnected


def z_in_force_column(day: str, model: Any = Circuit) -> ColumnElement[Any]:
    """Return, as SQL, one of the Z side's dates in force: its own, or the A side's.
    `day` is `installed_on`, `activated_on` or `disconnected_on`."""
    own, a_side = getattr(model, f"z_{day}"), getattr(model, f"a_{day}")
    return func.coalesce(own, a_side, type_=own.type)


def deciding_column(day: str, model: Any = Circuit) -> ColumnElement[Any]:
    """Return, as SQL, one date in force of the side a circuit's `cost_side` names, as
    `deciding_dates` reads it."""
    return case(
        (model.cost_side == "z", z_in_force_column(day, model)),
        else_=getattr(model, f"a_{day}"),
    )


# --- costed, in service and the weight (P-373 (2)) ----------------------------------
#
# Whether a circuit is costed, whether it is in service and whether it carries its weight
# are each one rule, written once as data: clauses that all hold, each of tests of which
# one holds. A test reads the circuit's status, or the activation or the disconnection in
# force of the side `cost_side` names (P-320), with an operator of the circuit list's
# filter. The same rule gives the test in Python (`holds`), the SQL (`column`) and the
# filter of the circuit list (`as_filter`).


class Day(Enum):
    """The first and the last day a rule is asked of. Asked of one day, both are it."""

    FIRST = "first"
    LAST = "last"


@dataclass(frozen=True)
class Test:
    """One test of a rule: what it reads, `record_status`, `activated` or
    `disconnected`; an operator of the circuit list's filter; and what it compares with,
    a status, `True` or `False` for `empty`, or a `Day`."""

    reads: str
    op: str
    value: Any


Rule = tuple[tuple[Test, ...], ...]

# Activated by the last day; a blank is open.
_ACTIVATED = (Test("activated", "empty", True), Test("activated", "lte", Day.LAST))
# Not disconnected before the first day; a blank is open.
_CONNECTED = (Test("disconnected", "empty", True), Test("disconnected", "gte", Day.FIRST))
# A retired circuit counted until its disconnection; one retired with none was taken out.
_NOT_TAKEN_OUT = (Test("record_status", "ne", "retired"), Test("disconnected", "empty", False))

# Costed on some day from the first to the last, so that its lines count (P-145, P-362):
# an active circuit and a draft, at what it will cost, between their dates, and a retired
# one until its disconnection.
COSTED: Rule = (_ACTIVATED, _CONNECTED, _NOT_TAKEN_OUT)
# In service: costed, and not a draft, which is not yet in service (P-362).
IN_SERVICE: Rule = (*COSTED, (Test("record_status", "ne", "draft"),))


def carrying_weight(include_drafts: bool) -> Rule:
    """Return the rule of a circuit that carries its support weight on a day (P-155):
    active, or a draft with the drafts, and not disconnected before the day. An
    installation that waits for its activation is work already. A retired circuit carries
    none."""
    return ((Test("record_status", "in", records.view_statuses(include_drafts)),), _CONNECTED)


_IN_PYTHON: dict[str, Callable[[Any, Any], bool]] = {
    "ne": lambda value, other: value != other,
    "in": lambda value, other: value in other,
    "empty": lambda value, other: (value is None) is other,
    "lte": lambda value, other: value is not None and value <= other,
    "gte": lambda value, other: value is not None and value >= other,
}
_IN_SQL: dict[str, Callable[[Any, Any], ColumnElement[bool]]] = {
    "ne": lambda column, other: column != other,
    "in": lambda column, other: column.in_(other),
    "empty": lambda column, other: column.is_(None) if other else column.is_not(None),
    "lte": lambda column, other: column <= other,
    "gte": lambda column, other: column >= other,
}


def _compared(test: Test, days: dict[Day, Any]) -> Any:
    return days[test.value] if isinstance(test.value, Day) else test.value


def holds(
    rule: Rule, circuit: Any, first: date, last: date | None = None, side: str | None = None
) -> bool:
    """Say whether a rule holds of a circuit from `first` to `last`, or on `first`
    alone, by the dates of `side`: the side `cost_side` names unless given."""
    _, activated, disconnected = side_dates(circuit, side or circuit.cost_side)
    read = {
        "record_status": circuit.record_status,
        "activated": activated,
        "disconnected": disconnected,
    }
    days = {Day.FIRST: first, Day.LAST: first if last is None else last}
    for clause in rule:
        for test in clause:
            if _IN_PYTHON[test.op](read[test.reads], _compared(test, days)):
                break
        else:
            return False
    return True


def column(
    rule: Rule, model: Any = Circuit, first: Any = None, last: Any = None
) -> ColumnElement[bool]:
    """Return a rule as SQL, from `first` to `last`, or on `first` alone: today where
    neither is given. A day is a date, or the SQL of one."""
    first = dialect.today() if first is None else first
    days = {Day.FIRST: first, Day.LAST: first if last is None else last}
    read = {
        "record_status": model.record_status,
        "activated": deciding_column("activated_on", model),
        "disconnected": deciding_column("disconnected_on", model),
    }
    return and_(
        *(
            or_(*(_IN_SQL[test.op](read[test.reads], _compared(test, days)) for test in clause))
            for clause in rule
        )
    )


# The fields of the circuit list that read each side's dates in force (P-320).
_LISTED = {
    "a": {"activated": "a_activated_on", "disconnected": "a_disconnected_on"},
    "z": {"activated": "effective.z_activated_on", "disconnected": "effective.z_disconnected_on"},
}


def as_filter(rule: Rule, first: date, last: date) -> dict[str, Any]:
    """Return a rule as a filter of the circuit list, from `first` to `last`: the
    circuits counted at each side whose dates in force there meet it."""
    days = {Day.FIRST: first.isoformat(), Day.LAST: last.isoformat()}

    def at(side: str) -> dict[str, Any]:
        fields = {"record_status": "record_status", **_LISTED[side]}
        return {
            "and": [
                {"field": "cost_side", "op": "eq", "value": side},
                *(
                    {
                        "or": [
                            {
                                "field": fields[test.reads],
                                "op": test.op,
                                "value": _compared(test, days),
                            }
                            for test in clause
                        ]
                    }
                    for clause in rule
                ),
            ]
        }

    return {"or": [at(side) for side in SIDES]}


def costed_between(circuit: Circuit, first: date, last: date) -> tuple[date, date] | None:
    """Return the days from `first` to `last` on which a circuit is costed, as one range,
    or nothing (P-145, P-320, P-362)."""
    if not holds(COSTED, circuit, first, last):
        return None
    activated, disconnected = deciding_dates(circuit)
    start = max(first, activated) if activated else first
    end = min(last, disconnected) if disconnected else last
    return (start, end) if start <= end else None


def costed_on(circuit: Circuit, day: date, side: str | None = None) -> bool:
    """Say whether a circuit's lines count on a day: it is in service, or a draft
    within its dates, at what it will cost (P-362). `side` is as `holds` reads it."""
    return holds(COSTED, circuit, day, side=side)


def in_service_on(circuit: Circuit, day: date, side: str | None = None) -> bool:
    """Say whether a circuit is in service on a day (P-145, P-362). `side` is as
    `holds` reads it."""
    return holds(IN_SERVICE, circuit, day, side=side)


def costed_column(model: Any = Circuit, day: Any = None) -> ColumnElement[bool]:
    """Return, as SQL, whether a circuit is costed on a day, today unless given."""
    return column(COSTED, model, day)


def in_service_column(model: Any = Circuit, day: Any = None) -> ColumnElement[bool]:
    """Return, as SQL, whether a circuit is in service on a day, today unless given."""
    return column(IN_SERVICE, model, day)


def carries_weight_column(today: date, include_drafts: bool = False) -> ColumnElement[bool]:
    """Return, as SQL, whether a circuit carries its support weight today (P-155)."""
    return column(carrying_weight(include_drafts), Circuit, today)
