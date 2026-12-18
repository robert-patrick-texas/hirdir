"""External systems, and the registrations of items and device groups with them.

An external system is another tool that knows what the inventory holds: a monitoring
system, an SDN controller, a cloud service. Its `integration` says how far hirdir works
with it (P-341): a `general` one is named and no more, a `linked` one shows as a link on
the records it relates to (`hirdir.domain.links_out`), and items and device groups are
registered with a `registered` one. A registration says that one item or one
group is known there, and by what key. It is on the record it was made for: a stack
that is registered as one device is registered as the stack, and not as its members.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import case, exists, func, or_, select
from sqlalchemy.orm import Session, aliased

from hirdir import clock, ids
from hirdir.auth.roles import Role
from hirdir.db import dialect
from hirdir.db.models import (
    DeviceGroup,
    DeviceGroupMember,
    ExternalId,
    ExternalSystem,
    Item,
    Registration,
    Vendor,
)
from hirdir.domain import audit, boxes, choices, health, items, records, settings
from hirdir.domain.audit import AuditContext, change
from hirdir.domain.errors import (
    AnotherKind,
    Conflict,
    Existing,
    Invalid,
    NoSuchRecord,
    NotAllowed,
    NotFound,
)

RECORD_TYPE = "external_system"
REGISTRATION_TYPE = "registration"
# The kind of a system is a value of an editable list (P-170), loaded with monitoring,
# config_backup, access_control, sdn_controller, cloud_service, dns, discovery and other.
KIND_LIST = "system_kind"
OTHER = "other"
# `not_reported` is given by an import that is everything its system reports, to what it
# does not name (P-248); a person sets it back to either of the others as any status.
STATUSES = ("registered", "pending", "removed", "not_reported")
REGISTERED, PENDING, REMOVED, NOT_REPORTED = STATUSES
# The state that people set in a system for a record, in the words of the shared format,
# which only the system's report gives (P-389). It is shown, and read by no rule.
OWN_STATES = ("enabled", "maintenance", "ping", "disabled", "retired")
FIELDS = (
    "name",
    "short_name",
    "kind",
    "integration",
    "identifies",
    "shows_on",
    "vendor_hid",
    "link_template",
    "url",
    "notes",
    "record_status",
)
# How far hirdir works with a system, each with all that the one before it has (P-341).
INTEGRATIONS = ("general", "linked", "registered")
GENERAL, LINKED, WITH_REGISTRATIONS = INTEGRATIONS
# What a system knows a thing by, and the kinds that know the hardware unless an Admin
# says otherwise: the others know the node (P-332).
IDENTIFIES = ("node", "hardware")
NODE, HARDWARE = IDENTIFIES
KNOW_HARDWARE = ("cloud_service", "sdn_controller")
# The kinds of record a system may show on, as `shows_on` names them, each with the
# `record_type` that the audit trail and an external ID have for it.
SHOWS_ON = {
    "items": "item",
    "device_groups": "device_group",
    "regions": "region",
    "sites": "site",
    "locations": "location",
    "circuits": "circuit",
    "circuit_groups": "circuit_group",
    "vendors": "vendor",
}
# What is registered with a system, which a registered one always shows on.
REGISTERED_KINDS = ("items", "device_groups")
# What no vendor's system shows on, since no place is a vendor's.
PLACES = ("regions", "sites", "locations")
SHORT_NAME = re.compile(r"[a-z][a-z0-9-]{1,39}")
SHORT_NAME_LENGTH = 40
SHORT_NAME_IS = "2 to 40 lower-case letters, digits and hyphens that begin with a letter"
# What the address of a link may take from the record it is on (P-341), each with the kinds
# of record that have it. A record that has none of one, as a site has no serial number,
# shows no link.
PLACEHOLDERS: dict[str, tuple[str, ...]] = {
    "hid": tuple(SHOWS_ON),
    "name": tuple(SHOWS_ON),
    "external_id": tuple(SHOWS_ON),
    "hostname": REGISTERED_KINDS,
    "fqdn": REGISTERED_KINDS,
    "serial_number": ("items",),
    "asset_tag": ("items",),
    "pid": ("items",),
    "code": PLACES,
    "enterprise_circuit_id": ("circuits",),
    "carrier_circuit_id": ("circuits",),
}
PLACEHOLDER = re.compile(r"\{([^{}]*)\}")
# The site of an address, which says whose it is: what follows `//`, up to the path.
SITE = re.compile(r"//([^/?#]*)")
# A site that is the device's own: its FQDN, or its host name alone or with a domain that is
# written out, each with a port that is written out or none.
_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
DEVICE_SITE = re.compile(rf"(?:\{{fqdn\}}|\{{hostname\}}(?:\.{_LABEL})*)(?::([0-9]{{1,5}}))?")
# What a record may put in the site of an address: a host name and nothing else, with no
# sign that a browser reads as the end of the site, as another host or as a port.
HOST_NAME = re.compile(r"(?!-)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?<!-)")
# How a site ends that a browser takes for another host than one of that name: in a number,
# decimal or hexadecimal, which makes the whole an IP address, as `3232235777` is 192.168.1.1,
# or in `localhost`, the computer the browser runs on.
ANOTHER_HOST = re.compile(r"(?:^|\.)(?:[0-9]+|0x[0-9a-f]*|(localhost))\Z", re.IGNORECASE)
REGISTRATION_FIELDS = (
    "system_hid",
    "item_hid",
    "group_hid",
    "external_id",
    "status",
    "confirmed_at",
    "own_admin_state",
)
HOLDERS = {"item_hid": (Item, "item"), "group_hid": (DeviceGroup, "device group")}
# The types of group that are one device on the network.
ONE_DEVICE = ("stack", "cluster")


# --- systems -------------------------------------------------------------------------


def get_system(db: Session, hid: str) -> ExternalSystem:
    """Return the external system with hid."""
    system = db.get(ExternalSystem, hid)
    if system is None:
        raise NotFound(f"there is no external system {hid}")
    return system


def the_one(db: Session, text: str, field: str) -> ExternalSystem:
    """Return the system text names, by its HID, its name or its short name, or refuse a
    text that names none, or that is one's name and another's short name."""
    text = text.strip()
    if ids.is_hid(text):
        system = db.get(ExternalSystem, text)
        if system is not None:
            return system
    wanted = records.key(text)
    # Two at the most, since no two have one name, nor one short name.
    found = list(
        db.scalars(
            select(ExternalSystem).where(
                or_(ExternalSystem.name_key == wanted, ExternalSystem.short_name == wanted)
            )
        )
    )
    if not found:
        raise NoSuchRecord(
            "there is no such external system", {field: f"there is no external system {text}"}
        )
    if len(found) > 1:
        named, short = sorted(found, key=lambda system: system.name_key != wanted)
        raise Invalid(
            f"more than one external system answers to {text}",
            {
                field: f"{text} is the name of {named.name} and the short name of {short.name}: "
                "give the HID of the one meant"
            },
        )
    return found[0]


def reference_texts(db: Session, found: Sequence[ExternalSystem]) -> dict[str, str]:
    """Return how a file names each of the systems, so that the text finds it alone: by
    its name, or by its HID where that is another's short name or has the form of one."""
    keys = {system.name_key for system in found}
    short = select(ExternalSystem.short_name, ExternalSystem.hid)
    whose = dict(db.execute(short.where(ExternalSystem.short_name.in_(keys))).all())
    return {
        system.hid: system.hid
        if ids.is_hid(system.name) or whose.get(system.name_key, system.hid) != system.hid
        else system.name
        for system in found
    }


