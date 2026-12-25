"""The routes that came first: health, signing in, accounts and the audit trail."""

import platform
import sqlite3
from dataclasses import asdict
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select, text

import hirdir
from hirdir.api import records as r
from hirdir.api import schemas, shapes, views
from hirdir.api.deps import Admin, Audit, Db, SignedIn, Viewer, request_id, via
from hirdir.api.idempotent import refused
from hirdir.api.lists import DEFAULT_LIMIT, Limit, Offset
from hirdir.api.problems import problem
from hirdir.db import migrate
from hirdir.db.models import AuditEvent, ServiceToken, User
from hirdir.domain import accounts, people, product, profile
from hirdir.io import background, measures, tables

health = APIRouter(prefix="/health", tags=["Health"])
# The answer of an account route may hold an access code or a token. Neither is kept
# anywhere, so no answer of these routes can be kept to be given a second time.
NO_KEY = [Depends(refused)]
auth = APIRouter(prefix="/auth", tags=["Access"], dependencies=NO_KEY)
users = APIRouter(tags=["Accounts"], dependencies=NO_KEY)
groups = APIRouter(prefix="/user-groups", tags=["Accounts"], dependencies=NO_KEY)
grants = APIRouter(prefix="/role-grants", tags=["Accounts"], dependencies=NO_KEY)
audit = APIRouter(tags=["Audit"])
meta = APIRouter(tags=["About"])


# --- health ------------------------------------------------------------------------


@health.get("/live")
async def live() -> schemas.Health:
    """Say that the process is running. Needs no sign-in. It reads no database and runs
    on the event loop, so it waits for no turn and no thread: a busy server answers it
    at once (P-368)."""
    return schemas.Health(status="ok")


@health.get("/ready", responses={503: {"model": schemas.Health}})
def ready(request: Request, db: Db, response: Response) -> schemas.Health:
    """Say whether the database is reachable and at the schema this code expects."""
    engine = request.app.state.engine
    try:
        db.execute(text("SELECT 1"))
        at, wanted = migrate.current(engine), migrate.head(request.app.state.config.database_url)
        if at != wanted:
            response.status_code = 503
            return schemas.Health(status="not ready", detail="the schema needs a migration")
        if (
            engine.dialect.name == "sqlite"
            and db.execute(text("PRAGMA foreign_keys")).scalar() != 1
        ):
            response.status_code = 503
            return schemas.Health(status="not ready", detail="foreign keys are not enforced")
    except Exception:
        response.status_code = 503
        return schemas.Health(status="not ready", detail="the database cannot be reached")
    return schemas.Health(status="ok")


# --- access ------------------------------------------------------------------------


@auth.post(
    "/sign-in",
    responses={
        401: {"model": schemas.Problem},
        403: {
            "model": schemas.Problem,
            "description": "The access code is right and the account holds no role, of its "
            "own or through a group: it does not sign in. `help` is whom to ask (P-299).",
        },
        429: {"model": schemas.Problem},
    },
)
def sign_in(body: schemas.SignIn, request: Request, db: Db) -> schemas.SessionOut:
    """Exchange a username and access code for a session token. An account that holds no
    role is refused with a `403` that says so and whom to ask (P-299)."""
    state = request.app.state
    user, token, expires_at = accounts.sign_in(
        db,
        username=body.username,
        access_code=body.access_code,
        address=request.client.host if request.client else "",
        via=via(request),
        request_id=request_id(request),
        throttle=state.throttle,
        signing_key=state.signing_key,
        session_hours=state.config.session_hours,
    )
    return schemas.SessionOut(token=token, expires_at=expires_at, user=views.me_out(db, user))


@auth.get("/me")
def me(principal: SignedIn, db: Db) -> schemas.MeOut:
    """Return the signed-in user, with the role they hold right now, the contact they
    are and the operators they are behind, each with the version it is changed at
    (P-294). Its `notes` are null: the notes on an account are answered by the routes of
    users alone (P-281). The token of an agent is answered with its kind, the person
    answerable for it and the role its person holds it to (P-316)."""
    return views.me_out(db, principal.user)


