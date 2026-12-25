"""The filter grammar: one way to say which records are wanted, for every front door.

A filter is a tree. A leaf is a condition, `{"field": ..., "op": ..., "value": ...}`,
and a branch is `{"and": [...]}` or `{"or": [...]}`. The short form used on a command
line and in a URL is conditions written `field:op:value`, separated by spaces and
joined by AND. A list route says which fields it allows; this module checks a filter
against them and turns it into SQL.
"""

import difflib
import json
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import ColumnElement, and_, false, literal, or_, true

from hirdir import clock
from hirdir.db import dialect
from hirdir.domain import records
from hirdir.domain.errors import A_DATE, Invalid, not_valid

# The longest filter in the address of a request: a longer one is the body of a query.
MAX_FILTER_LENGTH = 8000
MAX_DEPTH = 8
MAX_CONDITIONS = 100
MAX_LIST = 1000
MAX_TEXT = 1000
BIGGEST = 2**63 - 1
# The most fields a refusal of a field the list does not have offers in its place.
MAX_NEAREST = 3
# How alike two names are, from 0 to 1, for one to be offered for the other.
NEAR_SPELLING = 0.6

COMPARING = ("eq", "ne", "in", "empty")
ORDERING = ("lt", "lte", "gt", "gte", "between")
MATCHING = ("contains", "prefix", "glob", "regex")
OPERATORS = (*COMPARING, *MATCHING, *ORDERING, "has", "within")

# The operators each kind of field takes.
KINDS: dict[str, tuple[str, ...]] = {
    "text": (*COMPARING, *MATCHING),
    "choice": COMPARING,
    "reference": COMPARING,
    "mac": (*COMPARING, "contains", "prefix"),
    "address": (*COMPARING, "contains", "prefix"),
    "interface": (*COMPARING, "contains", "prefix"),
    "number": (*COMPARING, *ORDERING),
    "integer": (*COMPARING, *ORDERING),
    "date": (*COMPARING, *ORDERING),
    "timestamp": (*COMPARING, *ORDERING),
    "boolean": ("eq", "ne", "in", "empty"),
    "tags": ("has", "empty"),
    "place": ("within", "empty"),
}


@dataclass(frozen=True)
class Field:
    """One field a list may be filtered and sorted by.

    `expression` is the SQL that yields its value. A field of kind `tags` has none:
    `test` builds the condition that a record carries the tag with a label, or any tag
    at all when the label is blank. `convert` turns one value of a filter into the form
    the column is compared with, when the kind alone does not say how, and raises
    ValueError for a value it cannot take.

    A field of kind `place` says where a record is. `within` builds the condition that
    it is at or beneath a region, a site or a location named by its HID or its path,
    which is looked up in the database it is given.

    A record may have several of some fields: an item has the names of all its groups
    and every one of its addresses. Such a field has `among`, which turns a condition
    on `expression` into "one of them meets it". It is sorted by the least of them,
    which `ordered_by` then says, and a field of several with no `ordered_by` cannot be
    sorted by.

    Another such field may say more of the same one: the status of the registration whose
    system a field names. It names that field in `about`, and has the same `among`: a
    condition on each in one AND is met by one registration (P-350). `counts` is what one
    of them must meet besides, unless a field with no `counts` says more of it: a removed
    registration counts where a condition names its status, and not where one names the
    state that people set in the system (P-389).

    A field with `ordered_by` and neither `expression` nor `test` is one to sort by
    and not to filter by: a count or a name that is worked out for the order alone.
    """

    kind: str
    expression: Any = None
    test: Callable[[str], ColumnElement[bool]] | None = None
    convert: Callable[[str], Any] | None = None
    # What the field is sorted by, where that is not the order of its values as text.
    # It is in the statement only when that sort is asked for.
    ordered_by: Any = None
    among: Callable[[ColumnElement[bool]], ColumnElement[bool]] | None = None
    within: Callable[[Any, str], ColumnElement[bool]] | None = None
    # What `within` takes, where it is not a place.
    within_takes: str = "the HID or the path of a region, site or location"
    about: str | None = None
    counts: ColumnElement[bool] | None = None


@dataclass(frozen=True)
class Condition:
    """One test of one field."""

    field: str
    op: str
    value: Any


