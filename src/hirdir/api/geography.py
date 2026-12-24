"""The routes of geography and of contacts: regions, sites, locations, the tree of
them, what a place has in force, contacts and their assignments."""

from typing import Annotated, Any

from fastapi import APIRouter, Query

from hirdir.api import lists, schemas, shapes, views
from hirdir.api import records as r
from hirdir.api.deps import Admin, Audit, Db, Inventory, Viewer
from hirdir.api.idempotent import IdempotentRoute
from hirdir.api.lists import DEFAULT_LIMIT, Limit, Listed, Offset
from hirdir.api.routes import RETIRING
from hirdir.api.schemas import Page
from hirdir.domain import contacts, countries, geography, moves, operators, people
from hirdir.io import fields, filters, operated, places

regions = APIRouter(prefix="/regions", tags=["Geography"], route_class=IdempotentRoute)
sites = APIRouter(prefix="/sites", tags=["Geography"], route_class=IdempotentRoute)
locations = APIRouter(prefix="/locations", tags=["Geography"], route_class=IdempotentRoute)
tree = APIRouter(prefix="/geography", tags=["Geography"])
contact_routes = APIRouter(prefix="/contacts", tags=["People"], route_class=IdempotentRoute)
operator_routes = APIRouter(prefix="/operators", tags=["People"], route_class=IdempotentRoute)
assignments = APIRouter(prefix="/contact-assignments", tags=["People"], route_class=IdempotentRoute)
# The lists of countries and states an address takes its own from (P-321).
country_routes = APIRouter(prefix="/countries", tags=["Geography"], route_class=IdempotentRoute)
state_routes = APIRouter(prefix="/states", tags=["Geography"], route_class=IdempotentRoute)
place_routes = APIRouter(prefix="/places", tags=["Geography"])


def _changes(body: r.Model) -> dict:
    return body.model_dump(exclude={"row_version"}, exclude_unset=True)


def _page(items: list[Any], total: int, listed: lists.ListRequest, model: Any) -> Any:
    return lists.narrowed(
        Page(items=items, total=total, limit=listed.limit, offset=listed.offset), listed, model
    )


def _effective(db: Db, level: str, hid: str) -> r.PlaceEffective:
    return shapes.effective_out(db, geography.effective(db, geography.get_place(db, level, hid)))


def _opening(db: Db, level: str, hid: str) -> r.OpeningOut:
    place = geography.get_place(db, level, hid)
    found = moves.opening(db, place)
    atlas = geography.Atlas(db)
    waits = found.waits_for
    # The status is read as the model has it, and checked against the shape's own list.
    return r.OpeningOut.model_validate(
        {
            "level": place.level,
            "hid": place.hid,
            "path": atlas.path(place),
            "record_status": found.record_status,
            "moves_now": waits is None,
            "waits_for": None
            if waits is None
            else r.PlaceRef(hid=waits.hid, name=waits.record.name, path=atlas.path(waits)),
            "waits_for_level": None if waits is None else waits.level,
            "items": found.items,
            "device_groups": found.device_groups,
            "records_changed": found.changed,
        }
    )


# --- regions -------------------------------------------------------------------------


@regions.get("")
def list_regions(_: Viewer, db: Db, listed: Listed) -> Page[r.RegionOut]:
    """List regions, by name unless a sort says otherwise."""
    page, total = lists.read(db, fields.REGIONS, listed)
    return _page(shapes.regions_out(db, page), total, listed, r.RegionOut)


@regions.post("", status_code=201)
def create_region(body: r.RegionCreate, _: Inventory, context: Audit, db: Db) -> r.RegionOut:
    """Create a region: at the top, or within another."""
    made = geography.create_place(db, context, geography.REGION, body.model_dump())
    return shapes.place_out(db, geography.REGION, made)


@regions.get("/{hid}")
def get_region(hid: str, _: Viewer, db: Db) -> r.RegionOut:
    """Return one region."""
    return shapes.place_out(db, geography.REGION, geography.get_region(db, hid))


