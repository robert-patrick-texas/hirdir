"""What every editable record shares: clean text, stale-edit refusal and audited changes."""

from collections.abc import Callable, Generator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date, datetime
from decimal import Decimal
from functools import cache
from typing import Any
from unicodedata import category

from sqlalchemy import Select, inspect, select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from hirdir import clock, ids
from hirdir.db.models import AuditEvent, Contact
from hirdir.domain import audit
from hirdir.domain.audit import AuditContext, change
from hirdir.domain.errors import (
    A_DATE,
    DATES_NOT_VALID,
    REQUIRED,
    TRUE_OR_FALSE,
    Invalid,
    StaleVersion,
    no_such,
    not_valid,
)

RECORD_STATUSES = ("draft", "active", "retired")
RETIRED = "retired"
# The last place a link may take in its list of carriers or contacts.
MAX_PRIORITY = 1000


def view_statuses(include_drafts: bool, include_archived: bool = False) -> tuple[str, ...]:
    """Return the statuses of the records a view counts (P-373 (1)): `active`, `draft`
    where the drafts are shown, and `retired` where the retired are."""
    return (
        "active",
        *(("draft",) if include_drafts else ()),
        *((RETIRED,) if include_archived else ()),
    )


# Whether the record being made is one a row of a file makes retired (P-311): it is made
# so, in its one create event, and the links it keeps to records that are retired too
# are taken, as a retired record keeps its links in the app.
_MAKING_RETIRED: ContextVar[bool] = ContextVar("making_retired", default=False)


@contextmanager
def making_retired() -> Generator[None]:
    """Within it, the record a row of a file makes is made retired, as the row says."""
    token = _MAKING_RETIRED.set(True)
    try:
        yield
    finally:
        _MAKING_RETIRED.reset(token)


def is_making_retired() -> bool:
    """Say whether the record being made is one a file makes retired (P-311)."""
    return _MAKING_RETIRED.get()


def made_retired_by_a_file(db: Session, record_type: str, record: Any) -> bool:
    """Say whether a retired record was made retired by a row of a file, and is so still:
    its first event is its creation from a file, which says `retired`, and no event after
    changes its status. What stands on a retired record is taken from a file for such a
    one alone, and not for one retired in the app (P-311)."""
    if getattr(record, "record_status", None) != RETIRED:
        return False
    events = db.scalars(
        select(AuditEvent)
        .where(AuditEvent.record_type == record_type, AuditEvent.record_hid == record.hid)
        .order_by(AuditEvent.at, AuditEvent.hid)
    )
    first = True
    for event in events:
        statuses = [one for one in event.changes or [] if one.get("field") == "record_status"]
        if first:
            made = event.action == "create" and event.via == "import"
            if not made or not any(one.get("new") == RETIRED for one in statuses):
                return False
            first = False
        elif statuses or event.action == "retire":
            return False
    return not first


# The notes of the row of a file that is being worked, where one is (P-311), and what
# names a record in them: a link to a retired record that the app keeps once that record
# is retired, as an item keeps its retired model, is taken from a file, and the row says
# so in them.
_FILING: ContextVar[tuple[list[str], Callable[[Any], str]] | None] = ContextVar(
    "filing", default=None
)


@contextmanager
def filing(called: Callable[[Any], str]) -> Generator[list[str]]:
    """Within it, a row of a file is worked: the links it makes that the app keeps to a
    retired record are taken, each said in the notes it yields, with the record named by
    `called`, its label (P-373 (5)). The labels are built on this module, so the import
    that works the row gives them."""
    notes: list[str] = []
    token = _FILING.set((notes, called))
    try:
        yield notes
    finally:
        _FILING.reset(token)


def refuses_retired(found: Any, what: str = "", *, kept: bool = False) -> bool:
    """Say whether a new link to `found` is refused for its being retired.

    It is not from a record that a file makes retired, which keeps its links (P-311);
    nor, with `kept`, from a row of a file, where the link is one the app keeps once
    `found` is retired, an item's model, an owner's people, a contact's assignments:
    the row says it in its notes, as a record linked to a retired one. A link the app
    does not keep, a living item in a retired location, is refused to a file as well.
    """
    if getattr(found, "record_status", None) != RETIRED or is_making_retired():
        return False
    filed = _FILING.get()
    if not kept or filed is None:
        return True
    _, called = filed
    return not noted_in_file(f"links to the retired {what or 'record'} {called(found)}")


