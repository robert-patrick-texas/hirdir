"""No statement of a list or a report comes near the depth SQLite allows (P-343).

SQLite counts each time a statement names a table that is worked out for it, a common
table expression, against the depth it allows an expression, 1,000, and a table that
names others counts for each of them again: from 3.54.1 a statement over it is refused
as "VIEWs and/or subqueries nested too deep". The walks of what an item has from above
are such tables. Here the heaviest lists and reports are asked with less depth allowed
than SQLite allows, on an inventory where something runs on a host, so that the step
through the host is written: a statement that grows towards the limit fails here first.
An older SQLite counts no table, and holds a statement to these depths all the same.
"""

import re
import sqlite3
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.dialects import sqlite as sqlite_dialect

from hirdir.config import Config
from hirdir.db.engine import make_engine, make_sessions
from hirdir.db.models import Item
from hirdir.io import fields, filters, hosted, listing, reports
from tests.api.inventory import Maker
from tests.api.test_hosting import Lab

# What SQLite allows, and the build of the interpreter allows no more.
ALLOWED = 1000
# What a person asks for is answered with half of it: about 290 is used, by the tables
# of the four walks, however often a filter and a sort read them.
HALF = ALLOWED // 2
# The item list sorted by every field at once, which nobody asks for, uses about 700:
# each field of an item's contracts names the table of the contracts again.
EVERY_FIELD = 800

# Conditions that read every walk, each in the ways the fields of the item list read it.
WALKS = (
    "effective.owner_hid:empty:false",
    "effective.location_hid:empty:false",
    "effective.planned_location_hid:empty:true",
    "effective.operator_hid:empty:false",
    "effective.operator_hid.source:in:own,parent_item,device_group,host,location,site,region",
    "effective.operator_hid.source_hid:empty:false",
    "operator.label:empty:false",
    "owner.label:empty:false",
    "location.name:empty:false",
    "site:empty:false",
)


@pytest.fixture
def allow(client: TestClient) -> Iterator[Callable[[int], None]]:
    """Return what gives every statement the application sends from then on a depth."""
    app: Any = client.app
    depth = {"allowed": ALLOWED}

    def held(connection: sqlite3.Connection, *_: object) -> None:
        connection.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH, depth["allowed"])

    def allow(allowed: int) -> None:
        depth["allowed"] = allowed

    # Each request takes its connection anew, and with it the depth of the moment.
    event.listen(app.state.engine, "checkout", held)
    yield allow
    event.remove(app.state.engine, "checkout", held)


def _inventory(make: Maker) -> dict[str, str]:
    """Make an inventory in which every step of every walk has something to read: a
    container in a machine on a server in a chassis, a machine on a cluster, a stack,
    and an owner, an operator and a place at several of the levels."""
    lab = Lab(make)
    places = make.layout()
    contact = make.contact("Dana Whitfield")
    make.assign(contact, "technical", site_hid=places["site"]["hid"])
    operator = make.post("/operators", {"label": "LM", "contact_hid": contact["hid"]})
    owner = make.owner()
    chassis = make.item(
        name="site2-chassis-01",
        owner_hid=owner["hid"],
        location_hid=places["room"]["hid"],
        operator_hid=operator["hid"],
    )
    blade = make.item(
        catalog_entry_hid=lab.server_model["hid"],
        name="site2-blade-01",
        parent_item_hid=chassis["hid"],
    )
    make.item(name="site2-blade-01-psu1", parent_item_hid=blade["hid"])
    vm = lab.vm(host_item_hid=blade["hid"])
    lab.ctr(host_item_hid=vm["hid"])
    lab.vm(name="site2-vm-app02", host_group_hid=lab.cluster["hid"])
    make.stack("site2-sw-stack1", [lab.n7k], owner_hid=owner["hid"])
    return {"operator": operator["hid"], "chassis": chassis["hid"], "vm": vm["hid"]}


def test_the_heaviest_lists_and_reports_are_answered_with_half_the_depth_allowed(
    make: Maker, allow: Callable[[int], None]
) -> None:
    allow(HALF)
    made = _inventory(make)
    walks = " ".join(WALKS)
    hosted = make.get("/items", filter=walks)
    assert hosted["total"] == 5

    # A filter that reads the walks many times over costs no more than one that reads
    # them once: every mention reads the columns of the tables that are joined once.
    often = " ".join(WALKS * 9)
    for sort in ("name", "-location.name,effective.operator_hid.source,owner.label", "covered"):
        assert make.get("/items", filter=often, sort=sort)["total"] == 5
    # A page past the last record, whose total is counted by itself.
    assert make.get("/items", filter=often, offset=100)["total"] == 5

    # The reports that count the items of a view, by everything they are counted by.
    for by in reports.SUMMARY_BY:
        assert make.get("/reports/summary", by=by, operators=True, filter=walks)["totals"]
    for by in reports.MANAGEMENT_BY:
        assert make.get("/reports/management", by=by, filter=walks)["totals"]
    assert make.get("/geography/tree")
    assigned = make.get(f"/operators/{made['operator']}/assignments")
    assert assigned["totals"]["count"] == 5
    listed = make.post(
        "/items/query", {"filter": assigned["from_item"]["filter"], "limit": 100}, expect=200
    )
    assert listed["total"] == 4
    assert make.get(f"/items/{made['chassis']}/children")["total"] == 1
    assert make.get(f"/items/{made['vm']}/hosted")
    # The list of groups, with what was seen of a stack held against its members.
    stacks = [
        name for name, field in fields.DEVICE_GROUPS.fields.items() if filters.sorted_by(field)
    ]
    for found in ("members_differ:empty:true", "review:empty:true"):
        assert make.get("/device-groups", sort=",".join(stacks), filter=found)["total"] == 2
    make.get("/reports/duplicates")

    # Every field at once, each way: nothing a page asks for, and what grows when a
    # field is added that names a table of its own.
    allow(EVERY_FIELD)
    names = [name for name, field in fields.ITEMS.fields.items() if filters.sorted_by(field)]
    for way in ("", "-"):
        page = make.get("/items", sort=",".join(way + name for name in names), filter=walks)
        assert page["total"] == 5