@regions.patch("/{hid}")
def update_region(
    hid: str, body: r.RegionPatch, _: Inventory, context: Audit, db: Db
) -> r.RegionOut:
    """Change a region. Given another parent, it moves with everything in it: the paths
    and what is inherited follow at once, and no other record is written to."""
    changed = geography.update_place(
        db, context, geography.REGION, hid, body.row_version, _changes(body)
    )
    return shapes.place_out(db, geography.REGION, changed)


@regions.post("/{hid}/retire")
def retire_region(
    hid: str, body: r.RowVersion, _: Inventory, context: Audit, db: Db
) -> r.RegionOut:
    """Retire a region that no region or site that is not retired is in."""
    retired = geography.retire_place(db, context, geography.REGION, hid, body.row_version)
    return shapes.place_out(db, geography.REGION, retired)


@regions.get("/{hid}/effective")
def region_effective(hid: str, _: Viewer, db: Db) -> r.PlaceEffective:
    """Return what a region has in force: its contacts for each role and its shipping
    address and instructions, each with the level it came from."""
    return _effective(db, geography.REGION, hid)


@regions.get("/{hid}/opening")
def region_opening(hid: str, _: Viewer, db: Db) -> r.OpeningOut:
    """Say what making a region active would bring about, before it is made: how many
    items and device groups that are planned for places in it would move in."""
    return _opening(db, geography.REGION, hid)


# --- sites ---------------------------------------------------------------------------


@sites.get("")
def list_sites(_: Viewer, db: Db, listed: Listed) -> Page[r.SiteOut]:
    """List sites, by name unless a sort says otherwise."""
    page, total = lists.read(db, fields.SITES, listed)
    return _page(shapes.sites_out(db, page), total, listed, r.SiteOut)


@sites.post("", status_code=201)
def create_site(body: r.SiteCreate, _: Inventory, context: Audit, db: Db) -> r.SiteOut:
    """Create a site in a region."""
    made = geography.create_place(db, context, geography.SITE, body.model_dump())
    return shapes.place_out(db, geography.SITE, made)


@sites.get("/{hid}")
def get_site(hid: str, _: Viewer, db: Db) -> r.SiteOut:
    """Return one site."""
    return shapes.place_out(db, geography.SITE, geography.get_site(db, hid))


@sites.patch("/{hid}")
def update_site(hid: str, body: r.SitePatch, _: Inventory, context: Audit, db: Db) -> r.SiteOut:
    """Change a site. Given another region, it moves: the paths of its locations, what
    they inherit and the totals of both regions follow at once. It is one change of one
    record, and no item is written to."""
    changed = geography.update_place(
        db, context, geography.SITE, hid, body.row_version, _changes(body)
    )
    return shapes.place_out(db, geography.SITE, changed)


@sites.post("/{hid}/retire")
def retire_site(hid: str, body: r.RowVersion, _: Inventory, context: Audit, db: Db) -> r.SiteOut:
    """Retire a site that no location that is not retired is in."""
    retired = geography.retire_place(db, context, geography.SITE, hid, body.row_version)
    return shapes.place_out(db, geography.SITE, retired)


@sites.get("/{hid}/effective")
def site_effective(hid: str, _: Viewer, db: Db) -> r.PlaceEffective:
    """Return what a site has in force, each thing with the level it came from."""
    return _effective(db, geography.SITE, hid)


@sites.get("/{hid}/opening")
def site_opening(hid: str, _: Viewer, db: Db) -> r.OpeningOut:
    """Say what making a site active would bring about, before it is made."""
    return _opening(db, geography.SITE, hid)


# --- locations -----------------------------------------------------------------------


def _locations_page(db: Db, listed: lists.ListRequest) -> Page[r.LocationOut]:
    page, total = lists.read(db, fields.LOCATIONS, listed)
    return _page(shapes.locations_out(db, page), total, listed, r.LocationOut)


@locations.get("")
def list_locations(_: Viewer, db: Db, listed: Listed) -> Page[r.LocationOut]:
    """List locations, by site and name unless a sort says otherwise."""
    return _locations_page(db, listed)