def noted_in_file(said: str) -> bool:
    """Say whether a row of a file that makes its record is being worked, and put `said`
    in its notes: for what the app keeps on record and would not take anew, so that the
    file of an inventory loads into another as it is (P-311)."""
    filed = _FILING.get()
    if filed is None:
        return False
    notes, _ = filed
    if said not in notes:
        notes.append(said)
    return True


# What puts the rows of a statement in the order that was asked for, before the order
# the statement has of its own. `hirdir.io.tables` makes one from a `sort`.
type AnySelect = Select[*tuple[Any, ...]]
type Arrange = Callable[[AnySelect], AnySelect]
MONEY_FIELDS = ("est_value", "annual_support_cost")


def key(text: str) -> str:
    """Return text as it is compared: without case or surrounding space."""
    return text.strip().casefold()


# --- characters that cannot be seen (P-390) ------------------------------------------

UNSEEN = "holds a character that cannot be seen"
# Unicode's categories of what shows nothing: controls, characters of format and of text
# direction, lone surrogates, and the separators of lines and of paragraphs.
_UNSEEN_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Zl", "Zp"})
# What Unicode says to ignore where it is not shown, whatever its category, and the blanks
# U+2800 and U+1D159. Unicode keeps the list stable. vakr refuses the same in a name.
_IGNORED = (
    (0x00AD, 0x00AD), (0x034F, 0x034F), (0x061C, 0x061C), (0x115F, 0x1160), (0x17B4, 0x17B5),
    (0x180B, 0x180F), (0x200B, 0x200F), (0x202A, 0x202E), (0x2060, 0x206F), (0x2800, 0x2800),
    (0x3164, 0x3164), (0xFE00, 0xFE0F), (0xFEFF, 0xFEFF), (0xFFA0, 0xFFA0), (0xFFF0, 0xFFF8),
    (0x1BCA0, 0x1BCA3), (0x1D159, 0x1D159), (0x1D173, 0x1D17A), (0xE0000, 0xE0FFF),
)  # fmt: skip
_SHOWS_NOTHING = frozenset(chr(code) for low, high in _IGNORED for code in range(low, high + 1))
# The long texts, by their names, and the line breaks and tabs that they alone keep.
LONG_TEXTS = frozenset(
    {
        "account_manager",
        "comments",
        "description",
        "exception_reason",
        "note",
        "notes",
        "ship_instructions",
        "support_contact",
    }
)
_OF_LINES = frozenset("\n\r\t")


def unseen(text: str, *, lines: bool = False) -> bool:
    """Say whether a text holds a character that cannot be seen (P-390). Two names that
    look the same may be told apart by one, or be shown in another order than they are
    kept in. With `lines`, its line breaks and tabs are none."""
    if text.isascii() and text.isprintable():
        return False
    return any(
        (char in _SHOWS_NOTHING or category(char) in _UNSEEN_CATEGORIES)
        and not (lines and char in _OF_LINES)
        for char in text
    )


def stripped(value: Any) -> Any:
    """Return a text value without surrounding space, and a blank one as None: for a field
    whose own rule refuses, in words of its own, whatever is no part of its form."""
    return value.strip() or None if isinstance(value, str) else value


def clean(value: Any, name: str, record: Any = None, *, lines: bool | None = None) -> Any:
    """Return the text a change gives in the field `name`, without surrounding space, and
    a blank one as None; or refuse, at that field, one with a character that cannot be
    seen (P-390).

    What `record` holds in the field already is taken as it is, so that a text stored
    before the rule stays until it is changed. `lines` says whether the text keeps its
    line breaks and tabs: the fields of `LONG_TEXTS` do, where it is left out.
    """
    text = stripped(value)
    if (
        isinstance(text, str)
        and unseen(text, lines=name in LONG_TEXTS if lines is None else lines)
        and not _holds(record, name, text)
    ):
        raise Invalid(not_valid(name), {name: UNSEEN})
    return text


def _holds(record: Any, name: str, text: str) -> bool:
    """Say whether a record has a text in a field already, or as one of a list there."""
    held = getattr(record, name, None)
    return text in held if isinstance(held, list) else text == held


# --- the end of the characters that cannot be seen -----------------------------------


def decimal_text(name: str, value: Decimal) -> str:
    """Write a decimal as every interface shows it: money with two places, the rest plain."""
    if name in MONEY_FIELDS:
        return f"{value:.2f}"
    return format(value.normalize(), "f")


def jsonable(value: Any, name: str = "") -> Any:
    """Return the value of the field called name in the form it takes in an audit event."""
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return decimal_text(name, value)
    return value