def _checked(
    db: Session, fields: dict[str, Any], system: ExternalSystem | None, role: Role | None
) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if "name" in fields:
        name = records.clean(fields["name"], "name", system)
        if name is None or ";" in name:
            raise Invalid(
                "the name is not acceptable", {"name": "not blank, and with no semicolon"}
            )
        taken = db.scalar(
            select(ExternalSystem).where(ExternalSystem.name_key == records.key(name))
        )
        if taken is not None and (system is None or taken.hid != system.hid):
            raise Conflict(
                f"there is already an external system {taken.name}",
                {"name": "another external system has this name"},
                Existing(RECORD_TYPE, taken.hid, taken.name),
            )
        values["name"] = name
        values["name_key"] = records.key(name)
    if "kind" in fields or system is None:
        values["kind"] = _checked_kind(db, fields.get("kind"), system)
    if "vendor_hid" in fields:
        values["vendor_hid"] = records.linked(
            db, Vendor, "vendor_hid", fields["vendor_hid"], system, "vendor"
        )
    if "link_template" in fields:
        values["link_template"] = _checked_template(fields["link_template"], system)
    if "url" in fields:
        values["url"] = records.checked_url("url", fields["url"], record=system)
    if "notes" in fields:
        values["notes"] = records.clean(fields["notes"], "notes", system)
    if "record_status" in fields:
        values["record_status"] = records.checked_status(fields["record_status"])
    _check_integration(db, fields, values, system)
    if "identifies" in fields or system is None:
        kind = values.get("kind") or (system.kind if system is not None else OTHER)
        values["identifies"] = _checked_identifies(fields.get("identifies"), kind, system, role)
    return values


def _check_integration(
    db: Session, fields: dict[str, Any], values: dict[str, Any], system: ExternalSystem | None
) -> None:
    """Check how far hirdir is to work with a system, and what a registered one has: the
    kinds that are registered with it among those it shows on, and a short name."""
    if "integration" in fields:
        values["integration"] = records.checked_choice(
            fields["integration"], INTEGRATIONS, "integration"
        )
    if "shows_on" in fields:
        values["shows_on"] = _checked_kinds(fields["shows_on"] or [])
    if "short_name" in fields:
        values["short_name"] = _checked_short_name(db, fields["short_name"], system)

    def final(name: str, otherwise: Any) -> Any:
        return values.get(name, getattr(system, name) if system is not None else otherwise)

    if final("integration", GENERAL) == WITH_REGISTRATIONS:
        values["shows_on"] = _checked_kinds([*REGISTERED_KINDS, *final("shows_on", [])])
        if final("short_name", None) is None:
            raise Invalid(
                "a registered system has a short name",
                {"short_name": f"{SHORT_NAME_IS}, by which a bundle names the system"},
            )
    elif system is not None and system.integration == WITH_REGISTRATIONS:
        _refuse_if_held(db, system)
    if {"integration", "shows_on", "vendor_hid", "link_template"} & fields.keys():
        kinds = [] if final("integration", GENERAL) == GENERAL else final("shows_on", [])
        if final("vendor_hid", None):
            kinds = [kind for kind in kinds if kind not in PLACES]
        _refuse_unmet(final("link_template", None), kinds)


def _refuse_unmet(template: str | None, kinds: Sequence[str]) -> None:
    """Refuse a link made of what no kind of record the system shows on has: it would show
    on none of them. One that shows on nothing yet is not held to it."""
    if template is None or not kinds:
        return
    for name in PLACEHOLDER.findall(template):
        having = PLACEHOLDERS[name]
        if not set(having) & set(kinds):
            whose = _listed([kind.replace("_", " ") for kind in having])
            raise Invalid(
                "the link is not acceptable",
                {
                    "link_template": f"{{{name}}} is a value of {whose}, which the system does "
                    "not show on: take it out, or change what the system shows on"
                },
            )


def _listed(words: Sequence[str]) -> str:
    """Return words as they are said: `regions, sites and locations`."""
    return " and ".join([", ".join(words[:-1]), words[-1]] if len(words) > 1 else words)


def _refuse_if_held(db: Session, system: ExternalSystem) -> None:
    """Refuse to lower a system that records are registered with (P-349)."""
    # Nobody registers one with it meanwhile.
    dialect.hold_other_writers(db)
    count = db.scalar(
        select(func.count())
        .select_from(Registration)
        .where(Registration.system_hid == system.hid, Registration.status != REMOVED)
    )
    if count:
        are = "1 record is" if count == 1 else f"{count:,} records are"
        raise Invalid(
            f"{are} registered with {system.name}",
            {
                "integration": f"stays registered while {are} registered with it: give "
                f"{'its registration' if count == 1 else 'each registration'} the status "
                "removed first"
            },
        )


