"""The shapes of the requests and responses of circuits, their parts and circuit groups
(P-145 to P-154).

In a change, a field that is left out is left alone, and a field sent as null is
cleared, which for a rate means the full rate of the port again.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import Field, PlainSerializer, WithJsonSchema

from hirdir.api.records import (
    CarrierContacts,
    CircuitContactOut,
    EffectiveValue,
    EffectiveWeight,
    Hid,
    LongText,
    Name,
    OwnerRef,
    RecordStatus,
    ShortText,
    SiteContacts,
    VendorRef,
    Weight,
)
from hirdir.api.schemas import NOT_NULL, Model
from hirdir.api.written import WRITTEN, WRITTEN_WHOLE
from hirdir.domain import settings


def _two_places(value: Decimal) -> str:
    return f"{value:.2f}"


# A speed in Mbps, more than zero, with two places: "1000.00".
Mbps = Annotated[
    Decimal,
    Field(gt=0, max_digits=15, decimal_places=2),
    PlainSerializer(_two_places, return_type=str, when_used="json"),
    WithJsonSchema(
        {"type": "string", "pattern": r"^\d{1,13}(\.\d{1,2})?$", "examples": ["1000.00"]}
    ),
    WRITTEN,
]
# Money a month that may be below zero, for a credit.
SignedMoney = Annotated[
    Decimal,
    Field(max_digits=15, decimal_places=2),
    PlainSerializer(_two_places, return_type=str, when_used="json"),
    WithJsonSchema(
        {"type": "string", "pattern": r"^-?\d{1,13}(\.\d{1,2})?$", "examples": ["-50.00"]}
    ),
    WRITTEN,
]
# A sum of such amounts, which may be larger than any one of them.
SignedMoneySum = Annotated[
    Decimal,
    Field(max_digits=60, decimal_places=2),
    PlainSerializer(_two_places, return_type=str, when_used="json"),
    WithJsonSchema({"type": "string", "pattern": r"^-?\d+\.\d{2}$", "examples": ["1000.00"]}),
]
Side = Literal["a", "z"]
ChoiceValue = Annotated[str, Field(max_length=40)]
MOST_AT_ONCE = settings.MOST_ITEMS_PER_REQUEST


# --- the parts of a circuit ----------------------------------------------------------


class CircuitSide(Model):
    """A side of a circuit at a location: the location's path, its site and its region,
    read when it is asked for."""

    location_hid: str
    name: str = Field(description="The name of the location.")
    path: str = Field(description="The path of the location, from the top region down.")
    site_hid: str
    site_path: str = Field(description="The path of its site.")
    region_hid: str
    record_status: RecordStatus = Field(description="That of the location.")


class CircuitCarrierOut(Model):
    """A segment of a circuit's path from its A side to its Z side, with its carrier
    (P-347). A carrier may have several."""

    hid: str
    circuit_hid: str
    vendor_hid: str = Field(description="The carrier of the segment.")
    vendor: str = Field(description="The name of the vendor.")
    role: str = Field(description="A value of the carrier_role list.")
    side: Side | None = Field(description="The side it is at. Null is neither.")
    carrier_circuit_id: str | None = Field(description="The ID this carrier gives the segment.")
    priority: int = Field(description="The order in which they are listed, from 1.")
    notes: str | None
    row_version: int
    created_at: datetime
    updated_at: datetime


class CircuitCarrierAdd(Model):
    """A segment to record for a circuit. Left out, its priority puts it last. A second one
    of the same carrier, role and side needs an ID to tell the two apart."""

    vendor_hid: Hid | None = Field(
        default=None, description="Left out, the circuit's primary carrier."
    )
    role: ChoiceValue
    side: Side | None = None
    carrier_circuit_id: ShortText | None = None
    priority: Annotated[int | None, WRITTEN_WHOLE] = Field(default=None, ge=1, le=1000)
    notes: LongText | None = None


class CircuitCarrierPatch(Model):
    """Fields of a segment of a circuit to change, and the version they were read at."""

    row_version: int
    vendor_hid: Annotated[Hid | None, NOT_NULL] = None
    role: Annotated[ChoiceValue | None, NOT_NULL] = None
    side: Side | None = None
    carrier_circuit_id: ShortText | None = None
    priority: Annotated[int | None, NOT_NULL, WRITTEN_WHOLE] = Field(default=None, ge=1, le=1000)
    notes: LongText | None = None


class CircuitCostOut(Model):
    """One line of what a carrier bills for a circuit each month."""

    hid: str
    circuit_hid: str
    description: str
    monthly_cost: SignedMoney = Field(description="Below zero for a credit.")
    vendor_hid: str | None = Field(
        description="The carrier that bills the line; blank is the circuit's primary carrier."
    )
    vendor: str | None = Field(description="The name of the vendor the line names, if any.")
    starts_on: date | None
    ends_on: date | None
    in_date: bool = Field(description="It is billed today.")
    notes: str | None
    row_version: int
    created_at: datetime
    updated_at: datetime


class CircuitCostAdd(Model):
    """A new cost line of a circuit."""

    description: Name = Field(min_length=1)
    monthly_cost: SignedMoney
    vendor_hid: Hid | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    notes: LongText | None = None


class CircuitCostPatch(Model):
    """Fields of a cost line to change, and the version they were read at."""

    row_version: int
    description: Annotated[Name | None, NOT_NULL] = None
    monthly_cost: Annotated[SignedMoney | None, NOT_NULL] = None
    vendor_hid: Hid | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    notes: LongText | None = None


class CircuitDeviceOut(Model):
    """An item or a device group that a circuit connects, on one of its sides. On
    either side it receives at the download rate and sends at the upload rate (P-388)."""

    hid: str
    circuit_hid: str
    side: Side
    interface: str | None = Field(
        description="The interface the circuit lands on, as the device names it (P-330)."
    )
    item_hid: str | None
    group_hid: str | None
    name: str = Field(description="What the device is called: an item's name, a group's name.")
    record_status: RecordStatus = Field(description="That of the device; a retired one says so.")
    notes: str | None
    row_version: int
    created_at: datetime
    updated_at: datetime


class CircuitDeviceAdd(Model):
    """A device to connect: one item or one device group, on a side."""

    item_hid: Hid | None = None
    group_hid: Hid | None = None
    side: Side
    interface: ShortText | None = None
    notes: LongText | None = None


class CircuitDevicesAdd(Model):
    """Devices to connect to a circuit, all together."""

    devices: list[CircuitDeviceAdd] = Field(min_length=1, max_length=MOST_AT_ONCE)


class CircuitDevicePatch(Model):
    """Fields of a device of a circuit to change, and the version they were read at."""

    row_version: int
    side: Annotated[Side | None, NOT_NULL] = None
    interface: ShortText | None = None
    notes: LongText | None = None


GroupKind = Literal["network", "collection"]


class CircuitGroupRef(Model):
    """A circuit group, as a circuit lists it."""

    hid: str
    name: str
    kind: GroupKind = Field(description="A network, which a Z side may name, or a collection.")
    z_side: bool = Field(
        default=False,
        description="The circuit names this group on its Z side, as the network it reaches "
        "(P-320); false for a group it was added to alone.",
    )
    record_status: RecordStatus


# --- circuits ------------------------------------------------------------------------


class CircuitEffective(Model):
    """The values a circuit has in force, each with where it came from."""

    support_weight: EffectiveWeight = Field(
        description="Its own, or `default_circuit_weight` with the source `setting`, raised "
        "to `minimum_circuit_weight` where it is below it, with `raised_from` (P-155)."
    )
    down_mbps: EffectiveValue = Field(
        description="The download rate in force, what each end receives: its own, or the "
        "full rate of the port, `port`."
    )
    up_mbps: EffectiveValue = Field(
        description="The upload rate in force, what each end sends: its own, or the full "
        "rate of the port, `port`."
    )
    z_installed_on: EffectiveValue = Field(
        description="The Z side's installation in force (P-320): its own, `own`, or the A "
        "side's, `a_side`, or none."
    )
    z_activated_on: EffectiveValue = Field(
        description="The Z side's activation in force, as `z_installed_on`."
    )
    z_disconnected_on: EffectiveValue = Field(
        description="The Z side's disconnection in force, as `z_installed_on`."
    )
    account_managers: CarrierContacts | None = Field(
        default=None,
        description="The carrier's account team in force (P-149): its own, or its primary "
        "carrier's, `vendor`. Null in a list unless `fields` asks for it.",
    )
    support_contacts: CarrierContacts | None = Field(
        default=None,
        description="The carrier's support desk in force (P-149), as `account_managers`.",
    )
    site_contacts: SiteContacts | None = Field(
        default=None,
        description="The site contacts of each side, its own or its location's with the "
        "level they came from (P-149). Null in a list unless `fields` asks for it.",
    )


# What a circuit's `in_service` and `monthly_cost` say, on its record and where a group
# names it (P-362).
IN_SERVICE = (
    "It is in service today: active, or retired with a disconnection, and not before its "
    "activation or after its disconnection, those of the side cost_side names, the Z side's "
    "in force where it is z (P-320). A draft is not yet in service (P-362)."
)
MONTHLY_COST = (
    "The sum of its cost lines in date today while it is in service, and nothing on a day "
    "it is not. A draft, not yet in service, shows what it will cost on the days of its "
    "dates (P-362)."
)


class CircuitAtOtherSide(Model):
    """What a circuit would be today if it were counted at its other side (P-374 (5))."""

    in_service: bool = Field(description="Whether it would be in service today.")
    monthly_cost: SignedMoneySum = Field(
        description="What it would cost a month today: a draft's is what it would cost as planned."
    )


class CircuitOut(Model):
    """A telecommunication circuit, with what is worked out when it is read.

    A list leaves `carriers`, `costs`, `devices` and `groups` out of each row, as null,
    unless `fields` names them; the record has them always.
    """

    hid: str
    name: str
    enterprise_circuit_id: str | None
    description: str | None
    notes: str | None
    circuit_type: str | None
    port_mbps: Mbps | None
    down_mbps: Mbps | None = Field(
        description="The download rate, what each end receives. Blank is the port's speed."
    )
    up_mbps: Mbps | None = Field(
        description="The upload rate, what each end sends. Blank is the port's speed."
    )
    speed: str | None = Field(description="The speed written short: 1G / 200M / 20M.")
    a_location_hid: str | None
    a_note: str | None
    z_location_hid: str | None
    z_group_hid: str | None = Field(
        description="The carrier network the Z side reaches: a circuit group of the kind "
        "network (P-319). Never beside z_location_hid."
    )
    z_group: CircuitGroupRef | None = Field(description="That network, with z_side true.")
    z_note: str | None
    a_side: CircuitSide | None = Field(description="Null for a side with no location.")
    z_side: CircuitSide | None = Field(description="Null for a side with no location.")
    cost_side: Side = Field(description="The side whose site its cost and weight count at.")
    cost_site_hid: str | None = Field(description="The site its cost and weight count at.")
    cost_site_path: str | None
    carrier_hid: str | None
    carrier: VendorRef | None = Field(description="The primary carrier.")
    carrier_circuit_id: str | None
    billing_account: str | None
    billing_contract: str | None
    a_installed_on: date | None = Field(description="The day the A side was installed.")
    a_activated_on: date | None = Field(
        description="The day the A side was activated, from which the carrier bills it."
    )
    a_disconnected_on: date | None = Field(description="The last day the A side was in service.")
    z_installed_on: date | None = Field(
        description="The Z side's own; blank is the A side's (P-320)."
    )
    z_activated_on: date | None = Field(
        description="The Z side's own; blank is the A side's (P-320)."
    )
    z_disconnected_on: date | None = Field(
        description="The Z side's own; blank is the A side's (P-320)."
    )
    production: bool
    support_weight: Weight | None
    owner_hid: str | None
    owner: OwnerRef | None
    owner_exception: bool = Field(description="Its owner is outside the operations team.")
    owner_exception_reason: str | None = Field(description="That owner's reason.")
    monthly_cost: SignedMoneySum = Field(description=MONTHLY_COST)
    annual_cost: SignedMoneySum = Field(description="Twelve times the monthly cost.")
    in_service: bool = Field(description=IN_SERVICE)
    at_other_side: CircuitAtOtherSide = Field(
        description="What in_service and monthly_cost would be today if it were counted at "
        "its other side, whose dates would then decide (P-374 (5))."
    )
    carriers: list[CircuitCarrierOut] | None = Field(
        description="The segments of its path, each with its carrier, by priority (P-347)."
    )
    costs: list[CircuitCostOut] | None = Field(description="Its cost lines, by description.")
    devices: list[CircuitDeviceOut] | None = Field(description="The devices it connects.")
    groups: list[CircuitGroupRef] | None = Field(
        description="The groups it is in, by name, each once: those it was added to, and the "
        "network its Z side names, with z_side true."
    )
    contacts: list[CircuitContactOut] | None = Field(
        default=None, description="The contacts it names of its own (P-149)."
    )
    effective: CircuitEffective
    tags: list[str]
    record_status: RecordStatus
    row_version: int
    created_at: datetime
    updated_at: datetime
    created_by: str | None
    updated_by: str | None


class CircuitCreate(Model):
    """A new circuit. A side with no location has a note of where it ends, and at least
    one side is a location. `cost_side` left out is the setting's."""

    name: Name = Field(min_length=1)
    enterprise_circuit_id: ShortText | None = None
    description: LongText | None = None
    notes: LongText | None = None
    circuit_type: ChoiceValue | None = None
    port_mbps: Mbps | None = None
    down_mbps: Mbps | None = None
    up_mbps: Mbps | None = None
    a_location_hid: Hid | None = None
    a_note: Name | None = None
    z_location_hid: Hid | None = None
    z_group_hid: Hid | None = None
    z_note: Name | None = None
    cost_side: Side | None = None
    carrier_hid: Hid | None = None
    carrier_circuit_id: ShortText | None = None
    billing_account: ShortText | None = None
    billing_contract: Name | None = None
    a_installed_on: date | None = None
    a_activated_on: date | None = None
    a_disconnected_on: date | None = None
    z_installed_on: date | None = None
    z_activated_on: date | None = None
    z_disconnected_on: date | None = None
    production: bool = True
    support_weight: Weight | None = None
    owner_hid: Hid | None = None
    record_status: Literal["draft", "active"] = "active"
    tags: list[ShortText] = Field(default=[], max_length=100)