@dataclass(frozen=True)
class Branch:
    """Conditions joined by AND or by OR."""

    joined_by: str
    parts: tuple[Condition | Branch, ...]


Node = Condition | Branch


def refuse(message: str) -> Invalid:
    """Return the error for a filter that is not acceptable."""
    return Invalid(not_valid("the filter"), {"filter": message})


def nearest(name: str, known: Iterable[str]) -> list[str]:
    """Return the fields a list has that are nearest a name it does not have (P-207).

    The same name under a related record comes first, `catalog.type` for `type`, in the
    order the list gives its fields; then the names spelt nearly alike, the nearest
    first. At most three, and none where nothing is near.
    """
    names = [one for one in known if one != name]
    under = [one for one in names if one.endswith(f".{name}")]
    alike = difflib.get_close_matches(name, names, n=MAX_NEAREST, cutoff=NEAR_SPELLING)
    found = list(dict.fromkeys([*under, *alike]))
    return found[:MAX_NEAREST]


def _in_words(names: list[str]) -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def not_a_field(name: str, doing: str, known: Iterable[str]) -> str:
    """Say that a list cannot be filtered or sorted by a name, and which fields are near."""
    said = f"{name} is not a field this list can be {doing} by"
    near = nearest(name, known)
    if not near:
        return said
    if len(near) == 1:
        return f"{said}; the nearest field it has is {near[0]}"
    return f"{said}; the nearest fields it has are {_in_words(near)}"


def _filtered_by(field: Field) -> bool:
    return field.expression is not None or field.test is not None


# --- reading a filter ----------------------------------------------------------------


def _node(source: Any, depth: int, count: list[int]) -> Node:
    if not isinstance(source, dict):
        raise refuse("each part is an object with field, op and value, or with and, or or")
    keys = set(source)
    for joined_by in ("and", "or"):
        if keys == {joined_by}:
            if depth >= MAX_DEPTH:
                raise refuse(f"a filter nests at most {MAX_DEPTH} deep")
            parts = source[joined_by]
            if not isinstance(parts, list) or not parts:
                raise refuse(f"'{joined_by}' takes a list of one or more parts")
            return Branch(joined_by, tuple(_node(part, depth + 1, count) for part in parts))
    if "field" not in keys or "op" not in keys or not keys <= {"field", "op", "value"}:
        raise refuse("each part is an object with field, op and value, or with and, or or")
    field, op = source["field"], source["op"]
    if not isinstance(field, str) or not isinstance(op, str):
        raise refuse("field and op are text")
    count[0] += 1
    if count[0] > MAX_CONDITIONS:
        raise refuse(f"a filter has at most {MAX_CONDITIONS} conditions")
    return Condition(field.strip(), op.strip().lower(), source.get("value"))


def from_tree(source: Any) -> Node:
    """Read a filter from its JSON form, already decoded."""
    return _node(source, 0, [0])


_SHORT = re.compile(rf"(?:^|\s+)([A-Za-z_][A-Za-z0-9_.]*):({'|'.join(OPERATORS)}):", re.IGNORECASE)
# A word that looks like the start of a condition, whatever stands where the operator should.
_LIKE_A_CONDITION = re.compile(r"([A-Za-z_][A-Za-z0-9_.]*:[A-Za-z_]+):")
# The start of a condition with no value yet, as `model:like` or `model:`.
_HALF_A_CONDITION = re.compile(r"[A-Za-z_][A-Za-z0-9_.]*:[A-Za-z_]*")
# A word of hex digits and the marks that part them, as a MAC or an IPv6 address or a list of
# them, is neither.
_HEX_WORD = re.compile(r"[0-9a-f]*(?:[:.,-][0-9a-f]*)+", re.IGNORECASE)
# How a value that looks like a condition is written.
_AS_JSON = "A value that holds such text is written in the JSON form"


def _check_value(value: str) -> None:
    """Refuse a value with a word that is a mistyped condition, or, after its first word, a
    condition begun and not complete, as `model:like` in `site:eq:Dallas model:like`."""
    for place, word in enumerate(value.split()):
        if _HEX_WORD.fullmatch(word):
            continue
        stray = _LIKE_A_CONDITION.match(word)
        if stray is not None:
            raise refuse(
                f"'{stray[1]}:' is not a condition: the operators are {', '.join(OPERATORS)}. "
                f"{_AS_JSON}"
            )
        if place > 0 and _HALF_A_CONDITION.fullmatch(word):
            raise refuse(
                f"'{word}' is not complete: the short form is field:op:value, with a space "
                f"between conditions. {_AS_JSON}"
            )


