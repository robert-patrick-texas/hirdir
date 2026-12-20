"""Writing what hirdir shares as a bundle, in the format the projects share (P-346, P-352).

A bundle is one JSON document of records: the devices, which are the managed nodes, the
device groups, the circuits, the places, operators and carrier networks they name, the
catalog (P-391), and a tombstone for each record that has ended. Its format is the
exchange contract of netops-contract, of which `contract/netops/` is a copy: nothing here
reads it, and a test holds every bundle of the examples to its checker.

With no audience a bundle holds everything hirdir shares. Written for one external
system, its audience, it holds what is registered with that system and what that is tied
to, and the whole catalog all the same.

It is read as of one moment, so that each reference in it resolves, and written a piece
at a time: the devices, the groups and the circuits first, then the places and the rest
that they were found to name. A field that hirdir has no value for is null, or is left
out where the format takes no null.
"""

import json
import threading
import zoneinfo
from collections.abc import Generator, Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from functools import cache
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from hirdir import __version__, clock
from hirdir.db import dialect
from hirdir.db.models import (
    Address,
    CatalogEntry,
    Circuit,
    CircuitDevice,
    CircuitGroup,
    DeviceGroup,
    DeviceGroupMember,
    ExternalId,
    ExternalSystem,
    Item,
    Location,
    Network,
    Operator,
    Region,
    Site,
    Vendor,
)
from hirdir.domain import (
    addresses,
    circuit_groups,
    circuit_records,
    circuits,
    descent,
    ended,
    geography,
    groups,
    held,
    items,
    nodes,
    operators,
    product,
    records,
    settings,
    systems,
)
from hirdir.domain.errors import Invalid, Occupied
from hirdir.domain.nodes import Layout, Nodes
from hirdir.io.columns import moment_text

CONTRACT = "netops/exchange/1"
CONTRACT_VERSION = "1.4.0"
SYSTEM = "hirdir"
MEDIA_TYPE = "application/json"
MAX_NAME = 200
MAX_FQDN = 253
MAINTENANCE = "maintenance"
ENABLED, PING, DISABLED = "enabled", "ping", "disabled"
# The member that a stack, or a cluster, answers as where none is seen to be its master.
ANSWERS = (groups.MASTER, "active")
# What a group says of its members, the most watched first.
ADMIN_STATES = (ENABLED, MAINTENANCE, PING, DISABLED)
MODEL = ("vendor", "pid", "model_name", "catalog_entry_hid", "kind", "type", "function")
NO_MODEL: dict[str, Any] = dict.fromkeys(MODEL)
# What the catalog of a bundle holds of a vendor and of a model, besides its keys (P-391).
VENDOR = ("name", "aliases", "enterprise_number")
ENTRY = (
    "pid",
    "pid_aliases",
    "model_name",
    "kind",
    "type",
    "function",
    # The platform the model usually runs (P-393).
    "platform",
    "sys_object_ids",
)
CODELESS = "it has no code"
# One from before 0.9.20, when such a code was taken.
BAD_CODE = "its code holds a line break or a control character"
# The list of a bundle that holds what each entity of a tombstone names.
LISTS = {
    "region": "regions",
    "site": "sites",
    "location": "locations",
    "operator": "operators",
    "device_group": "device_groups",
    "device": "devices",
    "carrier_network": "carrier_networks",
    "circuit": "circuits",
}

type Record = dict[str, Any]


# --- the system a bundle is for --------------------------------------------------------


def audience(db: Session, text: str) -> ExternalSystem:
    """Return the system a bundle is asked for, by its HID, its name or its short name, or
    refuse one that no bundle is written for."""
    system = systems.the_one(db, text, "audience")
    systems.refuse_retired_system(system, "audience")
    systems.refuse_unregistered(system, "audience")
    if system.short_name is None:
        raise Invalid(
            f"{system.name} has no short name",
            {"audience": f"give {system.name} a short name first: a bundle calls it by that"},
        )
    return system


def file_name(db: Session, system: ExternalSystem | None) -> str:
    """Return a name for the file, as any download is named (P-168)."""
    stem = product.file_stem(product.name(db))
    whose = f"-{system.short_name}" if system is not None else ""
    return f"{stem}-netops{whose}-{clock.stamp(clock.now(), settings.time_zone(db))}.json"


# --- values as the format has them -----------------------------------------------------


def _number(value: Decimal | None) -> int | float | None:
    """Return a decimal as a number of JSON, a whole one with no fraction."""
    if value is None:
        return None
    return int(value) if value == value.to_integral_value() else float(value)


@cache
def _zones() -> frozenset[str]:
    return frozenset(zoneinfo.available_timezones() - {"localtime", "Factory"})