class CircuitPatch(Model):
    """Fields of a circuit to change, and the version they were read at."""

    row_version: int
    name: Annotated[Name | None, NOT_NULL] = None
    enterprise_circuit_id: ShortText | None = None
    description: LongText | None = None
    notes: LongText | None = None
    circuit_type: ChoiceValue | None = None
    port_mbps: Mbps | None = None
    down_mbps: Mbps | None = None
    up_mbps: Mbps | None = None
    a_location_hid: Hid | None = None
    a_note: Name | None = None
    z_location_hid: Hid | None = None
    z_group_hid: Hid | None = None
    z_note: Name | None = None
    cost_side: Annotated[Side | None, NOT_NULL] = None
    carrier_hid: Hid | None = None
    carrier_circuit_id: ShortText | None = None
    billing_account: ShortText | None = None
    billing_contract: Name | None = None
    a_installed_on: date | None = None
    a_activated_on: date | None = None
    a_disconnected_on: date | None = None
    z_installed_on: date | None = None
    z_activated_on: date | None = None
    z_disconnected_on: date | None = None
    production: Annotated[bool | None, NOT_NULL] = None
    support_weight: Weight | None = None
    owner_hid: Hid | None = None
    record_status: Annotated[Literal["draft", "active"] | None, NOT_NULL] = Field(
        default=None, description="Brings a retired circuit back."
    )
    tags: list[ShortText] | None = Field(default=None, max_length=100)


