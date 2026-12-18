"""how a device is watched, and the state that a tool holds for it

Revision: 0023
Revises: 0022

An item says how a tool is to watch it while it is expected online, `items.watch`: `full`,
or `ping`, by ping only (P-389). It is never blank, and every item that is there is given
`full`, which is how each was watched before.

A registration holds the state that people set in its system, as the system's last report
gave it, `registrations.own_admin_state`. It is blank until a report gives one.

Each column comes after the others of its table. No other row is changed and no event is
written. The downgrade drops the two columns.
"""

import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("items") as items:
        items.add_column(sa.Column("watch", sa.String(10), nullable=False, server_default="full"))
    with op.batch_alter_table("registrations") as registrations:
        registrations.add_column(sa.Column("own_admin_state", sa.String(12)))


def downgrade() -> None:
    with op.batch_alter_table("registrations") as registrations:
        registrations.drop_column("own_admin_state")
    with op.batch_alter_table("items") as items:
        items.drop_column("watch")
