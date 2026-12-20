"""The routes of files: importing with a preview, and exporting a list."""

from collections.abc import Generator
from typing import Annotated, Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.types import Receive, Scope, Send

from hirdir.api import records as r
from hirdir.api import shapes
from hirdir.api.deps import Admin, Audit, Db, Inventory, Viewer
from hirdir.api.idempotent import IdempotentRoute, limited_body, refused
from hirdir.api.lists import DEFAULT_LIMIT, Limit, Offset, sort_of
from hirdir.api.schemas import Page, Problem
from hirdir.domain.errors import Invalid
from hirdir.io import background, bundle, exports, imports, made, tables, users_file

imports_ = APIRouter(prefix="/imports", tags=["Files"], route_class=IdempotentRoute)
exports_ = APIRouter(prefix="/exports", tags=["Files"])
# The users' own file, beside the routes of the accounts (P-288).
# An account route, which takes no Idempotency-Key, as none of them does (`api/routes.py`).
users_file_ = APIRouter(prefix="/users", tags=["Accounts"], dependencies=[Depends(refused)])
ZIP = "application/zip"

FILE_TYPES = {"text/csv": "csv", "application/json": "json"}
SkipRejected = Annotated[
    bool, Query(description="Apply the rows that are not rejected, and leave the rest.")
]
APPLYING: dict[int | str, dict[str, Any]] = {
    409: {
        "model": Problem,
        "description": "It is still being previewed, or applied already, or being applied, or "
        "it failed: its preview in the background did not end (P-325), or it is of a release "
        "before 0.7.0.",
    },
    422: {"model": Problem, "description": "Rows are rejected, and `skip_rejected` is not given."},
}
# A preview of more than a hundred rows is stored and worked in the background (P-325).
PREVIEWING: dict[int | str, dict[str, Any]] = {
    202: {
        "model": r.ImportPreview,
        "description": "More than a hundred rows: stored as a job that is `previewing`, with no "
        "rows yet. The background work previews it; `GET /imports/{hid}` says how far it has "
        "got, `rows_previewed` of `row_count`, and that it is `previewed` (P-325).",
    },
}
STILL_PREVIEWING: dict[int | str, dict[str, Any]] = {
    409: {
        "model": Problem,
        "description": "The job is still `previewing`: its rows are listed once it is "
        "previewed (P-325).",
    },
}


