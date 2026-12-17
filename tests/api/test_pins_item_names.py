"""What an item is called where another record names it (P-383 (2)).

Pins today's answer for 0.9.27, so that the lane that names an item by `items.shown_name`
everywhere changes each answer on purpose. Today four shapes of the API take the name, or
else the host name (`ItemRef`, `ReplacementRef`, `MemberOnRecord`, `SeenOnRecord`), and
give null for an item that has neither. A reference file names the records it is on, an
item by its host name, then its name, then its asset tag, then its serial number
(`references._item_label`), in the answer of a reference file and in what a record lists.

The items have every name, a host name alone, a serial number and an asset tag, a serial
number alone, and an asset tag alone, each beside its model. `items.shown_name` would call
them "Core A", "site2-sw-02", "SN-N3", "SN-N4" and "AT-N5". An item with nothing but a
model is refused: it needs something to know it by.
"""

from typing import Any

import pytest

from tests.api.inventory import Maker

# The items, each by the fields it has beside its model.
ITEMS: tuple[dict[str, str], ...] = (
    {"name": "Core A", "hostname": "site2-core-a", "serial_number": "SN-N1", "asset_tag": "AT-N1"},
    {"hostname": "site2-sw-02"},
    {"serial_number": "SN-N3", "asset_tag": "AT-N3"},
    {"serial_number": "SN-N4"},
    {"asset_tag": "AT-N5"},
)
# What the shapes that take the name, or else the host name, give for each item.
NAME_OR_HOSTNAME = ["Core A", "site2-sw-02", None, None, None]
# What a reference file gives for each item.
REFERENCE_LABEL = ["site2-core-a", "site2-sw-02", "AT-N3", "SN-N4", "AT-N5"]


@pytest.fixture
def entry(make: Maker) -> dict[str, Any]:
    return make.entry(make.vendor("Example Networks"), "SW-48")


def _items(make: Maker, entry: dict[str, Any]) -> list[dict[str, Any]]:
    return [make.item(catalog_entry_hid=entry["hid"], **fields) for fields in ITEMS]


# Pins today's answer for 0.9.27 (P-383 (2)).
def test_another_record_names_an_item_by_its_name_or_else_its_host_name(
    make: Maker, entry: dict[str, Any]
) -> None:
    """`ItemRef`: the item a minor item is in, and the items of the report of
    replacements and of an item's own replacements."""
    items = _items(make, entry)
    parents = []
    for number, item in enumerate(items):
        minor = make.item(name=f"PS-{number}", parent_item_hid=item["hid"])
        parents.append(minor["parent"]["name"])
    assert parents == NAME_OR_HOSTNAME

    new = []
    for number, item in enumerate(items):
        came = make.item(catalog_entry_hid=entry["hid"], serial_number=f"SN-R{number}")
        body = {
            "row_version": item["row_version"],
            "reason": "rma",
            "new_item_hid": came["hid"],
            "replaced_on": "2026-01-01",
        }
        make.post(f"/items/{item['hid']}/replace", body)
        # The item that came names the one that left among its replacements.
        (entry_of_new,) = make.get(f"/items/{came['hid']}")["replacements"]
        new.append(entry_of_new["item"]["name"])
    rows = make.get("/reports/replacements", limit=100)["items"]
    by_old = {row["old_item_hid"]: row["old_item"]["name"] for row in rows}
    old = [by_old[item["hid"]] for item in items]
    assert (old, new) == (NAME_OR_HOSTNAME, NAME_OR_HOSTNAME)


