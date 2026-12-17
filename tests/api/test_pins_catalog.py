"""The catalog's rules of spelling and order (P-373 (8), P-378).

Pins today's answer for 0.9.25 (P-370), so that the lane that names the refusals of the
catalog, and the lane that reads the vendors once for a file, see at once if an answer
moves: which vendor a name finds (`catalog.find_vendor`), which spelling of a model
another model has (`catalog.spelling_taken`), in which order a file of models is worked
(`CatalogEntries.order`), and why a create row is left out as stale where a model now
stands in its way.

Since P-377 (6), the rows that name a model by its HID alone count in the order, by the
vendor and the PID of their model. Not pinned: the field of a stale reason (P-377 (4)),
which moves to the cell of its conflict.
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from hirdir.domain import audit, catalog
from hirdir.io.entities import CatalogEntries, Run
from tests.api.inventory import Maker
from tests.api.test_files import Files


@pytest.fixture
def vendors(make: Maker) -> dict[str, dict[str, Any]]:
    """Two vendors, one with two aliases, and three models of it, one with two aliases."""
    networks = make.vendor("Example Networks", aliases=["ExNet", "Example Networks Inc."])
    sample = make.vendor("Sample Co")
    one = make.entry(networks, "SW-1", pid_aliases=["SW-1-A", "SW1A"])
    nine = make.entry(networks, "SW-9")
    make.entry(sample, "SW-9")
    return {"networks": networks, "sample": sample, "one": one, "nine": nine}


# A name, and the vendor it finds; None where it finds none.
FIND_VENDOR = (
    ("Example Networks", "Example Networks"),
    ("example networks", "Example Networks"),
    ("  EXAMPLE NETWORKS  ", "Example Networks"),
    ("ExNet", "Example Networks"),
    ("exnet", "Example Networks"),
    ("Example Networks Inc.", "Example Networks"),
    ("Sample Co", "Sample Co"),
    ("Example", None),
    ("Example Networks Inc", None),
    ("", None),
)


# Pins today's answer for 0.9.25 (P-370).
def test_find_vendor_finds_a_vendor_by_its_name_or_an_alias_whatever_the_case(
    db: Session, vendors: dict[str, dict[str, Any]]
) -> None:
    found = [
        (name, getattr(catalog.find_vendor(db, name), "name", None)) for name, _ in FIND_VENDOR
    ]
    assert found == list(FIND_VENDOR)


# The field, the spellings, the model the spellings are its own where it is given, the
# vendor; and the refusal: what it says, what it says at the field, and the model it names.
SPELLING_TAKEN: tuple[tuple[str, list[str], str | None, str, Any], ...] = (
    ("pid", ["SW-2"], None, "networks", None),
    (
        "pid",
        ["SW-9"],
        None,
        "networks",
        (
            "this vendor already has the PID SW-9",
            {"pid": "this vendor already has an entry with this PID"},
            "Example Networks SW-9",
        ),
    ),
    (
        "pid",
        ["sw-9"],
        None,
        "networks",
        (
            "this vendor already has the PID SW-9",
            {"pid": "this vendor already has an entry with this PID"},
            "Example Networks SW-9",
        ),
    ),
    (
        "pid",
        ["SW-1-A"],
        None,
        "networks",
        (
            "SW-1-A is an alias of Example Networks SW-1",
            {
                "pid": "SW-1-A is an alias of Example Networks SW-1: to use it here, take it off "
                "that model first"
            },
            "Example Networks SW-1",
        ),
    ),
    (
        "pid_aliases",
        ["SW-9"],
        None,
        "networks",
        (
            "this vendor already has the PID SW-9",
            {
                "pid_aliases": "SW-9 is the PID of Example Networks SW-9: to use it here, give "
                "that model another PID, and retire it"
            },
            "Example Networks SW-9",
        ),
    ),
    (
        "pid_aliases",
        ["SW-2", "sw1a", "SW-9"],
        None,
        "networks",
        (
            "sw1a is an alias of Example Networks SW-1",
            {
                "pid_aliases": "sw1a is an alias of Example Networks SW-1: to use it here, take it "
                "off that model first"
            },
            "Example Networks SW-1",
        ),
    ),
    ("pid", ["SW-1"], "one", "networks", None),
    ("pid_aliases", ["SW-1-A", "SW1A"], "one", "networks", None),
    (
        "pid_aliases",
        ["SW-9"],
        "one",
        "networks",
        (
            "this vendor already has the PID SW-9",
            {
                "pid_aliases": "SW-9 is the PID of Example Networks SW-9: to use it here, give "
                "that model another PID, and retire it"
            },
            "Example Networks SW-9",
        ),
    ),
    ("pid", ["SW-1-A"], None, "sample", None),
    ("pid", [], None, "networks", None),
)


# Pins today's answer for 0.9.25 (P-370).
def test_spelling_taken_names_the_model_that_has_a_spelling_and_the_way_on(
    db: Session, vendors: dict[str, dict[str, Any]]
) -> None:
    from hirdir.db.models import CatalogEntry

    found = []
    for field, texts, own, vendor, _ in SPELLING_TAKEN:
        entry = db.get(CatalogEntry, vendors[own]["hid"]) if own else None
        refused = catalog.spelling_taken(db, field, texts, vendors[vendor]["hid"], entry)
        said = None
        if refused is not None:
            assert refused.existing is not None
            said = (str(refused), refused.fields, refused.existing.label)
        found.append((field, texts, own, vendor, said))
    assert found == list(SPELLING_TAKEN)


def _model(vendor: str, pid: str, **more: Any) -> dict[str, Any]:
    return {"vendor": vendor, "pid": pid, **more}


# The rows of a file of models, and the order they are worked in, by row from 1.
ORDER = {
    "no successor: the file's order": (
        [_model("Example Networks", "SW-20"), _model("Example Networks", "SW-21")],
        [1, 2],
    ),
    "a successor by its PID, after the row that names it": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-21"),
            _model("Example Networks", "SW-21"),
        ],
        [2, 1],
    ),
    "a successor by an alias that a later row gives": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-21-A"),
            _model("Example Networks", "SW-21", pid_aliases=["SW-21-A"]),
        ],
        [2, 1],
    ),
    "the vendor by an alias in one row and by its name in the other": (
        [
            _model("ExNet", "SW-20", successor_pid="SW-21"),
            _model("Example Networks", "SW-21"),
        ],
        [2, 1],
    ),
    "the vendor by its HID in one row": (
        [
            _model("{networks}", "SW-20", successor_pid="SW-21"),
            _model("example networks inc.", "SW-21"),
        ],
        [2, 1],
    ),
    "a successor of another vendor": (
        [
            _model("Sample Co", "SC-1", successor_vendor="ExNet", successor_pid="SW-21"),
            _model("Example Networks", "SW-21"),
        ],
        [2, 1],
    ),
    "a vendor the file makes, by the name it gives": (
        [
            _model("New Vendor", "NV-1", successor_pid="NV-2"),
            _model("new vendor", "NV-2"),
        ],
        [2, 1],
    ),
    "a chain of three": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-21"),
            _model("Example Networks", "SW-21", successor_pid="SW-22"),
            _model("Example Networks", "SW-22"),
        ],
        [3, 2, 1],
    ),
    "a circle keeps the file's order": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-21"),
            _model("Example Networks", "SW-21", successor_pid="SW-20"),
        ],
        [1, 2],
    ),
    # SW-20 is the PID of row 3 and an alias of row 2: the successor of row 1 is row 3,
    # and row 1 is worked after it; were it row 2, row 1 would be worked after row 4 too.
    "a successor by a PID before one by an alias of another row": (
        [
            _model("Example Networks", "SW-22", successor_pid="SW-20"),
            _model("Example Networks", "SW-21", pid_aliases=["SW-20"], successor_pid="SW-23"),
            _model("Example Networks", "SW-20"),
            _model("Example Networks", "SW-23"),
        ],
        [3, 4, 1, 2],
    ),
    "a successor that is no row of the file": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-1"),
            _model("Example Networks", "SW-21"),
        ],
        [1, 2],
    ),
    # P-377 (6): a row that names its model by its HID alone, by that model's vendor and PID.
    "a successor by an alias that a row by its model's HID alone gives": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-9-B"),
            {"hid": "{nine}", "pid_aliases": ["SW-9-B"]},
        ],
        [2, 1],
    ),
    "a successor by the PID of a row by its model's HID alone": (
        [
            _model("Example Networks", "SW-20", successor_pid="SW-9"),
            {"hid": "{nine}", "description": "the successor"},
        ],
        [2, 1],
    ),
    "a row by its model's HID alone that names a successor a later row makes": (
        [{"hid": "{one}", "successor_pid": "SW-21"}, _model("Example Networks", "SW-21")],
        [2, 1],
    ),
}


# Pins today's answer for 0.9.25 (P-370).
def test_a_file_of_models_works_a_successor_before_the_model_that_names_it(
    db: Session, vendors: dict[str, dict[str, Any]]
) -> None:
    run = Run(db, audit.SYSTEM, None, "upsert")
    found = {}
    for case, (rows, _) in ORDER.items():
        hids = {name: one["hid"] for name, one in vendors.items()}
        named = [
            {
                name: value.format(**hids) if isinstance(value, str) else value
                for name, value in row.items()
            }
            for row in rows
        ]
        found[case] = (rows, CatalogEntries().order(run, named))
    assert found == ORDER


# A row of a file of models in the mode create, what is made by the API after its
# preview, and why the apply leaves the row out.
STALE: tuple[tuple[str, dict[str, Any], str], ...] = (
    (
        "SW-30",
        {"pid": "SW-3", "pid_aliases": ["SW-30"]},
        "SW-30 is an alias of Example Networks SW-3: preview it again",
    ),
    ("SW-31", {"pid": "SW-31"}, "this vendor already has the PID SW-31: preview it again"),
    ("sw-32", {"pid": "SW-32"}, "this vendor already has the PID SW-32: preview it again"),
)


# Pins today's answer for 0.9.25 (P-370).
def test_a_create_row_of_a_model_left_out_as_stale_says_what_stands_in_its_way(
    client: TestClient, inventory: dict[str, str], make: Maker, vendors: dict[str, dict[str, Any]]
) -> None:
    files = Files(client, inventory)
    text = "vendor,pid\n" + "".join(f"Example Networks,{pid}\n" for pid, _, _ in STALE)
    preview = files.preview("catalog_entries", text, mode="create")
    assert [row["outcome"] for row in preview["rows"]] == ["create"] * len(STALE)
    for _, made, _ in STALE:
        make.entry(vendors["networks"], **made)
    job = files.apply(preview)
    rows = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert [
        (row["applied_outcome"], [one["message"] for one in row["applied_reasons"]]) for row in rows
    ] == [("stale", [said]) for _, _, said in STALE]