def _zone(name: str | None) -> Record:
    """Return a time zone as a field, or nothing for one that is no place's."""
    return {"time_zone": name} if name in _zones() else {}


def _where(record: Any) -> Record:
    """Return a place's own coordinates as fields, or nothing: never one without the other."""
    if record.latitude is None or record.longitude is None:
        return {}
    return {"latitude": _number(record.latitude), "longitude": _number(record.longitude)}


def _keys(record: Any) -> Record:
    return {"id": record.hid, "hid": record.hid}


def _by_hid(db: Session, model: Any, names: Iterable[str], *where: Any) -> dict[str, Any]:
    """Read the HID and the fields named of each record of a table, by HID in HID order."""
    wanted = select(model.hid, *(getattr(model, name) for name in names)).where(*where)
    return {row.hid: row for row in db.execute(wanted.order_by(model.hid))}


def _standing(record: Any) -> Record:
    return {"updated_at": moment_text(record.updated_at), "record_status": record.record_status}


def _fqdn(text: str | None) -> str | None:
    name = (text or "").lower().rstrip(".")
    return name if name and len(name) <= MAX_FQDN else None


def _admin_state(item: Any) -> str | None:
    """Return whether an item is to be watched now, and how, as the Integrations page has
    it. One with no lifecycle state says nothing."""
    if item.expected_online is None:
        return None
    if item.expected_online:
        return PING if item.watch == items.PING else ENABLED
    return MAINTENANCE if records.key(item.state_reason or "") == MAINTENANCE else DISABLED


def _managed(
    found: Iterable[Address], networks: dict[str, str], *, shared: bool = False
) -> list[Record]:
    """Return the addresses a device is managed at, the primary first. One at most is
    marked, the IPv4 one where there is a primary of each family: a tool has one place to
    look. With `shared`, a group that has none is managed at the address that its members
    share."""
    listed = list(found)
    its = [one for one in listed if one.role == addresses.MANAGEMENT]
    primary = [one for one in its if one.is_primary]
    if shared and not its:
        its = primary = [one for one in listed if one.role == "virtual"]
    chosen = min(primary, key=lambda one: addresses.family(one.address), default=None)
    return [
        {
            "address": one.address,
            "primary": one is chosen,
            "network": networks.get(one.network_hid or ""),
        }
        for one in sorted(its, key=lambda one: one is not chosen)
    ]


def _shares(site: Any) -> bool:
    """Say whether a site can be shared: its code is what it is matched by at first."""
    return bool(site.code) and not geography.breaks_a_line(site.code)


# --- the places, and the rest that a record names --------------------------------------


@dataclass
class _Places:
    """The places, and which of them the bundle is to hold: those that a record was found
    at, each with the places above it."""

    regions: dict[str, Any]
    sites: dict[str, Any]
    locations: dict[str, Any]
    used: set[str] = field(default_factory=set)
    # The sites passed over for want of a code.
    codeless: set[str] = field(default_factory=set)

    @classmethod
    def read(cls, db: Session) -> _Places:
        """Read every place that is not retired, the fields a bundle holds of each."""
        both = ("name", "code", "record_status", "updated_at")
        of_sites = ("region_hid", "latitude", "longitude", "time_zone")
        of_locations = ("site_hid", "parent_location_hid", "latitude", "longitude")

        def rows(model: Any, names: tuple[str, ...]) -> dict[str, Any]:
            return _by_hid(db, model, names, model.record_status != "retired")

        return cls(
            rows(Region, (*both, "parent_region_hid")),
            rows(Site, (*both, *of_sites)),
            rows(Location, (*both, *of_locations)),
        )

    def region(self, hid: str | None) -> None:
        """Have the bundle hold a region, with those it is in."""
        while hid in self.regions and hid not in self.used:
            self.used.add(hid)
            hid = self.regions[hid].parent_region_hid

    def site(self, hid: str) -> bool:
        """Have the bundle hold a site, and say whether it can: one that has no code is
        not shared (P-346)."""
        site = self.sites.get(hid)
        if site is None or not _shares(site):
            if site is not None:
                self.codeless.add(hid)
            return False
        self.used.add(hid)
        self.region(site.region_hid)
        return True

    def at(self, hid: str | None) -> tuple[str | None, str | None]:
        """Return the site and the location that a record at a location names, and have
        the bundle hold them; neither, where the site is not shared."""
        location = self.locations.get(hid or "")
        if location is None or not self.site(location.site_hid):
            return None, None
        above = location
        while above is not None and above.hid not in self.used:
            self.used.add(above.hid)
            above = self.locations.get(above.parent_location_hid or "")
        return location.site_hid, location.hid

    def one_site(self, hids: Iterable[str | None]) -> str | None:
        """Return the site that several locations are all at, and have the bundle hold it."""
        sites = {
            location.site_hid if (location := self.locations.get(hid or "")) else None
            for hid in hids
        }
        site = sites.pop() if len(sites) == 1 else None
        return site if site is not None and self.site(site) else None

    def held(self, hid: str | None) -> str | None:
        """Return a place above another, where the bundle holds it."""
        return hid if hid in self.used else None

    def all(self) -> None:
        """Have the bundle hold every place that is active."""
        for hid, region in self.regions.items():
            if region.record_status == nodes.ACTIVE:
                self.region(hid)
        for hid, site in self.sites.items():
            if site.record_status == nodes.ACTIVE:
                self.site(hid)
        for hid, location in self.locations.items():
            if location.record_status == nodes.ACTIVE:
                self.at(hid)


