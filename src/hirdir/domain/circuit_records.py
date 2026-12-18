"""Circuits and their parts: the segments of its path, each with its carrier (P-347), the
lines of what a carrier bills each month, and the devices a circuit connects (P-145 to
P-148, P-150).

A circuit shares what the inventory holds: its sides are locations, the carrier network
its Z side reaches a circuit group (P-319), its carriers vendors, its owner an owner, its
devices items and device groups. Nothing of theirs is copied onto it, and what follows
from them, the site a side has, the rate in force or the Z side's dates in force, is
worked out when the circuit is read. The rules that every part reads, which side a
circuit counts at, the dates of each side and when it is in service, are in
`hirdir.domain.circuits`.

A part, a segment, a cost line or a device, has a version of its own and is removed
outright when it was a mistake, the audit event of the removal holding what it was.
"""

from collections.abc import Collection, Mapping, Sequence
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

from sqlalchemy import BigInteger, ColumnElement, and_, func, or_, select, type_coerce
from sqlalchemy.orm import Session

from hirdir import clock, ids
from hirdir.db import dialect
from hirdir.db.models import (
    Circuit,
    CircuitCarrier,
    CircuitCost,
    CircuitDevice,
    CircuitGroup,
    DeviceGroup,
    Item,
    Location,
    Owner,
    Scaled,
    Vendor,
)
from hirdir.domain import audit, choices, circuits, interfaces, records, settings, tags
from hirdir.domain.audit import AuditContext, change
from hirdir.domain.errors import Conflict, Existing, Invalid, NoSuchRecord, NotFound
from hirdir.domain.inheritance import NOTHING, Effective

RECORD_TYPE = "circuit"
CARRIER_TYPE = "circuit_carrier"
COST_TYPE = "circuit_cost"
DEVICE_TYPE = "circuit_device"
TYPE_LIST = "circuit_type"
ROLE_LIST = "carrier_role"
SIDES = circuits.SIDES
RATES = ("down_mbps", "up_mbps")
SPEEDS = ("port_mbps", *RATES)
# The dates of each side, the A side's and the Z side's own (P-317, P-320).
A_DATES = circuits.A_DATES
Z_DATES = circuits.Z_DATES
DATES = (*A_DATES, *Z_DATES)
TEXTS = ("description", "notes", "a_note", "z_note", "billing_account", "billing_contract")
FIELDS = (
    "name",
    "enterprise_circuit_id",
    "description",
    "circuit_type",
    *SPEEDS,
    "a_location_hid",
    "a_note",
    "z_location_hid",
    "z_group_hid",
    "z_note",
    "cost_side",
    "carrier_hid",
    "carrier_circuit_id",
    "billing_account",
    "billing_contract",
    *DATES,
    "production",
    "support_weight",
    "owner_hid",
    "notes",
    "record_status",
)
CARRIER_FIELDS = (
    "circuit_hid",
    "vendor_hid",
    "role",
    "side",
    "carrier_circuit_id",
    "priority",
    "notes",
)
COST_FIELDS = (
    "circuit_hid",
    "description",
    "monthly_cost",
    "vendor_hid",
    "starts_on",
    "ends_on",
    "notes",
)
DEVICE_FIELDS = ("circuit_hid", "item_hid", "group_hid", "side", "interface", "notes")
DEVICE_HOLDERS: dict[str, tuple[Any, str]] = {
    "item_hid": (Item, "item"),
    "group_hid": (DeviceGroup, "device group"),
}
# How a refusal of the Z side's dates says which it read (P-320).
IN_FORCE = ": its own date, or the A side's where it has none"
MAX_PRIORITY = 1000
# The fastest port and the dearest line taken: far beyond any circuit, and within what
# a decimal of two places keeps exactly.
FASTEST = Decimal(10) ** 9
DEAREST = Decimal(10) ** 13
HUNDREDTH = Decimal("0.01")
THOUSAND = Decimal(1000)
MONTHS = 12


def today(db: Session) -> date:
    """Return today's date in the application's time zone."""
    return clock.today(settings.time_zone(db))


# --- finding a circuit ---------------------------------------------------------------


def get_circuit(db: Session, hid: str) -> Circuit:
    """Return the circuit with hid."""
    circuit = db.get(Circuit, hid)
    if circuit is None:
        raise NotFound(f"there is no circuit {hid}")
    return circuit


def known_as(db: Session, text: str, limit: int = 2) -> list[Circuit]:
    """Return the circuits known by text: an HID, an enterprise circuit ID or a name.

    Retired circuits and drafts answer too, because a record is always reachable by
    what it is known as.
    """
    text = text.strip()
    if ids.is_hid(text):
        found = db.get(Circuit, text)
        if found is not None:
            return [found]
    wanted = records.key(text)
    return list(
        db.scalars(
            select(Circuit)
            .where(or_(Circuit.enterprise_circuit_id_key == wanted, Circuit.name_key == wanted))
            .order_by(Circuit.hid)
            .limit(limit)
        )
    )


def the_one(db: Session, text: str, field: str) -> Circuit:
    """Return the one circuit known by text, or refuse: none, or more than one, is no answer."""
    found = known_as(db, text)
    if not found:
        raise NoSuchRecord("there is no such circuit", {field: f"there is no circuit {text}"})
    if len(found) > 1:
        raise Invalid(
            f"more than one circuit answers to {text}",
            {field: f"more than one circuit answers to {text}; give the HID of the one meant"},
        )
    return found[0]


def label(circuit: Circuit) -> str:
    """Return what a circuit is called for people: its enterprise circuit ID, or else its
    name (P-373 (5)). `labels` names a circuit by it among the other kinds."""
    return circuit.enterprise_circuit_id or circuit.name


# The order of `label` in a query, for a list that is cut by a limit: the label as it is
# compared, without case (P-383 (3)).
LABEL_ORDER: ColumnElement[str] = func.coalesce(Circuit.enterprise_circuit_id_key, Circuit.name_key)


def reference_texts(db: Session, found: Sequence[Circuit]) -> dict[str, str]:
    """Return how a file names each of the circuits, so that the text finds it alone: the
    enterprise circuit ID where there is one, then the name, and the HID where another
    circuit answers to the same text or the text has the form of an HID."""
    texts = {circuit.hid: label(circuit) for circuit in found}
    keys = sorted({records.key(text) for text in texts.values()})
    answering: dict[str, set[str]] = {key: set() for key in keys}
    for start in range(0, len(keys), 500):
        piece = keys[start : start + 500]
        rows = db.execute(
            select(Circuit.hid, Circuit.enterprise_circuit_id_key, Circuit.name_key).where(
                or_(
                    Circuit.enterprise_circuit_id_key.in_(piece),
                    Circuit.name_key.in_(piece),
                )
            )
        )
        for hid, ecid, name in rows:
            for known in (ecid, name):
                if known in answering:
                    answering[known].add(hid)

    def alone(hid: str, text: str) -> bool:
        return answering[records.key(text)] == {hid} and not ids.is_hid(text.strip())

    return {hid: text if alone(hid, text) else hid for hid, text in texts.items()}


