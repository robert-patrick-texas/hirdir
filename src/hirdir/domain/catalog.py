"""The catalog: vendors, and what is true of every item of one model.

A vendor and its models say too how a tool recognizes a model (P-337): by the enterprise
number of the vendor, the SNMP identifiers of the model, and other spellings of its PID.
"""

import re
from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from functools import partial
from typing import Any

from sqlalchemy import ColumnElement, false, or_, select, true
from sqlalchemy.orm import Session

from hirdir.db import dialect
from hirdir.db.models import CatalogEntry, Vendor
from hirdir.domain import choices, held, hosting, not_renewed, records, settings, tags
from hirdir.domain.audit import AuditContext
from hirdir.domain.errors import (
    A_DATE,
    REQUIRED,
    Conflict,
    Existing,
    Invalid,
    NotFound,
    no_such,
    not_valid,
)

VENDOR_FIELDS = ("name", "aliases", "enterprise_number", "notes", "review_status")
KINDS = settings.CATALOG_KINDS
REVIEW_STATUSES = ("reviewed", "unreviewed")
DATES = ("end_of_sale", "end_of_sw_support", "end_of_hw_support", "ldos")
AMOUNTS = ("est_value", "support_weight", "annual_support_cost")
TEXTS = ("model_name", "description")
# The list of platforms: a model's usual one, and an item's own (P-393).
PLATFORMS = "platform"
ENTRY_FIELDS = (
    "vendor_hid",
    "pid",
    "pid_aliases",
    "sys_object_ids",
    "model_name",
    "kind",
    "type",
    "function",
    "platform",
    "description",
    *DATES,
    *AMOUNTS,
    "stack_discount_pct",
    "successor_hid",
    not_renewed.FIELD,
    "review_status",
    "links",
    "record_status",
)
RECORD_TYPE = "catalog_entry"
# What every SNMP identifier of a model begins with, before the enterprise number of who
# made it: `iso.org.dod.internet.private.enterprise`.
ENTERPRISES = "1.3.6.1.4.1."
# An identifier in dotted decimal. Each number of one is at most 32 bits long.
_DOTTED = re.compile(r"(?:0|[1-9][0-9]{0,9})(?:\.(?:0|[1-9][0-9]{0,9}))*")
MOST_OF_AN_ARC = 2**32 - 1
# As large a whole number as a file takes.
MOST_ENTERPRISE_NUMBER = 1_000_000_000


# --- vendors -----------------------------------------------------------------------


def get_vendor(db: Session, hid: str) -> Vendor:
    """Return the vendor with hid."""
    vendor = db.get(Vendor, hid)
    if vendor is None:
        raise NotFound(no_such("vendor", hid))
    return vendor


def find_vendor(db: Session, name: str) -> Vendor | None:
    """Return the vendor known by name, as its own name or as one of its aliases. The
    aliases are searched by the database, where every vendor was read for each name that
    is no vendor's own (P-378)."""
    vendor = db.scalar(select(Vendor).where(Vendor.name_key == records.key(name)))
    if vendor is not None:
        return vendor
    # As it was given: the database folds it as it folds the aliases.
    aliased = dialect.lists_text(Vendor.aliases, [name.strip()])
    return db.scalar(select(Vendor).where(aliased).order_by(Vendor.hid).limit(1))


