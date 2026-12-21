"""the platform of a model and of an item

Revision: 0024
Revises: 0023

A catalog entry has `platform`, the operating system family that the model usually runs,
and an item has `platform`, its own, where it runs another (P-393). Both are blank: every
item inherits its model's, which is blank too. Nothing is copied down.

Loads the `platform` list with seven of the names that karvi has built in, all but its
fallback `generic`, which a blank stands for. The first six are those of NetBox, Nautobot,
ntc-templates and Netmiko; `linux_shell` is karvi's `linux` reached through the shell, for
a server that refuses exec. They are written out here so that the migration does not change
with the code. No other row is changed and no event is written. An import that
waits at the upgrade is applied as it was previewed: a row gives no platform until a file
has the column.

The downgrade drops the two columns and the list.
"""

import uuid
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None

LIST = "platform"
PLATFORMS = [
    ("cisco_ios", "Cisco IOS and IOS XE"),
    ("cisco_nxos", "Cisco NX-OS"),
    ("cisco_xr", "Cisco IOS XR"),
    ("juniper_junos", "Juniper Junos"),
    ("arista_eos", "Arista EOS"),
    ("linux", "Linux"),
    ("linux_shell", "Linux, through the shell"),
]

CHOICES = sa.table(
    "choices",
    sa.column("hid", sa.String),
    sa.column("list", sa.String),
    sa.column("value", sa.String),
    sa.column("value_key", sa.String),
    sa.column("label", sa.String),
    sa.column("sort", sa.Integer),
    sa.column("active", sa.Boolean),
    sa.column("created_at", sa.DateTime),
    sa.column("updated_at", sa.DateTime),
    sa.column("row_version", sa.Integer),
)


def upgrade() -> None:
    with op.batch_alter_table("catalog_entries") as entries:
        entries.add_column(sa.Column("platform", sa.String(40)))
    with op.batch_alter_table("items") as items:
        items.add_column(sa.Column("platform", sa.String(40)))
    now = datetime.now(UTC).replace(tzinfo=None)
    op.bulk_insert(
        CHOICES,
        [
            {
                "hid": str(uuid.uuid7()),
                "list": LIST,
                "value": value,
                "value_key": value,
                "label": label,
                "sort": (place + 1) * 10,
                "active": True,
                "created_at": now,
                "updated_at": now,
                "row_version": 1,
            }
            for place, (value, label) in enumerate(PLATFORMS)
        ],
    )


def downgrade() -> None:
    op.execute(CHOICES.delete().where(CHOICES.c.list == LIST))
    with op.batch_alter_table("items") as items:
        items.drop_column("platform")
    with op.batch_alter_table("catalog_entries") as entries:
        entries.drop_column("platform")
