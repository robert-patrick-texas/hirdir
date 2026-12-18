"""The records a file can carry: their columns, how a row finds its record, and how a
row is written.

Nothing here decides whether a value is acceptable. A row is written by the same
functions in `domain/` that the routes call, so a file goes through the rules that
every other door goes through. What is here is what belongs to files alone: the names
of the columns, the keys a row is matched by, and references written as people write
them, such as a vendor's name for a vendor.
"""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, ClassVar, Final

from sqlalchemy import and_, bindparam, func, or_, select
from sqlalchemy.orm import Session

from hirdir import ids
from hirdir.auth.roles import Role
from hirdir.db import dialect
from hirdir.db.models import (
    ADDRESS_FIELDS,
    SHIP_FIELDS,
    Address,
    Agreement,
    CapacityLine,
    CatalogEntry,
    Circuit,
    CircuitCarrier,
    CircuitContact,
    CircuitCost,
    CircuitDevice,
    CircuitGroup,
    Contact,
    ContactAssignment,
    Contract,
    ContractContact,
    ContractCoverage,
    Country,
    DeviceGroup,
    DeviceGroupMember,
    ExternalId,
    ExternalSystem,
    Item,
    ItemReplacement,
    Location,
    Network,
    Operator,
    Owner,
    OwnerMember,
    PurchaseLine,
    PurchaseRequest,
    Region,
    Registration,
    Site,
    State,
    Tag,
    Vendor,
    VendorContact,
)
from hirdir.domain import (
    addresses,
    capacity,
    carrier_contacts,
    catalog,
    circuit_groups,
    circuit_records,
    circuits,
    contacts,
    contract_contacts,
    contracts,
    countries,
    descent,
    ended,
    external_ids,
    geography,
    groups,
    health,
    held,
    hosting,
    inheritance,
    interfaces,
    items,
    labels,
    lifecycle,
    moves,
    not_renewed,
    observed,
    operators,
    owners,
    purchases,
    records,
    replacements,
    settings,
    systems,
    tags,
    weights,
)
from hirdir.domain.audit import AuditContext
from hirdir.domain.errors import DomainError, Invalid, NoSuchRecord
from hirdir.domain.lifecycle import UNSET
from hirdir.io import fields
from hirdir.io.columns import Column
from hirdir.io.fields import Listing
from hirdir.io.listing import worked_out

_MISSING: Final[Any] = object()
FEW = 2
LONG = 10_000

HID = Column("hid", limit=36, settable=False)
BOOKKEEPING = (
    Column("row_version", "integer", settable=False),
    Column("created_at", "timestamp", settable=False),
    Column("updated_at", "timestamp", settable=False),
)
STATUS = Column("record_status", limit=10)
REVIEW = Column("review_status", limit=12)
TAGS = Column("tags", "list", limit=100)
DATES = tuple(Column(name, "date", inherits=True) for name in catalog.DATES)
AMOUNTS = (
    Column("est_value", "money", inherits=True),
    Column("support_weight", "number", inherits=True),
    Column("annual_support_cost", "money", inherits=True),
)
# Not to be renewed: an item's own word, or its model's.
NOT_RENEWED = Column(not_renewed.FIELD, "boolean", inherits=True)
STREET = tuple(Column(name) for name in ADDRESS_FIELDS)
SHIPPING = (*(Column(name) for name in SHIP_FIELDS), Column("ship_instructions", limit=LONG))
COORDINATES = (Column("latitude", "degrees"), Column("longitude", "degrees"))
SAME_AS_ADDRESS = Column(geography.SAME, "boolean")
CODE = Column("code", limit=40)
NOTES = Column("notes", limit=LONG)
PATH = Column("path", limit=LONG, settable=False)
OPERATOR = Column("operator", limit=40)
# Each link `text <url>`, joined with `;`; the rules hold what each may be.
LINKS = Column(records.LINKS, "links", limit=LONG)


# --- the support weight of a place (P-139, P-155) ---

# A region and a location count their own alone; a site has the default of the setting
# where it gives none, and an export writes the weight in force with its source.
PLACE_WEIGHT = Column("support_weight", "number")
SITE_WEIGHT = Column("support_weight", "number", inherits=True)

# --- end of the support weight of a place ---

# The time zone of a site: blank, it has the application's (P-339).
TIME_ZONE = Column("time_zone", limit=64, inherits=True)


def _sources(columns: tuple[Column, ...]) -> tuple[Column, ...]:
    return tuple(
        Column(f"{column.name}_source", limit=20, settable=False)
        for column in columns
        if column.inherits
    )


def _by_hid(db: Session, model: Any, hids: set[str | None]) -> dict[str, Any]:
    wanted = {hid for hid in hids if hid}
    if len(wanted) <= FEW:
        # One row of a file refers to one or two records, and the session may well
        # hold them already.
        return {hid: db.get(model, hid) for hid in wanted}
    return {record.hid: record for record in db.scalars(select(model).where(model.hid.in_(wanted)))}


def _counted(count: int, what: str) -> str:
    """Return a count with its noun: 1 item, 2 items."""
    return f"{count} {what}" if count == 1 else f"{count} {what}s"


# What a vendor or a catalog entry that a file names and that is not known yet is made
# as: to be reviewed (P-14).
MADE_BY_A_FILE = "unreviewed"


class Run:
    """One pass through the rows of a file: who is importing, and what it has met so far.

    It finds the records that rows refer to, and makes the vendors and catalog entries
    that are missing. What it has learned while working on a row is forgotten again if
    the row is rejected, because a rejected row leaves nothing behind.
    """

    def __init__(self, db: Session, context: AuditContext, role: Role | None, mode: str) -> None:
        self.db = db
        self.context = context
        self.role = role
        self.mode = mode
        # A file in the mode `update` changes only what is there (P-334). A bulk edit holds
        # the same word, and is held to its own rules.
        self.only_there = mode == "update" and context.via == "import"
        # The row that already named each record, by the record's HID.
        self.seen: dict[str, int] = {}
        # The records the rows of this file made, of those it names: a row whose HID no
        # record has may share its key with one of them, and with no other (P-311).
        self.made: set[str] = set()
        # Records this run made because a row referred to them and they were not there.
        self.stubs: set[str] = set()
        # The kinds of record the audit trail names, read once for the HIDs a file gives
        # its new records (P-311).
        self.trail_kinds: tuple[str, ...] | None = None
        self.notes: list[str] = []
        self._undo: list[Callable[[], None]] = []
        self._vendors: dict[str, str] = {}
        # The names that no vendor answered to, which are not looked for again until a
        # vendor is made or changed (P-382 (5)).
        self._no_vendor: set[str] = set()
        self._entries: dict[tuple[str, str], str] = {}
        self._owners: dict[str, str] = {}
        # The row being worked, and the rows that named a master of each stack: the
        # one intended, and the one seen. A stack has one of each at most, so a second
        # row that names one says something else than the first, and is refused.
        self.row = 0
        self.masters: dict[tuple[str, str], int] = {}
        # The rows that moved a current member of a stack to another position, by the
        # group and the membership: whether two then hold one is judged when every row
        # is in, so that a file may swap two members or renumber them all (P-219).
        self.moved: dict[tuple[str, str], int] = {}
        # The session lets go of a record that nothing else holds. These are held, so
        # that the vendor of a thousand rows is read once and not a thousand times.
        self._held: dict[str, Any] = {}
        # --- an apply in batches (D-185) ---
        # What the rows of the batch being applied have taught, to be forgotten again
        # if the batch is undone. None outside an apply.
        self._batch: list[Callable[[], None]] | None = None
        # The role that a command of the server applies a job of its own with, which no
        # account asked for (`hirdir admin load-examples`). None, as the worker of the
        # server has it, asks for the role of whoever asked, batch by batch.
        self.given_role: Role | None = None
        # The external system a file of items or of device groups was read from, whose
        # identifier of each row, `external_id`, finds its record first (P-248, P-333).
        # None for any other file.
        self.system_hid: str | None = None
        # While the order of the rows is worked out, which writes nothing: the items that
        # have a serial number a row gives, read together, by their model and the key of
        # the number (P-324). None at any other time.
        self.by_serial: dict[tuple[str | None, str | None], Item] | None = None
        # Before each batch of a file of items, the same for the rows of the batch, and
        # the keys of the serial numbers that its rows have given or changed since, which
        # are looked up again as they stand (P-324). None outside a batch.
        self.batch_serials: dict[tuple[str | None, str | None], Item] | None = None
        self.touched_serials: set[str] = set()
        # The rows whose items are looked for together by what they are called, every row
        # while their order is worked out and those of a batch after it; the HIDs found for
        # them, once a row has asked; and what an earlier row of the batch has called an
        # item since, or calls one no more, which is looked for again (P-324). Each is a
        # column, `name` or `hostname`, and a text as it is compared.
        self.naming: Sequence[Mapping[str, Any]] | None = None
        self.names: dict[tuple[str, str], list[str]] | None = None
        self.touched_names: set[tuple[str, str]] = set()
        # The rows whose records wait to be read back together, to say what each row
        # changed, where the entity reads them so (P-324): see `hirdir.io.imports`. None
        # where each is read back after its own write.
        self.later: Any = None

    def start_row(self, number: int = 0) -> None:
        """Begin a row: nothing noted yet, nothing to forget."""
        if self._batch is not None:
            # What the row before taught stays, unless its whole batch is undone.
            self._batch.extend(self._undo)
        self.row = number
        self.notes = []
        self._undo = []

    def start_batch(self) -> None:
        """Begin a batch of an apply, after other changes may have been stored.

        What was looked up by name is looked up again, since somebody may have renamed
        it between two batches, and the records worked on are read afresh.
        """
        self.let_go()
        self.renamed()
        self._owners.clear()
        self._batch = []
        self._undo = []

    def forget_batch(self) -> None:
        """Forget what every row of the batch taught, because the batch was undone."""
        for step in reversed([*(self._batch or []), *self._undo]):
            step()
        self._batch = []
        self._undo = []
        self._held.clear()

    def forget_row(self) -> None:
        """Forget what the row taught, because the row was rejected."""
        for step in reversed(self._undo):
            step()
        self._undo = []
        self._held.clear()

    def let_go(self) -> None:
        """Let the session forget the records worked on so far, and what is held for the
        file with them (P-324)."""
        self.db.flush()
        self.db.expunge_all()
        self._held.clear()
        self.batch_serials, self.touched_serials = None, set()
        self.name_together(None)
        holding = held.of(self.db)
        if holding is not None:
            holding.drop()

    def name_together(self, rows: Sequence[Mapping[str, Any]] | None) -> None:
        """Look for the items of these rows together by what they are called, once a row
        asks; or with None, for each by itself."""
        self.naming, self.names, self.touched_names = rows, None, set()

    def _get(self, model: Any, hid: str) -> Any:
        record = self._held.get(hid)
        if record is None:
            record = self.db.get(model, hid)
            self._held[hid] = record
        return record

    def _learn(self, cache: dict[Any, Any], key: Any, value: Any) -> None:
        before = cache.get(key, _MISSING)
        cache[key] = value

        def forget() -> None:
            if before is _MISSING:
                cache.pop(key, None)
            else:
                cache[key] = before

        self._undo.append(forget)

    def _stub(self, hid: str, note: str) -> None:
        self.stubs.add(hid)
        self.notes.append(note)
        self._undo.append(lambda: self.stubs.discard(hid))

    def renamed(self) -> None:
        """A row has changed a vendor or a catalog entry itself: what was looked up
        under their names, and found or not, is looked up afresh."""
        self._vendors.clear()
        self._no_vendor.clear()
        self._entries.clear()

    def claim(self, hid: str) -> None:
        """A row describes a record this run made for a reference: it is that row's own."""
        self.stubs.discard(hid)
        self._undo.append(lambda: self.stubs.add(hid))

    def vendor(self, text: str, create: bool = False, field: str = "vendor") -> Vendor | None:
        """Return the vendor a row names, by HID, name or alias. With create, make it, but
        in a file that changes only what is there, which is refused at `field` (P-334)."""
        if ids.is_hid(text):
            vendor = self.db.get(Vendor, text)
            if vendor is not None:
                return vendor
        key = records.key(text)
        known = self._vendors.get(key)
        if known is None and key not in self._no_vendor:
            found = catalog.find_vendor(self.db, text)
            if found is not None:
                known = found.hid
                self._learn(self._vendors, key, known)
            else:
                self._no_vendor.add(key)
        if known is not None:
            return self._get(Vendor, known)
        if not create:
            return None
        if self.only_there:
            raise Invalid("there is no such vendor", {field: f"there is no vendor {text}"})
        name = records.clean(text, field)
        with ids.withheld():
            vendor = catalog.create_vendor(
                self.db, self.context, {"name": name, "review_status": MADE_BY_A_FILE}
            )
        self._no_vendor.discard(key)
        self._learn(self._vendors, key, vendor.hid)
        self._stub(vendor.hid, f"creates the vendor {vendor.name}, to be reviewed")
        return vendor

    def entry(
        self, vendor_text: str, pid: str, create: bool = False, field: str = "pid"
    ) -> CatalogEntry | None:
        """Return the catalog entry a row names by vendor and PID, or by an alias of its
        PID. With create, make it, as `vendor` does."""
        vendor = self.vendor(vendor_text, create, field.replace("pid", "vendor"))
        if vendor is None:
            return None
        key = (vendor.hid, records.key(pid))
        known = self._entries.get(key)
        if known is None:
            # By its PID, and only where no model has that, by another spelling (P-337).
            found = catalog.models_named(self.db, pid, vendor.hid)
            if found:
                known = found[0].hid
                self._learn(self._entries, key, known)
        if known is not None:
            return self._get(CatalogEntry, known)
        if not create:
            return None
        if self.only_there:
            raise Invalid(
                "there is no such model",
                {field: f"there is no model {pid} of {vendor.name} in the catalog"},
            )
        pid = records.clean(pid, field)
        with ids.withheld():
            entry = catalog.create_entry(
                self.db,
                self.context,
                {"vendor_hid": vendor.hid, "pid": pid, "review_status": MADE_BY_A_FILE},
            )
        self._learn(self._entries, key, entry.hid)
        self._stub(
            entry.hid, f"creates the catalog entry {vendor.name} {entry.pid}, to be reviewed"
        )
        return entry

    def owner(self, text: str) -> Owner:
        """Return the owner a row names, by HID or label. An owner is never made here."""
        if ids.is_hid(text):
            owner = self.db.get(Owner, text)
            if owner is not None:
                return owner
        key = records.key(text)
        known = self._owners.get(key)
        if known is None:
            known = self.db.scalar(select(Owner.hid).where(Owner.label_key == key))
            if known is None:
                raise NoSuchRecord("there is no such owner", {"owner": f"there is no owner {text}"})
            self._learn(self._owners, key, known)
        return self._get(Owner, known)

    def item(self, text: str, field: str) -> Item:
        """Return the one item a row names: by HID, serial number, asset tag or name."""
        return items.the_one(self.db, text, field)

    def names_master(self, group_hid: str, which: str, field: str) -> None:
        """Note that this row names a master of a stack, refusing a second that does."""
        before = self.masters.get((group_hid, which))
        if before is not None and before != self.row:
            raise Invalid(
                f"row {before} names the {which} master of this stack",
                {field: f"row {before} of the file names the {which} master of this stack"},
            )
        self._learn(self.masters, (group_hid, which), self.row)

    def moves(self, group_hid: str, member_hid: str) -> None:
        """Note that this row moved a member of a stack to another position."""
        self._learn(self.moved, (group_hid, member_hid), self.row)

    def place(self, text: str, field: str, level: str | None = None) -> geography.Place:
        """Return the region, site or location a row names, by its HID or its path: found
        once for the text while a file of items is worked, which changes no place
        (P-324). A text that names none is refused each time it is given."""
        return held.kept(
            self.db,
            ("place", text, level),
            lambda: geography.the_place(self.db, text, field, level),
        )

    def contact(self, text: str, field: str = "contact") -> Contact:
        """Return the one contact a row names: by HID, email address or name."""
        return contacts.the_one(self.db, text, field)

    def operator(self, text: str, field: str = "operator") -> Operator:
        """Return the operator a row names, by its HID or its label."""
        return operators.the_one(self.db, text, field)

    def contract(self, text: str, vendor: str | None = None, field: str = "contract") -> Contract:
        """Return the contract a row names, by its HID or its number. Where two vendors
        use one number, the vendor the row names says which."""
        maker = self.vendor(vendor) if vendor else None
        if vendor and maker is None:
            raise NoSuchRecord(
                "there is no such vendor", {"vendor": f"there is no vendor {vendor}"}
            )
        return contracts.the_one(self.db, text, field, maker.hid if maker is not None else None)

    def system(self, text: str, field: str = "system") -> ExternalSystem:
        """Return the external system a row names, by its HID, its name or its short name."""
        return systems.the_one(self.db, text, field)

    def network(self, text: str, field: str = "network") -> Network:
        """Return the network a row names, by HID or label. A network is never made here."""
        found = addresses.find_network(self.db, text)
        if found is None:
            raise NoSuchRecord("there is no such network", {field: f"there is no network {text}"})
        return found

    def group(self, text: str, field: str = "group") -> DeviceGroup:
        """Return the device group a row names, by HID or name."""
        found = self.db.get(DeviceGroup, text) if ids.is_hid(text) else None
        found = found or groups.find_group(self.db, text)
        if found is None:
            raise NoSuchRecord(
                "there is no such group", {field: f"there is no device group {text}"}
            )
        return found


# --- what the read of a record shows of others (P-324) ---------------------------------


def _forms(*texts: Any) -> frozenset[str]:
    """Return the forms in which texts name an item, as each rule that finds one by a text
    compares them: without regard to case."""
    return frozenset(records.key(text) for text in texts if isinstance(text, str) and text.strip())


@dataclass
class Shown:
    """What the read of a record shows of other records than itself (P-324): so that a
    row of the same batch that may change any of it has the record read first, as it
    stood after its own row, and what is read of it before a row stays true."""

    hid: str
    # The texts it is known by, which a row may name it by as a host, and those it
    # names other records by, which a record that a row makes or renames may come to
    # answer to as well.
    texts: frozenset[str]
    # Works out the records whose own state it shows, itself among them: asked only
    # where a row changes a record that is there.
    walked: Callable[[], frozenset[str]]
    _records: frozenset[str] | None = None

    def records(self) -> frozenset[str]:
        """Return the records whose own state the read shows, worked out once."""
        if self._records is None:
            self._records = self.walked()
        return self._records


@dataclass(frozen=True)
class Reach:
    """What the write of a row may change of other records than its own (P-324)."""

    # The record it changes, where there is one already.
    record: str | None
    # The hosts the record runs on, whose count of what runs on them its write may change.
    hosts: frozenset[str]
    # The texts its record is known by before and after the write, and those it names
    # other records by.
    texts: frozenset[str]

    def touches(self, shown: Shown) -> bool:
        """Say whether the write may change what a read shows."""
        return (
            shown.hid in self.hosts
            or bool(self.texts & shown.texts)
            or (self.record is not None and self.record in shown.records())
        )


# The columns that set a primary management address, and the family each is of: an
# address of either family in `mgmt_address`, which is filed under its own.
MGMT = {"mgmt_ipv4": 4, "mgmt_ipv6": 6, "mgmt_address": None}
# The spellings a site's own file is likely to use for them.
MGMT_SPELLINGS = {
    "ip_address": "mgmt_address",
    "ip": "mgmt_address",
    "mgmt_ip": "mgmt_address",
    "ipv4_address": "mgmt_ipv4",
    "ipv4": "mgmt_ipv4",
    "ipv6_address": "mgmt_ipv6",
    "ipv6": "mgmt_ipv6",
}


def _management(run: Run, field: str, hid: str, values: Mapping[str, Any]) -> None:
    """Set, change or remove the primary management addresses of an item or a group.

    There is one of each family. `mgmt_ipv4` and `mgmt_ipv6` name theirs, and
    `mgmt_address` takes either and files it under its own; cleared, it removes both.
    """
    named = [name for name in MGMT if name in values]
    if not named:
        if values.get("mgmt_network") is not None:
            raise Invalid(
                "a network is named with its address",
                {"mgmt_network": "give mgmt_address, mgmt_ipv4 or mgmt_ipv6 with it"},
            )
        return
    network: Any = addresses.UNSET
    if "mgmt_network" in values:
        label = values["mgmt_network"]
        network = run.network(label, "mgmt_network").hid if label is not None else None

    def stored(name: str) -> str | None:
        given = values[name]
        try:
            return addresses.canonical(given) if given is not None else None
        except ValueError as error:
            raise Invalid("the address is not acceptable", {name: str(error)}) from None

    # What each family is to have: an address, or nothing. The columns that name a
    # family are read first, and `mgmt_address` then fills in what they leave open.
    wanted: dict[int, str | None] = {}
    for name, which in (("mgmt_ipv4", 4), ("mgmt_ipv6", 6)):
        if name not in values:
            continue
        address = stored(name)
        if address is not None and addresses.family(address) != which:
            raise Invalid(
                "the address is of the other family",
                {name: f"an IPv{which} address; this one is IPv{addresses.family(address)}"},
            )
        wanted[which] = address
    if "mgmt_address" in values:
        address = stored("mgmt_address")
        if address is None:
            wanted.setdefault(4, None)
            wanted.setdefault(6, None)
        else:
            which = addresses.family(address)
            if wanted.get(which, address) != address:
                raise Invalid(
                    "two columns name the management address",
                    {"mgmt_address": f"mgmt_ipv{which} names another IPv{which} address"},
                )
            wanted[which] = address
    for which, address in sorted(wanted.items()):
        addresses.set_primary(run.db, run.context, field, hid, address, network, which)


def _primaries(db: Session, field: str, hids: list[str]) -> dict[str, dict[str, str | None]]:
    """Return the management columns of each record: its primary address of each family,
    either of them as `mgmt_address`, and the label of the network it is under."""
    found = addresses.of_holders(db, field, hids)
    networks = _by_hid(
        db, Network, {address.network_hid for listed in found.values() for address in listed}
    )
    columns: dict[str, dict[str, str | None]] = {}
    for hid, listed in found.items():
        primary = {addresses.family(one.address): one for one in listed if one.is_primary}
        first = primary.get(4) or primary.get(6)
        # One column names the network of both. Where the two are under different
        # networks it says nothing, and a file that is loaded back leaves each where
        # it is: the file of addresses holds every address with its own network.
        under = {one.network_hid for one in primary.values()}
        shared = next(iter(under)) if len(under) == 1 else None
        columns[hid] = {
            "mgmt_address": first.address if first else None,
            "mgmt_ipv4": primary[4].address if 4 in primary else None,
            "mgmt_ipv6": primary[6].address if 6 in primary else None,
            "mgmt_network": networks[shared].label if shared else None,
        }
    return columns


NO_MGMT: Mapping[str, str | None] = dict.fromkeys((*MGMT, "mgmt_network"))
MANAGEMENT = (
    # Every address is in a file of its own, so an export writes these when asked.
    Column("mgmt_address", limit=45, listed=False),
    Column("mgmt_ipv4", limit=45, listed=False),
    Column("mgmt_ipv6", limit=45, listed=False),
    Column("mgmt_network", limit=100, listed=False),
)
OBSERVATION = (Column("observed_status", limit=12), Column("observed_at", "timestamp"))
# The hardware a tool saw of an item, and what it saw of the members of a stack (P-336).
HARDWARE = (
    Column("observed_vendor"),
    Column("observed_pid", limit=100),
    Column("observed_serial_number", limit=100),
    Column(observed.HARDWARE_AT, "timestamp"),
)
MEMBERS_SEEN = (Column(observed.MEMBERS, "members"), Column(observed.MEMBERS_AT, "timestamp"))


def _status(values: Mapping[str, Any], record: Any) -> dict[str, Any]:
    """Return the record status a row sets. An import does not retire a record that is
    there; a row that makes a record, with the HID it gives as every export writes one,
    may make it retired (P-311). Without an HID, such a row would make a retired twin at
    each load, the records that are retired being passed over by the keys of a file."""
    if "record_status" not in values:
        return {}
    wanted = values["record_status"]
    if wanted is not None and records.key(wanted) == records.RETIRED:
        if record is None and values.get("hid"):
            return {"record_status": records.RETIRED}
        if record is None:
            raise Invalid(
                "an import does not retire",
                {
                    "record_status": "a row makes a record retired with the HID it gives, "
                    "as an export writes it; a file does not retire"
                },
            )
        if record.record_status == records.RETIRED:
            return {}
        raise Invalid(
            "an import does not retire",
            {"record_status": "retire the record on its own page; a file does not retire"},
        )
    return {"record_status": wanted}


def says_retired(values: Mapping[str, Any]) -> bool:
    """Say whether a row gives its record the status `retired` (P-311)."""
    wanted = values.get("record_status")
    return isinstance(wanted, str) and records.key(wanted) == records.RETIRED


def _plain_fields(values: Mapping[str, Any], names: tuple[str, ...]) -> dict[str, Any]:
    return {name: values[name] for name in names if name in values}


def _new(given: dict[str, Any]) -> dict[str, Any]:
    """Return the fields of a new record: one that is cleared is simply not given."""
    return {name: value for name, value in given.items() if value is not None}