# --- the bundle ------------------------------------------------------------------------


class Bundle:
    """One bundle being written, for everybody or for one system, through a session that
    reads as of one moment."""

    def __init__(self, db: Session, system_hid: str | None = None) -> None:
        self.db = db
        self.system_hid = system_hid
        self.short_name = (
            None if system_hid is None else db.get_one(ExternalSystem, system_hid).short_name
        )
        self.grouped: Layout = nodes.layout(db)
        # Once something was read, so that nothing in the bundle is later.
        self.at = clock.now()
        self.held = nodes.registrations(db, system_hid)
        self._choose()
        self.places = _Places.read(db)
        self.used: set[str] = set()
        self.groups = self._groups()
        # The HIDs of the records of each list, as they are written.
        self.sent: dict[str, set[str]] = {}
        self._read_names()
        self.carrier_networks = _by_hid(
            db,
            CircuitGroup,
            ("name", "carrier_hid", "record_status", "updated_at"),
            CircuitGroup.kind == circuits.NETWORK,
            CircuitGroup.record_status != "retired",
        )

    def _choose(self) -> None:
        """Say which records are devices, and which item another took the place of."""
        db, registrations = self.db, self.held
        if self.system_hid is None:
            # A registration that ended makes nothing a device for everybody.
            found = nodes.registered(db, self.grouped, registrations.live())
            counted = nodes.counted(db, self.grouped)
            found = Nodes(counted.items | found.items, counted.groups | found.groups)
            self.taken = ended.places_taken(db, self.grouped, found, None)
            self.replaced, gone = ended.for_good(db, self.grouped, self.taken, found, registrations)
        else:
            found = nodes.registered(db, self.grouped, registrations)
            self.taken = ended.places_taken(db, self.grouped, found, registrations)
            # What came has the registration, which the item that went handed on to it.
            gone = ended.ended_by_another(self.taken, registrations.__contains__)
        self.devices = Nodes(found.items - gone, found.groups)
        self.replaces = ended.replaces(self.taken, self.devices)

    def _read_names(self) -> None:
        """Read what many records name, each once: the catalog, the networks and the IDs
        that other systems have."""
        db = self.db
        self.vendors = _by_hid(db, Vendor, VENDOR)
        self.networks = dict(db.execute(select(Network.hid, Network.label)).all())
        self.catalog = _by_hid(db, CatalogEntry, ("vendor_hid", "record_status", *ENTRY))
        self.models = {
            hid: {
                "vendor": self.vendors[row.vendor_hid].name,
                "pid": row.pid,
                "model_name": row.model_name,
                "catalog_entry_hid": hid,
                "kind": row.kind,
                "type": row.type,
                "function": row.function,
            }
            for hid, row in self.catalog.items()
        }
        self.known_as: dict[tuple[str, str], dict[str, str]] = {}
        mine = (
            ExternalSystem.hid == self.system_hid
            if self.system_hid is not None
            else (ExternalSystem.record_status != "retired")
            & ExternalSystem.short_name.is_not(None)
        )
        for kind, hid, system, external_id in db.execute(
            select(
                ExternalId.record_type,
                ExternalId.record_hid,
                ExternalSystem.short_name,
                ExternalId.external_id,
            )
            .join(ExternalSystem, ExternalSystem.hid == ExternalId.system_hid)
            .where(mine)
            .order_by(ExternalSystem.short_name)
        ):
            self.known_as.setdefault((kind, hid), {})[str(system)] = external_id

    def _groups(self) -> set[str]:
        """Return the device groups the bundle holds: every one that is active, or those
        that are registered with the system, with the cluster a device of it names."""
        active = set(
            self.db.scalars(
                select(DeviceGroup.hid).where(DeviceGroup.record_status == nodes.ACTIVE)
            )
        )
        if self.system_hid is None:
            return active
        named = {
            self.grouped.cluster_of.get(hid) for hid in self.devices.items | self.devices.groups
        }
        mine = {hid for hid in self.held.groups if self.held.sent(hid)}
        return active & (mine | {hid for hid in named if hid})

    # --- what every record has

    def _ids(self, kind: str, hid: str) -> Record:
        """Return the IDs other systems have for a record, where one has."""
        its = {
            one.system: one.external_id
            for one in self.held.sent(hid)
            if one.external_id is not None
        }
        its = self.known_as.get((kind, hid), {}) | its
        return {"external_ids": [{"system": name, "id": id_} for name, id_ in its.items()]}

    def _registered(self, hid: str) -> Record:
        return {
            "registrations": [
                {
                    "system": one.system,
                    "status": one.status,
                    "id": one.external_id,
                    "confirmed_at": None
                    if one.confirmed_at is None
                    else moment_text(one.confirmed_at),
                }
                for one in self.held.sent(hid)
            ]
        }

    def _model(self, hid: str | None) -> Record:
        """Return the fields of a model that a record names, and have the catalog hold it."""
        if hid is not None:
            self.used.add(hid)
        return self.models.get(hid or "", NO_MODEL)

    def _platform(self, item: Item | None, model: str | None) -> str | None:
        """Return the platform a device runs: the item's own, else its model's, worked out
        as it is read and never copied down (P-393)."""
        if item is not None and item.platform is not None:
            return item.platform
        entry = self.catalog.get(model or "")
        return entry.platform if entry is not None else None

    def _vendor(self, hid: str | None) -> str | None:
        """Return the name of a vendor, a carrier's among them."""
        found = self.vendors.get(hid or "")
        return found.name if found else None

    def _run_by(self, hid: str | None) -> str | None:
        if hid is not None:
            self.used.add(hid)
        return hid

    # --- the devices

    def _items(self, hids: Sequence[str]) -> list[Record]:
        """Return devices that are items."""
        db = self.db
        found = list(db.scalars(select(Item).where(Item.hid.in_(hids)).order_by(Item.hid)))
        with held.reading(db):
            lines: dict[str, list[Item]] = {item.hid: [] for item in found}
            where = descent.of_items(db, found, lines, "location_hid")
            run_by = operators.of_items(db, found, lines)
        its_addresses = addresses.of_holders(db, "item_hid", list(hids))
        hosts = self._serials_of_hosts(found)
        out = []
        for item in found:
            site, location = self.places.at(where[item.hid].value)
            cluster = self.grouped.cluster_of.get(item.hid)
            out.append(
                _keys(item)
                | {
                    "name": items.shown_name(item)[:MAX_NAME],
                    "hostname": item.hostname,
                    "fqdn": _fqdn(item.fqdn),
                    "site_id": site,
                    "location_id": location,
                    "operator_id": self._run_by(run_by[item.hid].value),
                    "group_id": cluster,
                    "form": "cluster_member" if cluster else "single",
                    "management_addresses": _managed(its_addresses[item.hid], self.networks),
                    "serial_number": item.serial_number or hosts.get(item.hid),
                    "asset_tag": item.asset_tag,
                }
                | self._model(item.catalog_entry_hid)
                | {"platform": self._platform(item, item.catalog_entry_hid)}
                | self._of_device(items.RECORD_TYPE, item, _admin_state(item))
            )
        return out

    def _serials_of_hosts(self, found: Sequence[Item]) -> dict[str, str]:
        """Return the serial number of the host of each virtual context that has none of
        its own: it answers with the hardware's (P-246)."""
        contexts = {
            item.hid: item.host_item_hid
            for item in found
            if item.serial_number is None
            and item.host_item_hid is not None
            and self._model(item.catalog_entry_hid)["kind"] == "virtual_context"
        }
        if not contexts:
            return {}
        serials = dict(
            self.db.execute(
                select(Item.hid, Item.serial_number).where(Item.hid.in_(set(contexts.values())))
            ).all()
        )
        return {hid: serial for hid, host in contexts.items() if (serial := serials.get(host))}

    def _of_device(self, kind: str, record: Any, admin_state: str | None) -> Record:
        """Return the fields of a device that an item and a group have alike."""
        replaces = self.replaces.get(record.hid)
        return (
            ({"admin_state": admin_state} if admin_state else {})
            | ({"replaces": replaces} if replaces else {})
            | self._ids(kind, record.hid)
            | self._registered(record.hid)
            | _standing(record)
        )

    def _members(self, hids: Sequence[str]) -> dict[str, list[tuple[DeviceGroupMember, Item]]]:
        """Return the current members of each group that are its own, by position."""
        found: dict[str, list[tuple[DeviceGroupMember, Item]]] = {hid: [] for hid in hids}
        for member, item in self.db.execute(
            select(DeviceGroupMember, Item)
            .join(Item, Item.hid == DeviceGroupMember.item_hid)
            .where(DeviceGroupMember.group_hid.in_(hids), DeviceGroupMember.left_on.is_(None))
            .order_by(
                DeviceGroupMember.position.is_(None),
                DeviceGroupMember.position,
                DeviceGroupMember.hid,
            )
        ):
            # What a cluster managed as one has of a stack is a unit of the cluster alone.
            elsewhere = self.grouped.part_of.get(item.hid) != member.group_hid
            if not (elsewhere and member.group_hid in self.grouped.whole):
                found[member.group_hid].append((member, item))
        return found

    def _where_groups_are(
        self, found: Sequence[DeviceGroup], members: dict[str, list[tuple[DeviceGroupMember, Item]]]
    ) -> dict[str, set[str | None]]:
        """Return the locations each group is at: the one it has in force, or where it has
        none, those of its members."""
        own = descent.of_groups(self.db, found, "location_hid")
        theirs = {
            group.hid: [item for _, item in members[group.hid]]
            for group in found
            if own[group.hid].value is None
        }
        its_items = [item for its in theirs.values() for item in its]
        lines: dict[str, list[Item]] = {item.hid: [] for item in its_items}
        of_members = descent.of_items(self.db, its_items, lines, "location_hid")
        return {hid: {one.value} for hid, one in own.items()} | {
            hid: {of_members[item.hid].value for item in its} for hid, its in theirs.items()
        }

    def _groups_as_devices(self, hids: Sequence[str]) -> list[Record]:
        """Return devices that are a stack or a cluster. What a group has no field for,
        its serial number and its model, is read from the member it answers as."""
        db = self.db
        found = list(
            db.scalars(
                select(DeviceGroup).where(DeviceGroup.hid.in_(hids)).order_by(DeviceGroup.hid)
            )
        )
        members = self._members(hids)
        seen = groups.observed_masters(db, found)
        with held.reading(db):
            where = self._where_groups_are(found, members)
            run_by = operators.of_groups(db, found)
            by_place = operators.from_places(
                db, sorted({hid for spots in where.values() for hid in spots if hid})
            )
        its_addresses = addresses.of_holders(db, "group_hid", list(hids))
        out = []
        for group in found:
            its = members[group.hid]
            spot = next(iter(where[group.hid])) if len(where[group.hid]) == 1 else None
            site, location = self.places.at(spot)
            if spot is None:
                site = self.places.one_site(where[group.hid])
            operator = run_by[group.hid].value or (by_place[spot].value if spot else None)
            answers = seen.get(group.hid) or next(
                (item for member, item in its if member.role in ANSWERS), None
            )
            models = {item.catalog_entry_hid for _, item in its}
            model = models.pop() if len(models) == 1 else None
            model = (answers.catalog_entry_hid if answers else None) or model
            states = {_admin_state(item) for _, item in its}
            out.append(
                _keys(group)
                | {
                    "name": group.name,
                    "hostname": group.hostname,
                    "fqdn": _fqdn(group.fqdn),
                    "site_id": site,
                    "location_id": location,
                    "operator_id": self._run_by(operator),
                    "group_id": self.grouped.cluster_of.get(group.hid),
                    "form": group.type,
                    "management_addresses": _managed(
                        its_addresses[group.hid], self.networks, shared=True
                    ),
                    "serial_number": answers.serial_number if answers else None,
                    "asset_tag": None,
                }
                | self._model(model)
                # The platform of the member it answers as, as its model is (P-393).
                | {"platform": self._platform(answers, model)}
                | self._of_device(
                    groups.RECORD_TYPE,
                    group,
                    next((state for state in ADMIN_STATES if state in states), None),
                )
            )
        return out

    # --- the groups and the circuits

    def _device_groups(self, hids: Sequence[str]) -> list[Record]:
        """Return device groups, each stack and each cluster managed as one with its units."""
        whole = self.grouped.whole - set(self.grouped.part_of)
        members = self._members([hid for hid in hids if hid in whole])
        return [
            _keys(group)
            | {
                "name": group.name,
                "type": group.type,
                "managed_as": group.managed_as,
                "expected_members": group.expected_members,
            }
            | (
                {"members": [self._unit(*one) for one in members[group.hid]]}
                if group.hid in members
                else {}
            )
            | self._ids(groups.RECORD_TYPE, group.hid)
            | self._registered(group.hid)
            | _standing(group)
            for group in self.db.scalars(
                select(DeviceGroup).where(DeviceGroup.hid.in_(hids)).order_by(DeviceGroup.hid)
            )
        ]

    def _unit(self, member: DeviceGroupMember, item: Item) -> Record:
        return _keys(item) | {
            "name": item.name,
            "role": member.role,
            "position": member.position,
            "serial_number": item.serial_number,
            "pid": self._model(item.catalog_entry_hid)["pid"],
        }

    def _circuits(self, hids: Sequence[str]) -> list[Record]:
        """Return circuits, each with what it reaches on its two sides. For one system,
        those alone that land on a device of the bundle."""
        db = self.db
        links = circuit_records.devices_of(db, hids)
        linked = [link for its in links.values() for link in its]
        landing = nodes.devices_for(
            db,
            self.grouped,
            {link.item_hid for link in linked if link.item_hid},
            {link.group_hid for link in linked if link.group_hid},
        )
        out = []
        for circuit in db.scalars(
            select(Circuit).where(Circuit.hid.in_(hids)).order_by(Circuit.hid)
        ):
            a = self._ports([link for link in links[circuit.hid] if link.side == "a"], landing)
            z = self._ports([link for link in links[circuit.hid] if link.side == "z"], landing)
            if self.system_hid is not None and not (a or z):
                continue
            network = circuit.z_group_hid if circuit.z_group_hid in self.carrier_networks else None
            if network is not None:
                self.used.add(network)
            out.append(
                _keys(circuit)
                | {
                    "name": circuit.name,
                    "enterprise_circuit_id": circuit.enterprise_circuit_id,
                    "circuit_type": circuit.circuit_type,
                    "carrier": self._vendor(circuit.carrier_hid),
                    "carrier_hid": circuit.carrier_hid,
                    "carrier_circuit_id": circuit.carrier_circuit_id,
                    "port_mbps": _number(circuit.port_mbps),
                    "down_mbps": _number(circuit.down_mbps),
                    "up_mbps": _number(circuit.up_mbps),
                    "a": self._side(circuit.a_location_hid, circuit.a_note, a),
                    "z": self._side(circuit.z_location_hid, circuit.z_note, z, network) or None,
                }
                | self._ids(circuit_records.RECORD_TYPE, circuit.hid)
                | _standing(circuit)
            )
        return out

    def _ports(
        self, links: Sequence[CircuitDevice], landing: dict[str, list[str]]
    ) -> dict[str, str | None]:
        """Return the devices of the bundle that one side of a circuit lands on, each once,
        with the interface. The interface of a group that is sent as its members is left
        out: which of them has the port is not known."""
        found: dict[str, str | None] = {}
        for link in links:
            its = landing[link.item_hid or link.group_hid or ""]
            as_one = link.item_hid is not None or link.group_hid in self.grouped.devices
            for hid in its:
                if hid in self.devices:
                    found[hid] = found.get(hid) or (link.interface if as_one else None)
        return found

    def _side(
        self,
        location_hid: str | None,
        note: str | None,
        ports: dict[str, str | None],
        network: str | None = None,
    ) -> Record:
        """Return one side of a circuit, with what is on record for it alone."""
        site, location = self.places.at(location_hid)
        landed = [
            {"device_id": hid} | ({"interface": interface} if interface else {})
            for hid, interface in ports.items()
        ]
        given = {
            "site_id": site,
            "location_id": location,
            "carrier_network_id": network,
            "note": note,
            **(landed[0] if landed else {}),
            "other_devices": landed[1:],
        }
        return {name: value for name, value in given.items() if value}

    # --- what the rest name

    def _others(self) -> Iterator[tuple[str, list[Record]]]:
        """Yield the carrier networks, the operators and the places: every one that is
        active, or for one system those that its records name."""
        everything = self.system_hid is None
        if everything:
            self.places.all()

        def wanted(record: Any) -> bool:
            return record.hid in self.used or (everything and record.record_status == nodes.ACTIVE)

        yield (
            "carrier_networks",
            [
                _keys(one)
                | {
                    "name": one.name,
                    "carrier": self._vendor(one.carrier_hid),
                    "carrier_hid": one.carrier_hid,
                }
                | self._ids(circuit_groups.RECORD_TYPE, one.hid)
                | _standing(one)
                for one in self.carrier_networks.values()
                if wanted(one)
            ],
        )
        run_by = self.db.scalars(
            select(Operator).where(Operator.record_status != "retired").order_by(Operator.hid)
        )
        yield (
            "operators",
            [_keys(one) | {"label": one.label} | _standing(one) for one in run_by if wanted(one)],
        )
        places = self.places
        yield (
            "locations",
            [
                _keys(one)
                | {
                    "site_id": one.site_hid,
                    "parent_id": places.held(one.parent_location_hid),
                    "name": one.name,
                    "code": one.code,
                }
                | _where(one)
                | self._ids("location", one.hid)
                | _standing(one)
                for one in places.locations.values()
                if one.hid in places.used
            ],
        )
        yield (
            "sites",
            [
                _keys(one)
                | {"code": one.code, "name": one.name, "region_id": places.held(one.region_hid)}
                | _where(one)
                | _zone(one.time_zone)
                | self._ids("site", one.hid)
                | _standing(one)
                for one in places.sites.values()
                if one.hid in places.used
            ],
        )
        yield (
            "regions",
            [
                _keys(one)
                | {
                    "name": one.name,
                    "code": one.code,
                    "parent_id": places.held(one.parent_region_hid),
                }
                | self._ids("region", one.hid)
                | _standing(one)
                for one in places.regions.values()
                if one.hid in places.used
            ],
        )

    def _catalog(self) -> Iterator[tuple[str, list[Record]]]:
        """Yield the catalog, whoever the bundle is for: every vendor, every active model,
        and a draft or retired model only where a record of the bundle names it (P-391)."""
        yield (
            "catalog_entries",
            [
                _keys(one)
                | {"vendor_id": one.vendor_hid}
                | {name: getattr(one, name) for name in ENTRY}
                for one in self.catalog.values()
                if one.record_status == nodes.ACTIVE or one.hid in self.used
            ],
        )
        yield (
            "vendors",
            [
                _keys(one) | {name: getattr(one, name) for name in VENDOR}
                for one in self.vendors.values()
            ],
        )

    def _tombstones(self) -> list[Record]:
        """Return what has ended, the oldest first."""
        shared = ended.Shared(
            self.devices, {entity: self.sent[name] for entity, name in LISTS.items()}
        )
        found = ended.retired_others(self.db)
        if self.system_hid is None:
            found += ended.for_everybody(self.db, self.grouped, self.held, self.devices)
            replaced = self.replaced
        else:
            mine, ever = ended.for_one_system(
                self.db, self.system_hid, self.grouped, self.held, shared
            )
            found += mine
            # Whatever a record that the system is or was told of took the place of.
            replaced = ended.ended_by_another(self.taken, ever.__contains__)
        found = ended.settled(found, self.taken, shared, replaced)
        return [
            {"entity": one.entity, "id": one.hid, "hid": one.hid, "retired_at": moment_text(one.at)}
            | {"reason": one.reason}
            | ({"replaced_by": one.by} if one.by else {})
            for one in sorted(found, key=lambda one: (one.at, one.entity, one.hid))
        ]

    # --- the whole of it

    def head(self) -> Record:
        """Return what a bundle says of itself."""
        zone = _zone(str(settings.time_zone(self.db)))
        return {
            "contract": CONTRACT,
            "contract_version": CONTRACT_VERSION,
            "producer": {"system": SYSTEM, "version": __version__} | zone,
            "generated_at": moment_text(self.at),
            "mode": "full",
        } | ({"audience": self.short_name} if self.short_name else {})

    def lists(self) -> Iterator[tuple[str, list[Record]]]:
        """Yield the records, a piece of one list at a time, every list at least once. What
        a list names comes in a later one, once it is known, and what has ended last."""
        for name, found in self._records():
            self.sent.setdefault(name, set()).update(record["id"] for record in found)
            yield name, found
        yield "tombstones", self._tombstones()

    def _records(self) -> Iterator[tuple[str, list[Record]]]:
        active = self.db.scalars(
            select(Circuit.hid).where(Circuit.record_status == nodes.ACTIVE)
        ).all()
        for name, hids, shaped in (
            ("devices", self.devices.items, self._items),
            ("devices", self.devices.groups, self._groups_as_devices),
            ("device_groups", self.groups, self._device_groups),
            ("circuits", active, self._circuits),
        ):
            yield name, []
            for piece in nodes.pieces(hids):
                found = shaped(piece)
                self.db.expunge_all()
                yield name, found
        yield from self._others()
        yield from self._catalog()

    def written(self) -> Iterator[str]:
        """Yield the bundle as the text of one JSON object, a record to a line. Each piece
        is yielded whole: the server hands every one of them on by itself."""
        yield json.dumps(self.head(), ensure_ascii=False)[:-1]
        at = None
        for name, found in self.lists():
            text = ",\n".join(
                json.dumps(record, ensure_ascii=False, separators=(",", ":")) for record in found
            )
            if name != at:
                yield f'{"" if at is None else "]"},\n"{name}": ['
                at, between = name, "\n"
            if text:
                yield between + text
                between = ",\n"
        yield "]}\n"