@pytest.mark.parametrize(
    ("path", "condition"),
    [
        ("/items", "covered:eq:true"),
        ("/device-groups", "review:eq:not_reported"),
        ("/device-groups", "members_differ:eq:true"),
    ],
)
def test_a_filter_of_every_condition_it_may_hold_is_answered(
    make: Maker, path: str, condition: str
) -> None:
    """Each condition names a worked-out table again, and SQLite 3.54.1 refused these from
    18, 65 and 75 conditions (P-345). The SQLite that is shipped answers them."""
    _inventory(make)
    assert make.get(path, filter=" ".join([condition] * filters.MAX_CONDITIONS))["total"] == 0


def test_a_statement_deeper_than_is_allowed_is_refused(
    make: Maker, client: TestClient, allow: Callable[[int], None]
) -> None:
    """The depth the test above allows is one that SQLite holds a statement to."""
    allow(HALF)
    app: Any = client.app
    deep = "SELECT " + " + ".join(["1"] * (HALF + 1))
    with (
        app.state.engine.connect() as connection,
        pytest.raises(sqlite3.OperationalError, match="too large"),
    ):
        connection.connection.execute(deep)


def _joined(statement: Any) -> set[str]:
    """Return the name of every table a statement of the item list joins to the item."""
    token = hosted.NAMED.set(True)
    try:
        text = str(statement.compile(dialect=sqlite_dialect.dialect()))
    finally:
        hosted.NAMED.reset(token)
    return set(re.findall(r"JOIN (?:\w+ AS )?(\w+) ON", text[text.rindex("\nFROM items ") :]))


def test_a_statement_joins_the_tables_of_a_walk_only_where_it_reads_the_walk() -> None:
    """A table that is worked out for a statement cannot be left out by the database,
    as a record found by its key is, so a page and a count join only what they read."""
    items = fields.ITEMS
    alone = {"above_0", "above_1", "above_2", "catalog_entries", "vendors"}
    walks = {walk.field: set(walk.tables) for walk in fields.ITEM_WALKS}
    assert set(walks) == {"owner_hid", "location_hid", "planned_location_hid", "operator_hid"}
    query = select(Item.hid).select_from(Item)

    # Told nothing of what the statement reads, every walk is joined: a report is.
    everything = _joined(items.joined(query))
    assert everything == alone.union(*walks.values())
    assert _joined(items.joined_for(query, [])) == alone

    def reading(*names: str) -> set[str]:
        terms = [items.fields[name].expression for name in names]
        return _joined(items.joined_for(query, terms)) - alone

    assert reading("name", "serial_number", "catalog.vendor", "effective.lifecycle_state") == set()
    assert reading("owner.label") == walks["owner_hid"]
    assert reading("effective.owner_hid") == walks["owner_hid"]
    assert reading("site", "name") == walks["location_hid"]
    assert reading("planned_location.name") == walks["planned_location_hid"]
    # The place an item is at gives it an operator, so the operator reads the location.
    for name in ("effective.operator_hid", "effective.operator_hid.source", "operator.label"):
        assert reading(name) == walks["operator_hid"] | walks["location_hid"]
    assert reading("owner_exception", "region", "operator.is_open") == everything - (
        alone | walks["planned_location_hid"]
    )


def test_a_page_and_a_count_say_what_they_read(make: Maker, config: Config) -> None:
    lab = Lab(make)
    places = make.layout()
    lab.patch(lab.esx, location_hid=places["room"]["hid"])
    lab.vm(host_item_hid=lab.esx["hid"])
    engine = make_engine(config.database_url)
    sent: list[str] = []

    def seen(_conn: object, _cursor: object, statement: str, *_more: object) -> None:
        sent.append(statement)

    event.listen(engine, "before_cursor_execute", seen)
    with make_sessions(engine)() as db:
        found, total = listing.page(db, fields.ITEMS, sort=["name"], filter_="is_major:eq:true")
        assert total == len(found) == 4
        assert not [one for one in sent if "first_" in one or "through_hosts" in one]
        sent.clear()
        # The machine is where its server is: found by a place, through the host.
        at_site = f"location:within:{places['site']['hid']}"
        found, total = listing.page(db, fields.ITEMS, filter_=at_site)
        assert (total, {item.name for item in found}) == (2, {"site2-esx-01", "site2-vm-app01"})
        assert listing.count(db, fields.ITEMS, filter_=at_site) == 2
        assert all("first_location_hid" in one for one in sent if "FROM items" in one)
        assert not [one for one in sent if "first_owner_hid" in one or "item_place" in one]
    engine.dispose()
