"""What can go wrong in a rule, in terms the interfaces turn into answers."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Self


class DomainError(Exception):
    """The base of every error a rule raises."""


class NotFound(DomainError):
    """There is no such record."""


class Deleted(NotFound):
    """The record was there, and an Admin deleted it (P-236): when, by whom and why, as
    the audit trail has it."""

    def __init__(
        self,
        message: str,
        at: datetime,
        actor_hid: str | None,
        actor_name: str | None,
        reason: str | None,
    ) -> None:
        super().__init__(message)
        self.at = at
        self.actor_hid = actor_hid
        self.actor_name = actor_name
        self.reason = reason


@dataclass(frozen=True)
class Existing:
    """The record that already has a value another may not have too (P-207).

    `record_type` is its kind as the audit trail names it, `item` or `catalog_entry`,
    and `label` what a person knows it by.
    """

    record_type: str
    hid: str
    label: str


class Conflict(DomainError):
    """The change collides with the present state: a duplicate, or a rule it would break.

    `fields` names the field that collides, where there is one, and `existing` the
    record that has the value already, where the collision is with one. `depends_on`
    are the records that stand on the one the change is about, where those are why.
    """

    def __init__(
        self,
        message: str,
        fields: dict[str, str] | None = None,
        existing: Existing | None = None,
        depends_on: list[Existing] | None = None,
    ) -> None:
        super().__init__(message)
        self.fields = fields or {}
        self.existing = existing
        self.depends_on = depends_on or []

    @classmethod
    def taken(cls, kind: str, field: str, existing: Existing) -> Self:
        """Another record has a value that one record alone may have: "there is already a
        tag core", and at the field "another tag has this label"."""
        return cls(
            f"there is already {with_article(kind)} {existing.label}",
            {field: f"another {kind} has this {field}"},
            existing,
        )


class StaleVersion(Conflict):
    """The record has changed since the copy this change was made against."""


class Invalid(DomainError):
    """The input is not acceptable. `fields` names what is wrong with which field."""

    def __init__(self, message: str, fields: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.fields = fields or {}

    @classmethod
    def no_such(cls, kind: str, field: str, name: str | None) -> Self:
        """A field names a record that is not there: "no such contact", and at the
        field "no contact C-1"."""
        return cls(no_such(kind), {field: no_such(kind, name)})

    @classmethod
    def retired(cls, kind: str, field: str) -> Self:
        """A field names a retired record: "the contact is retired", and at the field
        "this contact is retired"."""
        return cls(is_retired(f"the {kind}"), {field: is_retired(f"this {kind}")})


class NoSuchRecord(Invalid):
    """The input names a record that is not there. Two that answer to one name are no
    such error: a file in the mode `update` tells the two apart (P-334)."""


class AnotherKind(Invalid):
    """The input names a record of another kind than the one it is to be of, as a system's
    identifier of a stack does in a file of items."""


class NotAllowed(DomainError):
    """The caller's role does not permit this."""


class Occupied(DomainError):
    """As much of something is being done as is done at once. Nothing of it was done, and
    it is to be asked for again a moment later."""


class SignInRefused(DomainError):
    """The username and access code were not accepted."""


class NoRole(DomainError):
    """The access code was right, and the account holds no role, and so does not sign in
    (P-299). `help` is whom to ask, as `hirdir.domain.product.help_of` reads it: each of
    its four fields, None where it is not set."""

    def __init__(self, message: str, whom: Mapping[str, str | None]) -> None:
        super().__init__(message)
        self.help = dict(whom)


class SignInDelayed(DomainError):
    """Too many failures in a row. `retry_after` is the wait in seconds."""

    def __init__(self, retry_after: float) -> None:
        super().__init__("too many failed attempts; try again later")
        self.retry_after = retry_after


# The words of a refusal that many rules give, each said once, in the words of
# docs/words.md (P-290).
REQUIRED = "required"
REQUIRED_NO_SEMICOLON = f"{REQUIRED}, with no semicolon"
TRUE_OR_FALSE = "true or false"
NOT_NEGATIVE_TWO_PLACES = "a number that is not negative, with at most two decimal places"
DATES_NOT_VALID = "the dates are not valid"
A_DATE = "a date, as YYYY-MM-DD"
MOMENT_NOT_CLEARED = "a moment is not cleared by itself"


def not_valid(what: str) -> str:
    """A value the rules refuse: "the name is not valid"."""
    return f"{what} is not valid"


def no_such(kind: str, name: str | None = None) -> str:
    """A record named that is not there: "no such network", or "no contact C-1"."""
    return f"no {kind} {name}" if name else f"no such {kind}"


def counted(count: int, what: str) -> str:
    """Return a count with its noun, of one or of many: "1 item", "2 items", "0 items",
    "2 addresses"."""
    return f"{count} {what}" if count == 1 else f"{count} {what}{'es' if what[-1] == 's' else 's'}"


def is_retired(what: str) -> str:
    """A record named that is retired: "the group is retired"."""
    return f"{what} is retired"


def with_article(kind: str) -> str:
    """A kind of record with "a" or "an", by its first letter: "a tag", "an owner". Every
    kind that begins with a u, as "user", takes "a"."""
    return f"{'an' if kind[:1] in 'aeio' else 'a'} {kind}"