def from_short(text: str) -> Node:
    """Read a filter from its short form: `field:op:value` conditions joined by AND.

    A value runs to the start of the next condition, so it may hold spaces. The values
    of `in` and `between` are separated by commas. A value that itself holds something
    shaped like a condition is refused, because it is far more likely a mistyped
    operator than a value: such a value is written in the JSON form. So is one with half
    a condition after its first word, and a condition with no value is refused: neither is
    complete (P-397).
    """
    text = text.strip()
    starts = list(_SHORT.finditer(text))
    if not starts or starts[0].start() != 0:
        raise refuse("the short form is field:op:value, with a space between conditions")
    conditions: list[Node] = []
    for place, match in enumerate(starts):
        end = starts[place + 1].start() if place + 1 < len(starts) else len(text)
        value: Any = text[match.end() : end].strip()
        op = match[2].lower()
        _check_value(value)
        if not value:
            raise refuse(f"'{match[1]}:{match[2]}:' is not complete: it has no value")
        if op in ("in", "between"):
            value = [part.strip() for part in value.split(",")]
        conditions.append(Condition(match[1], op, value))
    if len(conditions) > MAX_CONDITIONS:
        raise refuse(f"a filter has at most {MAX_CONDITIONS} conditions")
    return conditions[0] if len(conditions) == 1 else Branch("and", tuple(conditions))


def parse(source: Any) -> Node | None:
    """Read a filter in whichever form it came: a decoded tree, JSON text or the short form.

    Nothing, or blank text, is no filter at all.
    """
    if source is None:
        return None
    if isinstance(source, str):
        text = source.strip()
        if not text:
            return None
        if not text.startswith("{"):
            return from_short(text)
        try:
            source = json.loads(text)
        except ValueError:
            raise refuse("the filter is not well-formed JSON") from None
    return from_tree(source)


def to_tree(node: Node | None) -> dict[str, Any] | None:
    """Return a filter in its JSON form, as a list route takes it back."""
    if node is None:
        return None
    if isinstance(node, Condition):
        return {"field": node.field, "op": node.op, "value": node.value}
    return {node.joined_by: [to_tree(part) for part in node.parts]}