# Pins today's answer for 0.9.27 (P-383 (2)).
def test_a_replacement_names_the_other_item_by_its_name_or_else_its_host_name(
    make: Maker, entry: dict[str, Any]
) -> None:
    """`ReplacementRef`: the item that took an item's place, and the one whose place it
    took."""
    replaced_by, replaces = [], []
    for number, item in enumerate(_items(make, entry)):
        left = make.item(catalog_entry_hid=entry["hid"], serial_number=f"SN-L{number}")
        body = {
            "row_version": left["row_version"],
            "reason": "rma",
            "new_item_hid": item["hid"],
            "replaced_on": "2026-01-01",
        }
        make.post(f"/items/{left['hid']}/replace", body)
        replaced_by.append(make.get(f"/items/{left['hid']}")["replaced_by"]["name"])
        came = make.item(catalog_entry_hid=entry["hid"], serial_number=f"SN-C{number}")
        again = make.get(f"/items/{item['hid']}")
        body = {
            "row_version": again["row_version"],
            "reason": "rma",
            "new_item_hid": came["hid"],
            "replaced_on": "2026-02-01",
        }
        make.post(f"/items/{item['hid']}/replace", body)
        replaces.append(make.get(f"/items/{came['hid']}")["replaces"]["name"])
    assert (replaced_by, replaces) == (NAME_OR_HOSTNAME, NAME_OR_HOSTNAME)


# Pins today's answer for 0.9.27 (P-383 (2)).
def test_a_stack_seen_otherwise_names_its_members_and_the_items_seen_by_name_or_host_name(
    make: Maker, entry: dict[str, Any]
) -> None:
    """`MemberOnRecord`: the member on record at a number where something else was seen,
    or nothing. `SeenOnRecord`: the item on record that has the serial number seen there,
    which only an item with a serial number can be."""
    members = _items(make, entry)
    stack = make.stack("site2-stack-01", members)
    # Others of the same fields, each with a serial number, so that it can be seen.
    seen = [
        make.item(catalog_entry_hid=entry["hid"], **fields, serial_number=f"SN-S{number}")
        for number, fields in enumerate(
            {name: f"{value}-S" for name, value in fields.items() if name != "serial_number"}
            for fields in ITEMS
        )
    ]
    # A member with no serial number is not held against what was seen at its number, so
    # nothing is seen at 2 and 5, and what is seen of the others of their fields is seen
    # at numbers no member has.
    at = {1: seen[0], 3: seen[2], 4: seen[3], 6: seen[1], 7: seen[4]}
    observed = [
        {"position": number, "serial_number": one["serial_number"], "vendor": None, "pid": None}
        for number, one in at.items()
    ]
    again = make.get(f"/device-groups/{stack['hid']}")
    found = make.patch(
        f"/device-groups/{stack['hid']}",
        {"row_version": again["row_version"], "observed_members": observed},
    )["members_differ"]
    named = [
        (
            one["position"],
            one["reason"],
            one["member"] and one["member"]["name"],
            one["item"] and one["item"]["name"],
        )
        for one in found
    ]
    assert named == [
        (1, "other", "Core A", "Core A-S"),
        (2, "not_seen", "site2-sw-02", None),
        (3, "other", None, None),
        (4, "other", None, None),
        (5, "not_seen", None, None),
        (6, "not_recorded", None, "site2-sw-02-S"),
        (7, "not_recorded", None, None),
    ]


# Pins today's answer for 0.9.27 (P-383 (2)).
def test_a_reference_file_names_an_item_by_its_host_name_first(
    make: Maker, entry: dict[str, Any]
) -> None:
    """`references.label`: the records a reference file is on, and the source of a
    reference that an item lists as its own."""
    items = _items(make, entry)
    kinds = make.get("/choices", list="reference_kind")
    made = make.post(
        "/reference-files/links",
        {
            "title": "Example datasheet",
            "kind": kinds[0]["value"],
            "url": "https://example.com/datasheet.pdf",
            "attach_to": [one["hid"] for one in items],
        },
    )
    by_hid = {one["record_hid"]: one["label"] for one in made["attachments"]}
    on = [by_hid[one["hid"]] for one in items]
    read = make.get(f"/reference-files/{made['hid']}")
    by_hid = {one["record_hid"]: one["label"] for one in read["attachments"]}
    again = [by_hid[one["hid"]] for one in items]
    listed = [
        make.get(f"/items/{one['hid']}/references")["items"][0]["source_label"] for one in items
    ]
    assert on == REFERENCE_LABEL
    assert again == REFERENCE_LABEL
    assert listed == REFERENCE_LABEL
