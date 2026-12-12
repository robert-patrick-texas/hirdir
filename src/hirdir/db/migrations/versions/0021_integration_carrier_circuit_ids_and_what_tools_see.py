"""the ID a carrier gives a circuit

Revision: 0021
Revises: 0020

The ID a carrier gives a circuit is `carrier_circuit_id` wherever it is held (P-340):
`circuits.carrier_circuit_number` and `circuit_carriers.circuit_number` are renamed so,
and the key of each, `carrier_number_key` and `circuit_number_key`, is renamed
`carrier_circuit_id_key`, its index with it. The two unique constraints keep their names
and hold the renamed keys. No ID and no key changes, and no event is written.

An import of circuits or of the carriers of circuits that waits at the upgrade, to be
previewed, to be applied or to be resumed, has the columns of its rows renamed the same
way, in what each row holds, changes and was refused for, so that it goes on as it was
asked for. One that was applied or that failed keeps what it showed then. The audit
trail keeps the old names in the events of before, as it does every name a release has
renamed.

The downgrade gives every column, and every import that waits, its old name again.
"""

from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None

CARRIER_ID = "carrier_circuit_id"
# What each table, which is also the entity of its file, called the ID and its key.
OLD = {
    "circuits": ("carrier_circuit_number", "carrier_number_key"),
    "circuit_carriers": ("circuit_number", "circuit_number_key"),
}
# The imports that are still to be previewed, applied or resumed.
WAITING = ("previewing", "previewed", "queued", "applying", "stopped")


def _renamed(table: str, names: tuple[str, str], new_names: tuple[str, str]) -> None:
    """Rename the ID and its key in one table, and make the index of the key again."""
    key, new_key = names[1], new_names[1]
    with op.batch_alter_table(table) as columns:
        columns.drop_index(f"ix_{table}_{key}")
        for name, new in zip(names, new_names, strict=True):
            columns.alter_column(name, new_column_name=new, existing_type=sa.String(100))
    # After the batch: within it, the table has no column of the new name yet.
    op.create_index(f"ix_{table}_{new_key}", table, [new_key])


def _carrier_circuit_ids(back: bool = False) -> None:
    """Rename the ID a carrier gives a circuit in both tables, or name it as it was."""
    new = (CARRIER_ID, f"{CARRIER_ID}_key")
    for table, old in OLD.items():
        if back:
            _renamed(table, new, old)
        else:
            _renamed(table, old, new)


def _waiting_imports(back: bool = False) -> None:
    """Rename the column in the rows of the imports that wait, or name it as it was."""
    bind = op.get_bind()
    jobs = sa.table(
        "import_jobs",
        sa.column("hid", sa.String),
        sa.column("entity", sa.String),
        sa.column("status", sa.String),
    )
    # Each entry of these names its field; what the row holds is keyed by it.
    entries = ("changes", "reasons", "applied_reasons")
    rows = sa.table(
        "import_rows",
        sa.column("job_hid", sa.String),
        sa.column("row", sa.Integer),
        *(sa.column(name, sa.JSON) for name in ("values", *entries)),
    )
    for entity, (old, _) in OLD.items():
        new = {CARRIER_ID: old} if back else {old: CARRIER_ID}
        found = bind.execute(
            sa.select(rows)
            .join(jobs, jobs.c.hid == rows.c.job_hid)
            .where(jobs.c.entity == entity, jobs.c.status.in_(WAITING))
        ).all()
        for row in found:
            held = row._mapping
            now: dict[str, Any] = {
                "values": {new.get(name, name): value for name, value in held["values"].items()},
                **{
                    part: [
                        {**one, "field": new.get(one["field"], one["field"])} for one in held[part]
                    ]
                    for part in entries
                },
            }
            bind.execute(
                rows.update()
                .where(rows.c.job_hid == held["job_hid"], rows.c.row == held["row"])
                .values(**now)
            )


def upgrade() -> None:
    _carrier_circuit_ids()
    _waiting_imports()


def downgrade() -> None:
    _waiting_imports(back=True)
    _carrier_circuit_ids(back=True)
