"""integration: carrier circuit IDs, external systems, and what tools see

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

The carriers of a circuit are the segments of its path (P-347): one carrier may have
several on a circuit, each with the `side` it is at, so the constraint that named a
carrier once on a circuit goes; the `carrier_role` list gains `transit`, unless a site
entered it already.

An external system says how far hirdir works with it (P-341, P-349): each that has a
registration is `registered` and shows on items and device groups, and the rest are
`general`; a `cloud_service` and an `sdn_controller` identify the hardware and the others
the node (P-332); and each is given the short name that a bundle knows it by, worked out
from its name, with a number after it where that is taken. Its other new columns are blank.
The registrations have an index of the ID that each system knows its records by.

The rest is new and blank: the IDs of records in linked systems, the interface a circuit
lands on (P-330), the enterprise number of a vendor, the other PIDs and the identifiers of
a model (P-337), the time zone of a site (P-339), what a tool sees of the hardware of an
item and of the members of a stack (P-336), the item a stack was made of, and how many
rows of an import found no record (P-334).

The downgrade gives every column, and every import that waits, its old name again. It
loses what is new; of a carrier with several segments on one circuit, all but the first;
and every segment of a circuit's primary carrier, which the release before names on the
circuit alone.
"""

import re
import uuid
from datetime import UTC, datetime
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


# The kinds of external system that know the hardware, and not the node that it is.
KNOW_HARDWARE = ("cloud_service", "sdn_controller")
SHORT_NAME = 40


def _bookkeeping() -> list[sa.Column[Any]]:
    return [
        sa.Column("created_at", sa.DateTime, nullable=False),
        sa.Column("updated_at", sa.DateTime, nullable=False),
        sa.Column("created_by", sa.String(36)),
        sa.Column("updated_by", sa.String(36)),
        sa.Column("row_version", sa.Integer, nullable=False),
    ]


def _list_column(name: str) -> sa.Column[Any]:
    return sa.Column(name, sa.JSON, nullable=False, server_default="[]")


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