@auth.patch("/me/contact")
def update_own_contact(
    body: schemas.OwnContactPatch, principal: SignedIn, context: Audit, db: Db
) -> schemas.MeOut:
    """Change the name, the email, the numbers or the organization of the contact the
    signed-in person is, by the rules of `PATCH /contacts/{hid}`. For a session of any
    role; a service token is refused. An account whose contact is retired is a `409`
    (P-294). A `contact_hid` that is not the account's contact now, as where the account
    has none, is a `409` `Stale version` (P-386)."""
    fields = body.model_dump(exclude={"contact_hid", "row_version"}, exclude_unset=True)
    profile.update_contact(db, principal, context, body.contact_hid, body.row_version, fields)
    return views.me_out(db, principal.user)


@auth.patch("/me/operators/{hid}")
def update_own_operator(
    hid: str, body: schemas.OwnOperatorPatch, principal: SignedIn, context: Audit, db: Db
) -> schemas.MeOut:
    """Change the label or the colour of an operator the signed-in person is behind, by
    the rules of `PATCH /operators/{hid}`. For a session of any role; a service token
    is refused. An operator that is not there is a `404` (P-294). One that the person is
    not behind now, as another's or a retired one, is a `409` `Stale version` (P-386)."""
    fields = body.model_dump(exclude={"row_version"}, exclude_unset=True)
    profile.update_operator(db, principal, context, hid, body.row_version, fields)
    return views.me_out(db, principal.user)


@auth.post("/me/access-code", responses={429: {"model": schemas.Problem}})
def change_own_access_code(
    body: schemas.OwnAccessCode, request: Request, principal: SignedIn, context: Audit, db: Db
) -> schemas.SessionOut:
    """Change the access code of the signed-in person, who gives the code they have. A
    wrong one is a `422` on `current_access_code`, counted as a failed sign-in is, and a
    new one that is the current one a `422` on `access_code` (P-300). Every other session
    of the person ends, and the answer carries a new token for this one (P-295). For a
    session of any role; a service token is refused."""
    state = request.app.state
    token, expires_at = profile.change_access_code(
        db,
        principal,
        context,
        current=body.current_access_code,
        new=body.access_code,
        address=request.client.host if request.client else "",
        throttle=state.throttle,
        signing_key=state.signing_key,
        session_hours=state.config.session_hours,
    )
    return schemas.SessionOut(
        token=token, expires_at=expires_at, user=views.me_out(db, principal.user)
    )


@auth.get("/new-access-code")
def new_access_code(_: Viewer, db: Db) -> schemas.NewAccessCode:
    """Make an access code for a form to send, as the server makes every code: groups of
    four, as many as make it as long as `access_code_min_length` asks (P-300). Nothing is
    stored and nothing is written; it is saved as a typed code is, by the route of the
    form, through the same checks. For a session or a token that holds a role."""
    return schemas.NewAccessCode(access_code=accounts.made_code(db))


@auth.post("/sign-out-everywhere", status_code=204)
def sign_out_everywhere(principal: SignedIn, context: Audit, db: Db) -> None:
    """End every session of the signed-in user, this one included."""
    accounts.sign_out_everywhere(db, context, principal.user.hid)


# --- users -------------------------------------------------------------------------


Which = Literal["any", "some", "none"]
# What a retirement of a user, a contact or an operator is refused with (P-297).
RETIRING: dict[int | str, dict[str, Any]] = {
    403: {
        "model": schemas.Problem,
        "description": "The request retires a user, and whoever asks is no Admin.",
    },
    409: {
        "model": schemas.Problem,
        "description": "A linked record that is not retired is not said in `linked`: "
        "`errors` name `linked.user`, `linked.contact` and `linked.operators`, and "
        "`depends_on` lists each record that was not said. Or the version is stale, the "
        "account is retired already, or no Admin would be left.",
    },
    422: {
        "model": schemas.Problem,
        "description": "`linked` says something of a record that is not linked or is "
        "retired already, or keeps the user or an operator of a contact that is retired.",
    },
}