def both(*trees: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return the filter that keeps what every one of several filters keeps.

    A filter that is itself an AND gives its parts, so that joining filters makes the
    result no deeper than the deepest of them.
    """
    parts: list[Any] = []
    for tree in trees:
        if tree is None:
            continue
        parts += tree["and"] if set(tree) == {"and"} else [tree]
    if not parts:
        return None
    return parts[0] if len(parts) == 1 else {"and": parts}


def where(field: str, op: str, value: Any) -> dict[str, Any]:
    """Return one condition in the JSON form of a filter."""
    return {"field": field, "op": op, "value": value}


def _short_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list):
        return ",".join(_short_value(part) for part in value)
    return "" if value is None else str(value)


def _as_read(node: Node) -> list[tuple[str, str, Any]]:
    """Return the conditions of an AND of conditions, each value as the short form reads it."""
    parts = (node,) if isinstance(node, Condition) else node.parts
    read: list[tuple[str, str, Any]] = []
    for part in parts:
        if not isinstance(part, Condition):
            return []
        value = part.value
        held = [_short_value(one) for one in value] if isinstance(value, list) else value
        read.append((part.field, part.op, held if isinstance(held, list) else _short_value(held)))
    return read


def as_text(tree: dict[str, Any] | None) -> str:
    """Return a filter as `filter=` takes it, for a link to a list (P-206): the short form
    where it says the same conditions, and otherwise the tree in JSON. No filter is blank.

    The short form has no OR and no nesting, and a value that holds a comma in a list, a
    space at either end or what looks like a condition is not read back as it was.
    """
    if tree is None:
        return ""
    node = from_tree(tree)
    if isinstance(node, Branch) and node.joined_by != "and":
        return json.dumps(tree, ensure_ascii=False)
    conditions = _as_read(node)
    if conditions:
        short = " ".join(f"{field}:{op}:{_short_value(value)}" for field, op, value in conditions)
        try:
            back = _as_read(from_short(short))
        except Invalid:
            back = []
        if back == conditions:
            return short
    return json.dumps(tree, ensure_ascii=False)


def size(tree: dict[str, Any] | None) -> tuple[int, int]:
    """Return how many conditions a filter holds and how deep it nests: 0 deep for one
    condition, 1 for an AND or an OR of them."""
    if tree is None:
        return 0, 0
    for joined_by in ("and", "or"):
        if joined_by in tree:
            parts = [size(part) for part in tree[joined_by]]
            return sum(one for one, _ in parts), 1 + max((deep for _, deep in parts), default=0)
    return 1, 0


# --- turning a filter into SQL -------------------------------------------------------


def _truth(value: Any, what: str) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().lower() in ("true", "false"):
        return value.strip().lower() == "true"
    raise refuse(f"{what} takes true or false")


def _number(field: Field, text: str) -> Decimal:
    """Read a number that the column can be compared with: finite, and within its reach."""
    number = Decimal(records.number_text(text))
    if not number.is_finite():
        raise ValueError
    places = getattr(field.expression.type, "places", None)
    if places is not None:
        steps = number.scaleb(places)
        if steps != steps.to_integral_value() or abs(steps) > BIGGEST:
            raise ValueError
    return number


def _moment(text: str, zone: str) -> datetime:
    """Read a moment. One that names no zone is in the application's time zone."""
    return clock.in_zone(datetime.fromisoformat(text), zone).astimezone(UTC)


def _text(name: str, value: Any) -> str:
    """Read a text value: text or a number, of a length and content a database can take."""
    if isinstance(value, bool) or not isinstance(value, str | int | float):
        raise refuse(f"{name} is compared with text")
    text = str(value).strip()
    if len(text) > MAX_TEXT:
        raise refuse(f"a value is at most {MAX_TEXT} characters long")
    try:
        text.encode("utf-8")
    except UnicodeError:
        raise refuse(f"{name} is compared with text it could hold") from None
    if "\x00" in text:
        raise refuse(f"{name} is compared with text it could hold")
    return text


def _converted(field: Field, name: str, value: Any, zone: str) -> Any:
    """Return one value of a condition in the form its field is compared with."""
    if isinstance(value, list | dict) or value is None:
        raise refuse(f"{name} is compared with a single value")
    kind = field.kind
    if kind == "boolean":
        return _truth(value, name)
    text = _text(name, value)
    if field.convert is None and kind in ("text", "choice", "reference"):
        return text
    try:
        if field.convert is not None:
            return field.convert(text)
        if kind == "number":
            return _number(field, text)
        if kind == "integer":
            whole = int(records.number_text(text))
            if abs(whole) > BIGGEST:
                raise ValueError
            return whole
        if kind == "date":
            return date.fromisoformat(text)
        return _moment(text, zone)
    except ValueError, InvalidOperation, ArithmeticError:
        places = getattr(field.expression.type, "places", None)
        expected = {
            "number": f"a number with at most {places} decimal places" if places else "a number",
            "integer": "a whole number",
            "date": A_DATE,
            "timestamp": "a date and time in ISO 8601",
            "mac": "a MAC address or part of one",
            "address": "an IPv4 or IPv6 address or part of one",
        }.get(kind, "a value it can hold")
        raise refuse(f"{name} is compared with {expected}") from None


def _is_text(field: Field) -> bool:
    return field.kind in ("text", "choice", "reference", "mac", "address", "interface")


def _equal(field: Field, value: Any) -> ColumnElement[bool]:
    if _is_text(field):
        return dialect.equals_text(field.expression, value)
    return field.expression == literal(value, type_=field.expression.type)


def _field_of(condition: Condition, fields: Mapping[str, Field]) -> Field:
    """Return the field a condition tests, refusing one the list does not have and an
    operator the field does not take."""
    name, op = condition.field, condition.op
    field = fields.get(name)
    if field is None or not _filtered_by(field):
        known = (key for key, one in fields.items() if _filtered_by(one))
        raise refuse(not_a_field(name, "filtered", known))
    if op not in OPERATORS:
        raise refuse(f"{op} is not an operator; the operators are {', '.join(OPERATORS)}")
    if op not in KINDS[field.kind]:
        raise refuse(f"{name} does not take {op}; it takes {', '.join(KINDS[field.kind])}")
    return field


def _condition(
    condition: Condition, fields: Mapping[str, Field], zone: str, db: Any
) -> ColumnElement[bool]:
    name, op, value = condition.field, condition.op, condition.value
    field = _field_of(condition, fields)

    if field.kind == "tags":
        if field.test is None:
            raise refuse(f"{name} cannot be filtered here")
        if op == "has":
            if not isinstance(value, str) or not value.strip():
                raise refuse(f"{name} has takes the label of one tag")
            return field.test(value.strip())
        tagged = field.test("")
        return ~tagged if _truth(value, f"{name} empty") else tagged

    if field.kind == "place":
        if op == "empty":
            nowhere = field.expression.is_(None)
            return nowhere if _truth(value, f"{name} empty") else ~nowhere
        if field.within is None or db is None:
            raise refuse(f"{name} cannot be filtered here")
        if not isinstance(value, str) or not value.strip():
            raise refuse(f"{name} within takes {field.within_takes}")
        return field.within(db, _text(name, value))

    if field.among is None:
        return _test(field, name, op, value, zone)
    # A field the record may have several of: one of them meets the condition. The two
    # that ask for none are turned round, so that `ne` also finds a record with none.
    if op == "empty":
        some = _one_meets([Condition(name, "empty", False)], fields, zone)
        return ~some if _truth(value, f"{name} empty") else some
    if op == "ne":
        return ~_one_meets([Condition(name, "eq", value)], fields, zone)
    return _one_meets([condition], fields, zone)


def _one_meets(
    conditions: Sequence[Condition], fields: Mapping[str, Field], zone: str
) -> ColumnElement[bool]:
    """Return the condition that one of the several a record has meets a condition on a
    field, and each condition given with it that is about the same one."""
    first = fields[conditions[0].field]
    assert first.among is not None  # noqa: S101 - only a field of several is asked so
    tests = [_test(fields[one.field], one.field, one.op, one.value, zone) for one in conditions]
    if first.counts is not None and all(fields[one.field].counts is not None for one in conditions):
        tests.append(first.counts)
    return first.among(and_(*tests))


def _joined(parts: Sequence[Node]) -> list[Node]:
    """Return the parts of an AND, with those of each AND within it as its own."""
    found: list[Node] = []
    for part in parts:
        if isinstance(part, Branch) and part.joined_by == "and":
            found += _joined(part.parts)
        else:
            found.append(part)
    return found


def _all_of(
    parts: Sequence[Node], fields: Mapping[str, Field], zone: str, db: Any
) -> list[ColumnElement[bool]]:
    """Return the condition of each part of an AND, those about one of the several a
    record has as one condition (P-350): `registration.status` with each condition on
    `registration.system`. One that asks for none, `empty`, asks it of all of them, and so
    do conditions that are each `ne`, which by itself finds a record with none."""
    asking = [
        part
        for part in parts
        if isinstance(part, Condition)
        and not (part.op == "empty" and _truth(part.value, f"{part.field} empty"))
    ]
    met: list[Node] = []
    found: list[ColumnElement[bool]] = []
    for part in asking:
        its = [one for one in asking if _field_of(one, fields).about == part.field]
        if its and any(one.op != "ne" for one in (part, *its)):
            found.append(_one_meets([part, *its], fields, zone))
            met += [part, *its]
    return found + [to_sql(part, fields, zone, db) for part in parts if part not in met]


def _test(field: Field, name: str, op: str, value: Any, zone: str) -> ColumnElement[bool]:
    """Return the condition that one value of a field meets an operator."""
    column = field.expression
    if op == "empty":
        blank = column.is_(None)
        return blank if _truth(value, f"{name} empty") else ~blank
    if op == "in":
        if not isinstance(value, list) or not value:
            raise refuse(f"{name} in takes a list of one or more values")
        if len(value) > MAX_LIST:
            raise refuse(f"a list holds at most {MAX_LIST} values")
        wanted_any = [_converted(field, name, entry, zone) for entry in value]
        if _is_text(field):
            return dialect.folded(column).in_([dialect.folded(literal(one)) for one in wanted_any])
        return column.in_([literal(one, type_=column.type) for one in wanted_any])
    if op == "between":
        if not isinstance(value, list) or len(value) != 2:
            raise refuse(f"{name} between takes two values, the lowest first")
        low, high = (
            literal(_converted(field, name, entry, zone), type_=column.type) for entry in value
        )
        return and_(column >= low, column <= high)

    wanted = _converted(field, name, value, zone)
    if op == "eq":
        return _equal(field, wanted)
    if op == "ne":
        return or_(column.is_(None), ~_equal(field, wanted))
    if op in ORDERING:
        bound = literal(wanted, type_=column.type)
        return {"lt": column < bound, "lte": column <= bound, "gt": column > bound}.get(
            op, column >= bound
        )
    if op == "contains":
        return dialect.contains_text(column, wanted)
    if op == "prefix":
        return dialect.starts_with_text(column, wanted)
    if op == "glob":
        return dialect.matches_glob(column, wanted)
    try:
        return dialect.matches_regex(column, wanted)
    except dialect.PatternError as error:
        raise refuse(str(error)) from None


def to_sql(
    node: Node | None,
    fields: Mapping[str, Field],
    zone: str = clock.DEFAULT_ZONE,
    db: Any = None,
) -> ColumnElement[bool]:
    """Return the SQL condition of a filter, checked against the fields a list allows.

    `db` is where a place that a filter names is looked up. Without it, a filter that
    names one is refused.
    """
    if node is None:
        return true()
    if isinstance(node, Condition):
        return _condition(node, fields, zone, db)
    if node.joined_by == "or":
        return or_(false(), *(to_sql(part, fields, zone, db) for part in node.parts))
    return and_(true(), *_all_of(_joined(node.parts), fields, zone, db))


@dataclass(frozen=True)
class SortKey:
    """One field to sort by, and in which direction."""

    field: str
    descending: bool


def sorted_by(field: Field) -> bool:
    """Say whether a list can be sorted by a field.

    It can by a field that says what it is sorted by, and by any other that has one
    value to a record. A place is filtered by and not sorted by: its name is.
    """
    if field.ordered_by is not None:
        return True
    return field.expression is not None and field.among is None and field.kind != "place"


def parse_sort(source: list[str] | None, fields: Mapping[str, Field]) -> list[SortKey]:
    """Read a sort: field names, each with `-` in front for descending order.

    Names may come one to an entry or several to an entry with commas between.
    """
    keys: list[SortKey] = []
    for entry in source or []:
        for part in str(entry).split(","):
            name = part.strip()
            if not name:
                continue
            descending = name.startswith("-")
            name = name.lstrip("+-").strip()
            field = fields.get(name)
            if field is None or not sorted_by(field):
                known = (key for key, one in fields.items() if sorted_by(one))
                raise Invalid(not_valid("the sort"), {"sort": not_a_field(name, "sorted", known)})
            if all(key.field != name for key in keys):
                keys.append(SortKey(name, descending))
    return keys


def sorted_on(keys: list[SortKey], fields: Mapping[str, Field]) -> list[ColumnElement[Any]]:
    """Return what each key of a sort sorts by, in order. Text sorts without regard to
    case."""
    found: list[ColumnElement[Any]] = []
    for key in keys:
        field = fields[key.field]
        if field.ordered_by is not None:
            found.append(field.ordered_by)
        elif _is_text(field):
            found.append(dialect.folded(field.expression))
        else:
            found.append(field.expression)
    return found


def order_by(keys: list[SortKey], fields: Mapping[str, Field]) -> list[ColumnElement[Any]]:
    """Return the ORDER BY terms of a sort. Text sorts without regard to case."""
    return ordered(keys, sorted_on(keys, fields))


def ordered(keys: list[SortKey], values: Sequence[Any]) -> list[ColumnElement[Any]]:
    """Return the ORDER BY terms that sort by each value, one to a key of a sort, in the
    direction of its key, blank values last."""
    terms: list[ColumnElement[Any]] = []
    for key, value in zip(keys, values, strict=True):
        terms += dialect.blanks_last(value, key.descending)
    return terms
