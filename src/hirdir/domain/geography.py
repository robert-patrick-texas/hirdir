"""Geography: regions, the sites in them, and the locations within a site.

A path is the names from the top region down. It is worked out when it is read and
stored nowhere, so moving a site to another region changes the path of everything in
it and writes to nothing but the site.

What a place has in force, its contacts for each role, its shipping address and its
shipping instructions, is resolved here as well: from the place itself, the locations
above it, its site, then each region outward. Nothing is copied down.
"""

import unicodedata
from collections.abc import Generator, Iterable, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, aliased

from hirdir import ids
from hirdir.db import dialect
from hirdir.db.models import (
    ADDRESS_FIELDS,
    DEGREE_PLACES,
    SHIP_FIELDS,
    Circuit,
    Contact,
    ContactAssignment,
    DeviceGroup,
    Item,
    Location,
    Operator,
    Region,
    Site,
)
from hirdir.domain import (
    addresses,
    choices,
    countries,
    held,
    inheritance,
    records,
    settings,
    tags,
)
from hirdir.domain.audit import AuditContext
from hirdir.domain.errors import Conflict, Existing, Invalid, NoSuchRecord, NotFound

REGION, SITE, LOCATION = "region", "site", "location"
Level = Literal["region", "site", "location"]
LEVELS: tuple[Level, ...] = ("region", "site", "location")
MODELS: dict[str, Any] = {REGION: Region, SITE: Site, LOCATION: Location}
SEPARATOR = ">"
JOINED = " > "
# How deep locations nest within a site: a building, a floor, a room, a rack, and room
# to spare.
MAX_LOCATION_DEPTH = 8
# How deep regions nest. Far more than a map of the world needs, and few enough that a
# line of them is always walked, shown and answered whole.
MAX_REGION_DEPTH = 16
KIND_LIST = "location_kind"
ROLE_LIST = "contact_role"
SHIPPING = (*SHIP_FIELDS, "ship_instructions")
REGION_FIELDS = (
    "code",
    "name",
    "parent_region_hid",
    *SHIPPING,
    "operator_hid",
    "support_weight",
    "links",
    "notes",
    "record_status",
)
SAME = "ship_same_as_address"
SITE_FIELDS = (
    "code",
    "name",
    "region_hid",
    *ADDRESS_FIELDS,
    *SHIPPING,
    SAME,
    "operator_hid",
    "latitude",
    "longitude",
    "time_zone",
    "support_weight",
    "links",
    "notes",
    "record_status",
)
LOCATION_FIELDS = (
    "code",
    "name",
    "site_hid",
    "parent_location_hid",
    "kind",
    *ADDRESS_FIELDS,
    *SHIPPING,
    SAME,
    "operator_hid",
    "latitude",
    "longitude",
    "support_weight",
    "links",
    "notes",
    "record_status",
)
# The states in which an item has left the team's hands, and is in no place and no group
# any more (D-103).
OUT_OF_HANDS = ("Released", "Archived")
DEGREES = {"latitude": Decimal(90), "longitude": Decimal(180)}
# A support weight has two places (P-155).
HUNDREDTH = Decimal("0.01")


@dataclass(frozen=True)
class Place:
    """A region, a site or a location."""

    level: Level
    record: Any

    @property
    def hid(self) -> str:
        """The HID of the record."""
        return self.record.hid


# --- reading -------------------------------------------------------------------------


def get_region(db: Session, hid: str) -> Region:
    """Return the region with hid."""
    region = db.get(Region, hid)
    if region is None:
        raise NotFound(f"there is no region {hid}")
    return region


def get_site(db: Session, hid: str) -> Site:
    """Return the site with hid."""
    site = db.get(Site, hid)
    if site is None:
        raise NotFound(f"there is no site {hid}")
    return site


def get_location(db: Session, hid: str) -> Location:
    """Return the location with hid."""
    location = db.get(Location, hid)
    if location is None:
        raise NotFound(f"there is no location {hid}")
    return location


def get_place(db: Session, level: str, hid: str) -> Place:
    """Return the place of one level with hid."""
    getters = {REGION: get_region, SITE: get_site, LOCATION: get_location}
    for known in LEVELS:
        if known == level:
            return Place(known, getters[known](db, hid))
    raise NotFound(f"there is no {level} {hid}")


_BY_CODES: ContextVar[bool] = ContextVar("place_codes", default=False)


@contextmanager
def by_codes(on: bool = True) -> Generator[None]:
    """Write each place the short way, by codes, in every path an atlas made meanwhile
    writes, as an export with `place_codes` does (P-235)."""
    token = _BY_CODES.set(on)
    try:
        yield
    finally:
        _BY_CODES.reset(token)


