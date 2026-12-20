"""Errors as RFC 9457 problem documents."""

from collections.abc import Mapping
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm.exc import StaleDataError
from starlette.exceptions import HTTPException

from hirdir.api import idempotent
from hirdir.db import dialect, engine
from hirdir.domain import errors, load
from hirdir.domain.accounts import NotSignedIn
from hirdir.io import files

MEDIA_TYPE = "application/problem+json"
# A request that is not of the contract's shape, such as text where a number goes.
WRONG_SHAPE = "the request has the wrong shape"
# What a field takes, for each fault of shape that the library that reads a request
# finds, in the words of docs/words.md (P-290). A fault not listed keeps its own words.
SHAPES = {
    "missing": errors.REQUIRED,
    "string_type": "a text",
    "int_type": "a whole number",
    "int_parsing": "a whole number",
    "int_from_float": "a whole number",
    "float_type": "a number",
    "float_parsing": "a number",
    "decimal_type": "a number",
    "decimal_parsing": "a number",
    "finite_number": "a number",
    "bool_type": errors.TRUE_OR_FALSE,
    "bool_parsing": errors.TRUE_OR_FALSE,
    "list_type": "a list",
    "dict_type": "an object",
    "model_type": "an object",
    "model_attributes_type": "an object",
    "date_type": errors.A_DATE,
    "date_parsing": errors.A_DATE,
    "date_from_datetime_parsing": errors.A_DATE,
    "date_from_datetime_inexact": errors.A_DATE,
    "extra_forbidden": "not a field of this request",
    "json_invalid": "not JSON",
}
SMALL = {1: "one", 2: "two", 3: "three"}
# A change that waited for the one writer as long as it may is sent again after as long.
BUSY_RETRY_SECONDS = engine.WRITER_WAIT_SECONDS


def shape_words(fault: Mapping[str, Any]) -> str:
    """Say what a field of the wrong shape takes, as a rule says it: "required", "a whole
    number", "at most 100 characters", "one of draft, active"."""
    kind, ctx = fault["type"], fault.get("ctx") or {}
    # Null where a field has nothing to be cleared to, as `schemas.NOT_NULL` says it.
    if kind.endswith("_type") and "input" in fault and fault["input"] is None:
        return errors.TRUE_OR_FALSE if kind == "bool_type" else errors.REQUIRED
    if kind in SHAPES:
        return SHAPES[kind]
    if kind == "string_too_short":
        least = ctx["min_length"]
        return errors.REQUIRED if least == 1 else f"at least {least:,} characters"
    if kind == "string_too_long":
        return f"at most {ctx['max_length']:,} characters"
    if kind == "too_short":
        return f"a list of at least {ctx['min_length']:,}"
    if kind == "too_long":
        return f"a list of at most {ctx['max_length']:,}"
    if kind == "decimal_max_places":
        places = ctx["decimal_places"]
        return f"a number with at most {SMALL.get(places, places)} decimal places"
    if kind in ("decimal_max_digits", "decimal_whole_digits"):
        return f"a number with at most {ctx.get('max_digits', ctx.get('whole_digits'))} digits"
    bounds = {
        "greater_than_equal": ("at least", "ge"),
        "greater_than": ("more than", "gt"),
        "less_than_equal": ("at most", "le"),
        "less_than": ("less than", "lt"),
    }
    if kind in bounds:
        words, name = bounds[kind]
        return f"{words} {ctx[name]}"
    if kind in ("literal_error", "enum"):
        return "one of " + str(ctx["expected"]).replace("'", "").replace(" or ", ", ")
    if kind == "value_error":
        return str(fault["msg"]).removeprefix("Value error, ")
    return str(fault["msg"])


def problem(
    status: int,
    title: str,
    detail: str = "",
    fields: dict[str, str] | None = None,
    headers: Mapping[str, str] | None = None,
    existing: errors.Existing | None = None,
    deleted: errors.Deleted | None = None,
    depends_on: list[errors.Existing] | None = None,
    busy: load.Reading | None = None,
    whom_to_ask: Mapping[str, str | None] | None = None,
) -> JSONResponse:
    """Build a problem response. `existing` is the record that has the value already,
    `deleted` the deletion of a record that is asked for and is not there,
    `depends_on` the records that stand on the one a change was refused for, and `busy`
    what the measures of a server past its ceiling say, and `whom_to_ask` the `help` of
    an account that holds no role (P-299)."""
    body: dict[str, object] = {
        "type": "about:blank",
        "title": title,
        "status": status,
        "detail": detail,
        "errors": [{"field": name, "message": text} for name, text in (fields or {}).items()],
    }
    if existing is not None:
        body["existing"] = {
            "hid": existing.hid,
            "record_type": existing.record_type,
            "label": existing.label,
        }
    if depends_on:
        body["depends_on"] = [
            {"hid": one.hid, "record_type": one.record_type, "label": one.label}
            for one in depends_on
        ]
    if deleted is not None:
        body["deleted"] = {
            "at": deleted.at.isoformat().replace("+00:00", "Z"),
            "actor_hid": deleted.actor_hid,
            "actor_name": deleted.actor_name,
            "reason": deleted.reason,
        }
    if busy is not None:
        body["busy"] = {
            "health": busy.health,
            "because": list(busy.because),
            "refusing": busy.refusing,
            "retry_after": load.RETRY_SECONDS,
        }
    if whom_to_ask is not None:
        body["help"] = dict(whom_to_ask)
    return JSONResponse(body, status_code=status, media_type=MEDIA_TYPE, headers=headers)


