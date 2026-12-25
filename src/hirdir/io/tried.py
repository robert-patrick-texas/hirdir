"""Try: the capacity balance as other figures and other staff lines would give it,
beside the balance in force (P-141, P-156).

A Try takes any of the six weights of the settings, `weight_per_resource_unit` and
`stack_discount_pct`, each checked as its setting checks a change: a key left out is as
it is in force, and None tries the setting at its default, which for a weight is blank.
It takes staff lines to add, staff lines that are there to change, and staff lines that
are there to leave out; each line tried adds, and is active and in date in both views.
A line that multiplies works on a changed line as it is tried, on none that is left
out, and on no line that is added, since it names the lines it works on.

The balance in force is the capacity report's own, kept as the report is (P-157), since
it answers the same; the balance tried is worked out here, by the work of the report
itself, each time. Nothing is saved, nothing is written to the audit trail, and the
answer is never kept.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, fields
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy.orm import Session

from hirdir.db.models import CapacityLine
from hirdir.domain import capacity, records, settings, weights
from hirdir.domain.errors import (
    NOT_NEGATIVE_TWO_PLACES,
    REQUIRED,
    Invalid,
    is_retired,
    no_such,
    not_valid,
)
from hirdir.io import balance

# The most a quantity or the units of one tried may be, as for a line that is saved.
BIGGEST = capacity.BIGGEST
HUNDREDTH = Decimal("0.01")


@dataclass(frozen=True)
class LineTried:
    """A staff line as it was tried: one added, with no HID, or one that is there."""

    hid: str | None
    name: str
    quantity: Decimal
    units_each: Decimal
    units: Decimal


@dataclass(frozen=True)
class LeftOut:
    """A staff line that was left out."""

    hid: str
    name: str


@dataclass(frozen=True)
class StaffAsTried:
    """The staff lines as they were tried."""

    add: list[LineTried]
    change: list[LineTried]
    leave_out: list[LeftOut]


@dataclass(frozen=True)
class Parameters:
    """What was tried: every figure as the balance tried was worked out with it, the
    staff lines, and the settings whose value tried is not the one in force."""

    default_item_weight: Decimal | None
    minimum_item_weight: Decimal | None
    default_site_weight: Decimal | None
    minimum_site_weight: Decimal | None
    default_circuit_weight: Decimal | None
    minimum_circuit_weight: Decimal | None
    stack_discount_pct: Decimal
    weight_per_resource_unit: Decimal
    staff: StaffAsTried
    changed: list[str]


@dataclass(frozen=True)
class Answer:
    """The capacity balance in force, the balance tried, and what was tried."""

    in_force: balance.Balance
    tried: balance.Balance
    parameters: Parameters


def _refusal(wrong: Sequence[Invalid]) -> Invalid:
    """Return the refusal of a Try, which names every wrong value at its own field: the
    refusal of the value itself, where one alone is wrong."""
    if len(wrong) == 1:
        return wrong[0]
    fields = {field: said for one in wrong for field, said in one.fields.items()}
    return Invalid("the values to try are not valid", fields)


def checked_figures(
    base: weights.Figures, asked: Mapping[str, Any], wrong: list[Invalid]
) -> weights.Figures:
    """Return the figures to try: those in force, with each that is asked for checked
    as its setting checks a change. None is the setting's default. The refusal of each
    that is not valid is added to `wrong`."""
    values: dict[str, Decimal | None] = {}
    for key in weights.KEYS:
        if key not in asked:
            continue
        given = asked[key]
        spec = settings.SPECS[key]
        if given is None:
            values[key] = None if spec.default is None else Decimal(str(spec.default))
            continue
        try:
            spec.check(str(given) if isinstance(given, Decimal) else given)
        except Invalid as error:
            what = not_valid(f"the value of {key}")
            wrong.append(Invalid(what, {key: error.fields.get("value", "")}))
            continue
        values[key] = Decimal(str(given).strip())
    return base.with_values(values)


def _units(field: str, value: Any, what: str, wrong: list[Invalid]) -> Decimal:
    """Return a quantity or the units of one, checked as those of a line that is saved.
    The refusal of one that is not valid is added to `wrong`, and 0 stands in for it. It
    names the number, `what`, and says what is allowed."""
    try:
        number = value if isinstance(value, Decimal) else Decimal(records.number_text(value))
    except ValueError, InvalidOperation:
        number = Decimal(-1)
    if (
        isinstance(value, bool)
        or not number.is_finite()
        or number < 0
        or number > BIGGEST
        or number != number.quantize(HUNDREDTH)
    ):
        wrong.append(Invalid(not_valid(what), {field: NOT_NEGATIVE_TWO_PLACES}))
        return Decimal(0)
    return number


def _staff_line(db: Session, hid: Any, field: str, named: set[str]) -> CapacityLine:
    """Return a staff line that adds and is there, as a Try names it, by its HID, once:
    `named` holds the HIDs of those it named before."""
    line = db.get(CapacityLine, hid) if isinstance(hid, str) else None
    if line is None:
        raise Invalid(no_such("line"), {field: no_such("capacity line", hid)})
    if not capacity.can_be_multiplied(line):
        raise Invalid(
            f"{line.name} is not a staff line that adds",
            {field: f"{line.name} is not a supply line of the category staff that adds"},
        )
    if line.record_status == "retired":
        raise Invalid(is_retired(line.name), {field: is_retired(line.name)})
    if line.hid in named:
        raise Invalid(
            f"{line.name} is named twice", {field: f"{line.name} is changed or left out once"}
        )
    named.add(line.hid)
    return line


def checked_staff(
    db: Session, asked: Mapping[str, Any], wrong: list[Invalid]
) -> tuple[balance.StaffTried, StaffAsTried]:
    """Return the staff lines to try, checked: as the balance takes them, and as the
    answer says what was tried. A line that is there is named once. The refusal of each
    value that is not valid is added to `wrong`."""
    named: set[str] = set()
    changed: dict[str, CapacityLine] = {}
    change: list[LineTried] = []
    for number, one in enumerate(_listed(asked, "change")):
        field = f"staff.change.{number}"
        try:
            line = _staff_line(db, one.get("hid"), field, named)
        except Invalid as error:
            wrong.append(error)
            continue
        quantity = _units(
            f"{field}.quantity",
            one["quantity"] if one.get("quantity") is not None else line.quantity or Decimal(0),
            f"the quantity of {line.name}",
            wrong,
        )
        units_each = _units(
            f"{field}.units_each",
            one["units_each"]
            if one.get("units_each") is not None
            else line.units_each or Decimal(0),
            f"the number of units of one of {line.name}",
            wrong,
        )
        changed[line.hid] = balance.line_tried(
            line.hid, line.name, quantity, units_each, line.annual_cost
        )
        change.append(LineTried(line.hid, line.name, quantity, units_each, quantity * units_each))
    leave_out: list[LeftOut] = []
    for number, hid in enumerate(_listed(asked, "leave_out")):
        field = f"staff.leave_out.{number}"
        try:
            line = _staff_line(db, hid, field, named)
        except Invalid as error:
            wrong.append(error)
            continue
        leave_out.append(LeftOut(line.hid, line.name))
    added: list[CapacityLine] = []
    add: list[LineTried] = []
    for number, one in enumerate(_listed(asked, "add")):
        field = f"staff.add.{number}"
        try:
            name = records.clean(one.get("name"), f"{field}.name")
            if not isinstance(name, str):
                raise Invalid("a staff line has a name", {f"{field}.name": REQUIRED})
        except Invalid as error:
            # Its numbers are checked all the same.
            wrong.append(error)
            name = ""
        quantity = _units(
            f"{field}.quantity",
            one["quantity"] if one.get("quantity") is not None else 1,
            f"the quantity of {name}",
            wrong,
        )
        units_each = _units(
            f"{field}.units_each",
            one.get("units_each"),
            f"the number of units of one of {name}",
            wrong,
        )
        # Its own HID in the balance alone, which never names it: no line names it.
        added.append(balance.line_tried(f"tried-{number + 1}", name, quantity, units_each))
        add.append(LineTried(None, name, quantity, units_each, quantity * units_each))
    tried = balance.StaffTried(
        added=tuple(added),
        changed=changed,
        left_out=frozenset(one.hid for one in leave_out),
    )
    return tried, StaffAsTried(add=add, change=change, leave_out=leave_out)


def _listed(asked: Mapping[str, Any], name: str) -> Sequence[Any]:
    found = asked.get(name) or []
    if not isinstance(found, list | tuple):
        raise Invalid(not_valid(f"staff.{name}"), {f"staff.{name}": "a list"})
    return found


def capacity_tried(db: Session, asked: Mapping[str, Any]) -> Answer:
    """Return the capacity balance in force and the balance that what is asked would
    give, worked out as the report works it out, as of today. Nothing is saved.

    `asked` holds the figures to try, by the names of their settings, each left out to
    be as it is in force, and `staff`, with `add`, `change` and `leave_out`.
    """
    base = weights.in_force(db)
    wrong: list[Invalid] = []
    figures = checked_figures(base, asked, wrong)
    staff, said = checked_staff(db, asked.get("staff") or {}, wrong)
    if wrong:
        raise _refusal(wrong)
    in_force = balance.kept_balance(db)
    tried = balance.balance(db, in_force.as_of, figures=figures, staff=staff)
    changed = [
        key
        for key in (*weights.WEIGHT_SETTINGS, "weight_per_resource_unit", "stack_discount_pct")
        if getattr(figures, key) != getattr(base, key)
    ]
    shown = {one.name: getattr(figures, one.name) for one in fields(weights.Figures)}
    return Answer(
        in_force=in_force,
        tried=tried,
        parameters=Parameters(**shown, staff=said, changed=changed),
    )
