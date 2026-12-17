"""an index on the status of import jobs

Revision: 0022
Revises: 0021

The process of the background work looks for the next job once a second (`next_job`),
and a job that waits for it counts the jobs ahead of it (`ahead`). Both find the jobs by
their status, and no job is pruned, so each read went through every job kept (P-379).
`import_jobs_status` is a plain index on `import_jobs.status`, as
`import_jobs_created_at` is on `created_at`, and both reads use it. An index on the
statuses that wait alone is not made: SQLite did not use it.

No row is changed and no event is written. The downgrade drops the index.
"""

from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("import_jobs_status", "import_jobs", ["status"])


def downgrade() -> None:
    op.drop_index("import_jobs_status", table_name="import_jobs")