@locations.post("/query")
def query_locations(body: r.ListQuery, _: Viewer, db: Db) -> Page[r.LocationOut]:
    """List locations, with the filter and sort in the body."""
    return _locations_page(db, lists.from_body(body))


@locations.post("", status_code=201)
def create_location(body: r.LocationCreate, _: Inventory, context: Audit, db: Db) -> r.LocationOut:
    """Create a location: in a site, or within another location of one."""
    made = geography.create_place(
        db, context, geography.LOCATION, body.model_dump(exclude_unset=True)
    )
    return shapes.place_out(db, geography.LOCATION, made)


@locations.get("/{hid}")
def get_location(hid: str, _: Viewer, db: Db) -> r.LocationOut:
    """Return one location."""
    return shapes.place_out(db, geography.LOCATION, geography.get_location(db, hid))


@locations.patch("/{hid}")
def update_location(
    hid: str, body: r.LocationPatch, _: Inventory, context: Audit, db: Db
) -> r.LocationOut:
    """Change a location. It is moved within its site by giving it another parent."""
    changed = geography.update_place(
        db, context, geography.LOCATION, hid, body.row_version, _changes(body)
    )
    return shapes.place_out(db, geography.LOCATION, changed)


@locations.post("/{hid}/retire")
def retire_location(
    hid: str, body: r.RowVersion, _: Inventory, context: Audit, db: Db
) -> r.LocationOut:
    """Retire a location that nothing that is not retired is in: no location, no item
    and no device group."""
    retired = geography.retire_place(db, context, geography.LOCATION, hid, body.row_version)
    return shapes.place_out(db, geography.LOCATION, retired)


@locations.get("/{hid}/opening")
def location_opening(hid: str, _: Viewer, db: Db) -> r.OpeningOut:
    """Say what making a location active would bring about, before it is made."""
    return _opening(db, geography.LOCATION, hid)


@locations.get("/{hid}/effective")
def location_effective(hid: str, _: Viewer, db: Db) -> r.PlaceEffective:
    """Return what a location has in force: its contacts for each role and its shipping
    address and instructions, each with the level it came from."""
    return _effective(db, geography.LOCATION, hid)


# --- the tree ------------------------------------------------------------------------


@tree.get("/tree")
def geography_tree(
    _: Viewer,
    db: Db,
    filter_: Annotated[
        str,
        Query(
            alias="filter",
            max_length=filters.MAX_FILTER_LENGTH,
            description="A filter of the item list, in the short form or as JSON.",
        ),
    ] = "",
    root: Annotated[
        str | None,
        Query(
            max_length=2000,
            description="The HID or the path of a region, site or location to start from.",
        ),
    ] = None,
    locations_: Annotated[
        bool,
        Query(alias="locations", description="False stops at the sites."),
    ] = True,
    include_archived: Annotated[
        bool, Query(description="Retired places, and retired and archived items, as well.")
    ] = False,
    include_drafts: Annotated[bool, Query(description="Draft places and items as well.")] = False,
) -> r.GeographyTree:
    """Return the regions, their sites and the locations within them as one tree, each
    with the items and the components at or beneath it.

    The counts are of the view the item list shows for the same filter. The roots,
    `unplaced` and `hidden` add up to `totals`.
    """
    found = places.tree(
        db,
        filter_=filter_,
        root=root,
        locations=locations_,
        include_archived=include_archived,
        include_drafts=include_drafts,
    )
    return r.GeographyTree.model_validate(found)


# --- contacts ------------------------------------------------------------------------


@contact_routes.get("")
def list_contacts(_: Viewer, db: Db, listed: Listed) -> Page[r.ContactOut]:
    """List contacts, by name unless a sort says otherwise."""
    page, total = lists.read(db, fields.CONTACTS, listed)
    return _page(shapes.contacts_out(db, page), total, listed, r.ContactOut)


@contact_routes.post("", status_code=201)
def create_contact(body: r.ContactCreate, _: Inventory, context: Audit, db: Db) -> r.ContactOut:
    """Create a contact: a person, or a shared mailbox."""
    made = contacts.create_contact(db, context, body.model_dump())
    return shapes.contacts_out(db, [made])[0]