def refuse_stale(record: Any, expected_version: int | None) -> None:
    """Refuse a change made against a version of record that is no longer its own: a
    `409`, and the page that read it offers to read it again. A change calls this before
    its rules where a rule would refuse what a stale page sends with a `422` (P-384)."""
    if expected_version is not None and record.row_version != expected_version:
        raise StaleVersion(
            f"this record is at version {record.row_version}, "
            f"and the change was made against version {expected_version}"
        )


def touch(record: Any, context: AuditContext, expected_version: int | None) -> None:
    """Refuse a stale edit, then mark record as changed by the caller."""
    refuse_stale(record, expected_version)
    record.row_version += 1
    record.updated_at = clock.now()
    record.updated_by = context.actor_hid


def _stored_only(name: str) -> bool:
    """Say whether a column is bookkeeping for comparing, and not a field of the record."""
    return name.endswith("_key")


def differences(record: Any, values: dict[str, Any]) -> list[dict[str, Any]]:
    """Return a change for each of values that differs from what record holds."""
    return [
        change(name, jsonable(getattr(record, name), name), jsonable(new, name))
        for name, new in values.items()
        if getattr(record, name) != new and not _stored_only(name)
    ]


def created(
    db: Session,
    context: AuditContext,
    record_type: str,
    record: Any,
    fields: tuple[str, ...],
    *,
    names: Mapping[str, str] | None = None,
    then: Callable[[], list[dict[str, Any]]] | None = None,
    together: bool = False,
) -> None:
    """Add record, and audit its creation with every field that was given a value.

    `names` gives the documented name of a field whose attribute is called something
    else. `then` runs once the record has its HID, for what is stored beside the record
    and belongs in the same event, such as its tags; it returns the changes it made.

    With `together`, the record is not stored by itself first: the session's next flush
    stores it and its event at once (P-324). The record is given beforehand what that
    first flush gave it, its HID, its moments and the default of each field that was not
    given, so that the event says of it what it is stored with. A field whose default
    the database or a function works out is no such field: the record is then stored
    by itself first, as without `together`.
    """
    record.created_by = context.actor_hid
    record.updated_by = context.actor_hid
    # A row of a file that names its record by an HID no record has makes it so (P-311).
    given = None if record.hid else ids.take_given(record_type)
    if given is not None:
        record.hid = given
    if together and _given_defaults(record, fields):
        db.add(record)
    else:
        db.add(record)
        db.flush()
    changes = [
        change((names or {}).get(name, name), None, jsonable(getattr(record, name), name))
        for name in fields
        if getattr(record, name) not in (None, [], "")
    ]
    if then is not None:
        changes += then()
    audit.record(db, context, "create", record_type, record.hid, changes)


def _given_defaults(record: Any, fields: tuple[str, ...]) -> bool:
    """Give a record that is not stored yet what its first flush would give it: its HID,
    its moments, and the default of each field that was not given. Say whether that is
    so; where a field's default is not a plain value, nothing is given, and False."""
    known = _defaults_of(type(record), fields)
    if known is None:
        return False
    defaults, moments = known
    given = inspect(record).dict
    for name, value in defaults:
        if name not in given:
            setattr(record, name, value)
    if record.hid is None:
        record.hid = ids.new_hid()
    # Its moments before its event's, which the flush gives, as when it was stored first.
    now = clock.now()
    for name in moments:
        if name not in given:
            setattr(record, name, now)
    return True


@cache
def _defaults_of(
    model: type, fields: tuple[str, ...]
) -> tuple[tuple[tuple[str, Any], ...], tuple[str, ...]] | None:
    """Return, for a kind of record, the plain default of each of the fields that has
    one, and its moments; None where a field's default is the database's or a
    function's. Worked out once for each kind."""
    columns = inspect(model).columns
    defaults: list[tuple[str, Any]] = []
    for name in fields:
        column = columns.get(name)
        if column is None:
            continue
        if column.server_default is not None:
            return None
        if column.default is not None:
            if not column.default.is_scalar:
                return None
            defaults.append((name, column.default.arg))
    moments = tuple(name for name in ("created_at", "updated_at") if name in columns)
    return tuple(defaults), moments


# What is seen of an item or a device group, by the moment it was seen at (P-350): the
# fields of a change that are one reading, which stands or is passed over whole.
READINGS: Mapping[str, tuple[str, ...]] = {
    "observed_at": ("observed_status",),
    "host_observed_at": ("observed_host_hid",),
    "hardware_observed_at": ("observed_vendor", "observed_pid", "observed_serial_number"),
    "master_observed_at": ("observed_master_hid",),
    "members_observed_at": ("observed_members",),
}