class Atlas:
    """The places one answer needs, each read once, and the paths that follow from them.

    Regions are few and are read together. Sites and locations are read as they are
    asked for, a level at a time, so a page of a thousand locations costs a handful of
    statements and not a thousand.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self._regions: dict[str, Region] | None = None
        self._sites: dict[str, Site] = {}
        self._locations: dict[str, Location] = {}
        # Paths are written by codes while `by_codes` holds (P-235).
        self.codes = _BY_CODES.get()
        self._by_code: dict[str, str] = {}

    @property
    def regions(self) -> dict[str, Region]:
        """Every region, by its HID."""
        if self._regions is None:
            self._regions = {region.hid: region for region in self.db.scalars(select(Region))}
        return self._regions

    def _read(self, model: Any, held: dict[str, Any], hids: Iterable[str | None]) -> None:
        missing = sorted({hid for hid in hids if hid and hid not in held})
        for start in range(0, len(missing), 500):
            piece = missing[start : start + 500]
            held.update(
                (record.hid, record)
                for record in self.db.scalars(select(model).where(model.hid.in_(piece)))
            )

    def take(self, records_: Iterable[Any]) -> None:
        """Hold records that the caller has read already."""
        for record in records_:
            if isinstance(record, Site):
                self._sites[record.hid] = record
            elif isinstance(record, Location):
                self._locations[record.hid] = record

    def read_sites(self, hids: Iterable[str | None]) -> None:
        """Read the sites that are not held yet."""
        self._read(Site, self._sites, hids)

    def read_locations(self, hids: Iterable[str | None]) -> None:
        """Read the locations that are not held yet, with the ones above them and their sites."""
        wanted = list(hids)
        for _ in range(MAX_LOCATION_DEPTH + 1):
            self._read(Location, self._locations, wanted)
            wanted = [
                location.parent_location_hid
                for location in self._locations.values()
                if location.parent_location_hid
                and location.parent_location_hid not in self._locations
            ]
            if not wanted:
                break
        self.read_sites(location.site_hid for location in self._locations.values())

    def site(self, hid: str) -> Site | None:
        """Return a site."""
        self.read_sites([hid])
        return self._sites.get(hid)

    def location(self, hid: str) -> Location | None:
        """Return a location."""
        if hid not in self._locations:
            self.read_locations([hid])
        return self._locations.get(hid)

    def region_line(self, hid: str | None) -> list[Region]:
        """Return a region and the regions above it, the top one first."""
        line: list[Region] = []
        seen: set[str] = set()
        while hid and hid not in seen and hid in self.regions:
            seen.add(hid)
            line.append(self.regions[hid])
            hid = self.regions[hid].parent_region_hid
        return line[::-1]

    def location_line(self, hid: str | None) -> list[Location]:
        """Return a location and the locations above it, the top one first."""
        line: list[Location] = []
        seen: set[str] = set()
        while hid and hid not in seen:
            location = self.location(hid)
            if location is None:
                break
            seen.add(hid)
            line.append(location)
            hid = location.parent_location_hid
        return line[::-1]

    def _region_names(self, hid: str | None) -> str:
        return JOINED.join(region.name for region in self.region_line(hid))

    def _site_names(self, hid: str | None) -> str:
        site = self.site(hid) if hid else None
        if site is None:
            return ""
        return JOINED.join(
            part for part in (self._region_names(site.region_hid), site.name) if part
        )

    def _location_names(self, hid: str | None) -> str:
        line = self.location_line(hid)
        if not line:
            return ""
        return JOINED.join([self._site_names(line[0].site_hid), *(one.name for one in line)])

    def region_path(self, hid: str | None) -> str:
        """Return the path of a region."""
        return self._short(REGION, hid, self._region_names(hid))

    def site_path(self, hid: str | None) -> str:
        """Return the path of a site."""
        return self._short(SITE, hid, self._site_names(hid))

    def location_path(self, hid: str | None) -> str:
        """Return the path of a location."""
        return self._short(LOCATION, hid, self._location_names(hid))

    def _short(self, level: str, hid: str | None, names: str) -> str:
        """Return a path as it is written: by its names, or while `by_codes` holds, the
        short way, where that finds the same place again (P-235)."""
        if not self.codes or not hid or not names:
            return names
        if hid not in self._by_code:
            short = self._coded_path(level, hid) or names
            if short != names:
                again = find_place(self.db, short)
                if again is None or again.hid != hid:
                    # A name wins over the code somewhere on the way: the names stand.
                    short = names
            self._by_code[hid] = short
        return self._by_code[hid]

    def _coded_path(self, level: str, hid: str) -> str | None:
        """Return the short way of a place: a region or a site by its code, a location by
        the code of its site and its own, with names where either has none."""
        if level == REGION:
            region = self.regions.get(hid)
            return region.code if region is not None and region.code else None
        if level == SITE:
            site = self.site(hid)
            return site.code if site is not None and site.code else None
        line = self.location_line(hid)
        if not line:
            return None
        site = self.site(line[0].site_hid)
        start = site.code if site is not None and site.code else self._site_names(line[0].site_hid)
        own = line[-1].code or JOINED.join(one.name for one in line)
        return JOINED.join([start, own])

    def path(self, place: Place) -> str:
        """Return the path of a place."""
        if place.level == REGION:
            return self.region_path(place.hid)
        if place.level == SITE:
            self.take([place.record])
            return self.site_path(place.hid)
        self.take([place.record])
        return self.location_path(place.hid)

    def chain(self, place: Place) -> list[Place]:
        """Return a place and what it is in, the nearest first: the locations above a
        location, its site, then each region outward."""
        found: list[Place] = []
        region_hid: str | None
        if place.level == LOCATION:
            self.take([place.record])
            line = self.location_line(place.hid)
            found += [Place("location", one) for one in reversed(line)]
            site = self.site(place.record.site_hid)
        else:
            site = place.record if place.level == SITE else None
        if site is not None:
            found.append(Place("site", site))
            region_hid = site.region_hid
        else:
            region_hid = place.hid
        found += [Place("region", region) for region in reversed(self.region_line(region_hid))]
        return found


def atlas(db: Session) -> Atlas:
    """Return an atlas of the places: a new one, or while a file of items is worked, which
    changes no place, the one held for it, so that each place is read once (P-324)."""
    return held.kept(db, ("atlas", _BY_CODES.get()), lambda: Atlas(db))


def _parts(text: str) -> list[str]:
    return [part.strip() for part in text.split(SEPARATOR)]


def find_place(db: Session, text: str, within: Place | None = None) -> Place | None:
    """Return the region, site or location that text names: by its HID, or by its path,
    each step of which is a name or else a code (P-235).

    With `within`, a path that is not found from the top is tried from that place down,
    as a location is named from its site.
    """
    text = text.strip()
    if ids.is_hid(text):
        # While a file of items is worked, which makes no place, the HIDs of the regions
        # and the sites, which are few, are read once: an HID that is neither's is not
        # looked for among them, each a statement of its own (P-324).
        known = (
            held.kept(db, "region_and_site_hids", lambda: _region_and_site_hids(db))
            if held.of(db) is not None
            else None
        )
        for level in LEVELS:
            if known is not None and level != LOCATION and text not in known[level]:
                continue
            record = db.get(MODELS[level], text)
            if record is not None:
                return Place(level, record)
    parts = _parts(text)
    if not text or not all(parts):
        return None
    found = _walk(db, parts, None)
    if found is None and within is not None:
        found = _walk(db, parts, within)
    return found


def _region_and_site_hids(db: Session) -> dict[str, set[str]]:
    return {
        REGION: set(db.scalars(select(Region.hid))),
        SITE: set(db.scalars(select(Site.hid))),
    }


def find_within(
    db: Session, within: Place | None, text: str, *, codes: bool = False
) -> Place | None:
    """Return what a name, or a path of names, leads to from a place down: a region or
    a site of a region, a location of a site or of a location. With no place, from the
    top. Nothing that stands elsewhere under the same name answers.

    A record that a row names as its own is found by its name alone. With `codes`, a
    path that refers to a place, a step of it is a code where no name matches.
    """
    parts = _parts(text)
    return _walk(db, parts, within, codes=codes) if text.strip() and all(parts) else None


def names_to_site(db: Session, text: str) -> int:
    """Return how many steps of a path lead from the top to a site, the site among
    them, or 0 when the path does not begin with the path of a site, or its code."""
    at: Place | None = None
    for count, name in enumerate(_parts(text), start=1):
        at = _walk(db, [name], at)
        if at is None or at.level == LOCATION:
            return 0
        if at.level == SITE:
            return count
    return 0


def _named(db: Session, at: Place | None, wanted: str) -> Place | None:
    """Return what a name leads to, one step down from a place, or from the top."""
    if at is None:
        region = db.scalar(
            select(Region).where(Region.parent_region_hid.is_(None), Region.name_key == wanted)
        )
        return Place("region", region) if region is not None else None
    if at.level == REGION:
        region = db.scalar(
            select(Region).where(Region.parent_region_hid == at.hid, Region.name_key == wanted)
        )
        if region is not None:
            return Place("region", region)
        site = db.scalar(select(Site).where(Site.region_hid == at.hid, Site.name_key == wanted))
        return Place("site", site) if site is not None else None
    site_hid = at.hid if at.level == SITE else at.record.site_hid
    parent = None if at.level == SITE else at.hid
    location = db.scalar(
        select(Location).where(
            Location.site_hid == site_hid,
            Location.parent_location_hid.is_(None)
            if parent is None
            else Location.parent_location_hid == parent,
            Location.name_key == wanted,
        )
    )
    return Place("location", location) if location is not None else None


def _coded(db: Session, at: Place | None, wanted: str) -> Place | None:
    """Return what a code leads to from a place, where no name does (P-235).

    From the top, the region or the site of that code, wherever it is: no two regions
    and no two sites share one, and a code that a region and a site share finds neither.
    From a region, a region or a site directly in it. From a site or a location, a
    location beneath it at whatever depth: no two locations of one site share one.
    """
    if at is None:
        region = db.scalar(select(Region).where(Region.code_key == wanted))
        site = db.scalar(select(Site).where(Site.code_key == wanted))
        if region is not None and site is not None:
            return None
        if region is not None:
            return Place("region", region)
        return Place("site", site) if site is not None else None
    if at.level == REGION:
        region = db.scalar(
            select(Region).where(Region.parent_region_hid == at.hid, Region.code_key == wanted)
        )
        if region is not None:
            return Place("region", region)
        site = db.scalar(select(Site).where(Site.region_hid == at.hid, Site.code_key == wanted))
        return Place("site", site) if site is not None else None
    site_hid = at.hid if at.level == SITE else at.record.site_hid
    within = [Location.site_hid == site_hid, Location.code_key == wanted]
    if at.level == LOCATION:
        within += [Location.hid.in_(locations_beneath(at.hid)), Location.hid != at.hid]
    location = db.scalar(select(Location).where(*within))
    return Place("location", location) if location is not None else None


def _walk(
    db: Session, parts: list[str], start: Place | None, *, codes: bool = True
) -> Place | None:
    """Follow the steps of a path down from the top, or from a place: at each step a
    name, or with `codes` a code where no name matches."""
    at = start
    for name in parts:
        wanted = records.key(name)
        found = _named(db, at, wanted)
        if found is None and codes:
            found = _coded(db, at, wanted)
        if found is None:
            return None
        at = found
    return at


def the_place(db: Session, text: str, field_: str, level: str | None = None) -> Place:
    """Return the place text names, refusing one that is not there or is of another level."""
    place = find_place(db, text)
    what = level or "region, site or location"
    if place is None or (level is not None and place.level != level):
        raise NoSuchRecord(f"there is no such {what}", {field_: f"there is no {what} {text}"})
    return place


# --- the map of a place (P-229, P-236) -----------------------------------------------


def map_link(db: Session) -> str | None:
    """Return the address of the map that the coordinates of a place open, with where
    they go in it, or None where the setting `map_link` is blank, or holds a value that
    its rule no longer takes."""
    return settings.usable_map_link(settings.value(db, settings.MAP_LINK))


def map_url(link: str | None, place: Site | Location) -> str | None:
    """Return the address of a map at a place's own coordinates, written as an answer
    writes them, or None where the setting is blank or the place has none. Nothing else
    of the place goes into it."""
    latitude, longitude = place.latitude, place.longitude
    if not link or latitude is None or longitude is None:
        return None
    return link.replace(settings.MAP_PLACES[0], f"{latitude:.{DEGREE_PLACES}f}").replace(
        settings.MAP_PLACES[1], f"{longitude:.{DEGREE_PLACES}f}"
    )


def regions_beneath(hid: str) -> Select[Any]:
    """Return the statement that yields the HID of a region and of every region within it."""
    inner: Any = aliased(Region)
    start = select(Region.hid.label("hid")).where(Region.hid == hid).cte(recursive=True)
    beneath = start.union_all(select(inner.hid).where(inner.parent_region_hid == start.c.hid))
    return select(beneath.c.hid)


def locations_beneath(hid: str) -> Select[Any]:
    """Return the statement that yields the HID of a location and of every location within it."""
    inner: Any = aliased(Location)
    start = select(Location.hid.label("hid")).where(Location.hid == hid).cte(recursive=True)
    beneath = start.union_all(select(inner.hid).where(inner.parent_location_hid == start.c.hid))
    return select(beneath.c.hid)


def locations_not_in_use() -> Any:
    """Return the statement that yields the HID of every location that is not in use:
    it is not active, or something it is in is not, a location above it, its site, or
    a region its site is in. It is what `in_use` says of one location, for a list."""
    inner: Any = aliased(Location)
    idle = (
        select(Location.hid.label("hid"))
        .where(Location.record_status != "active")
        .cte("idle_locations", recursive=True)
    )
    idle = idle.union(select(inner.hid).where(inner.parent_location_hid == idle.c.hid))
    lower: Any = aliased(Region)
    closed = (
        select(Region.hid.label("hid"))
        .where(Region.record_status != "active")
        .cte("idle_regions", recursive=True)
    )
    closed = closed.union(select(lower.hid).where(lower.parent_region_hid == closed.c.hid))
    sites = select(Site.hid).where(
        or_(Site.record_status != "active", Site.region_hid.in_(select(closed.c.hid)))
    )
    top: Any = aliased(Location)
    return select(idle.c.hid).union(select(top.hid).where(top.site_hid.in_(sites)))


def region_ancestry() -> Any:
    """Return, as a table, each region paired with itself and with every region above it."""
    parent: Any = aliased(Region)
    start = select(Region.hid.label("hid"), Region.hid.label("above")).cte(recursive=True)
    return start.union_all(
        select(start.c.hid, parent.parent_region_hid)
        .select_from(start)
        .join(parent, parent.hid == start.c.above)
        .where(parent.parent_region_hid.is_not(None))
    )


# --- checking ------------------------------------------------------------------------


def _name(fields: dict[str, Any], values: dict[str, Any], record: Any | None) -> None:
    if "name" not in fields:
        return
    name = records.clean(fields["name"], "name", record)
    if name is None or SEPARATOR in name:
        raise Invalid(
            "the name is not acceptable",
            {"name": f"must not be blank or hold '{SEPARATOR}', which separates a path"},
        )
    values["name"] = name
    values["name_key"] = records.key(name)


def breaks_a_line(text: str) -> bool:
    """Say whether a text holds a line break, of any kind, or another control character."""
    return any(unicodedata.category(one) in ("Cc", "Zl", "Zp") for one in text)


def _code(fields: dict[str, Any], values: dict[str, Any], record: Any | None) -> None:
    """Check a code. One that the place holds from before is kept by a change that gives
    it again, as its own file does."""
    if "code" in fields:
        code = records.stripped(fields["code"])
        held = record.code if record is not None else None
        if code and code != held and breaks_a_line(code):
            raise Invalid(
                "the code is not acceptable",
                {"code": "one line, with no line break, tab or other control character"},
            )
        values["code"] = records.clean(code, "code", record)
        values["code_key"] = records.key(code) if code else None


def _texts(
    fields: dict[str, Any], values: dict[str, Any], record: Any | None, names: Sequence[str]
) -> None:
    for name in names:
        if name in fields:
            values[name] = records.clean(fields[name], name, record)


def _addresses(
    db: Session, fields: dict[str, Any], values: dict[str, Any], record: Any, sets: Sequence[str]
) -> None:
    """Hold the country and the state of each set of a place's address to the lists of
    countries and states, by their codes (P-321): the street address, and the shipping
    set, whose fields begin `ship_`."""
    for prefix in sets:
        countries.checked_address(db, fields, values, record, prefix)


def _coordinates(fields: dict[str, Any], values: dict[str, Any], record: Any | None) -> None:
    for name, limit in DEGREES.items():
        if name not in fields:
            continue
        given = fields[name]
        if given is None:
            values[name] = None
            continue
        try:
            degrees = Decimal(str(given))
            exact = degrees == degrees.quantize(Decimal(1).scaleb(-DEGREE_PLACES))
        except InvalidOperation:
            degrees, exact = Decimal(0), False
        if not exact or not degrees.is_finite() or abs(degrees) > limit:
            raise Invalid(
                f"the {name} is not acceptable",
                {name: f"decimal degrees between -{limit} and {limit}, with at most six places"},
            )
        values[name] = degrees

    def final(name: str) -> Any:
        return values.get(name, getattr(record, name) if record is not None else None)

    if (final("latitude") is None) != (final("longitude") is None):
        missing = "longitude" if final("longitude") is None else "latitude"
        raise Invalid(
            "a place on the map has a latitude and a longitude",
            {missing: "give both, or neither"},
        )


# --- the time zone of a site (P-339) ---


def _time_zone(fields: dict[str, Any], values: dict[str, Any]) -> None:
    """Take the time zone of a site, or none: it then has the application's."""
    if "time_zone" in fields:
        name = records.stripped(fields["time_zone"])
        values["time_zone"] = settings.checked_zone(name, "time_zone") if name is not None else None