def by_carrier_circuit_id(db: Session, vendor_hid: str, given: str) -> list[Circuit]:
    """Return the circuits a carrier gives an ID, as their primary or for a segment."""
    wanted = records.key(given)
    listed = select(CircuitCarrier.circuit_hid).where(
        CircuitCarrier.vendor_hid == vendor_hid, CircuitCarrier.carrier_circuit_id_key == wanted
    )
    return list(
        db.scalars(
            select(Circuit)
            .where(
                or_(
                    and_(
                        Circuit.carrier_hid == vendor_hid, Circuit.carrier_circuit_id_key == wanted
                    ),
                    Circuit.hid.in_(listed),
                )
            )
            .order_by(Circuit.hid)
            .limit(2)
        )
    )


def by_name(db: Session, name: str) -> list[Circuit]:
    """Return the circuits that are not retired and have a name, two at most."""
    return list(
        db.scalars(
            select(Circuit)
            .where(Circuit.name_key == records.key(name), Circuit.record_status != "retired")
            .order_by(Circuit.hid)
            .limit(2)
        )
    )


def by_enterprise_id(db: Session, text: str) -> Circuit | None:
    """Return the circuit with an enterprise circuit ID."""
    return db.scalar(select(Circuit).where(Circuit.enterprise_circuit_id_key == records.key(text)))


# --- what is worked out when a circuit is read ---------------------------------------


def _plain(number: Decimal) -> str:
    return format(number.normalize(), "f")


def _short(mbps: Decimal) -> str:
    """Write a speed short: a multiple of 1,000 in G, one below 1 in k, the rest in M."""
    if mbps >= THOUSAND and mbps % THOUSAND == 0:
        return f"{_plain(mbps / THOUSAND)}G"
    if mbps < 1:
        return f"{_plain(mbps * THOUSAND)}k"
    return f"{_plain(mbps)}M"


def speed(circuit: Circuit) -> str | None:
    """Return the speed of a circuit written short (P-146): `1G` for a port of 1,000 at its
    full rate, `1G / 200M` for one limited to 200 both ways, `1G / 200M / 20M` for 200
    down and 20 up. A circuit with no port speed has none."""
    port = circuit.port_mbps
    if port is None:
        return None
    down = port if circuit.down_mbps is None else circuit.down_mbps
    up = port if circuit.up_mbps is None else circuit.up_mbps
    if down == port and up == port:
        return _short(port)
    if down == up:
        return f"{_short(port)} / {_short(down)}"
    return f"{_short(port)} / {_short(down)} / {_short(up)}"


def rates_in_force(circuit: Circuit) -> dict[str, Effective]:
    """Return the rate in force each way: its own, or the full rate of its port, with the
    source `port`. A circuit with neither has none."""
    found: dict[str, Effective] = {}
    for name in RATES:
        own = getattr(circuit, name)
        if own is not None:
            found[name] = Effective(own, "own", None)
        elif circuit.port_mbps is not None:
            found[name] = Effective(circuit.port_mbps, "port", None)
        else:
            found[name] = NOTHING
    return found


def in_date(line: CircuitCost, day: date) -> bool:
    """Say whether a cost line is billed on a day: not before it starts, not after it ends."""
    return (line.starts_on is None or line.starts_on <= day) and (
        line.ends_on is None or day <= line.ends_on
    )


def monthly_cost(lines: Sequence[CircuitCost], day: date) -> Decimal:
    """Return what the lines billed on a day add up to: a circuit's monthly cost."""
    return sum((line.monthly_cost for line in lines if in_date(line, day)), Decimal("0.00"))


def cost_on(
    circuit: Circuit, lines: Sequence[CircuitCost], day: date, side: str | None = None
) -> Decimal:
    """Return what a circuit costs a month on a day: its lines billed that day where it is
    costed, and nothing where it is not. A draft is read only where drafts are shown, at
    what it will cost (P-362). `side` is the side whose dates decide: the side
    `cost_side` names unless given."""
    costed = circuits.costed_on(circuit, day, side)
    return monthly_cost(lines, day) if costed else Decimal("0.00")


def line_in_date_column(line: Any = CircuitCost, day: Any = None) -> ColumnElement[bool]:
    """Return, as SQL, whether a cost line is billed on a day, today unless given."""
    when = dialect.today() if day is None else day
    return and_(
        or_(line.starts_on.is_(None), line.starts_on <= when),
        or_(line.ends_on.is_(None), line.ends_on >= when),
    )


def hundredths_of_lines() -> ColumnElement[Any]:
    """Return, as SQL, the sum of the monthly cost of the lines a statement reads, in
    hundredths, and nought where there is none."""
    return func.coalesce(func.sum(type_coerce(CircuitCost.monthly_cost, BigInteger)), 0)


def as_money(hundredths: Any, times: int = 1) -> ColumnElement[Any]:
    """Return, as SQL, a whole number of hundredths times a number, as an amount."""
    whole = type_coerce(hundredths, BigInteger)
    return type_coerce(whole * times if times != 1 else whole, Scaled(2))


def lines_of(db: Session, hids: Collection[str]) -> dict[str, list[CircuitCost]]:
    """Return the cost lines of each circuit, by description."""
    found: dict[str, list[CircuitCost]] = {hid: [] for hid in hids}
    wanted = sorted(set(hids))
    for start in range(0, len(wanted), 500):
        for line in db.scalars(
            select(CircuitCost)
            .where(CircuitCost.circuit_hid.in_(wanted[start : start + 500]))
            .order_by(CircuitCost.description_key, CircuitCost.hid)
        ):
            found[line.circuit_hid].append(line)
    return found


def carriers_of(db: Session, hids: Collection[str]) -> dict[str, list[CircuitCarrier]]:
    """Return the segments of each circuit, each with its carrier, by priority."""
    found: dict[str, list[CircuitCarrier]] = {hid: [] for hid in hids}
    wanted = sorted(set(hids))
    for start in range(0, len(wanted), 500):
        for link in db.scalars(
            select(CircuitCarrier)
            .where(CircuitCarrier.circuit_hid.in_(wanted[start : start + 500]))
            .order_by(CircuitCarrier.priority, CircuitCarrier.hid)
        ):
            found[link.circuit_hid].append(link)
    return found