def _segments() -> None:
    """Let a carrier have several segments on one circuit, each with its side."""
    with op.batch_alter_table("circuit_carriers") as segments:
        segments.drop_constraint("circuit_carriers_once", type_="unique")
        segments.add_column(sa.Column("side", sa.String(1)))
    choices = sa.table(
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
    bind = op.get_bind()
    mine = choices.c.list == "carrier_role"
    if bind.scalar(sa.select(choices.c.hid).where(mine, choices.c.value_key == "transit")):
        return
    now = datetime.now(UTC).replace(tzinfo=None)
    # After last_mile, at 30, and before other, at 40, as the list was loaded.
    op.bulk_insert(
        choices,
        [
            {
                "hid": str(uuid.uuid7()),
                "list": "carrier_role",
                "value": "transit",
                "value_key": "transit",
                "label": "Transit provider",
                "sort": 35,
                "active": True,
                "created_at": now,
                "updated_at": now,
                "row_version": 1,
            }
        ],
    )


def _short_names(names: list[tuple[str, str]]) -> dict[str, str]:
    """Return a short name for each system, by its HID, from the HID and name of each."""
    given: dict[str, str] = {}
    for hid, name in names:
        short = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")[:SHORT_NAME].strip("-")
        if len(short) < 2 or not short[0].isalpha():
            short = f"system-{short}".strip("-")[:SHORT_NAME].strip("-")
        one, number = short, 2
        while one in given.values():
            tail = f"-{number}"
            one, number = short[: SHORT_NAME - len(tail)] + tail, number + 1
        given[hid] = one
    return given


def _systems() -> None:
    """Say how far hirdir works with each external system, and make their records' IDs."""
    with op.batch_alter_table("external_systems") as systems:
        systems.add_column(sa.Column("short_name", sa.String(40)))
        systems.add_column(
            sa.Column("integration", sa.String(12), nullable=False, server_default="general")
        )
        systems.add_column(
            sa.Column("identifies", sa.String(10), nullable=False, server_default="node")
        )
        systems.add_column(_list_column("shows_on"))
        systems.add_column(sa.Column("vendor_hid", sa.String(36)))
        systems.add_column(sa.Column("link_template", sa.String(2000)))
        systems.create_unique_constraint("external_systems_short_name", ["short_name"])
        systems.create_foreign_key(
            "fk_external_systems_vendor_hid", "vendors", ["vendor_hid"], ["hid"]
        )
        systems.create_index("ix_external_systems_vendor_hid", ["vendor_hid"])
    held = sa.table(
        "external_systems",
        sa.column("hid", sa.String),
        sa.column("name", sa.String),
        sa.column("kind", sa.String),
        sa.column("short_name", sa.String),
        sa.column("integration", sa.String),
        sa.column("identifies", sa.String),
        sa.column("shows_on", sa.JSON),
    )
    registrations = sa.table("registrations", sa.column("system_hid", sa.String))
    bind = op.get_bind()
    bind.execute(held.update().where(held.c.kind.in_(KNOW_HARDWARE)).values(identifies="hardware"))
    bind.execute(
        held.update()
        .where(held.c.hid.in_(sa.select(registrations.c.system_hid)))
        .values(integration="registered", shows_on=["items", "device_groups"])
    )
    names = [(row.hid, row.name) for row in bind.execute(sa.select(held).order_by(held.c.hid))]
    for hid, short in _short_names(names).items():
        bind.execute(held.update().where(held.c.hid == hid).values(short_name=short))
    op.create_table(
        "external_ids",
        sa.Column("hid", sa.String(36), primary_key=True),
        sa.Column(
            "system_hid", sa.String(36), sa.ForeignKey("external_systems.hid"), nullable=False
        ),
        sa.Column("record_type", sa.String(40), nullable=False),
        sa.Column("record_hid", sa.String(36), nullable=False),
        sa.Column("external_id", sa.String(200), nullable=False),
        *_bookkeeping(),
        sa.UniqueConstraint("system_hid", "record_type", "record_hid", name="external_ids_record"),
        sa.UniqueConstraint("system_hid", "record_type", "external_id", name="external_ids_id"),
    )
    op.create_index("external_ids_of_record", "external_ids", ["record_type", "record_hid"])
    op.create_index("registrations_external_id", "registrations", ["system_hid", "external_id"])


def _recognized() -> None:
    """The columns by which a port, a model and a site's time are told."""
    with op.batch_alter_table("circuit_devices") as devices:
        devices.add_column(sa.Column("interface", sa.String(100)))
        devices.add_column(sa.Column("interface_key", sa.String(120)))
    with op.batch_alter_table("vendors") as vendors:
        vendors.add_column(sa.Column("enterprise_number", sa.Integer))
        vendors.create_unique_constraint("vendors_enterprise_number", ["enterprise_number"])
    with op.batch_alter_table("catalog_entries") as entries:
        entries.add_column(_list_column("pid_aliases"))
        entries.add_column(_list_column("sys_object_ids"))
    with op.batch_alter_table("sites") as sites:
        sites.add_column(sa.Column("time_zone", sa.String(64)))


OBSERVED = (
    ("observed_vendor", 200),
    ("observed_pid", 100),
    ("observed_pid_key", 100),
    ("observed_serial_number", 100),
    ("observed_serial_key", 100),
)


def _what_is_seen() -> None:
    """What a tool sees of the hardware, the item a stack was made of, and the rows of a
    file that found nothing."""
    with op.batch_alter_table("items") as items:
        for name, length in OBSERVED:
            items.add_column(sa.Column(name, sa.String(length)))
        items.add_column(sa.Column("hardware_observed_at", sa.DateTime))
    with op.batch_alter_table("device_groups") as groups:
        groups.add_column(sa.Column("members_observed_at", sa.DateTime))
        groups.add_column(sa.Column("made_of_item_hid", sa.String(36)))
        groups.create_foreign_key(
            "fk_device_groups_made_of_item_hid", "items", ["made_of_item_hid"], ["hid"]
        )
        groups.create_index("ix_device_groups_made_of_item_hid", ["made_of_item_hid"])
    op.create_table(
        "observed_members",
        sa.Column("group_hid", sa.String(36), sa.ForeignKey("device_groups.hid"), primary_key=True),
        sa.Column("position", sa.Integer, primary_key=True, autoincrement=False),
        sa.Column("serial_number", sa.String(100)),
        sa.Column("serial_key", sa.String(100)),
        sa.Column("vendor", sa.String(200)),
        sa.Column("pid", sa.String(100)),
        sa.Column("pid_key", sa.String(100)),
        sa.Column("role", sa.String(20)),
    )
    with op.batch_alter_table("import_jobs") as jobs:
        jobs.add_column(sa.Column("unmatched", sa.Integer, nullable=False, server_default="0"))


def upgrade() -> None:
    _carrier_circuit_ids()
    _waiting_imports()
    _segments()
    _systems()
    _recognized()
    _what_is_seen()


def downgrade() -> None:
    with op.batch_alter_table("import_jobs") as jobs:
        jobs.drop_column("unmatched")
    op.drop_table("observed_members")
    with op.batch_alter_table("device_groups") as groups:
        groups.drop_index("ix_device_groups_made_of_item_hid")
        groups.drop_constraint("fk_device_groups_made_of_item_hid", type_="foreignkey")
        groups.drop_column("made_of_item_hid")
        groups.drop_column("members_observed_at")
    with op.batch_alter_table("items") as items:
        for name in ("hardware_observed_at", *(name for name, _ in OBSERVED)):
            items.drop_column(name)
    with op.batch_alter_table("sites") as sites:
        sites.drop_column("time_zone")
    with op.batch_alter_table("catalog_entries") as entries:
        entries.drop_column("sys_object_ids")
        entries.drop_column("pid_aliases")
    with op.batch_alter_table("vendors") as vendors:
        vendors.drop_constraint("vendors_enterprise_number", type_="unique")
        vendors.drop_column("enterprise_number")
    with op.batch_alter_table("circuit_devices") as devices:
        devices.drop_column("interface_key")
        devices.drop_column("interface")
    op.drop_index("registrations_external_id", "registrations")
    op.drop_table("external_ids")
    with op.batch_alter_table("external_systems") as systems:
        systems.drop_index("ix_external_systems_vendor_hid")
        systems.drop_constraint("fk_external_systems_vendor_hid", type_="foreignkey")
        systems.drop_constraint("external_systems_short_name", type_="unique")
        for name in (
            "link_template",
            "vendor_hid",
            "shows_on",
            "identifies",
            "integration",
            "short_name",
        ):
            systems.drop_column(name)
    _one_segment_each()
    _waiting_imports(back=True)
    _carrier_circuit_ids(back=True)


def _one_segment_each() -> None:
    """Keep the first segment of each carrier on a circuit, and none of its primary
    carrier, which the release before names once, on the circuit itself. A choice
    `transit` stays, since a segment may have it."""
    segments = sa.table(
        "circuit_carriers",
        sa.column("hid", sa.String),
        sa.column("circuit_hid", sa.String),
        sa.column("vendor_hid", sa.String),
        sa.column("priority", sa.Integer),
    )
    circuits = sa.table(
        "circuits", sa.column("hid", sa.String), sa.column("carrier_hid", sa.String)
    )
    bind = op.get_bind()
    # The primary carrier of each circuit counts as named already.
    seen = {(hid, carrier) for hid, carrier in bind.execute(sa.select(circuits)).all()}
    for row in bind.execute(
        sa.select(segments).order_by(segments.c.circuit_hid, segments.c.priority, segments.c.hid)
    ).all():
        one = (row.circuit_hid, row.vendor_hid)
        if one in seen:
            bind.execute(segments.delete().where(segments.c.hid == row.hid))
        seen.add(one)
    with op.batch_alter_table("circuit_carriers") as carriers:
        carriers.drop_column("side")
        carriers.create_unique_constraint("circuit_carriers_once", ["circuit_hid", "vendor_hid"])
