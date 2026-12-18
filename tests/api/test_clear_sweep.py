"""`!clear` in every column of every table, on a record that is there (P-385 (1)).

Each table is exported whole, as Export everything holds it, from the examples with what
`test_export_loads_back` adds to them. For each column, the record that holds the first
value in it is given `!clear` there alone, by its HID, and the row is previewed. The clear
clears: the row changes a field of the record to blank. Or it is refused at that field, or
at the field its rule names, `REFUSED_AT`. Or this test names the column, with its reason,
`PASSED_OVER`. A clear is never passed over without a word, as it was until 0.9.27 in the
columns that say what a record belongs to, in a member's `role` and in an external
system's `identifies`. A refusal at the column says what the API's null says, `must not be
blank`, or `true or false` for a yes or no, unless a rule of its own says more,
`OWN_WORDS`: until the round 3 of 0.9.27 a file said `one of a, z` where the API's null said
`must not be blank`, among others.

No record holds a value in the columns of `UNTRIED`: a clear there has nothing to clear,
and is not told from one passed over.
"""

import csv
import io
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.io.entities import LOAD_ORDER
from tests.api.inventory import API
from tests.api.test_export_loads_back import (
    config,  # noqa: F401 - the fixture of a database, the richer examples here
    examples_db,  # noqa: F401 - the fixture that richer_db is made from
    export,
    preview,
    richer_db,  # noqa: F401 - the fixture of the examples with what they lack
)

# The columns whose clear is refused at another field, the one its rule names.
REFUSED_AT = {
    # An item needs something to know it by.
    ("items", "name"): "serial_number",
    # A side with no location and no network has a note of where it ends.
    ("circuits", "z_location"): "z_note",
    ("circuits", "z_group"): "z_note",
    # The ID a carrier gives needs its carrier.
    ("circuits", "carrier"): "carrier_circuit_id",
    # A contact with no side is the carrier's, whose role is one of two.
    ("circuit_contacts", "side"): "role",
}
# What the API answers null in a field that always has a value (P-373 (7), P-383 (1)): a
# clear in a file is refused in the same words (P-381 (1)).
NULL_WORDS = {"must not be blank", "true or false"}
# The columns whose clear is refused at the column in the words of a rule of its own, each
# with its reason. Where the API takes the field, its null says the same.
OWN_WORDS: dict[tuple[str, str], str] = {
    **dict.fromkeys(
        (
            ("addresses", "item"),
            ("addresses", "group"),
            ("circuit_contacts", "circuit"),
            ("device_group_members", "group"),
            ("device_group_members", "item"),
            ("owner_members", "owner"),
            ("owner_members", "contact"),
            ("vendor_contacts", "vendor"),
        ),
        "what it belongs to: the words say to remove it and add the other",
    ),
    **dict.fromkeys(
        (
            ("device_group_members", "master_observed_at"),
            ("device_groups", "observed_at"),
            ("device_groups", "members_observed_at"),
            ("items", "observed_at"),
            ("items", "hardware_observed_at"),
        ),
        "a moment goes with what was seen, and the words say which to clear",
    ),
    **dict.fromkeys(
        (
            ("contact_assignments", "region"),
            ("contact_assignments", "site"),
            ("contact_assignments", "location"),
        ),
        "exactly one of region, site and location",
    ),
    ("contact_assignments", "contact"): "none here is said by stop_inheritance",
    ("contract_contacts", "agreement"): "exactly one of agreement and contract",
    ("contract_contacts", "contract"): "exactly one of agreement and contract",
    ("circuits", "a_location"): "at least one side of a circuit is a location",
    ("circuits", "z_note"): "a side with no location and no network has a note",
    ("device_group_members", "left_on"): "only the dates are corrected; one that is back joins",
    ("items", "vendor"): "a model is named by its vendor and its PID together",
    ("items", "pid"): "a model is named by its vendor and its PID together",
    ("items", "lifecycle_state"): "an item leaves a state by a move to another",
    ("items", "state_reason"): "a reason goes with a move",
    ("items", "disposition"): "the state says which dispositions it takes",
    ("owners", "exception_reason"): "an owner that is an exception says why",
    ("sites", "latitude"): "both, or neither",
    ("sites", "longitude"): "both, or neither",
}
# The columns a clear is passed over in, each with its reason.
PASSED_OVER = {
    ("catalog_entries", "successor_vendor"): "blank is the model's own vendor, as it is here",
    ("purchase_lines", "vendor"): "the part number is matched by it; a line keeps its model",
    ("purchase_lines", "pid"): "the part number is matched by it; a line keeps its model",
    ("item_replacements", "back_in_service"): "read by a row that makes a replacement alone",
}
UNTRIED = {
    "contacts": {"phone2", "tags"},
    "regions": {"ship_address2", "operator", "support_weight", "links", "tags"},
    "sites": {"address2", "support_weight"},
    "locations": {
        "address1",
        "address2",
        "city",
        "state",
        "postal_code",
        "country",
        "ship_address1",
        "ship_address2",
        "ship_city",
        "ship_state",
        "ship_postal_code",
        "ship_country",
        "latitude",
        "longitude",
        "support_weight",
        "tags",
    },
    "owners": {"tags"},
    "external_systems": {"notes"},
    "agreements": {
        "notes",
        "next_number",
        "next_starts_on",
        "next_ends_on",
        "next_annual_cost",
        "next_purchase_reference",
        "tags",
    },
    "contracts": {
        "support_contact",
        "next_number",
        "next_starts_on",
        "next_ends_on",
        "next_annual_cost",
        "next_purchase_reference",
        "tags",
    },
    "purchase_lines": {"notes"},
    "device_groups": {"owner", "planned_location"},
    "items": {
        "host",
        "host_group",
        "observed_host",
        "host_observed_at",
        "support_weight",
        "end_of_sale",
        "end_of_sw_support",
        "end_of_hw_support",
        "ldos",
    },
    "contract_coverage": {"starts_on"},
    "capacity_lines": {"factor", "share", "applies_to", "region", "starts_on", "ends_on"},
    "circuit_groups": {"notes", "tags"},
    "circuits": {
        "description",
        "a_disconnected_on",
        "z_activated_on",
        "z_disconnected_on",
        "support_weight",
    },
    "circuit_carriers": {"notes"},
    "circuit_costs": {"notes"},
    "circuit_devices": {"notes"},
}
BLANK: tuple[Any, ...] = (None, "", [])