def zone_in_force(site: Site | None, setting: str, level: str = SITE) -> inheritance.Effective:
    """Return the time zone in force of a site, or of a location in it: the site's own,
    or else the application's, the setting `time_zone`."""
    if site is None or site.time_zone is None:
        return inheritance.Effective(setting, "setting", None)
    return inheritance.Effective(site.time_zone, "own" if level == SITE else "site", site.hid)


# --- end of the time zone of a site ---


def _same_as_address(fields: dict[str, Any], values: dict[str, Any], record: Any | None) -> None:
    """Take the word that deliveries go to the street address, and hold it to its sense.

    The shipping address is then read from the street address, so there has to be one,
    and a shipping address of the record's own beside it would say two things.
    """
    if SAME in fields:
        values[SAME] = records.checked_truth(SAME, fields[SAME])

    def final(name: str) -> Any:
        return values.get(name, getattr(record, name) if record is not None else None)

    if not final(SAME):
        return
    if not any(final(name) for name in ADDRESS_FIELDS):
        raise Invalid(
            "there is no street address for deliveries to go to",
            {SAME: "give the street address first, or a shipping address of its own"},
        )
    typed = [name for name in SHIP_FIELDS if final(name)]
    if typed:
        raise Invalid(
            "a shipping address is the street address, or one of its own",
            dict.fromkeys(typed, f"clear this, or {SAME}: the two say different things"),
        )


