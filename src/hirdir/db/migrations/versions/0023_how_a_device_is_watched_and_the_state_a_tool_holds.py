"""how a device is watched, and the state that people set in a tool

Revision: 0023
Revises: 0022

An item says how a tool is to watch it while it is expected online, `items.watch`: `full`,
or `ping`, by ping only (P-389). It is never blank, and every item that is there is given
`full`, which is how each was watched before.

A registration holds the state that people set in its system, as the system's last report
gave it, `registrations.own_admin_state`. It is blank until a report gives one.

Each column comes after the others of its table. An import of items that waits at the
upgrade, to be applied or to be resumed, is applied only where each row does what its
preview said. A row that makes an item now gives it `full`, so each such row says it, in
the place of the column, and is applied as it was previewed. What was applied keeps what it
showed. No other row is changed and no event is written.

The downgrade drops the two columns, and takes the field out of the rows that wait.
"""

import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None

# The imports that are still to be applied, or to be resumed.
WAITING = ("previewed", "queued", "applying", "stopped")
# The columns of a file of items that come before `watch`: what a row changes is in their
# order.
BEFORE_WATCH = (
    "vendor",
    "pid",
    "serial_number",
    "asset_tag",
    "name",
    "hostname",
    "fqdn",
    "mac_address",
    "parent",
    "position",
    "host",
    "host_group",
    "observed_host",
    "host_observed_at",
    "description",
    "comments",
    "quantity",
    "lifecycle_state",
    "disposition",
    "expected_online",
)


def _waiting_imports(back: bool = False) -> None:
    """Have each row that waits to make an item say that it is given `full`, or no more."""
    bind = op.get_bind()
    jobs = sa.table(
        "import_jobs",
        sa.column("hid", sa.String),
        sa.column("entity", sa.String),
        sa.column("status", sa.String),
    )
    rows = sa.table(
        "import_rows",
        sa.column("job_hid", sa.String),
        sa.column("row", sa.Integer),
        sa.column("outcome", sa.String),
        sa.column("applied_outcome", sa.String),
        sa.column("changes", sa.JSON),
    )
    found = bind.execute(
        sa.select(rows.c.job_hid, rows.c.row, rows.c.changes)
        .join(jobs, jobs.c.hid == rows.c.job_hid)
        .where(
            jobs.c.entity == "items",
            jobs.c.status.in_(WAITING),
            rows.c.outcome == "create",
            rows.c.applied_outcome.is_(None),
        )
    ).all()
    for job_hid, number, said in found:
        changes = [one for one in said if one["field"] != "watch"]
        if not back:
            place = sum(one["field"] in BEFORE_WATCH for one in changes)
            changes.insert(place, {"field": "watch", "old": None, "new": "full"})
        bind.execute(
            rows.update()
            .where(rows.c.job_hid == job_hid, rows.c.row == number)
            .values(changes=changes)
        )


def upgrade() -> None:
    with op.batch_alter_table("items") as items:
        items.add_column(sa.Column("watch", sa.String(10), nullable=False, server_default="full"))
    with op.batch_alter_table("registrations") as registrations:
        registrations.add_column(sa.Column("own_admin_state", sa.String(12)))
    _waiting_imports()


def downgrade() -> None:
    _waiting_imports(back=True)
    with op.batch_alter_table("registrations") as registrations:
        registrations.drop_column("own_admin_state")
    with op.batch_alter_table("items") as items:
        items.drop_column("watch")