@contact_routes.get("/{hid}")
def get_contact(hid: str, _: Viewer, db: Db) -> r.ContactOut:
    """Return one contact."""
    return shapes.contacts_out(db, [contacts.get_contact(db, hid)])[0]


@contact_routes.get("/{hid}/uses")
def contact_uses(hid: str, _: Viewer, db: Db) -> r.ContactUses:
    """List every record that names a contact, by kind, with the role it has there
    (P-205): at most 100 of each kind, by what each is known by, and how many in all."""
    found = contacts.named_by(db, hid, contacts.MAX_NAMED)
    return r.ContactUses(
        contact_hid=hid,
        total=sum(one.total for one in found.values()),
        **{kind: r.NamedRecords.model_validate(one) for kind, one in found.items()},
    )


@contact_routes.patch("/{hid}")
def update_contact(
    hid: str, body: r.ContactPatch, principal: Inventory, context: Audit, db: Db
) -> r.ContactOut:
    """Change a contact. Every place and owner it is assigned to shows the change at
    once. A retired contact is brought back, by `record_status`, by an Admin alone: a
    `403` for any other role (P-298)."""
    changed = contacts.update_contact(
        db, context, hid, body.row_version, _changes(body), principal.role
    )
    return shapes.contacts_out(db, [changed])[0]


@contact_routes.get("/{hid}/linked")
def contact_linked(hid: str, _: Viewer, db: Db) -> schemas.Person:
    """Return the person a contact is: itself, the user it is and the operators it
    stands behind, the retired among them, marked so (P-297). Every role reads it."""
    return views.person_out(db, people.of_contact(db, hid))


def _retire(
    db: Db, context: Audit, principal: Inventory, kind: str, hid: str, body: schemas.Retirement
) -> None:
    people.retire(
        db,
        context,
        principal.role,
        kind,
        hid,
        body.row_version,
        body.linked.model_dump() if body.linked else None,
    )


@contact_routes.post("/{hid}/retire", responses=RETIRING)
def retire_contact(
    hid: str, body: schemas.Retirement, principal: Inventory, context: Audit, db: Db
) -> r.ContactOut:
    """Retire a contact. Its assignments stay, and show it as retired. `linked` says
    what becomes of its user and of each operator it stands behind: a contact is not
    retired while its account or a label stands on it (P-297). One that retires the
    user is an Admin's."""
    _retire(db, context, principal, people.CONTACT, hid, body)
    return shapes.contacts_out(db, [contacts.get_contact(db, hid)])[0]


# --- operators -----------------------------------------------------------------------


@operator_routes.get("")
def list_operators(_: Viewer, db: Db, listed: Listed) -> Page[r.OperatorOut]:
    """List operators, by label unless a sort says otherwise."""
    page, total = lists.read(db, fields.OPERATORS, listed)
    return _page(shapes.operators_out(db, page), total, listed, r.OperatorOut)


@operator_routes.post("", status_code=201)
def create_operator(body: r.OperatorCreate, _: Inventory, context: Audit, db: Db) -> r.OperatorOut:
    """Create an operator: a short label, with somebody behind it or open."""
    made = operators.create_operator(db, context, body.model_dump())
    return shapes.operators_out(db, [made])[0]


@operator_routes.get("/{hid}/assignments")
def operator_assignments(
    hid: str,
    _: Viewer,
    db: Db,
    include_drafts: bool = False,
    include_archived: bool = False,
) -> r.OperatorAssignments:
    """What an operator is on, and how: each place and group given it, the items that
    have it from each, what beneath each has it too and what is another's, and the items
    that have it as their own or from the item they are in. Every count comes with the
    filter of the item list that lists it (P-177)."""
    found = operated.operated(
        db,
        operators.get_operator(db, hid),
        include_drafts=include_drafts,
        include_archived=include_archived,
    )
    return shapes.operated_out(found)


@operator_routes.get("/{hid}")
def get_operator(hid: str, _: Viewer, db: Db) -> r.OperatorOut:
    """Return one operator."""
    return shapes.operators_out(db, [operators.get_operator(db, hid)])[0]