def move_quietly(db: Session, record: Any, moments: Mapping[str, Any]) -> None:
    """Move moments of a record, and nothing else: no version, no moment of change and no
    event. It is how a tool that reports what is on record as it is says when (P-248,
    P-350); what changes otherwise is audited as any change."""
    model = type(record)
    db.execute(
        update(model)
        .where(model.hid == record.hid)
        .values(**moments)
        .execution_options(synchronize_session=False)
    )
    for name, at in moments.items():
        set_committed_value(record, name, at)


def apply(
    db: Session,
    context: AuditContext,
    record_type: str,
    record: Any,
    row_version: int | None,
    values: dict[str, Any],
    extra_changes: list[dict[str, Any]] | None = None,
    action: str = "update",
    reported: bool = False,
) -> bool:
    """Write values to record and audit what changed. Say whether anything did.

    A request that changes nothing leaves the record and its version alone, and is
    still refused when it was made against a stale copy.

    With `reported`, the change is a row of a file read from an external system: where it
    moves nothing but the moments something was seen at, they are moved quietly, and the
    record is not changed by it (P-350).
    """
    changes = differences(record, values) + (extra_changes or [])
    if reported and changes and all(one["field"] in READINGS for one in changes):
        move_quietly(db, record, {one["field"]: values[one["field"]] for one in changes})
        changes = []
    if not changes:
        refuse_stale(record, row_version)
        return False
    touch(record, context, row_version)
    for name, new in values.items():
        setattr(record, name, new)
    db.flush()
    audit.record(db, context, action, record_type, record.hid, changes)
    return True


def checked_status(value: Any, allowed: tuple[str, ...] = ("draft", "active")) -> str:
    """Return a record status that a change may set, or refuse it. A record that a
    file makes retired takes `retired` (P-311)."""
    status = key(str(value or ""))
    if status == RETIRED and is_making_retired():
        return status
    if status not in allowed:
        raise Invalid(
            not_valid("the record status"),
            {"record_status": f"one of {', '.join(allowed)}; use the retire route to retire"},
        )
    return status


def checked_truth(name: str, value: Any) -> bool:
    """Return a yes or no that a change gives, or refuse anything but true or false. Such
    a field always has a value, so a file's `!clear` is refused in it, as the API
    refuses null there (P-381)."""
    if not isinstance(value, bool):
        raise Invalid(not_valid(name), {name: TRUE_OR_FALSE})
    return value


def required(name: str, value: Any) -> Any:
    """Return what a change gives a field that always has a value, or refuse a clear: a
    file's `!clear` is refused there, as the API refuses null (P-381)."""
    if value is None:
        raise Invalid(not_valid(name), {name: REQUIRED})
    return value


def checked_day(name: str, value: Any) -> date | None:
    """Return a day a change gives, or refuse what is not a date."""
    if value is not None and (not isinstance(value, date) or isinstance(value, datetime)):
        raise Invalid(not_valid(name), {name: A_DATE})
    return value


def checked_span(start: date | None, end: date | None, field: str = "ends_on") -> None:
    """Refuse a range of days that ends before it starts. A blank is open."""
    if start is not None and end is not None and end < start:
        raise Invalid(DATES_NOT_VALID, {field: "must not be before the day it starts"})


def checked_choice(value: Any, allowed: tuple[str, ...], field: str) -> str:
    """Return one of a fixed list of values as the list spells it, or refuse it."""
    wanted = key(value) if isinstance(value, str) else ""
    if wanted not in allowed:
        raise Invalid(not_valid(field), {field: f"one of {', '.join(allowed)}"})
    return wanted


def checked_priority(value: Any) -> int:
    """Return the place of a link in its list, from 1, the first listed, or refuse it."""
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_PRIORITY:
        raise Invalid(
            not_valid("the priority"),
            {"priority": f"a whole number from 1, the first listed, to {MAX_PRIORITY}"},
        )
    return value


def checked_contact(db: Session, value: Any) -> Contact:
    """Return the contact that a link of an agreement, a contract, a vendor or a circuit
    names: one that is there. A retired contact stays named where it is (P-311)."""
    hid = value if isinstance(value, str) else ""
    contact = db.get(Contact, hid) if hid else None
    if contact is None:
        raise Invalid(
            no_such("contact"),
            {"contact_hid": no_such("contact", hid) if hid else REQUIRED},
        )
    if refuses_retired(contact, "contact", kept=True):
        raise Invalid.retired("contact", "contact_hid")
    return contact