def _checked_vendor(db: Session, fields: dict[str, Any], vendor: Vendor | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    names: list[str] = []
    if "name" in fields:
        name = records.clean(fields["name"], "name", vendor)
        if name is None:
            raise Invalid(not_valid("the name"), {"name": REQUIRED})
        values["name"] = name
        values["name_key"] = records.key(name)
        names.append(name)
    if "aliases" in fields or ("name" in values and vendor is not None):
        # A new name is checked against the aliases too: a vendor renamed to one of its
        # own aliases no longer lists it as another spelling.
        own = values.get("name", vendor.name if vendor is not None else "")
        given = fields.get("aliases", vendor.aliases if vendor else [])
        aliases: dict[str, str] = {}
        for alias in given or []:
            alias = records.clean(alias, "aliases", vendor)
            if alias is not None and ";" in alias:
                raise Invalid(
                    not_valid("an alias"),
                    {"aliases": "no semicolon: it separates aliases in a file"},
                )
            if alias is not None and records.key(alias) != records.key(own):
                aliases.setdefault(records.key(alias), alias)
        values["aliases"] = list(aliases.values())
        names += values["aliases"]
    for name in names:
        taken = find_vendor(db, name)
        if taken is not None and (vendor is None or taken.hid != vendor.hid):
            field = "name" if name == values.get("name") else "aliases"
            raise Conflict(
                f"{name} is already the vendor {taken.name}",
                {field: f"{name} is a name of the vendor {taken.name}"},
                Existing("vendor", taken.hid, taken.name),
            )
    if "enterprise_number" in fields:
        values["enterprise_number"] = _enterprise_number(db, fields["enterprise_number"], vendor)
    if "notes" in fields:
        values["notes"] = records.clean(fields["notes"], "notes", vendor)
    if "review_status" in fields:
        values["review_status"] = _review_status(fields["review_status"])
    return values


def _enterprise_number(db: Session, number: Any, vendor: Vendor | None) -> int | None:
    """Return the enterprise number of a vendor, one that no other vendor has and that
    every identifier of its models lies beneath (P-337, P-351)."""
    name = "enterprise_number"
    if number is None:
        return None
    if (
        isinstance(number, bool)
        or not isinstance(number, int)
        or not 1 <= number <= MOST_ENTERPRISE_NUMBER
    ):
        raise Invalid(
            not_valid("the enterprise number"),
            {name: f"a whole number from 1 to {MOST_ENTERPRISE_NUMBER:,}"},
        )
    # Checked against the models of the vendor, so nobody else may be changing them.
    dialect.hold_other_writers(db)
    taken = db.scalar(select(Vendor).where(Vendor.enterprise_number == number))
    if taken is not None and (vendor is None or taken.hid != vendor.hid):
        raise Conflict(
            f"{number} is already the number of the vendor {taken.name}",
            {name: f"{number} is the number of the vendor {taken.name}"},
            Existing("vendor", taken.hid, taken.name),
        )
    if vendor is not None:
        for entry in db.scalars(
            select(CatalogEntry)
            .where(CatalogEntry.vendor_hid == vendor.hid)
            .order_by(CatalogEntry.pid_key)
        ):
            for identifier in entry.sys_object_ids:
                if not identifier.startswith(f"{ENTERPRISES}{number}."):
                    raise Invalid(
                        "a model of the vendor has an identifier outside the number",
                        {
                            name: f"{entry.pid} has the SNMP identifier {identifier}, which is "
                            f"not beneath {ENTERPRISES}{number}: correct that first"
                        },
                    )
    return number


def _review_status(value: Any) -> str:
    status = records.key(str(value or ""))
    if status not in REVIEW_STATUSES:
        raise Invalid(
            not_valid("the review status"),
            {"review_status": f"one of {', '.join(REVIEW_STATUSES)}"},
        )
    return status


def create_vendor(db: Session, context: AuditContext, fields: dict[str, Any]) -> Vendor:
    """Create a vendor."""
    vendor = Vendor(**_checked_vendor(db, {"name": None, **fields}, None))
    records.created(db, context, "vendor", vendor, VENDOR_FIELDS)
    return vendor


def update_vendor(
    db: Session, context: AuditContext, hid: str, row_version: int, fields: dict[str, Any]
) -> Vendor:
    """Change a vendor."""
    vendor = get_vendor(db, hid)
    records.refuse_stale(vendor, row_version)
    records.apply(db, context, "vendor", vendor, row_version, _checked_vendor(db, fields, vendor))
    return vendor


# --- catalog entries ---------------------------------------------------------------


def get_entry(db: Session, hid: str) -> CatalogEntry:
    """Return the catalog entry with hid."""
    entry = db.get(CatalogEntry, hid)
    if entry is None:
        raise NotFound(no_such("catalog entry", hid))
    return entry


def models_named(db: Session, text: str, vendor_hid: str | None = None) -> list[CatalogEntry]:
    """Return the models that text names, of one vendor where one is given: those with it
    as their PID, or where there is none, those with it among their aliases (P-337)."""
    wanted = records.key(text)
    found = models_where(db, CatalogEntry.pid_key == wanted, vendor_hid)
    if found or _none_lists(db, CatalogEntry.pid_aliases, wanted):
        return found
    return models_where(db, has_alias(db, [wanted]), vendor_hid)


def has_alias(db: Session, keys: Sequence[str]) -> ColumnElement[bool]:
    """Return the test that a model has one of keys among the aliases of its PID."""
    return _lists(db, CatalogEntry.pid_aliases, keys)


def _lists(
    db: Session, column: Any, keys: Sequence[str], own: str | None = None
) -> ColumnElement[bool]:
    """Return the test that a model has one of keys in a list of its own, its aliases or its
    SNMP identifiers; whether the model `own` has one is not asked. While what is looked up
    is held, the models are known, but for a key that a row of the file has given or taken
    since: that one is looked for as it stands (P-361)."""
    if held.of(db) is None:
        return dialect.lists_text(column, keys)
    listed, since = _listed(db, column), _touched(db)
    found = {hid for key in keys if key not in since for hid in listed.get(key, ())} - {own}
    again = [key for key in keys if key in since]
    tests: list[ColumnElement[bool]] = [CatalogEntry.hid.in_(found)] if found else []
    if again:
        tests.append(dialect.lists_text(column, again))
    return or_(*tests) if tests else false()


def _none_lists(db: Session, column: Any, key: str) -> bool:
    """Say whether what is held tells that no model has key in a list of its own."""
    if held.of(db) is None:
        return False
    return key not in _listed(db, column) and key not in _touched(db)


def _listed(db: Session, column: Any) -> dict[str, list[str]]:
    """Return the HIDs of the models that have each text in a list, as it is compared: read
    once while a file of items or of models is worked or a page is shaped, so that the lists
    of every model are not searched for each text that none has. What a row of a file of
    models changes of them since is in `_touched`."""

    def read() -> dict[str, list[str]]:
        one = dialect.list_values(column).table_valued("value")
        listed = select(dialect.folded(one.c.value), CatalogEntry.hid).join(one, true())
        found: dict[str, list[str]] = {}
        for text, hid in db.execute(listed):
            found.setdefault(text, []).append(hid)
        return found

    return held.kept(db, column.key, read)


def _touched(db: Session) -> set[str]:
    """Return the aliases and the SNMP identifiers that a row of the file has given a model
    or taken off one while what is held stands (P-361)."""
    return held.kept(db, "touched_spellings", set)


def models_where(
    db: Session, test: ColumnElement[bool], vendor_hid: str | None = None
) -> list[CatalogEntry]:
    """Return the models that meet a test, of one vendor where one is given, in order."""
    query = select(CatalogEntry).where(test)
    if vendor_hid is not None:
        query = query.where(CatalogEntry.vendor_hid == vendor_hid)
    return list(db.scalars(query.order_by(CatalogEntry.vendor_hid, CatalogEntry.pid_key)))


# --- how a tool recognizes a model (P-337, P-351) ---


def model_label(vendor: Vendor, entry: CatalogEntry) -> str:
    """Return how a model is named to people: its vendor and its PID."""
    return f"{vendor.name} {entry.pid}"


def _label(db: Session, entry: CatalogEntry) -> str:
    return model_label(get_vendor(db, entry.vendor_hid), entry)


def _checked_aliases(given: Any, own_key: str, entry: CatalogEntry | None) -> list[str]:
    """Return the aliases of a PID, each once, and without the PID itself."""
    aliases: dict[str, str] = {}
    for alias in given or []:
        alias = records.clean(alias, "pid_aliases", entry)
        if alias is None or records.key(alias) == own_key:
            continue
        if ";" in alias:
            raise Invalid(
                not_valid("an alias"),
                {"pid_aliases": "no semicolon: it separates aliases in a file"},
            )
        aliases.setdefault(records.key(alias), alias)
    return list(aliases.values())


def spelling_taken(
    db: Session, field: str, texts: Sequence[str], vendor_hid: str, entry: CatalogEntry | None
) -> Conflict | None:
    """Return the refusal of a PID, or the first of several aliases, that another model of
    the vendor has, as its PID or as an alias, saying which model and the way on; or None.
    Whether another model has any of them is asked once for all, and most often none has.
    A file names in these words a model that stands in the way of a row (P-365)."""
    own = entry.hid if entry is not None else None
    keys = [records.key(text) for text in texts]
    if not keys:
        return None
    has_one = or_(CatalogEntry.pid_key.in_(keys), _lists(db, CatalogEntry.pid_aliases, keys, own))
    if all(taken.hid == own for taken in models_where(db, has_one, vendor_hid)):
        return None
    for text in texts:
        for taken in models_named(db, text, vendor_hid):
            if taken.hid == own:
                continue
            label = _label(db, taken)
            if taken.pid_key != records.key(text):
                found = f"{text} is an alias of {label}"
                said = f"{found}: to use it here, take it off that model first"
            else:
                found = f"this vendor already has the PID {taken.pid}"
                said = (
                    "this vendor already has an entry with this PID"
                    if field == "pid"
                    else f"{text} is the PID of {label}: to use it here, give that model another "
                    "PID, and retire it"
                )
            return Conflict(found, {field: said}, Existing(RECORD_TYPE, taken.hid, label))
    return None


def _checked_identifiers(given: Any) -> list[str]:
    """Return SNMP identifiers in dotted decimal, each once. One that a tool prints with
    a dot in front is the same without it."""
    found: dict[str, None] = {}
    for text in given or []:
        identifier = (records.stripped(text) or "").removeprefix(".")
        if not identifier:
            continue
        if (
            not _DOTTED.fullmatch(identifier)
            or not identifier.startswith(ENTERPRISES)
            or any(int(arc) > MOST_OF_AN_ARC for arc in identifier.split("."))
        ):
            raise Invalid(
                not_valid("an SNMP identifier"),
                {
                    "sys_object_ids": f"{identifier} is not an SNMP identifier of a model: "
                    f"numbers joined with dots, beginning with {ENTERPRISES}"
                },
            )
        found.setdefault(identifier)
    return list(found)


def _refuse_identifiers(
    db: Session, identifiers: Sequence[str], vendor_hid: str, entry: CatalogEntry | None
) -> None:
    """Refuse an SNMP identifier that is not beneath the number of the model's vendor, or
    that another model has, of whatever vendor."""
    vendor = get_vendor(db, vendor_hid)
    for identifier in identifiers:
        beneath = f"{ENTERPRISES}{vendor.enterprise_number}"
        if vendor.enterprise_number is not None and not identifier.startswith(f"{beneath}."):
            raise Invalid(
                not_valid("an SNMP identifier"),
                {
                    "sys_object_ids": f"{identifier} is not beneath {beneath}, the number of "
                    f"{vendor.name}"
                },
            )
        if _none_lists(db, CatalogEntry.sys_object_ids, identifier):
            continue
        own = entry.hid if entry is not None else None
        for taken in models_where(db, _lists(db, CatalogEntry.sys_object_ids, [identifier], own)):
            if taken.hid == own:
                continue
            label = _label(db, taken)
            raise Conflict(
                f"{identifier} is already an identifier of {label}",
                {
                    "sys_object_ids": f"{label} has {identifier}. One that several models "
                    "answer belongs on none of them"
                },
                Existing(RECORD_TYPE, taken.hid, label),
            )


def _recognized(
    db: Session, fields: dict[str, Any], values: dict[str, Any], entry: CatalogEntry | None
) -> None:
    """Check a model's PID, the other spellings of it and its SNMP identifiers against the
    other models, whenever one of them or the vendor is given: a model that moves to
    another vendor is held to what that one has."""
    if not {"vendor_hid", "pid", "pid_aliases", "sys_object_ids"} & fields.keys():
        return
    # No constraint of the database holds an alias or an identifier, so nobody else may
    # be giving one meanwhile.
    dialect.hold_other_writers(db)

    def final(name: str) -> Any:
        return values.get(name, getattr(entry, name, None))

    vendor_hid, moved = final("vendor_hid"), "vendor_hid" in values
    if moved or "pid" in values:
        refused = spelling_taken(db, "pid", [final("pid")], vendor_hid, entry)
        if refused is not None:
            raise refused
    if moved or "pid" in values or "pid_aliases" in fields:
        given = fields.get("pid_aliases", getattr(entry, "pid_aliases", None))
        aliases = _checked_aliases(given, final("pid_key"), entry)
        refused = spelling_taken(db, "pid_aliases", aliases, vendor_hid, entry)
        if refused is not None:
            raise refused
        values["pid_aliases"] = aliases
    if moved or "sys_object_ids" in fields:
        given = fields.get("sys_object_ids", getattr(entry, "sys_object_ids", None))
        identifiers = _checked_identifiers(given)
        _refuse_identifiers(db, identifiers, vendor_hid, entry)
        values["sys_object_ids"] = identifiers
    if held.of(db) is not None:
        # Before the write, and left so where the row is undone after it: what was touched
        # is looked for as it stands, which is right either way (P-361).
        for name in ("pid_aliases", "sys_object_ids"):
            if name in values:
                old = map(records.key, getattr(entry, name, None) or ())
                _touched(db).update({*old} ^ {*map(records.key, values[name])})


# --- end of how a tool recognizes a model ---


def _amount(name: str, value: Any, highest: Decimal | None = None) -> Decimal | None:
    value = records.checked_amount(name, value)
    if value is not None and highest is not None and value > highest:
        raise Invalid(not_valid(name), {name: f"at most {highest}"})
    return value


def checked_inherited(fields: dict[str, Any]) -> dict[str, Any]:
    """Return the dates and amounts in fields, checked. Items override the same ones."""
    values: dict[str, Any] = {}
    for name in DATES:
        if name in fields:
            if fields[name] is not None and not isinstance(fields[name], date):
                raise Invalid(not_valid(name), {name: A_DATE})
            values[name] = fields[name]
    for name in AMOUNTS:
        if name in fields:
            values[name] = _amount(name, fields[name])
    return values


def _checked_entry(
    db: Session, fields: dict[str, Any], entry: CatalogEntry | None
) -> dict[str, Any]:
    values = checked_inherited(fields)
    if "vendor_hid" in fields:
        if not fields["vendor_hid"]:
            raise Invalid("a catalog entry needs a vendor", {"vendor_hid": REQUIRED})
        try:
            values["vendor_hid"] = get_vendor(db, fields["vendor_hid"]).hid
        except NotFound as error:
            raise Invalid(str(error), {"vendor_hid": no_such("vendor")}) from None
    if "pid" in fields:
        pid = records.clean(fields["pid"], "pid", entry)
        if pid is None:
            raise Invalid("a catalog entry needs a PID", {"pid": REQUIRED})
        values["pid"] = pid
        values["pid_key"] = records.key(pid)
    _recognized(db, fields, values, entry)
    for name in TEXTS:
        if name in fields:
            values[name] = records.clean(fields[name], name, entry)
    if "kind" in fields:
        kind = records.key(str(fields["kind"] or ""))
        if kind not in KINDS:
            raise Invalid(not_valid("the kind"), {"kind": f"one of {', '.join(KINDS)}"})
        if entry is not None and kind != entry.kind and not hosting.runs_on_a_host(kind):
            # An item of the model that names a host keeps a model of a kind that has one.
            dialect.hold_other_writers(db)
            hosted = hosting.model_hosts(db, entry.hid)
            if hosted is not None:
                raise Invalid(
                    "an item of the model runs on a host",
                    {
                        "kind": f"{hosting.shown_name(hosted)} is of this model and runs on a "
                        f"host; a {kind.replace('_', ' ')} runs on nothing. Clear its host first"
                    },
                )
        values["kind"] = kind
    for name, list_name in (
        ("type", "catalog_type"),
        ("function", "catalog_function"),
        # The platform the model usually runs (P-393).
        ("platform", PLATFORMS),
    ):
        if name in fields:
            given = records.clean(fields[name], name)
            held_now = getattr(entry, name) if entry is not None else None
            if (
                given is not None
                and held_now is not None
                and records.key(given) == records.key(held_now)
            ):
                # The value it has, in any case, stays as the list spells it, though the
                # list offers it no more (P-393).
                given = held_now
            elif given is not None:
                # Looked up once while a file of models is worked, which changes no choice.
                given = held.kept(
                    db,
                    ("choice", list_name, records.key(given)),
                    partial(choices.checked, db, list_name, given, name),
                )
            values[name] = given
    if "stack_discount_pct" in fields:
        values["stack_discount_pct"] = _amount(
            "stack_discount_pct", fields["stack_discount_pct"], Decimal(100)
        )
    if "successor_hid" in fields:
        successor = fields["successor_hid"] or None
        if successor is not None:
            if entry is not None and successor == entry.hid:
                raise replaces_itself()
            if db.get(CatalogEntry, successor) is None:
                raise Invalid(
                    not_valid("the successor"),
                    {"successor_hid": no_such("catalog entry")},
                )
        values["successor_hid"] = successor
    if not_renewed.FIELD in fields:
        # Not to be renewed, for every item of the model that says nothing of its own.
        values[not_renewed.FIELD] = not_renewed.checked(fields[not_renewed.FIELD], inherits=False)
    if "review_status" in fields:
        values["review_status"] = _review_status(fields["review_status"])
    if records.LINKS in fields:
        # The links of the model: every item of it answers them.
        values[records.LINKS] = records.checked_links(fields[records.LINKS], record=entry)
    if "record_status" in fields:
        values["record_status"] = records.checked_status(fields["record_status"])
    return values


def replaces_itself() -> Invalid:
    """Return the refusal of a model named as its own successor."""
    return Invalid(not_valid("the successor"), {"successor_hid": "a model does not replace itself"})


def create_entry(db: Session, context: AuditContext, fields: dict[str, Any]) -> CatalogEntry:
    """Create a catalog entry."""
    labels = fields.pop("tags", None) or []
    entry = CatalogEntry(**_checked_entry(db, {"vendor_hid": None, "pid": None, **fields}, None))
    records.created(
        db,
        context,
        RECORD_TYPE,
        entry,
        ENTRY_FIELDS,
        then=(lambda: tags.set_labels(db, RECORD_TYPE, entry.hid, labels)) if labels else None,
    )
    return entry


def update_entry(
    db: Session, context: AuditContext, hid: str, row_version: int, fields: dict[str, Any]
) -> CatalogEntry:
    """Change a catalog entry.

    Every item of the model sees a changed date or amount the next time it is read. No
    item is written to, so no item's version changes.
    """
    entry = get_entry(db, hid)
    records.refuse_stale(entry, row_version)
    has_tags = "tags" in fields
    labels = fields.pop("tags", None) or []
    values = _checked_entry(db, fields, entry)
    tag_change = tags.set_labels(db, RECORD_TYPE, hid, labels) if has_tags else []
    records.apply(db, context, RECORD_TYPE, entry, row_version, values, tag_change)
    return entry


def retire_entry(db: Session, context: AuditContext, hid: str, row_version: int) -> CatalogEntry:
    """Retire a catalog entry. Items of the model keep it and what they inherit from it."""
    entry = get_entry(db, hid)
    records.apply(
        db,
        context,
        RECORD_TYPE,
        entry,
        row_version,
        {"record_status": "retired"},
        action="retire",
    )
    return entry
