"""The external systems that show on a record, and the links into each (P-341, P-349).

A linked or registered system shows on the records of the kinds it names, and one that is
a vendor's on that vendor's alone: the items of its models and the groups a current member
of which is one, the circuits it carries, as the primary carrier or that of a segment, its
carrier networks and the vendor itself.

The address of a link is the system's template with the record's own values in it, each
encoded whole. A record that has no value for a placeholder has no link, never a broken
one, and it is said what the link needs. Where the site of the address is the device's own,
its FQDN or its host name, that is a host name and nothing else, or there is no link. A
system with no template links to its own address.

A person is asked for the record's ID in a system only where that is of use: where the
template takes it, or where there is none, and the ID is kept to be read.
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
    ExternalId,
    ExternalSystem,
    Item,
    Registration,
    Vendor,
)
from hirdir.domain import (
    boxes,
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
# What a person calls each value that a link may be made of and a record may lack.
CALLED = {
    "name": "the name",
    "external_id": "its ID there",
    "hostname": "the host name",
    "fqdn": "the FQDN",
    "serial_number": "the serial number",
    "asset_tag": "the asset tag",
    "pid": "the PID of its model",
    "code": "the code",
    "enterprise_circuit_id": "the enterprise circuit ID",
    CARRIER_CIRCUIT_ID: "the carrier circuit ID",
}
# What names a folder in an address, the one it is in or the one above, and no value.
STEPS = (".", "..")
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
    # Why there is none where the record would have one, in words for a person.
    no_link: str | None
    # Whether a person is asked for the record's ID in it.
    takes_external_id: bool
    external_id: ExternalId | None
    registration: Registration | None
    box: boxes.Box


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
    related = _Related(db, record_type, record)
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
    shown_boxes = systems.box_of(db, record_type, record, found)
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
        links, no_link = related.links(system, known_as) if links_to else ([], None)
        shown.append(
            Shown(
                system=system,
                links=links,
                no_link=no_link,
                takes_external_id=system.hid in showing
                and _takes_id(system)
                and external_ids.refusal(system, record_type) is None
                and getattr(record, "record_status", None) != "retired",
                external_id=own_id,
                registration=registration,
                box=shown_boxes[system.hid],
            )
        )
    return shown


def _takes_id(system: ExternalSystem) -> bool:
    """Say whether the ID of a record is of use: the links of the system take it, or there
    is no template, and it is kept to be read."""
    return system.link_template is None or "external_id" in _placeholders(system.link_template)


def _placeholders(template: str) -> list[str]:
    """Return what a template takes from the record, each once."""
    return list(dict.fromkeys(systems.PLACEHOLDER.findall(template)))


class _Related:
    """What the links of one record read of it and beside it, each read once."""

    def __init__(self, db: Session, record_type: str, record: Any) -> None:
        self.db = db
        self.record_type = record_type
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
        if isinstance(record, Item | DeviceGroup):
            return boxes.vendors_of(self.db, [record])[record.hid]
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

    def links(
        self, system: ExternalSystem, external_id: str | None
    ) -> tuple[list[Link], str | None]:
        """Return the links of the record into a system that knows it as `external_id`, and
        where there is none, why, in words for a person."""
        template = system.link_template
        if template is None:
            if system.url:
                return [Link(system.url)], None
            return [], "the system has no address"
        values = {**self.values, "external_id": external_id}
        if CARRIER_CIRCUIT_ID not in _placeholders(template) or system.vendor_hid is None:
            filled = _filled(template, values)
            return filled, None if filled else self._lacking(template, values)
        # A carrier's own system has the circuit under each ID that carrier gives it, the
        # circuit's and its segments' (P-349).
        links: dict[str, Link] = {}
        own = (
            [(self.values[CARRIER_CIRCUIT_ID], None)]
            if getattr(self.record, "carrier_hid", None) == system.vendor_hid
            else []
        )
        given = [*own, *self.segments.get(system.vendor_hid, [])]
        for text, label in given:
            for link in _filled(template, {**values, CARRIER_CIRCUIT_ID: text}, label):
                links.setdefault(link.url, link)
        if links:
            return list(links.values()), None
        first = next((text for text, _ in given if text), None)
        return [], self._lacking(template, {**values, CARRIER_CIRCUIT_ID: first})

    def _lacking(self, template: str, values: dict[str, Any]) -> str:
        """Return what the link is made of that the record has not got: what no record of
        its kind has, or else what it may be given."""
        lacking = [name for name in _placeholders(template) if not _usable(template, name, values)]
        unfit = [name for name in lacking if values.get(name) and name in _of_site(template)]
        if unfit:
            return (
                f"{CALLED[unfit[0]]} is not one that an address takes: letters, digits, hyphens "
                "and dots"
            )
        never = [
            name
            for name in lacking
            if self.record_type
            not in [systems.SHOWS_ON[kind] for kind in systems.PLACEHOLDERS[name]]
        ]
        said = " and ".join(CALLED[name] for name in never or lacking)
        if never:
            return f"it is made of {said}, which {external_ids.one_of(self.record_type)} has not"
        return f"it needs {said}"


def _of_site(template: str) -> list[str]:
    """Return what the site of a link takes from the record: the FQDN or the host name of a
    device that has a page of its own, or nothing."""
    site = systems.SITE.search(template)
    return systems.PLACEHOLDER.findall(site[1]) if site is not None else []


def _usable(template: str, name: str, values: dict[str, Any]) -> bool:
    """Say whether a link may take a value: there is one, a browser would not take it for a
    step of the path, and it is a host name where it is the site of the link."""
    value = values.get(name)
    if not value or value in STEPS:
        return False
    return name not in _of_site(template) or systems.HOST_NAME.fullmatch(value) is not None


def _filled(template: str, values: dict[str, Any], label: str | None = None) -> list[Link]:
    """Return the link a template gives with the values of a record, each encoded whole, or
    none where the record has no value for one of its placeholders, or one that a browser
    would take for a step of the path."""
    if not all(_usable(template, name, values) for name in _placeholders(template)):
        return []
    url = systems.PLACEHOLDER.sub(lambda found: quote(values[found[1]], safe=""), template)
    return [Link(url, label)]
