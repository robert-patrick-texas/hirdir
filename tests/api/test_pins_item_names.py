"""What an item is called where another record names it (P-383 (2)).

Since 0.9.27 an item is named everywhere by `items.shown_name`: the first it has of its
name, host name, serial number and asset tag, else its HID. So it is in the four shapes of
the API that name an item on another record (`ItemRef`, `ReplacementRef`, `MemberOnRecord`,
`SeenOnRecord`), which took the name, or else the host name, and gave null for an item that
had neither. And so it is in a reference file, in its answer and in what a record lists,
which named an item by its host name first.

The items have every name, a host name alone, a serial number and an asset tag, a serial
number alone, and an asset tag alone, each beside its model. An item with nothing but a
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
# What each item is called: until 0.9.27 the shapes gave "Core A", "site2-sw-02" and null
# for the others, and a reference file "site2-core-a", "site2-sw-02", "AT-N3", "SN-N4" and
# "AT-N5".
SHOWN_NAME = ["Core A", "site2-sw-02", "SN-N3", "SN-N4", "AT-N5"]


@pytest.fixture
def entry(make: Maker) -> dict[str, Any]:
    return make.entry(make.vendor("Example Networks"), "SW-48")


def _items(make: Maker, entry: dict[str, Any]) -> list[dict[str, Any]]:
    return [make.item(catalog_entry_hid=entry["hid"], **fields) for fields in ITEMS]


# P-383 (2).
def test_another_record_names_an_item_by_the_name_it_is_shown_by(
    make: Maker, entry: dict[str, Any]
) -> None:
    """`ItemRef`: the item a minor item is in, and the items of the report of
    replacements and of an item's own replacements."""
    items = _items(make, entry)
    parents = []
    for number, item in enumerate(items):
        minor = make.item(name=f"PS-{number}", parent_item_hid=item["hid"])
        parents.append(minor["parent"]["name"])
    assert parents == SHOWN_NAME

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
    assert (old, new) == (SHOWN_NAME, SHOWN_NAME)


# P-383 (2).
def test_a_replacement_names_the_other_item_by_the_name_it_is_shown_by(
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
    assert (replaced_by, replaces) == (SHOWN_NAME, SHOWN_NAME)


# P-383 (2).
def test_a_stack_seen_otherwise_names_its_members_and_the_items_seen_by_their_shown_names(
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
        (3, "other", "SN-N3", "SN-S2"),
        (4, "other", "SN-N4", "SN-S3"),
        (5, "not_seen", "AT-N5", None),
        (6, "not_recorded", None, "site2-sw-02-S"),
        (7, "not_recorded", None, "SN-S4"),
    ]


# P-383 (2).
def test_a_reference_file_names_an_item_by_the_name_it_is_shown_by(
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
    assert on == SHOWN_NAME
    assert again == SHOWN_NAME
    assert listed == SHOWN_NAME


# P-383 (2).
def test_a_list_finds_and_sorts_an_item_by_the_name_it_shows(
    make: Maker, entry: dict[str, Any]
) -> None:
    """A list's filter and sort see an item that a row names by the name the row shows of
    it: the item a minor item is in, the item of an address, and the item that left in
    the report of replacements. Until 0.9.27 they saw its name or host name alone."""
    items = _items(make, entry)
    for number, item in enumerate(items):
        make.item(name=f"PS-{number}", parent_item_hid=item["hid"])
        make.post("/addresses", {"address": f"192.0.2.{number + 1}", "item_hid": item["hid"]})
    for number, item in enumerate(items):
        came = make.item(catalog_entry_hid=entry["hid"], serial_number=f"SN-R{number}")
        body = {
            "row_version": make.get(f"/items/{item['hid']}")["row_version"],
            "reason": "rma",
            "new_item_hid": came["hid"],
            "replaced_on": "2026-01-01",
        }
        make.post(f"/items/{item['hid']}/replace", body)
    lists = (
        ("/items", "parent.name", "parent", "is_major:eq:false"),
        ("/addresses", "item.name", "item", ""),
        ("/reports/replacements", "old.name", "old_item", ""),
    )
    for path, field, shape, only in lists:
        rows = make.get(path, sort=field, limit=100, filter=only)["items"]
        assert [row[shape]["name"] for row in rows] == sorted(SHOWN_NAME, key=str.casefold), path
        for name in SHOWN_NAME:
            # The first word: a word of a filter ends at a space.
            word = name.split()[0]
            found = make.get(path, filter=f"{only} {field}:contains:{word}")
            assert [row[shape]["name"] for row in found["items"]] == [name], (path, name)
