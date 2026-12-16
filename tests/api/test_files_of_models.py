"""A file of models holds the aliases and the SNMP identifiers of every model, read once,
and keeps them in step with its own rows (P-361): each row is answered as if every model
were looked through for it."""

import random
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from hirdir import ids
from hirdir.auth.roles import Role
from hirdir.db.models import CatalogEntry, Vendor
from hirdir.domain import audit, catalog, held, hosting, tags
from hirdir.domain.audit import AuditContext
from hirdir.domain.errors import Conflict
from hirdir.io import entities, imports
from hirdir.io.files import Row
from tests.api.inventory import Maker
from tests.api.test_files import Files, changes, counts
from tests.api.test_read_once import AMONG_ALIASES, sent

# The number kept for examples in documents (RFC 5612).
BENEATH = "1.3.6.1.4.1.32473"
MAKER = "Example Networks"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def maker(make: Maker) -> dict[str, Any]:
    return make.vendor(MAKER)


@pytest.fixture
def worked(files: Files) -> Callable[..., list[dict[str, Any]]]:
    """Preview a file of models, and return its rows. Each is given as its PID, its aliases
    and what is named `beside` them, of the one vendor; or whole, from its HID or the comma
    after none."""

    def work(*rows: str, beside: str = "") -> list[dict[str, Any]]:
        header = ",".join(filter(None, ["hid,vendor,pid,pid_aliases", beside]))
        lines = [
            row if row.startswith(",") or ids.is_hid(row.split(",")[0]) else f",{MAKER},{row}"
            for row in rows
        ]
        return files.preview("catalog_entries", "\n".join([header, *lines, ""]))["rows"]

    return work


def said(row: dict[str, Any]) -> str:
    """What a row is refused for, or its outcome."""
    return " ".join(reason["message"] for reason in row["reasons"]) or row["outcome"]


def taken(alias: str, by: str) -> str:
    return f"{alias} is an alias of {MAKER} {by}: to use it here, take it off that model first"


# --- an alias that an earlier row of the file gives or takes ---------------------------


def test_an_alias_that_an_earlier_row_gave_is_taken_and_case_and_space_do_not_count(
    worked: Callable[..., list[dict[str, Any]]], maker: dict[str, Any]
) -> None:
    rows = worked("SW-1, Sw-1-A ", "SW-2,SW-1-a", "sw-1-A ,", "SW-3,SW-3-A;SW-1-A")
    assert [said(row) for row in rows] == [
        "create",
        taken("SW-1-a", "SW-1"),
        # Named by an alias that the file gave, the model is the first row's.
        "row 1 of the file names the same record",
        taken("SW-1-A", "SW-1"),
    ]


def test_an_alias_moves_within_a_file_once_it_is_taken_off_its_model(
    make: Maker, maker: dict[str, Any], worked: Callable[..., list[dict[str, Any]]]
) -> None:
    make.entry(maker, "SW-1", pid_aliases=["SW-X"])
    make.entry(maker, "SW-2")
    rows = worked("SW-1,!clear", "SW-2,sw-x", "SW-3,SW-X")
    assert [said(row) for row in rows] == ["update", "update", taken("SW-X", "SW-2")]
    rows = worked("SW-2,SW-X", "SW-1,!clear", "SW-3,SW-X")
    assert [said(row) for row in rows] == [taken("SW-X", "SW-1"), "update", "create"]
    # What was an alias of the first is the PID of a model of its own.
    rows = worked("SW-1,!clear", "SW-X,")
    assert [said(row) for row in rows] == ["update", "create"]