def _cleared(client: TestClient, admin: dict[str, str], entity: str, hid: str, column: str) -> Any:
    """Preview a row that clears one column of a record, and return the row."""
    text = io.StringIO()
    writer = csv.writer(text, lineterminator="\n")
    writer.writerows([["hid", column], [hid, "!clear"]])
    job = preview(client, admin, entity, "csv", text.getvalue())["job"]
    (row,) = client.get(f"{API}/imports/{job['hid']}/rows", headers=admin).json()["items"]
    return row


def _what(entity: str, column: str, row: dict[str, Any]) -> str:
    """Say what a clear did: cleared, refused, passed over, or something else. A refusal
    at the column itself is in the words of the API's null, unless `OWN_WORDS` names it."""
    if row["outcome"] == "update" and any(one["new"] in BLANK for one in row["changes"]):
        return "cleared"
    at = {one["field"]: one["message"] for one in row["reasons"] or []}
    field = REFUSED_AT.get((entity, column), column)
    if row["outcome"] == "rejected" and field in at:
        if field != column or (entity, column) in OWN_WORDS or at[field] in NULL_WORDS:
            return "refused"
        return f"refused in other words: {at[field]}"
    return "passed over" if row["outcome"] == "unchanged" else str(row)


@pytest.mark.parametrize("config", ["richer_db"], indirect=True)
@pytest.mark.parametrize("entity", LOAD_ORDER)
def test_a_clear_in_any_column_clears_or_is_refused(
    client: TestClient, admin: dict[str, str], entity: str
) -> None:
    rows = list(csv.DictReader(io.StringIO(export(client, admin, entity, "csv"))))
    columns = [name for name in rows[0] if name != "hid"]
    untried, found = set(), {}
    for column in columns:
        held = next((row for row in rows if row[column] != ""), None)
        if held is None:
            untried.add(column)
            continue
        found[column] = _what(entity, column, _cleared(client, admin, entity, held["hid"], column))
    assert untried == UNTRIED.get(entity, set())
    wanted = {
        column: ("passed over",) if (entity, column) in PASSED_OVER else ("cleared", "refused")
        for column in found
    }
    assert {column: said for column, said in found.items() if said not in wanted[column]} == {}


def test_a_row_that_makes_a_site_with_its_region_cleared_is_refused_at_the_region(
    client: TestClient, admin: dict[str, str]
) -> None:
    """A site has no region to take where its row leaves the cleared one out: it is refused
    there, in the words of a clear refused in a site that is there."""
    text = "name,region\nSite Nowhere,!clear\n"
    job = preview(client, admin, "sites", "csv", text)["job"]
    (row,) = client.get(f"{API}/imports/{job['hid']}/rows", headers=admin).json()["items"]
    assert (row["outcome"], row["reasons"]) == (
        "rejected",
        [{"field": "region", "message": "must not be blank"}],
    )


def test_a_row_that_makes_a_record_leaves_a_cleared_column_out(
    client: TestClient, admin: dict[str, str]
) -> None:
    """The record takes its default there, as before: a system of another kind than a
    monitor identifies a node."""
    text = "name,kind,identifies\nExample Vault,other,!clear\n"
    job = preview(client, admin, "external_systems", "csv", text)["job"]
    (row,) = client.get(f"{API}/imports/{job['hid']}/rows", headers=admin).json()["items"]
    assert (row["outcome"], row["reasons"]) == ("create", [])
    made = {one["field"]: one["new"] for one in row["changes"]}
    assert made["identifies"] == "node"