# --- circuit groups ------------------------------------------------------------------


class CircuitRef(Model):
    """A circuit, as a group lists it."""

    hid: str
    name: str
    enterprise_circuit_id: str | None
    circuit_type: str | None
    speed: str | None
    in_service: bool = Field(description=IN_SERVICE)
    monthly_cost: SignedMoneySum = Field(description=MONTHLY_COST)
    record_status: RecordStatus


class CircuitGroupOut(Model):
    """Circuits that may land at different sites, looked at and costed together: a
    carrier's network, which a Z side may name, or a collection (P-319)."""

    hid: str
    name: str
    kind: GroupKind = Field(
        description="network, a carrier's network or the internet that a circuit's Z side "
        "may reach, or collection, circuits put together for the enterprise's own purpose."
    )
    carrier_hid: str | None = Field(description="A network's carrier, a vendor.")
    carrier: VendorRef | None = Field(description="That vendor.")
    description: str | None
    notes: str | None
    owner_hid: str | None
    owner: OwnerRef | None
    circuits: int = Field(
        description="How many circuits it has, each once: those added to it and those whose "
        "Z side names it (P-320)."
    )
    in_service: int = Field(description="How many of them are in service today.")
    monthly_cost: SignedMoneySum = Field(
        description="What those in service cost a month today, each circuit once."
    )
    annual_cost: SignedMoneySum = Field(description="Twelve times the monthly cost.")
    tags: list[str]
    record_status: RecordStatus
    row_version: int
    created_at: datetime
    updated_at: datetime
    created_by: str | None
    updated_by: str | None