def test_a_pid_that_an_earlier_row_changed_is_free_for_another_model(
    make: Maker, maker: dict[str, Any], worked: Callable[..., list[dict[str, Any]]]
) -> None:
    entry = make.entry(maker, "SW-1", pid_aliases=["SW-X", "SW-Y"])
    # It takes one of its own aliases as its PID, which is an alias no more.
    rows = worked(f"{entry['hid']},{MAKER},SW-X,SW-1;SW-Z", "SW-2,SW-Y", "SW-3,SW-Z", "SW-1,")
    assert changes(rows[0])["pid_aliases"] == (["SW-X", "SW-Y"], ["SW-1", "SW-Z"])
    assert [said(row) for row in rows] == [
        "update",
        "create",
        taken("SW-Z", "SW-X"),
        "row 1 of the file names the same record",
    ]
    rows = worked(f"{entry['hid']},{MAKER},SW-9,!clear", "SW-2,SW-X", "SW-3,SW-1", "SW-4,SW-9")
    assert [said(row) for row in rows[:3]] == ["update", "create", "create"]
    assert said(rows[3]).startswith("SW-9 is the PID of Example Networks SW-9")


def test_an_alias_of_a_row_that_was_refused_after_it_was_written_is_free(
    make: Maker, maker: dict[str, Any], worked: Callable[..., list[dict[str, Any]]]
) -> None:
    make.entry(maker, "SW-0", pid_aliases=["SW-Y"])
    make.tag("known")
    # No tag `unknown` is found once the model is written, and its savepoint is undone.
    rows = worked("SW-1,SW-X,unknown", "SW-2,SW-X,known", "SW-3,SW-X,", "SW-4,SW-Y,", beside="tags")
    assert [said(row) for row in rows] == [
        "there is no tag unknown",
        "create",
        taken("SW-X", "SW-2"),
        taken("SW-Y", "SW-0"),
    ]


def test_a_model_made_for_a_reference_or_given_an_alias_is_found_by_a_later_row(
    worked: Callable[..., list[dict[str, Any]]], maker: dict[str, Any]
) -> None:
    rows = worked(
        "SW-1,,GEN-9",
        "SW-2,,gen-9",
        "SW-3,GEN-9,",
        "SW-4,,SW-5-a",
        "SW-5,SW-5-A,",
        "SW-6,SW-5-A,",
        beside="successor_pid",
    )
    # The rows that give a successor its alias are worked first, whatever their place.
    assert [said(row) for row in rows] == [*["create"] * 5, taken("SW-5-A", "SW-5")]
    assert [changes(row).get("successor_pid") for row in rows[:5]] == [
        (None, "SW-3"),
        (None, "SW-3"),
        None,
        (None, "SW-5"),
        None,
    ]
    assert not any(row["notes"] for row in rows)
    # No row describes the successor: the first that names it makes it, once.
    rows = worked("SW-1,,GEN-9", "SW-2,,gen-9", "SW-3,GEN-8,SW-1", beside="successor_pid")
    assert [row["notes"] for row in rows] == [
        [f"creates the catalog entry {MAKER} GEN-9, to be reviewed"],
        [],
        [],
    ]


def test_two_vendors_may_have_one_alias_and_two_models_of_one_may_not(
    make: Maker, maker: dict[str, Any], worked: Callable[..., list[dict[str, Any]]]
) -> None:
    make.vendor("Example Optics")
    rows = worked(
        "SW-1,SW-X", ",Example Optics,OPT-1,SW-X", ",Example Optics,OPT-2,SW-X", "SW-2,SW-X"
    )
    assert [said(row) for row in rows] == [
        "create",
        "create",
        "SW-X is an alias of Example Optics OPT-1: to use it here, take it off that model first",
        taken("SW-X", "SW-1"),
    ]


def test_an_snmp_identifier_that_an_earlier_row_gave_or_took_is_kept_in_step(
    make: Maker, maker: dict[str, Any], worked: Callable[..., list[dict[str, Any]]]
) -> None:
    make.entry(maker, "SW-1", sys_object_ids=[f"{BENEATH}.1"])
    rows = worked(
        "SW-1,,!clear",
        f"SW-2,,{BENEATH}.1",
        f"SW-3,,{BENEATH}.1",
        f",Example Optics,OPT-1,,.{BENEATH}.1",
        beside="sys_object_ids",
    )
    refused = (
        f"{MAKER} SW-2 has {BENEATH}.1. One that several models answer belongs on none of them"
    )
    assert [said(row) for row in rows] == ["update", "create", refused, refused]