def devices_of(db: Session, hids: Collection[str]) -> dict[str, list[CircuitDevice]]:
    """Return the devices each circuit connects, the A side first."""
    found: dict[str, list[CircuitDevice]] = {hid: [] for hid in hids}
    wanted = sorted(set(hids))
    for start in range(0, len(wanted), 500):
        for link in db.scalars(
            select(CircuitDevice)
            .where(CircuitDevice.circuit_hid.in_(wanted[start : start + 500]))
            .order_by(CircuitDevice.side, CircuitDevice.created_at, CircuitDevice.hid)
        ):
            found[link.circuit_hid].append(link)
    return found


def connections_of(
    db: Session, field: str, hids: Collection[str]
) -> dict[str, list[tuple[CircuitDevice, Circuit]]]:
    """Return the circuits each item, or each device group, is connected to, by name.

    `field` is `item_hid` or `group_hid`. A retired circuit is listed too: the record of
    a device says where it was connected, and the circuit says that it is retired.
    """
    found: dict[str, list[tuple[CircuitDevice, Circuit]]] = {hid: [] for hid in hids}
    wanted = sorted(set(hids))
    column = getattr(CircuitDevice, field)
    for start in range(0, len(wanted), 500):
        rows = db.execute(
            select(CircuitDevice, Circuit)
            .join(Circuit, Circuit.hid == CircuitDevice.circuit_hid)
            .where(column.in_(wanted[start : start + 500]))
            .order_by(Circuit.name_key, Circuit.hid, CircuitDevice.hid)
        )
        for link, circuit in rows:
            found[getattr(link, field)].append((link, circuit))
    return found


def connections_listed(
    db: Session, field: str, hids: Collection[str]
) -> dict[str, list[dict[str, Any]]]:
    """Return what a page lists of the circuits each item, or each device group, is
    connected to, in the order of `connections_of`: the circuit's HID, name, enterprise
    circuit ID and status, and the side, the interface and the HID of the connection. Only
    those are read, and no record is made of each, where a page names some hundreds of
    them (P-326)."""
    found: dict[str, list[dict[str, Any]]] = {hid: [] for hid in hids}
    wanted = sorted(set(hids))
    column = getattr(CircuitDevice, field)
    for start in range(0, len(wanted), 500):
        rows = db.execute(
            select(
                column,
                Circuit.hid,
                Circuit.name,
                Circuit.enterprise_circuit_id,
                CircuitDevice.side,
                CircuitDevice.interface,
                CircuitDevice.hid,
                Circuit.record_status,
            )
            .select_from(CircuitDevice)
            .join(Circuit, Circuit.hid == CircuitDevice.circuit_hid)
            .where(column.in_(wanted[start : start + 500]))
            .order_by(Circuit.name_key, Circuit.hid, CircuitDevice.hid)
        )
        for holder, hid, name, enterprise_id, side, interface, link_hid, status in rows:
            found[holder].append(
                {
                    "hid": hid,
                    "name": name,
                    "enterprise_circuit_id": enterprise_id,
                    "side": side,
                    "interface": interface,
                    "link_hid": link_hid,
                    "record_status": status,
                }
            )
    return found


# --- checking a circuit --------------------------------------------------------------


def _mbps(name: str, value: Any) -> Decimal | None:
    """Return a speed in Mbps: more than zero, with at most two decimal places."""
    if value is None:
        return None
    if (
        isinstance(value, bool)
        or not isinstance(value, Decimal)
        or not value.is_finite()
        or value <= 0
        or value >= FASTEST
        or value != value.quantize(HUNDREDTH)
    ):
        raise Invalid(
            f"{name} is not acceptable",
            {name: "a number of Mbps more than zero, with at most two decimal places"},
        )
    return value


def _weight(value: Any) -> Decimal | None:
    if value is None:
        return None
    if (
        isinstance(value, bool)
        or not isinstance(value, Decimal)
        or not value.is_finite()
        or value < 0
        or value >= DEAREST
        or value != value.quantize(HUNDREDTH)
    ):
        raise Invalid(
            "support_weight is not acceptable",
            {"support_weight": "a number that is not negative, with at most two decimal places"},
        )
    return value


def _money(name: str, value: Any) -> Decimal:
    """Return an amount of money a month: below zero for a credit."""
    if (
        isinstance(value, bool)
        or not isinstance(value, Decimal)
        or not value.is_finite()
        or abs(value) >= DEAREST
        or value != value.quantize(HUNDREDTH)
    ):
        raise Invalid(
            f"{name} is not acceptable",
            {name: "an amount with at most two decimal places; below zero for a credit"},
        )
    return value


def _choice(db: Session, list_name: str, value: Any, field: str, held: str | None) -> str | None:
    """Return a value of an editable list, as the list spells it. One a record holds
    already is kept as it is, so that a value made inactive since stays where it is."""
    given = records.clean(value, field)
    if given is None:
        return None
    if not isinstance(given, str):
        raise Invalid(f"{field} is not acceptable", {field: f"a value of the {list_name} list"})
    if held is not None and records.key(given) == held:
        return held
    return choices.checked(db, list_name, given, field)


def _twin_enterprise_id(db: Session, key: str, own: str | None) -> None:
    twin = db.scalar(
        select(Circuit).where(Circuit.enterprise_circuit_id_key == key, Circuit.hid != (own or ""))
    )
    if twin is not None:
        raise Conflict(
            f"there is already a circuit with the enterprise circuit ID "
            f"{twin.enterprise_circuit_id}: {twin.name}",
            {"enterprise_circuit_id": "another circuit has this enterprise circuit ID"},
            Existing(RECORD_TYPE, twin.hid, label(twin)),
        )


def check_carrier_circuit_id(
    db: Session, vendor_hid: str, key: str, circuit_hid: str | None = None
) -> None:
    """Refuse a carrier's ID that the carrier gives another circuit, as its primary or
    for a segment of it, without regard to case (P-148).

    `circuit_hid` is the circuit the ID is for, as its own or as a segment's: the two may
    be one ID, since it is the same circuit (P-347). The caller holds the one writer's
    place, so that nobody gives the ID away meanwhile.
    """
    own = circuit_hid or ""
    primary = db.scalar(
        select(Circuit).where(
            Circuit.carrier_hid == vendor_hid,
            Circuit.carrier_circuit_id_key == key,
            Circuit.hid != own,
        )
    )
    listed = db.scalar(
        select(CircuitCarrier).where(
            CircuitCarrier.vendor_hid == vendor_hid,
            CircuitCarrier.carrier_circuit_id_key == key,
            CircuitCarrier.circuit_hid != own,
        )
    )
    other = primary.hid if primary is not None else listed.circuit_hid if listed else None
    if other is not None:
        twin = primary if primary is not None else db.get(Circuit, other)
        named = label(twin) if twin is not None else other
        raise Conflict(
            f"this carrier gives circuit {named} this ID already",
            {"carrier_circuit_id": "the carrier gives another circuit this ID"},
            Existing(RECORD_TYPE, other, named),
        )