def _checked_kinds(value: Any) -> list[str]:
    """Return the kinds of record a system shows on, each once and in one order."""
    if not isinstance(value, list):
        raise Invalid("shows_on is not acceptable", {"shows_on": "a list of kinds of record"})
    wanted = {records.checked_choice(one, tuple(SHOWS_ON), "shows_on") for one in value}
    return [kind for kind in SHOWS_ON if kind in wanted]


def _checked_short_name(db: Session, value: Any, system: ExternalSystem | None) -> str | None:
    short = records.stripped(value)
    if short is None:
        return None
    if not isinstance(short, str) or not SHORT_NAME.fullmatch(short):
        raise Invalid("the short name is not acceptable", {"short_name": SHORT_NAME_IS})
    dialect.hold_other_writers(db)
    taken = db.scalar(select(ExternalSystem).where(ExternalSystem.short_name == short))
    if taken is not None and (system is None or taken.hid != system.hid):
        raise Conflict(
            f"{taken.name} has the short name {short}",
            {"short_name": f"another external system has it, {taken.name}"},
            Existing(RECORD_TYPE, taken.hid, taken.name),
        )
    return short


def _short_name_of(db: Session, name: str) -> str | None:
    """Return the short name worked out from the name of a new system: `config-vault` of
    Config Vault. None where the name gives none, or one that another system has, as its
    short name or as its name: a report sent under that would then name two."""
    parts = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")
    short = parts[:SHORT_NAME_LENGTH].strip("-")
    if not SHORT_NAME.fullmatch(short):
        return None
    dialect.hold_other_writers(db)
    taken = select(ExternalSystem.hid).where(
        or_(ExternalSystem.short_name == short, ExternalSystem.name_key == short)
    )
    return short if db.scalar(taken.limit(1)) is None else None


def _is_site(site: str) -> bool:
    """Say whether a link may lead to a site: one that is written out, with no sign-in in
    it, or the device's own."""
    if "{" not in site:
        return site != "" and "@" not in site
    own = DEVICE_SITE.fullmatch(site)
    if own is None or (own[1] is not None and not 0 < int(own[1]) < 65536):
        return False
    # A domain that makes another host of every name before it is none.
    return ANOTHER_HOST.search(host_of(site, "a-name")) is None


def host_of(site: str, name: str) -> str:
    """Return the host that the site of a link is with the name of a device in it, without
    its port: the whole of what a browser judges."""
    return PLACEHOLDER.sub(lambda _: name, site).partition(":")[0]


def _checked_template(value: Any, system: ExternalSystem | None) -> str | None:
    """Return the address of a system's links, held to the rules of a link (D-189), with
    the placeholders there are and no other. Its site is written out, or is that of the
    device whose record it is: nothing else that a record holds sends anybody to a site."""
    template = records.checked_url("link_template", value, "the link", system)
    if template is None:
        return None
    if any(mark in template for mark in records.LINK_MARKS):
        raise Invalid("the link is not acceptable", {"link_template": "an address with no < or >"})
    site = SITE.search(template)
    if site is None or not _is_site(site[1]):
        raise Invalid(
            "the link is not acceptable",
            {
                "link_template": "the site, between // and the next /, is written out, or is "
                "the device's own: {fqdn}, {hostname}, or {hostname} and a domain, as "
                "{hostname}.mgmt.example.net, with a port after it or none. It holds nothing "
                "else of the record, and no @"
            },
        )
    unknown = [name for name in PLACEHOLDER.findall(template) if name not in PLACEHOLDERS]
    if unknown or re.search(r"[{}]", PLACEHOLDER.sub("", template)):
        found = f"{{{unknown[0]}}} is no placeholder" if unknown else "a { or } is left open"
        raise Invalid(
            "the link is not acceptable",
            {
                "link_template": f"{found}; the placeholders are "
                f"{', '.join(f'{{{name}}}' for name in PLACEHOLDERS)}"
            },
        )
    return template


def _checked_identifies(
    value: Any, kind: str, system: ExternalSystem | None, role: Role | None
) -> str:
    """Return what a system knows a thing by: what its kind gives where nothing is said.
    Anything else than a new system is given so, or than one has already, is an Admin's
    to say (P-332, P-349)."""
    given = HARDWARE if kind in KNOW_HARDWARE else NODE
    wanted = records.checked_choice(value, IDENTIFIES, "identifies") if value else given
    if wanted != (system.identifies if system is not None else given) and role is not Role.ADMIN:
        raise NotAllowed(
            "an Admin changes what a system identifies: `identifies` needs the admin role"
        )
    return wanted


def _checked_kind(db: Session, kind: Any, system: ExternalSystem | None) -> str:
    """Return the kind a system is given: a value of the list that it offers, or `other`
    where none is given and `other` is offered. A value a system holds already is kept
    by a change that gives it again, though it is offered no more (P-170). A system's kind
    is not cleared (P-381)."""
    if system is not None:
        records.required("kind", kind)
    text = kind.strip() if isinstance(kind, str) else ""
    if system is not None and text and records.key(text) == records.key(system.kind):
        return system.kind
    if text:
        return choices.checked(db, KIND_LIST, text, "kind")
    if choices.is_offered(db, KIND_LIST, OTHER):
        return OTHER
    offered = [one.value for one in choices.list_choices(db, KIND_LIST) if one.active]
    raise Invalid(
        "an external system is given a kind",
        {"kind": f"one of {', '.join(offered)}" if offered else "the list offers none"},
    )


def create_system(
    db: Session, context: AuditContext, fields: dict[str, Any], role: Role | None = None
) -> ExternalSystem:
    """Create an external system: a general one unless it is said to be more, with a
    short name worked out from its name where none is given (P-341, P-349)."""
    given = {"name": None, **fields}
    if given.get("integration") is None:
        given["integration"] = GENERAL
    if given.get("short_name") is None:
        given["short_name"] = _short_name_of(db, str(given["name"] or ""))
    system = ExternalSystem(**_checked(db, given, None, role))
    records.created(db, context, RECORD_TYPE, system, FIELDS)
    return system