def number_text(value: Any) -> str:
    """Return the text of a number that a person gave, for `int` or `Decimal` to read, or
    raise ValueError. Python takes 1_000 as 1000, and nobody writes a number so (P-407)."""
    text = str(value).strip()
    if "_" in text:
        raise ValueError("a number has no underscore")
    return text


def checked_amount(name: str, value: Any) -> Decimal | None:
    """Return an amount a change gives: a number that is not negative, or nothing."""
    if value is None:
        return None
    if not isinstance(value, Decimal) or not value.is_finite() or value < 0:
        raise Invalid(not_valid(name), {name: "a number that is not negative"})
    return value


def linked(
    db: Session,
    model: Any,
    field: str,
    value: Any,
    record: Any | None,
    what: str,
    *,
    kept: bool = False,
) -> str | None:
    """Return the HID of a record that a change refers to in `field`.

    A reference that is left as it is, is not looked at again. A new one is to a
    record that exists and is not retired, but from a record a file makes retired.
    """
    hid = value or None
    if hid is None or (record is not None and getattr(record, field) == hid):
        return hid
    found = db.get(model, hid) if isinstance(hid, str) else None
    if found is None:
        raise Invalid.no_such(what, field, hid)
    if refuses_retired(found, what, kept=kept):
        raise Invalid.retired(what, field)
    return hid


MAX_URL = 2000


def _is_url(url: Any) -> bool:
    """Say whether a value has the form of an address on the web."""
    return (
        isinstance(url, str)
        and len(url) <= MAX_URL
        and url.lower().startswith(("https://", "http://"))
        and not any(character.isspace() for character in url)
    )


def checked_url(name: str, value: Any, called: str = "", record: Any = None) -> str | None:
    """Return an address on the web that a change gives, or refuse what is not one, by
    what a person calls the field where its name would not say. `record` is as `clean`
    has it."""
    url = clean(value, name, record)
    if url is not None and not _is_url(url):
        raise Invalid(
            not_valid(called or name),
            {name: "an address that begins with https:// or http://, with no space"},
        )
    return url


# --- links ---------------------------------------------------------------------------

MAX_LINKS = 20
MAX_LINK_TEXT = 200
LINKS = "links"
# What a file writes a link with, `text <url>`, and so what neither the text nor the
# address of a link holds.
LINK_MARKS = ("<", ">")


def checked_links(value: Any, name: str = LINKS, record: Any = None) -> list[dict[str, str]]:
    """Return the links a change gives a record, in their order, or refuse them.

    Each is an `url`, which begins with https:// or http://, holds no space, neither `<`
    nor `>`, and is at most 2,000 characters, and a `text` to show for it, of at most
    200 characters and without `<` or `>`, which may be blank. A record has 20 at most.
    A refusal names the link. Nothing is a list of none. A link that `record` has already
    may hold a character that cannot be seen, and another may not (P-390).
    """
    if value is None:
        return []
    if not isinstance(value, list):
        raise Invalid(not_valid(name), {name: "a list of links, each url and text"})
    if len(value) > MAX_LINKS:
        raise Invalid(not_valid(name), {name: f"at most {MAX_LINKS} links"})
    links = []
    for number, link in enumerate(value, start=1):
        if not isinstance(link, Mapping):
            raise Invalid(not_valid(f"link {number}"), {name: f"link {number}: url, text"})
        url, text = stripped(link.get("url")), stripped(link.get("text"))
        if {"url": url, "text": text or ""} not in (getattr(record, name, None) or []) and any(
            isinstance(part, str) and unseen(part) for part in (url, text)
        ):
            raise Invalid(not_valid(f"link {number}"), {name: f"link {number}: {UNSEEN}"})
        if not _is_url(url) or any(mark in url for mark in LINK_MARKS):
            raise Invalid(
                not_valid(f"link {number}"),
                {
                    name: f"link {number}: an address that begins with https:// or http://, "
                    f"with no space, < or >, of at most {MAX_URL:,} characters"
                },
            )
        if text is not None and (
            not isinstance(text, str)
            or len(text) > MAX_LINK_TEXT
            or any(mark in text for mark in LINK_MARKS)
        ):
            raise Invalid(
                not_valid(f"link {number}"),
                {name: f"link {number}: a text of at most {MAX_LINK_TEXT} characters, no < or >"},
            )
        links.append({"url": url, "text": text or ""})
    return links