def _vendors_named(db: Session, circuit_hid: str, but: str | None = None) -> set[str]:
    """Return the vendors that the segments of a circuit name, each once."""
    return set(
        db.scalars(
            select(CircuitCarrier.vendor_hid).where(
                CircuitCarrier.circuit_hid == circuit_hid, CircuitCarrier.hid != (but or "")
            )
        )
    )


def _lines_naming(db: Session, circuit_hid: str, vendor_hid: str) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(CircuitCost)
            .where(CircuitCost.circuit_hid == circuit_hid, CircuitCost.vendor_hid == vendor_hid)
        )
        or 0
    )


def _network(db: Session, value: Any, circuit: Circuit | None) -> str | None:
    """Return the carrier network a Z side is to name: a circuit group of the kind
    `network`, not retired when it is named, and never a collection (P-320). One the
    circuit names already is not looked at again."""
    hid = value or None
    if hid is None or (circuit is not None and circuit.z_group_hid == hid):
        return hid
    # Checked against the group, which is neither retired nor made a collection while a
    # circuit names it: nobody may be changing it between the look and the write.
    dialect.hold_other_writers(db)
    group = db.get(CircuitGroup, hid) if isinstance(hid, str) else None
    if group is None:
        raise Invalid(
            "there is no such network", {"z_group_hid": f"there is no circuit group {hid}"}
        )
    if group.kind != circuits.NETWORK:
        raise Invalid(
            f"{group.name} is a collection of circuits, not a network",
            {"z_group_hid": "a Z side names a circuit group of the kind network"},
        )
    if records.refuses_retired(group, "network"):
        raise Invalid(
            f"the network {group.name} is retired", {"z_group_hid": "this network is retired"}
        )
    return hid


def _checked(
    db: Session, fields: dict[str, Any], circuit: Circuit | None, *, retiring: bool = False
) -> dict[str, Any]:
    """Return the values to store for fields, checked against the circuit as it will be.
    With `retiring`, the circuit is to be retired, as the retire route asks."""
    values: dict[str, Any] = {"record_status": records.RETIRED} if retiring else {}
    if "name" in fields:
        name = records.clean(fields["name"], "name", circuit)
        if name is None:
            raise Invalid("the name is not acceptable", {"name": "must not be blank"})
        values["name"], values["name_key"] = name, records.key(name)
    if "enterprise_circuit_id" in fields:
        given = records.clean(fields["enterprise_circuit_id"], "enterprise_circuit_id", circuit)
        values["enterprise_circuit_id"] = given
        values["enterprise_circuit_id_key"] = records.key(given) if given else None
    for name in TEXTS:
        if name in fields:
            values[name] = records.clean(fields[name], name, circuit)
    if "circuit_type" in fields:
        held = circuit.circuit_type if circuit is not None else None
        values["circuit_type"] = _choice(
            db, TYPE_LIST, fields["circuit_type"], "circuit_type", held
        )
    for name in SPEEDS:
        if name in fields:
            values[name] = _mbps(name, fields[name])
    for side in SIDES:
        field = f"{side}_location_hid"
        if field in fields:
            if fields[field] and (circuit is None or getattr(circuit, field) != fields[field]):
                # Checked against the location, which is retired only while no circuit
                # has a side there: nobody may be retiring it between the look and the write.
                dialect.hold_other_writers(db)
            values[field] = records.linked(db, Location, field, fields[field], circuit, "location")
    if "z_group_hid" in fields:
        values["z_group_hid"] = _network(db, fields["z_group_hid"], circuit)
    if "cost_side" in fields:
        values["cost_side"] = records.checked_choice(fields["cost_side"], SIDES, "cost_side")
    if "carrier_hid" in fields:
        values["carrier_hid"] = records.linked(
            db, Vendor, "carrier_hid", fields["carrier_hid"], circuit, "vendor"
        )
    if "carrier_circuit_id" in fields:
        given = records.clean(fields["carrier_circuit_id"], "carrier_circuit_id", circuit)
        values["carrier_circuit_id"] = given
        values["carrier_circuit_id_key"] = records.key(given) if given else None
    for name in DATES:
        if name in fields:
            values[name] = records.checked_day(name, fields[name])
    if "production" in fields:
        values["production"] = records.checked_truth("production", fields["production"])
    if "support_weight" in fields:
        values["support_weight"] = _weight(fields["support_weight"])
    if "owner_hid" in fields:
        # A retired owner keeps what refers to it (P-311).
        values["owner_hid"] = records.linked(
            db, Owner, "owner_hid", fields["owner_hid"], circuit, "owner", kept=True
        )
    if "record_status" in fields:
        values["record_status"] = records.checked_status(fields["record_status"])

    def final(name: str) -> Any:
        return values.get(name, getattr(circuit, name) if circuit is not None else None)

    _check_whole(db, values, circuit, final)
    return values