def update_system(
    db: Session,
    context: AuditContext,
    hid: str,
    row_version: int,
    fields: dict[str, Any],
    role: Role | None = None,
) -> ExternalSystem:
    """Change an external system. What it identifies is an Admin's to change (P-349)."""
    system = get_system(db, hid)
    records.refuse_stale(system, row_version)
    values = _checked(db, fields, system, role)
    records.apply(db, context, RECORD_TYPE, system, row_version, values)
    return system


def retire_system(db: Session, context: AuditContext, hid: str, row_version: int) -> ExternalSystem:
    """Retire an external system. Its registrations stay on record."""
    system = get_system(db, hid)
    records.apply(
        db, context, RECORD_TYPE, system, row_version, {"record_status": "retired"}, action="retire"
    )
    return system


# --- where a system shows ------------------------------------------------------------


def shows_on(system: ExternalSystem, record_type: str, *, whoever: bool = False) -> bool:
    """Say whether a system shows on records of a kind, by the `record_type` of the trail:
    a linked or registered one on those its `shows_on` names, and a vendor's on no place,
    since no place is a vendor's, unless `whoever` leaves out whose system it is."""
    if system.integration == GENERAL:
        return False
    kinds = [kind for kind in system.shows_on if SHOWS_ON[kind] == record_type]
    return any(whoever or not system.vendor_hid or kind not in PLACES for kind in kinds)


def is_registered_with(system: ExternalSystem, record_type: str) -> bool:
    """Say whether records of a kind are registered with a system, where others link to it."""
    return system.integration == WITH_REGISTRATIONS and record_type in (
        SHOWS_ON[kind] for kind in REGISTERED_KINDS
    )


def box_of(
    db: Session, record_type: str, record: Any, found: Sequence[ExternalSystem]
) -> dict[str, boxes.Box]:
    """Return, for each of some systems by its HID, whether a record has its box, and why
    not where the system is one that such records are registered with."""
    shown = {system.hid: boxes.Box(shows=False) for system in found}
    taking = [system for system in found if is_registered_with(system, record_type)]
    none = boxes.none_for(db, taking, [record]) if taking else {}
    for system in taking:
        # One that has retired takes nothing, whatever the record is.
        retired = system.record_status == "retired"
        why = (
            boxes.NoBox("retired", "this external system is retired")
            if retired
            else none[system.hid].get(record.hid)
        )
        shown[system.hid] = boxes.Box(shows=why is None, why_not=why)
    return shown


# --- registrations -------------------------------------------------------------------


def get_registration(db: Session, hid: str) -> Registration:
    """Return the registration with hid."""
    registration = db.get(Registration, hid)
    if registration is None:
        raise NotFound(f"there is no registration {hid}")
    return registration


def find_registration(
    db: Session, system_hid: str, field: str, holder_hid: str
) -> Registration | None:
    """Return the registration of one item or group with one system, if there is one."""
    return db.scalar(
        select(Registration).where(
            Registration.system_hid == system_hid, getattr(Registration, field) == holder_hid
        )
    )


def _checked_registration(
    db: Session, fields: dict[str, Any], registration: Registration | None
) -> dict[str, Any]:
    """Return the values to store for fields. `registration` is the one whose ID is taken
    as it is: the one that is changed, or the one that is handed on (P-390)."""
    values: dict[str, Any] = {}
    if "external_id" in fields:
        values["external_id"] = records.clean(fields["external_id"], "external_id", registration)
    if "status" in fields:
        status = records.required("status", fields["status"])
        values["status"] = records.checked_choice(status, STATUSES, "status")
    if values.get("status", REGISTERED) != REGISTERED:
        # Nothing is known, or not any more, of the state that people set in the system: it
        # reports the record no more, or has not taken it yet (P-389).
        values["own_admin_state"] = None
    elif "own_admin_state" in fields:
        state = fields["own_admin_state"]
        values["own_admin_state"] = (
            None if state is None else records.checked_choice(state, OWN_STATES, "own_admin_state")
        )
    if "confirmed_at" in fields:
        at = fields["confirmed_at"]
        values["confirmed_at"] = (
            None if at is None else health.moment(at, "confirmed_at", settings.time_zone(db))
        )
    return values


def refuse_unregistered(system: ExternalSystem, field: str) -> None:
    """Refuse to register a record with a system that is general or linked: an item or a
    group is registered with a `registered` system alone (P-349)."""
    if system.integration != WITH_REGISTRATIONS:
        raise Invalid(
            f"nothing is registered with {system.name}",
            {
                field: f"{system.name} is {system.integration}: "
                "set its integration to registered first"
            },
        )


def _hold_to_box(
    db: Session, system: ExternalSystem, holder: Item | DeviceGroup, field: str
) -> None:
    """Refuse a registration by a person where the system shows no box on the record
    (P-349), saying why."""
    none = boxes.none_for(db, [system], [holder])[system.hid].get(holder.hid)
    if none is not None:
        raise Invalid(f"it is not registered with {system.name}", {field: none.message})


def _entered_before(db: Session, system: ExternalSystem, holder: Item | DeviceGroup) -> str | None:
    """Return the ID a person entered for a record while the system was linked, which its
    registration begins with (P-349), unless another is registered under it by now."""
    kind = SHOWS_ON["items" if isinstance(holder, Item) else "device_groups"]
    taken = aliased(Registration)
    return db.scalar(
        select(ExternalId.external_id).where(
            ExternalId.system_hid == system.hid,
            ExternalId.record_type == kind,
            ExternalId.record_hid == holder.hid,
            ~exists().where(
                taken.system_hid == system.hid,
                taken.external_id == ExternalId.external_id,
                taken.status != REMOVED,
            ),
        )
    )


def _live_under(
    db: Session, system_hid: str, external_id: str | None, besides: str = ""
) -> Registration | None:
    """Return a registration that has not ended, other than `besides`, which a system knows
    by an ID, of an item or a device group alike."""
    if external_id is None:
        return None
    return db.scalar(
        select(Registration)
        .where(
            Registration.system_hid == system_hid,
            Registration.external_id == external_id,
            Registration.status != REMOVED,
            Registration.hid != besides,
        )
        .limit(1)
    )


