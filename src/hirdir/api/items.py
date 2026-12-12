"""The routes of items: the grid's list, the record, its history and its lifecycle."""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Query, Request, Response

from hirdir.api import files, lists, shapes, views
from hirdir.api import records as r
from hirdir.api.deps import Admin, Audit, Db, Inventory, Viewer
from hirdir.api.idempotent import IdempotentRoute
from hirdir.api.lists import DEFAULT_LIMIT, Limit, Listed, Offset
from hirdir.api.schemas import AuditEventOut, Page
from hirdir.db.models import Item
from hirdir.domain import groups, hosting, items, removal, replacements, resolution
from hirdir.domain.lifecycle import UNSET
from hirdir.io import bulk, fields, imports, tables

router = APIRouter(prefix="/items", tags=["Items"], route_class=IdempotentRoute)
replaced = APIRouter(prefix="/item-replacements", tags=["Items"], route_class=IdempotentRoute)


def _page(db: Db, listed: lists.ListRequest) -> Page[r.ItemOut]:
    page, total = lists.read(db, fields.ITEMS, listed)
    return lists.narrowed(
        Page(
            items=shapes.items_out(db, page),
            total=total,
            limit=listed.limit,
            offset=listed.offset,
        ),
        listed,
        r.ItemOut,
    )


@router.get("")
def list_items(_: Viewer, db: Db, listed: Listed) -> Page[r.ItemOut]:
    """List items, by name unless a sort says otherwise.

    Drafts, retired items and items in Archived are left out unless asked for.
    """
    return _page(db, listed)


@router.post("/query")
def query_items(body: r.ListQuery, _: Viewer, db: Db) -> Page[r.ItemOut]:
    """List items, with the filter and sort in the body."""
    return _page(db, lists.from_body(body))


@router.post("", status_code=201)
def create_item(body: r.ItemCreate, _: Inventory, context: Audit, db: Db) -> r.ItemOut:
    """Create an item. What is not given stays blank."""
    return shapes.item_out(db, items.create_item(db, context, body.model_dump()))


@router.post("/bulk-update", status_code=201, tags=["Bulk"], responses=files.PREVIEWING)
def bulk_update(
    body: r.BulkUpdate,
    principal: Inventory,
    context: Audit,
    db: Db,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
) -> r.ImportPreview:
    """Work out what one change would do to many items, and store that as a preview.

    Nothing is changed. Each row comes back with what it was and what it would be. A
    change of more than a hundred items is checked, stored, and answered `202` at once:
    the background work previews it, and `GET /imports/{hid}` follows it until it is
    `previewed` (P-325).
    """
    job = bulk.preview(
        db,
        context,
        principal.role,
        filter_=body.filter,
        hids=body.hids,
        all_rows=body.all_rows,
        include_archived=body.include_archived,
        include_drafts=body.include_drafts,
        set_=body.set,
        add_tags=body.add_tags,
        remove_tags=body.remove_tags,
        register_with=body.register_with,
        unregister_from=body.unregister_from,
        in_background=True,
    )
    return files.previewed(request, background_tasks, response, db, job)


@router.post("/bulk-update/{hid}/apply", status_code=202, tags=["Bulk"], responses=files.APPLYING)
def apply_bulk_update(
    hid: str,
    _: Inventory,
    context: Audit,
    db: Db,
    request: Request,
    background_tasks: BackgroundTasks,
    skip_rejected: Annotated[
        bool, Query(description="Change the rows that are not rejected, and leave the rest.")
    ] = False,
) -> r.ImportJobOut:
    """Apply a previewed bulk edit in the background, or resume one that stopped.

    The answer is at once: the job, `queued`. It is `applying` once the background
    work has taken it up, which is within a second where no other job is ahead.
    Anybody with the Inventory role may apply it, whoever made it. An item that has been
    changed since the preview, by anybody, is left as it is and its row is `stale`;
    the rest are changed. `GET /imports/{hid}` says how far it has got.
    """
    job = imports.begin_apply(db, context, hid, source="bulk", skip_rejected=skip_rejected)
    return files.begun(request, background_tasks, db, job)


@router.post("/retire")
def retire_items(body: r.RetireMany, _: Inventory, context: Audit, db: Db) -> r.RetiredMany:
    """Retire several items at once, each as its own retire route does, with an audit
    event each (P-228). One retired already is counted, not refused.

    What runs on each, and on that, is retired with it, and named in `hosted` (P-247).
    With `dry_run` nothing is changed, and the answer is the same.
    """
    done = removal.retire_many(db, context, removal.ITEM, body.hids, dry_run=body.dry_run)
    return shapes.retired_out(done)


@router.post("/delete")
def delete_items(body: r.DeleteMany, _: Admin, context: Audit, db: Db) -> r.DeletedMany:
    """Delete items that were a mistake, each judged by itself: one that another record
    depends on is refused, naming what (P-227, P-236).

    What belongs to an item alone goes with it. A record that only items of the same
    request depend on, as a switch with its power supplies, is deleted with them. With
    `dry_run` nothing is changed, and the answer is the same.
    """
    done = removal.delete_many(
        db, context, removal.ITEM, body.hids, body.reason, dry_run=body.dry_run
    )
    return shapes.deleted_out(done)


@router.get("/{hid}")
def get_item(hid: str, _: Viewer, db: Db) -> r.ItemOut:
    """Return one item, whatever its status."""
    return shapes.item_out(db, items.get_item(db, hid))


@router.patch("/{hid}")
def update_item(hid: str, body: r.ItemPatch, _: Inventory, context: Audit, db: Db) -> r.ItemOut:
    """Change an item. Null clears a field, and a cleared field that inherits does so again."""
    changes = body.model_dump(exclude={"row_version"}, exclude_unset=True)
    return shapes.item_out(db, items.update_item(db, context, hid, body.row_version, changes))


