"""The order of a list that people arrange: one rule for every such list (P-400).

A list is saved whole. A person sends every row of it in the new order, each with the
version it was read at. All of them are checked before any is written, so an order is
stored whole or not at all, and each row whose number changes is audited.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from itertools import pairwise
from typing import Any

from sqlalchemy.orm import Session

from hirdir.db import dialect
from hirdir.domain import records
from hirdir.domain.audit import AuditContext
from hirdir.domain.errors import Invalid, StaleVersion, not_valid

# What a list of choices is numbered by, so that there is room between two values.
STEP = 10
ROWS = "rows"


@dataclass(frozen=True)
class Placed:
    """One row of the new order: which, the version it was read at, and the number it is
    to have, where the request gives the numbers itself."""

    hid: str
    row_version: int
    number: int | None = None


@dataclass(frozen=True)
class Arranged:
    """A list that people put in order: the kind of its rows as the audit trail names it,
    the field that holds a row's number, and what works the numbers out."""

    record_type: str
    field: str
    numbered: Callable[[Sequence[Any], Sequence[Any], str], list[int]]


def by_tens(now: Sequence[Any], order: Sequence[Any], field: str) -> list[int]:
    """Number the rows 10, 20, 30, each with a number of its own."""
    return [(place + 1) * STEP for place in range(len(order))]


def sharing(now: Sequence[Any], order: Sequence[Any], field: str) -> list[int]:
    """Number the rows 1, 2, 3. Two next to each other that shared a number, and stand as
    they stood, go on sharing one: a tie made on purpose stays until one of the two is
    moved, or another is put between them."""
    stood = {row.hid: place for place, row in enumerate(now)}
    numbers = [1]
    for before, row in pairwise(order):
        tied = getattr(before, field) == getattr(row, field) and stood[before.hid] < stood[row.hid]
        numbers.append(numbers[-1] + (0 if tied else 1))
    return numbers


def _given(sent: Sequence[Placed]) -> list[int] | None:
    """Return the numbers that a request gives its rows, or None where it gives none."""
    numbers = [one.number for one in sent if one.number is not None]
    if not numbers:
        return None
    if len(numbers) != len(sent) or numbers != sorted(numbers):
        raise Invalid(
            not_valid("the order"),
            {ROWS: "a number for every row or for none, none lower than the one before"},
        )
    return numbers


def save(
    db: Session,
    context: AuditContext,
    arranged: Arranged,
    read: Callable[[], Sequence[Any]],
    sent: Sequence[Placed],
) -> Sequence[Any]:
    """Store the order of a list, whole or not at all, and return the list in it.

    `read` gives the list as it is stored, in its order. A list that is not the one the
    request was made from, by a version, a row more or a row less, is refused as stale. The
    order as it stands changes nothing, whatever its numbers are.
    """
    # Checked against the whole list, so nobody may be changing it.
    dialect.hold_other_writers(db)
    wanted = [one.hid for one in sent]
    if len(set(wanted)) != len(wanted):
        raise Invalid(not_valid("the order"), {ROWS: "each row once"})
    given = _given(sent)
    now = read()
    held = {row.hid: row for row in now}
    if held.keys() != set(wanted):
        raise StaleVersion("this list has rows that the order does not, or the order has others")
    for one in sent:
        records.refuse_stale(held[one.hid], one.row_version)
    order = [held[hid] for hid in wanted]
    if given is None:
        if order == list(now):
            return now
        given = arranged.numbered(now, order, arranged.field)
    # Every number is worked out before the first is written: `sharing` reads the old ones.
    for row, number in zip(order, given, strict=True):
        records.apply(
            db, context, arranged.record_type, row, row.row_version, {arranged.field: number}
        )
    return read()
