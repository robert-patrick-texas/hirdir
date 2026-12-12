"""The external systems that show on a record, and the links into each (P-341, P-349).

A linked or registered system shows on the records of the kinds it names, and one that is
a vendor's on that vendor's alone: the items of its models and the groups a current member
of which is one, the circuits it carries, as the primary carrier or that of a segment, its
carrier networks and the vendor itself.

The address of a link is the system's template with the record's own values in it, each
encoded whole. A record that has no value for a placeholder has no link, never a broken
one. A system with no template links to its own address.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.orm import Session

from hirdir.db.models import (
    CatalogEntry,
    Circuit,
    CircuitGroup,
    DeviceGroup,
    DeviceGroupMember,
    ExternalId,
    ExternalSystem,
    Item,
    Registration,
    Vendor,
)
from hirdir.domain import (
    catalog,
    choices,
    circuit_groups,
    circuit_records,
    external_ids,
    geography,
    groups,
    items,
    systems,
)

# How each kind of record is found by its HID, or refused as not there.
GETTERS: dict[str, Callable[[Session, str], Any]] = {
    "item": items.get_item,
    "device_group": groups.get_group,
    "region": geography.get_region,
    "site": geography.get_site,
    "location": geography.get_location,
    "circuit": circuit_records.get_circuit,
    "circuit_group": circuit_groups.get_group,
    "vendor": catalog.get_vendor,
}
# The field of a registration that holds each kind that is registered.
HOLDER_OF = {"item": "item_hid", "device_group": "group_hid"}
# The statuses in which a registered system has the record, and so has a page of it.
HAS_IT = (systems.REGISTERED, systems.NOT_REPORTED)
CARRIER_CIRCUIT_ID = "carrier_circuit_id"
# The fields of a record that a template may take as they are.
PLAIN = (
    "hid",
    "hostname",
    "fqdn",
    "serial_number",
    "asset_tag",
    "code",
    "enterprise_circuit_id",
    CARRIER_CIRCUIT_ID,
)


@dataclass(frozen=True)
class Link:
    """An address in an external system, and what it is of where a record has several."""

    url: str
    label: str | None = None


@dataclass(frozen=True)
class Shown:
    """One external system as it shows on a record."""

    system: ExternalSystem
    links: list[Link]
    # Whether a person may enter the record's ID in it.
    takes_external_id: bool
    external_id: ExternalId | None
    registration: Registration | None
    box: systems.Box


def of_record(db: Session, record_type: str, hid: str) -> list[Shown]:
    """Return the external systems that show on a record, by name: each active one that is
    linked or registered and relates to it, and each it has a registration with."""
    record = GETTERS[record_type](db, hid)
    active = db.scalars(
        select(ExternalSystem).where(
            ExternalSystem.record_status == "active",
            ExternalSystem.integration != systems.GENERAL,
        )
    )
    related = _Related(db, record)
    showing = {
        system.hid: system
        for system in active
        if systems.shows_on(system, record_type)
        and (system.vendor_hid is None or system.vendor_hid in related.vendors)
    }
    holder = HOLDER_OF.get(record_type)
    held = systems.of_holders(db, holder, [hid])[hid] if holder else []
    registrations = {system.hid: registration for registration, system in held}
    entered = external_ids.of_record(db, record_type, hid)
    found = sorted(
        {**{system.hid: system for _, system in held}, **showing}.values(),
        key=lambda system: (system.name_key, system.hid),
    )
    boxes = systems.box_of(db, record_type, record, found)
    shown = []
    for system in found:
        registration = registrations.get(system.hid)
        if systems.is_registered_with(system, record_type):
            # Its ID there is on its registration. A link is of what the system has.
            own_id = None
            known_as = registration.external_id if registration is not None else None
            links_to = (
                system.record_status == "active"
                and registration is not None
                and registration.status in HAS_IT
            )
        else:
            own_id = entered.get(system.hid) if system.hid in showing else None
            known_as = own_id.external_id if own_id is not None else None
            links_to = system.hid in showing
        shown.append(
            Shown(
                system=system,
                links=related.links(system, known_as) if links_to else [],
                takes_external_id=system.hid in showing
                and external_ids.refusal(system, record_type) is None
                and getattr(record, "record_status", None) != "retired",
                external_id=own_id,
                registration=registration,
                box=boxes[system.hid],
            )
        )
    return shown


class _Related:
    """What the links of one record read of it and beside it, each read once."""

    def __init__(self, db: Session, record: Any) -> None:
        self.db = db
        self.record = record
        self.values = {name: getattr(record, name, None) for name in PLAIN}
        self.values["name"] = items.shown_name(record) if isinstance(record, Item) else record.name
        # A segment of the circuit's path, as its ID and what it is, by its carrier.
        self.segments: dict[str, list[tuple[str, str]]] = {}
        self.vendors = self._vendors()

    def _vendors(self) -> set[str]:
        """Return the vendors the record is of."""
        record = self.record
        if isinstance(record, Item):
            entry = self.db.get(CatalogEntry, record.catalog_entry_hid or "")
            self.values["pid"] = entry.pid if entry is not None else None
            return {entry.vendor_hid} if entry is not None else set()
        if isinstance(record, DeviceGroup):
            return set(
                self.db.scalars(
                    select(CatalogEntry.vendor_hid)
                    .join(Item, Item.catalog_entry_hid == CatalogEntry.hid)
                    .join(DeviceGroupMember, DeviceGroupMember.item_hid == Item.hid)
                    .where(
                        DeviceGroupMember.group_hid == record.hid,
                        DeviceGroupMember.left_on.is_(None),
                    )
                )
            )
        if isinstance(record, Vendor):
            return {record.hid}
        if isinstance(record, CircuitGroup):
            return {record.carrier_hid} if record.carrier_hid else set()
        if isinstance(record, Circuit):
            return self._carriers(record)
        return set()

    def _carriers(self, circuit: Circuit) -> set[str]:
        """Return the carriers of a circuit, and keep the ID of each segment."""
        segments = circuit_records.carriers_of(self.db, [circuit.hid])[circuit.hid]
        roles = {
            one.value: one.label
            for one in (choices.list_choices(self.db, "carrier_role") if segments else [])
        }
        for segment in segments:
            if segment.carrier_circuit_id:
                side = f", {segment.side.upper()} side" if segment.side else ""
                self.segments.setdefault(segment.vendor_hid, []).append(
                    (segment.carrier_circuit_id, roles.get(segment.role, segment.role) + side)
                )
        carriers = {segment.vendor_hid for segment in segments}
        return carriers | ({circuit.carrier_hid} if circuit.carrier_hid else set())

    def links(self, system: ExternalSystem, external_id: str | None) -> list[Link]:
        """Return the links of the record into a system that knows it as `external_id`."""
        template = system.link_template
        if template is None:
            return [Link(system.url)] if system.url else []
        values = {**self.values, "external_id": external_id}
        if f"{{{CARRIER_CIRCUIT_ID}}}" not in template or system.vendor_hid is None:
            return _filled(template, values)
        # A carrier's own system has the circuit under each ID that carrier gives it, the
        # circuit's and its segments' (P-349).
        links: dict[str, Link] = {}
        own = (
            [(self.values[CARRIER_CIRCUIT_ID], None)]
            if getattr(self.record, "carrier_hid", None) == system.vendor_hid
            else []
        )
        for text, label in [*own, *self.segments.get(system.vendor_hid, [])]:
            for link in _filled(template, {**values, CARRIER_CIRCUIT_ID: text}, label):
                links.setdefault(link.url, link)
        return list(links.values())


def _filled(template: str, values: dict[str, Any], label: str | None = None) -> list[Link]:
    """Return the link a template gives with the values of a record, each encoded whole, or
    none where the record has no value for one of its placeholders."""
    if not all(values.get(name) for name in systems.PLACEHOLDER.findall(template)):
        return []
    url = systems.PLACEHOLDER.sub(lambda found: quote(values[found[1]], safe=""), template)
    return [Link(url, label)]
