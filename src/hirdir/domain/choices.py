"""Choices: the editable lists that some fields take their values from."""

import re
from collections.abc import Sequence
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from hirdir.db.models import (
    CapacityLine,
    CatalogEntry,
    Choice,
    Circuit,
    CircuitCarrier,
    CircuitContact,
    ContactAssignment,
    ExternalSystem,
    Item,
    ItemReplacement,
    Location,
    ReferenceFile,
)
from hirdir.domain import audit, held, ordering, records
from hirdir.domain.audit import AuditContext, change
from hirdir.domain.errors import (
    REQUIRED,
    Conflict,
    Existing,
    Invalid,
    NotFound,
    counted,
    no_such,
    not_valid,
)

LISTS = (
    "catalog_type",
    "catalog_function",
    "platform",
    "state_reason",
    "item_condition",
    "contact_role",
    "location_kind",
    "replacement_reason",
    "capacity_category",
    "circuit_type",
    "carrier_role",
    "reference_kind",
    "system_kind",
)
VALUE = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}")
FIELDS = ("list_name", "value", "label", "sort", "active")
ORDER = ordering.Arranged("choice", "sort", ordering.by_tens)

# Where the values of each list are stored, so that one in use is never removed: the
# column, and, where the column holds values that are of no list as well, the rows of
# it that hold this list's.
USES: dict[str, tuple[tuple[Any, ...], ...]] = {
    "catalog_type": ((CatalogEntry, CatalogEntry.type),),
    "catalog_function": ((CatalogEntry, CatalogEntry.function),),
    # A model's usual platform, and an item's own (P-393).
    "platform": ((CatalogEntry, CatalogEntry.platform), (Item, Item.platform)),
    "state_reason": ((Item, Item.state_reason),),
    "item_condition": ((Item, Item.condition),),
    "replacement_reason": ((ItemReplacement, ItemReplacement.reason),),
    "contact_role": (
        (ContactAssignment, ContactAssignment.role),
        # A site contact of a side of a circuit. A contact with no side is one of the
        # carrier's, as `account_manager` or `support_contact`, which are of no list.
        (CircuitContact, CircuitContact.role, CircuitContact.side.is_not(None)),
    ),
    "circuit_type": ((Circuit, Circuit.circuit_type),),
    "carrier_role": ((CircuitCarrier, CircuitCarrier.role),),
    "reference_kind": ((ReferenceFile, ReferenceFile.kind),),
    "location_kind": ((Location, Location.kind),),
    "capacity_category": ((CapacityLine, CapacityLine.category),),
    "system_kind": ((ExternalSystem, ExternalSystem.kind),),
}


def _checked_list(list_name: str) -> str:
    name = records.key(list_name)
    if name not in LISTS:
        raise Invalid(no_such("list"), {"list": f"one of {', '.join(LISTS)}"})
    return name


def list_choices(db: Session, list_name: str = "") -> list[Choice]:
    """Return the choices of one list, or of every list, in their order."""
    query = select(Choice).order_by(Choice.list_name, Choice.sort, Choice.value_key)
    if list_name:
        query = query.where(Choice.list_name == _checked_list(list_name))
    return list(db.scalars(query))


def get_choice(db: Session, hid: str) -> Choice:
    """Return the choice with hid."""
    choice = db.get(Choice, hid)
    if choice is None:
        raise NotFound(no_such("choice", hid))
    return choice


def checked(db: Session, list_name: str, value: str, field: str) -> str:
    """Return value as the list spells it, or refuse a value the list does not offer. The
    list is read once while a file of items or of models is worked, which changes no
    choice."""
    offered = held.kept(
        db,
        ("choices", list_name),
        lambda: {c.value_key: c.value for c in list_choices(db, list_name) if c.active},
    )
    spelt = offered.get(records.key(value))
    if spelt is None:
        raise Invalid(
            f"{value} is not a choice of {list_name}",
            {field: f"one of {', '.join(offered.values())}"},
        )
    return spelt


def is_offered(db: Session, list_name: str, value: str) -> bool:
    """Say whether a list has value and offers it: it is there and active."""
    choice = db.scalar(
        select(Choice).where(Choice.list_name == list_name, Choice.value_key == records.key(value))
    )
    return choice is not None and choice.active


def uses(db: Session, choice: Choice) -> int:
    """Return how many records hold this choice."""
    total = 0
    for model, column, *which in USES.get(choice.list_name, ()):
        held = select(func.count()).select_from(model).where(column == choice.value, *which)
        total += db.scalar(held) or 0
    return total


def create_choice(
    db: Session,
    context: AuditContext,
    *,
    list_name: str,
    value: str,
    label: str = "",
    sort: int = 0,
    active: bool = True,
) -> Choice:
    """Add a value to a list."""
    list_name = _checked_list(list_name)
    value = records.key(value)
    if not VALUE.fullmatch(value):
        raise Invalid(
            not_valid("the value"),
            {"value": "1 to 40 lower-case letters, digits, hyphens or underscores"},
        )
    taken = db.scalar(
        select(Choice).where(Choice.list_name == list_name, Choice.value_key == value)
    )
    if taken is not None:
        raise Conflict(
            f"{list_name} already has the value {value}",
            {"value": "the list already has this value"},
            Existing("choice", taken.hid, taken.label or taken.value),
        )
    choice = Choice(
        list_name=list_name,
        value=value,
        value_key=value,
        label=records.clean(label, "label") or value,
        sort=sort,
        active=active,
    )
    records.created(db, context, "choice", choice, FIELDS, names={"list_name": "list"})
    return choice


def update_choice(
    db: Session, context: AuditContext, hid: str, row_version: int, fields: dict[str, Any]
) -> Choice:
    """Change the label, the place in the order, or whether a choice is offered."""
    choice = get_choice(db, hid)
    records.refuse_stale(choice, row_version)
    values: dict[str, Any] = {}
    if "label" in fields:
        label = records.clean(fields["label"], "label", choice)
        if label is None:
            raise Invalid(not_valid("the label"), {"label": REQUIRED})
        values["label"] = label
    for name in ("sort", "active"):
        if name in fields:
            if fields[name] is None:
                raise Invalid(not_valid(name), {name: REQUIRED})
            values[name] = fields[name]
    records.apply(db, context, "choice", choice, row_version, values)
    return choice


def order_choices(
    db: Session, context: AuditContext, list_name: str, sent: Sequence[ordering.Placed]
) -> Sequence[Choice]:
    """Put the values of one list in another order, all of them in one change (P-400)."""
    name = _checked_list(list_name)
    return ordering.save(db, context, ORDER, lambda: list_choices(db, name), sent)


def delete_choice(db: Session, context: AuditContext, hid: str) -> None:
    """Remove a choice that no record holds. One in use can only be made inactive."""
    choice = get_choice(db, hid)
    count = uses(db, choice)
    if count:
        raise Conflict(
            f"{choice.value} is in use on {counted(count, 'record')}; "
            "make it inactive instead of removing it"
        )
    audit.record(
        db,
        context,
        "delete",
        "choice",
        choice.hid,
        [change("list", choice.list_name, None), change("value", choice.value, None)],
    )
    db.delete(choice)