# --- an apply --------------------------------------------------------------------------


def test_an_apply_sees_what_another_request_gave_a_model_between_two_batches(
    make: Maker,
    files: Files,
    maker: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    other = make.entry(maker, "OLD-1", pid_aliases=["OLD-X"])
    monkeypatch.setattr(imports, "BATCH_ROWS", 3)
    text = "vendor,pid,pid_aliases\n" + "".join(
        f"{MAKER},SW-{number},SW-{number}-A\n" for number in range(1, 8)
    )
    preview = files.preview("catalog_entries", text)
    assert counts(preview["job"]) == (7, 0, 0, 0)
    original, batches = imports._apply_batch, []

    def and_then(*given: Any) -> Any:
        done = original(*given)
        batches.append(len(done))
        if len(batches) == 1:
            make.patch(
                f"/catalog-entries/{other['hid']}", {"row_version": 1, "pid_aliases": ["SW-5-a"]}
            )
        return done

    monkeypatch.setattr(imports, "_apply_batch", and_then)
    job = files.apply(preview)
    assert (batches, job["applied"], job["stale"]) == ([3, 3, 1], 6, 1)
    rows = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert [row["applied_outcome"] for row in rows] == [*["create"] * 4, "stale", *["create"] * 2]


def test_a_row_that_an_apply_undoes_once_it_is_written_leaves_the_aliases_as_they_were(
    make: Maker, files: Files, maker: dict[str, Any]
) -> None:
    make.entry(maker, "SW-1", pid_aliases=["SW-X"])
    preview = files.preview(
        "catalog_entries",
        f"vendor,pid,pid_aliases,successor_pid\n{MAKER},SW-1,SW-Z,GEN-9\n{MAKER},SW-2,SW-X,\n",
    )
    assert counts(preview["job"]) == (1, 1, 0, 0)
    # The first row was to make the successor, which is there by now: what it wrote is not
    # what was previewed, and is undone. The alias it took off its model is there again.
    make.entry(maker, "GEN-9")
    job = files.apply(preview)
    rows = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert [row["applied_outcome"] for row in rows] == ["stale", "stale"]
    assert "would no longer do what was previewed" in rows[0]["applied_reasons"][0]["message"]
    assert rows[1]["applied_reasons"][0]["message"] == (
        f"SW-X is an alias of {MAKER} SW-1: preview it again"
    )
    assert {one["pid"]: one["pid_aliases"] for one in make.get("/catalog-entries")["items"]} == {
        "GEN-9": [],
        "SW-1": ["SW-X"],
    }


@pytest.mark.parametrize("mode", ["upsert", "create"])
def test_a_row_that_would_make_a_model_names_the_model_its_pid_finds_since(
    make: Maker, files: Files, maker: dict[str, Any], mode: str
) -> None:
    """P-365 (2): in the words that refuse a new model of that PID, in either mode."""
    preview = files.preview(
        "catalog_entries", f"vendor,pid\n{MAKER},SW-9\n{MAKER},SW-1-A\n", mode=mode
    )
    assert counts(preview["job"]) == (2, 0, 0, 0)
    make.entry(maker, "SW-9")
    make.entry(maker, "SW-1", pid_aliases=["SW-1-A"])
    job = files.apply(preview)
    rows = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert [[why["message"] for why in row["applied_reasons"]] for row in rows] == [
        ["this vendor already has the PID SW-9: preview it again"],
        [f"SW-1-A is an alias of {MAKER} SW-1: preview it again"],
    ]


def test_the_spellings_of_a_row_undone_once_it_is_written_whole_are_not_believed(
    make: Maker, maker: dict[str, Any], db: Session
) -> None:
    first = make.entry(maker, "SW-1", pid_aliases=["SW-X"], sys_object_ids=[f"{BENEATH}.1"])
    which = entities.CatalogEntries()
    new = {"vendor_hid": maker["hid"], "pid": "SW-2"}

    def named(text: str) -> list[str]:
        return [one.pid for one in catalog.models_named(db, text)]

    with held.holding(db, which.holds_not):
        for spellings in (
            {"pid_aliases": [], "sys_object_ids": []},
            {"pid_aliases": ["SW-Z"], "sys_object_ids": [f"{BENEATH}.9"]},
        ):
            savepoint = db.begin_nested()
            catalog.update_entry(db, audit.SYSTEM, first["hid"], 1, dict(spellings))
            catalog.create_entry(
                db,
                audit.SYSTEM,
                {**new, "pid_aliases": ["SW-x"], "sys_object_ids": [f"{BENEATH}.1"]},
            )
            assert named("sw-x") == ["SW-2"]
            savepoint.rollback()
            # What was taken is given back, and what was given is free.
            assert (named("SW-X"), named("SW-Z"), named("SW-2")) == (["SW-1"], [], [])
            for field, value in (("pid_aliases", "SW-X"), ("sys_object_ids", f"{BENEATH}.1")):
                with pytest.raises(Conflict) as refused:
                    catalog.create_entry(db, audit.SYSTEM, {**new, field: [value]})
                assert f"{MAKER} SW-1" in refused.value.fields[field]
        given = {"pid_aliases": ["sw-z"], "sys_object_ids": [f"{BENEATH}.9"]}
        assert catalog.create_entry(db, audit.SYSTEM, {**new, **given}).pid_aliases == ["sw-z"]


# --- what is held, and what is not -------------------------------------------------------


def test_a_file_of_models_reads_the_lists_of_the_others_once(
    make: Maker, maker: dict[str, Any], db: Session
) -> None:
    make.entry(maker, "SW-0", pid_aliases=["SW-0-A"], sys_object_ids=[f"{BENEATH}.1"])
    rows = [
        Row(
            {
                "vendor": MAKER,
                "pid": f"SW-{number}",
                "pid_aliases": [f"SW-{number}-A", f"SW-{number}-B"],
                "sys_object_ids": [f"{BENEATH}.1.{number}"],
                "type": "switch",
            }
        )
        for number in range(1, 21)
    ]
    # New, and then as they are: a file that changes nothing.
    for outcome in ("create", "unchanged"):
        with sent(db) as statements:
            results = work(db, entities.CatalogEntries(), rows)
        assert {result.outcome for result in results} == {outcome}
        read = [sql for sql, _ in statements]
        assert sum(AMONG_ALIASES in sql for sql in read) == 1
        assert sum("json_each(catalog_entries.sys_object_ids)" in sql for sql in read) == 1
        # What a row gives is looked for by the index of the PIDs alone.
        assert not any("pid_key IN" in sql and " OR " in sql for sql in read)
        # And what no row changes once: the settings, the choice and the vendor.
        assert sum("FROM settings" in sql for sql in read) <= 1
        assert sum("FROM choices" in sql for sql in read) <= 1
        assert sum("FROM vendors" in sql and "name_key = ?" in sql for sql in read) == 1


def test_the_kind_of_a_model_is_not_held_for_a_file_that_may_change_it(
    make: Maker, maker: dict[str, Any], db: Session
) -> None:
    entry = make.entry(maker, "SW-1")
    which = entities.CatalogEntries()
    kinds = []
    with held.holding(db, which.holds_not):
        for kind in ("virtual_machine", "hardware"):
            given = {"kind": kind}
            version = catalog.get_entry(db, entry["hid"]).row_version
            catalog.update_entry(db, audit.SYSTEM, entry["hid"], version, given)
            kinds.append(hosting.kinds_of(db, {entry["hid"]})[entry["hid"]])
    assert kinds == ["virtual_machine", "hardware"]


# --- against every model looked through for each row -------------------------------------


class LookedThrough(entities.CatalogEntries):
    """The same file, with nothing held: what its answers are to be."""

    holds = False


def work(
    db: Session, which: entities.Entity, rows: list[Row], mode: str = "upsert"
) -> list[imports.Result]:
    context = AuditContext(actor_hid=None, via="import")
    return imports._work(db, context, Role.INVENTORY, which, mode, rows)


SPELLINGS = tuple(f"SW-{number}" for number in range(1, 10))
IDENTIFIERS = (*(f"{BENEATH}.{number}" for number in range(1, 6)), f".{BENEATH}.1", "1.3.6.2")


def random_rows(dice: random.Random, known: list[str], count: int = 24) -> list[Row]:
    """Rows of a file of models that get in each other's way: few spellings, given in any
    case, of few vendors, some for models that are there by the HIDs `known`, and some that
    are refused, before they are written and after."""

    def spelled() -> str:
        text = dice.choice(SPELLINGS)
        return dice.choice((text, text, text.lower(), f" {text} ", text.title()))

    def row() -> Row:
        values: dict[str, Any] = {
            "vendor": dice.choice((MAKER, MAKER, "example networks ", "EXN", "Example Optics")),
            "pid": spelled(),
        }
        if known and dice.random() < 0.35:
            values["hid"] = dice.choice(known)
            for name in ("vendor", "pid"):
                if dice.random() < 0.5:
                    del values[name]
        beside: dict[str, Callable[[], Any]] = {
            "pid_aliases": lambda: [spelled() for _ in range(dice.randint(1, 3))],
            "sys_object_ids": lambda: [dice.choice(IDENTIFIERS) for _ in range(dice.randint(1, 2))],
            "successor_pid": spelled,
            "successor_vendor": lambda: dice.choice(("exn", "Example Optics", "Example Cables")),
            "type": lambda: dice.choice(("switch", "Switch", "router", "no such type")),
            "kind": lambda: dice.choice(("hardware", "virtual_machine", "no such kind")),
            "description": lambda: dice.choice("ab"),
            "tags": lambda: [dice.choice(("known", "Known", "unknown"))],
        }
        for (name, give), often in zip(
            beside.items(), (0.6, 0.35, 0.25, 0.1, 0.2, 0.1, 0.3, 0.3), strict=True
        ):
            if dice.random() < often:
                values[name] = None if dice.random() < 0.2 else give()
        return Row(values)

    return [row() for _ in range(count)]


def models(db: Session) -> list[tuple[Any, ...]]:
    """What the catalog holds, but the HIDs."""
    pids = dict(db.execute(select(CatalogEntry.hid, CatalogEntry.pid)).all())
    found = db.execute(
        select(CatalogEntry, Vendor.name).join(Vendor, Vendor.hid == CatalogEntry.vendor_hid)
    )
    return sorted(
        (vendor, one.pid, one.pid_aliases, one.sys_object_ids, one.kind, one.type or "",
         one.description or "", one.review_status, one.row_version,
         pids.get(one.successor_hid, ""))
        for one, vendor in found
    )  # fmt: skip


@pytest.mark.parametrize("seed", range(12))
def test_random_files_of_models_are_answered_as_if_nothing_were_held(
    db: Session, seed: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    dice = random.Random(seed)  # noqa: S311
    # What is held is let go of within the file as well, at one place or another.
    monkeypatch.setattr(imports, "LET_GO_EVERY", dice.choice((5, 11, 500)))
    catalog.create_vendor(db, audit.SYSTEM, {"name": MAKER, "aliases": ["EXN"]})
    tags.create_tag(db, audit.SYSTEM, {"label": "known"})
    work(db, LookedThrough(), random_rows(dice, []))
    db.commit()
    for _ in range(4):
        known = list(db.scalars(select(CatalogEntry.hid).order_by(CatalogEntry.hid)))
        rows, mode = random_rows(dice, known), dice.choice(("upsert", "upsert", "create"))
        answers = []
        for which in (LookedThrough(), entities.CatalogEntries()):
            savepoint = db.begin_nested()
            results = work(db, which, rows, mode)
            answers.append(
                (
                    [
                        (one.outcome, one.key, one.changes, one.reasons, one.notes)
                        for one in results
                    ],
                    models(db),
                )
            )
            savepoint.rollback()
            db.expire_all()
        assert answers[0] == answers[1]
        work(db, LookedThrough(), rows, mode)
        db.commit()