def _refuse_taken(db: Session, system_hid: str, external_id: str | None, besides: str = "") -> None:
    """Refuse the ID a person gives a registration where another that has not ended has it
    (P-349): with two under one ID, the system's next report names neither for certain."""
    taken = _live_under(db, system_hid, external_id, besides)
    if taken is None:
        return
    field = "item_hid" if taken.item_hid else "group_hid"
    model, what = HOLDERS[field]
    holder = db.get_one(model, getattr(taken, field))
    label = holder_name(holder)
    name = get_system(db, system_hid).name
    raise Conflict(
        f"{label} is registered with {name} as {taken.external_id}",
        {"external_id": f"another {what} has it in {name}, {label}"},
        Existing(what.replace(" ", "_"), holder.hid, label),
    )


def create_registration(
    db: Session,
    context: AuditContext,
    fields: dict[str, Any],
    *,
    by_hand: bool = False,
    handed_on: Registration | None = None,
) -> Registration:
    """Register one item or one device group with an external system.

    `by_hand` says that a person asks for it on the record itself, which is refused where
    the system shows no box, and under an ID that another is registered under (P-349). A
    row of a file, what a tool reports and what a replacement hands on are not held to that.
    `handed_on` is the registration whose ID this one takes over.
    """
    # Checked against the registrations there are: one to a system and a record.
    dialect.hold_other_writers(db)
    system_hid = fields.get("system_hid") or ""
    system = db.get(ExternalSystem, system_hid) if isinstance(system_hid, str) else None
    if system is None:
        raise Invalid(
            "there is no such external system",
            {"system_hid": f"there is no external system {system_hid}"},
        )
    # A retired system keeps its registrations on record (P-311).
    if records.refuses_retired(system, "external system", kept=True):
        raise Invalid("the system is retired", {"system_hid": "this external system is retired"})
    named = [name for name in HOLDERS if fields.get(name)]
    if len(named) != 1:
        raise Invalid(
            "a registration is of one item or one device group",
            dict.fromkeys(named or HOLDERS, "exactly one of item_hid and group_hid"),
        )
    field = named[0]
    model, what = HOLDERS[field]
    holder = db.get(model, fields[field]) if isinstance(fields[field], str) else None
    if holder is None:
        raise Invalid(f"there is no such {what}", {field: f"there is no {what} {fields[field]}"})
    # A retired item or group keeps its registrations (P-311).
    if records.refuses_retired(holder, what, kept=True):
        raise Invalid(f"the {what} is retired", {field: f"this {what} is retired"})
    values = _checked_registration(db, {"status": REGISTERED, **fields}, handed_on)
    # A file brings back one that ended before the system was lowered, as an export of an
    # inventory holds it: it registers nothing.
    if context.via != "import" or values["status"] != REMOVED:
        refuse_unregistered(system, "system_hid")
    if by_hand:
        _hold_to_box(db, system, holder, field)
        if values.get("external_id") is None:
            values["external_id"] = _entered_before(db, system, holder)
    if find_registration(db, system.hid, field, holder.hid) is not None:
        raise Conflict(
            f"it is already registered with {system.name}",
            {field: "a record is registered with one system once; change that registration"},
        )
    if by_hand and values["status"] != REMOVED:
        _refuse_taken(db, system.hid, values.get("external_id"))
    registration = Registration(
        system_hid=system.hid,
        **{field: holder.hid},
        **values,
    )
    records.created(db, context, REGISTRATION_TYPE, registration, REGISTRATION_FIELDS)
    return registration


def update_registration(
    db: Session,
    context: AuditContext,
    hid: str,
    row_version: int,
    fields: dict[str, Any],
    *,
    by_hand: bool = False,
    handed_on: Registration | None = None,
) -> Registration:
    """Change a registration: its key in the other system, its status, when it was
    confirmed. One that ends is given the status `removed`.

    One that begins again is the same record, not confirmed yet, with its ID unless
    another has taken that (P-349). `by_hand` and `handed_on` are as `create_registration`
    has them. The box holds the one that begins again: one that stands is changed, and
    ended, anywhere.
    """
    # Whether another has its ID by now is asked of the registrations there are.
    dialect.hold_other_writers(db)
    registration = get_registration(db, hid)
    records.refuse_stale(registration, row_version)
    for name in ("system_hid", *HOLDERS):
        if name in fields and (fields[name] or None) != getattr(registration, name):
            raise Invalid(
                "a registration stays with its system and its record",
                {name: "give this one the status removed, and register the other"},
            )
    begins_again = (
        registration.status == REMOVED
        and "status" in fields
        and records.key(str(records.required("status", fields["status"]))) != REMOVED
    )
    if begins_again:
        system = get_system(db, registration.system_hid)
        if system.record_status == "retired":
            # A retired system takes no new registration, and none that begins again.
            raise Invalid("the system is retired", {"status": "this external system is retired"})
        refuse_unregistered(system, "system_hid")
        if by_hand:
            holding = "item_hid" if registration.item_hid else "group_hid"
            holder = db.get_one(HOLDERS[holding][0], getattr(registration, holding))
            _hold_to_box(db, system, holder, holding)
        fields = {"confirmed_at": None, **fields}
        if "external_id" not in fields and _live_under(
            db, registration.system_hid, registration.external_id, registration.hid
        ):
            fields["external_id"] = None
    values = _checked_registration(db, fields, handed_on or registration)
    given = values.get("external_id")
    if (
        by_hand
        and values.get("status", registration.status) != REMOVED
        and (begins_again or given != registration.external_id)
    ):
        _refuse_taken(db, registration.system_hid, given, registration.hid)
    records.apply(db, context, REGISTRATION_TYPE, registration, row_version, values)
    return registration


# --- the box (P-341, P-349) ---


def tick(
    db: Session,
    context: AuditContext,
    system: ExternalSystem,
    field: str,
    holder: Item | DeviceGroup,
) -> bool:
    """Tick the box of a system on an item or a group: the record is `pending` until the
    system takes it. Return whether that changed anything: one that is registered already,
    whatever the system has said of it since, is not asked for again."""
    known = find_registration(db, system.hid, field, holder.hid)
    if known is None:
        asked = {"system_hid": system.hid, field: holder.hid, "status": PENDING}
        create_registration(db, context, asked, by_hand=True)
    elif known.status == REMOVED:
        asked = {"status": PENDING}
        update_registration(db, context, known.hid, known.row_version, asked, by_hand=True)
    else:
        return False
    return True