class Entity:
    """One kind of record that a file can carry."""

    name: ClassVar[str]
    record_type: ClassVar[str]
    model: ClassVar[Any]
    listing: ClassVar[Listing]
    columns: ClassVar[tuple[Column, ...]]
    # The names a filter has for the same columns.
    aliases: ClassVar[Mapping[str, str]] = {}
    # The column a row reads for a field the rules name otherwise.
    renamed: ClassVar[Mapping[str, str]] = {}
    # The columns a bulk edit may not set: they tell one record from another.
    not_in_bulk: ClassVar[frozenset[str]] = frozenset()
    # The columns that the clock sets when a row gives them no moment, or that are worked
    # out. A preview and its apply are made at different moments, so what a row is said to
    # do leaves such a column out unless the row itself gives it.
    by_the_clock: ClassVar[frozenset[str]] = frozenset()
    # The columns that say again what other columns say, and are never told as
    # changed: `mgmt_address` is the management address of one family or the other,
    # and each of those has a column of its own, which is the one that is told.
    restated: ClassVar[frozenset[str]] = frozenset()
    # What `read_for` gives beside the columns, which is no column of the file and is
    # still told as changed where a row changes it: the status of an item's registration
    # with the system a file was read from (P-248).
    told: ClassVar[tuple[str, ...]] = ()
    # What the rows of a bulk edit alone may hold beside the columns: no file has it, and
    # no export writes it (P-349).
    in_bulk: ClassVar[Mapping[str, Column]] = {}
    # A row whose HID no record of the table has is matched by its key where a record has
    # it, and makes its record with the HID only where none has: a list that every
    # inventory starts with, each with HIDs of its own, so that a file of another
    # inventory finds what this one has (P-321).
    keyed_beside_hid: ClassVar[bool] = False
    # The columns whose values an input format may write in another form than the file
    # gives them (P-322): what a row changes of one says the file's value beside it.
    formatted: ClassVar[frozenset[str]] = frozenset()
    # Whether the records of a batch of rows are read back together, after the batch, to
    # say what each row changed, and not each after its own write (P-324). An entity that
    # does says, in `shown` and `reach`, what of other records a read shows and a row may
    # change, so that a record is read first where a later row may change what it shows.
    reads_together: ClassVar[bool] = False
    # Whether a run of a file of this entity holds what it cannot change, looked up once
    # for the file and not for each row (`hirdir.domain.held`, P-324): the places, the
    # operators, the settings, the lifecycle rules and the kinds of the models. An entity
    # whose rows write any of them holds nothing, or names in `holds_not` what they write,
    # which is looked up each time (P-361).
    holds: ClassVar[bool] = False
    holds_not: ClassVar[frozenset[str]] = frozenset()
    # The columns that a record that is there always has a value in: what it belongs to,
    # and fields that never go blank. A clear is refused there, in the words of the API's
    # null, before a rule of the domain says it in its own (P-385 (1)); so it is in
    # `record_status` of every table. A row that makes its record leaves a cleared one out.
    kept: ClassVar[frozenset[str]] = frozenset()

    def shown(self, run: Run, record: Any) -> Shown:
        """Return what the read of a record shows of other records (P-324)."""
        raise NotImplementedError

    def reach(self, run: Run, record: Any | None, values: Mapping[str, Any]) -> Reach:
        """Return what the write of a row may change of other records than its own."""
        raise NotImplementedError

    def ready(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> None:
        """Before a batch of rows is worked: read together what its rows will look up
        one by one, where nothing a row of the batch does can change what is found
        (P-324). Most entities read nothing ahead."""

    def column(self, name: str) -> Column | None:
        """Return the column with a name, as a file or as a filter names it."""
        wanted = records.key(name)
        wanted = self.aliases.get(wanted, wanted)
        for column in self.columns:
            if column.name == wanted:
                return column
        return None

    @property
    def settable(self) -> tuple[Column, ...]:
        """The columns an import may set, in the order an export writes them."""
        return tuple(column for column in self.columns if column.settable)

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Return the record a row with no HID names, or None when it names a new one."""
        raise NotImplementedError

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        """Return how a row names its record, for a person to read."""
        raise NotImplementedError

    def found_now(self, run: Run, values: Mapping[str, Any], record: Any) -> str:
        """Say what stands in the way of a row that was previewed to make its record, now
        that its key finds `record`: that record, by its kind and by what `called` gives
        (P-365, P-373)."""
        kind = self.record_type.replace("_", " ")
        return f"{self.key(values, record)} is the {kind} {self.called(run, record)} now"

    def called(self, run: Run, record: Any) -> str:
        """Return what a record of the entity is called for people: its label, or else its
        key with no row, or its HID (P-373)."""
        named = labels.of_records(run.db, self.record_type, [record]).get(record.hid)
        return named or self.key({}, record) or record.hid

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        """Create the record of a row, or change the one it matched. Return it.

        `new` says the record did not exist before this file, also when an earlier row
        made it for a reference and `record` is therefore given.
        """
        raise NotImplementedError

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        """Return the columns of each record, typed. With own, stored values and not
        the ones in force."""
        raise NotImplementedError

    def read_for(self, run: Run, found: list[Any]) -> list[dict[str, Any]]:
        """Return the columns of each record as a row of the run's file is compared with
        them: what `read` gives, and what only the file's own system knows."""
        return self.read(run.db, found)

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Return the numbers of the rows, from 1, in the order they are to be worked.

        That is the order of the file, unless a row leans on what another row of the
        same file does to a record above it.
        """
        return list(range(1, len(rows) + 1))

    def finish(self, run: Run) -> dict[int, list[dict[str, str]]]:
        """Return the rows that cannot stand once the whole file is worked, with why.

        Most records are right or wrong a row at a time. The members of a stack are
        right together, so they are checked when all of them are in. An apply asks it
        at the end of each batch, which holds every row that `together` keeps with
        another.
        """
        return {}

    # --- an apply in batches (D-185) ---

    def together(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[Any]:
        """Return, for each row, what it is checked together with, or None.

        An apply works the rows in batches. Rows that share a value here are put in one
        batch however many they are, so that what is checked of them together is
        checked with all of them in.
        """
        return [None] * len(rows)


def _kept(record: Any) -> dict[str, Any]:
    return {
        "hid": record.hid,
        "row_version": record.row_version,
        "created_at": record.created_at,
        "updated_at": record.updated_at,
    }


class Reported(Entity):
    """A record that a file of what a tool reports may hold: an item, or a device group
    (P-248, P-333)."""

    # The field of a registration that names the record.
    holder: ClassVar[str]
    # So that a row that brings a registration back, or makes one, says so.
    told = ("registration",)

    def _find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a record by what any file of the entity names it by."""
        raise NotImplementedError

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        return self.find_how(run, values)[0]

    def find_how(self, run: Run, values: Mapping[str, Any]) -> tuple[Any | None, bool]:
        """Match a row to a record, and say whether the system's identifier found it. The
        first rule that applies decides.

        A row of a file read from an external system that gives `external_id` is first
        the record registered with that system under it, whatever it is called now
        (P-248); one whose registration is `removed` is found so only where no other has
        the identifier (P-349). Otherwise the order is on the data model page under
        "Identity and matching". A record found so that the system knows under another
        identifier, and an identifier two records have, are errors on the row, never a
        guess. Whether a retired record found so is refused is the mode's rule, which
        `imports` reads.
        """
        given = values.get("external_id")
        if run.system_hid is None or not given:
            return self._find(run, values), False
        registered = systems.registered_as(run.db, run.system_hid, self.holder, given)
        if len(registered) > 1:
            what = systems.HOLDERS[self.holder][1]
            raise Invalid(
                f"more than one {what} is registered as {given}",
                {"external_id": f"more than one {what} is registered with the system under this"},
            )
        if registered:
            return run.db.get_one(self.model, getattr(registered[0], self.holder)), True
        found = self._find(run, values)
        if found is not None:
            known = systems.find_registration(run.db, run.system_hid, self.holder, found.hid)
            systems.refuse_known_otherwise(known, self.holder, given)
        return found, False

    def known_now(self, run: Run, values: Mapping[str, Any]) -> str | None:
        """Return the note on a row whose HID names no record: which record the file's
        system knows under the row's identifier now (P-358). None for a row that gives no
        identifier, and in a file of no system."""
        given = values.get("external_id")
        if run.system_hid is None or not given:
            return None
        return systems.known_now(run.db, run.system_hid, self.holder, given, values["hid"])

    def _registered(self, run: Run, record: Any, values: Mapping[str, Any]) -> None:
        """Say that the file's system reports the record now, under the row's identifier:
        its registration, made where it has none, is `registered` and confirmed at this
        moment (P-248), with the state that people set in the system where the row gives it
        (P-389). One that is `removed` stays so, and the row says it (P-349). A row with no
        identifier registers nothing, and so has no such state to give."""
        if run.system_hid is None:
            return
        given, own = values.get("external_id"), _plain_fields(values, (OWN_STATE.name,))
        if given:
            stays = systems.reported(
                run.db, run.context, run.system_hid, self.holder, record.hid, given, own
            )
            if stays is not None:
                run.notes.append(stays)
        elif own:
            raise Invalid(
                "the state is of a registration", {OWN_STATE.name: "give external_id with it"}
            )

    @staticmethod
    def _newest(run: Run, record: Any, given: dict[str, Any]) -> dict[str, Any]:
        """Return what a row gives its record, in a file read from a system without what
        was seen before what is on record, which the row's notes say (P-350)."""
        if run.system_hid is None:
            return given
        left, notes = health.without_older(given, record, settings.time_zone(run.db))
        run.notes.extend(notes)
        return left

    def _with_registrations(
        self, run: Run, found: Sequence[Any], rows: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Return what was read of the records with what the file's system knows of each."""
        if run.system_hid is not None:
            hids = [record.hid for record in found]
            known = systems.of_system(run.db, run.system_hid, self.holder, hids)
            for record, row in zip(found, rows, strict=True):
                registration = known.get(record.hid)
                row["external_id"] = registration.external_id if registration else None
                row[OWN_STATE.name] = registration.own_admin_state if registration else None
                row["registration"] = registration.status if registration else None
        return rows


# The identifier of a record in the system the file was read from (P-248): read only with
# that system, and written by an export only where asked for by name.
EXTERNAL_ID = Column("external_id", limit=200, listed=False)
# The state that people set for it in that system (P-389), read and written as that is.
OWN_STATE = Column("own_admin_state", limit=12, listed=False)


class Countries(Entity):
    """The list of countries an address takes its country from (P-321). A row is an
    Admin's to apply: one that makes or changes a country is refused for any other role,
    and one that changes nothing is nobody's to refuse, so that the file of every table
    loads back into the inventory it came from."""

    name = "countries"
    record_type = "country"
    kept = frozenset({"code", "name"})
    model = Country
    listing = fields.COUNTRIES
    keyed_beside_hid = True
    columns = (
        HID,
        Column("code", limit=10),
        Column("name", limit=countries.NAME_LENGTH),
        *BOOKKEEPING,
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        code = values.get("code")
        if not code:
            return None
        return run.db.scalar(select(Country).where(Country.code == code.upper()))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("code") or values.get("name") or (record.code if record else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, countries.COUNTRY_FIELDS)
        if record is None:
            return countries.create_country(run.db, run.context, given, run.role)
        return countries.update_country(
            run.db, run.context, record.hid, record.row_version, given, run.role
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        return [{**_kept(one), "code": one.code, "name": one.name} for one in found]


class States(Entity):
    """The list of states, each of a country of the list of countries (P-321). A row is
    found by its HID, or else by its code within its country, which it names by its code
    or its name, and is an Admin's to apply as a row of countries is."""

    name = "states"
    record_type = "state"
    kept = frozenset({"country", "code", "name"})
    model = State
    listing = fields.STATES
    keyed_beside_hid = True
    columns = (
        HID,
        Column("country", limit=countries.NAME_LENGTH),
        Column("code", limit=10),
        Column("name", limit=countries.NAME_LENGTH),
        *BOOKKEEPING,
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        named, code = values.get("country"), values.get("code")
        if not named or not code:
            return None
        country = countries.find_country(run.db, named)
        if country is None:
            return None
        return run.db.scalar(
            select(State).where(State.country == country.code, State.code == code.upper())
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        if record is not None and not values.get("code"):
            return f"{record.country}-{record.code}"
        return "-".join(str(values[name]) for name in ("country", "code") if values.get(name))

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, countries.STATE_FIELDS)
        if record is None:
            return countries.create_state(run.db, run.context, given, run.role)
        return countries.update_state(
            run.db, run.context, record.hid, record.row_version, given, run.role
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        return [
            {**_kept(one), "country": one.country, "code": one.code, "name": one.name}
            for one in found
        ]


class Tags(Entity):
    """Tags."""

    name = "tags"
    record_type = "tag"
    kept = frozenset({"label"})
    model = Tag
    listing = fields.TAGS
    columns = (
        HID,
        Column("label", limit=100),
        Column("colour", limit=20),
        Column("description", limit=LONG),
        *BOOKKEEPING,
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        label = values.get("label")
        if not label:
            return None
        return run.db.scalar(select(Tag).where(Tag.label_key == records.key(label)))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("label") or (record.label if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("label", "colour", "description"))
        if record is None:
            return tags.create_tag(run.db, run.context, _new(given))
        return tags.update_tag(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        return [
            {
                **_kept(tag),
                "label": tag.label,
                "colour": tag.colour,
                "description": tag.description,
            }
            for tag in found
        ]


class Vendors(Entity):
    """Vendors."""

    name = "vendors"
    record_type = "vendor"
    kept = frozenset({"review_status"})
    model = Vendor
    listing = fields.VENDORS
    columns = (
        HID,
        Column("name"),
        Column("aliases", "list"),
        Column("enterprise_number", "integer"),
        Column("notes", limit=LONG),
        REVIEW,
        *BOOKKEEPING,
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name = values.get("name")
        return run.vendor(name) if name else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("name") or (record.name if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(
            values, ("name", "aliases", "enterprise_number", "notes", "review_status")
        )
        if given.get("aliases", _MISSING) is None:
            given["aliases"] = []
        run.renamed()
        if record is None:
            return catalog.create_vendor(run.db, run.context, _new(given))
        if not values.get("hid") and "name" in given:
            # Found by its name or by an alias. A row that calls a vendor by another of
            # its spellings does not rename it.
            del given["name"]
        return catalog.update_vendor(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        return [
            {
                **_kept(vendor),
                "name": vendor.name,
                "aliases": list(vendor.aliases),
                "enterprise_number": vendor.enterprise_number,
                "notes": vendor.notes,
                "review_status": vendor.review_status,
            }
            for vendor in found
        ]


class Owners(Entity):
    """Owners."""

    name = "owners"
    record_type = "owner"
    model = Owner
    listing = fields.OWNERS
    columns = (
        HID,
        Column("label"),
        Column("organization"),
        Column("is_external", "boolean"),
        Column("exception_reason", limit=LONG),
        STATUS,
        TAGS,
        *BOOKKEEPING,
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        label = values.get("label")
        if not label:
            return None
        return run.db.scalar(select(Owner).where(Owner.label_key == records.key(label)))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("label") or (record.label if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {
            **_plain_fields(
                values, ("label", "organization", "is_external", "exception_reason", "tags")
            ),
            **_status(values, record),
        }
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        if record is None:
            return owners.create_owner(run.db, run.context, _new(given))
        return owners.update_owner(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        labels = tags.labels_of(db, self.record_type, [owner.hid for owner in found])
        return [
            {
                **_kept(owner),
                "label": owner.label,
                "organization": owner.organization,
                "is_external": owner.is_external,
                "exception_reason": owner.exception_reason,
                "record_status": owner.record_status,
                "tags": labels[owner.hid],
            }
            for owner in found
        ]


def _region_named(atlas: geography.Atlas, hid: str | None) -> str | None:
    """Return how a file names a region: by its path, unless the path has the form of
    an HID and would be read as one. Only a region at the top can be named so."""
    return items.name_or_hid(atlas.region_path(hid), hid) if hid else None


def _in_force_parts(text: Any) -> int:
    """Return how many names a path holds, for working a place before what is in it."""
    return len(text.split(geography.SEPARATOR)) if isinstance(text, str) and text.strip() else 0


class _Places(Entity):
    """What the files of regions, sites and locations share."""

    level: ClassVar[str]
    _fields: ClassVar[tuple[str, ...]]

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("region", "site", "parent", "name")]
        return geography.JOINED.join(str(part) for part in named if part) or (
            record.name if record is not None else ""
        )

    def _given(self, values: Mapping[str, Any], record: Any | None) -> dict[str, Any]:
        given = {**_plain_fields(values, (*self._fields, "tags")), **_status(values, record)}
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        if given.get(records.LINKS, _MISSING) is None:
            given[records.LINKS] = []
        return given

    @staticmethod
    def _operator(run: Run, values: Mapping[str, Any], given: dict[str, Any]) -> None:
        """Take the operator a row names for a place, by its label."""
        if "operator" in values:
            named = values["operator"]
            given["operator_hid"] = run.operator(named).hid if named is not None else None

    @staticmethod
    def _labels(db: Session, found: list[Any]) -> dict[str, str]:
        """Return how a file names the operator of each place that has one."""
        marks = _by_hid(db, Operator, {record.operator_hid for record in found})
        return {hid: items.name_or_hid(mark.label, hid) for hid, mark in marks.items()}

    def _store(self, run: Run, record: Any | None, given: dict[str, Any]) -> Any:
        if record is None:
            return geography.create_place(run.db, run.context, self.level, _new(given))
        if given.get("record_status") == "active" and record.record_status != "active":
            # The row opens the place, which reaches into the inventory: a preview
            # says what moves in, as the page of the place does before it is opened.
            found = moves.opening(run.db, geography.get_place(run.db, self.level, record.hid))
            if found.items or found.device_groups:
                what = (
                    f"{_counted(found.items, 'item')} and "
                    f"{_counted(found.device_groups, 'device group')} planned for it"
                )
                if found.waits_for is None:
                    run.notes.append(f"making it active moves in {what}")
                else:
                    run.notes.append(
                        f"{what} move in once {found.waits_for.record.name} is active too"
                    )
        return geography.update_place(
            run.db, run.context, self.level, record.hid, record.row_version, given
        )

    def _row(self, record: Any, labels: dict[str, list[str]], path: str) -> dict[str, Any]:
        return {
            **_kept(record),
            **{name: getattr(record, name) for name in self._fields},
            "record_status": record.record_status,
            "tags": labels[record.hid],
            "path": path,
        }


class Regions(_Places):
    """Regions."""

    name = "regions"
    record_type = "region"
    kept = frozenset({"name"})
    level = geography.REGION
    model = Region
    listing = fields.REGIONS
    columns = (
        HID,
        Column("name"),
        Column("parent", limit=LONG),
        CODE,
        *SHIPPING,
        OPERATOR,
        PLACE_WEIGHT,
        LINKS,
        NOTES,
        STATUS,
        TAGS,
        PATH,
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "parent.name": "parent",
        "parent_region_hid": "parent",
    }
    renamed: ClassVar[Mapping[str, str]] = {"parent_region_hid": "parent"}
    _fields = ("name", "code", *geography.SHIPPING, "support_weight", records.LINKS, "notes")

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name, parent = values.get("name"), values.get("parent")
        if not name:
            return None
        # Among the regions of the one it is in, and at the top when it is in none: a
        # region of the same name elsewhere is another record.
        within = run.place(parent, "parent", geography.REGION) if parent else None
        found = geography.find_within(run.db, within, name)
        return found.record if found is not None and found.level == geography.REGION else None

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work a region before the regions of the same file that are within it."""
        return sorted(
            range(1, len(rows) + 1),
            key=lambda number: (_in_force_parts(rows[number - 1].get("parent")), number),
        )

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = self._given(values, record)
        if "parent" in values:
            parent = values["parent"]
            given["parent_region_hid"] = (
                run.place(parent, "parent", geography.REGION).hid if parent is not None else None
            )
        self._operator(run, values, given)
        return self._store(run, record, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        atlas = geography.Atlas(db)
        labels = tags.labels_of(db, self.record_type, [region.hid for region in found])
        marks = self._labels(db, found)
        return [
            {
                **self._row(region, labels, atlas.region_path(region.hid)),
                "operator": marks.get(region.operator_hid or ""),
                "parent": _region_named(atlas, region.parent_region_hid),
            }
            for region in found
        ]


class Sites(_Places):
    """Sites."""

    name = "sites"
    record_type = "site"
    kept = frozenset({"name", "region"})
    level = geography.SITE
    model = Site
    listing = fields.SITES
    columns = (
        HID,
        Column("name"),
        Column("region", limit=LONG),
        CODE,
        *STREET,
        *SHIPPING,
        SAME_AS_ADDRESS,
        OPERATOR,
        *COORDINATES,
        TIME_ZONE,
        SITE_WEIGHT,
        LINKS,
        NOTES,
        STATUS,
        TAGS,
        PATH,
        *_sources((TIME_ZONE, SITE_WEIGHT)),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "region.name": "region",
        "region_hid": "region",
        "effective.support_weight": "support_weight",
    }
    renamed: ClassVar[Mapping[str, str]] = {"region_hid": "region"}
    _fields = (
        "name",
        "code",
        *ADDRESS_FIELDS,
        *geography.SHIPPING,
        geography.SAME,
        "latitude",
        "longitude",
        records.LINKS,
        "notes",
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name, region = values.get("name"), values.get("region")
        if not name or not region:
            return None
        within = run.place(region, "region", geography.REGION)
        return run.db.scalar(
            select(Site).where(Site.region_hid == within.hid, Site.name_key == records.key(name))
        )

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = self._given(values, record)
        if values.get("region"):
            given["region_hid"] = run.place(values["region"], "region", geography.REGION).hid
        elif "region" in values:
            # A new site has no region to fall back on; one that is there is held by `kept`.
            records.required("region", None)
        self._operator(run, values, given)
        if "support_weight" in values and not self._in_force(run, record, values):
            given["support_weight"] = values["support_weight"]
        if "time_zone" in values and not self._same_zone(run, record, values["time_zone"]):
            given["time_zone"] = values["time_zone"]
        return self._store(run, record, given)

    @staticmethod
    def _same_zone(run: Run, record: Any | None, name: str | None) -> bool:
        """Say whether a row holds the very time zone a site with none of its own has in
        force, the application's, and so says nothing new of it (D-65)."""
        if name is None or (record is not None and record.time_zone is not None):
            return False
        return records.key(name) == records.key(settings.time_zone(run.db))

    @staticmethod
    def _in_force(run: Run, record: Any | None, values: Mapping[str, Any]) -> bool:
        """Say whether a row holds the very support weight the site has in force, and so
        says nothing new of it (D-65): the default, where it gives none of its own, or
        the minimum its weight is raised to."""
        weight = values["support_weight"]
        if weight is None:
            return False
        figures = weights.in_force(run.db)
        if record is None:
            in_force = weights.resolved(inheritance.NOTHING, "site", figures)
        else:
            in_force = weights.of_site(record, figures)
        own = record.support_weight if record is not None else None
        return weight == in_force.value and (own is None or in_force.raised)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        atlas = geography.Atlas(db)
        atlas.take(found)
        labels = tags.labels_of(db, self.record_type, [site.hid for site in found])
        marks = self._labels(db, found)
        figures = weights.in_force(db)
        setting = settings.time_zone(db)
        rows = []
        for site in found:
            weight = weights.of_site(site, figures)
            zone = geography.zone_in_force(site, setting)
            rows.append(
                {
                    **self._row(site, labels, atlas.site_path(site.hid)),
                    "operator": marks.get(site.operator_hid or ""),
                    "region": _region_named(atlas, site.region_hid),
                    # Its own, or with values in force the one it counts at (P-155).
                    "support_weight": site.support_weight if own else weight.value,
                    "support_weight_source": weight.source,
                    # Its own, or with values in force the one it has (P-339).
                    "time_zone": site.time_zone if own else zone.value,
                    "time_zone_source": zone.source,
                }
            )
        return rows


class Locations(_Places):
    """Locations."""

    name = "locations"
    record_type = "location"
    level = geography.LOCATION
    model = Location
    kept = frozenset({"site", "name"})
    listing = fields.LOCATIONS
    columns = (
        HID,
        Column("name"),
        Column("site", limit=LONG),
        Column("parent", limit=LONG),
        CODE,
        Column("kind", limit=40),
        *STREET,
        *SHIPPING,
        SAME_AS_ADDRESS,
        OPERATOR,
        *COORDINATES,
        PLACE_WEIGHT,
        LINKS,
        NOTES,
        STATUS,
        TAGS,
        PATH,
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "site.name": "site",
        "site_hid": "site",
        "parent.name": "parent",
        "parent_location_hid": "parent",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "site_hid": "site",
        "parent_location_hid": "parent",
    }
    _fields = (
        "name",
        "code",
        "kind",
        *ADDRESS_FIELDS,
        *geography.SHIPPING,
        geography.SAME,
        "latitude",
        "longitude",
        "support_weight",
        records.LINKS,
        "notes",
    )

    @staticmethod
    def _where(
        run: Run, values: Mapping[str, Any], record: Any | None
    ) -> tuple[geography.Place | None, geography.Place | None]:
        """Return the site a row names and the location its location is in.

        The parent is named whole, or from the site down, and a row that names it whole
        need not name the site.
        """
        site_text, parent_text = values.get("site"), values.get("parent")
        site = run.place(site_text, "site", geography.SITE) if site_text else None
        if site is None and record is not None:
            site = geography.get_place(run.db, geography.SITE, record.site_hid)
        parent = None
        if parent_text:
            parent = geography.find_place(run.db, parent_text)
            if (parent is None or parent.level != geography.LOCATION) and site is not None:
                # Named from the site down. A region or a site that answers to the
                # same words from the top is not what is in this site.
                parent = geography.find_within(run.db, site, parent_text, codes=True)
            if parent is None or parent.level != geography.LOCATION:
                raise NoSuchRecord(
                    "there is no such location", {"parent": f"there is no location {parent_text}"}
                )
            if site is None:
                site = geography.get_place(run.db, geography.SITE, parent.record.site_hid)
        return site, parent

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name = values.get("name")
        if not name:
            return None
        site, parent = self._where(run, values, None)
        if site is None:
            return None
        # Among the locations of the one it is in, or of the site when it is in none.
        found = geography.find_within(run.db, parent or site, name)
        if found is None or found.level != geography.LOCATION:
            return None
        return found.record

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work a location before the locations of the same file that are within it."""

        to_site: dict[str, int] = {}

        def depth(row: Mapping[str, Any]) -> int:
            """Return how deep within its site the row's location is: the names of
            its parent, without those that lead to the site when it is named whole."""
            parent = row.get("parent")
            if not isinstance(parent, str) or ids.is_hid(parent.strip()):
                return 0
            if parent not in to_site:
                to_site[parent] = geography.names_to_site(run.db, parent)
            return _in_force_parts(parent) - to_site[parent]

        return sorted(range(1, len(rows) + 1), key=lambda number: (depth(rows[number - 1]), number))

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = self._given(values, record)
        site, parent = self._where(run, values, record)
        if "site" in values or record is None:
            if site is None:
                raise Invalid("a location is in a site", {"site": "name the site it is in"})
            given["site_hid"] = site.hid
        if "parent" in values:
            given["parent_location_hid"] = parent.hid if parent is not None else None
        self._operator(run, values, given)
        return self._store(run, record, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        atlas = geography.Atlas(db)
        atlas.take(found)
        atlas.read_locations(location.parent_location_hid for location in found)
        atlas.read_sites(location.site_hid for location in found)
        labels = tags.labels_of(db, self.record_type, [location.hid for location in found])
        marks = self._labels(db, found)
        return [
            {
                **self._row(location, labels, atlas.location_path(location.hid)),
                "operator": marks.get(location.operator_hid or ""),
                "site": atlas.site_path(location.site_hid),
                "parent": atlas.location_path(location.parent_location_hid) or None,
            }
            for location in found
        ]


class Contacts(Entity):
    """Contacts."""

    name = "contacts"
    record_type = "contact"
    model = Contact
    listing = fields.CONTACTS
    columns = (
        HID,
        Column("name"),
        Column("organization"),
        Column("email", limit=254),
        Column("phone", limit=50),
        Column("phone2", limit=50),
        NOTES,
        STATUS,
        TAGS,
        # The username of the user the contact is (P-172): users are not carried by files.
        Column("user", limit=64, settable=False),
        *BOOKKEEPING,
    )
    _direct = ("name", "organization", "email", "phone", "phone2", "notes", "tags")
    formatted = frozenset({"email", "phone", "phone2"})

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a contact: by its email address, and with none by its name."""
        email, name = values.get("email"), values.get("name")
        if email:
            return run.db.scalar(select(Contact).where(Contact.email_key == records.key(email)))
        if not name:
            return None
        named = list(
            run.db.scalars(select(Contact).where(Contact.name_key == records.key(name)).limit(50))
        )
        if len(named) <= 1:
            return named[0] if named else None
        # Of several of one name, a row with no email address is the one that has none.
        bare = [contact for contact in named if contact.email is None]
        if len(bare) != 1:
            raise Invalid(
                f"more than one contact is called {name}",
                {"name": "more than one contact answers to this; give its email address or HID"},
            )
        return bare[0]

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return (
            values.get("email") or values.get("name") or (record.name if record is not None else "")
        )

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        if record is None:
            return contacts.create_contact(run.db, run.context, _new(given))
        return contacts.update_contact(
            run.db, run.context, record.hid, record.row_version, given, run.role
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        labels = tags.labels_of(db, self.record_type, [contact.hid for contact in found])
        users = contacts.users_of(db, [contact.hid for contact in found])
        return [
            {
                **_kept(contact),
                **{name: getattr(contact, name) for name in self._direct if name != "tags"},
                "record_status": contact.record_status,
                "tags": labels[contact.hid],
                "user": users[contact.hid].username if contact.hid in users else None,
            }
            for contact in found
        ]


class Operators(Entity):
    """Operators: the labels, and who is behind each."""

    name = "operators"
    record_type = "operator"
    kept = frozenset({"label"})
    model = Operator
    listing = fields.OPERATORS
    columns = (
        HID,
        Column("label", limit=40),
        Column("description", limit=LONG),
        Column("colour", limit=20),
        Column("contact", limit=254),
        STATUS,
        Column("is_open", "boolean", settable=False),
        # Internal where the contact behind it is a user's, external where not (P-172),
        # and that contact's email and numbers, which are changed on the contact.
        Column("scope", limit=10, settable=False),
        Column("contact_email", limit=254, settable=False),
        Column("contact_phone", limit=50, settable=False),
        Column("contact_phone2", limit=50, settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "contact_hid": "contact",
        "contact.name": "contact",
        "contact.email": "contact",
    }
    renamed: ClassVar[Mapping[str, str]] = {"contact_hid": "contact"}

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        label = values.get("label")
        if not label:
            return None
        return run.db.scalar(select(Operator).where(Operator.label_key == records.key(label)))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("label") or (record.label if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {
            **_plain_fields(values, ("label", "description", "colour")),
            **_status(values, record),
        }
        if "contact" in values:
            named = values["contact"]
            given["contact_hid"] = run.contact(named).hid if named is not None else None
        if record is None:
            return operators.create_operator(run.db, run.context, _new(given))
        return operators.update_operator(
            run.db, run.context, record.hid, record.row_version, given, run.role
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        people = _by_hid(db, Contact, {operator.contact_hid for operator in found})
        named = contacts.reference_texts(db, list(people.values()))
        users = contacts.users_of(db, list(people))
        rows = []
        for operator in found:
            person = people.get(operator.contact_hid or "")
            rows.append(
                {
                    **_kept(operator),
                    "label": operator.label,
                    "description": operator.description,
                    "colour": operator.colour,
                    "contact": named[operator.contact_hid] if operator.contact_hid else None,
                    "record_status": operator.record_status,
                    "is_open": operators.is_open(operator, person),
                    "scope": operators.scope(person, users),
                    "contact_email": person.email if person else None,
                    "contact_phone": person.phone if person else None,
                    "contact_phone2": person.phone2 if person else None,
                }
            )
        return rows


class ContactAssignments(Entity):
    """The contacts of regions, sites and locations, each in a role."""

    name = "contact_assignments"
    record_type = "contact_assignment"
    kept = frozenset({"priority"})
    model = ContactAssignment
    listing = fields.CONTACT_ASSIGNMENTS
    columns = (
        HID,
        Column("region", limit=LONG),
        Column("site", limit=LONG),
        Column("location", limit=LONG),
        Column("role", limit=40),
        Column("contact", limit=254),
        Column("priority", "integer"),
        Column("stop_inheritance", "boolean"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "region_hid": "region",
        "site_hid": "site",
        "location_hid": "location",
        "contact_hid": "contact",
        "contact.name": "contact",
        "contact.email": "contact",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "region_hid": "region",
        "site_hid": "site",
        "location_hid": "location",
        "contact_hid": "contact",
    }
    _levels = (geography.REGION, geography.SITE, geography.LOCATION)

    def _place(self, run: Run, values: Mapping[str, Any]) -> dict[str, str]:
        """Return the place a row names, as the field of an assignment that holds it."""
        named = [level for level in self._levels if values.get(level)]
        if len(named) != 1:
            raise Invalid(
                "an assignment is to one place",
                dict.fromkeys(named or self._levels, "exactly one of region, site and location"),
            )
        return {f"{named[0]}_hid": run.place(values[named[0]], named[0], named[0]).hid}

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to an assignment: by its place, its role and its contact, or as
        the one that stops inheritance for its place and role."""
        role = values.get("role")
        if not role or not any(values.get(level) for level in self._levels):
            return None
        ((field, hid),) = self._place(run, values).items()
        query = select(ContactAssignment).where(
            getattr(ContactAssignment, field) == hid,
            ContactAssignment.role == records.key(role),
        )
        if values.get("contact"):
            query = query.where(ContactAssignment.contact_hid == run.contact(values["contact"]).hid)
        elif values.get("stop_inheritance"):
            query = query.where(ContactAssignment.stop_inheritance.is_(True))
        else:
            return None
        return run.db.scalar(query)

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in (*self._levels, "role", "contact")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("role", "priority", "stop_inheritance"))
        if "contact" in values:
            contact = values["contact"]
            given["contact_hid"] = run.contact(contact).hid if contact is not None else None
        if record is None:
            given.update(self._place(run, values))
            return contacts.create_assignment(run.db, run.context, _new(given))
        if any(level in values for level in self._levels):
            given.update(self._place(run, values))
        return contacts.update_assignment(
            run.db, run.context, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        atlas = geography.Atlas(db)
        atlas.read_sites(assignment.site_hid for assignment in found)
        atlas.read_locations(assignment.location_hid for assignment in found)
        people = _by_hid(db, Contact, {assignment.contact_hid for assignment in found})
        named = contacts.reference_texts(db, list(people.values()))
        return [
            {
                **_kept(assignment),
                "region": _region_named(atlas, assignment.region_hid),
                "site": atlas.site_path(assignment.site_hid) or None,
                "location": atlas.location_path(assignment.location_hid) or None,
                "role": assignment.role,
                "contact": named[assignment.contact_hid] if assignment.contact_hid else None,
                "priority": assignment.priority,
                "stop_inheritance": assignment.stop_inheritance,
            }
            for assignment in found
        ]


class OwnerMembers(Entity):
    """The people of owners."""

    name = "owner_members"
    record_type = "owner_member"
    model = OwnerMember
    kept = frozenset({"role", "priority"})
    listing = fields.OWNER_MEMBERS
    columns = (
        HID,
        Column("owner"),
        Column("contact", limit=254),
        Column("role", limit=10),
        Column("priority", "integer"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "owner_hid": "owner",
        "owner.label": "owner",
        "contact_hid": "contact",
        "contact.name": "contact",
    }
    renamed: ClassVar[Mapping[str, str]] = {"owner_hid": "owner", "contact_hid": "contact"}

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work the rows that name a primary before the others, wherever they stand.

        An owner that has people has exactly one primary: its first member is it, and
        the one that had the role gives it up to the one a row names. Both come out
        right when the primary of each owner is settled first.
        """

        def later(number: int) -> bool:
            role = rows[number - 1].get("role")
            return not (isinstance(role, str) and records.key(role) == owners.PRIMARY)

        return sorted(range(1, len(rows) + 1), key=lambda number: (later(number), number))

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        owner, contact = values.get("owner"), values.get("contact")
        if not owner or not contact:
            return None
        return run.db.scalar(
            select(OwnerMember).where(
                OwnerMember.owner_hid == run.owner(owner).hid,
                OwnerMember.contact_hid == run.contact(contact).hid,
            )
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return " ".join(str(values[name]) for name in ("owner", "contact") if values.get(name))

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("role", "priority"))
        if record is None:
            for name in ("owner", "contact"):
                if not values.get(name):
                    raise Invalid("a member is a contact of an owner", {name: "must not be blank"})
            given["contact_hid"] = run.contact(values["contact"]).hid
            return owners.add_member(
                run.db, run.context, run.owner(values["owner"]).hid, _new(given)
            )
        for name in ("owner", "contact"):
            if name not in values:
                continue
            # A cleared cell names none, which is not the member's own either (P-381).
            text, named = values[name], None
            if text is not None:
                named = run.owner(text) if name == "owner" else run.contact(text)
            if named is None or named.hid != getattr(record, f"{name}_hid"):
                raise Invalid(
                    "a member stays with its owner and its contact",
                    {name: "remove this member and add the other"},
                )
        return owners.update_member(
            run.db, run.context, record.owner_hid, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        its_owners = _by_hid(db, Owner, {member.owner_hid for member in found})
        people = _by_hid(db, Contact, {member.contact_hid for member in found})
        named = contacts.reference_texts(db, list(people.values()))
        return [
            {
                **_kept(member),
                "owner": items.name_or_hid(its_owners[member.owner_hid].label, member.owner_hid),
                "contact": named[member.contact_hid],
                "role": member.role,
                "priority": member.priority,
            }
            for member in found
        ]


class CatalogEntries(Entity):
    """Catalog entries."""

    name = "catalog_entries"
    record_type = "catalog_entry"
    kept = frozenset({"kind", "review_status"})
    model = CatalogEntry
    listing = fields.CATALOG_ENTRIES
    # A row of a file of models changes no place, operator, setting or lifecycle rule, and
    # it does change the kind of a model. The spellings it changes, `catalog` keeps in step.
    holds = True
    holds_not = frozenset({"kinds"})
    _discount = Column("stack_discount_pct", "number", inherits=True)
    columns = (
        HID,
        Column("vendor"),
        Column("pid", limit=100),
        Column("pid_aliases", "list", limit=100),
        Column("sys_object_ids", "list", limit=100),
        Column("model_name"),
        Column("kind", limit=20),
        Column("type", limit=40),
        Column("function", limit=40),
        Column("description", limit=LONG),
        *(Column(name, "date") for name in catalog.DATES),
        Column("est_value", "money"),
        Column("support_weight", "number"),
        Column("annual_support_cost", "money"),
        _discount,
        Column("successor_vendor"),
        Column("successor_pid", limit=100),
        LINKS,
        Column(not_renewed.FIELD, "boolean"),
        REVIEW,
        STATUS,
        TAGS,
        *_sources((_discount,)),
        *BOOKKEEPING,
    )
    renamed: ClassVar[Mapping[str, str]] = {
        "vendor_hid": "vendor",
        "successor_hid": "successor_pid",
    }
    _direct = (
        "pid",
        "pid_aliases",
        "sys_object_ids",
        "model_name",
        "kind",
        "type",
        "function",
        "description",
        *catalog.DATES,
        *catalog.AMOUNTS,
        "stack_discount_pct",
        not_renewed.FIELD,
        "review_status",
        records.LINKS,
        "tags",
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        vendor, pid = values.get("vendor"), values.get("pid")
        if not vendor or not pid:
            return None
        return run.entry(vendor, pid)

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work a successor that the same file describes before the entry that names it,
        whatever name of the vendor each row uses (P-365), so that each is made by its own
        row, with the HID it gives (P-311), and none is made first for the reference."""
        vendors: dict[str, str] = {}
        # A row that names its model by its HID, and not by its vendor and PID, stands for
        # the vendor and the PID of that model, each read once for the file (P-377).
        alone = {row.get("hid") for row in rows if not (row.get("vendor") and row.get("pid"))}
        models = _by_hid(run.db, CatalogEntry, alone)

        def own(row: Mapping[str, Any], name: str) -> Any:
            """Return the vendor or the PID a row gives, or its model's where it gives none."""
            entry = models.get(row.get("hid") or "")
            given = row.get(name)
            if given or entry is None:
                return given
            return entry.vendor_hid if name == "vendor" else entry.pid

        def model(vendor: Any, pid: Any) -> tuple[str, str] | None:
            if isinstance(vendor, str) and vendor.strip() and isinstance(pid, str) and pid.strip():
                key = records.key(vendor)
                if key not in vendors:
                    # A vendor by its HID, its name or an alias, and one the file makes by
                    # the name it gives.
                    found = run.vendor(vendor)
                    vendors[key] = found.hid if found is not None else key
                return vendors[key], records.key(pid)
            return None

        at: dict[tuple[str, str], int] = {}
        for number, row in enumerate(rows, start=1):
            known = model(own(row, "vendor"), own(row, "pid"))
            if known is not None:
                at.setdefault(known, number)
        for number, row in enumerate(rows, start=1):
            # A successor is named by an alias too, and by a PID before any alias (P-337).
            for alias in row.get("pid_aliases") or ():
                known = model(own(row, "vendor"), alias)
                if known is not None:
                    at.setdefault(known, number)

        def depth(number: int) -> int:
            """How many successors the file describes beyond this row's, one after another."""
            seen = {number}
            count = 0
            while True:
                row = rows[number - 1]
                vendor = row.get("successor_vendor") or own(row, "vendor")
                following = at.get(model(vendor, row.get("successor_pid")) or ("", ""))
                if following is None or following in seen:
                    return count
                seen.add(following)
                number = following
                count += 1

        return sorted(range(1, len(rows) + 1), key=lambda number: (depth(number), number))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = " ".join(part for part in (values.get("vendor"), values.get("pid")) if part)
        return named or (record.pid if record is not None else "")

    def found_now(self, run: Run, values: Mapping[str, Any], record: Any) -> str:
        """Say it in the words that refuse a new model of the row's PID: an alias of
        another model, or another's PID (P-365)."""
        pid = values.get("pid")
        refused = (
            catalog.spelling_taken(run.db, "pid", [pid], record.vendor_hid, None) if pid else None
        )
        return super().found_now(run, values, record) if refused is None else str(refused)

    def _successor(
        self, run: Run, record: Any | None, values: Mapping[str, Any], vendor: Vendor | None
    ) -> dict[str, Any]:
        if "successor_pid" not in values and "successor_vendor" not in values:
            return {}
        current = (
            run.db.get(CatalogEntry, record.successor_hid)
            if record is not None and record.successor_hid
            else None
        )
        pid = values.get("successor_pid", current.pid if current is not None else None)
        if pid is None:
            if values.get("successor_vendor"):
                raise Invalid(
                    "the successor is not acceptable",
                    {"successor_pid": "a successor is named by its PID"},
                )
            return {"successor_hid": None}
        maker = values.get("successor_vendor")
        if maker is None:
            # Left blank, the successor is a model of the same vendor.
            if vendor is None:
                raise Invalid(
                    "the successor is not acceptable",
                    {"successor_vendor": "name the vendor of the successor"},
                )
            maker = vendor.hid
        if self._names_itself(run, record, values, vendor, maker, pid):
            raise catalog.replaces_itself()
        successor = run.entry(maker, pid, create=True, field="successor_pid")
        assert successor is not None  # noqa: S101 - made when it was not there
        return {"successor_hid": successor.hid}

    @staticmethod
    def _names_itself(
        run: Run,
        record: Any | None,
        values: Mapping[str, Any],
        vendor: Vendor | None,
        maker: str,
        pid: str,
    ) -> bool:
        """Say whether a successor that no model has yet is spelled as the row leaves its
        own model, of its vendor: made for the reference, it would be that model (P-365)."""
        aliases = values.get("pid_aliases", getattr(record, "pid_aliases", None)) or ()
        own = {values.get("pid", getattr(record, "pid", None)), *aliases}
        if vendor is None or records.key(pid) not in {records.key(text) for text in own if text}:
            return False
        named = run.vendor(maker)
        return named is not None and named.hid == vendor.hid and run.entry(maker, pid) is None

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        vendor = run.db.get(Vendor, record.vendor_hid) if record is not None else None
        if values.get("vendor"):
            vendor = run.vendor(values["vendor"], create=True)
            assert vendor is not None  # noqa: S101 - made when it was not there
            given["vendor_hid"] = vendor.hid
        elif "vendor" in values:
            given["vendor_hid"] = None
        given.update(self._successor(run, record, values, vendor))
        for name in ("tags", records.LINKS, "pid_aliases", "sys_object_ids"):
            if given.get(name, _MISSING) is None:
                given[name] = []
        discount = given.get("stack_discount_pct")
        if (
            discount is not None
            and (record is None or record.stack_discount_pct is None)
            and discount == Decimal(str(settings.value(run.db, "stack_discount_pct")))
        ):
            # An import does not turn an inherited value into an override: the entry
            # has no discount of its own, and the row holds the very one it inherits.
            del given["stack_discount_pct"]
        # A row of models renames no vendor: those found by name stay found (P-361).
        run._entries.clear()
        if record is None:
            return catalog.create_entry(run.db, run.context, _new(given))
        if not values.get("hid") and records.key(values.get("pid") or "") != record.pid_key:
            # Found by an alias of its PID, and not renamed by it (P-351).
            given.pop("pid", None)
        if new and "review_status" not in given:
            # An earlier row made this entry for a reference, to be reviewed. This row
            # describes it, so it is as reviewed as any entry a file creates.
            given["review_status"] = "reviewed"
        return catalog.update_entry(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        vendors = _by_hid(db, Vendor, {entry.vendor_hid for entry in found})
        successors = _by_hid(db, CatalogEntry, {entry.successor_hid for entry in found})
        vendors.update(
            _by_hid(db, Vendor, {entry.vendor_hid for entry in successors.values()} - set(vendors))
        )
        labels = tags.labels_of(db, self.record_type, [entry.hid for entry in found])
        discount = Decimal(str(settings.value(db, "stack_discount_pct")))
        rows = []
        for entry in found:
            successor = successors.get(entry.successor_hid) if entry.successor_hid else None
            in_force = inheritance.of_catalog_entry(entry, discount)["stack_discount_pct"]
            row = {
                **_kept(entry),
                "vendor": vendors[entry.vendor_hid].name,
                **{name: getattr(entry, name) for name in self._direct if name != "tags"},
                "successor_vendor": vendors[successor.vendor_hid].name if successor else None,
                "successor_pid": successor.pid if successor else None,
                "record_status": entry.record_status,
                "tags": labels[entry.hid],
                "stack_discount_pct_source": in_force.source,
            }
            if not own:
                row["stack_discount_pct"] = in_force.value
            rows.append(row)
        return rows


def _weight_in_force(
    db: Session, record: Any | None, entry: CatalogEntry | None, major: bool, value: Any
) -> bool:
    """Say whether a row holds the very support weight a major item has in force, and
    so says nothing new of it (D-65, P-155): the default, where neither it nor its model
    gives one, or the minimum its weight is raised to."""
    if value is None or not major:
        return False
    figures = weights.in_force(db)
    own = record.support_weight if record is not None else None
    model = entry.support_weight if entry is not None else None
    found = (
        inheritance.Effective(own, "own", None)
        if own is not None
        else inheritance.Effective(model, "catalog", None)
        if model is not None
        else inheritance.NOTHING
    )
    in_force = weights.resolved(found, "item", figures)
    return value == in_force.value and (in_force.defaulted or in_force.raised)


# The item of a model with the key of a serial number: built once, and given the two as
# parameters, since building it anew for each row cost more than the look (P-324).
_BY_SERIAL = select(Item).where(
    Item.catalog_entry_hid == bindparam("model"), Item.serial_key == bindparam("key")
)


# What an item runs on, as a file names it (P-246): an item as `parent` names one, a
# stack or a cluster by its name, and the item it was seen on with the moment.
HOSTING = (
    Column("host"),
    Column("host_group"),
    Column("observed_host"),
    Column("host_observed_at", "timestamp"),
)
HOSTING_ALIASES = {
    "host_item_hid": "host",
    "host.name": "host",
    "host_group_hid": "host_group",
    "observed_host_hid": "observed_host",
    "observed_host.name": "observed_host",
}


class Items(Reported):
    """Items."""

    name = "items"
    record_type = "item"
    model = Item
    kept = frozenset({"quantity"})
    holder = "item_hid"
    listing = fields.ITEMS
    # What a minor item has from the item it is in, when it has none of its own.
    _OWNER = Column("owner", inherits=True)
    _LOCATION = Column("location", limit=LONG, inherits=True)
    _OPERATOR = Column("operator", limit=40, inherits=True)
    _PLANNED = Column("planned_location", limit=LONG, inherits=True)
    _STANDING = (
        Column("lifecycle_state", limit=20, inherits=True),
        Column("disposition", limit=12, inherits=True),
        Column("expected_online", "boolean", inherits=True),
    )
    columns = (
        HID,
        Column("vendor"),
        Column("pid", limit=100),
        Column("serial_number", limit=100),
        Column("asset_tag", limit=100),
        Column("name"),
        Column("hostname", limit=255),
        Column("fqdn", limit=255),
        Column("mac_address", limit=40),
        Column("parent"),
        Column("position", limit=100),
        # What it runs on, and what it was seen on (P-246).
        *HOSTING,
        Column("description", limit=LONG),
        Column("comments", limit=LONG),
        Column("quantity", "integer"),
        *_STANDING,
        Column("watch", limit=10),
        Column("state_reason", limit=40),
        Column("condition", limit=40),
        *OBSERVATION,
        *HARDWARE,
        _OWNER,
        _OPERATOR,
        _LOCATION,
        _PLANNED,
        *MANAGEMENT,
        *(Column(name, "date") for name in items.DAYS),
        Column("purchase_line", limit=140),
        *AMOUNTS,
        *DATES,
        NOT_RENEWED,
        STATUS,
        TAGS,
        EXTERNAL_ID,
        OWN_STATE,
        Column("model_name", settable=False),
        Column("kind", settable=False),
        Column("type", settable=False),
        Column("function", settable=False),
        Column("state_changed_at", "timestamp", settable=False),
        Column("is_major", "boolean", settable=False),
        Column("depth", "integer", settable=False),
        Column("health", limit=12, settable=False),
        Column("site", settable=False),
        Column("region", settable=False),
        Column("owner_exception", "boolean", settable=False),
        Column("owner_exception_reason", limit=LONG, settable=False),
        Column("covered", "boolean", settable=False),
        Column("covered_until", "date", settable=False),
        Column("contracts", "list", settable=False),
        Column("contract_count", "integer", settable=False),
        Column("out_of_service_contracts", "list", settable=False),
        Column("purchase_line_mismatch", "boolean", settable=False),
        # What it is to be looked at for, and how many run on it (P-249, P-246).
        Column("review", "list", settable=False),
        Column("hosted_count", "integer", settable=False),
        Column("hardware_differs", "boolean", settable=False),
        *_sources(
            (_OWNER, _OPERATOR, _LOCATION, _PLANNED, *_STANDING, *AMOUNTS, *DATES, NOT_RENEWED)
        ),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "catalog.vendor": "vendor",
        "catalog.pid": "pid",
        "catalog.model_name": "model_name",
        "catalog.kind": "kind",
        "catalog.type": "type",
        "catalog.function": "function",
        "owner.label": "owner",
        "parent_item_hid": "parent",
        "parent.name": "parent",
        **HOSTING_ALIASES,
        **{f"effective.{name}": name for name in inheritance.ITEM_FIELDS},
        "effective.owner_hid": "owner",
        "location_hid": "location",
        "effective.location_hid": "location",
        "location.name": "location",
        "planned_location_hid": "planned_location",
        "operator_hid": "operator",
        "effective.operator_hid": "operator",
        "operator.label": "operator",
        "site_hid": "site",
        "region_hid": "region",
        "purchase_line_hid": "purchase_line",
        "contract.number": "contracts",
        "out_of_service_contract.number": "out_of_service_contracts",
        **{f"effective.{name}": name for name in inheritance.STANDING},
        **MGMT_SPELLINGS,
    }
    by_the_clock = frozenset({"observed_at", "host_observed_at", observed.HARDWARE_AT})
    restated = frozenset({"mgmt_address"})
    told = ("registration", "registrations")
    # The external systems whose boxes a bulk edit ticks and clears, by their HIDs.
    in_bulk: ClassVar[Mapping[str, Column]] = {
        name: Column(name, "list", limit=36) for name in ("register_with", "unregister_from")
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "catalog_entry_hid": "pid",
        "owner_hid": "owner",
        "operator_hid": "operator",
        "location_hid": "location",
        "planned_location_hid": "planned_location",
        "parent_item_hid": "parent",
        "host_item_hid": "host",
        "host_group_hid": "host_group",
        "observed_host_hid": "observed_host",
        "purchase_line_hid": "purchase_line",
        "address": "mgmt_address",
        "network_hid": "mgmt_network",
        # A move names its state and its reason otherwise than a file does.
        "to": "lifecycle_state",
        "reason": "state_reason",
    }
    not_in_bulk = frozenset(
        {
            "serial_number",
            "asset_tag",
            "mac_address",
            "name",
            "hostname",
            "fqdn",
            "external_id",
            *MGMT,
            # What was seen is of one device.
            *observed.FIELDS,
        }
    )
    _direct = (
        *items.TEXTS,
        "mac_address",
        "position",
        "quantity",
        "watch",
        "condition",
        "observed_status",
        "observed_at",
        "host_observed_at",
        *observed.FIELDS,
        *items.DAYS,
        "tags",
    )

    def _find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to an item by the rules of "Identity and matching": the vendor,
        PID and serial number; then the asset tag; then, for a row with neither a serial
        number nor an asset tag, the name or the host name, among the items that are
        not retired. More than one candidate is an error, never a guess.
        """
        db = run.db
        vendor, pid = values.get("vendor"), values.get("pid")
        serial, tag = values.get("serial_number"), values.get("asset_tag")
        if serial and self._of_a_context(run, values):
            # A virtual context is never found by a serial number: it names its host,
            # and the row is found as a row that gives none is (P-251).
            serial = None
            values = dict(values)
            values["serial_number"] = None
        if vendor and pid and serial:
            entry = run.entry(vendor, pid)
            if entry is None:
                return None
            return self._by_serial(run, entry.hid, serial, values)
        # A row that names a line and no model is of the line's model (D-161): its
        # serial number finds the item as the vendor and PID would. Where it finds
        # none, the rules that follow are tried, as for any row with no model.
        line_model = self._line_model(run, None, values)
        if line_model is not None and serial:
            found = self._by_serial(run, line_model, serial, values)
            if found is not None:
                return found
            # What 0.6.0 let onto the line, of another model or of none, with that
            # serial number: the same device, and not a second one.
            line = purchases.the_line(db, values["purchase_line"], "purchase_line")
            astray = list(
                db.scalars(
                    select(Item)
                    .where(
                        Item.purchase_line_hid == line.hid,
                        Item.serial_key == records.key(serial),
                    )
                    .limit(2)
                )
            )
            if len(astray) > 1:
                raise Invalid(
                    f"more than one item on the line has the serial number {serial}",
                    {"serial_number": "more than one item answers to this; give the HID"},
                )
            if astray:
                return astray[0]
        if tag:
            return db.scalar(
                select(Item).where(Item.asset_tag_key == records.key(tag))
            ) or self._received_as_a_count(db, values)
        if serial:
            return self._received_as_a_count(db, values)
        # By what it is called: its name, or its host name where it has no name, and
        # for a row that gives only a host name, its host name. The item that answers
        # may have a serial number of its own: a site's file of host names finds the
        # switches it has.
        for field in self._CALLED_BY:
            given = values.get(field)
            if not given:
                continue
            named = self._called(run, field, given)
            if len(named) > 1:
                raise Invalid(
                    f"more than one item is called {given}",
                    {field: "more than one item answers to this; give the HID of the one meant"},
                )
            if named:
                return named[0]
        return None

    def _of_a_context(self, run: Run, values: Mapping[str, Any]) -> bool:
        """Say whether a row is of a model of the kind `virtual_context` (P-251)."""
        vendor, pid = values.get("vendor"), values.get("pid")
        entry = run.entry(vendor, pid) if vendor and pid else None
        if entry is None and not (vendor or pid):
            line_model = self._line_model(run, None, values)
            entry = run.db.get(CatalogEntry, line_model) if line_model else None
            if entry is None:
                # A row that names no model is of a context where the one item of its
                # name, as rule 4 compares names, is one.
                named = self._named(run, values)
                entry = run.db.get(CatalogEntry, named.catalog_entry_hid or "") if named else None
        return entry is not None and entry.kind == hosting.VIRTUAL_CONTEXT

    def _named(self, run: Run, values: Mapping[str, Any]) -> Item | None:
        """Return the one item, not retired, that a row names by its name or its host
        name, as rule 4 of "Identity and matching" compares them. Two of one name are an
        error where one of them is a virtual context, since the row may mean it; where
        none is, the row is no context's, and is matched as it was before 0.9.8."""
        for field in self._CALLED_BY:
            given = values.get(field)
            if not given:
                continue
            named = self._called(run, field, given)
            if len(named) > 1:
                kinds = hosting.kinds_of(run.db, {one.catalog_entry_hid for one in named})
                if hosting.VIRTUAL_CONTEXT not in kinds.values():
                    return None
                raise Invalid(
                    f"more than one item is called {given}",
                    {field: "more than one item answers to this; give the HID of the one meant"},
                )
            if named:
                return named[0]
        return None

    # What an item is called by each column of a row: its name, or its host name where it
    # has no name; and its host name.
    _CALLED_BY: ClassVar[Mapping[str, Any]] = {
        "name": func.coalesce(Item.name, Item.hostname),
        "hostname": Item.hostname,
    }
    # The most items of one name that are read: more than one is too many for a row.
    _NAMESAKES = 20

    def _called(self, run: Run, field: str, text: Any) -> list[Item]:
        """Return the items, not retired, that are called a text, by one column of a row,
        without regard to case: `_NAMESAKES` at the most.

        No index finds an item by its name, so a look reads every item. So the first look
        of a batch looks for what any row of the batch gives, and while the order of the
        rows is worked out, for what any row of the file gives (P-324).
        """
        db, key = run.db, (field, str(text).strip().lower())
        if run.naming is None or key in run.touched_names:
            return list(
                db.scalars(
                    select(Item)
                    .where(
                        dialect.equals_text(self._CALLED_BY[field], str(text).strip()),
                        Item.record_status != "retired",
                    )
                    .limit(self._NAMESAKES)
                )
            )
        if run.names is None:
            run.names = self._names_of(db, run.naming)
        return [db.get_one(Item, hid) for hid in run.names.get(key, ())]

    def _names_of(
        self, db: Session, rows: Sequence[Mapping[str, Any]]
    ) -> dict[tuple[str, str], list[str]]:
        """Return the HIDs of the items that are called what any of the rows gives, by the
        column and the text."""
        found: dict[tuple[str, str], list[str]] = {}
        for field, column in self._CALLED_BY.items():
            called = dialect.folded(column)
            texts = sorted({str(row[field]).strip().lower() for row in rows if row.get(field)})
            for start in range(0, len(texts), 500):
                for hid, text in db.execute(
                    select(Item.hid, called).where(
                        called.in_(texts[start : start + 500]), Item.record_status != "retired"
                    )
                ):
                    listed = found.setdefault((field, text), [])
                    if len(listed) < self._NAMESAKES:
                        listed.append(hid)
        return found

    @staticmethod
    def _answers_to(record: Any | None) -> set[tuple[str, str]]:
        """Return what an item that is not retired is called, by each column of a row."""
        if record is None or record.record_status == records.RETIRED:
            return set()
        name = record.hostname if record.name is None else record.name
        called = (("name", name), ("hostname", record.hostname))
        return {(field, text.lower()) for field, text in called if text is not None}

    def _by_serial(
        self, run: Run, model: str, serial: str, values: Mapping[str, Any]
    ) -> Any | None:
        """Return the item of a model with a serial number, or the one that arrived as a
        count that the row gives it to. While the order of the rows is worked out, the
        first is among those read together for every row (P-324)."""
        db = run.db
        key = records.key(serial)
        if run.by_serial is not None:
            found = run.by_serial.get((model, key))
        elif run.batch_serials is not None and key not in run.touched_serials:
            # No row of the batch has given an item this number or taken it from one.
            found = run.batch_serials.get((model, key))
        else:
            found = db.scalar(_BY_SERIAL, {"model": model, "key": key})
        return found or self._received_as_a_count(db, values)

    @staticmethod
    def _serials_of(
        db: Session, rows: Sequence[Mapping[str, Any]]
    ) -> dict[tuple[str | None, str | None], Item]:
        """Return the items that have a serial number a row gives, by their model and the
        key of the number: one at most of each, as the unique rule holds."""
        keys = sorted(
            {records.key(row["serial_number"]) for row in rows if row.get("serial_number")}
        )
        found: dict[tuple[str | None, str | None], Item] = {}
        for start in range(0, len(keys), 500):
            for item in db.scalars(
                select(Item).where(Item.serial_key.in_(keys[start : start + 500]))
            ):
                found[(item.catalog_entry_hid, item.serial_key)] = item
        return found

    @staticmethod
    def _received_as_a_count(db: Session, values: Mapping[str, Any]) -> Any | None:
        """Return the item that a row gives its serial number or its asset tag to: one
        that arrived as a count, and has been known by a name alone since.

        It is the one exception to "a serial number that no item has is a new item":
        the row names an item that is on a purchase line and has neither a serial
        number nor an asset tag, by the name it was given when it was received. The
        same row, loaded again, finds the item by the serial number it then gave it.
        """
        name, serial = values.get("name"), values.get("serial_number")
        if not name:
            return None
        unknown = and_(Item.serial_number.is_(None), Item.asset_tag.is_(None))
        if serial:
            unknown = or_(unknown, Item.serial_key == records.key(serial))
        called: Any = Item.name
        waiting = list(
            db.scalars(
                select(Item)
                .where(
                    dialect.equals_text(called, name.strip()),
                    Item.record_status != "retired",
                    Item.purchase_line_hid.is_not(None),
                    unknown,
                )
                .limit(2)
            )
        )
        if len(waiting) > 1:
            raise Invalid(
                f"more than one item that waits for its serial number is called {name}",
                {"name": "more than one item answers to this; give the HID of the one meant"},
            )
        return waiting[0] if waiting else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        for names in (("vendor", "pid", "serial_number"), ("asset_tag",), ("name",), ("hostname",)):
            if all(values.get(name) for name in names):
                return " ".join(str(values[name]) for name in names)
        if record is None:
            # What a tool reports may give no more than what it knows the item by (P-334).
            return values.get("serial_number") or values.get("external_id") or ""
        # What the item is called, by the rule of `items.shown_name`, or else nothing.
        return next(
            (getattr(record, name) for name in items.CALLED_BY if getattr(record, name)), ""
        )

    def _entry(
        self, run: Run, record: Any | None, values: Mapping[str, Any]
    ) -> CatalogEntry | None:
        """Return the catalog entry the item will have, made if the row names a new one."""
        current = (
            run.db.get(CatalogEntry, record.catalog_entry_hid)
            if record is not None and record.catalog_entry_hid
            else None
        )
        if "vendor" not in values and "pid" not in values:
            line = self._line_model(run, record, values)
            return current if line is None else run.db.get(CatalogEntry, line)
        vendor = values.get("vendor", current.vendor_hid if current is not None else None)
        pid = values.get("pid", current.pid if current is not None else None)
        if vendor is None and pid is None:
            return None
        if vendor is None or pid is None:
            missing = "vendor" if vendor is None else "pid"
            raise Invalid(
                "a catalog entry is named by its vendor and its PID",
                {missing: "a catalog entry is named by its vendor and its PID together"},
            )
        return run.entry(vendor, pid, create=True)

    @staticmethod
    def _line_model(run: Run, record: Any | None, values: Mapping[str, Any]) -> str | None:
        """Return the model a row that names no model has from the purchase line it puts
        the item on (D-161): the line's, for an item that is new or is put on the line
        by this row and has no model of its own. None otherwise."""
        named = values.get("purchase_line")
        if not named or "vendor" in values or "pid" in values:
            return None
        line = purchases.the_line(run.db, named, "purchase_line")
        if record is not None and (
            record.catalog_entry_hid is not None or record.purchase_line_hid == line.hid
        ):
            return None
        return line.catalog_entry_hid

    @staticmethod
    def _overrides(
        db: Session,
        record: Any | None,
        before: CatalogEntry | None,
        entry: CatalogEntry | None,
        values: Mapping[str, Any],
        major: bool,
    ) -> dict[str, Any]:
        """Return the values of the fields that inherit, as the row sets them.

        An import does not turn an inherited value into an override. Where the item has
        no value of its own, a row that holds the very value it inherits says nothing
        new, and the field is left to inherit. That holds for what it inherits from the
        model the row gives it, and for what it inherited from the model it had: a row
        of an export in which only the model was changed still holds the old model's
        values, and they are not the item's own.
        """
        given: dict[str, Any] = {}
        for name in inheritance.ITEM_FIELDS:
            if name not in values:
                continue
            value = values[name]
            own = getattr(record, name) if record is not None else None
            inherited = {getattr(model, name) for model in (before, entry) if model is not None}
            if value is not None and own is None and value in inherited:
                continue
            if name == "support_weight" and _weight_in_force(db, record, entry, major, value):
                continue
            given[name] = value
        return given

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work an item before the minor items that are in it, wherever its row stands.

        What a row means for a minor item depends on what the item above it holds: a
        row with the very owner or state it would inherit leaves it inheriting. So when
        one file, or one bulk edit, changes an item and its minor items, the item is
        changed first, and what its minor items are compared with is what it will hold.
        A row that makes a new item keeps its place among the rows of its depth.
        """
        db = run.db
        plain = list(range(1, len(rows) + 1))
        uses_parents = any("parent" in row for row in rows)
        # A row whose host a row of the same file makes is worked after that row (P-246).
        later = _hosts_first(db, rows)
        if (
            not uses_parents
            and db.scalar(select(Item.hid).where(Item.parent_item_hid.is_not(None)).limit(1))
            is None
        ):
            return sorted(plain, key=lambda number: (later[number - 1], number))
        named: dict[int, Item | None] = {}
        # Nothing is written while the rows are found: the items of their serial numbers
        # are read together, and not a statement for each row (P-324).
        run.by_serial = self._serials_of(db, rows)
        run.name_together(rows)
        try:
            for number, row in zip(plain, rows, strict=True):
                try:
                    named[number] = (
                        db.get(Item, row["hid"]) if row.get("hid") else self.find(run, row)
                    )
                except DomainError:
                    named[number] = None
        finally:
            run.by_serial = None
            run.name_together(None)
        lines = items.lines_above(db, [item for item in named.values() if item is not None])
        depths: dict[int, int] = {}
        for number, row in zip(plain, rows, strict=True):
            item = named[number]
            parent = row.get("parent", _MISSING)
            if parent is None:
                depths[number] = 0
            elif parent is not _MISSING:
                # In the item the row names: one deeper than it, or last if it is one
                # that an earlier row of this file is still to make.
                above = items.known_as(db, str(parent), limit=1)
                depths[number] = (
                    len(items.ancestors(db, above[0])) + 1 if above else items.MAX_DEPTH + 1
                )
            else:
                depths[number] = len(lines[item.hid]) if item is not None else 0
        run.let_go()
        return sorted(plain, key=lambda number: (later[number - 1], depths[number], number))

    @staticmethod
    def _above(run: Run, record: Any | None, given: Mapping[str, Any]) -> list[Item]:
        """Return the items the item will be in, the nearest first."""
        current = record.parent_item_hid if record is not None else None
        hid = given.get("parent_item_hid", current)
        # An item in nothing is in nothing: no HID is looked up for it (P-324).
        parent = run.db.get(Item, hid) if hid else None
        return [] if parent is None else [parent, *items.ancestors(run.db, parent)]

    @staticmethod
    def _from_above(
        run: Run,
        record: Any | None,
        above: list,
        field: str,
        skip: frozenset[str] | set[str] = frozenset(),
    ) -> str | None:
        """Return what an item has in a field with none of its own, by the walk of P-175:
        its own groups, then the item above it and that item's groups, and so on to the
        top. A value in `skip`, a retired operator, is passed over."""
        line = above if record is None else [record, *above]
        grouped = descent.from_groups(
            run.db, [one.hid for one in line if isinstance(one, Item)], field, skip
        )
        for one in line:
            if isinstance(one, DeviceGroup):
                # A stack or a cluster that the item runs on answers as a group does.
                live = one.record_status != "retired"
                held = descent.of_groups(run.db, [one], field, skip)[one.hid] if live else None
                return held.value if held is not None else None
            if one is not record:
                value = getattr(one, field)
                if value is not None and value not in skip:
                    return value
            found = grouped[one.hid].value
            if found is not None:
                return found
        return None

    @staticmethod
    def _walk(run: Run, record: Any | None, given: Mapping[str, Any], above: list[Item]) -> list:
        """Return the records an item's walk goes up through, the nearest first: what it
        will be installed in, and then what it will run on, and on from that (P-246)."""
        top = above[-1] if above else None
        if top is None:

            def will(name: str) -> Any:
                return given.get(name, getattr(record, name) if record is not None else None)

            host_item, host_group = will("host_item_hid"), will("host_group_hid")
        else:
            host_item, host_group = top.host_item_hid, top.host_group_hid
        if host_group:
            group = run.db.get(DeviceGroup, host_group)
            return [*above, group] if group is not None else above
        host = run.db.get(Item, host_item) if host_item else None
        if host is None:
            return above
        beyond = items.walks_above(run.db, [host])[host.hid]
        return [*above, host, *(step.record for step in beyond)]

    @staticmethod
    def _operator_above(
        run: Run, record: Any | None, given: Mapping[str, Any], above: list
    ) -> str | None:
        """Return the operator an item has with none of its own: from its own groups, the
        item above it and that item's groups, up the line, or else from the place it is,
        or will be, at."""
        gone = operators.released(run.db)
        held = Items._from_above(run, record, above, "operator_hid", gone)
        if held is not None:
            return held
        own = given.get("location_hid", record.location_hid if record is not None else None)
        place = own or Items._from_above(run, record, above, "location_hid")
        return operators.from_places(run.db, [place], gone)[place].value if place else None

    @staticmethod
    def _standing(
        record: Any | None, above: list[Item], standing: dict[str, Any]
    ) -> dict[str, Any]:
        """Return the lifecycle fields a row sets, without what a minor item has anyway.

        An import does not turn an inherited value into an override. A minor item with
        no state of its own has the state, disposition and intent of the item above it,
        and a row that holds those very three says nothing new.
        """
        holder = next((one for one in above if one.lifecycle_state is not None), None)
        if holder is None or (record is not None and record.lifecycle_state is not None):
            return standing
        named = {name: standing[name] for name in inheritance.STANDING if name in standing}
        if not named or any(value is None for value in named.values()):
            return standing
        spelled = {
            "lifecycle_state": lifecycle.state_name,
            "disposition": lifecycle.disposition_name,
            "expected_online": bool,
        }
        try:
            if any(spelled[name](value) != getattr(holder, name) for name, value in named.items()):
                return standing
        except Invalid:
            return standing
        return {name: value for name, value in standing.items() if name not in named}

    # The fields whose refusals name other fields, as the API names them (P-246).
    _HOST_WORDS = frozenset({*hosting.FIELDS, "parent_item_hid"})

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        # The serial numbers this row may give or take, which later rows of its batch find
        # their items by as they stand, and not as they were read before it (P-324).
        given = values.get("serial_number")
        run.touched_serials |= {
            key
            for key in (
                records.key(given) if isinstance(given, str) else None,
                record.serial_key if record is not None else None,
            )
            if key
        }
        called = self._answers_to(record)
        try:
            written = self._write(run, record, values)
            run.touched_names |= called ^ self._answers_to(written)
            self._stack_noted(run, written, values)
            return written
        except Invalid as refused:
            if not set(refused.fields) & self._HOST_WORDS:
                raise
            # A refusal of what an item runs on names the columns of the file, which a
            # bulk edit sets too, and not the API's fields.
            raise Invalid(
                hosting.in_file_words(str(refused)),
                {
                    name: hosting.in_file_words(text) if name in self._HOST_WORDS else text
                    for name, text in refused.fields.items()
                },
            ) from None

    @staticmethod
    def _stack_noted(run: Run, record: Item, values: Mapping[str, Any]) -> None:
        """Say in a row's notes that the host it names, by `host` or by the serial number
        of a virtual context, is a member of a stack, which is the host (P-252)."""
        named, serial = values.get("host"), values.get("serial_number")
        if not (named or serial) or not record.host_group_hid or not record.observed_host_hid:
            return
        group = run.db.get(DeviceGroup, record.host_group_hid)
        member = run.db.get(Item, record.observed_host_hid)
        if group is None or member is None or group.type != "stack":
            return
        if named:
            meant = items.known_as(run.db, str(named))
            if [one.hid for one in meant] != [member.hid]:
                return
        elif member.serial_key != records.key(str(serial)):
            return
        run.notes.append(
            f"{items.shown_name(member)}, the host named, is a member of the stack "
            f"{group.name}, which is the host"
        )

    def _write(self, run: Run, record: Any | None, values: Mapping[str, Any]) -> Any:
        db, context = run.db, run.context
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        before = (
            run.db.get(CatalogEntry, record.catalog_entry_hid)
            if record is not None and record.catalog_entry_hid
            else None
        )
        entry = self._entry(run, record, values)
        if "vendor" in values or "pid" in values:
            given["catalog_entry_hid"] = entry.hid if entry is not None else None
        if "parent" in values:
            parent = values["parent"]
            given["parent_item_hid"] = (
                run.item(parent, "parent").hid if parent is not None else None
            )
        if "purchase_line" in values:
            named = values["purchase_line"]
            given["purchase_line_hid"] = (
                purchases.the_line(db, named, "purchase_line").hid if named is not None else None
            )
        if "host" in values:
            host = values["host"]
            given["host_item_hid"] = run.item(host, "host").hid if host is not None else None
        if "host_group" in values:
            named = values["host_group"]
            given["host_group_hid"] = (
                run.group(named, "host_group").hid if named is not None else None
            )
        if "observed_host" in values:
            seen = values["observed_host"]
            given["observed_host_hid"] = (
                run.item(seen, "observed_host").hid if seen is not None else None
            )
        above = self._above(run, record, given)
        # What it has from above, through what it runs on too (P-246).
        walk = self._walk(run, record, given, above)
        if "owner" in values:
            named = values["owner"]
            owner_hid = run.owner(named).hid if named is not None else None
            inherited = self._from_above(run, record, walk, "owner_hid")
            own = record.owner_hid if record is not None else None
            if owner_hid is None or own is not None or owner_hid != inherited:
                # Otherwise the row holds the owner the item has from the item above
                # it or from its group.
                given["owner_hid"] = owner_hid
        if "location" in values:
            named = values["location"]
            location_hid = (
                run.place(named, "location", geography.LOCATION).hid if named is not None else None
            )
            inherited = self._from_above(run, record, walk, "location_hid")
            own = record.location_hid if record is not None else None
            if location_hid is None or own is not None or location_hid != inherited:
                # Otherwise the row says where the item is anyway, with the item above
                # it or with its group.
                given["location_hid"] = location_hid
        # The operator after the location: one that the row's new place gives is had
        # from there, and a row that names it leaves the item inheriting.
        if "operator" in values:
            named = values["operator"]
            operator_hid = run.operator(named).hid if named is not None else None
            own = record.operator_hid if record is not None else None
            if (
                operator_hid is None
                or own is not None
                or operator_hid != self._operator_above(run, record, given, walk)
            ):
                # Otherwise the row names the operator the item has anyway, from above.
                given["operator_hid"] = operator_hid
        if "planned_location" in values:
            named = values["planned_location"]
            planned_hid = (
                run.place(named, "planned_location", geography.LOCATION).hid
                if named is not None
                else None
            )
            inherited = self._from_above(run, record, walk, "planned_location_hid")
            own = record.planned_location_hid if record is not None else None
            if planned_hid is None or own is not None or planned_hid != inherited:
                given["planned_location_hid"] = planned_hid
        major = given.get("parent_item_hid", record.parent_item_hid if record else None) is None
        given.update(self._overrides(db, record, before, entry, values, major))
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        standing = self._standing(record, above, _plain_fields(values, items.STANDING))
        if record is None:
            record = items.create_item(db, context, _new({**given, **standing}))
            _management(run, "item_hid", record.hid, values)
            self._registered(run, record, values)
            return record

        state = standing.get("lifecycle_state", _MISSING)
        clearing = state is None and record.lifecycle_state is not None
        if clearing and not above:
            raise Invalid(
                "a lifecycle state is not cleared",
                {"lifecycle_state": "an item leaves a state by moving to another"},
            )
        moving = (
            state is not _MISSING
            and state is not None
            and lifecycle.state_name(state) != record.lifecycle_state
        )
        reason = standing.get("state_reason", _MISSING)
        if not moving and not clearing:
            if reason is not _MISSING and reason != record.state_reason:
                raise Invalid(
                    "a reason is given with a move",
                    {"state_reason": "a reason is taken with a move to another lifecycle state"},
                )
            for name in ("disposition", "expected_online"):
                if name in standing and standing[name] != getattr(record, name):
                    given[name] = standing[name]
        items.update_item(
            db,
            context,
            record.hid,
            record.row_version,
            self._newest(run, record, given),
            reported=run.system_hid is not None,
        )
        if moving or clearing:
            # A change of state is a transition, so that it records who, when and why.
            # To no state, a minor item has the standing of the item above it again.
            items.transition(
                db,
                context,
                record.hid,
                record.row_version,
                to=state,
                role=run.role,
                reason=None if reason is _MISSING else reason,
                disposition=standing.get("disposition", UNSET),
                expected_online=standing.get("expected_online", UNSET),
            )
        _management(run, "item_hid", record.hid, values)
        self._registered(run, record, values)
        self._boxes(run, record, values)
        return record

    @staticmethod
    def _newest(run: Run, record: Any, given: dict[str, Any]) -> dict[str, Any]:
        """As for any record; and where what it was seen on is passed over, it stays as it
        is on record: a member of a stack that the row names as its host would else be what
        it was seen on now (P-252)."""
        left = Reported._newest(run, record, given)
        if "host_observed_at" in given and "host_observed_at" not in left:
            left["observed_host_hid"] = record.observed_host_hid
        return left

    @staticmethod
    def _boxes(run: Run, record: Item, values: Mapping[str, Any]) -> None:
        """Tick and clear the boxes a bulk edit asks for (P-349), on the item as the rest
        of its row leaves it. A row where a system shows no box is rejected, with why."""
        for hid in values.get("register_with") or ():
            system = systems.get_system(run.db, hid)
            try:
                systems.tick(run.db, run.context, system, "item_hid", record)
            except Invalid as refused:
                why = "; ".join(refused.fields.values())
                raise Invalid(str(refused), {"register_with": f"{system.name}: {why}"}) from None
        for hid in values.get("unregister_from") or ():
            systems.clear(run.db, run.context, hid, "item_hid", record.hid)

    # --- read back a batch at a time (P-324) ---

    reads_together = True
    holds = True
    # How a row names an item, and the item it names as its host, its parent or what it
    # was seen on.
    _CALLED = ("hid", "serial_number", "asset_tag", "name", "hostname")
    _NAMING = ("host", "observed_host", "parent")

    def shown(self, run: Run, record: Any) -> Shown:
        """Return what the read of an item shows of other records than itself.

        Of other items it shows: the texts the item it is in, its host and the item it
        was seen on are written as, each its own unless another item answers to the
        same; what it has from the items and groups its walk goes up through (P-175,
        P-246), and whether its host has left the team's hands; how many items run on
        it; and, for a context with no host, the one item that has its serial number
        and may host it (P-251). What it shows of its model, its owner, its operator,
        its places, its purchase line and the settings is nothing a file of items
        changes; its tags, addresses, coverage and registrations are its own.
        """
        db = run.db
        named = [
            db.get(Item, hid)
            for hid in (record.parent_item_hid, record.host_item_hid, record.observed_host_hid)
            if hid
        ]
        texts = _forms(
            *(getattr(record, name) for name in self._CALLED),
            *(items.reference_text(one) for one in named if one is not None),
        )

        def walked() -> frozenset[str]:
            walk = items.walks_above(db, [record])[record.hid]
            return frozenset(
                {
                    record.hid,
                    *(hid for hid in (record.observed_host_hid,) if hid),
                    *(step.record.hid for step in walk if isinstance(step.record, Item)),
                }
            )

        return Shown(record.hid, texts, walked)

    def reach(self, run: Run, record: Any | None, values: Mapping[str, Any]) -> Reach:
        """Return what a row of items may change of other items: the item itself, which
        the reads of what is in it, runs on it or was seen on it show; the count of what
        runs on its host, by its host before the row and the one the row names; and who
        answers to the texts it is known by, before and after, and that it names others
        by, which a reference to another item is written as."""
        texts = _forms(*(values.get(name) for name in (*self._CALLED, *self._NAMING)))
        if record is None:
            return Reach(None, frozenset(), texts)
        texts |= _forms(*(getattr(record, name) for name in self._CALLED))
        hosts = frozenset({record.host_item_hid} if record.host_item_hid else ())
        return Reach(record.hid, hosts, texts)

    def ready(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> None:
        """Read together, before a batch of rows of items, the items of the serial numbers
        they give, and the models, the owners and the locations they name: each is then
        found by its row in what the run holds, as a row would find it, since no row of
        items makes or renames any of them but the models made for a reference, which are
        looked for again, and the items of the serial numbers that an earlier row of the
        batch gave or changed, which are looked for again too. Vendors, which are few,
        are found as before. What the rows call their items is looked for together too,
        but only once a row asks (`_called`)."""
        db = run.db
        run.batch_serials, run.touched_serials = self._serials_of(db, rows), set()
        run.name_together(rows)
        wanted: dict[str, set[str]] = {}
        for row in rows:
            vendor, pid = row.get("vendor"), row.get("pid")
            if vendor and pid:
                found = run.vendor(vendor)
                if found is not None and (found.hid, records.key(pid)) not in run._entries:
                    wanted.setdefault(found.hid, set()).add(records.key(pid))
        keys = sorted({key for listed in wanted.values() for key in listed})
        for start in range(0, len(keys), 500):
            for entry in db.scalars(
                select(CatalogEntry).where(
                    CatalogEntry.vendor_hid.in_(sorted(wanted)),
                    CatalogEntry.pid_key.in_(keys[start : start + 500]),
                )
            ):
                if entry.pid_key in wanted.get(entry.vendor_hid, ()):
                    run._learn(run._entries, (entry.vendor_hid, entry.pid_key), entry.hid)
                    run._held[entry.hid] = entry
        labels = sorted(
            {
                records.key(row["owner"])
                for row in rows
                if row.get("owner") and not ids.is_hid(row["owner"])
            }
            - set(run._owners)
        )
        for start in range(0, len(labels), 500):
            for owner in db.scalars(
                select(Owner).where(Owner.label_key.in_(labels[start : start + 500]))
            ):
                run._learn(run._owners, owner.label_key, owner.hid)
                run._held[owner.hid] = owner
        # The models of the items that rows name by their HID, which their writes read.
        named = sorted({row["hid"] for row in rows if row.get("hid")})
        for start in range(0, len(named), 500):
            for entry in db.scalars(
                select(CatalogEntry)
                .join(Item, Item.catalog_entry_hid == CatalogEntry.hid)
                .where(Item.hid.in_(named[start : start + 500]))
            ):
                run._held[entry.hid] = entry
        places = sorted(
            {
                text.strip()
                for row in rows
                for name in ("location", "planned_location")
                if isinstance(text := row.get(name), str) and ids.is_hid(text.strip())
            }
        )
        for start in range(0, len(places), 500):
            # Held, so that the session keeps them for the rows that find them by HID.
            for location in db.scalars(
                select(Location).where(Location.hid.in_(places[start : start + 500]))
            ):
                run._held[location.hid] = location

    def read_for(self, run: Run, found: list[Any]) -> list[dict[str, Any]]:
        # As a row is compared: what a row sets, and none of what is in force (P-324).
        rows = self._with_registrations(run, found, self.read(run.db, found, compared=True))
        if run.context.via != "import":
            # What a bulk edit may tick and clear: the systems it is registered with.
            held_by = systems.of_holders(run.db, "item_hid", [item.hid for item in found])
            for item, row in zip(found, rows, strict=True):
                row["registrations"] = [
                    system.name
                    for registration, system in held_by[item.hid]
                    if registration.status != systems.REMOVED
                ]
        return rows

    def read(
        self, db: Session, found: list[Any], own: bool = True, compared: bool = False
    ) -> list[dict[str, Any]]:
        """Return the columns of each item, typed. With own, stored values and not the
        ones in force. With `compared`, as a row of a file is compared with it, to say
        what the row changes (P-324): the columns a row sets, each as `own` reads it,
        which is all the changes of a row are made of, and none of what is worked out
        in force or beside them, the sources, the coverage, the health, the review and
        what runs on it, which cost the most to read."""
        own = own or compared
        hids = [item.hid for item in found]
        lines = items.lines_above(db, found)
        entries = _by_hid(db, CatalogEntry, {item.catalog_entry_hid for item in found})
        vendors = _by_hid(db, Vendor, {entry.vendor_hid for entry in entries.values()})
        owned = {} if compared else descent.of_items(db, found, lines, "owner_hid")
        its_owners = _by_hid(
            db,
            Owner,
            {item.owner_hid for item in found} | {one.value for one in owned.values()},
        )
        labels = tags.labels_of(db, self.record_type, hids)
        primaries = _primaries(db, "item_hid", hids)
        parents = items.reference_texts(db, [line[0] for line in lines.values() if line])
        on_hosts = _hosting_cells(db, found, compared)
        atlas = geography.atlas(db)
        atlas.read_locations(
            {item.location_hid for item in found}
            | {item.planned_location_hid for item in found}
            | {one.location_hid for line in lines.values() for one in line}
        )
        looked_after: Mapping[str, inheritance.Effective] = {}
        placed: Mapping[str, inheritance.Effective] = {}
        going: Mapping[str, inheritance.Effective] = {}
        if not compared:
            looked_after = operators.of_items(db, found, lines)
            placed = descent.of_items(db, found, lines, "location_hid")
            going = descent.of_items(db, found, lines, "planned_location_hid")
            atlas.read_locations(
                {one.value for one in placed.values()} | {one.value for one in going.values()}
            )
        marks = _by_hid(
            db,
            Operator,
            {item.operator_hid for item in found} | {one.value for one in looked_after.values()},
        )
        called = {hid: items.name_or_hid(mark.label, hid) for hid, mark in marks.items()}
        arrived_on = _line_names(db, {item.purchase_line_hid for item in found})
        in_force_of = (
            {}
            if compared
            else self._in_force_cells(db, found, lines, entries, its_owners, owned, placed, atlas)
        )
        rows = []
        for item in found:
            entry = entries.get(item.catalog_entry_hid) if item.catalog_entry_hid else None
            line = lines[item.hid]
            in_force = inheritance.of_item(item, entry, line)
            row: dict[str, Any] = {
                **_kept(item),
                "vendor": vendors[entry.vendor_hid].name if entry else None,
                "pid": entry.pid if entry else None,
                **{name: getattr(item, name) for name in self._direct if name != "tags"},
                "parent": parents[line[0].hid] if line else None,
                **on_hosts[item.hid],
                "state_reason": item.state_reason,
                **primaries.get(item.hid, NO_MGMT),
                "record_status": item.record_status,
                "tags": labels[item.hid],
                # Known only to the system a file is read from: see `read_for`.
                "external_id": None,
                OWN_STATE.name: None,
                "purchase_line": arrived_on.get(item.purchase_line_hid or ""),
                **in_force_of.get(item.hid, {}),
            }
            if not compared:
                in_force = row.pop("_in_force")
            operator = item.operator_hid if own else looked_after[item.hid].value
            row["operator"] = called[operator] if operator else None
            plan = item.planned_location_hid if own else going[item.hid].value
            row["planned_location"] = atlas.location_path(plan) or None
            if not compared:
                row["operator_source"] = looked_after[item.hid].source
                row["planned_location_source"] = going[item.hid].source
            for name, effective in in_force.items():
                column = {"owner_hid": "owner", "location_hid": "location"}.get(name, name)
                value = getattr(item, name) if own else effective.value
                if name == "owner_hid":
                    value = items.name_or_hid(its_owners[value].label, value) if value else None
                elif name == "location_hid":
                    value = atlas.location_path(value) if value else None
                row[column] = value
                if not compared:
                    row[f"{column}_source"] = effective.source
            rows.append(row)
        return rows

    def _in_force_cells(
        self,
        db: Session,
        found: list[Any],
        lines: Mapping[str, list[Item]],
        entries: Mapping[str, CatalogEntry],
        its_owners: Mapping[str, Owner],
        owned: Mapping[str, inheritance.Effective],
        placed: Mapping[str, inheritance.Effective],
        atlas: geography.Atlas,
    ) -> dict[str, dict[str, Any]]:
        """Return, for each item, the columns that are worked out of what is in force or
        beside it, which no row of a file sets, and under `_in_force` what is in force
        of each field it inherits."""
        hids = [item.hid for item in found]
        today = contracts.today(db)
        cover = contracts.of_items(db, hids)
        models_of = {
            line.hid: line.catalog_entry_hid
            for line in _by_hid(
                db, PurchaseLine, {item.purchase_line_hid for item in found}
            ).values()
        }
        figures = weights.in_force(db)
        cells: dict[str, dict[str, Any]] = {}
        for item in found:
            entry = entries.get(item.catalog_entry_hid) if item.catalog_entry_hid else None
            line = lines[item.hid]
            counting = {
                contract.hid: contracts.term(contract, today)["number"]
                for coverage, contract in cover[item.hid]
                if contracts.still_counts(coverage, contract, today)
            }
            covering_ = {
                contract.hid: contracts.term(contract, today)["number"]
                for coverage, contract in cover[item.hid]
                if contracts.in_force(coverage, contract, today)
            }
            covering = list(covering_.values())
            in_force = inheritance.of_item(item, entry, line)
            # For a major item, the default weight and the minimum (P-155).
            in_force["support_weight"] = weights.of_item(
                item, entry, figures, in_force["support_weight"]
            )
            in_force["location_hid"] = placed[item.hid]
            in_force["owner_hid"] = owned[item.hid]
            where = atlas.location(in_force["location_hid"].value or "")
            site = atlas.site(where.site_hid) if where is not None else None
            owner_in_force = its_owners.get(in_force["owner_hid"].value or "")
            outside = owner_in_force is not None and owner_in_force.is_external
            cells[item.hid] = {
                "_in_force": in_force,
                "model_name": entry.model_name if entry else None,
                "kind": entry.kind if entry else None,
                "type": entry.type if entry else None,
                "function": entry.function if entry else None,
                "state_changed_at": item.state_changed_at,
                "is_major": item.parent_item_hid is None,
                "depth": len(line),
                "health": health.of_item(
                    item.condition, item.observed_status, in_force["expected_online"].value
                ).value,
                "site": site.name if site is not None else None,
                "region": atlas.regions[site.region_hid].name if site is not None else None,
                "owner_exception": outside,
                "owner_exception_reason": owner_in_force.exception_reason if outside else None,
                "covered": bool(covering),
                "covered_until": contracts.covered_until(cover[item.hid], today),
                "contracts": sorted(set(covering), key=records.key),
                # Contracts, and not numbers: two vendors may use one number.
                "contract_count": len(covering_),
                "out_of_service_contracts": sorted(set(counting.values()), key=records.key)
                if contracts.out_of_service(item.record_status, in_force["lifecycle_state"].value)
                else [],
                "purchase_line_mismatch": item.purchase_line_hid in models_of
                and purchases.of_another_model(
                    item.catalog_entry_hid, models_of[item.purchase_line_hid]
                ),
            }
        return cells


def _hosting_cells(
    db: Session, found: list[Any], compared: bool = False
) -> dict[str, dict[str, Any]]:
    """Return the cells of what each item runs on, was seen on, has running on it and is
    to be looked at for. With `compared`, those a row of a file sets alone."""
    named = _by_hid(
        db,
        Item,
        {item.host_item_hid for item in found} | {item.observed_host_hid for item in found},
    )
    texts = items.reference_texts(db, list(named.values()))
    its_groups = _by_hid(db, DeviceGroup, {item.host_group_hid for item in found})
    if compared:
        return {
            item.hid: {
                "host": texts.get(item.host_item_hid or ""),
                "host_group": items.name_or_hid(group.name, group.hid)
                if (group := its_groups.get(item.host_group_hid or "")) is not None
                else None,
                "observed_host": texts.get(item.observed_host_hid or ""),
                "host_observed_at": item.host_observed_at,
            }
            for item in found
        }
    hosts = hosting.hosts_of(db, found)
    kinds = hosting.kinds_of(db, {item.catalog_entry_hid for item in found})
    differing = observed.differs(db, found)
    marks = hosting.reviews(db, found, kinds, hosts, differing)
    counts = hosting.hosted_counts(db, Item.host_item_hid, [item.hid for item in found])
    cells: dict[str, dict[str, Any]] = {}
    for item in found:
        group = its_groups.get(item.host_group_hid or "")
        cells[item.hid] = {
            "host": texts.get(item.host_item_hid or ""),
            "host_group": items.name_or_hid(group.name, group.hid) if group is not None else None,
            "observed_host": texts.get(item.observed_host_hid or ""),
            "host_observed_at": item.host_observed_at,
            "review": [mark.reason for mark in marks[item.hid]],
            "hosted_count": counts[item.hid],
            "hardware_differs": differing[item.hid],
        }
    return cells


def _hosts_first(db: Session, rows: Sequence[Mapping[str, Any]]) -> list[int]:
    """Return, for each row of a file of items, how many rows of the same file it waits
    for: one that names a host that no item is yet, which a row of the file makes, comes
    after that row, and one whose host waits in its turn after that one (P-246)."""
    waits = [0] * len(rows)
    named = [row.get("host") for row in rows]
    if not any(named):
        return waits

    def known_as(row: Mapping[str, Any]) -> set[str]:
        return {
            records.key(str(row[name]))
            for name in ("hid", "name", "hostname", "serial_number", "asset_tag")
            if row.get(name)
        }

    known: dict[str, bool] = {}

    def is_an_item(text: str) -> bool:
        if text not in known:
            known[text] = bool(items.known_as(db, text, limit=1))
        return known[text]

    makers: dict[str, int] = {}
    for at, row in enumerate(rows):
        for text in known_as(row):
            makers.setdefault(text, at)
    for at, host in enumerate(named):
        depth, hop = 0, host
        seen = {at}
        while hop and len(seen) <= hosting.MAX_LINE:
            text = records.key(str(hop))
            if is_an_item(str(hop)):
                break
            maker = makers.get(text)
            if maker is None or maker in seen:
                break
            seen.add(maker)
            depth += 1
            hop = named[maker]
        waits[at] = depth
    return waits


def _line_names(db: Session, hids: set[str | None]) -> dict[str, str]:
    """Return how a file names each purchase line: `RITM0012345/2`."""
    lines = _by_hid(db, PurchaseLine, hids)
    requests = _by_hid(db, PurchaseRequest, {line.request_hid for line in lines.values()})
    return {
        line.hid: purchases.line_name(requests[line.request_hid], line) for line in lines.values()
    }


class ItemReplacements(Entity):
    """Replacements: the item that left, and the item that took its place."""

    name = "item_replacements"
    record_type = "item_replacement"
    model = ItemReplacement
    kept = frozenset({"old_item", "new_item", "replaced_on"})
    listing = fields.REPLACEMENTS
    columns = (
        HID,
        Column("old_item"),
        Column("new_item"),
        Column("reason", limit=40),
        Column("reference"),
        Column("replaced_on", "date"),
        # Whether the item that left was put into service again since (P-352). It is told
        # by the item's history, which no file holds, so a file says it of a replacement
        # that was made before. To one that is there it changes nothing.
        Column(replacements.BACK_IN_SERVICE, "boolean"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "old_item_hid": "old_item",
        "new_item_hid": "new_item",
        "old.name": "old_item",
        "old.serial_number": "old_item",
        "new.name": "new_item",
        "new.serial_number": "new_item",
    }
    renamed: ClassVar[Mapping[str, str]] = {"old_item_hid": "old_item", "new_item_hid": "new_item"}
    # A row that leaves it blank says nothing of it.
    by_the_clock = frozenset({replacements.BACK_IN_SERVICE})

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row with no HID to a replacement by its two items and its day (P-241).

        A row with no day is the one replacement of its two items where there is one, and
        a new one where there is none; where there are several, it asks for the day.
        """
        old, new = values.get("old_item"), values.get("new_item")
        if not old or not new:
            return None
        query = select(ItemReplacement).where(
            ItemReplacement.old_item_hid == run.item(old, "old_item").hid,
            ItemReplacement.new_item_hid == run.item(new, "new_item").hid,
        )
        day = values.get("replaced_on")
        if day is not None:
            return run.db.scalar(query.where(ItemReplacement.replaced_on == day))
        found = list(run.db.scalars(query.order_by(*replacements.latest_first()).limit(2)))
        if len(found) > 1:
            raise Invalid(
                "these two items were in more than one replacement",
                {"replaced_on": "give the day of the replacement this row is about"},
            )
        return found[0] if found else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return " by ".join(
            str(values[name]) for name in ("old_item", "new_item") if values.get(name)
        )

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        db = run.db
        given = _plain_fields(values, ("reason", "reference", "replaced_on"))
        if record is None:
            for name in ("old_item", "new_item"):
                if not values.get(name):
                    raise Invalid("a replacement is of two items", {name: "must not be blank"})
            old = run.item(values["old_item"], "old_item")
            if values.get(replacements.BACK_IN_SERVICE) is not None:
                self._made_before(run, old, values)
            return replacements.replace(
                db,
                run.context,
                old.hid,
                old.row_version,
                reason=given.get("reason"),
                new_item_hid=run.item(values["new_item"], "new_item").hid,
                reference=given.get("reference"),
                replaced_on=given.get("replaced_on"),
                back_in_service=values.get(replacements.BACK_IN_SERVICE),
            )
        for name in ("old_item", "new_item"):
            if values.get(name):
                given[f"{name}_hid"] = run.item(values[name], name).hid
        return replacements.update_replacement(
            db, run.context, record.hid, record.row_version, given
        )

    @staticmethod
    def _made_before(run: Run, old: Item, values: Mapping[str, Any]) -> None:
        """Say what stays with the item that left, where a row tells of a replacement that
        was made before, and refuse that of one that is made now. A row with an HID is an
        export's, and is of one that was made wherever it comes from, whatever its day."""
        day = values.get("replaced_on")
        if not values.get("hid") and (day is None or day >= groups.today(run.db)):
            raise Invalid(
                "a replacement that is made now has not been followed by anything",
                {
                    replacements.BACK_IN_SERVICE: "leave it blank for a replacement that is "
                    "made now, so that what the old item has is handed on; it is for one of "
                    "an earlier day, and then hands nothing on"
                },
            )
        stays = replacements.what_stays(run.db, old)
        if stays:
            run.notes.append(
                "back_in_service is given, so this is a replacement made before and hands "
                f"nothing on: {items.shown_name(old)} stays {stays}"
            )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        held = _by_hid(
            db, Item, {one.old_item_hid for one in found} | {one.new_item_hid for one in found}
        )
        named = items.reference_texts(db, list(held.values()))
        back = ended.back_since(db, found)
        return [
            {
                **_kept(one),
                replacements.BACK_IN_SERVICE: one.hid in back,
                "old_item": named[one.old_item_hid],
                "new_item": named[one.new_item_hid],
                "reason": one.reason,
                "reference": one.reference,
                "replaced_on": one.replaced_on,
            }
            for one in found
        ]


class ExternalSystems(Entity):
    """External systems."""

    name = "external_systems"
    record_type = "external_system"
    model = ExternalSystem
    kept = frozenset({"identifies", "name", "integration"})
    listing = fields.EXTERNAL_SYSTEMS
    columns = (
        HID,
        Column("name"),
        Column("short_name", limit=40),
        Column("kind", limit=40),
        Column("integration", limit=12),
        Column("identifies", limit=10),
        Column("shows_on", "list", limit=20),
        Column("vendor"),
        Column("link_template", limit=2000),
        Column("url", limit=2000),
        NOTES,
        STATUS,
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {"vendor_hid": "vendor", "vendor.name": "vendor"}
    renamed: ClassVar[Mapping[str, str]] = {"vendor_hid": "vendor"}
    _direct = (
        "name",
        "short_name",
        "kind",
        "integration",
        "identifies",
        "shows_on",
        "link_template",
        "url",
        "notes",
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name = values.get("name")
        if not name:
            return None
        return run.db.scalar(
            select(ExternalSystem).where(ExternalSystem.name_key == records.key(name))
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("name") or (record.name if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        if "vendor" in values:
            named = values["vendor"]
            given["vendor_hid"] = _vendor_named(run, named, "vendor") if named is not None else None
        if record is None:
            return systems.create_system(run.db, run.context, _new(given), run.role)
        return systems.update_system(
            run.db, run.context, record.hid, record.row_version, given, run.role
        )

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """The rows that give a short name come first, so that one worked out from the name
        of another row does not take it (P-349)."""
        return sorted(
            range(1, len(rows) + 1), key=lambda number: not rows[number - 1].get("short_name")
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        vendors = _by_hid(db, Vendor, {system.vendor_hid for system in found})
        return [
            {
                **_kept(system),
                **{name: getattr(system, name) for name in self._direct},
                "vendor": items.name_or_hid(vendors[system.vendor_hid].name, system.vendor_hid)
                if system.vendor_hid
                else None,
                "record_status": system.record_status,
            }
            for system in found
        ]


class Registrations(Entity):
    """The registrations of items and device groups with external systems."""

    name = "registrations"
    record_type = "registration"
    model = Registration
    kept = frozenset({"system", "item", "group"})
    listing = fields.REGISTRATIONS
    columns = (
        HID,
        Column("system"),
        Column("item"),
        Column("group"),
        Column("external_id"),
        Column("status", limit=12),
        Column("confirmed_at", "timestamp"),
        # Only the system's report sets it (P-389).
        Column("own_admin_state", limit=12, settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "system_hid": "system",
        "system.name": "system",
        "item_hid": "item",
        "item.name": "item",
        "group_hid": "group",
        "group.name": "group",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "system_hid": "system",
        "item_hid": "item",
        "group_hid": "group",
    }

    def _holder(self, run: Run, values: Mapping[str, Any]) -> tuple[str, str]:
        """Return the item or the group a row names, as the field that holds it."""
        named = [name for name in ("item", "group") if values.get(name)]
        if len(named) != 1:
            raise Invalid(
                "a registration is of one item or one device group",
                dict.fromkeys(named or ("item", "group"), "exactly one of item and group"),
            )
        if named[0] == "item":
            return "item_hid", run.item(values["item"], "item").hid
        return "group_hid", run.group(values["group"]).hid

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        if not values.get("system") or not (values.get("item") or values.get("group")):
            return None
        field, hid = self._holder(run, values)
        return systems.find_registration(run.db, run.system(values["system"]).hid, field, hid)

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("system", "item", "group")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("external_id", "status", "confirmed_at"))
        if record is None:
            if not values.get("system"):
                raise Invalid("a registration is with a system", {"system": "must not be blank"})
            field, hid = self._holder(run, values)
            given.update({"system_hid": run.system(values["system"]).hid, field: hid})
            return systems.create_registration(run.db, run.context, _new(given))
        if values.get("system"):
            given["system_hid"] = run.system(values["system"]).hid
        if values.get("item") or values.get("group"):
            field, hid = self._holder(run, values)
            given[field] = hid
        return systems.update_registration(
            run.db, run.context, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        held = _by_hid(db, ExternalSystem, {one.system_hid for one in found})
        called = systems.reference_texts(db, list(held.values()))
        its_items = _by_hid(db, Item, {one.item_hid for one in found})
        named = items.reference_texts(db, list(its_items.values()))
        its_groups = _by_hid(db, DeviceGroup, {one.group_hid for one in found})
        return [
            {
                **_kept(one),
                "system": called[one.system_hid],
                "item": named[one.item_hid] if one.item_hid else None,
                "group": items.name_or_hid(its_groups[one.group_hid].name, one.group_hid)
                if one.group_hid
                else None,
                "external_id": one.external_id,
                "status": one.status,
                "confirmed_at": one.confirmed_at,
                "own_admin_state": one.own_admin_state,
            }
            for one in found
        ]


# What an agreement and a contract in it both say. A contract has from its agreement
# the ones that inherit, where it says nothing of its own.
_TERMS = (
    Column("reseller", inherits=True),
    Column("starts_on", "date", inherits=True),
    Column("ends_on", "date", inherits=True),
    Column("status", limit=20),
    Column("support_level", inherits=True),
    Column("purchase_reference"),
    Column("account_manager", limit=LONG, inherits=True),
    Column("support_contact", limit=LONG, inherits=True),
    Column("support_url", limit=2000, inherits=True),
    Column("annual_cost", "money"),
    NOTES,
    # The term that is still to begin, where a renewal was entered ahead of its period.
    Column("next_number", limit=100),
    Column("next_starts_on", "date"),
    Column("next_ends_on", "date"),
    Column("next_annual_cost", "money"),
    Column("next_purchase_reference"),
    STATUS,
    TAGS,
)
_TERMS_DIRECT = (
    "starts_on",
    "ends_on",
    "status",
    *contracts.TEXTS,
    "support_url",
    "annual_cost",
    *contracts.NEXT,
    "tags",
)


def _vendor_named(run: Run, text: str, field: str) -> str:
    vendor = run.vendor(text)
    if vendor is None:
        raise Invalid("there is no such vendor", {field: f"there is no vendor {text}"})
    return vendor.hid


def _terms_given(run: Run, values: Mapping[str, Any], record: Any | None) -> dict[str, Any]:
    """Return what a row of an agreement or of a contract sets of what both hold."""
    given = {**_plain_fields(values, _TERMS_DIRECT), **_status(values, record)}
    if given.get("tags", _MISSING) is None:
        given["tags"] = []
    if values.get("vendor"):
        given["vendor_hid"] = _vendor_named(run, values["vendor"], "vendor")
    if "reseller" in values:
        named = values["reseller"]
        given["reseller_hid"] = _vendor_named(run, named, "reseller") if named is not None else None
    return given


class Agreements(Entity):
    """Support agreements, which group contracts."""

    name = "agreements"
    record_type = "agreement"
    model = Agreement
    kept = frozenset({"vendor", "name"})
    listing = fields.AGREEMENTS
    columns = (
        HID,
        Column("name"),
        Column("number", limit=100),
        Column("vendor"),
        *(Column(column.name, column.kind, column.limit) for column in _TERMS),
        Column("contracts", "integer", settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {"vendor_hid": "vendor", "reseller_hid": "reseller"}
    renamed: ClassVar[Mapping[str, str]] = {"vendor_hid": "vendor", "reseller_hid": "reseller"}

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name = values.get("name")
        if not name:
            return None
        return run.db.scalar(select(Agreement).where(Agreement.name_key == records.key(name)))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("name") or (record.name if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {**_plain_fields(values, ("name", "number")), **_terms_given(run, values, record)}
        if record is None:
            return contracts.create_agreement(run.db, run.context, _new(given))
        return contracts.update_agreement(
            run.db, run.context, record.hid, record.row_version, given, as_stored=True
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        hids = [agreement.hid for agreement in found]
        vendors = _by_hid(
            db, Vendor, {one.vendor_hid for one in found} | {one.reseller_hid for one in found}
        )
        labels = tags.labels_of(db, self.record_type, hids)
        grouped = contracts.contracts_in(db, hids)
        return [
            {
                **_kept(one),
                "name": one.name,
                "number": one.number,
                **{name: getattr(one, name) for name in _TERMS_DIRECT if name != "tags"},
                "vendor": vendors[one.vendor_hid].name,
                "reseller": vendors[one.reseller_hid].name if one.reseller_hid else None,
                "record_status": one.record_status,
                "tags": labels[one.hid],
                "contracts": grouped[one.hid],
            }
            for one in found
        ]


class Contracts(Entity):
    """Contracts."""

    name = "contracts"
    record_type = "contract"
    model = Contract
    kept = frozenset({"vendor", "number"})
    listing = fields.CONTRACTS
    columns = (
        HID,
        Column("number", limit=100),
        Column("vendor"),
        Column("agreement"),
        *_TERMS,
        # Let go with its present term (D-180), and a new number that waits on the
        # agreement's next term with no dates of its own.
        Column("ends_with_term", "boolean"),
        Column("next_with_agreement", "boolean"),
        Column("covered_items", "integer", settable=False),
        *_sources(_TERMS),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "vendor_hid": "vendor",
        "reseller_hid": "reseller",
        "agreement_hid": "agreement",
        "agreement.name": "agreement",
        **{f"effective.{name}": name.removesuffix("_hid") for name in contracts.INHERITED},
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "vendor_hid": "vendor",
        "reseller_hid": "reseller",
        "agreement_hid": "agreement",
    }

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a contract by its number, with the vendor where two use one."""
        number, vendor = values.get("number"), values.get("vendor")
        if not number:
            return None
        maker = run.vendor(vendor) if vendor else None
        if vendor and maker is None:
            return None
        found = contracts.named(run.db, number, maker.hid if maker is not None else None)
        if len(found) > 1:
            raise Invalid(
                f"more than one contract has the number {number}",
                {"number": "more than one vendor uses this number; name the vendor"},
            )
        return found[0] if found else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("number") or (record.number if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        db = run.db
        given = {
            **_plain_fields(values, ("number", "ends_with_term", "next_with_agreement")),
            **_terms_given(run, values, record),
        }
        within = contracts.agreement_of(record) if record is not None else None
        if "agreement" in values:
            named = values["agreement"]
            within = contracts.the_agreement(db, named, "agreement") if named is not None else None
            given["agreement_hid"] = within.hid if within is not None else None
        if within is not None:
            # A row that holds the very value the contract has from its agreement
            # leaves it inheriting, as an export of the values in force would hold it.
            above = {
                **{name: getattr(within, name) for name in contracts.INHERITED},
                **contracts.term(within, contracts.today(db)),
            }
            # A member let go with its agreement's term holds that term's dates as its own
            # (D-180), and they are the agreement's while the agreement's renewal waits:
            # then, and only then, a marked row's dates are kept as its own, so that a file
            # carries it out and back. A member marked by hand follows its agreement, and
            # its dates, once the renewal has begun or where none waits, are inherited.
            marked = bool(values.get("ends_with_term")) or (
                record is not None and record.ends_with_term and "ends_with_term" not in values
            )
            let_go = (
                marked
                and contracts.pending_term(within, contracts.today(db)) is not None
                and (record is None or record.ends_on is not None)
            )
            for name in contracts.INHERITED:
                if given.get(name) is None:
                    continue
                if let_go and name in ("starts_on", "ends_on"):
                    continue
                own = getattr(record, name) if record is not None else None
                if own is None and given[name] == above[name]:
                    del given[name]
        if record is None:
            return contracts.create_contract(db, run.context, _new(given))
        return contracts.update_contract(
            db, run.context, record.hid, record.row_version, given, as_stored=True
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        hids = [contract.hid for contract in found]
        today = contracts.today(db)
        # A file holds the record as it is stored: the present term in its own columns
        # and the one to come in the `next_` ones, also once that one has begun.
        in_force = {
            contract.hid: contracts.effective(contract, today, as_stored=True) for contract in found
        }
        vendors = _by_hid(
            db,
            Vendor,
            {one.vendor_hid for one in found}
            | {one.reseller_hid for one in found}
            | {its["reseller_hid"].value for its in in_force.values()},
        )
        labels = tags.labels_of(db, self.record_type, hids)
        covered = fields.covered_items(db, hids)
        rows = []
        for contract in found:
            within = contracts.agreement_of(contract)
            row: dict[str, Any] = {
                **_kept(contract),
                "number": contract.number,
                **{name: getattr(contract, name) for name in _TERMS_DIRECT if name != "tags"},
                "vendor": vendors[contract.vendor_hid].name,
                "agreement": items.name_or_hid(within.name, within.hid)
                if within is not None
                else None,
                "record_status": contract.record_status,
                "tags": labels[contract.hid],
                "ends_with_term": contract.ends_with_term,
                "next_with_agreement": contract.next_with_agreement,
                "covered_items": covered[contract.hid],
            }
            for name, effective in in_force[contract.hid].items():
                column = name.removesuffix("_hid")
                value = getattr(contract, name) if own else effective.value
                if name == "reseller_hid":
                    value = vendors[value].name if value else None
                row[column] = value
                row[f"{column}_source"] = effective.source
            rows.append(row)
        return rows


class Coverage(Entity):
    """The coverage of items under contracts."""

    name = "contract_coverage"
    record_type = "contract_coverage"
    model = ContractCoverage
    kept = frozenset({"contract", "vendor", "item"})
    listing = fields.COVERAGE
    columns = (
        HID,
        Column("contract", limit=100),
        Column("vendor"),
        Column("item"),
        Column("starts_on", "date"),
        Column("ends_on", "date"),
        Column("left_service", "boolean"),
        Column("in_force", "boolean", settable=False),
        Column("effective_starts_on", "date", settable=False),
        Column("effective_ends_on", "date", settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "contract_hid": "contract",
        "contract.number": "contract",
        "item_hid": "item",
        "item.name": "item",
        "effective.starts_on": "effective_starts_on",
        "effective.ends_on": "effective_ends_on",
    }
    renamed: ClassVar[Mapping[str, str]] = {"contract_hid": "contract", "item_hid": "item"}

    def _contract(self, run: Run, values: Mapping[str, Any]) -> Contract:
        return run.contract(values["contract"], values.get("vendor"))

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a coverage: by its contract, its item and the day it starts,
        or with no such day the one that has not been ended."""
        if not values.get("contract") or not values.get("item"):
            return None
        contract = self._contract(run, values)
        its = list(
            run.db.scalars(
                select(ContractCoverage)
                .where(
                    ContractCoverage.contract_hid == contract.hid,
                    ContractCoverage.item_hid == run.item(values["item"], "item").hid,
                )
                .order_by(ContractCoverage.starts_on, ContractCoverage.hid)
            )
        )
        starts_on = values.get("starts_on")
        today = contracts.today(run.db)
        if starts_on is not None:
            matching = [
                one
                for one in its
                if starts_on in (one.starts_on, contracts.span(one, contract, today).starts_on)
            ]
        else:
            # Under one contract an item has one coverage at most with no start of its
            # own, ended or not: a row with none is that one. Where there is none such,
            # it is the one that has not been ended.
            matching = [one for one in its if one.starts_on is None] or [
                one for one in its if one.ends_on is None
            ]
            ended = matching[0].ends_on if len(matching) == 1 else None
            if ended is not None and ended < today and not values.get("ends_on"):
                run.notes.append(
                    f"this coverage ended on {ended}: to cover the item again, give the row "
                    "the day the new coverage starts"
                )
        if len(matching) > 1:
            raise Invalid(
                "more than one coverage of this item under this contract answers",
                {"starts_on": "give the day the coverage starts, or its HID"},
            )
        return matching[0] if matching else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("contract", "item", "starts_on")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("starts_on", "ends_on", "left_service"))
        if record is None:
            for name in ("contract", "item"):
                if not values.get(name):
                    raise Invalid(
                        "a coverage is of an item under a contract", {name: "must not be blank"}
                    )
            contract = self._contract(run, values)
            entry = {"item_hid": run.item(values["item"], "item").hid, **_new(given)}
            try:
                return contracts.add_coverage(run.db, run.context, contract.hid, [entry])[0]
            except DomainError as error:
                # The one item of a row is told by the columns of the row.
                told = {
                    name.removeprefix("items.0.").replace("item_hid", "item"): why
                    for name, why in getattr(error, "fields", {}).items()
                }
                if isinstance(error, Invalid):
                    raise Invalid(str(error), told) from None
                raise
        if values.get("contract") and self._contract(run, values).hid != record.contract_hid:
            raise Invalid(
                "a coverage stays with its contract and its item",
                {"contract": "end this coverage and add the other"},
            )
        if values.get("item") and run.item(values["item"], "item").hid != record.item_hid:
            raise Invalid(
                "a coverage stays with its contract and its item",
                {"item": "end this coverage and add the other"},
            )
        return contracts.update_coverage(
            run.db, run.context, record.contract_hid, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        held = _by_hid(db, Contract, {one.contract_hid for one in found})
        vendors = _by_hid(db, Vendor, {contract.vendor_hid for contract in held.values()})
        its_items = _by_hid(db, Item, {one.item_hid for one in found})
        named = items.reference_texts(db, list(its_items.values()))
        today = contracts.today(db)
        rows = []
        for one in found:
            contract = held[one.contract_hid]
            span = contracts.span(one, contract, today)
            rows.append(
                {
                    **_kept(one),
                    "contract": items.name_or_hid(contract.number, contract.hid),
                    "vendor": vendors[contract.vendor_hid].name,
                    "item": named[one.item_hid],
                    "starts_on": one.starts_on,
                    "ends_on": one.ends_on,
                    "left_service": one.left_service,
                    "in_force": contracts.in_force(one, contract, today),
                    "effective_starts_on": span.starts_on,
                    "effective_ends_on": span.ends_on,
                }
            )
        return rows


class ContractContacts(Entity):
    """The contact records named for agreements and contracts, each in a role."""

    name = "contract_contacts"
    record_type = contract_contacts.RECORD_TYPE
    model = ContractContact
    kept = frozenset({"vendor", "role", "priority"})
    listing = fields.CONTRACT_CONTACTS
    columns = (
        HID,
        Column("agreement"),
        Column("contract", limit=100),
        Column("vendor"),
        Column("role", limit=20),
        Column("contact", limit=254),
        Column("priority", "integer"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "agreement_hid": "agreement",
        "agreement.name": "agreement",
        "contract_hid": "contract",
        "contract.number": "contract",
        "contact_hid": "contact",
        "contact.name": "contact",
        "contact.email": "contact",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        contract_contacts.AGREEMENT: "agreement",
        contract_contacts.CONTRACT: "contract",
        "contact_hid": "contact",
    }
    _holders = ("agreement", "contract")

    def _holder(self, run: Run, values: Mapping[str, Any]) -> tuple[str, str]:
        """Return the record a row names, an agreement by its name or a contract by its
        number, as the field of a naming that holds it and the HID in it."""
        named = [name for name in self._holders if values.get(name)]
        if len(named) != 1:
            raise Invalid(
                "a contact is named for an agreement or for a contract",
                dict.fromkeys(named or self._holders, "exactly one of agreement and contract"),
            )
        if named[0] == "agreement":
            agreement = contracts.the_agreement(run.db, values["agreement"], "agreement")
            return contract_contacts.AGREEMENT, agreement.hid
        return contract_contacts.CONTRACT, run.contract(
            values["contract"], values.get("vendor")
        ).hid

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a naming: by its record, its role and its contact."""
        role, contact = values.get("role"), values.get("contact")
        if not role or not contact or not any(values.get(name) for name in self._holders):
            return None
        field, hid = self._holder(run, values)
        return run.db.scalar(
            select(ContractContact).where(
                getattr(ContractContact, field) == hid,
                ContractContact.role == records.key(role),
                ContractContact.contact_hid == run.contact(contact).hid,
            )
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in (*self._holders, "role", "contact")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("role", "priority"))
        if "contact" in values:
            contact = values["contact"]
            given["contact_hid"] = run.contact(contact).hid if contact is not None else None
        if record is None:
            field, hid = self._holder(run, values)
            return contract_contacts.add(run.db, run.context, field, hid, _new(given))
        field = contract_contacts.AGREEMENT if record.agreement_hid else contract_contacts.CONTRACT
        if any(name in values for name in self._holders):
            named, hid = self._holder(run, values)
            if (named, hid) != (field, getattr(record, field)):
                raise Invalid(
                    "a contact stays with its agreement or its contract",
                    {self.renamed[named]: "remove this contact and name it where it belongs"},
                )
        return contract_contacts.update(
            run.db,
            run.context,
            field,
            getattr(record, field),
            record.hid,
            record.row_version,
            given,
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        agreements = _by_hid(db, Agreement, {one.agreement_hid for one in found})
        held = _by_hid(db, Contract, {one.contract_hid for one in found})
        vendors = _by_hid(db, Vendor, {contract.vendor_hid for contract in held.values()})
        people = _by_hid(db, Contact, {one.contact_hid for one in found})
        named = contacts.reference_texts(db, list(people.values()))
        rows = []
        for one in found:
            agreement = agreements.get(one.agreement_hid or "")
            contract = held.get(one.contract_hid or "")
            rows.append(
                {
                    **_kept(one),
                    "agreement": None
                    if agreement is None
                    else items.name_or_hid(agreement.name, agreement.hid),
                    "contract": None
                    if contract is None
                    else items.name_or_hid(contract.number, contract.hid),
                    "vendor": None if contract is None else vendors[contract.vendor_hid].name,
                    "role": one.role,
                    "contact": named[one.contact_hid],
                    "priority": one.priority,
                }
            )
        return rows


# --- the contacts of carriers and of circuits (P-149) --------------------------------


class VendorContacts(Entity):
    """The contact records named for vendors, each in a role: the account team and the
    support desk of a carrier (P-149)."""

    name = "vendor_contacts"
    record_type = carrier_contacts.VENDOR_TYPE
    kept = frozenset({"priority"})
    model = VendorContact
    listing = fields.VENDOR_CONTACTS
    columns = (
        HID,
        Column("vendor"),
        Column("role", limit=20),
        Column("contact", limit=254),
        Column("priority", "integer"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "vendor_hid": "vendor",
        "vendor.name": "vendor",
        "contact_hid": "contact",
        "contact.name": "contact",
        "contact.email": "contact",
    }
    renamed: ClassVar[Mapping[str, str]] = {"vendor_hid": "vendor", "contact_hid": "contact"}

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a naming: by its vendor, its role and its contact."""
        vendor, role, contact = values.get("vendor"), values.get("role"), values.get("contact")
        if not vendor or not role or not contact:
            return None
        known = run.vendor(vendor)
        if known is None:
            return None
        return run.db.scalar(
            select(VendorContact).where(
                VendorContact.vendor_hid == known.hid,
                VendorContact.role == records.key(role),
                VendorContact.contact_hid == run.contact(contact).hid,
            )
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("vendor", "role", "contact")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("role", "priority"))
        if "contact" in values:
            contact = values["contact"]
            given["contact_hid"] = run.contact(contact).hid if contact is not None else None
        if record is None:
            text = values.get("vendor")
            if not text:
                raise Invalid("a contact is named for a vendor", {"vendor": "must not be blank"})
            # A vendor that is not there yet is made, to be reviewed, as for every file.
            vendor = run.vendor(text, create=True)
            assert vendor is not None  # noqa: S101 - made when it was not there
            return carrier_contacts.add_vendor_contact(run.db, run.context, vendor.hid, _new(given))
        if "vendor" in values:
            text = values["vendor"]
            vendor = run.vendor(text) if text else None
            if vendor is None or vendor.hid != record.vendor_hid:
                raise Invalid(
                    "a contact stays with its vendor",
                    {"vendor": "remove this contact and name it where it belongs"},
                )
        return carrier_contacts.update_vendor_contact(
            run.db, run.context, record.vendor_hid, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        vendors = _by_hid(db, Vendor, {one.vendor_hid for one in found})
        people = _by_hid(db, Contact, {one.contact_hid for one in found})
        named = contacts.reference_texts(db, list(people.values()))
        return [
            {
                **_kept(one),
                "vendor": items.name_or_hid(vendors[one.vendor_hid].name, one.vendor_hid),
                "role": one.role,
                "contact": named[one.contact_hid],
                "priority": one.priority,
            }
            for one in found
        ]


class CircuitContacts(Entity):
    """The contact records circuits name of their own: with no side, of the carrier's;
    with a side, a site contact of that side (P-149)."""

    name = "circuit_contacts"
    record_type = carrier_contacts.CIRCUIT_TYPE
    kept = frozenset({"priority"})
    model = CircuitContact
    listing = fields.CIRCUIT_CONTACTS
    columns = (
        HID,
        Column("circuit"),
        Column("side", limit=1),
        Column("role", limit=40),
        Column("contact", limit=254),
        Column("priority", "integer"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "circuit_hid": "circuit",
        "circuit.name": "circuit",
        "circuit.enterprise_circuit_id": "circuit",
        "contact_hid": "contact",
        "contact.name": "contact",
        "contact.email": "contact",
    }
    renamed: ClassVar[Mapping[str, str]] = {"circuit_hid": "circuit", "contact_hid": "contact"}

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a naming: by its circuit, its side, its role and its contact. A
        blank side is one of the carrier's."""
        circuit, role, contact = values.get("circuit"), values.get("role"), values.get("contact")
        if not circuit or not role or not contact:
            return None
        side = values.get("side")
        return run.db.scalar(
            select(CircuitContact).where(
                CircuitContact.circuit_hid
                == circuit_records.the_one(run.db, circuit, "circuit").hid,
                CircuitContact.side.is_(None)
                if not side
                else CircuitContact.side == records.key(side),
                CircuitContact.role == records.key(role),
                CircuitContact.contact_hid == run.contact(contact).hid,
            )
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("circuit", "side", "role", "contact")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("side", "role", "priority"))
        if "contact" in values:
            contact = values["contact"]
            given["contact_hid"] = run.contact(contact).hid if contact is not None else None
        if record is None:
            text = values.get("circuit")
            if not text:
                raise Invalid("a contact is named for a circuit", {"circuit": "must not be blank"})
            circuit = circuit_records.the_one(run.db, text, "circuit")
            return carrier_contacts.add_circuit_contact(
                run.db, run.context, circuit.hid, _new(given)
            )
        if "circuit" in values:
            text = values["circuit"]
            if (
                not text
                or circuit_records.the_one(run.db, text, "circuit").hid != record.circuit_hid
            ):
                raise Invalid(
                    "a contact stays with its circuit",
                    {"circuit": "remove this contact and name it where it belongs"},
                )
        return carrier_contacts.update_circuit_contact(
            run.db, run.context, record.circuit_hid, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        held = _by_hid(db, Circuit, {one.circuit_hid for one in found})
        called = circuit_records.reference_texts(db, list(held.values()))
        people = _by_hid(db, Contact, {one.contact_hid for one in found})
        named = contacts.reference_texts(db, list(people.values()))
        return [
            {
                **_kept(one),
                "circuit": called[one.circuit_hid],
                "side": one.side,
                "role": one.role,
                "contact": named[one.contact_hid],
                "priority": one.priority,
            }
            for one in found
        ]


class PurchaseRequests(Entity):
    """Purchase requests."""

    name = "purchase_requests"
    record_type = "purchase_request"
    kept = frozenset({"reference"})
    model = PurchaseRequest
    listing = fields.PURCHASE_REQUESTS
    columns = (
        HID,
        Column("reference", limit=100),
        Column("requested_on", "date"),
        Column("status", limit=10),
        NOTES,
        *BOOKKEEPING,
    )
    _direct = ("reference", "requested_on", "status", "notes")

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        reference = values.get("reference")
        if not reference:
            return None
        return run.db.scalar(
            select(PurchaseRequest).where(PurchaseRequest.reference_key == records.key(reference))
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("reference") or (record.reference if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, self._direct)
        if record is None:
            return purchases.create_request(run.db, run.context, _new(given))
        return purchases.update_request(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        return [
            {**_kept(one), **{name: getattr(one, name) for name in self._direct}} for one in found
        ]


def _model_name(db: Session, entry: CatalogEntry) -> str:
    """Return a model as people name it: its vendor and its PID."""
    return f"{db.get_one(Vendor, entry.vendor_hid).name} {entry.pid}"


class PurchaseLines(Entity):
    """The lines of purchase requests, as procurement has them.

    A row's part number is matched to the catalog (D-186): by `pid` where the row gives
    one, and by `part_number` where it does not, among the models of `vendor` where it
    names one. One model that answers is the line's. None, or more than one, leaves the
    line untracked, or with the model a person gave it, and says why; a file of lines
    makes no vendor and no catalog entry. A row that would give a line on which items
    have arrived another model is rejected: that is put right by hand, where what
    becomes of the items is said.
    """

    name = "purchase_lines"
    record_type = "purchase_line"
    model = PurchaseLine
    kept = frozenset({"request", "line", "quantity"})
    listing = fields.PURCHASE_LINES
    columns = (
        HID,
        Column("request", limit=100),
        Column("line", "integer"),
        Column("vendor"),
        Column("pid", limit=100),
        Column("part_number", limit=purchases.PART_NUMBER),
        Column("description", limit=LONG),
        Column("quantity", "integer"),
        Column("destination_site", limit=LONG),
        Column("expected_on", "date"),
        NOTES,
        Column("tracked", "boolean", settable=False),
        Column("received_quantity", "integer", settable=False),
        Column("pending_quantity", "integer", settable=False),
        Column("mismatched_items", "integer", settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "request_hid": "request",
        "request.reference": "request",
        "catalog.pid": "pid",
        "catalog.vendor": "vendor",
        "catalog_entry_hid": "pid",
        "destination_site_hid": "destination_site",
        "site": "destination_site",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "request_hid": "request",
        "catalog_entry_hid": "pid",
        "destination_site_hid": "destination_site",
    }

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a line by its request and its number there."""
        request, number = values.get("request"), values.get("line")
        if not request or number is None:
            return None
        found = purchases.find_request(run.db, request)
        if found is None:
            return None
        return run.db.scalar(
            select(PurchaseLine).where(
                PurchaseLine.request_hid == found.hid, PurchaseLine.line == number
            )
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        request, number = values.get("request"), values.get("line")
        if request and number is not None:
            return f"{request}{purchases.SEPARATOR}{number}"
        return str(request or "")

    @staticmethod
    def _model(run: Run, record: Any | None, values: Mapping[str, Any]) -> dict[str, Any]:
        """Return what a row's part number makes of a line's model, noting why where no
        one model answers to it."""
        pid, part, vendor = values.get("pid"), values.get("part_number"), values.get("vendor")
        if not pid and not part:
            if vendor:
                raise Invalid(
                    "a vendor goes with a part number",
                    {"pid": "a vendor goes with a pid or a part_number"},
                )
            return {}
        text, field = (str(pid), "pid") if pid else (str(part), "part_number")
        if (
            record is not None
            and record.catalog_entry_hid is not None
            and record.part_number is not None
            and records.key(record.part_number) == records.key(text)
        ):
            # The line's part number is as it was: a model a person gave it, a correction
            # among them, is left as it is, so that loading procurement's file again does
            # not undo it (the owner's answer of 2026-11-15).
            return {}
        maker = run.vendor(vendor) if vendor else None
        found = (
            []
            if vendor and maker is None
            else purchases.models_of_part(run.db, text, maker.hid if maker else None)
        )
        given: dict[str, Any] = {}
        if pid and not part and len(found) != 1 and not (record and record.part_number):
            # What the row gave is kept as the part number of a line it cannot match. A
            # line it matches keeps none: it takes the PID it is corrected from when a
            # person corrects its model (D-186), which is what a reload compares.
            given["part_number"] = records.clean(pid, "pid")
        if len(found) == 1:
            (entry,) = found
            if record is not None and record.catalog_entry_hid != entry.hid:
                arrived = purchases.received(run.db, [record.hid])[record.hid]
                if arrived:
                    raise Invalid(
                        "items have arrived on this line",
                        {
                            field: f"{arrived} items have arrived on this line, which is of "
                            f"another model: correct it by hand, where what becomes of them "
                            "is said"
                        },
                    )
            given["catalog_entry_hid"] = entry.hid
            return given
        if vendor and maker is None:
            why = f"there is no vendor {vendor}, so the part number {text} matches no model"
        elif not found:
            of = f" of {maker.name}" if maker is not None else ""
            why = f"the part number {text} matches no model{of}"
        else:
            names = ", ".join(sorted(_model_name(run.db, one) for one in found))
            why = f"the part number {text} matches {len(found)} models, {names}"
        kept = (
            run.db.get(CatalogEntry, record.catalog_entry_hid)
            if record is not None and record.catalog_entry_hid
            else None
        )
        if kept is not None:
            run.notes.append(f"{why}: the line keeps its model, {_model_name(run.db, kept)}")
        else:
            run.notes.append(f"{why}: the line is not tracked")
        return given

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        db = run.db
        given = _plain_fields(
            values, ("line", "quantity", "expected_on", "notes", "part_number", "description")
        )
        given.update(self._model(run, record, values))
        if "destination_site" in values:
            named = values["destination_site"]
            given["destination_site_hid"] = (
                run.place(named, "destination_site", geography.SITE).hid
                if named is not None
                else None
            )
        if record is None:
            if not values.get("request"):
                raise Invalid("a line is of a request", {"request": "must not be blank"})
            request = purchases.the_request(db, values["request"], "request")
            return purchases.add_line(db, run.context, request.hid, _new(given))
        if values.get("request"):
            given["request_hid"] = purchases.the_request(db, values["request"], "request").hid
        return purchases.update_line(db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        requests = _by_hid(db, PurchaseRequest, {line.request_hid for line in found})
        entries = _by_hid(db, CatalogEntry, {line.catalog_entry_hid for line in found})
        vendors = _by_hid(db, Vendor, {entry.vendor_hid for entry in entries.values()})
        atlas = geography.Atlas(db)
        atlas.read_sites(line.destination_site_hid for line in found)
        arrived = purchases.received(db, [line.hid for line in found])
        astray = fields.mismatched_items(db, [line.hid for line in found])
        rows = []
        for line in found:
            entry = entries.get(line.catalog_entry_hid or "")
            rows.append(
                {
                    **_kept(line),
                    "request": requests[line.request_hid].reference,
                    "line": line.line,
                    "vendor": vendors[entry.vendor_hid].name if entry is not None else None,
                    "pid": entry.pid if entry is not None else None,
                    "part_number": line.part_number,
                    "description": line.description,
                    "quantity": line.quantity,
                    "destination_site": atlas.site_path(line.destination_site_hid) or None,
                    "expected_on": line.expected_on,
                    "notes": line.notes,
                    "tracked": purchases.tracked(line),
                    "received_quantity": arrived[line.hid],
                    "pending_quantity": purchases.pending(line, arrived[line.hid]),
                    "mismatched_items": astray[line.hid],
                }
            )
        return rows


class CapacityLines(Entity):
    """Capacity lines."""

    name = "capacity_lines"
    record_type = "capacity_line"
    model = CapacityLine
    kept = frozenset({"category", "side"})
    listing = fields.CAPACITY_LINES
    columns = (
        HID,
        Column("side", limit=10),
        Column("category", limit=40),
        Column("name"),
        Column("effect", limit=10),
        Column("quantity", "number"),
        Column("units_each", "number"),
        Column("factor", "number"),
        Column("share", "number"),
        # The staff lines a line that multiplies works on, by name, joined with `;`.
        Column(capacity.APPLIES_TO, "list"),
        Column("annual_cost", "money"),
        Column("vendor"),
        Column("region", limit=LONG),
        Column("site", limit=LONG),
        Column("starts_on", "date"),
        Column("ends_on", "date"),
        NOTES,
        STATUS,
        Column("units", "number", settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "vendor_hid": "vendor",
        "region_hid": "region",
        "site_hid": "site",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "vendor_hid": "vendor",
        "region_hid": "region",
        "site_hid": "site",
    }
    _direct = (
        "side",
        "category",
        "name",
        "effect",
        "quantity",
        "units_each",
        "factor",
        "share",
        "annual_cost",
        "starts_on",
        "ends_on",
        "notes",
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a line by its side and its name."""
        side, name = values.get("side"), values.get("name")
        if not side or not name:
            return None
        return capacity.find_line(run.db, side, name)

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("side", "name")]
        return " ".join(str(part) for part in named if part)

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work a line that multiplies after the lines of the same file it may apply to."""

        def multiplies(row: Mapping[str, Any]) -> bool:
            effect = row.get("effect")
            return bool(row.get(capacity.APPLIES_TO)) or (
                isinstance(effect, str) and records.key(effect) == capacity.MULTIPLY
            )

        return sorted(
            range(1, len(rows) + 1), key=lambda number: (multiplies(rows[number - 1]), number)
        )

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        if "vendor" in values:
            named = values["vendor"]
            vendor = run.vendor(named) if named is not None else None
            if named is not None and vendor is None:
                raise Invalid("there is no such vendor", {"vendor": f"there is no vendor {named}"})
            given["vendor_hid"] = vendor.hid if vendor is not None else None
        for name, level in (("region", geography.REGION), ("site", geography.SITE)):
            if name in values:
                named = values[name]
                given[f"{name}_hid"] = (
                    run.place(named, name, level).hid if named is not None else None
                )
        if capacity.APPLIES_TO in values:
            targets = []
            for named in values[capacity.APPLIES_TO] or []:
                target = capacity.find_line(run.db, capacity.SUPPLY, named)
                if target is None:
                    raise Invalid(
                        "there is no such line",
                        {capacity.APPLIES_TO: f"there is no supply line {named}"},
                    )
                targets.append(target.hid)
            given[capacity.APPLIES_TO] = targets
        if record is None:
            return capacity.create_line(run.db, run.context, _new(given))
        return capacity.update_line(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        vendors = _by_hid(db, Vendor, {line.vendor_hid for line in found})
        atlas = geography.Atlas(db)
        atlas.read_sites(line.site_hid for line in found)
        targets = capacity.targets_of(db, [line.hid for line in found if capacity.multiplies(line)])
        named = _by_hid(db, CapacityLine, {hid for hids in targets.values() for hid in hids})
        return [
            {
                **_kept(line),
                **{name: getattr(line, name) for name in self._direct},
                capacity.APPLIES_TO: sorted(
                    (named[hid].name for hid in targets.get(line.hid, [])), key=records.key
                ),
                "vendor": vendors[line.vendor_hid].name if line.vendor_hid else None,
                "region": _region_named(atlas, line.region_hid),
                "site": atlas.site_path(line.site_hid) or None,
                "record_status": line.record_status,
                "units": None if capacity.multiplies(line) else capacity.units(line),
            }
            for line in found
        ]


class Networks(Entity):
    """Networks."""

    name = "networks"
    record_type = "network"
    model = Network
    listing = fields.NETWORKS
    columns = (HID, Column("label", limit=100), Column("kind", limit=10), *BOOKKEEPING)

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        label = values.get("label")
        if not label:
            return None
        return run.db.scalar(select(Network).where(Network.label_key == records.key(label)))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("label") or (record.label if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("label", "kind"))
        if record is None:
            return addresses.create_network(run.db, run.context, _new(given))
        return addresses.update_network(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        return [
            {**_kept(network), "label": network.label, "kind": network.kind} for network in found
        ]


class DeviceGroups(Reported):
    """Device groups."""

    name = "device_groups"
    record_type = "device_group"
    kept = frozenset({"type"})
    model = DeviceGroup
    holder = "group_hid"
    listing = fields.DEVICE_GROUPS
    columns = (
        HID,
        Column("name"),
        Column("type", limit=20),
        Column("hostname", limit=255),
        Column("fqdn", limit=255),
        Column("parent"),
        Column("owner"),
        OPERATOR,
        Column("location", limit=LONG),
        Column("planned_location", limit=LONG),
        Column("managed_as", limit=20),
        Column("expected_members", "integer"),
        *OBSERVATION,
        *MEMBERS_SEEN,
        # What a tool reports of a group (P-333). An export writes the master that is seen
        # on the row of the member, since the groups are loaded before their members.
        Column("observed_master", listed=False),
        Column("master_observed_at", "timestamp", listed=False),
        EXTERNAL_ID,
        OWN_STATE,
        *MANAGEMENT,
        STATUS,
        TAGS,
        Column("serial_number", settable=False),
        Column("members", "integer", settable=False),
        Column("health", limit=12, settable=False),
        # What it is to be looked at for (P-350).
        Column("review", "list", settable=False),
        *BOOKKEEPING,
    )
    by_the_clock = frozenset({"observed_at", observed.MEMBERS_AT, "master_observed_at"})
    restated = frozenset({"mgmt_address"})
    _direct = (
        "name",
        "type",
        "hostname",
        "fqdn",
        "managed_as",
        "expected_members",
        "observed_status",
        "observed_at",
        observed.MEMBERS,
        observed.MEMBERS_AT,
        "tags",
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "owner.label": "owner",
        "owner_hid": "owner",
        "location_hid": "location",
        "location.name": "location",
        "planned_location_hid": "planned_location",
        "operator_hid": "operator",
        "operator.label": "operator",
        "parent.name": "parent",
        "parent_group_hid": "parent",
        **MGMT_SPELLINGS,
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "owner_hid": "owner",
        "operator_hid": "operator",
        "location_hid": "location",
        "planned_location_hid": "planned_location",
        "parent_group_hid": "parent",
        "observed_master_hid": "observed_master",
        "address": "mgmt_address",
        "network_hid": "mgmt_network",
    }

    def _find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a group by its name; and only where no group has it, and in a file
        that a system reports, to the one stack or cluster, not retired, that has its host
        name (P-333). In any other file a row with a new name is a new group."""
        name, hostname = values.get("name"), values.get("hostname")
        found = groups.find_group(run.db, name) if name else None
        if found is not None or not hostname or run.system_hid is None:
            return found
        named = groups.named_by_hostname(run.db, hostname)
        if len(named) > 1:
            raise Invalid(
                f"more than one stack or cluster has the host name {hostname}",
                {"hostname": "more than one answers to this; give the HID of the one meant"},
            )
        return named[0] if named else None

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work a group before the groups of the same file that are within it."""
        named = {
            records.key(row["name"]): number
            for number, row in enumerate(rows, start=1)
            if isinstance(row.get("name"), str)
        }

        def level(number: int, seen: frozenset[int] = frozenset()) -> int:
            parent = rows[number - 1].get("parent")
            above = named.get(records.key(parent)) if isinstance(parent, str) else None
            if above is None or above in seen or above == number:
                return 0
            return level(above, seen | {number}) + 1

        return sorted(range(1, len(rows) + 1), key=lambda number: (level(number), number))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        if record is not None:
            return values.get("name") or record.name
        # What a tool reports may give no more than what it knows the group by (P-334).
        return values.get("name") or values.get("hostname") or values.get("external_id") or ""

    @staticmethod
    def _master_seen(run: Run, record: Any | None, values: Mapping[str, Any]) -> dict[str, Any]:
        """Return the master a row says is seen, as the rules take it. One that is no
        current member of the stack is left out, with its moment and a note on the row:
        what a tool sees may be a swap that nobody recorded (P-350)."""
        given = _plain_fields(values, ("master_observed_at",))
        if "observed_master" not in values:
            if given.get("master_observed_at") is not None and (
                record is None or record.observed_master_hid is None
            ):
                raise Invalid(
                    "no master is observed at that moment",
                    {"master_observed_at": "give observed_master with it"},
                )
            return given
        named = values["observed_master"]
        type_ = record.type if record is not None else records.key(values.get("type") or "")
        if named is None or type_ != "stack":
            # Cleared; or refused by the rule that only a stack has a master.
            return {**given, "observed_master_hid": named}
        members = groups.members_known_as(run.db, record.hid, named) if record is not None else []
        if len(members) > 1:
            raise Invalid(
                f"more than one member answers to {named}",
                {"observed_master": f"more than one member answers to {named}; give the HID"},
            )
        if members:
            return {**given, "observed_master_hid": members[0].hid}
        run.notes.append(
            f"{named} is seen as its master, and is no current member of it: the master on "
            "record is left as it is"
        )
        return {}

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {
            **_plain_fields(values, self._direct),
            **self._master_seen(run, record, values),
            **_status(values, record),
        }
        if "parent" in values:
            parent = values["parent"]
            given["parent_group_hid"] = (
                run.group(parent, "parent").hid if parent is not None else None
            )
        if "owner" in values:
            owner = values["owner"]
            given["owner_hid"] = run.owner(owner).hid if owner is not None else None
        if "operator" in values:
            named = values["operator"]
            given["operator_hid"] = run.operator(named).hid if named is not None else None
        if "location" in values:
            place = values["location"]
            given["location_hid"] = (
                run.place(place, "location", geography.LOCATION).hid if place is not None else None
            )
        if "planned_location" in values:
            place = values["planned_location"]
            given["planned_location_hid"] = (
                run.place(place, "planned_location", geography.LOCATION).hid
                if place is not None
                else None
            )
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        if record is None:
            record = groups.create_group(run.db, run.context, _new(given))
        else:
            groups.update_group(
                run.db,
                run.context,
                record.hid,
                record.row_version,
                self._newest(run, record, given),
                reported=run.system_hid is not None,
            )
        _management(run, "group_hid", record.hid, values)
        self._registered(run, record, values)
        return record

    @staticmethod
    def _newest(run: Run, record: Any, given: dict[str, Any]) -> dict[str, Any]:
        """As for any record. The members that were seen are in a table of their own: a list
        that says them again is no news, and leaves the moment alone (P-350)."""
        seen = given.get(observed.MEMBERS)
        if run.system_hid is not None and seen and observed.says_again(run.db, record, seen):
            given = {name: value for name, value in given.items() if name != observed.MEMBERS}
        return Reported._newest(run, record, given)

    def read_for(self, run: Run, found: list[Any]) -> list[dict[str, Any]]:
        # As a row is compared: what a row sets, and none of what is worked out (P-324).
        return self._with_registrations(run, found, self.read(run.db, found, compared=True))

    def read(
        self, db: Session, found: list[Any], own: bool = True, compared: bool = False
    ) -> list[dict[str, Any]]:
        """Return groups as rows of a file. With `compared`, as a row of a file is compared
        with them, the cells that no row sets are left out."""
        hids = [group.hid for group in found]
        its_owners = _by_hid(db, Owner, {group.owner_hid for group in found})
        parents = _by_hid(db, DeviceGroup, {group.parent_group_hid for group in found})
        labels = tags.labels_of(db, self.record_type, hids)
        primaries = _primaries(db, "group_hid", hids)
        seen = groups.observed_masters(db, found)
        seen_as = items.reference_texts(db, list(seen.values()))
        members_seen = observed.seen_members(db, found)
        atlas = geography.Atlas(db)
        atlas.read_locations(
            {group.location_hid for group in found}
            | {group.planned_location_hid for group in found}
        )
        marks = _by_hid(db, Operator, {group.operator_hid for group in found})
        called = {hid: items.name_or_hid(mark.label, hid) for hid, mark in marks.items()}
        worked_out = {} if compared else self._worked_out(db, found, seen)
        rows = []
        for group in found:
            rows.append(
                {
                    **_kept(group),
                    "name": group.name,
                    "type": group.type,
                    "hostname": group.hostname,
                    "fqdn": group.fqdn,
                    "parent": items.name_or_hid(
                        parents[group.parent_group_hid].name, group.parent_group_hid
                    )
                    if group.parent_group_hid
                    else None,
                    "owner": items.name_or_hid(its_owners[group.owner_hid].label, group.owner_hid)
                    if group.owner_hid
                    else None,
                    "operator": called[group.operator_hid] if group.operator_hid else None,
                    "location": atlas.location_path(group.location_hid) or None,
                    "planned_location": atlas.location_path(group.planned_location_hid) or None,
                    "managed_as": group.managed_as,
                    "expected_members": group.expected_members,
                    "observed_status": group.observed_status,
                    "observed_at": group.observed_at,
                    observed.MEMBERS: members_seen[group.hid],
                    observed.MEMBERS_AT: group.members_observed_at,
                    "observed_master": seen_as.get(group.observed_master_hid or ""),
                    "master_observed_at": group.master_observed_at,
                    # Known only to the system a file is read from: see `read_for`.
                    "external_id": None,
                    OWN_STATE.name: None,
                    **primaries.get(group.hid, NO_MGMT),
                    "record_status": group.record_status,
                    "tags": labels[group.hid],
                    **worked_out.get(group.hid, {}),
                }
            )
        return rows

    @staticmethod
    def _worked_out(
        db: Session, found: list[Any], seen: Mapping[str, Item]
    ) -> dict[str, dict[str, Any]]:
        """Return the cells of each group that no row sets, from its members and from what
        knows it. `seen` is the master that each is seen to have."""
        hids = [group.hid for group in found]
        counts = groups.member_counts(db, hids)
        masters = groups.masters(db, [group.hid for group in found if group.type == "stack"])
        healths = groups.health_of(db, found)
        registered = systems.of_holders(db, "group_hid", hids)
        marks_of = groups.reviews(found, registered, observed.members_differ(db, found))
        cells = {}
        for hid in hids:
            master = seen.get(hid) or masters.get(hid)
            its_health = healths[hid]
            cells[hid] = {
                "serial_number": master.serial_number if master is not None else None,
                "members": counts[hid],
                "health": its_health.value if its_health is not None else None,
                "review": [mark.reason for mark in marks_of[hid]],
            }
        return cells


JOINING = (
    Column("drop_identity", "boolean", listed=False),
    Column("disposition", limit=12, listed=False),
    Column("expected_online", "boolean", listed=False),
)


def _taken_on(db: Session, item: Item, joining: Mapping[str, Any]) -> list[str]:
    """Say what a member that joins gives up and is given, for the preview of its row.

    The rules that check it are those of the request that adds a member (P-217); this
    only tells a person what the row would do to the item.
    """
    said: list[str] = []
    if joining.get("drop_identity"):
        gone = [
            f"its {what} {value} is cleared"
            for what, value in (("host name", item.hostname), ("FQDN", item.fqdn))
            if value
        ]
        gone += [
            f"its address {address.address} is removed"
            for address in addresses.of_holders(db, "item_hid", [item.hid])[item.hid]
        ]
        if item.location_hid:
            where = geography.Atlas(db).location_path(item.location_hid) or item.location_hid
            gone.append(f"its own location {where} is cleared")
        said.append(
            "takes the stack's name and place: " + ("; ".join(gone) if gone else "nothing to clear")
        )
    standing = [
        f"{name} {_said(joining[name])}"
        for name in groups.STANDING
        if joining.get(name) is not None
    ]
    if standing:
        said.append("is given " + " and ".join(standing))
    return said


def _said(value: Any) -> str:
    return ("true" if value else "false") if isinstance(value, bool) else str(value)


class DeviceGroupMembers(Entity):
    """The memberships of device groups, the ones that have ended among them."""

    name = "device_group_members"
    record_type = "device_group_member"
    model = DeviceGroupMember
    kept = frozenset({"role", "observed_master", "made_of", "joined_on"})
    listing = fields.DEVICE_GROUP_MEMBERS
    columns = (
        HID,
        Column("group"),
        Column("item"),
        Column("role", limit=20),
        Column("position", "integer"),
        Column("joined_on", "date"),
        Column("left_on", "date"),
        # Which member of a stack is seen to be master, and when it was seen. It is
        # kept on the stack, and travels on the row of the member.
        Column("observed_master", "boolean"),
        Column("master_observed_at", "timestamp"),
        # Whether the stack was made of this member (P-349): kept on the stack too, whose
        # own file is loaded before the items are there.
        Column("made_of", "boolean"),
        # What a member that joins is given with the membership (P-217). They are not
        # kept on it, so an export writes them only when asked for by name, and blank.
        *JOINING,
        *BOOKKEEPING,
    )
    by_the_clock = frozenset({"master_observed_at"})
    aliases: ClassVar[Mapping[str, str]] = {
        "group.name": "group",
        "group_hid": "group",
        "item.name": "item",
        "item_hid": "item",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "group_hid": "group",
        "item_hid": "item",
        "members": "",
        "observed_master_hid": "observed_master",
        "made_of_item_hid": "made_of",
    }
    _direct = ("role", "position", "joined_on", "left_on")

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a membership: by its group, its item and the day it joined.

        With no `joined_on` it is the current membership of that item in that group.
        """
        group, item = values.get("group"), values.get("item")
        if not group or not item:
            return None
        query = select(DeviceGroupMember).where(
            DeviceGroupMember.group_hid == run.group(group).hid,
            DeviceGroupMember.item_hid == run.item(item, "item").hid,
        )
        joined = values.get("joined_on")
        if joined is not None:
            query = query.where(DeviceGroupMember.joined_on == joined)
        else:
            query = query.where(DeviceGroupMember.left_on.is_(None))
        found = list(run.db.scalars(query.limit(2)))
        if len(found) > 1:
            raise Invalid(
                "more than one membership answers to this row",
                {"joined_on": "the item joined this group twice that day; give the HID"},
            )
        return found[0] if found else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return " ".join(str(values[name]) for name in ("group", "item") if values.get(name))

    def order(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[int]:
        """Work the rows that end a membership first, then those that give a position, and
        those that give none last, each in the order of the file: a member of a stack
        given no position takes the lowest that no other row holds (P-219)."""

        def rank(values: Mapping[str, Any]) -> int:
            if values.get("left_on") is not None:
                return 0
            return 1 if values.get("position") is not None else 2

        return sorted(range(1, len(rows) + 1), key=lambda number: (rank(rows[number - 1]), number))

    # --- an apply in batches (D-185) ---

    def together(self, run: Run, rows: Sequence[Mapping[str, Any]]) -> list[Any]:
        """Keep the members of one group in one batch: they are checked together (D-91)."""
        found: list[Any] = []
        for row in rows:
            membership = run.db.get(DeviceGroupMember, row["hid"]) if row.get("hid") else None
            if membership is not None:
                found.append(membership.group_hid)
            elif isinstance(row.get("group"), str):
                try:
                    found.append(run.group(row["group"]).hid)
                except DomainError:
                    # A group that is not there yet: rows that name it alike stay together.
                    found.append(records.key(row["group"]))
            else:
                found.append(None)
        return found

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        db, context = run.db, run.context
        given = _plain_fields(values, self._direct)
        joining = _new(_plain_fields(values, tuple(column.name for column in JOINING)))
        if record is None:
            for name in ("group", "item"):
                if not values.get(name):
                    raise Invalid(
                        "a membership is of an item in a group", {name: "must not be blank"}
                    )
            group = run.group(values["group"])
            item = run.item(values["item"], "item")
            self._marks(run, group, given, values)
            if values.get("left_on") is None:
                run.notes.extend(_taken_on(db, item, joining))
            made = groups.add_members(
                db,
                context,
                group.hid,
                [{"item_hid": item.hid, **_new(given), **joining}],
                indexed=False,
            )[0]
            self._seen_as_master(run, made, values)
            self._made_of(run, made, values)
            return made
        if joining.get("drop_identity") or set(joining) - {"drop_identity"}:
            # What a member takes on is taken on as it joins, once (P-217).
            run.notes.append(
                "a membership that is there already: drop_identity, disposition and "
                "expected_online are for a member that joins, and are passed over"
            )
        for name, model in (("group", DeviceGroup), ("item", Item)):
            if name not in values:
                continue
            # A cleared cell names none, which is not the membership's own either (P-381).
            text, named = values[name], None
            if text is not None:
                named = run.group(text) if model is DeviceGroup else run.item(text, name)
            if named is None or named.hid != getattr(record, f"{name}_hid"):
                raise Invalid(
                    "a membership stays with its group and its item",
                    {name: "end this membership and add the other"},
                )
        self._marks(run, groups.get_group(db, record.group_hid), given, values)
        moving = (
            given.get("position") is not None
            and given["position"] != record.position
            and record.left_on is None
        )
        changed = groups.update_member(
            db, context, record.group_hid, record.hid, record.row_version, given, held_later=moving
        )
        if moving:
            run.moves(record.group_hid, record.hid)
        self._seen_as_master(run, changed, values)
        self._made_of(run, changed, values)
        return changed

    def finish(self, run: Run) -> dict[int, list[dict[str, str]]]:
        """Return the rows that moved a member of a stack to a position that another
        current member still holds once every row is in (P-219)."""
        wrong: dict[int, list[dict[str, str]]] = {}
        for (group_hid, member_hid), row in run.moved.items():
            group = groups.get_group(run.db, group_hid)
            other = groups.doubled(run.db, group_hid, member_hid) if group.type == "stack" else None
            if other is not None:
                name = items.shown_name(run.db.get_one(Item, other.item_hid))
                held = f"another current member holds position {other.position}: {name}"
                wrong[row] = [{"field": "position", "message": held}]
        return wrong

    @staticmethod
    def _marks(run: Run, group: Any, given: Mapping[str, Any], values: Mapping[str, Any]) -> None:
        """Refuse a second row of the file that names a master of the same stack."""
        if group.type != "stack" or values.get("left_on") is not None:
            return
        role = given.get("role")
        if isinstance(role, str) and records.key(role) == groups.MASTER:
            run.names_master(group.hid, "intended", "role")
        if values.get("observed_master"):
            run.names_master(group.hid, "observed", "observed_master")

    @staticmethod
    def _seen_as_master(run: Run, member: Any, values: Mapping[str, Any]) -> None:
        """Record on the stack that this member is seen to be its master, or no longer is."""
        if "observed_master" not in values and "master_observed_at" not in values:
            return
        group = groups.get_group(run.db, member.group_hid)
        seen = values.get("observed_master", group.observed_master_hid == member.item_hid)
        # A member that has left is not seen as master, whatever its row still says.
        seen = bool(seen) and member.left_on is None
        fields: dict[str, Any]
        if seen:
            # The moment of the master that stays seen is not cleared by itself (P-385 (1)).
            cleared = "master_observed_at" in values and values["master_observed_at"] is None
            if cleared and group.observed_master_hid == member.item_hid:
                said = "give observed_master false, and the moment goes with it"
                raise Invalid("a moment is not cleared by itself", {"master_observed_at": said})
            fields = {"observed_master_hid": member.item_hid}
            if values.get("master_observed_at") is not None:
                fields["master_observed_at"] = values["master_observed_at"]
        elif values.get("master_observed_at") is not None and member.left_on is None:
            raise Invalid(
                "no master is observed at that moment",
                {"master_observed_at": "give observed_master with it"},
            )
        elif group.observed_master_hid != member.item_hid:
            return
        else:
            fields = {"observed_master_hid": None}
        groups.update_group(run.db, run.context, group.hid, group.row_version, fields)

    @staticmethod
    def _made_of(run: Run, member: Any, values: Mapping[str, Any]) -> None:
        """Record on the stack whether it was made of this member (P-349)."""
        if values.get("made_of") is None:
            return
        group = groups.get_group(run.db, member.group_hid)
        item = run.db.get_one(Item, member.item_hid)
        groups.say_made_of(run.db, run.context, group, item, values["made_of"])

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        its_groups = _by_hid(db, DeviceGroup, {member.group_hid for member in found})
        its_items = _by_hid(db, Item, {member.item_hid for member in found})
        named = items.reference_texts(db, list(its_items.values()))
        rows = []
        for member in found:
            group = its_groups[member.group_hid]
            seen = member.left_on is None and group.observed_master_hid == member.item_hid
            rows.append(
                {
                    **_kept(member),
                    "group": items.name_or_hid(group.name, member.group_hid),
                    "item": named[member.item_hid],
                    **{name: getattr(member, name) for name in self._direct},
                    "observed_master": seen,
                    "master_observed_at": group.master_observed_at if seen else None,
                    "made_of": group.made_of_item_hid == member.item_hid,
                    **dict.fromkeys(column.name for column in JOINING),
                }
            )
        return rows


class Addresses(Entity):
    """The addresses of items and of device groups."""

    name = "addresses"
    record_type = "address"
    kept = frozenset({"address"})
    model = Address
    listing = fields.ADDRESSES
    columns = (
        HID,
        Column("item"),
        Column("group"),
        Column("address", limit=45),
        Column("network", limit=100),
        Column("role", limit=12),
        Column("is_primary", "boolean"),
        Column("family", "integer", settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "item.name": "item",
        "item_hid": "item",
        "group.name": "group",
        "group_hid": "group",
        "network.label": "network",
        "network_hid": "network",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "item_hid": "item",
        "group_hid": "group",
        "network_hid": "network",
    }

    @staticmethod
    def _holder(run: Run, values: Mapping[str, Any]) -> dict[str, str | None]:
        item, group = values.get("item"), values.get("group")
        return {
            "item_hid": run.item(item, "item").hid if item else None,
            "group_hid": run.group(group).hid if group else None,
        }

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to an address: by whose it is, the address and its network."""
        try:
            address = addresses.canonical(values.get("address"))
        except ValueError:
            return None
        holder = self._holder(run, values)
        if sum(1 for hid in holder.values() if hid) != 1:
            return None
        network = values.get("network")
        found = list(
            run.db.scalars(
                select(Address)
                .where(
                    Address.item_hid == holder["item_hid"]
                    if holder["item_hid"]
                    else Address.group_hid == holder["group_hid"],
                    Address.address == address,
                    Address.network_hid == run.network(network).hid
                    if network
                    else Address.network_hid.is_(None),
                )
                .limit(2)
            )
        )
        if len(found) > 1:
            raise Invalid(
                "more than one address answers to this row",
                {"address": "this record has the address twice under this network; give the HID"},
            )
        return found[0] if found else None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("item", "group", "address", "network")]
        return " ".join(str(part) for part in named if part) or (
            record.address if record is not None else ""
        )

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("address", "role", "is_primary"))
        if "network" in values:
            network = values["network"]
            given["network_hid"] = run.network(network).hid if network is not None else None
        if record is None:
            given.update(self._holder(run, values))
            return addresses.create_address(run.db, run.context, _new(given))
        if "item" in values or "group" in values:
            given.update(self._holder(run, values))
        return addresses.update_address(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        its_items = _by_hid(db, Item, {address.item_hid for address in found})
        its_groups = _by_hid(db, DeviceGroup, {address.group_hid for address in found})
        networks = _by_hid(db, Network, {address.network_hid for address in found})
        named = items.reference_texts(db, list(its_items.values()))
        return [
            {
                **_kept(address),
                "item": named[address.item_hid] if address.item_hid else None,
                "group": items.name_or_hid(its_groups[address.group_hid].name, address.group_hid)
                if address.group_hid
                else None,
                "address": address.address,
                "network": items.name_or_hid(
                    networks[address.network_hid].label, address.network_hid
                )
                if address.network_hid
                else None,
                "role": address.role,
                "is_primary": address.is_primary,
                "family": addresses.family(address.address),
            }
            for address in found
        ]


# --- circuits, their parts and circuit groups (P-153) --------------------------------

CIRCUIT = Column("circuit", limit=LONG)
MBPS = ("port_mbps", "down_mbps", "up_mbps")


def _circuit_named(run: Run, values: Mapping[str, Any]) -> Circuit:
    """Return the circuit a row of a part names: by its HID, its enterprise circuit ID
    or a name that one circuit alone has."""
    named = values.get("circuit")
    if not named:
        raise Invalid("a part of a circuit names its circuit", {"circuit": "must not be blank"})
    return circuit_records.the_one(run.db, named, "circuit")


def _circuits_called(db: Session, hids: set[str]) -> dict[str, str]:
    """Return how a file names each of the circuits a part names."""
    found = list(_by_hid(db, Circuit, set(hids)).values())
    return circuit_records.reference_texts(db, found)


class CircuitGroups(Entity):
    """Circuit groups."""

    name = "circuit_groups"
    record_type = circuit_groups.RECORD_TYPE
    kept = frozenset({"name", "kind"})
    model = CircuitGroup
    listing = fields.CIRCUIT_GROUPS
    columns = (
        HID,
        Column("name"),
        # A network, which a circuit's Z side may name, or a collection (P-319, P-320).
        Column("kind", limit=20),
        Column("carrier"),
        Column("description", limit=LONG),
        Column("owner"),
        NOTES,
        STATUS,
        TAGS,
        Column("circuits", "integer", settable=False),
        Column("monthly_cost", "money", settable=False),
        Column("annual_cost", "money", settable=False),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "owner_hid": "owner",
        "owner.label": "owner",
        "carrier_hid": "carrier",
        "carrier.name": "carrier",
    }
    renamed: ClassVar[Mapping[str, str]] = {"owner_hid": "owner", "carrier_hid": "carrier"}
    _direct = ("name", "kind", "description", "notes", "tags")

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        name = values.get("name")
        if not name:
            return None
        return run.db.scalar(select(CircuitGroup).where(CircuitGroup.name_key == records.key(name)))

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        return values.get("name") or (record.name if record is not None else "")

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        if "carrier" in values:
            named = values["carrier"]
            # Named as a circuit's carrier is: one that is no vendor yet is made one, to be
            # reviewed (P-14, P-320).
            carrier = run.vendor(named, create=True, field="carrier") if named is not None else None
            given["carrier_hid"] = carrier.hid if carrier is not None else None
        if "owner" in values:
            owner = values["owner"]
            given["owner_hid"] = run.owner(owner).hid if owner is not None else None
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        if record is None:
            return circuit_groups.create_group(run.db, run.context, _new(given))
        return circuit_groups.update_group(
            run.db, run.context, record.hid, record.row_version, given
        )

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        hids = [group.hid for group in found]
        its_owners = _by_hid(db, Owner, {group.owner_hid for group in found})
        carriers = _by_hid(db, Vendor, {group.carrier_hid for group in found})
        labels = tags.labels_of(db, self.record_type, hids)
        summed = worked_out(
            db, fields.CIRCUIT_GROUPS, hids, ("circuits", "monthly_cost", "annual_cost")
        )
        return [
            {
                **_kept(group),
                "name": group.name,
                "kind": group.kind,
                "carrier": items.name_or_hid(carriers[group.carrier_hid].name, group.carrier_hid)
                if group.carrier_hid
                else None,
                "description": group.description,
                "owner": items.name_or_hid(its_owners[group.owner_hid].label, group.owner_hid)
                if group.owner_hid
                else None,
                "notes": group.notes,
                "record_status": group.record_status,
                "tags": labels[group.hid],
                **summed[group.hid],
            }
            for group in found
        ]


class Circuits(Entity):
    """Circuits."""

    name = "circuits"
    record_type = circuit_records.RECORD_TYPE
    kept = frozenset({"cost_side"})
    model = Circuit
    listing = fields.CIRCUITS
    columns = (
        HID,
        Column("name"),
        Column("enterprise_circuit_id", limit=100),
        Column("description", limit=LONG),
        Column("circuit_type", limit=40),
        *(Column(name, "number") for name in MBPS),
        Column("a_location", limit=LONG),
        Column("a_note"),
        Column("z_location", limit=LONG),
        # The carrier network the Z side reaches, a circuit group, by its name (P-320).
        Column("z_group"),
        Column("z_note"),
        Column("cost_side", limit=1),
        Column("carrier"),
        Column("carrier_circuit_id", limit=100),
        Column("billing_account", limit=100),
        Column("billing_contract"),
        *(Column(name, "date") for name in circuit_records.A_DATES),
        # A blank date of the Z side is the A side's: an export writes the one in force,
        # with its source where sources are asked for (P-320).
        *(Column(name, "date", inherits=True) for name in circuit_records.Z_DATES),
        Column("production", "boolean"),
        Column("support_weight", "number", inherits=True),
        Column("owner"),
        # The groups it is in, by name, joined with `;`: the whole list, as tags are.
        Column("groups", "list"),
        NOTES,
        STATUS,
        TAGS,
        Column("speed", limit=40, settable=False),
        Column("monthly_cost", "money", settable=False),
        Column("annual_cost", "money", settable=False),
        Column("a_site", limit=LONG, settable=False),
        Column("z_site", limit=LONG, settable=False),
        Column("cost_site", limit=LONG, settable=False),
        Column("owner_exception", "boolean", settable=False),
        Column("owner_exception_reason", limit=LONG, settable=False),
        Column("in_service", "boolean", settable=False),
        Column("support_weight_source", limit=20, settable=False),
        *(Column(f"{name}_source", limit=20, settable=False) for name in circuit_records.Z_DATES),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        **{f"effective.{name}": name for name in circuit_records.Z_DATES},
        "z_group_hid": "z_group",
        "z_group.name": "z_group",
        "carrier_hid": "carrier",
        "carrier.name": "carrier",
        "owner_hid": "owner",
        "owner.label": "owner",
        "a_location_hid": "a_location",
        "a_location.name": "a_location",
        "z_location_hid": "z_location",
        "z_location.name": "z_location",
        "groups.name": "groups",
        "cost_site_hid": "cost_site",
        "effective.support_weight": "support_weight",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "carrier_hid": "carrier",
        "owner_hid": "owner",
        "a_location_hid": "a_location",
        "z_location_hid": "z_location",
        "z_group_hid": "z_group",
        # What putting it into a group refuses is said of the row's groups.
        "circuit_hids": "groups",
    }
    _direct = (
        "name",
        "enterprise_circuit_id",
        "description",
        "circuit_type",
        *MBPS,
        "a_note",
        "z_note",
        "cost_side",
        "carrier_circuit_id",
        "billing_account",
        "billing_contract",
        *circuit_records.DATES,
        "production",
        "support_weight",
        "notes",
        "tags",
    )

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a circuit: by its enterprise circuit ID; then by its primary
        carrier and the ID that carrier gives it, the two columns being the primary
        carrier's; then by a name that one circuit alone has among those that are not
        retired. The first of them that the row gives decides."""
        db = run.db
        ecid = values.get("enterprise_circuit_id")
        if ecid:
            return circuit_records.by_enterprise_id(db, ecid)
        carrier, given = values.get("carrier"), values.get("carrier_circuit_id")
        if carrier and given:
            vendor = run.vendor(carrier)
            if vendor is None:
                return None
            # The columns are the circuit's own: an ID that a carrier, the primary one
            # among them, gives a segment of it is no match (P-347), and the row, a new
            # circuit, is refused for the ID another circuit has.
            own = (vendor.hid, records.key(given))
            found = [
                one
                for one in circuit_records.by_carrier_circuit_id(db, vendor.hid, given)
                if (one.carrier_hid, one.carrier_circuit_id_key) == own
            ]
            if len(found) > 1:
                raise Invalid(
                    f"more than one circuit has the ID {given} of {vendor.name}",
                    {"carrier_circuit_id": "more than one circuit answers; give the HID"},
                )
            return found[0] if found else None
        name = values.get("name")
        if name:
            found = circuit_records.by_name(db, name)
            if len(found) > 1:
                raise Invalid(
                    f"more than one circuit is called {name}",
                    {"name": "more than one circuit has this name; give the HID"},
                )
            return found[0] if found else None
        return None

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = values.get("enterprise_circuit_id") or values.get("name")
        if named:
            return named
        if record is None:
            return ""
        return circuit_records.label(record)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        db = run.db
        given = {**_plain_fields(values, self._direct), **_status(values, record)}
        for side in circuit_records.SIDES:
            column = f"{side}_location"
            if column in values:
                named = values[column]
                given[f"{side}_location_hid"] = (
                    run.place(named, column, geography.LOCATION).hid if named is not None else None
                )
        if "z_group" in values:
            named = values["z_group"]
            given["z_group_hid"] = (
                circuit_groups.the_one(db, named, "z_group").hid if named is not None else None
            )
        if "carrier" in values:
            named = values["carrier"]
            # A carrier that is no vendor yet is made one, to be reviewed (P-14, P-153).
            carrier = run.vendor(named, create=True, field="carrier") if named is not None else None
            given["carrier_hid"] = carrier.hid if carrier is not None else None
        if "owner" in values:
            owner = values["owner"]
            given["owner_hid"] = run.owner(owner).hid if owner is not None else None
        if given.get("tags", _MISSING) is None:
            given["tags"] = []
        # A date of the Z side that is the very date it has from the A side, as the A
        # side's stands before the row or after it, on a circuit that gives the Z side none
        # of its own, leaves it reading the A side's: an import makes no override of what
        # it inherits, also from a row that changes the A side and still holds the date in
        # force before, as an export of dates in force writes it (D-65).
        for day in circuits.DAYS:
            own = getattr(record, f"z_{day}") if record is not None else None
            before = getattr(record, f"a_{day}") if record is not None else None
            after = given.get(f"a_{day}", before)
            wanted = given.get(f"z_{day}")
            if own is None and wanted is not None and wanted in (before, after):
                del given[f"z_{day}"]
        # A rate that is the full rate of the port, on a circuit that gives none of its
        # own, leaves it at the port's: an import makes no override of what it inherits.
        port = given.get("port_mbps", record.port_mbps if record is not None else None)
        for rate in circuit_records.RATES:
            own = getattr(record, rate) if record is not None else None
            if own is None and given.get(rate) is not None and given[rate] == port:
                del given[rate]
        # A row that holds the very weight the circuit has in force, the default where it
        # gives none of its own or the minimum its weight is raised to, says nothing new
        # of it (D-65, P-155).
        if given.get("support_weight") is not None:
            figures = weights.in_force(db)
            in_force = (
                weights.of_circuit(record, figures)
                if record is not None
                else weights.resolved(inheritance.NOTHING, "circuit", figures)
            )
            own = record.support_weight if record is not None else None
            if given["support_weight"] == in_force.value and (own is None or in_force.raised):
                del given["support_weight"]
        if record is None:
            record = circuit_records.create_circuit(db, run.context, _new(given))
        else:
            circuit_records.update_circuit(db, run.context, record.hid, record.row_version, given)
        if "groups" in values:
            wanted = [
                circuit_groups.the_one(db, named, "groups").hid for named in values["groups"] or []
            ]
            circuit_groups.set_groups(db, run.context, record.hid, wanted)
        return record

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        hids = [circuit.hid for circuit in found]
        day = circuit_records.today(db)
        atlas = geography.Atlas(db)
        atlas.read_locations(
            {circuit.a_location_hid for circuit in found}
            | {circuit.z_location_hid for circuit in found}
        )
        carriers = _by_hid(db, Vendor, {circuit.carrier_hid for circuit in found})
        its_owners = _by_hid(db, Owner, {circuit.owner_hid for circuit in found})
        labels = tags.labels_of(db, self.record_type, hids)
        its_groups = circuit_groups.groups_of(db, hids)
        networks = _by_hid(db, CircuitGroup, {circuit.z_group_hid for circuit in found})
        lines = circuit_records.lines_of(db, hids)
        figures = weights.in_force(db)

        def site_of(location_hid: str | None) -> str | None:
            location = atlas.location(location_hid) if location_hid else None
            return (atlas.site_path(location.site_hid) or None) if location is not None else None

        rows = []
        for circuit in found:
            owner = its_owners.get(circuit.owner_hid or "")
            carrier = carriers.get(circuit.carrier_hid or "")
            network = networks.get(circuit.z_group_hid or "")
            weight = weights.of_circuit(circuit, figures)
            z_dates = circuits.z_dates_in_force(circuit)
            monthly = circuit_records.cost_on(circuit, lines[circuit.hid], day)
            rows.append(
                {
                    **_kept(circuit),
                    **{name: getattr(circuit, name) for name in self._direct if name != "tags"},
                    "a_location": atlas.location_path(circuit.a_location_hid) or None,
                    "z_location": atlas.location_path(circuit.z_location_hid) or None,
                    "z_group": items.name_or_hid(network.name, network.hid) if network else None,
                    # The Z side's own dates, or those in force with their source.
                    **{
                        name: getattr(circuit, name) if own else z_dates[name].value
                        for name in circuit_records.Z_DATES
                    },
                    **{f"{name}_source": z_dates[name].source for name in circuit_records.Z_DATES},
                    "carrier": items.name_or_hid(carrier.name, carrier.hid) if carrier else None,
                    "support_weight": circuit.support_weight if own else weight.value,
                    "support_weight_source": weight.source,
                    "owner": items.name_or_hid(owner.label, owner.hid) if owner else None,
                    "groups": [
                        items.name_or_hid(group.name, group.hid)
                        for group in its_groups[circuit.hid]
                    ],
                    "record_status": circuit.record_status,
                    "tags": labels[circuit.hid],
                    "speed": circuit_records.speed(circuit),
                    "monthly_cost": monthly,
                    "annual_cost": monthly * circuit_records.MONTHS,
                    "a_site": site_of(circuit.a_location_hid),
                    "z_site": site_of(circuit.z_location_hid),
                    "cost_site": site_of(circuits.cost_location_hid(circuit)),
                    "owner_exception": owner is not None and owner.is_external,
                    "owner_exception_reason": owner.exception_reason
                    if owner is not None and owner.is_external
                    else None,
                    "in_service": circuits.in_service_on(circuit, day),
                }
            )
        return rows


class CircuitCarriers(Entity):
    """The segments of circuits, each with its carrier (P-347)."""

    name = "circuit_carriers"
    record_type = circuit_records.CARRIER_TYPE
    model = CircuitCarrier
    kept = frozenset({"circuit", "role", "priority"})
    listing = fields.CIRCUIT_CARRIERS
    columns = (
        HID,
        CIRCUIT,
        Column("vendor"),
        Column("role", limit=40),
        Column("side", limit=1),
        Column("carrier_circuit_id", limit=100),
        Column("priority", "integer"),
        NOTES,
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "circuit_hid": "circuit",
        "circuit.name": "circuit",
        "vendor_hid": "vendor",
        "vendor.name": "vendor",
    }
    renamed: ClassVar[Mapping[str, str]] = {"circuit_hid": "circuit", "vendor_hid": "vendor"}

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a segment: by its carrier and the ID that carrier gives it, and
        then by its circuit, its carrier, its role and its side, where one segment alone
        has them and either it or the row has no ID. A row that names no carrier is of the
        circuit's primary one."""
        circuit = _circuit_named(run, values) if values.get("circuit") else None
        if values.get("vendor"):
            vendor = run.vendor(values["vendor"])
            vendor_hid = vendor.hid if vendor is not None else None
        else:
            vendor_hid = circuit.carrier_hid if circuit is not None else None
        if vendor_hid is None:
            return None
        circuit_hid = circuit.hid if circuit is not None else None
        return circuit_records.find_carrier(run.db, circuit_hid, vendor_hid, values)

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        told_by = ("circuit", "vendor", "role", "side", "carrier_circuit_id")
        return " ".join(str(values[name]) for name in told_by if values.get(name))

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("role", "side", "carrier_circuit_id", "priority", "notes"))
        if "vendor" in values:
            named = values["vendor"]
            vendor = run.vendor(named, create=True) if named is not None else None
            given["vendor_hid"] = vendor.hid if vendor is not None else None
        if record is not None:
            return circuit_records.update_carrier(
                run.db, run.context, record.circuit_hid, record.hid, record.row_version, given
            )
        circuit = _circuit_named(run, values)
        return circuit_records.add_carrier(run.db, run.context, circuit.hid, _new(given))

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        called = _circuits_called(db, {link.circuit_hid for link in found})
        vendors = _by_hid(db, Vendor, {link.vendor_hid for link in found})
        return [
            {
                **_kept(link),
                "circuit": called[link.circuit_hid],
                "vendor": items.name_or_hid(vendors[link.vendor_hid].name, link.vendor_hid),
                "role": link.role,
                "side": link.side,
                "carrier_circuit_id": link.carrier_circuit_id,
                "priority": link.priority,
                "notes": link.notes,
            }
            for link in found
        ]


class CircuitCosts(Entity):
    """The cost lines of circuits."""

    name = "circuit_costs"
    record_type = circuit_records.COST_TYPE
    model = CircuitCost
    kept = frozenset({"circuit"})
    listing = fields.CIRCUIT_COSTS
    columns = (
        HID,
        CIRCUIT,
        Column("description"),
        Column("monthly_cost", "money"),
        Column("vendor"),
        Column("starts_on", "date"),
        Column("ends_on", "date"),
        NOTES,
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "circuit_hid": "circuit",
        "circuit.name": "circuit",
        "vendor_hid": "vendor",
        "vendor.name": "vendor",
    }
    renamed: ClassVar[Mapping[str, str]] = {"circuit_hid": "circuit", "vendor_hid": "vendor"}
    _direct = ("description", "monthly_cost", "starts_on", "ends_on", "notes")

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a cost line by its circuit and its description."""
        if not values.get("circuit") or not values.get("description"):
            return None
        circuit = _circuit_named(run, values)
        return circuit_records.find_cost(run.db, circuit.hid, values["description"])

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("circuit", "description")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, self._direct)
        if "vendor" in values:
            named = values["vendor"]
            # The carrier that bills the line is one of the circuit's: none is made here.
            vendor = run.vendor(named) if named is not None else None
            if named is not None and vendor is None:
                raise Invalid("there is no such vendor", {"vendor": f"there is no vendor {named}"})
            given["vendor_hid"] = vendor.hid if vendor is not None else None
        if record is not None:
            return circuit_records.update_cost(
                run.db, run.context, record.circuit_hid, record.hid, record.row_version, given
            )
        circuit = _circuit_named(run, values)
        return circuit_records.add_cost(run.db, run.context, circuit.hid, _new(given))

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        called = _circuits_called(db, {line.circuit_hid for line in found})
        vendors = _by_hid(db, Vendor, {line.vendor_hid for line in found})
        return [
            {
                **_kept(line),
                "circuit": called[line.circuit_hid],
                **{name: getattr(line, name) for name in self._direct},
                "vendor": items.name_or_hid(vendors[line.vendor_hid].name, line.vendor_hid)
                if line.vendor_hid
                else None,
            }
            for line in found
        ]


class CircuitDevices(Entity):
    """The devices circuits connect."""

    name = "circuit_devices"
    record_type = circuit_records.DEVICE_TYPE
    model = CircuitDevice
    kept = frozenset({"circuit", "item", "group", "side"})
    listing = fields.CIRCUIT_DEVICES
    columns = (
        HID,
        CIRCUIT,
        Column("side", limit=1),
        Column("item"),
        Column("group"),
        Column("interface", limit=100),
        NOTES,
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "circuit_hid": "circuit",
        "circuit.name": "circuit",
        "item_hid": "item",
        "group_hid": "group",
    }
    renamed: ClassVar[Mapping[str, str]] = {
        "circuit_hid": "circuit",
        "item_hid": "item",
        "group_hid": "group",
    }

    def _device(self, run: Run, values: Mapping[str, Any]) -> tuple[str, str]:
        """Return the item or the group a row names, as the field that holds it."""
        named = [name for name in ("item", "group") if values.get(name)]
        if len(named) != 1:
            raise Invalid(
                "a device is one item or one device group",
                dict.fromkeys(named or ("item", "group"), "exactly one of item and group"),
            )
        if named[0] == "item":
            return "item_hid", run.item(values["item"], "item").hid
        return "group_hid", run.group(values["group"]).hid

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to a device of a circuit by its circuit and its item or group."""
        if not values.get("circuit") or not (values.get("item") or values.get("group")):
            return None
        circuit = _circuit_named(run, values)
        field, hid = self._device(run, values)
        return circuit_records.find_device(run.db, circuit.hid, field, hid)

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("circuit", "item", "group")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = _plain_fields(values, ("side", "interface", "notes"))
        if record is not None:
            # The same port spelt another way is no change (P-351).
            if given.get("interface") and interfaces.key(given["interface"]) == (
                record.interface_key
            ):
                del given["interface"]
            if values.get("item") or values.get("group"):
                field, hid = self._device(run, values)
                given[field] = hid
            return circuit_records.update_device(
                run.db, run.context, record.circuit_hid, record.hid, record.row_version, given
            )
        circuit = _circuit_named(run, values)
        field, hid = self._device(run, values)
        made = circuit_records.add_devices(
            run.db, run.context, circuit.hid, [{**_new(given), field: hid}]
        )
        return made[0]

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        called = _circuits_called(db, {link.circuit_hid for link in found})
        its_items = _by_hid(db, Item, {link.item_hid for link in found})
        named = items.reference_texts(db, list(its_items.values()))
        its_groups = _by_hid(db, DeviceGroup, {link.group_hid for link in found})
        return [
            {
                **_kept(link),
                "circuit": called[link.circuit_hid],
                "side": link.side,
                "item": named[link.item_hid] if link.item_hid else None,
                "group": items.name_or_hid(its_groups[link.group_hid].name, link.group_hid)
                if link.group_hid
                else None,
                "interface": link.interface,
                "notes": link.notes,
            }
            for link in found
        ]


class ExternalIds(Entity):
    """The IDs of records in external systems, as a person entered them (P-341)."""

    name = "external_ids"
    record_type = external_ids.RECORD_TYPE
    model = ExternalId
    kept = frozenset({"system", "record_type", "record", "external_id"})
    listing = fields.EXTERNAL_IDS
    columns = (
        HID,
        Column("system"),
        Column("record_type", limit=40),
        Column("record", limit=LONG),
        Column("external_id"),
        *BOOKKEEPING,
    )
    aliases: ClassVar[Mapping[str, str]] = {
        "system_hid": "system",
        "system.name": "system",
        "record_hid": "record",
    }
    renamed: ClassVar[Mapping[str, str]] = {"system_hid": "system", "record_hid": "record"}

    def _given(self, run: Run, values: Mapping[str, Any]) -> dict[str, Any]:
        """Return the system and the record a row names, the record as a file of its own
        kind names it."""
        given = _plain_fields(values, ("external_id",))
        if values.get("system"):
            given["system_hid"] = run.system(values["system"]).hid
        if values.get("record_type"):
            given["record_type"] = records.checked_choice(
                values["record_type"], tuple(external_ids.MODELS), "record_type"
            )
        if values.get("record"):
            if "record_type" not in given:
                raise Invalid("a record is named with its kind", {"record_type": "not blank"})
            given["record_hid"] = self._record(run, given["record_type"], values["record"]).hid
        return given

    @staticmethod
    def _record(run: Run, record_type: str, text: str) -> Any:
        if record_type == "item":
            return run.item(text, "record")
        if record_type == "device_group":
            return run.group(text, "record")
        if record_type == "circuit":
            return circuit_records.the_one(run.db, text, "record")
        if record_type == "circuit_group":
            return circuit_groups.the_one(run.db, text, "record")
        if record_type == "vendor":
            return run.db.get_one(Vendor, _vendor_named(run, text, "record"))
        return run.place(text, "record", record_type)

    def find(self, run: Run, values: Mapping[str, Any]) -> Any | None:
        """Match a row to an ID by its system and its record."""
        given = self._given(run, values)
        if not all(given.get(name) for name in ("system_hid", "record_type", "record_hid")):
            return None
        return external_ids.find(
            run.db, given["system_hid"], given["record_type"], given["record_hid"]
        )

    def key(self, values: Mapping[str, Any], record: Any | None) -> str:
        named = [values.get(name) for name in ("system", "record_type", "record")]
        return " ".join(str(part) for part in named if part)

    def write(self, run: Run, record: Any | None, values: Mapping[str, Any], new: bool) -> Any:
        given = self._given(run, values)
        if record is None:
            for name, field in (("system_hid", "system"), ("record_hid", "record")):
                if name not in given:
                    raise Invalid("an ID is of a record in a system", {field: "must not be blank"})
            return external_ids.create(run.db, run.context, given)
        return external_ids.update(run.db, run.context, record.hid, record.row_version, given)

    def read(self, db: Session, found: list[Any], own: bool = True) -> list[dict[str, Any]]:
        its_systems = _by_hid(db, ExternalSystem, {one.system_hid for one in found})
        called = systems.reference_texts(db, list(its_systems.values()))
        named = external_ids.place_paths(db, found)
        for record_type, its in external_ids.records_of(db, found).items():
            if record_type == "item":
                named.update(items.reference_texts(db, its))
            elif record_type == "circuit":
                named.update(circuit_records.reference_texts(db, its))
            elif record_type in ("device_group", "circuit_group", "vendor"):
                named.update({one.hid: items.name_or_hid(one.name, one.hid) for one in its})
        return [
            {
                **_kept(one),
                "system": called[one.system_hid],
                "record_type": one.record_type,
                "record": named[one.record_hid],
                "external_id": one.external_id,
            }
            for one in found
        ]


ENTITIES: Mapping[str, Entity] = {
    entity.name: entity
    for entity in (
        Countries(),
        States(),
        Tags(),
        Vendors(),
        CatalogEntries(),
        Contacts(),
        VendorContacts(),
        Operators(),
        Regions(),
        Sites(),
        Locations(),
        ContactAssignments(),
        Owners(),
        OwnerMembers(),
        Networks(),
        ExternalSystems(),
        Agreements(),
        Contracts(),
        ContractContacts(),
        PurchaseRequests(),
        PurchaseLines(),
        Items(),
        DeviceGroups(),
        DeviceGroupMembers(),
        ItemReplacements(),
        Addresses(),
        Coverage(),
        Registrations(),
        CapacityLines(),
        # Circuits, their parts and circuit groups (P-153).
        CircuitGroups(),
        Circuits(),
        CircuitCarriers(),
        CircuitCosts(),
        CircuitContacts(),
        CircuitDevices(),
        ExternalIds(),
    )
}
# The order in which files are loaded into an empty database: a record after the ones it
# names. Addresses come last, because a group has addresses too.
LOAD_ORDER = (
    # The lists that an address takes its country and its state from come first (P-321).
    "countries",
    "states",
    "tags",
    "vendors",
    "catalog_entries",
    "contacts",
    "vendor_contacts",
    "operators",
    "regions",
    "sites",
    "locations",
    "contact_assignments",
    "owners",
    "owner_members",
    "networks",
    "external_systems",
    "agreements",
    "contracts",
    "contract_contacts",
    "purchase_requests",
    "purchase_lines",
    # A group names no item, and an item may run on a group (P-246): the groups come
    # first, so that an item hosted on a stack or a cluster finds it (P-311).
    "device_groups",
    "items",
    "device_group_members",
    "item_replacements",
    "addresses",
    "contract_coverage",
    "registrations",
    "capacity_lines",
    # The circuits come last: their groups first, and their devices after the items and
    # the device groups they name (P-153).
    "circuit_groups",
    "circuits",
    "circuit_carriers",
    "circuit_costs",
    "circuit_contacts",
    "circuit_devices",
    # The IDs of records in external systems come last, after every kind of record (P-341).
    "external_ids",
)
# What each table is called for people, as the Import page lists them (P-286).
LABELS = {
    "countries": "Countries",
    "states": "States",
    "tags": "Tags",
    "vendors": "Vendors",
    "catalog_entries": "Catalog entries",
    "contacts": "Contacts",
    "vendor_contacts": "Contacts of vendors",
    "operators": "Operators",
    "regions": "Regions",
    "sites": "Sites",
    "locations": "Locations",
    "contact_assignments": "Contacts of places",
    "owners": "Owners",
    "owner_members": "People of owners",
    "networks": "Networks",
    "external_systems": "External systems",
    "agreements": "Support agreements",
    "contracts": "Contracts",
    "contract_contacts": "Contacts of agreements and contracts",
    "purchase_requests": "Purchase requests",
    "purchase_lines": "Lines of purchase requests",
    "items": "Items",
    "device_groups": "Device groups",
    "device_group_members": "Members of device groups",
    "item_replacements": "Replacements of items",
    "addresses": "Addresses",
    "contract_coverage": "Coverage of items under contracts",
    "registrations": "Registrations with external systems",
    "capacity_lines": "Capacity lines",
    "circuit_groups": "Circuit groups",
    "circuits": "Circuits",
    "circuit_carriers": "Segments of circuits",
    "circuit_costs": "Cost lines of circuits",
    "circuit_contacts": "Contacts of circuits",
    "circuit_devices": "Devices of circuits",
    "external_ids": "IDs in external systems",
}


# The lists of countries and states: a row of them is an Admin's to apply, and a reset keeps
# them, as it keeps the choices, so that the examples, which a reset takes, leave them out (P-321).
LISTS = ("countries", "states")


def entity(name: Any) -> Entity:
    """Return the entity with a name, written with underscores or with hyphens."""
    wanted = records.key(name).replace("-", "_") if isinstance(name, str) else ""
    found = ENTITIES.get(wanted)
    if found is None:
        raise Invalid("there is no such entity", {"entity": f"one of {', '.join(LOAD_ORDER)}"})
    return found