def _check_whole(db: Session, values: dict[str, Any], circuit: Circuit | None, final: Any) -> None:
    """Hold a circuit as it will be to the rules that tie its fields together."""
    if final("a_location_hid") is None and final("z_location_hid") is None:
        why = "at least one side of a circuit is a location"
        raise Invalid(why, {"a_location_hid": why, "z_location_hid": why})
    if final("z_location_hid") is not None and final("z_group_hid") is not None:
        why = "a Z side names a location or a network, not both"
        raise Invalid(why, {"z_location_hid": why, "z_group_hid": why})
    for side in SIDES:
        # A Z side that names a network says where it ends by that (P-320).
        reached = final("z_group_hid") if side == "z" else None
        ends = final(f"{side}_location_hid") or reached or final(f"{side}_note")
        if ends is None:
            what = "location" if side == "a" else "location and no network"
            raise Invalid(
                f"the {side.upper()} side says where it ends",
                {f"{side}_note": f"a side with no {what} has a note of where it ends"},
            )
    port = final("port_mbps")
    for rate in RATES:
        given = final(rate)
        if given is not None and port is None:
            raise Invalid(f"{rate} needs the port speed", {rate: "a rate needs port_mbps"})
        if given is not None and given > port:
            raise Invalid(f"{rate} is above the port speed", {rate: "not more than port_mbps"})
    _check_dates(final)
    _check_disconnection(db, values, circuit, final)
    carrier = final("carrier_hid")
    if final("carrier_circuit_id") is not None and carrier is None:
        raise Invalid(
            "a carrier's ID needs its carrier",
            {"carrier_circuit_id": "the ID a carrier gives needs carrier_hid"},
        )
    own = circuit.hid if circuit is not None else None
    if values.get("enterprise_circuit_id_key"):
        dialect.hold_other_writers(db)
        _twin_enterprise_id(db, values["enterprise_circuit_id_key"], own)
    changed_carrier = "carrier_hid" in values and (
        circuit is None or circuit.carrier_hid != values["carrier_hid"]
    )
    if (
        circuit is not None
        and changed_carrier
        and circuit.carrier_hid is not None
        # A carrier that a segment names stays one of the circuit's.
        and circuit.carrier_hid not in _vendors_named(db, circuit.hid)
        and _lines_naming(db, circuit.hid, circuit.carrier_hid)
    ):
        raise Invalid(
            "a cost line names the carrier that would be replaced",
            {
                "carrier_hid": "a cost line is billed by the primary carrier by name; "
                "give it another carrier, or a blank one, first"
            },
        )
    key = final("carrier_circuit_id_key")
    if key and carrier and (changed_carrier or "carrier_circuit_id_key" in values):
        dialect.hold_other_writers(db)
        check_carrier_circuit_id(db, carrier, key, own)
    brought_back = (
        circuit is not None
        and circuit.record_status == "retired"
        and values.get("record_status") in ("draft", "active")
    )
    if brought_back:
        dialect.hold_other_writers(db)
        for side in SIDES:
            location = db.get(Location, final(f"{side}_location_hid") or "")
            if location is not None and location.record_status == "retired":
                raise Invalid(
                    f"{location.name}, where the {side.upper()} side is, is retired",
                    {"record_status": "give that side another location, or none, with the change"},
                )
        network = db.get(CircuitGroup, final("z_group_hid") or "")
        if network is not None and network.record_status == "retired":
            raise Invalid(
                f"{network.name}, the carrier network the Z side reaches, is retired",
                {
                    "record_status": f"bring {network.name} back first, or give the Z side "
                    "another network, or none, with the change"
                },
            )


def _check_disconnection(
    db: Session, values: dict[str, Any], circuit: Circuit | None, final: Any
) -> None:
    """Hold a retired circuit to its cost side's disconnection (P-380): a circuit that is
    not a draft is retired on that day or after, and a retired circuit's day is not moved
    to one to come. A circuit retired so before 0.9.26 stays as it is. A row of a file
    that makes one retired is taken, and its notes ask for the date to be corrected."""
    if final("record_status") != records.RETIRED:
        return
    side = final("cost_side")
    dated = SimpleNamespace(cost_side=side, **{name: final(name) for name in DATES})
    _, day = circuits.deciding_dates(dated)
    if day is None or day <= today(db):
        return
    if circuit is None:
        if records.noted_in_file(
            f"the circuit is retired and disconnected on {day}, a day to come: correct the date"
        ):
            return
    elif circuit.record_status == "draft":
        return
    elif circuit.record_status == records.RETIRED:
        if circuits.deciding_dates(circuit)[1] == day:
            return
        read = ["cost_side", f"{side}_disconnected_on"]
        if side == "z" and final("z_disconnected_on") is None:
            read.append("a_disconnected_on")
        why = "the circuit is retired: bring it back first"
        moved = [name for name in read if name in values and values[name] != getattr(circuit, name)]
        raise Invalid(why, dict.fromkeys(moved, why))
    why = f"the circuit is disconnected on {day}: retire it on that day or after"
    raise Invalid(why, {"record_status": why})


def _check_dates(final: Any) -> None:
    """Hold each side's dates to their order, on what is in force (P-320): no activation
    before the installation, no disconnection before the activation or, where it has
    none, before the installation. A blank date of the Z side is the A side's, so a
    change of an A side's date may be refused at the Z side's field it puts out of order.
    """
    dated = SimpleNamespace(**{name: final(name) for name in DATES})
    for side in SIDES:
        installed, activated, disconnected = circuits.side_dates(dated, side)
        subject, whose = ("it", "") if side == "a" else ("the Z side", IN_FORCE)
        if installed is not None and activated is not None and activated < installed:
            raise Invalid(
                "the dates are not acceptable",
                {
                    f"{side}_activated_on": f"must not be before the day {subject} was "
                    f"installed{whose}"
                },
            )
        began = activated if activated is not None else installed
        if began is not None and disconnected is not None and disconnected < began:
            raise Invalid(
                "the dates are not acceptable",
                {
                    f"{side}_disconnected_on": f"must not be before the day {subject} was "
                    f"activated, or installed{whose}"
                },
            )


# --- changing a circuit --------------------------------------------------------------


def create_circuit(db: Session, context: AuditContext, fields: dict[str, Any]) -> Circuit:
    """Create a circuit. One that names no side to count at is given the setting's."""
    labels = fields.pop("tags", None) or []
    given = {"name": None, "a_location_hid": None, "z_location_hid": None, **fields}
    if given.get("cost_side") is None:
        # The one value a setting gives once, when the circuit is made (P-150).
        given["cost_side"] = settings.value(db, "circuit_cost_side")
    if given.get("production") is None:
        given["production"] = True
    circuit = Circuit(**_checked(db, given, None))
    records.created(
        db,
        context,
        RECORD_TYPE,
        circuit,
        FIELDS,
        then=lambda: tags.set_labels(db, RECORD_TYPE, circuit.hid, labels),
    )
    return circuit


def update_circuit(
    db: Session, context: AuditContext, hid: str, row_version: int, fields: dict[str, Any]
) -> Circuit:
    """Change a circuit. A change of the setting `circuit_cost_side` changes no circuit."""
    circuit = get_circuit(db, hid)
    records.refuse_stale(circuit, row_version)
    has_tags = "tags" in fields
    labels = fields.pop("tags", None) or []
    values = _checked(db, fields, circuit)
    tag_change = tags.set_labels(db, RECORD_TYPE, hid, labels) if has_tags else []
    records.apply(db, context, RECORD_TYPE, circuit, row_version, values, tag_change)
    return circuit