def clear(db: Session, context: AuditContext, system_hid: str, field: str, holder_hid: str) -> bool:
    """Clear the box of a system on an item or a group: its registration is `removed`,
    and stays on record. Return whether that changed anything."""
    known = find_registration(db, system_hid, field, holder_hid)
    if known is None or known.status == REMOVED:
        return False
    update_registration(db, context, known.hid, known.row_version, {"status": REMOVED})
    return True


def asked_for(
    db: Session, register_with: Sequence[str], unregister_from: Sequence[str]
) -> tuple[list[ExternalSystem], list[ExternalSystem]]:
    """Return the systems whose boxes a request ticks and clears for many, each named by
    its HID, refusing one that is not there, one to register with that takes nothing, and
    one that is asked for both ways."""
    named: dict[str, list[ExternalSystem]] = {}
    for name, hids in (("register_with", register_with), ("unregister_from", unregister_from)):
        named[name] = []
        for hid in dict.fromkeys(hids):
            system = db.get(ExternalSystem, hid)
            if system is None:
                raise Invalid(
                    "there is no such external system", {name: f"there is no external system {hid}"}
                )
            named[name].append(system)
    for system in named["register_with"]:
        if system.record_status == "retired":
            raise Invalid("the system is retired", {"register_with": f"{system.name} is retired"})
        refuse_unregistered(system, "register_with")
        if system in named["unregister_from"]:
            raise Invalid(
                "a system is both to register with and to leave",
                {"unregister_from": f"{system.name} is also among those to register with"},
            )
    return named["register_with"], named["unregister_from"]


@dataclass
class Registering:
    """What a request that registers several device groups did with each, by its HID and
    its name, with why for one that was refused."""

    # Those of the systems of the request that each was registered with or taken from.
    changed: list[tuple[str, str, list[str]]]
    already: list[tuple[str, str]]
    refused: list[tuple[str, str, str]]
    missing: list[str]


def register_groups(
    db: Session,
    context: AuditContext,
    group_hids: Sequence[str],
    register_with: Sequence[str],
    unregister_from: Sequence[str],
) -> Registering:
    """Tick and clear the boxes of some systems on several device groups, each group by
    itself, as several are retired (P-228): one that a system shows no box on is refused,
    with why, has nothing changed, and leaves the others as they went. Each change has an
    event of its own."""
    # Before the systems are looked at, so that none is lowered or retired meanwhile.
    dialect.hold_other_writers(db)
    ticking, clearing = asked_for(db, register_with, unregister_from)
    if not ticking and not clearing:
        raise Invalid(
            "there is nothing to change",
            {"register_with": "name at least one system to register with or to leave"},
        )
    named = list(dict.fromkeys(group_hids))
    found = {hid: group for hid in named if (group := db.get(DeviceGroup, hid)) is not None}
    none: dict[str, boxes.NoBox] = {}
    for why in boxes.none_for(db, ticking, list(found.values())).values():
        none.update(why)
    done = Registering([], [], [], [hid for hid in named if hid not in found])
    for hid, group in found.items():
        if hid in none:
            done.refused.append((hid, group.name, none[hid].message))
            continue
        its = [one.hid for one in ticking if tick(db, context, one, "group_hid", group)]
        its += [one.hid for one in clearing if clear(db, context, one.hid, "group_hid", hid)]
        if its:
            done.changed.append((hid, group.name, its))
        else:
            done.already.append((hid, group.name))
    return done


def of_holders(
    db: Session, field: str, hids: Sequence[str]
) -> dict[str, list[tuple[Registration, ExternalSystem]]]:
    """Return the registrations of each item, or of each group, with their systems, by
    the name of the system."""
    found: dict[str, list[tuple[Registration, ExternalSystem]]] = {hid: [] for hid in hids}
    if not hids:
        return found
    column = getattr(Registration, field)
    rows = db.execute(
        select(Registration, ExternalSystem)
        .join(ExternalSystem, ExternalSystem.hid == Registration.system_hid)
        .where(column.in_(hids))
        .order_by(ExternalSystem.name_key, Registration.hid)
    )
    for registration, system in rows:
        found[getattr(registration, field)].append((registration, system))
    return found


def remove_registration(db: Session, context: AuditContext, hid: str) -> None:
    """Remove a registration that was a mistake. The audit event of the removal holds
    what it was. One that was true for a time is given the status `removed` instead."""
    registration = get_registration(db, hid)
    audit.record(
        db,
        context,
        "delete",
        REGISTRATION_TYPE,
        registration.hid,
        [
            change(name, records.jsonable(getattr(registration, name)), None)
            for name in REGISTRATION_FIELDS
            if getattr(registration, name) is not None
        ],
    )
    db.delete(registration)
    db.flush()


# --- what a tool reports (P-248) -------------------------------------------------------


# The file that carries what a system reports of each kind of record it registers.
FILE_OF = {"item_hid": "items", "group_hid": "device groups"}


def other_file(field: str) -> str:
    """Return the file that carries what a system reports of the other kind of record
    than `field` names: device groups for `item_hid`, items for `group_hid`."""
    return next(files for other, files in FILE_OF.items() if other != field)


def registered(holders: Sequence[Item | DeviceGroup], where: str, with_hids: bool = False) -> str:
    """Return the sentence that says which records are registered with a system under an
    identifier, `where` saying with what and as what: `the item A is registered ...` of
    one, and `the item A and the item B are registered ...` of two, each with its HID
    where `with_hids` asks for it. Two are named in one order wherever this is said: an
    item before a group, then by name without regard to case, then by HID (P-383 (3))."""
    ordered = sorted(
        holders,
        key=lambda one: (isinstance(one, DeviceGroup), records.key(holder_name(one)), one.hid),
    )
    named = [f"{said_of(one)} ({one.hid})" if with_hids else said_of(one) for one in ordered]
    verb = "is" if len(named) == 1 else "are"
    return f"{' and '.join(named)} {verb} registered {where}"