class Written(StreamingResponse):
    """A file that is written as it is sent, a piece at a time, as an attachment.

    What writes it holds a connection of the database, through a session of its own, so
    it is closed as the answer ends, at its last byte or with a reader that went away
    half-way, and not whenever Python collects what is left of it. The session of the
    route is ended first, and its connection given back, so that a request holds one
    connection at a time (P-373): what the route stored, the audit event of an export of
    every table, is stored then.

    The first piece is written before the answer begins, so that what cannot be written
    is refused like any other request and not half-way through a file.
    """

    def __init__(
        self, route: Session, pieces: Generator[bytes], media_type: str, name: str
    ) -> None:
        self._pieces = pieces
        route.commit()
        first = next(pieces)

        def whole() -> Generator[bytes]:
            yield first
            yield from pieces

        super().__init__(
            whole(),
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{name}"'},
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._pieces.close()


def _format(request: Request, file_name: str | None) -> str:
    """Say which format a file is in, by its content type or else by its name."""
    declared = request.headers.get("content-type", "").partition(";")[0].strip().lower()
    if declared in FILE_TYPES:
        return FILE_TYPES[declared]
    extension = (file_name or "").rpartition(".")[2].lower()
    if extension in FILE_TYPES.values():
        return extension
    raise Invalid(
        "the format of the file is not known",
        {"Content-Type": "send the file as text/csv or as application/json"},
    )


def begun(request: Request, background_tasks: BackgroundTasks, db: Db, job: Any) -> r.ImportJobOut:
    """Return the job of an apply that is begun, and wake the worker once it is stored.

    The request's changes are stored when the route returns, and the worker is woken
    after the answer is sent, so that it finds the job it is woken for.
    """
    background_tasks.add_task(background.wake, request.app.state)
    return shapes.job_out(db, job, background.worker_state(request.app.state))


def previewed(
    request: Request, background_tasks: BackgroundTasks, response: Response, db: Db, job: Any
) -> r.ImportPreview:
    """Return a preview. One stored for the background work, `previewing`, is answered
    `202`, and the worker is woken once it is stored, as for an apply (P-325)."""
    if job.status == imports.PREVIEWING:
        response.status_code = 202
        background_tasks.add_task(background.wake, request.app.state)
    return shapes.preview_out(db, job, background.worker_state(request.app.state))


@imports_.post(
    "/preview",
    status_code=201,
    responses=PREVIEWING,
    openapi_extra={
        "requestBody": {
            "required": True,
            "description": "The file itself: CSV with a header row, or JSON in its envelope.",
            "content": {
                "text/csv": {"schema": {"type": "string"}},
                "application/json": {"schema": r.ImportEnvelope.model_json_schema()},
            },
        }
    },
)
async def preview_import(
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    principal: Inventory,
    context: Audit,
    db: Db,
    entity: Annotated[
        r.EntityName | None,
        Query(description="The records the file holds. A JSON file may name it instead."),
    ] = None,
    mode: Annotated[
        Literal["create", "upsert", "update"] | None,
        Query(
            description="Left out, `upsert`, or what a JSON file says. `update` changes only "
            "the records that are there: a row that finds none is `unmatched` (P-334)."
        ),
    ] = None,
    file_name: Annotated[str | None, Query(max_length=255)] = None,
    system: Annotated[
        str | None,
        Query(
            max_length=200,
            description="A file of items or of device groups: the external system it was read "
            "from, by its HID or its name. Its rows are then matched first by `external_id`, "
            "that system's identifier of each (P-248, P-333).",
        ),
    ] = None,
    complete: Annotated[
        bool,
        Query(
            description="With `system`: the file is everything that system reports, so that "
            "each item registered with it that no row names, or each device group for a file "
            "of device groups, is marked `not_reported` once the file is applied whole."
        ),
    ] = False,
) -> r.ImportPreview:
    """Work out what importing a file would do, and store that as a preview.

    Nothing is changed. Each row comes back as `create`, `update` with the fields it
    changes, `unchanged`, `unmatched` where it finds no record in the mode `update`
    (P-334), or `rejected` with the reasons. A file of more than a hundred
    rows is read and checked, stored, and answered `202` at once: the background work
    previews it, and `GET /imports/{hid}` follows it until it is `previewed` (P-325).
    """
    data = await limited_body(request)
    job = await run_in_threadpool(
        imports.preview,
        db,
        context,
        principal.role,
        data=data,
        format_=_format(request, file_name),
        entity_name=entity,
        mode=mode,
        file_name=file_name,
        max_bytes=request.app.state.config.max_file_bytes,
        system=system,
        complete=complete,
        in_background=True,
    )
    return previewed(request, background_tasks, response, db, job)


@imports_.post("/{hid}/apply", status_code=202, responses=APPLYING)
def apply_import(
    hid: str,
    _: Inventory,
    context: Audit,
    db: Db,
    request: Request,
    background_tasks: BackgroundTasks,
    skip_rejected: SkipRejected = False,
) -> r.ImportJobOut:
    """Apply a preview in the background, or resume one that stopped.

    The answer is at once: the job, `queued`. It is `applying` once the background
    work has taken it up, which is within a second where no other job is ahead.
    Anybody with the Inventory role may apply it, whoever made it. The rows are applied
    50 at a time; a row whose record changed since the preview is left out as `stale`,
    and the rest go on. `GET /imports/{hid}` says how far it has got.
    """
    job = imports.begin_apply(db, context, hid, source="file", skip_rejected=skip_rejected)
    return begun(request, background_tasks, db, job)


@imports_.get("")
def list_imports(
    _: Viewer,
    db: Db,
    request: Request,
    source: Annotated[
        Literal["file", "bulk"], Query(description="Imports of files, or bulk edits.")
    ] = "file",
    sort: Annotated[list[str] | None, sort_of(tables.IMPORT_JOBS)] = None,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> Page[r.ImportJobOut]:
    """List the stored previews and what became of them, newest first unless a sort
    says otherwise."""
    arrange = tables.arrange(tables.IMPORT_JOBS, sort)
    page, total = imports.list_jobs(db, source, limit, offset, arrange)
    worker = background.worker_state(request.app.state)
    return Page(
        items=[shapes.job_out(db, job, worker) for job in page],
        total=total,
        limit=limit,
        offset=offset,
    )


@imports_.get("/{hid}")
def get_import(hid: str, _: Viewer, db: Db, request: Request) -> r.ImportJobOut:
    """Return one stored preview, of an import or of a bulk edit."""
    job = imports.get_job(db, hid)
    return shapes.job_out(db, job, background.worker_state(request.app.state))


@imports_.get("/{hid}/rows", responses=STILL_PREVIEWING)
def list_import_rows(
    hid: str,
    _: Viewer,
    db: Db,
    outcome: Annotated[r.Outcome | None, Query(description="Only rows of this kind.")] = None,
    applied_outcome: Annotated[
        r.AppliedOutcome | None, Query(description="Only rows the apply did this with.")
    ] = None,
    noted: Annotated[bool, Query(description="Only rows that have a note (P-364).")] = False,
    sort: Annotated[list[str] | None, sort_of(tables.IMPORT_ROWS)] = None,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> Page[r.ImportRowOut]:
    """List the rows of a preview, in the order of the file unless a sort says otherwise.

    Each says what the preview found, and once it is applied, what the apply did with it.
    A job that is still `previewing` is answered `409` (P-325).
    """
    arrange = tables.arrange(tables.IMPORT_ROWS, sort)
    page, total = imports.list_rows(
        db, hid, outcome, limit, offset, arrange, applied_outcome=applied_outcome, noted=noted
    )
    return Page(
        items=[shapes.row_out(row) for row in page], total=total, limit=limit, offset=offset
    )


@imports_.get("/{hid}/created")
def list_import_created(
    hid: str,
    _: Viewer,
    db: Db,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> r.ImportCreated:
    """List the records an import made, a row of the file each, by row, with what each
    is now; and after them, whole, the vendors and catalog entries it made only because a
    row named them (P-234). Nothing new is stored: each is read from the rows and the
    audit trail."""
    page, total, also = made.created(db, hid, limit, offset)
    return r.ImportCreated(
        total=total,
        limit=limit,
        offset=offset,
        items=[
            r.CreatedRecord(
                row=one.row,
                record_type=one.record_type,
                record_hid=one.record_hid,
                label=one.label,
                state=one.state,
            )
            for one in page
        ],
        also=[
            r.MadeForARow(
                record_type=one.record_type,
                record_hid=one.record_hid,
                label=one.label,
                state=one.state,
            )
            for one in also
        ],
    )


@exports_.post(
    "",
    response_class=StreamingResponse,
    responses={
        200: {
            "description": "The file, as an attachment.",
            "content": {"text/csv": {}, "application/json": {}},
        }
    },
)
def export(body: r.ExportRequest, _: Viewer, request: Request, db: Db) -> StreamingResponse:
    """Export a list as CSV or JSON, with the filter and the sort that the list takes."""
    wanted = exports.asked(
        db,
        body.entity,
        body.format,
        body.whole,
        filter_=body.filter,
        sort=body.sort,
        columns=body.columns,
        hids=body.hids,
        include_sources=body.include_sources,
        own_values=body.own_values,
        place_codes=body.place_codes,
        include_archived=body.include_archived,
        include_drafts=body.include_drafts,
    )
    return Written(
        db,
        exports.stream(request.app.state.sessions, wanted),
        exports.MEDIA_TYPES[wanted.format],
        exports.file_name(db, wanted),
    )


@exports_.get("/tables")
def export_tables(_: Viewer, db: Db) -> list[r.ExportTable]:
    """List every table that a file is taken for, in the order files are loaded, each
    with how many records it holds and the columns of its file (P-286).

    A table that holds nothing is exported all the same: as CSV it is its header row and
    no more, the template of its import.
    """
    return [r.ExportTable.model_validate(table) for table in exports.tables(db)]


@exports_.post(
    "/all",
    response_class=StreamingResponse,
    responses={200: {"description": "One zip, a file to each table.", "content": {ZIP: {}}}},
)
def export_all(
    body: r.ExportAllRequest, _: Viewer, context: Audit, request: Request, db: Db
) -> StreamingResponse:
    """Export every table at once: one zip, a file to each table, named as `examples/`
    names it, in the order files are loaded, each the whole table in the form that loads
    back, its stored values and its retired and drafts among them (P-286). The users are
    not in it. Audited: that the whole inventory was taken out, by whom and when."""
    wanted, name = exports.taken(db, context, body.format)
    return Written(db, exports.stream_zip(request.app.state.sessions, wanted), ZIP, name)


# --- what is shared with other tools (P-346, P-352) -----------------------------------

Audience = Annotated[
    str | None,
    Query(
        description="The external system the bundle is for, one that records are registered "
        "with, by its HID, its name or its short name. Left out: a bundle for everybody."
    ),
]


@exports_.get(
    "/netops",
    response_class=StreamingResponse,
    responses={
        200: {"description": "The bundle, as an attachment.", "content": {bundle.MEDIA_TYPE: {}}}
    },
)
def export_bundle(
    _: Viewer, request: Request, db: Db, audience: Audience = None
) -> StreamingResponse:
    """Write what hirdir shares with other tools as a bundle, in the format the projects
    share (P-346): the devices, with their groups, circuits, places, operators and carrier
    networks, the catalog (P-391), and a tombstone for each record that has ended. For one
    system it holds what is registered with it, what that is tied to, and the whole
    catalog. It is read as of one moment, and is always a full one. It holds no contact,
    contract or cost. Few are written at once: one more is answered `503` with
    `Retry-After`. Not audited."""
    system = None if audience is None else bundle.audience(db, audience)
    return Written(
        db,
        bundle.stream(request.app.state.sessions, None if system is None else system.hid),
        bundle.MEDIA_TYPE,
        bundle.file_name(db, system),
    )


@exports_.get("/netops/left-out")
def left_out_of_the_bundle(
    _: Viewer, request: Request, db: Db, audience: Audience = None
) -> r.LeftOutList:
    """List what the bundle leaves out, and why, since the format has no place for it: a
    site with no code, and for one system a record that is registered with it and is no
    device, such as a part, a member of a stack or a draft (P-352)."""
    system = None if audience is None else bundle.audience(db, audience)
    # As for a file that is Written: the route's connection goes back first (P-373).
    db.commit()
    found = bundle.left_out(request.app.state.sessions, None if system is None else system.hid)
    return r.LeftOutList(items=[r.LeftOut.model_validate(one) for one in found])


@users_file_.post(
    "/export",
    response_class=Response,
    responses={200: {"description": "The file, as an attachment.", "content": {"text/csv": {}}}},
)
def export_users(
    _: Admin,
    context: Audit,
    db: Db,
    retired: Annotated[
        Literal["no", "yes", "only"],
        Query(
            description="`no`, the accounts that are not retired, as the list of users "
            "shows them; `yes`, the retired with the rest; `only`, the retired alone (P-296)."
        ),
    ] = "no",
) -> Response:
    """Export the users as CSV, a row to each, by username (P-288): its person, the role
    in force, its groups and operators, its kind, its state and its record status, when
    it last signed in, and its notes. The retired accounts are left out unless `retired`
    asks for them (P-296). No access code, token or hash of either is in it. Audited."""
    written = users_file.export(db, context, retired)
    return Response(
        written.text,
        media_type=exports.MEDIA_TYPES["csv"],
        headers={"Content-Disposition": f'attachment; filename="{written.name}"'},
    )


ROUTERS = (imports_, exports_, users_file_)