# How many bundles a server writes at once. A tool needs one, and reads it every few
# minutes. Each holds a connection and a reading of the database until its reader has it
# all, so that readers that stall would hold every connection there is.
AT_ONCE = 4
_places = threading.BoundedSemaphore(AT_ONCE)


def stream(sessions: sessionmaker[Session], system_hid: str | None) -> Generator[bytes]:
    """Yield a bundle through a session of its own, which reads as of one moment and is
    still open once the request's has been given back; or refuse it, where as many are
    being written as are written at once. Close it where its reader does not take it all."""
    if not _places.acquire(blocking=False):
        raise Occupied(
            f"{AT_ONCE} bundles are being written, as many as at once; try again shortly"
        )
    try:
        with sessions() as db:
            dialect.read_as_one(db)
            for text in Bundle(db, system_hid).written():
                yield text.encode("utf-8")
    finally:
        _places.release()


# --- what a bundle leaves out ----------------------------------------------------------


@dataclass(frozen=True)
class LeftOut:
    """A record that a person might look for in a bundle and that is not in it, and why."""

    entity: str
    hid: str
    label: str
    reason: str


def left_out(sessions: sessionmaker[Session], system_hid: str | None) -> list[LeftOut]:
    """Return what a bundle leaves out that the format has no place to say: each site with
    no code, and for one system each record that is registered with it and is no device."""
    with sessions() as db:
        dialect.read_as_one(db)
        bundle = Bundle(db, system_hid)
        if system_hid is None:
            return _codeless(bundle)
        # Which sites its records are at is known once each has been read.
        for _ in bundle.lists():
            pass
        return _codeless(bundle) + _no_device(bundle)