def registered_as(db: Session, system_hid: str, field: str, external_id: str) -> list[Registration]:
    """Return the registrations that an identifier of a system finds, of items or of
    groups as `field` names them: the live one, or two where a mistake gave two records
    one identifier; and only where none is live, the one that is `removed`, of a record
    that is not retired, the latest changed where there are several (P-349).

    A system has one thing under an identifier, whichever kind of record that is here. So
    an identifier that is live on a record of the other kind is refused as that one's, and
    one that a record of the other kind was the last to have finds nothing.
    """
    given = external_id.strip()
    removed = Registration.status == REMOVED
    found = list(
        db.scalars(
            select(Registration)
            .outerjoin(Item, Item.hid == Registration.item_hid)
            .outerjoin(DeviceGroup, DeviceGroup.hid == Registration.group_hid)
            .where(
                Registration.system_hid == system_hid,
                Registration.external_id == given,
                or_(
                    ~removed,
                    func.coalesce(Item.record_status, DeviceGroup.record_status) != "retired",
                ),
            )
            .order_by(
                case((removed, 1), else_=0),
                Registration.updated_at.desc(),
                Registration.hid.desc(),
            )
            .limit(2)
        )
    )
    live = [one for one in found if one.status != REMOVED]
    others = [one for one in live if getattr(one, field) is None]
    if not others:
        return live or [one for one in found[:1] if getattr(one, field)]
    holders = [_holder(db, one) for one in live]
    said = registered(holders, "with the system under this")
    if len(others) < len(live):
        raise Invalid(f"more than one record is registered as {given}", {"external_id": said})
    # A retired one is brought back first, since its own file refuses it (P-364).
    retired = any(one.record_status == "retired" for one in holders)
    first = "bring it back first. What" if retired else "what"
    raise AnotherKind(
        registered(holders, f"as {given}"),
        {
            "external_id": f"{said}: {first} the system reports of it goes in a file of "
            f"{other_file(field)}"
        },
    )


def known_now(db: Session, system_hid: str, field: str, external_id: str, hid: str) -> str | None:
    """Return what is said of a row of a file of items or of groups, as `field` names them,
    whose HID, `hid`, names no such record: which record the system knows under the row's
    identifier now, and that its HID is what to give the system (P-358). None where no
    registration that has not ended has the identifier.

    Unlike `registered_as` it refuses nothing, whatever it finds: a record of either kind, a
    retired one, or several that have the identifier by mistake, each of which it names."""
    given = external_id.strip()
    if not given:
        return None
    found = db.execute(
        select(Item, DeviceGroup)
        .select_from(Registration)
        .outerjoin(Item, Item.hid == Registration.item_hid)
        .outerjoin(DeviceGroup, DeviceGroup.hid == Registration.group_hid)
        .where(
            Registration.system_hid == system_hid,
            Registration.external_id == given,
            Registration.status != REMOVED,
        )
    )
    holders: list[Item | DeviceGroup] = [item or group for item, group in found]
    if not holders:
        return None
    system = get_system(db, system_hid).name
    # A row that names a retired record is refused, whatever HID it gives.
    retired = any(one.record_status == "retired" for one in holders)
    model, _ = HOLDERS[field]
    where = f"with {system} as {given}"
    if len(holders) == 1:
        [holder] = holders
        steps = ["bring it back"] if retired else []
        if holder.hid != hid:
            steps.append(f"give {system} its HID, {holder.hid}")
        note = registered(holders, where)
        if steps:
            note += f": {', then '.join(steps)}"
        of_it = "it"
    else:
        back = "bring it back if it is retired, " if retired else ""
        note = f"{registered(holders, where, with_hids=True)}: leave only the right one "
        note += f"registered, {back}then "
        note += f"give {system} its HID"
        of_it = "a device group" if model is Item else "an item"
    if all(isinstance(one, model) for one in holders):
        return note
    return f"{note}. What {system} reports of {of_it} goes in a file of {other_file(field)}"


def _holder(db: Session, registration: Registration) -> Item | DeviceGroup:
    """Return the item or the group a registration is of."""
    field = "item_hid" if registration.item_hid else "group_hid"
    return db.get_one(HOLDERS[field][0], getattr(registration, field))


def of_system(
    db: Session, system_hid: str, field: str, hids: Sequence[str]
) -> dict[str, Registration]:
    """Return the registration of each of the items, or of the groups, with a system,
    where it has one."""
    if not hids:
        return {}
    column = getattr(Registration, field)
    found = db.scalars(
        select(Registration).where(Registration.system_hid == system_hid, column.in_(list(hids)))
    )
    return {getattr(one, field): one for one in found}


def refuse_retired(holder: Item | DeviceGroup, field: str, anew: bool = False) -> None:
    """Refuse a row of a file that names an item or a group that is retired here, on the
    field that found it (P-248, P-363): it is brought back first, and nothing of it is
    changed until then, its registration included. With `anew`, the row was found by what a
    system reports in a file that makes records: once the registration is removed, it
    makes a new one."""
    if holder.record_status == "retired":
        name = said_of(holder, retired=False)
        other = ", or remove its registration so that the row makes a new record" if anew else ""
        raise Invalid(
            f"{name} is retired", {field: f"{name} is retired: bring it back first{other}"}
        )


def refuse_known_otherwise(known: Registration | None, field: str, external_id: str) -> None:
    """Refuse a row whose record the system knows under another identifier than the row
    gives. A registration that is `removed` refuses nothing (P-349)."""
    if known is None or known.status == REMOVED:
        return
    if known.external_id and known.external_id != external_id:
        what = HOLDERS[field][1]
        raise Invalid(
            f"the system knows this {what} as {known.external_id}",
            {
                "external_id": f"the {what} this row finds is registered with the system as "
                f"{known.external_id}"
            },
        )