def retire_circuit(db: Session, context: AuditContext, hid: str, row_version: int) -> Circuit:
    """Retire a circuit. Its parts and its groups stay on record, and it takes no new part."""
    circuit = get_circuit(db, hid)
    records.refuse_stale(circuit, row_version)
    values = _checked(db, {}, circuit, retiring=True)
    records.apply(db, context, RECORD_TYPE, circuit, row_version, values, action="retire")
    return circuit


# --- the parts of a circuit ----------------------------------------------------------


def _open(db: Session, hid: str) -> Circuit:
    """Return a circuit that may take a new part: one that is not retired."""
    circuit = get_circuit(db, hid)
    # A retired circuit keeps its parts, which a file of them holds (P-311).
    if records.refuses_retired(circuit, "circuit", kept=True):
        raise Invalid(
            "the circuit is retired",
            {"circuit_hid": "a retired circuit takes no new part; bring it back first"},
        )
    return circuit


def _priority(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= MAX_PRIORITY:
        raise Invalid(
            "the priority is not acceptable",
            {"priority": f"a whole number from 1, the first listed, to {MAX_PRIORITY}"},
        )
    return value


def _stays(part: Any, fields: dict[str, Any], names: Sequence[str], what: str) -> None:
    """Refuse a change of what a part of a circuit is of: it stays with it."""
    for name in names:
        if name in fields and (fields[name] or None) != getattr(part, name):
            raise Invalid(
                f"a {what} stays with what it is of",
                {name: f"remove this {what} and add the other in its place"},
            )


def _removed(db: Session, context: AuditContext, record_type: str, part: Any, names: Any) -> None:
    """Remove a part outright, with an audit event that holds what it was."""
    audit.record(
        db,
        context,
        "delete",
        record_type,
        part.hid,
        [
            change(name, records.jsonable(getattr(part, name), name), None)
            for name in names
            if getattr(part, name) is not None
        ],
    )
    db.delete(part)
    db.flush()


# --- carriers: the segments of a circuit's path (P-347) ------------------------------


def get_carrier(db: Session, circuit_hid: str, link_hid: str) -> CircuitCarrier:
    """Return one segment of one circuit."""
    get_circuit(db, circuit_hid)
    link = db.get(CircuitCarrier, link_hid)
    if link is None or link.circuit_hid != circuit_hid:
        raise NotFound(f"there is no segment {link_hid} of this circuit")
    return link


def find_carrier(
    db: Session, circuit_hid: str | None, vendor_hid: str, row: Mapping[str, Any]
) -> CircuitCarrier | None:
    """Return the segment that a row of a file means, by its `carrier_circuit_id`, `role`
    and `side`: the one its carrier gives that ID, and then the one segment of the circuit
    that has this carrier, role and side, where either that one or the row has no ID.

    An ID finds no segment of another circuit than the one that is named.
    """
    given, role = row.get("carrier_circuit_id"), row.get("role")
    if given:
        found = db.scalar(
            select(CircuitCarrier).where(
                CircuitCarrier.vendor_hid == vendor_hid,
                CircuitCarrier.carrier_circuit_id_key == records.key(given),
            )
        )
        if found is not None and circuit_hid in (None, found.circuit_hid):
            return found
    if circuit_hid is None or role is None:
        return None
    wanted = (vendor_hid, records.key(role), records.key(row.get("side") or ""))
    alike = [
        link
        for link in carriers_of(db, [circuit_hid])[circuit_hid]
        if (link.vendor_hid, records.key(link.role), link.side or "") == wanted
    ]
    if len(alike) == 1 and (not given or alike[0].carrier_circuit_id is None):
        return alike[0]
    return None


def _segment_side(value: Any) -> str | None:
    """Return the side a segment is at, blank being neither."""
    side = records.clean(value, "side")
    return None if side is None else records.checked_choice(side, SIDES, "side")


def _check_segment(
    db: Session, circuit_hid: str, values: dict[str, Any], beside: Sequence[CircuitCarrier]
) -> None:
    """Refuse a segment as it will be where nothing tells it from another of its circuit,
    `beside` being the others (P-347), and an ID that its carrier gives another segment or
    another circuit."""
    vendor_hid, key = values["vendor_hid"], values["carrier_circuit_id_key"]
    for other in beside:
        if other.vendor_hid != vendor_hid:
            continue
        theirs = other.carrier_circuit_id_key
        if key is not None and key == theirs:
            raise Conflict(
                "this carrier gives another segment of the circuit this ID already",
                {"carrier_circuit_id": "another segment of the circuit has this ID"},
            )
        alike = (other.role, other.side) == (values["role"], values["side"])
        if alike and (key is None or theirs is None):
            raise Conflict(
                "the circuit has a segment of this carrier, role and side already",
                {
                    "carrier_circuit_id": "give the ID that tells this segment from the other"
                    if key is None
                    else "the other segment has no ID to tell it by; give it one first"
                },
            )
    if key is not None:
        check_carrier_circuit_id(db, vendor_hid, key, circuit_hid)


def add_carrier(
    db: Session, context: AuditContext, circuit_hid: str, fields: dict[str, Any]
) -> CircuitCarrier:
    """Record a segment of a circuit's path: its carrier, the circuit's primary one where
    none is named, its role, the side it is at and the ID the carrier gives it. Left out,
    its priority is one more than the highest."""
    # Checked against the segments of every circuit, so nobody may be changing them.
    dialect.hold_other_writers(db)
    circuit = _open(db, circuit_hid)
    named = fields.get("vendor_hid") or circuit.carrier_hid
    vendor_hid = records.linked(db, Vendor, "vendor_hid", named, None, "vendor")
    if vendor_hid is None:
        raise Invalid(
            "a segment has a carrier",
            {"vendor_hid": "must not be blank, as the circuit has no primary carrier"},
        )
    role = _choice(db, ROLE_LIST, fields.get("role"), "role", None)
    if role is None:
        raise Invalid("a segment has a role", {"role": f"a value of the {ROLE_LIST} list"})
    given = records.clean(fields.get("carrier_circuit_id"), "carrier_circuit_id")
    values = {
        "vendor_hid": vendor_hid,
        "role": role,
        "side": _segment_side(fields.get("side")),
        "carrier_circuit_id": given,
        "carrier_circuit_id_key": records.key(given) if given else None,
    }
    beside = carriers_of(db, [circuit.hid])[circuit.hid]
    _check_segment(db, circuit.hid, values, beside)
    priority = (
        _priority(fields["priority"])
        if fields.get("priority") is not None
        else min(1 + max((other.priority for other in beside), default=0), MAX_PRIORITY)
    )
    link = CircuitCarrier(
        circuit_hid=circuit.hid,
        **values,
        priority=priority,
        notes=records.clean(fields.get("notes"), "notes"),
    )
    records.created(db, context, CARRIER_TYPE, link, CARRIER_FIELDS)
    return link


def _lines_left(db: Session, link: CircuitCarrier) -> int:
    """Return how many cost lines name the carrier of a segment that the circuit would not
    have without it, as its primary one or as another segment's."""
    circuit = get_circuit(db, link.circuit_hid)
    kept = {circuit.carrier_hid, *_vendors_named(db, circuit.hid, link.hid)}
    return 0 if link.vendor_hid in kept else _lines_naming(db, circuit.hid, link.vendor_hid)


def update_carrier(
    db: Session,
    context: AuditContext,
    circuit_hid: str,
    link_hid: str,
    row_version: int | None,
    fields: dict[str, Any],
) -> CircuitCarrier:
    """Change a segment of a circuit: its carrier, its role, its side, its ID, its place
    in the list or its notes. It stays with its circuit."""
    dialect.hold_other_writers(db)
    link = get_carrier(db, circuit_hid, link_hid)
    records.refuse_stale(link, row_version)
    _stays(link, fields, ("circuit_hid",), "segment")
    values: dict[str, Any] = {}
    if "vendor_hid" in fields and fields["vendor_hid"] != link.vendor_hid:
        vendor_hid = records.linked(db, Vendor, "vendor_hid", fields["vendor_hid"], None, "vendor")
        if vendor_hid is None:
            raise Invalid("a segment has a carrier", {"vendor_hid": "must not be blank"})
        if _lines_left(db, link):
            raise Invalid(
                "a cost line names this carrier",
                {"vendor_hid": "a cost line is billed by this carrier; give it another first"},
            )
        values["vendor_hid"] = vendor_hid
    if "role" in fields:
        role = _choice(db, ROLE_LIST, fields["role"], "role", link.role)
        if role is None:
            raise Invalid("a segment has a role", {"role": f"a value of the {ROLE_LIST} list"})
        values["role"] = role
    if "side" in fields:
        values["side"] = _segment_side(fields["side"])
    if "carrier_circuit_id" in fields:
        given = records.clean(fields["carrier_circuit_id"], "carrier_circuit_id", link)
        values["carrier_circuit_id"] = given
        values["carrier_circuit_id_key"] = records.key(given) if given else None
    if "priority" in fields:
        values["priority"] = _priority(fields["priority"])
    if "notes" in fields:
        values["notes"] = records.clean(fields["notes"], "notes", link)
    told_by = ("vendor_hid", "role", "side", "carrier_circuit_id_key")
    final = {name: values.get(name, getattr(link, name)) for name in told_by}
    if any(final[name] != getattr(link, name) for name in told_by):
        listed = carriers_of(db, [circuit_hid])[circuit_hid]
        _check_segment(db, circuit_hid, final, [one for one in listed if one is not link])
    records.apply(db, context, CARRIER_TYPE, link, row_version, values)
    return link


def remove_carrier(db: Session, context: AuditContext, circuit_hid: str, link_hid: str) -> None:
    """Remove a segment of a circuit that was a mistake. One whose carrier a cost line
    names is not removed while the circuit has that carrier by this segment alone."""
    dialect.hold_other_writers(db)
    link = get_carrier(db, circuit_hid, link_hid)
    named = _lines_left(db, link)
    if named:
        raise Conflict(
            f"{named} cost {'line names' if named == 1 else 'lines name'} this carrier; "
            "give them another carrier, or remove them, first",
            {"vendor_hid": "a cost line is billed by this carrier"},
        )
    _removed(db, context, CARRIER_TYPE, link, CARRIER_FIELDS)


# --- cost lines ----------------------------------------------------------------------


def get_cost(db: Session, circuit_hid: str, line_hid: str) -> CircuitCost:
    """Return one cost line of one circuit."""
    get_circuit(db, circuit_hid)
    line = db.get(CircuitCost, line_hid)
    if line is None or line.circuit_hid != circuit_hid:
        raise NotFound(f"there is no cost line {line_hid} of this circuit")
    return line


def find_cost(db: Session, circuit_hid: str, description: str) -> CircuitCost | None:
    """Return the line of a circuit with a description."""
    return db.scalar(
        select(CircuitCost).where(
            CircuitCost.circuit_hid == circuit_hid,
            CircuitCost.description_key == records.key(description),
        )
    )


def _checked_cost(
    db: Session, circuit: Circuit, fields: dict[str, Any], line: CircuitCost | None
) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if "description" in fields:
        # A cost line's is its name, on one line.
        description = records.clean(fields["description"], "description", line, lines=False)
        if description is None:
            raise Invalid("a cost line has a description", {"description": "must not be blank"})
        twin = find_cost(db, circuit.hid, description)
        if twin is not None and (line is None or twin.hid != line.hid):
            raise Conflict(
                f"the circuit has a line {twin.description} already",
                {"description": "another line of this circuit has this description"},
            )
        values["description"], values["description_key"] = description, records.key(description)
    if "monthly_cost" in fields:
        if fields["monthly_cost"] is None:
            raise Invalid("a cost line has a monthly cost", {"monthly_cost": "must not be blank"})
        values["monthly_cost"] = _money("monthly_cost", fields["monthly_cost"])
    if "vendor_hid" in fields:
        hid = fields["vendor_hid"] or None
        carriers = {circuit.carrier_hid, *_vendors_named(db, circuit.hid)} - {None}
        if hid is not None and (line is None or hid != line.vendor_hid) and hid not in carriers:
            vendor = db.get(Vendor, hid)
            named = vendor.name if vendor is not None else f"the vendor {hid}, which is not there,"
            raise Invalid(
                "the vendor is not a carrier of the circuit",
                {
                    "vendor_hid": f"{named} is neither the circuit's primary carrier nor one "
                    "of its other carriers; blank is the primary carrier"
                },
            )
        values["vendor_hid"] = hid
    for name in ("starts_on", "ends_on"):
        if name in fields:
            values[name] = records.checked_day(name, fields[name])
    if "notes" in fields:
        values["notes"] = records.clean(fields["notes"], "notes", line)
    starts = values.get("starts_on", line.starts_on if line is not None else None)
    ends = values.get("ends_on", line.ends_on if line is not None else None)
    records.checked_span(starts, ends)
    return values


def add_cost(
    db: Session, context: AuditContext, circuit_hid: str, fields: dict[str, Any]
) -> CircuitCost:
    """Add a line of what a carrier bills for a circuit each month. A credit is below zero."""
    # Checked against the other lines and the carriers of the circuit.
    dialect.hold_other_writers(db)
    circuit = _open(db, circuit_hid)
    given = {"description": None, "monthly_cost": None, **fields}
    line = CircuitCost(circuit_hid=circuit.hid, **_checked_cost(db, circuit, given, None))
    records.created(db, context, COST_TYPE, line, COST_FIELDS)
    return line


def update_cost(
    db: Session,
    context: AuditContext,
    circuit_hid: str,
    line_hid: str,
    row_version: int | None,
    fields: dict[str, Any],
) -> CircuitCost:
    """Change a cost line. One that was billed for a time is given an end."""
    dialect.hold_other_writers(db)
    line = get_cost(db, circuit_hid, line_hid)
    records.refuse_stale(line, row_version)
    _stays(line, fields, ("circuit_hid",), "cost line")
    circuit = get_circuit(db, circuit_hid)
    records.apply(
        db, context, COST_TYPE, line, row_version, _checked_cost(db, circuit, fields, line)
    )
    return line


def remove_cost(db: Session, context: AuditContext, circuit_hid: str, line_hid: str) -> None:
    """Remove a cost line that was a mistake. The audit event holds what it was."""
    _removed(db, context, COST_TYPE, get_cost(db, circuit_hid, line_hid), COST_FIELDS)


# --- devices -------------------------------------------------------------------------


def get_device(db: Session, circuit_hid: str, link_hid: str) -> CircuitDevice:
    """Return one device of one circuit."""
    get_circuit(db, circuit_hid)
    link = db.get(CircuitDevice, link_hid)
    if link is None or link.circuit_hid != circuit_hid:
        raise NotFound(f"there is no device {link_hid} of this circuit")
    return link


def find_device(db: Session, circuit_hid: str, field: str, hid: str) -> CircuitDevice | None:
    """Return the connection of one item, or one group, to one circuit."""
    return db.scalar(
        select(CircuitDevice).where(
            CircuitDevice.circuit_hid == circuit_hid, getattr(CircuitDevice, field) == hid
        )
    )


def _holder(given: dict[str, Any]) -> tuple[str, Any, str]:
    named = [name for name in DEVICE_HOLDERS if given.get(name)]
    if len(named) != 1:
        raise Invalid(
            "a device is one item or one device group",
            dict.fromkeys(named or DEVICE_HOLDERS, "exactly one of item_hid and group_hid"),
        )
    model, what = DEVICE_HOLDERS[named[0]]
    return named[0], model, what


def _interface(value: Any, link: CircuitDevice | None) -> dict[str, str | None]:
    """Return the name of an interface as it is typed, and the form it is compared in
    (P-331)."""
    name = records.clean(value, "interface", link)
    return {"interface": name, "interface_key": interfaces.key(name) if name else None}


def add_devices(
    db: Session, context: AuditContext, circuit_hid: str, devices: Sequence[dict[str, Any]]
) -> list[CircuitDevice]:
    """Connect items and device groups to a circuit, each on a side and, where it is
    given, at the interface the circuit lands on, all together.

    A device is connected to a circuit once, and a retired one is connected to nothing
    new. Two circuits may land on one interface.
    """
    dialect.hold_other_writers(db)
    circuit = _open(db, circuit_hid)
    if not devices:
        raise Invalid("there is nothing to connect", {"devices": "name at least one device"})
    if len(devices) > settings.MOST_ITEMS_PER_REQUEST:
        raise Invalid(
            "too many devices at once",
            {"devices": f"at most {settings.MOST_ITEMS_PER_REQUEST:,} in one request"},
        )
    made: list[CircuitDevice] = []
    taken: set[tuple[str, str]] = set()
    for given in devices:
        field, model, what = _holder(given)
        hid = given[field]
        holder = db.get(model, hid) if isinstance(hid, str) else None
        if holder is None:
            raise Invalid(f"there is no such {what}", {field: f"there is no {what} {hid}"})
        # A retired item or group stays a device of the circuits it was (P-311).
        if records.refuses_retired(holder, what, kept=True):
            raise Invalid(f"the {what} is retired", {field: f"this {what} is retired"})
        if (field, hid) in taken or find_device(db, circuit.hid, field, hid) is not None:
            raise Conflict(
                f"this {what} is connected to the circuit already",
                {field: f"a {what} is connected to a circuit once"},
            )
        taken.add((field, hid))
        link = CircuitDevice(
            circuit_hid=circuit.hid,
            **{field: hid},
            side=records.checked_choice(given.get("side"), SIDES, "side"),
            **_interface(given.get("interface"), None),
            notes=records.clean(given.get("notes"), "notes"),
        )
        records.created(db, context, DEVICE_TYPE, link, DEVICE_FIELDS)
        made.append(link)
    return made


def update_device(
    db: Session,
    context: AuditContext,
    circuit_hid: str,
    link_hid: str,
    row_version: int | None,
    fields: dict[str, Any],
) -> CircuitDevice:
    """Change the side of a device of a circuit, its interface or its notes. The device
    stays."""
    link = get_device(db, circuit_hid, link_hid)
    _stays(link, fields, ("circuit_hid", *DEVICE_HOLDERS), "device")
    values: dict[str, Any] = {}
    if "side" in fields:
        values["side"] = records.checked_choice(fields["side"], SIDES, "side")
    if "interface" in fields:
        values.update(_interface(fields["interface"], link))
    if "notes" in fields:
        values["notes"] = records.clean(fields["notes"], "notes", link)
    records.apply(db, context, DEVICE_TYPE, link, row_version, values)
    return link


def remove_device(db: Session, context: AuditContext, circuit_hid: str, link_hid: str) -> None:
    """Remove a device of a circuit that was a mistake, or that was taken out."""
    _removed(db, context, DEVICE_TYPE, get_device(db, circuit_hid, link_hid), DEVICE_FIELDS)


def hand_over(db: Session, context: AuditContext, old_hid: str, new_hid: str) -> None:
    """Give the item that took another's place the circuits that item was connected to,
    on the same side and at the same interface, in the change that replaces it (P-147).

    The connections of a retired circuit stay as they were: such a circuit takes no new
    part. Where the new item is connected to the circuit already, the old item's
    connection is removed, since a device is connected to a circuit once.
    """
    for link, circuit in connections_of(db, "item_hid", [old_hid])[old_hid]:
        if circuit.record_status == "retired":
            continue
        if find_device(db, circuit.hid, "item_hid", new_hid) is not None:
            _removed(db, context, DEVICE_TYPE, link, DEVICE_FIELDS)
            continue
        records.apply(db, context, DEVICE_TYPE, link, None, {"item_hid": new_hid})