@operator_routes.patch("/{hid}")
def update_operator(
    hid: str, body: r.OperatorPatch, principal: Inventory, context: Audit, db: Db
) -> r.OperatorOut:
    """Change an operator. Given another contact, everything the label is on is handed
    over at once; given none, it is an open assignment. Nothing else is written to. A
    retired operator is brought back, by `record_status`, by an Admin alone: a `403`
    for any other role. It is not brought back onto a contact that is retired: a `409`
    on `record_status` that names the contact, which is brought back first or taken
    off the label, in the same change or before (P-298)."""
    changed = operators.update_operator(
        db, context, hid, body.row_version, _changes(body), principal.role
    )
    return shapes.operators_out(db, [changed])[0]


@operator_routes.get("/{hid}/linked")
def operator_linked(hid: str, _: Viewer, db: Db) -> schemas.Person:
    """Return the person behind an operator: its contact, the user that contact is and
    every operator of that contact, the retired among them, marked so (P-297). Every
    role reads it."""
    return views.person_out(db, people.of_operator(db, hid))


@operator_routes.post("/{hid}/retire", responses=RETIRING)
def retire_operator(
    hid: str, body: schemas.Retirement, principal: Inventory, context: Audit, db: Db
) -> r.OperatorOut:
    """Release what an operator is on: retired, the label stands for nothing, and each
    thing it was on has the operator of the next level up, or none. `linked` says what
    becomes of its contact, of the user that contact is and of the other operators of
    that contact (P-297). One that retires the user is an Admin's."""
    _retire(db, context, principal, people.OPERATOR, hid, body)
    return shapes.operators_out(db, [operators.get_operator(db, hid)])[0]


# --- contact assignments -------------------------------------------------------------


@assignments.get("")
def list_assignments(_: Viewer, db: Db, listed: Listed) -> Page[r.AssignmentOut]:
    """List contact assignments: those of one place with `region_hid`, `site_hid` or
    `location_hid` in the filter, those of one contact with `contact_hid`."""
    page, total = lists.read(db, fields.CONTACT_ASSIGNMENTS, listed)
    return _page(shapes.assignments_out(db, page), total, listed, r.AssignmentOut)


@assignments.post("", status_code=201)
def create_assignment(
    body: r.AssignmentCreate, _: Inventory, context: Audit, db: Db
) -> r.AssignmentOut:
    """Assign a contact to a region, a site or a location in a role.

    With no contact and `stop_inheritance` set, the place says that it has nobody in
    that role, and nothing above it is looked at.
    """
    made = contacts.create_assignment(db, context, body.model_dump(exclude_unset=True))
    return shapes.assignments_out(db, [made])[0]


@assignments.post("/order")
def order_assignments(
    body: r.AssignmentsOrder, _: Inventory, context: Audit, db: Db
) -> list[r.AssignmentOut]:
    """Put the contacts of one place in one role in another order, all of them in one
    change. A list that has changed since it was read is a `409`, and nothing is written.
    Contacts that the place has from a level above are not in its list."""
    place = body.model_dump(exclude={"rows"})
    ordered = contacts.order_assignments(db, context, place, shapes.placed(body.rows))
    return shapes.assignments_out(db, list(ordered))


@assignments.get("/{hid}")
def get_assignment(hid: str, _: Viewer, db: Db) -> r.AssignmentOut:
    """Return one contact assignment."""
    return shapes.assignments_out(db, [contacts.get_assignment(db, hid)])[0]


@assignments.patch("/{hid}")
def update_assignment(
    hid: str, body: r.AssignmentPatch, _: Inventory, context: Audit, db: Db
) -> r.AssignmentOut:
    """Change the role, the priority or the contact of an assignment."""
    changed = contacts.update_assignment(db, context, hid, body.row_version, _changes(body))
    return shapes.assignments_out(db, [changed])[0]


@assignments.delete("/{hid}", status_code=204)
def delete_assignment(hid: str, _: Inventory, context: Audit, db: Db) -> None:
    """Remove an assignment. The audit event of the removal holds what it was."""
    contacts.delete_assignment(db, context, hid)