def reported(
    db: Session,
    context: AuditContext,
    system_hid: str,
    field: str,
    holder_hid: str,
    external_id: str,
    own: Mapping[str, Any],
) -> str | None:
    """Record that a system reports an item or a group now, under an identifier (P-248):
    its registration is made where it has none, and is `registered`, with the identifier
    and confirmed at this moment, and with the state that people set in the system where
    the report gives one, as `own_admin_state` in `own` (P-389).

    However the record was found, by its HID, by the identifier or by any other rule, an
    identifier that another record is registered under, of either kind, and a record the
    system knows under another identifier, are refused on `external_id`: never a guess.
    The refusal names the other record, or both where a mistake gave two the identifier,
    in the one sentence of `registered` (P-373 (4)).

    A registration that is `removed` is left as it is, since a person removed it, and
    only a person registers the record again (P-349). What is returned then is the note
    that says so, and None otherwise. A retired record is refused before it comes here,
    by the rules of an import (P-377).
    """
    now = clock.now()
    given = external_id.strip()
    model, _ = HOLDERS[field]
    others = [
        one
        for one in registered_as(db, system_hid, field, given)
        if getattr(one, field) != holder_hid and one.status != REMOVED
    ]
    if others:
        holders = [db.get_one(model, getattr(one, field)) for one in others]
        raise Invalid(
            registered(holders, f"as {given}"),
            {"external_id": registered(holders, "with the system under this")},
        )
    known = find_registration(db, system_hid, field, holder_hid)
    refuse_known_otherwise(known, field, given)
    said = _checked_registration(
        db, {"external_id": external_id, "status": REGISTERED, **own}, known
    )
    if known is None:
        create_registration(
            db, context, {"system_hid": system_hid, field: holder_hid, **said, "confirmed_at": now}
        )
    elif known.status == REMOVED:
        return (
            f"its registration with {get_system(db, system_hid).name} is removed, and stays so "
            "until a person registers it again"
        )
    elif not records.differences(known, said):
        # Only confirmed: nothing that people set has changed, so the registration keeps
        # its version, and has no event of its own; the import's event counts it.
        confirm(db, known, now)
    else:
        update_registration(
            db, context, known.hid, known.row_version, {**said, "confirmed_at": now}
        )
    return None


def confirm(db: Session, registration: Registration, at: Any) -> None:
    """Move when the other system last agreed, and nothing else: no version, no moment
    of change and no event (P-248). It is how a file of the system that names the
    registration as it is says so; what changes otherwise is audited as any change."""
    records.move_quietly(db, registration, {"confirmed_at": at})


def holder_name(holder: Any) -> str:
    """Return the name a record is shown by: an item by `items.shown_name`, and any other,
    such as a group that is registered or a place a link is made for, by its name."""
    return items.shown_name(holder) if isinstance(holder, Item) else holder.name


def said_of(holder: Item | DeviceGroup, retired: bool = True) -> str:
    """Return an item or a group as a message names it, with its kind: `the item
    site2-sw-01`, or `the retired device group site2-core` where it is retired and
    `retired` asks for that."""
    what = "device group" if isinstance(holder, DeviceGroup) else "item"
    word = "retired " if retired and holder.record_status == "retired" else ""
    return f"the {word}{what} {holder_name(holder)}"


def registered_with(db: Session, system_hid: str, field: str) -> set[str]:
    """Return the HIDs of the items, or of the groups, that are `registered` with a system."""
    column = getattr(Registration, field)
    return set(
        db.scalars(
            select(column).where(
                Registration.system_hid == system_hid,
                Registration.status == REGISTERED,
                column.is_not(None),
            )
        )
    )


def not_named(
    db: Session, system_hid: str, field: str, named: set[str], given: set[str]
) -> list[tuple[Registration, Item | DeviceGroup]]:
    """Return the items, or the groups, not retired that are `registered` with a system
    and that a file of it did not name, with their registrations, by name (P-248).

    `named` is the HIDs of the records its rows found, and `given` the identifiers of its
    rows that found none: the system reports what is registered under one of those too,
    though the HID beside it is that of a record deleted since (P-357)."""
    model = HOLDERS[field][0]
    found = db.execute(
        select(Registration, model)
        .join(model, model.hid == getattr(Registration, field))
        .where(
            Registration.system_hid == system_hid,
            Registration.status == REGISTERED,
            model.record_status != "retired",
        )
    )
    left = [
        (one, holder)
        for one, holder in found
        if holder.hid not in named and one.external_id not in given
    ]
    return sorted(left, key=lambda pair: (records.key(holder_name(pair[1])), pair[1].hid))


def mark_not_reported(
    db: Session,
    context: AuditContext,
    system_hid: str,
    field: str,
    named: set[str],
    given: set[str],
) -> int:
    """Give each item, or each group, registered with a system that a file of everything
    it reports did not name the status `not_reported`, each by a change of its own
    (P-248, and `not_named` for `named` and `given`), which clears the state that the
    system held for it (P-389). Nothing else of the record changes. Return how many were
    marked."""
    left = not_named(db, system_hid, field, named, given)
    for registration, _ in left:
        marked = _checked_registration(db, {"status": NOT_REPORTED}, registration)
        records.apply(db, context, REGISTRATION_TYPE, registration, None, marked)
    return len(left)


def of_groups_of_items(
    db: Session, item_hids: Sequence[str]
) -> dict[str, list[tuple[Registration, ExternalSystem, DeviceGroup]]]:
    """Return, for each item, what the stacks and the clusters it is a current member
    of are registered with: each is one device, and what knows it knows its members."""
    found: dict[str, list[tuple[Registration, ExternalSystem, DeviceGroup]]] = {
        hid: [] for hid in item_hids
    }
    if not item_hids:
        return found
    rows = db.execute(
        select(DeviceGroupMember.item_hid, Registration, ExternalSystem, DeviceGroup)
        .join(DeviceGroup, DeviceGroup.hid == DeviceGroupMember.group_hid)
        .join(Registration, Registration.group_hid == DeviceGroup.hid)
        .join(ExternalSystem, ExternalSystem.hid == Registration.system_hid)
        .where(
            DeviceGroupMember.item_hid.in_(item_hids),
            DeviceGroupMember.left_on.is_(None),
            DeviceGroup.record_status != "retired",
            DeviceGroup.type.in_(ONE_DEVICE),
        )
        .order_by(ExternalSystem.name_key, DeviceGroup.name_key, Registration.hid)
    )
    for item_hid, registration, system, group in rows:
        found[item_hid].append((registration, system, group))
    return found