@users.get("/users")
def list_users(
    _: Admin,
    db: Db,
    q: str = "",
    contact: Annotated[
        Which,
        Query(
            description="`some`, the users that are a contact that is not retired; `none`, "
            "the people that are none, or whose contact is retired. A service account is in "
            "neither `none` (P-280)."
        ),
    ] = "any",
    operator: Annotated[
        Which,
        Query(
            description="`some`, the users whose contact, not retired, stands behind an "
            "operator that is not retired; `none`, the people behind none (P-280)."
        ),
    ] = "any",
    retired: Annotated[
        schemas.Retired,
        Query(
            description="`no`, the accounts that are not retired; `yes`, the retired with "
            "the rest; `only`, the retired alone. A retired account is in no gap: neither "
            "`none` holds it (P-296)."
        ),
    ] = "no",
    kind: Annotated[
        schemas.UserKind | None,
        Query(description="The accounts of one kind: `person`, `service` or `agent` (P-316)."),
    ] = None,
    sort: Annotated[list[str] | None, Query(description=tables.USERS.help)] = None,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> schemas.Page[schemas.UserOut]:
    """List users, by username unless a sort says otherwise. `q` matches part of a
    username or of the name of its contact; `contact` and `operator` find the gaps;
    `kind` keeps one kind; and the retired accounts are left out unless `retired` asks
    for them. Each answers the roles it holds and where each comes from (P-307), read
    for the whole page at once."""
    page, total = accounts.list_users(
        db,
        q,
        limit,
        offset,
        tables.arrange(tables.USERS, sort),
        contact=contact,
        operator=operator,
        retired=retired,
        kind=kind,
    )
    return schemas.Page(items=views.users_out(db, page), total=total, limit=limit, offset=offset)


@users.post("/users", status_code=201)
def create_user(body: schemas.UserCreate, _: Admin, context: Audit, db: Db) -> r.UserCreated:
    """Create a user, and in the same change the contact it is, the operator it works
    as, its role and its groups, each audited as if made by itself: where any part is
    refused, nothing is made (P-282, P-283). A person is made with a role, of its own or
    through a group, or it is a `422` on `role` (P-299). An agent names the person
    answerable for it and is never Admin (P-316). The access code in the answer is not
    shown again."""
    made = accounts.onboard(
        db,
        context,
        username=body.username,
        kind=body.kind,
        answerable_hid=body.answerable_hid,
        access_code=body.access_code,
        contact_hid=body.contact_hid,
        contact=body.contact.model_dump(exclude_unset=True) if body.contact else None,
        role=body.role,
        group_hids=body.group_hids,
        operator=body.operator.model_dump(exclude_unset=True) if body.operator else None,
        notes=body.notes,
    )
    return r.UserCreated(
        user=views.user_out(db, made.user),
        access_code=made.access_code,
        operator=shapes.operators_out(db, [made.operator])[0] if made.operator else None,
    )


@users.get("/users/{hid}")
def get_user(hid: str, _: Admin, db: Db) -> schemas.UserOut:
    """Return one user."""
    return views.user_out(db, accounts.get_user(db, hid))


@users.patch("/users/{hid}")
def update_user(
    hid: str, body: schemas.UserPatch, _: Admin, context: Audit, db: Db
) -> schemas.UserOut:
    """Change a user: its username, its contact, its notes, whether it is disabled, or
    the person answerable for an agent, which hands it over (P-316). Disabling a user
    ends every session they have; a new username keeps them. The name, email and numbers
    it shows are its contact's, changed by `PATCH /contacts/{hid}`. The kind is not
    changed. Of a retired account only the username, the notes and its contact taken
    off are changed: anything else is a `409` (P-296)."""
    fields = body.model_dump(exclude={"row_version"}, exclude_unset=True)
    return views.user_out(db, accounts.update_user(db, context, hid, body.row_version, fields))


@users.get("/users/{hid}/linked")
def user_linked(hid: str, _: Viewer, db: Db) -> schemas.Person:
    """Return the person a user is: itself, its contact, the operators of that contact
    and the agents answerable to it, the retired among them, marked so (P-297, P-316).
    Every role reads it."""
    return views.person_out(db, people.of_user(db, hid))


@users.post("/users/{hid}/retire", responses=RETIRING)
def retire_user(
    hid: str, body: schemas.Retirement, principal: Admin, context: Audit, db: Db
) -> schemas.UserOut:
    """Retire the account of somebody who has left (P-296): every session ends, the
    access code is erased, the account leaves each of its groups and loses each role of
    its own, and the tokens of a service account or an agent are revoked, each audited
    as when done by itself. `linked` says what becomes of its contact, of the operators
    of that contact (P-297) and of the agents answerable to it (P-316). Refused where it
    would leave no Admin."""
    people.retire(
        db,
        context,
        principal.role,
        people.USER,
        hid,
        body.row_version,
        body.linked.model_dump() if body.linked else None,
    )
    return views.user_out(db, accounts.get_user(db, hid))


@users.post(
    "/users/{hid}/bring-back",
    responses={
        409: {
            "model": schemas.Problem,
            "description": "The account is not retired; or its contact is retired and is "
            "not brought back with it, the contact named on `linked.contact`; or it is an "
            "agent whose person is retired and no other is named, on `answerable_hid` "
            "(P-316).",
        },
        422: {
            "model": schemas.Problem,
            "description": "A person is brought back with no `role`, or a role there is "
            "not, on `role` (P-299); or `linked` says what is not so.",
        },
    },
)
def bring_back_user(
    hid: str, body: schemas.BringBack, principal: Admin, context: Audit, db: Db
) -> schemas.UserBroughtBack:
    """Bring a retired account back (P-296, P-298): active and not disabled, with a new
    access code, which is not shown again, the role given and no group. A person is
    given a role, since an account with none does not sign in (P-299). `linked` brings
    back its retired contact with it, and those of that contact's retired operators it
    names."""
    back = people.bring_back(
        db,
        context,
        principal.role,
        hid,
        body.row_version,
        body.linked.model_dump() if body.linked else None,
        role=body.role,
        answerable_hid=body.answerable_hid,
    )
    return schemas.UserBroughtBack(user=views.user_out(db, back.user), access_code=back.access_code)


@users.post("/users/{hid}/access-code")
def set_access_code(
    hid: str, body: schemas.AccessCodeSet, _: Admin, context: Audit, db: Db
) -> schemas.AccessCodeOut:
    """Give a user a new access code. Every session they have ends. A retired account
    is given none: a `409` (P-296)."""
    return schemas.AccessCodeOut(
        access_code=accounts.give_access_code(db, context, hid, body.access_code)
    )


@users.post("/users/{hid}/sign-out-everywhere", status_code=204)
def sign_out_user(hid: str, _: Admin, context: Audit, db: Db) -> None:
    """End every session of a user."""
    accounts.sign_out_everywhere(db, context, hid)


@users.get("/users/{hid}/service-tokens")
def list_service_tokens(hid: str, _: Admin, db: Db) -> list[schemas.ServiceTokenOut]:
    """List the tokens of a service account or an agent (P-316)."""
    return [
        schemas.ServiceTokenOut.model_validate(t) for t in accounts.list_service_tokens(db, hid)
    ]


@users.post("/users/{hid}/service-tokens", status_code=201)
def create_service_token(
    hid: str, body: schemas.ServiceTokenCreate, _: Admin, context: Audit, db: Db
) -> schemas.ServiceTokenCreated:
    """Create a token for a service account or an agent (P-316). The secret in the
    answer is not shown again. A token of an account that holds no role, or of an agent
    whose person cannot answer for it, is made, and refused until it can (P-299)."""
    token, secret = accounts.create_service_token(
        db, context, hid, name=body.name, expires_at=body.expires_at
    )
    return schemas.ServiceTokenCreated(
        token=schemas.ServiceTokenOut.model_validate(token), secret=secret
    )


@users.post("/service-tokens/{hid}/revoke")
def revoke_service_token(hid: str, _: Admin, context: Audit, db: Db) -> schemas.ServiceTokenOut:
    """Revoke one service token."""
    token: ServiceToken = accounts.revoke_service_token(db, context, hid)
    return schemas.ServiceTokenOut.model_validate(token)


# --- user groups -------------------------------------------------------------------


@groups.get("")
def list_groups(_: Admin, db: Db) -> list[schemas.GroupOut]:
    """List user groups by name."""
    return views.groups_out(db, accounts.list_groups(db))


@groups.post("", status_code=201)
def create_group(body: schemas.GroupCreate, _: Admin, context: Audit, db: Db) -> schemas.GroupOut:
    """Create a user group."""
    group = accounts.create_group(db, context, name=body.name, description=body.description)
    return views.group_out(db, group)


@groups.get("/{hid}")
def get_group(hid: str, _: Admin, db: Db) -> schemas.GroupDetail:
    """Return one user group with its members."""
    return views.group_detail(db, accounts.get_group(db, hid))


@groups.patch("/{hid}")
def update_group(
    hid: str, body: schemas.GroupPatch, _: Admin, context: Audit, db: Db
) -> schemas.GroupOut:
    """Change a user group."""
    fields = body.model_dump(exclude={"row_version"}, exclude_unset=True)
    return views.group_out(db, accounts.update_group(db, context, hid, body.row_version, fields))


@groups.delete("/{hid}", status_code=204)
def delete_group(hid: str, _: Admin, context: Audit, db: Db) -> None:
    """Remove a user group, its memberships and the roles granted to it."""
    accounts.delete_group(db, context, hid)


@groups.put(
    "/{hid}/members/{user_hid}",
    status_code=204,
    responses={
        409: {
            "model": schemas.Problem,
            "description": "The user is an agent and the group grants Admin: an agent is "
            "never Admin (P-316). Or the user is retired.",
        }
    },
)
def add_member(hid: str, user_hid: str, _: Admin, context: Audit, db: Db) -> None:
    """Put a user in a group."""
    accounts.add_member(db, context, hid, user_hid)


@groups.delete("/{hid}/members/{user_hid}", status_code=204)
def remove_member(hid: str, user_hid: str, _: Admin, context: Audit, db: Db) -> None:
    """Take a user out of a group."""
    accounts.remove_member(db, context, hid, user_hid)


# --- role grants -------------------------------------------------------------------


@grants.get("")
def list_grants(_: Admin, db: Db) -> list[schemas.GrantOut]:
    """List every role grant."""
    return [views.grant_out(db, grant) for grant in accounts.list_grants(db)]


@grants.post(
    "",
    status_code=201,
    responses={
        409: {
            "model": schemas.Problem,
            "description": "Admin to a group that holds an agent, each agent in `depends_on`: "
            "an agent is never Admin (P-316). Or the user is retired.",
        },
        422: {
            "model": schemas.Problem,
            "description": "Admin to an agent, on `role` (P-316); a role there is not; or a user "
            "or a group there is not, on `user_hid` or `group_hid`.",
        },
    },
)
def grant_role(body: schemas.GrantCreate, _: Admin, context: Audit, db: Db) -> schemas.GrantOut:
    """Grant a role to one user or one group. An agent is never Admin (P-316)."""
    grant = accounts.grant_role(
        db, context, role=body.role, user_hid=body.user_hid, group_hid=body.group_hid
    )
    return views.grant_out(db, grant)


@grants.delete("/{hid}", status_code=204)
def revoke_grant(hid: str, _: Admin, context: Audit, db: Db) -> None:
    """Take back a role grant."""
    accounts.revoke_grant(db, context, hid)


# --- audit -------------------------------------------------------------------------


@audit.get("/audit-events")
def list_audit_events(
    _: Viewer,
    db: Db,
    record_type: str = "",
    record_hid: str = "",
    action: str = "",
    actor_hid: str = "",
    actor_kind: Annotated[
        schemas.UserKind | None,
        Query(
            description="The events of the accounts of one kind: `agent` gives every change "
            "made by an agent (P-316)."
        ),
    ] = None,
    for_hid: Annotated[
        str,
        Query(description="The events made by agents for this person (P-316)."),
    ] = "",
    request: str = Query(default="", alias="request_id"),
    sort: Annotated[list[str] | None, Query(description=tables.AUDIT_EVENTS.help)] = None,
    limit: Limit = DEFAULT_LIMIT,
    offset: Offset = 0,
) -> schemas.Page[schemas.AuditEventOut]:
    """List audit events, newest first unless a sort says otherwise. Each answers the
    kind of the account that acted and, for an agent's, the person it was for (P-316)."""
    arrange = tables.arrange(tables.AUDIT_EVENTS, sort)
    query = select(AuditEvent)
    for column, value in (
        (AuditEvent.record_type, record_type),
        (AuditEvent.record_hid, record_hid),
        (AuditEvent.action, action),
        (AuditEvent.actor_hid, actor_hid),
        (AuditEvent.for_hid, for_hid),
        (AuditEvent.request_id, request),
    ):
        if value:
            query = query.where(column == value)
    if actor_kind:
        query = query.where(
            AuditEvent.actor_hid.in_(select(User.hid).where(User.kind == actor_kind))
        )
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    if arrange is not None:
        query = arrange(query)
    page = db.scalars(
        query.order_by(AuditEvent.at.desc(), AuditEvent.hid.desc()).limit(limit).offset(offset)
    )
    return schemas.Page(
        items=views.audit_events_out(db, list(page)),
        total=total,
        limit=limit,
        offset=offset,
    )


# --- about -------------------------------------------------------------------------


@meta.get("/about")
def about(_: SignedIn, request: Request, db: Db) -> schemas.About:
    """Say what is running, by the name the site gives it, and whom to ask."""
    return schemas.About(
        name="hirdir",
        version=hirdir.__version__,
        python=platform.python_version(),
        sqlite=sqlite3.sqlite_version,
        schema_revision=migrate.current(request.app.state.engine),
        product_name=product.name(db),
        help=schemas.AboutHelp(**asdict(product.help_of(db))),
    )


@meta.get("/about/load")
def about_load(_: SignedIn, request: Request) -> schemas.Load:
    """Say how the server is doing, by its own measures of its last ten minutes: its
    health in a word, the measure it stands on and what is refused for it, which every
    answer of the API carries in `X-Hirdir-Health`; what it answered and how long an
    answer took, the processor time it used, the requests in flight, the memory and the
    disk of the host, whether the background work is being done, the ten minutes step
    by step, for a graph, the slowest requests of them, and who asked in them with
    what each met. The time of a request leaves out each wait for a piece of its
    body, so what a sender takes to send is in no time, and holds its wait for a turn
    at the database. The share of the processor is of one processor, which the
    process passes where several requests are in the database at once. Kept in memory
    and read from there: it asks nothing of the database but who is signed in, and it
    is never refused (P-265, P-266)."""
    state = request.app.state
    picture = state.load.picture(*measures.clock(), but=getattr(request.state, "in_flight", None))
    return views.load_out(
        picture, measures.host(state.config.state_dir), background.worker_state(state)
    )


@meta.get("/openapi.json", include_in_schema=False)
def openapi(_: SignedIn, request: Request) -> dict:
    """Return the OpenAPI document of this API, with the URL prefix it is served under."""
    document = dict(request.app.openapi())
    root = request.scope.get("root_path", "")
    if root:
        document["servers"] = [{"url": root}]
    return document


ROUTERS = (health, auth, users, groups, grants, audit, meta)

__all__ = ["ROUTERS", "problem"]