class CircuitGroupCreate(Model):
    """A new circuit group."""

    name: Name = Field(min_length=1)
    kind: GroupKind = "collection"
    carrier_hid: Hid | None = Field(default=None, description="A network's carrier, a vendor.")
    description: LongText | None = None
    notes: LongText | None = None
    owner_hid: Hid | None = None
    record_status: Literal["draft", "active"] = "active"
    tags: list[ShortText] = Field(default=[], max_length=100)


class CircuitGroupPatch(Model):
    """Fields of a circuit group to change, and the version they were read at."""

    row_version: int
    name: Annotated[Name | None, NOT_NULL] = None
    kind: Annotated[GroupKind | None, NOT_NULL] = Field(
        default=None,
        description="Not made collection while a circuit, retired or not, names it on its Z "
        "side (P-320).",
    )
    carrier_hid: Hid | None = None
    description: LongText | None = None
    notes: LongText | None = None
    owner_hid: Hid | None = None
    record_status: Annotated[Literal["draft", "active"] | None, NOT_NULL] = None
    tags: list[ShortText] | None = Field(default=None, max_length=100)


class CircuitGroupMemberOut(Model):
    """One circuit in one group: added to it, or there because its Z side names it, or
    both, listed once (P-320)."""

    hid: str | None = Field(
        description="The membership; null for a circuit that is there by its Z side alone."
    )
    group_hid: str
    circuit_hid: str
    z_side: bool = Field(description="The circuit names the group on its Z side.")
    circuit: CircuitRef
    created_at: datetime | None = Field(
        description="When it was added; null for a circuit there by its Z side alone."
    )


class CircuitGroupMembersAdd(Model):
    """Circuits to put into a group, all together, each once."""

    circuit_hids: list[Hid] = Field(min_length=1, max_length=MOST_AT_ONCE)