def _taken(what: str, twin: Any) -> Conflict:
    return Conflict(
        f"there is already a {what} {twin.name} there",
        {"name": f"a {what} there has it"},
        Existing(what, twin.hid, twin.name),
    )


def _check_code(
    db: Session, what: str, model: Any, values: dict[str, Any], record: Any | None, *where: Any
) -> None:
    key = values.get("code_key")
    if not key:
        return
    twin = db.scalar(select(model).where(model.code_key == key, *where))
    if twin is not None and (record is None or twin.hid != record.hid):
        raise Conflict(
            f"the code {twin.code} is taken by {twin.name}",
            {"code": "another record has it"},
            Existing(what, twin.hid, twin.name),
        )
    # A code that a region has is refused for a site, and a site's for a region, so that
    # a path that begins with a code leads to one place (P-237). A pair that holds one
    # code from before stays so until the code of one of them is changed.
    other = {"region": ("site", Site), "site": ("region", Region)}.get(what)
    if other is None or (record is not None and record.code_key == key):
        return
    kind, holder = other
    twin = db.scalar(select(holder).where(holder.code_key == key).order_by(holder.hid).limit(1))
    if twin is not None:
        raise Conflict(
            f"the code {twin.code} is taken by the {kind} {twin.name}",
            {"code": f"a {kind} has it, and a path that begins with it would find neither"},
            Existing(kind, twin.hid, twin.name),
        )