@router.post("/{hid}/retire")
def retire_item(hid: str, body: r.RowVersion, _: Inventory, context: Audit, db: Db) -> r.ItemOut:
    """Retire an item. Its record and history are kept. What runs on it, and on that, is
    retired with it, each by an event that names in `retired_with` the host (P-247)."""
    return shapes.item_out(db, items.retire_item(db, context, hid, body.row_version))


@router.post("/{hid}/transition")
def transition_item(
    hid: str, body: r.Transition, principal: Inventory, context: Audit, db: Db
) -> r.ItemOut:
    """Move an item to another lifecycle state, recording who, when, from, to and why.

    With `to` as null a minor item is returned to the standing of the item it is in.
    """
    given = body.model_fields_set
    item = items.transition(
        db,
        context,
        hid,
        body.row_version,
        to=body.to,
        role=principal.role,
        reason=body.reason,
        disposition=body.disposition if "disposition" in given else UNSET,
        expected_online=body.expected_online if "expected_online" in given else UNSET,
        force=body.force,
    )
    return shapes.item_out(db, item)


@router.get("/{hid}/children")
def item_children(
    hid: str,
    _: Viewer,
    db: Db,
    sort: Annotated[list[str] | None, lists.sort_of(tables.CHILDREN)] = None,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> Page[r.ItemOut]:
    """List the minor items directly in one item, whatever their status: by position
    unless a sort says otherwise."""
    page, total = items.children(db, hid, limit, offset, tables.arrange(tables.CHILDREN, sort))
    return Page(items=shapes.items_out(db, page), total=total, limit=limit, offset=offset)


@router.get("/{hid}/hosted")
def item_hosted(
    hid: str,
    _: Viewer,
    db: Db,
    include_retired: Annotated[bool, Query(description="List the retired ones too.")] = False,
) -> r.HostedList:
    """List what runs on an item, and beneath each what runs on that (P-246)."""
    items.get_item(db, hid)
    return shapes.hosted_out(db, hosting.hosted(db, Item.host_item_hid, hid, include_retired))


@router.post("/{hid}/replace", status_code=201)
def replace_item(
    hid: str, body: r.Replace, _: Inventory, context: Audit, db: Db
) -> r.ReplacementOut:
    """Record that another item took the place of this one, and link the two.

    The other item is one that exists, or is created here. It takes over this item's
    place in every group it is a current member of. An item is replaced, and takes
    another's place, as often as that happens (P-241). Neither is moved by a rule: each
    is changed only as the request names, the new one by `drop_identity`, `disposition`
    and `expected_online`, the old one by `old_item`, in the same change (P-242). The
    registrations that follow the node go to the new one, unless `keep_registrations`.
    """
    replacement = replacements.replace(
        db,
        context,
        hid,
        body.row_version,
        reason=body.reason,
        new_item_hid=body.new_item_hid,
        new_item=body.new_item.model_dump() if body.new_item is not None else None,
        reference=body.reference,
        replaced_on=body.replaced_on,
        drop_identity=body.drop_identity,
        disposition=body.disposition,
        expected_online=body.expected_online,
        old_item=body.old_item.model_dump(exclude_unset=True) if body.old_item else None,
        hand_over_hosted=body.hand_over_hosted,
        keep_registrations=body.keep_registrations,
    )
    return shapes.replacement_out(db, replacement)


@router.post("/{hid}/make-stack", status_code=201)
def make_stack(
    hid: str, body: r.MakeStack, _: Inventory, context: Audit, db: Db
) -> r.DeviceGroupOut:
    """Make a stack of an item that is in none, with the item as its first member.

    The stack takes the item's host name, FQDN and addresses, and the location, planned
    location, owner and operator it has of its own, which the item gives up in the same
    change and has from the stack from then on (P-243). It takes the item's registrations
    with the systems that identify the node as well (P-349). `members` are added after it.
    """
    group = groups.make_stack(
        db,
        context,
        hid,
        body.row_version,
        name=body.name,
        members=[member.model_dump() for member in body.members],
    )
    return shapes.group_out(db, group)


@replaced.post("/{hid}/remove", status_code=204)
def remove_replacement(
    hid: str, body: r.ReplacementRemove, _: Admin, context: Audit, db: Db
) -> None:
    """Remove a replacement that was a mistake, with a reason (P-238).

    The audit event of the removal holds what it was, and each of the two items has an
    event of it. What it handed over, memberships, connections of circuits and
    registrations, stays.
    """
    replacements.remove_replacement(db, context, hid, body.reason)


@router.get("/{hid}/resolution")
def item_resolution(hid: str, _: Viewer, db: Db) -> r.Resolution:
    """Why the item has each value it may have from elsewhere: for each, the walk that
    finds it, step by step, which step decides, which are passed over, and what a value
    of its own replaces (P-176)."""
    return shapes.resolution_out(hid, resolution.of_item(db, items.get_item(db, hid)))


@router.get("/{hid}/history")
def item_history(
    hid: str,
    _: Viewer,
    db: Db,
    sort: Annotated[list[str] | None, lists.sort_of(tables.HISTORY)] = None,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> Page[AuditEventOut]:
    """List every change made to one item, newest first unless a sort says otherwise.

    The events are sorted, and the changes of one event stay together.
    """
    page, total = items.history(db, hid, limit, offset, tables.arrange(tables.HISTORY, sort))
    return Page(
        items=views.audit_events_out(db, list(page)),
        total=total,
        limit=limit,
        offset=offset,
    )


ROUTERS = (router, replaced)