def server_busy(reading: load.Reading) -> JSONResponse:
    """Build the answer of a server to a request that its health has it refuse (P-265).
    It has the title of the answer to a change that waited for another to be stored,
    and is told from it by `busy`, which says the health and what is refused."""
    return problem(
        503,
        "Busy",
        f"server busy. Try again in {load.RETRY_SECONDS} seconds",
        headers={"Retry-After": str(load.RETRY_SECONDS)},
        busy=reading,
    )


def install(app: FastAPI) -> None:
    """Teach app to answer every error as a problem document."""

    @app.exception_handler(NotSignedIn)
    async def _not_signed_in(_: Request, error: NotSignedIn) -> JSONResponse:
        return problem(401, "Not signed in", str(error), headers={"WWW-Authenticate": "Bearer"})

    @app.exception_handler(errors.SignInRefused)
    async def _refused(_: Request, error: errors.SignInRefused) -> JSONResponse:
        return problem(401, "Sign-in refused", str(error))

    @app.exception_handler(errors.NoRole)
    async def _no_role(_: Request, error: errors.NoRole) -> JSONResponse:
        return problem(403, "No role", str(error), whom_to_ask=error.help)

    @app.exception_handler(errors.SignInDelayed)
    async def _delayed(_: Request, error: errors.SignInDelayed) -> JSONResponse:
        seconds = str(max(1, round(error.retry_after)))
        return problem(429, "Too many attempts", str(error), headers={"Retry-After": seconds})

    @app.exception_handler(errors.Occupied)
    async def _occupied(_: Request, error: errors.Occupied) -> JSONResponse:
        # Answered as a busy server answers, and without `busy`, which says its health.
        return problem(503, "Busy", str(error), headers={"Retry-After": str(load.RETRY_SECONDS)})

    @app.exception_handler(errors.NotAllowed)
    async def _not_allowed(_: Request, error: errors.NotAllowed) -> JSONResponse:
        return problem(403, "Not allowed", str(error))

    @app.exception_handler(errors.NotFound)
    async def _not_found(_: Request, error: errors.NotFound) -> JSONResponse:
        gone = error if isinstance(error, errors.Deleted) else None
        return problem(404, "Not found", str(error), deleted=gone)

    @app.exception_handler(errors.Conflict)
    async def _conflict(_: Request, error: errors.Conflict) -> JSONResponse:
        title = "Stale version" if isinstance(error, errors.StaleVersion) else "Conflict"
        return problem(
            409,
            title,
            str(error),
            error.fields,
            existing=error.existing,
            depends_on=error.depends_on,
        )

    @app.exception_handler(StaleDataError)
    async def _stale(_: Request, error: StaleDataError) -> JSONResponse:
        # Two changes were made against one version at the same moment, and the
        # database let the other one through first.
        return problem(
            409,
            "Stale version",
            "not saved: someone else changed this record a moment ago. Reload, then try again",
        )

    @app.exception_handler(OperationalError)
    async def _busy(_: Request, error: OperationalError) -> JSONResponse:
        # One change is stored at a time. This one waited behind another, such as one
        # that covers a thousand items at once, for as long as it may, and was not made.
        if not dialect.is_busy(error):
            raise error
        return problem(
            503,
            "Busy",
            "not saved: another change was being stored. Try again in a moment",
            headers={"Retry-After": str(BUSY_RETRY_SECONDS)},
        )

    @app.exception_handler(IntegrityError)
    async def _collision(_: Request, error: IntegrityError) -> JSONResponse:
        # A uniqueness rule is checked before a write, and by the database as well.
        # This is the database's refusal, when two requests passed the check together.
        return problem(
            409, "Conflict", "not saved: it clashes with a record saved a moment ago. Try again"
        )

    @app.exception_handler(idempotent.Replayed)
    async def _replayed(_: Request, error: idempotent.Replayed) -> Response:
        return idempotent.replay(error.kept)

    @app.exception_handler(files.TooLarge)
    async def _too_large(_: Request, error: files.TooLarge) -> JSONResponse:
        return problem(413, "Too large", str(error), error.fields)

    @app.exception_handler(errors.Invalid)
    async def _invalid(_: Request, error: errors.Invalid) -> JSONResponse:
        return problem(422, "Invalid input", str(error), error.fields)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, error: RequestValidationError) -> JSONResponse:
        fields = {
            ".".join(str(part) for part in item["loc"] if part != "body"): shape_words(item)
            for item in error.errors()
        }
        return problem(422, "Invalid input", WRONG_SHAPE, fields)

    @app.exception_handler(HTTPException)
    async def _http(_: Request, error: HTTPException) -> JSONResponse:
        return problem(error.status_code, str(error.detail), headers=error.headers)