def _sibling_regions(db: Session, parent_hid: str | None, key: str, but: str | None) -> None:
    twin = db.scalar(
        select(Region).where(
            Region.parent_region_hid.is_(None)
            if parent_hid is None
            else Region.parent_region_hid == parent_hid,
            Region.name_key == key,
            Region.hid != (but or ""),
        )
    )
    if twin is not None:
        raise _taken("region", twin)


def _sibling_sites(db: Session, region_hid: str | None, key: str, but: str | None) -> None:
    if region_hid is None:
        return
    twin = db.scalar(
        select(Site).where(
            Site.region_hid == region_hid, Site.name_key == key, Site.hid != (but or "")
        )
    )
    if twin is not None:
        raise _taken("site", twin)


def _linked(db: Session, model: Any, name: str, hid: Any, record: Any | None, what: str) -> Any:
    """Return the record a place is to be in, refusing a new link to a retired one."""
    found = db.get(model, hid) if hid else None
    if found is None:
        raise Invalid(f"there is no such {what}", {name: f"there is no {what} {hid}"})
    unchanged = record is not None and getattr(record, name) == hid
    # A place that a file makes retired may be in one that is retired (P-311).
    if records.refuses_retired(found) and not unchanged:
        raise Invalid(f"the {what} is retired", {name: f"this {what} is retired"})
    return found


def _operator(db: Session, fields: dict[str, Any], values: dict[str, Any], record: Any) -> None:
    """Take the operator of a place: who looks after what is there and has none else."""
    if "operator_hid" not in fields:
        return
    hid = fields["operator_hid"] or None
    if hid is not None:
        found = db.get(Operator, hid)
        if found is None:
            raise Invalid(
                "there is no such operator", {"operator_hid": f"there is no operator {hid}"}
            )
        unchanged = record is not None and record.operator_hid == hid
        if records.refuses_retired(found, "operator", kept=True) and not unchanged:
            raise Invalid("the operator is retired", {"operator_hid": "this operator is retired"})
    values["operator_hid"] = hid


def _status(fields: dict[str, Any], values: dict[str, Any]) -> None:
    if "record_status" in fields:
        values["record_status"] = records.checked_status(fields["record_status"])


def _links(fields: dict[str, Any], values: dict[str, Any], record: Any | None) -> None:
    """Take the links of a place: its own, changed whole. A place inherits none."""
    if records.LINKS in fields:
        values[records.LINKS] = records.checked_links(fields[records.LINKS], record=record)


# --- the support weight of a place (P-139, P-155) ---


def _support_weight(fields: dict[str, Any], values: dict[str, Any]) -> None:
    """Take the support weight of a place: its own, a number of two places that is not
    below zero, or blank. It is not passed down to the places beneath, and what a site
    with none counts at is worked out when it is read (`hirdir.domain.weights`)."""
    if "support_weight" in fields:
        weight = records.checked_amount("support_weight", fields["support_weight"])
        if weight is not None and weight != weight.quantize(HUNDREDTH):
            raise Invalid(
                "support_weight is not acceptable",
                {"support_weight": "a number that is not negative, with at most two places"},
            )
        values["support_weight"] = weight


# --- end of the support weight of a place ---


def _brought_back(
    db: Session, record: Any | None, values: dict[str, Any], within: Sequence[tuple[Any, str]]
) -> None:
    """Refuse to bring a place back while what it is in is retired.

    A place is retired only when nothing that is not retired is in it, and that would
    not hold for long if a room could be brought back in a building that stays retired.
    `within` is the fields of the place that name what it is in, each with its table.
    """
    if record is None or record.record_status != "retired" or "record_status" not in values:
        return
    for model, name in within:
        hid = values.get(name, getattr(record, name))
        holder = db.get(model, hid) if hid else None
        if holder is not None and holder.record_status == "retired":
            raise Invalid(
                f"{holder.name}, which it is in, is retired",
                {"record_status": f"bring {holder.name} back first: it is retired"},
            )