# --- the lists of countries and states (P-318, P-321) ---------------------------------


@country_routes.get("")
def list_countries(_: Viewer, db: Db) -> list[r.CountryOut]:
    """List the countries an address may be in, as a form offers them: the United States
    first, however it is named, then the rest by name."""
    return [r.CountryOut.model_validate(one) for one in countries.list_countries(db)]


@country_routes.post("", status_code=201)
def create_country(body: r.CountryCreate, principal: Admin, context: Audit, db: Db) -> r.CountryOut:
    """Add a country: its ISO 3166-1 code, given in any case and kept in capitals, and
    its name, each unique without regard to case."""
    made = countries.create_country(db, context, body.model_dump(), principal.role)
    return r.CountryOut.model_validate(made)


@country_routes.patch("/{hid}")
def update_country(
    hid: str, body: r.CountryPatch, principal: Admin, context: Audit, db: Db
) -> r.CountryOut:
    """Rename a country, or give it another code where no address holds the one it has:
    its states go with it. The United States keeps `US`."""
    changed = countries.update_country(
        db, context, hid, body.row_version, _changes(body), principal.role
    )
    return r.CountryOut.model_validate(changed)


@country_routes.delete("/{hid}", status_code=204)
def delete_country(hid: str, principal: Admin, context: Audit, db: Db) -> None:
    """Remove a country that no address holds, with its states, none of which any
    address holds either, in one change; each removal is audited, and the country's
    event names the states removed with it. The United States is not removed."""
    countries.delete_country(db, context, hid, principal.role)


@state_routes.get("")
def list_states(
    _: Viewer,
    db: Db,
    country: Annotated[
        str,
        Query(
            max_length=100,
            description="One country's states, the country by its code or its name. "
            "Left out, the states of every country, each country's together in the order "
            "of `GET /countries`.",
        ),
    ] = "",
) -> list[r.StateOut]:
    """List the states of a country by name, or of every country."""
    return [r.StateOut.model_validate(one) for one in countries.list_states(db, country)]


@state_routes.post("", status_code=201)
def create_state(body: r.StateCreate, principal: Admin, context: Audit, db: Db) -> r.StateOut:
    """Add a state to a country of the list: the part of its ISO 3166-2 code after the
    hyphen, kept in capitals, and its name, each unique within the country."""
    made = countries.create_state(db, context, body.model_dump(), principal.role)
    return r.StateOut.model_validate(made)


@state_routes.patch("/{hid}")
def update_state(
    hid: str, body: r.StatePatch, principal: Admin, context: Audit, db: Db
) -> r.StateOut:
    """Rename a state, or give it another code where no address holds the one it has.
    Its country is not changed."""
    changed = countries.update_state(
        db, context, hid, body.row_version, _changes(body), principal.role
    )
    return r.StateOut.model_validate(changed)


@state_routes.delete("/{hid}", status_code=204)
def delete_state(hid: str, principal: Admin, context: Audit, db: Db) -> None:
    """Remove a state that no address holds. Audited."""
    countries.delete_state(db, context, hid, principal.role)


@place_routes.get("/unlisted-addresses")
def unlisted_addresses(
    _: Viewer, db: Db, limit: Limit = DEFAULT_LIMIT, offset: Offset = 0
) -> Page[r.UnlistedAddress]:
    """List each country and state of the street address or the shipping set of a
    region, a site or a location that no list holds, a row to each, by the path of the
    place: what the upgrade to 0.9.18 kept as it was typed, for a person to choose. The
    retired and the drafts are among them."""
    found = geography.unlisted_addresses(db)
    return Page(
        items=[r.UnlistedAddress.model_validate(one) for one in found[offset : offset + limit]],
        total=len(found),
        limit=limit,
        offset=offset,
    )


ROUTERS = (
    regions,
    sites,
    locations,
    tree,
    contact_routes,
    operator_routes,
    assignments,
    country_routes,
    state_routes,
    place_routes,
)