def _codeless(bundle: Bundle) -> list[LeftOut]:
    """Return the sites passed over for want of a code; for everybody, every one there is
    that is not retired, a draft among them, since a device may be at it."""
    places = bundle.places
    if bundle.system_hid is None:
        places.codeless.update(hid for hid, site in places.sites.items() if not _shares(site))
    found = [places.sites[hid] for hid in places.codeless]
    return [
        LeftOut("sites", site.hid, site.name, BAD_CODE if site.code else CODELESS)
        for site in sorted(found, key=lambda site: (records.key(site.name), site.hid))
    ]


def _no_device(bundle: Bundle) -> list[LeftOut]:
    """Return what is registered, its registration not ended, and is no device of the
    bundle, though it is still in hand: a group too that the bundle holds as a group."""
    db, grouped = bundle.db, bundle.grouped
    found = []
    for piece in nodes.pieces(
        [hid for hid in bundle.held.items if bundle.held.is_live(hid) and hid not in bundle.devices]
    ):
        its = list(
            db.scalars(select(Item).where(Item.hid.in_(piece), Item.record_status != "retired"))
        )
        lines = items.lines_above(db, its)
        for item in its:
            if item.lifecycle_state in items.OUT_OF_HANDS:
                continue
            if lines[item.hid]:
                reason = f"it is a part of {items.shown_name(lines[item.hid][0])}"
            elif item.hid in grouped.part_of:
                group = db.get_one(DeviceGroup, grouped.part_of[item.hid])
                reason = f"it is a member of {group.name}, which is the device"
            else:
                reason = "it is a draft"
            found.append(LeftOut("items", item.hid, items.shown_name(item), reason))
    for piece in nodes.pieces(
        [
            hid
            for hid in bundle.held.groups
            if bundle.held.is_live(hid) and hid not in bundle.devices
        ]
    ):
        found += [
            LeftOut("device_groups", group.hid, group.name, _why_no_device(bundle, group))
            for group in db.scalars(
                select(DeviceGroup).where(
                    DeviceGroup.hid.in_(piece), DeviceGroup.record_status != "retired"
                )
            )
        ]
    return sorted(found, key=lambda one: (one.entity, records.key(one.label), one.hid))


def _why_no_device(bundle: Bundle, group: DeviceGroup) -> str:
    """Return why a group that is registered is no device of the bundle."""
    if group.record_status != nodes.ACTIVE:
        return "it is a draft"
    if group.hid in bundle.grouped.part_of:
        taker = bundle.db.get_one(DeviceGroup, bundle.grouped.part_of[group.hid])
        return f"its members are members of {taker.name}, which is the device"
    if group.type == nodes.CLUSTER:
        return "it is managed as its members, and each of them is a device"
    what = "controller domain" if group.type == "controller_domain" else "custom group"
    return f"it is a {what}, which is no device: each of its members is one by itself"
