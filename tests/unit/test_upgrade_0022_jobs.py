"""The upgrade to 0022 (P-379): a plain index on the status of import jobs, which the
worker's look for the next job and the count of the jobs ahead of one read. Every job, and
every row of one, is kept as it was; no event is written; and the downgrade takes the index
away."""

from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, inspect, text

from hirdir.db import migrate
from hirdir.db.engine import make_engine
from hirdir.db.models import Base

# A job of each status that a job may be in, each with two rows.
STATUSES = ("previewing", "previewed", "queued", "applying", "applied", "failed")


@pytest.fixture
def url(tmp_path: Path) -> str:
    """The database of 0.9.25, at 0021, with its import jobs."""
    url = f"sqlite:///{tmp_path / 'hirdir.db'}"
    command.upgrade(migrate.alembic_config(url), "0021")
    with make_engine(url).begin() as connection:
        for number, status in enumerate(STATUSES, start=1):
            connection.execute(
                text(
                    "INSERT INTO import_jobs (hid, source, entity, mode, file_name, status,"
                    " row_count, created, updated, unchanged, rejected, rows_previewed,"
                    " created_at) VALUES (:hid, 'file', 'tags', 'upsert', 'tags.csv', :status,"
                    " 2, 0, 0, 2, 0, 2, :at)"
                ),
                {"hid": f"job-{number}", "status": status, "at": f"2026-12-0{number} 10:00:00"},
            )
            for row in (1, 2):
                connection.execute(
                    text(
                        'INSERT INTO import_rows (job_hid, row, outcome, key, "values",'
                        " changes, reasons, notes) VALUES (:job, :row, 'unchanged', :key,"
                        " '{\"name\": \"Core\"}', '[]', '[]', '[]')"
                    ),
                    {"job": f"job-{number}", "row": row, "key": f"core-{row}"},
                )
    return url


def _held(engine: Engine) -> list[list[tuple[Any, ...]]]:
    with engine.connect() as connection:
        return [
            [tuple(row) for row in connection.execute(text(statement))]
            for statement in (
                "SELECT * FROM import_jobs ORDER BY hid",
                "SELECT * FROM import_rows ORDER BY job_hid, row",
                "SELECT count(*) FROM audit_events",
            )
        ]


def _indexes(engine: Engine) -> dict[str, tuple[list[str | None], bool]]:
    found = inspect(engine).get_indexes("import_jobs")
    return {str(one["name"]): (list(one["column_names"]), one["unique"]) for one in found}


def test_the_upgrade_keeps_every_job_and_row_and_makes_the_index(url: str) -> None:
    engine = make_engine(url)
    before = _held(engine)
    assert len(before[0]) == len(STATUSES)
    assert len(before[1]) == 2 * len(STATUSES)

    command.upgrade(migrate.alembic_config(url), "0022")
    engine = make_engine(url)
    # Each job in the columns it had, and each row of one; and no event.
    assert _held(engine) == before
    assert before[2] == [(0,)]
    assert _indexes(engine) == {
        "import_jobs_created_at": (["created_at"], False),
        "import_jobs_status": (["status"], False),
    }
    # The models and the migrated schema agree.
    with engine.connect() as connection:
        assert compare_metadata(MigrationContext.configure(connection), Base.metadata) == []


def test_the_downgrade_drops_the_index_and_keeps_every_job(url: str) -> None:
    before = _held(make_engine(url))
    command.upgrade(migrate.alembic_config(url), "0022")
    command.downgrade(migrate.alembic_config(url), "0021")
    engine = make_engine(url)
    assert _held(engine) == before
    assert _indexes(engine) == {"import_jobs_created_at": (["created_at"], False)}
