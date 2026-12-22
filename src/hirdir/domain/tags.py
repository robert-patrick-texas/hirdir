"""Tags: labels that may be put on most records."""

import re
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from hirdir.db.models import Tag, TagLink
from hirdir.domain import audit, records
from hirdir.domain.audit import AuditContext, change
from hirdir.domain.errors import (
    REQUIRED_NO_SEMICOLON,
    Conflict,
    Existing,
    Invalid,
    NotFound,
    counted,
    no_such,
    not_valid,
)

COLOUR = re.compile(r"#[0-9a-f]{6}")
FIELDS = ("label", "colour", "description")


def get_tag(db: Session, hid: str) -> Tag:
    """Return the tag with hid."""
    tag = db.get(Tag, hid)
    if tag is None:
        raise NotFound(no_such("tag", hid))
    return tag


def list_tags(db: Session) -> list[tuple[Tag, int]]:
    """Return every tag by label, each with the number of records that carry it."""
    counted = db.execute(select(TagLink.tag_hid, func.count()).group_by(TagLink.tag_hid))
    counts = dict(counted.all())
    tags = db.scalars(select(Tag).order_by(Tag.label_key))
    return [(tag, counts.get(tag.hid, 0)) for tag in tags]


def checked_colour(value: Any) -> str | None:
    """Return the colour of a tag or an operator, in lower case, or nothing; refuse one that
    is not in the form #1f6feb."""
    colour = records.stripped(value)
    if colour is None:
        return None
    colour = colour.lower()
    if not COLOUR.fullmatch(colour):
        raise Invalid(not_valid("the colour"), {"colour": "in the form #1f6feb"})
    return colour


def _checked(db: Session, fields: dict[str, Any], tag: Tag | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if "label" in fields:
        label = records.clean(fields["label"], "label", tag)
        if label is None or ";" in label:
            raise Invalid(
                not_valid("the label"),
                {"label": f"{REQUIRED_NO_SEMICOLON}: it separates tags in a file"},
            )
        taken = db.scalar(select(Tag).where(Tag.label_key == records.key(label)))
        if taken is not None and (tag is None or taken.hid != tag.hid):
            raise Conflict.taken("tag", "label", Existing("tag", taken.hid, taken.label))
        values["label"] = label
        values["label_key"] = records.key(label)
    if "colour" in fields:
        values["colour"] = checked_colour(fields["colour"])
    if "description" in fields:
        values["description"] = records.clean(fields["description"], "description", tag)
    return values


def create_tag(db: Session, context: AuditContext, fields: dict[str, Any]) -> Tag:
    """Create a tag."""
    tag = Tag(**_checked(db, {"label": None, **fields}, None))
    records.created(db, context, "tag", tag, FIELDS)
    return tag


def update_tag(
    db: Session, context: AuditContext, hid: str, row_version: int, fields: dict[str, Any]
) -> Tag:
    """Change a tag. Renaming it renames it on every record that carries it."""
    tag = get_tag(db, hid)
    records.refuse_stale(tag, row_version)
    records.apply(db, context, "tag", tag, row_version, _checked(db, fields, tag))
    return tag


def delete_tag(db: Session, context: AuditContext, hid: str) -> None:
    """Remove a tag that no record carries."""
    tag = get_tag(db, hid)
    count = db.scalar(select(func.count()).select_from(TagLink).where(TagLink.tag_hid == hid))
    if count:
        where = "that record" if count == 1 else "them"
        raise Conflict(f"{tag.label} is on {counted(count, 'record')}; take it off {where} first")
    audit.record(db, context, "delete", "tag", tag.hid, [change("label", tag.label, None)])
    db.delete(tag)


def labels_of(db: Session, record_type: str, hids: list[str]) -> dict[str, list[str]]:
    """Return the tag labels of each of the records, sorted."""
    found: dict[str, list[str]] = {hid: [] for hid in hids}
    if not hids:
        return found
    rows = db.execute(
        select(TagLink.record_hid, Tag.label)
        .join(Tag, Tag.hid == TagLink.tag_hid)
        .where(TagLink.record_type == record_type, TagLink.record_hid.in_(hids))
        .order_by(Tag.label_key)
    )
    for record_hid, label in rows:
        found[record_hid].append(label)
    # Sorted here as well, so the order does not depend on the database's collation.
    return {hid: sorted(labels, key=records.key) for hid, labels in found.items()}


def set_labels(
    db: Session, record_type: str, record_hid: str, labels: list[str]
) -> list[dict[str, Any]]:
    """Make labels the tags of a record. Return the change, or nothing when there is none.

    A label that is not yet a tag is refused: tags are made before they are used.
    """
    keys = {records.key(label): label for label in labels}
    known = (
        {tag.label_key: tag for tag in db.scalars(select(Tag).where(Tag.label_key.in_(keys)))}
        if keys
        else {}
    )
    unknown = [label for key, label in keys.items() if key not in known]
    if unknown:
        raise Invalid("a tag is not known", {"tags": no_such("tag", ", ".join(unknown))})
    old = labels_of(db, record_type, [record_hid])[record_hid]
    new = sorted((tag.label for tag in known.values()), key=records.key)
    if old == new:
        return []
    if old:
        db.execute(
            delete(TagLink).where(
                TagLink.record_type == record_type, TagLink.record_hid == record_hid
            )
        )
    db.add_all(
        TagLink(tag_hid=tag.hid, record_type=record_type, record_hid=record_hid)
        for tag in known.values()
    )
    db.flush()
    return [change("tags", old, new)]