def _checked_region(db: Session, fields: dict[str, Any], region: Region | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    # Checked against the regions and sites beside it, so nobody else may be changing them.
    dialect.hold_other_writers(db)
    _name(fields, values, region)
    _code(fields, values, region)
    _texts(fields, values, region, (*SHIPPING, "notes"))
    _addresses(db, fields, values, region, (countries.SHIPPING,))
    _operator(db, fields, values, region)
    _status(fields, values)
    _links(fields, values, region)
    _support_weight(fields, values)
    if "parent_region_hid" in fields:
        parent_hid = fields["parent_region_hid"] or None
        if parent_hid is not None:
            _linked(db, Region, "parent_region_hid", parent_hid, region, "region")
            if region is not None:
                above = {one.hid for one in Atlas(db).region_line(parent_hid)}
                if region.hid in above:
                    raise Invalid(
                        "a region is never within itself",
                        {"parent_region_hid": ("this is the region itself, or a region within it")},
                    )
            beneath = _region_height(db, region.hid) if region is not None else 0
            if len(Atlas(db).region_line(parent_hid)) + 1 + beneath > MAX_REGION_DEPTH:
                raise Invalid(
                    "regions nest too deep",
                    {"parent_region_hid": f"regions nest at most {MAX_REGION_DEPTH} deep"},
                )
        values["parent_region_hid"] = parent_hid
    _brought_back(db, region, values, ((Region, "parent_region_hid"),))
    parent = values.get(
        "parent_region_hid", region.parent_region_hid if region is not None else None
    )
    key = values.get("name_key", region.name_key if region is not None else None)
    own = region.hid if region is not None else None
    if key is not None and ("name_key" in values or "parent_region_hid" in values):
        _sibling_regions(db, parent, key, own)
        # A path names one record: a site there must not answer to the same name.
        _sibling_sites(db, parent, key, None)
    _check_code(db, "region", Region, values, region)
    return values


def _checked_site(db: Session, fields: dict[str, Any], site: Site | None) -> dict[str, Any]:
    values: dict[str, Any] = {}
    dialect.hold_other_writers(db)
    _name(fields, values, site)
    _code(fields, values, site)
    _texts(fields, values, site, (*ADDRESS_FIELDS, *SHIPPING, "notes"))
    _addresses(db, fields, values, site, (countries.STREET, countries.SHIPPING))
    _same_as_address(fields, values, site)
    _operator(db, fields, values, site)
    _coordinates(fields, values, site)
    _time_zone(fields, values)
    _status(fields, values)
    _links(fields, values, site)
    _support_weight(fields, values)
    if "region_hid" in fields:
        _linked(db, Region, "region_hid", fields["region_hid"], site, "region")
        values["region_hid"] = fields["region_hid"]
    _brought_back(db, site, values, ((Region, "region_hid"),))
    region_hid = values.get("region_hid", site.region_hid if site is not None else None)
    key = values.get("name_key", site.name_key if site is not None else None)
    own = site.hid if site is not None else None
    if key is not None and ("name_key" in values or "region_hid" in values):
        _sibling_sites(db, region_hid, key, own)
        _sibling_regions(db, region_hid, key, None)
    _check_code(db, "site", Site, values, site)
    return values


def _region_height(db: Session, hid: str) -> int:
    """Return how many levels of regions there are beneath a region."""
    height, level = 0, [hid]
    while level and height <= MAX_REGION_DEPTH:
        level = list(db.scalars(select(Region.hid).where(Region.parent_region_hid.in_(level))))
        if level:
            height += 1
    return height


def _height(db: Session, hid: str) -> int:
    """Return how many levels of locations there are beneath a location."""
    height, level = 0, [hid]
    while level and height <= MAX_LOCATION_DEPTH:
        level = list(
            db.scalars(select(Location.hid).where(Location.parent_location_hid.in_(level)))
        )
        if level:
            height += 1
    return height


def _checked_location(
    db: Session, fields: dict[str, Any], location: Location | None
) -> dict[str, Any]:
    values: dict[str, Any] = {}
    dialect.hold_other_writers(db)
    _name(fields, values, location)
    _code(fields, values, location)
    _texts(fields, values, location, (*ADDRESS_FIELDS, *SHIPPING, "notes"))
    _addresses(db, fields, values, location, (countries.STREET, countries.SHIPPING))
    _same_as_address(fields, values, location)
    _operator(db, fields, values, location)
    _coordinates(fields, values, location)
    _status(fields, values)
    _links(fields, values, location)
    _support_weight(fields, values)
    if "kind" in fields:
        kind = records.clean(fields["kind"], "kind")
        values["kind"] = choices.checked(db, KIND_LIST, kind, "kind") if kind else None
    if "site_hid" in fields:
        if location is not None and fields["site_hid"] != location.site_hid:
            raise Invalid(
                "a location stays in its site",
                {"site_hid": "a location is not moved to another site; make it there"},
            )
        _linked(db, Site, "site_hid", fields["site_hid"], location, "site")
        values["site_hid"] = fields["site_hid"]
    site_hid = values.get("site_hid", location.site_hid if location is not None else None)
    if "parent_location_hid" in fields:
        parent_hid = fields["parent_location_hid"] or None
        if parent_hid is not None:
            name = "parent_location_hid"
            parent = _linked(db, Location, name, parent_hid, location, "location")
            if site_hid is None:
                # A new location that names what it is in is in that location's site.
                site_hid = values["site_hid"] = parent.site_hid
            if parent.site_hid != site_hid:
                raise Invalid(
                    "a location is within a location of the same site",
                    {name: "this location is in another site"},
                )
            above = Atlas(db).location_line(parent_hid)
            if location is not None and location.hid in {one.hid for one in above}:
                raise Invalid(
                    "a location is never within itself",
                    {name: "this is the location itself, or a location within it"},
                )
            beneath = _height(db, location.hid) if location is not None else 0
            if len(above) + 1 + beneath > MAX_LOCATION_DEPTH:
                raise Invalid(
                    "locations nest too deep",
                    {name: f"locations nest at most {MAX_LOCATION_DEPTH} deep within a site"},
                )
        values["parent_location_hid"] = parent_hid
    if site_hid is None:
        raise Invalid("a location is in a site", {"site_hid": "name the site it is in"})
    _brought_back(db, location, values, ((Location, "parent_location_hid"), (Site, "site_hid")))
    parent_hid = values.get(
        "parent_location_hid", location.parent_location_hid if location is not None else None
    )
    key = values.get("name_key", location.name_key if location is not None else None)
    if key is not None and ("name_key" in values or "parent_location_hid" in values):
        twin = db.scalar(
            select(Location).where(
                Location.site_hid == site_hid,
                Location.parent_location_hid.is_(None)
                if parent_hid is None
                else Location.parent_location_hid == parent_hid,
                Location.name_key == key,
                Location.hid != (location.hid if location is not None else ""),
            )
        )
        if twin is not None:
            raise _taken("location", twin)
    _check_code(db, "location", Location, values, location, Location.site_hid == site_hid)
    return values


CHECKS: dict[str, Any] = {
    REGION: (_checked_region, REGION_FIELDS),
    SITE: (_checked_site, SITE_FIELDS),
    LOCATION: (_checked_location, LOCATION_FIELDS),
}
REQUIRED: dict[str, tuple[str, ...]] = {
    REGION: ("name",),
    SITE: ("name", "region_hid"),
    LOCATION: ("name",),
}


# --- changing ------------------------------------------------------------------------


def create_place(db: Session, context: AuditContext, level: str, fields: dict[str, Any]) -> Any:
    """Create a region, a site or a location."""
    labels = fields.pop("tags", None) or []
    check, names = CHECKS[level]
    record = MODELS[level](**check(db, {**dict.fromkeys(REQUIRED[level]), **fields}, None))
    records.created(
        db,
        context,
        level,
        record,
        names,
        then=lambda: tags.set_labels(db, level, record.hid, labels),
    )
    return record


def update_place(
    db: Session,
    context: AuditContext,
    level: str,
    hid: str,
    row_version: int,
    fields: dict[str, Any],
) -> Any:
    """Change a region, a site or a location.

    Giving a site another region moves it, and giving a region another parent moves the
    region with everything in it: one change of one record, and one audit event. The
    paths and what is inherited follow by themselves, because neither is stored.
    """
    record = get_place(db, level, hid).record
    records.refuse_stale(record, row_version)
    has_tags = "tags" in fields
    labels = fields.pop("tags", None) or []
    check, _ = CHECKS[level]
    values = check(db, fields, record)
    tag_change = tags.set_labels(db, level, hid, labels) if has_tags else []
    opened = values.get("record_status") == "active" and record.record_status != "active"
    # A place brought back says its name again (P-310).
    back = addresses.standing_still(db, record, values)
    records.apply(db, context, level, record, row_version, values, tag_change + back)
    if opened:
        # What is planned for a place that is thereby in use is moved in. The module
        # that knows items and groups is fetched here: they are built on places.
        from hirdir.domain import moves

        moves.move_in(db, context)
    return record


def in_use(atlas: Atlas, location: Location) -> bool:
    """Say whether a location is in use: it is active, and so is everything it is in,
    the locations above it, its site and the regions above that."""
    chain = atlas.chain(Place("location", location))
    return all(one.record.record_status == "active" for one in chain)


def checked_plan(db: Session, hid: str, field_: str = "planned_location_hid") -> str:
    """Return a location that an item or a group is planned to go to, refusing one that
    there is not, one that is retired, and one that is in use already."""
    # Checked against the place, which nobody may be opening or retiring meanwhile.
    dialect.hold_other_writers(db)
    atlas = Atlas(db)
    location = atlas.location(hid)
    if location is None:
        raise Invalid("there is no such location", {field_: f"there is no location {hid}"})
    if location.record_status == "retired":
        raise Invalid("the location is retired", {field_: "this location is retired"})
    if in_use(atlas, location):
        raise Invalid(
            "the location is in use already",
            {field_: "this place is active: give it as the location, and it is there"},
        )
    return hid


def _count(db: Session, model: Any, *where: Any) -> int:
    return db.scalar(select(func.count()).select_from(model).where(*where)) or 0


def _within_it(db: Session, place: Place) -> list[str]:
    """Return what is in a place and is not retired, in words, for a refusal."""
    hid = place.hid
    found: list[tuple[int, str]] = []
    if place.level == REGION:
        found.append(
            (
                _count(db, Region, Region.parent_region_hid == hid, _live(Region)),
                "regions",
            )
        )
        found.append((_count(db, Site, Site.region_hid == hid, _live(Site)), "sites"))
    elif place.level == SITE:
        found.append((_count(db, Location, Location.site_hid == hid, _live(Location)), "locations"))
    else:
        found.append(
            (
                _count(db, Location, Location.parent_location_hid == hid, _live(Location)),
                "locations",
            )
        )
        in_hand = Item.lifecycle_state.is_(None) | Item.lifecycle_state.not_in(OUT_OF_HANDS)
        found.append((_count(db, Item, Item.location_hid == hid, _live(Item), in_hand), "items"))
        found.append(
            (
                _count(db, Item, Item.planned_location_hid == hid, _live(Item)),
                "planned items",
            )
        )
        found.append(
            (
                _count(
                    db,
                    DeviceGroup,
                    DeviceGroup.planned_location_hid == hid,
                    _live(DeviceGroup),
                ),
                "planned groups",
            )
        )
        found.append(
            (
                _count(db, DeviceGroup, DeviceGroup.location_hid == hid, _live(DeviceGroup)),
                "device groups",
            )
        )
        # A circuit that is not retired with a side there (P-147).
        found.append(
            (
                _count(
                    db,
                    Circuit,
                    or_(Circuit.a_location_hid == hid, Circuit.z_location_hid == hid),
                    _live(Circuit),
                ),
                "circuits",
            )
        )
    one = {"regions": "region", "sites": "site", "locations": "location", "items": "item"}
    one["circuits"] = "circuit"
    one.update({"device groups": "device group", "planned items": "item planned for it"})
    one["planned groups"] = "device group planned for it"
    many = {
        "planned items": "items planned for it",
        "planned groups": "device groups planned for it",
    }
    return [
        f"{count} {one[what] if count == 1 else many.get(what, what)}"
        for count, what in found
        if count
    ]


def _live(model: Any) -> Any:
    return model.record_status != "retired"


def retire_place(db: Session, context: AuditContext, level: str, hid: str, row_version: int) -> Any:
    """Retire a region, a site or a location that nothing is in any more."""
    dialect.hold_other_writers(db)
    place = get_place(db, level, hid)
    record = place.record
    records.refuse_stale(record, row_version)
    if record.record_status != "retired":
        inside = _within_it(db, place)
        if inside:
            raise Conflict(
                f"{record.name} still holds {', '.join(inside)} not retired; "
                "move or retire what is in it first"
            )
    retired = {"record_status": "retired"}
    # The name that goes out of service is said in its event (P-310).
    known = addresses.standing_still(db, record, retired)
    records.apply(db, context, level, record, row_version, retired, known, action="retire")
    return record


# --- the countries and states that no list holds (P-321) -----------------------------


@dataclass(frozen=True)
class Unlisted:
    """A country or a state of an address of a place that no list holds: `set` is
    `street` or `shipping`, and `field` the field of the place that holds the value."""

    level: Level
    hid: str
    name: str
    path: str
    record_status: str
    set: str
    field: str
    value: str


def unlisted_addresses(db: Session) -> list[Unlisted]:
    """Return each country and state that the street address or the shipping set of a
    region, a site or a location holds and no list holds, by the path of the place, the
    street address first: what the upgrade to `0019` kept as it was typed, for a person to
    choose. The retired and the drafts are among them."""
    lists = countries.Lists.read(db)
    atlas = Atlas(db)
    held: list[tuple[Level, str, str, str, str]] = []
    for level in LEVELS:
        model, prefixes = MODELS[level], countries.PREFIXES[level]
        names = [f"{prefix}{name}" for prefix in prefixes for name in ADDRESS_FIELDS]
        either = or_(
            *(
                getattr(model, f"{prefix}{name}").is_not(None)
                for prefix in prefixes
                for name in ("country", "state")
            )
        )
        rows = db.execute(
            select(model.hid, *(getattr(model, name) for name in names)).where(either)
        )
        for hid, *row in rows:
            values = dict(zip(names, row, strict=True))
            for prefix in prefixes:
                which = "shipping" if prefix else "street"
                held.extend(
                    (level, hid, which, name, value)
                    for name, value in lists.unlisted(values, prefix)
                )
    atlas.read_sites(hid for level, hid, *_ in held if level == SITE)
    atlas.read_locations(hid for level, hid, *_ in held if level == LOCATION)
    found = []
    for level, hid, which, name, value in held:
        record: Any = (
            atlas.regions.get(hid)
            if level == REGION
            else atlas.site(hid)
            if level == SITE
            else atlas.location(hid)
        )
        found.append(
            Unlisted(
                level=level,
                hid=hid,
                name=record.name,
                path=atlas.path(Place(level, record)),
                record_status=record.record_status,
                set=which,
                field=name,
                value=value,
            )
        )
    found.sort(key=lambda one: (records.key(one.path), one.hid, one.set != "street", one.field))
    return found


# --- what a place has in force ---------------------------------------------------------


@dataclass(frozen=True)
class RoleContacts:
    """The contacts of a place for one role, and the level they came from."""

    role: str
    label: str
    source: str
    source_hid: str | None
    source_path: str | None
    stopped: bool
    contacts: list[tuple[ContactAssignment, Contact]] = field(default_factory=list)
    # The nearest level above the source that has contacts for the role too.
    overrides_hid: str | None = None
    overrides_path: str | None = None


@dataclass(frozen=True)
class Inherited:
    """A value in force for a place, and the level it came from."""

    value: Any
    source: str
    source_hid: str | None
    source_path: str | None
    # The nearest level above the source that has one too: what this one overrides.
    overrides_hid: str | None = None
    overrides_path: str | None = None
    # A shipping address that is the street address of the level it came from.
    same_as_address: bool = False


@dataclass(frozen=True)
class InForce:
    """What a place has in force: its contacts by role, and where deliveries go."""

    level: str
    hid: str
    path: str
    contacts: list[RoleContacts]
    ship_address: Inherited
    ship_instructions: Inherited
    # The operator of what is here and has none from elsewhere: the HID of the label.
    operator: Inherited = field(default_factory=lambda: NOWHERE)


NOWHERE = Inherited(None, "none", None, None)


def _source(place: Place, asked: Place) -> str:
    return "own" if place.hid == asked.hid else place.level


def contacts_in_force(
    db: Session, places: Sequence[Place], atlas: Atlas | None = None
) -> dict[str, list[RoleContacts]]:
    """Return the contacts each of the places has in force, by its HID: one entry for
    each role of the `contact_role` list, with the level it came from.

    For a role, the first level that has any assignment supplies all of its contacts,
    and a level whose assignment says "none here, and do not look further up" supplies
    none and ends the search. The places are read together, so that the sides of a
    page of circuits cost a handful of statements and not a handful each.
    """
    atlas = atlas or Atlas(db)
    chains = {place.hid: atlas.chain(place) for place in places}
    paths = {one.hid: atlas.path(one) for chain in chains.values() for one in chain}
    columns = {
        REGION: ContactAssignment.region_hid,
        SITE: ContactAssignment.site_hid,
        LOCATION: ContactAssignment.location_hid,
    }
    assigned: dict[tuple[str, str], list[tuple[ContactAssignment, Contact | None]]] = {}
    for level, column in columns.items():
        hids = sorted({one.hid for chain in chains.values() for one in chain if one.level == level})
        for start in range(0, len(hids), 500):
            rows = db.execute(
                select(ContactAssignment, Contact)
                .outerjoin(Contact, Contact.hid == ContactAssignment.contact_hid)
                .where(column.in_(hids[start : start + 500]))
                .order_by(ContactAssignment.priority, Contact.name_key, ContactAssignment.hid)
            )
            for assignment, contact in rows:
                assigned.setdefault((getattr(assignment, column.key), assignment.role), []).append(
                    (assignment, contact)
                )
    listed = [(choice.value, choice.label) for choice in choices.list_choices(db, ROLE_LIST)]
    known = {value for value, _ in listed}
    # A role that is assigned and is of the list no longer, by the place it is assigned at.
    unlisted: dict[str, set[str]] = {}
    for hid, role in assigned:
        if role not in known:
            unlisted.setdefault(hid, set()).add(role)
    found: dict[str, list[RoleContacts]] = {}
    for place in places:
        chain = chains[place.hid]
        roles = listed + sorted(
            {(role, role) for one in chain for role in unlisted.get(one.hid, ())}
        )
        by_role: list[RoleContacts] = []
        for role, label in roles:
            having = [one for one in chain if assigned.get((one.hid, role))]
            if not having:
                by_role.append(RoleContacts(role, label, "none", None, None, False))
                continue
            one, here = having[0], assigned[having[0].hid, role]
            above = having[1] if len(having) > 1 else None
            by_role.append(
                RoleContacts(
                    role,
                    label,
                    _source(one, place),
                    one.hid,
                    paths[one.hid],
                    stopped=any(assignment.stop_inheritance for assignment, _ in here),
                    contacts=[
                        (assignment, contact) for assignment, contact in here if contact is not None
                    ],
                    overrides_hid=above.hid if above is not None else None,
                    overrides_path=paths[above.hid] if above is not None else None,
                )
            )
        found[place.hid] = by_role
    return found


def effective(db: Session, place: Place) -> InForce:
    """Return what a place has in force, each thing with the level it came from.

    Its contacts are resolved for each role as `contacts_in_force` says. The shipping
    address is taken whole from the nearest record that has one, of its own or as its
    street address, and the shipping instructions likewise by themselves. Each says
    which level above it overrides.
    """
    atlas = Atlas(db)
    chain = atlas.chain(place)
    paths = {one.hid: atlas.path(one) for one in chain}
    by_role = contacts_in_force(db, [place], atlas)[place.hid]

    def address(one: Place) -> tuple[dict[str, Any], bool] | None:
        """Return the shipping address a level has, and whether it is its street address."""
        if getattr(one.record, SAME, False):
            return {name: getattr(one.record, name) for name in ADDRESS_FIELDS}, True
        held: dict[str, Any] = {
            name.removeprefix("ship_"): getattr(one.record, name) for name in SHIP_FIELDS
        }
        return (held, False) if any(value is not None for value in held.values()) else None

    gone = set(db.scalars(select(Operator.hid).where(Operator.record_status == "retired")))

    def operator(one: Place) -> tuple[str, bool] | None:
        """Return the operator a level has, passing over one that is retired."""
        held = one.record.operator_hid
        return (held, False) if held is not None and held not in gone else None

    def instructions(one: Place) -> tuple[str, bool] | None:
        said = one.record.ship_instructions
        return (said, False) if said is not None else None

    def nearest(has: Any) -> Inherited:
        having = [(one, found) for one in chain if (found := has(one)) is not None]
        if not having:
            return NOWHERE
        (one, (value, same)), above = having[0], having[1][0] if len(having) > 1 else None
        return Inherited(
            value,
            _source(one, place),
            one.hid,
            paths[one.hid],
            overrides_hid=above.hid if above is not None else None,
            overrides_path=paths[above.hid] if above is not None else None,
            same_as_address=same,
        )

    return InForce(
        level=place.level,
        hid=place.hid,
        path=paths[place.hid],
        contacts=by_role,
        ship_address=nearest(address),
        ship_instructions=nearest(instructions),
        operator=nearest(operator),
    )
