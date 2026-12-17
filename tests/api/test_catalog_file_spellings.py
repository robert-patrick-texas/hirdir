"""A file of models is answered by the spellings of the catalog as each row finds it (P-361).

A row names its model by its PID or by another spelling of it, and gives a model spellings
that no other model of its vendor may have (P-337, P-351). What it finds is the catalog as
the rows before it left it, whatever they gave, freed, renamed or were refused. P-361 keeps
the spellings in memory, and no answer changes: these hold the answers of 0.9.22, but for
those that P-365 put right in 0.9.24.

Each set of rows is worked side by side, which the request previews, and with a whole batch
of other rows between each two, which the background previews and the apply works in a
transaction for each.
"""

import csv
import io
import json
import random
import sqlite3
from collections.abc import Callable, Sequence
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from hirdir.io import imports
from tests.api.inventory import Maker
from tests.api.test_files import Files, changes, counts

NETWORKS, OPTICS = "Example Networks", "Example Optics"
# Another name of the first. The row of a successor is worked before the rows that name it,
# wherever it stands, whatever name of the vendor each uses (P-365).
NETWORKS_INC = "EN Inc"
COLUMNS = (
    "hid",
    "vendor",
    "pid",
    "pid_aliases",
    "sys_object_ids",
    "model_name",
    "est_value",
    "successor_vendor",
    "successor_pid",
    "tags",
)
# An apply works so many rows to a transaction (D-185), a preview of more rows than the
# second number is worked in the background (P-325), and a run lets go of the records it
# has worked on every so many rows.
BATCH, IN_THE_REQUEST, LET_GO = 50, 100, 500
# The number kept for examples in documents (RFC 5612).
BENEATH = "1.3.6.1.4.1.32473.1"

apart_or_not = pytest.mark.parametrize("apart", [0, BATCH], ids=["side-by-side", "a-batch-apart"])


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def vendors(make: Maker) -> dict[str, dict[str, Any]]:
    """The two vendors of the files, the first of which has another name."""
    return {
        NETWORKS: make.vendor(NETWORKS, aliases=[NETWORKS_INC]),
        OPTICS: make.vendor(OPTICS),
    }


@pytest.fixture
def model(make: Maker, vendors: dict[str, dict[str, Any]]) -> Callable[..., dict[str, Any]]:
    """A maker of models that are there before the file."""

    def making(pid: str, *aliases: str, vendor: str = NETWORKS, **more: Any) -> dict[str, Any]:
        return make.entry(vendors[vendor], pid, pid_aliases=list(aliases), **more)

    return making


# --- files, and what is said of their rows ---------------------------------------------


def row(pid: str, aliases: str = "", vendor: str = NETWORKS, **more: str) -> dict[str, str]:
    return {"vendor": vendor, "pid": pid, "pid_aliases": aliases, **more}


def of(entry: dict[str, Any], **more: str) -> dict[str, str]:
    """A row that names its model by its HID, and so may rename it."""
    return {"hid": entry["hid"], **more}


def filler(number: int) -> dict[str, str]:
    """A row of a new model with a spelling of its own, which leans on no other row."""
    return row(f"FILL-{number:04d}", f"FILL-{number:04d}-A")


def table(rows: Sequence[dict[str, str]]) -> str:
    out = io.StringIO()
    writer = csv.DictWriter(out, COLUMNS, restval="", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue()


def spread(rows: Sequence[dict[str, str]], apart: int) -> tuple[str, list[int]]:
    """Return a file of rows with `apart` others between each two, and where there are any
    with enough behind them that the background previews it; and the number of each row."""
    whole: list[dict[str, str]] = []
    at = []
    for one in rows:
        whole.append(one)
        at.append(len(whole))
        whole += [filler(len(whole) + number) for number in range(1, apart + 1)]
    while apart and len(whole) <= IN_THE_REQUEST:
        whole.append(filler(len(whole) + 1))
    return table(whole), at


def all_rows(make: Maker, job: dict[str, Any]) -> list[dict[str, Any]]:
    return make.get(f"/imports/{job['hid']}/rows", limit=1000)["items"]


def said(one: dict[str, Any]) -> tuple[Any, ...]:
    """What a preview says of a row: what it changes, with its notes, or why it is refused."""
    if one["outcome"] == "rejected":
        assert (one["changes"], one["notes"]) == ([], [])
        return "rejected", {why["field"]: why["message"] for why in one["reasons"]}
    assert one["reasons"] == []
    return one["outcome"], changes(one), one["notes"]


def catalog(make: Maker) -> dict[str, list[str]]:
    """The spellings of every model, but of those that only fill a file, by its name."""
    found = make.get("/catalog-entries", limit=1000)
    assert found["total"] == len(found["items"])
    return {
        f"{one['vendor']['name']} {one['pid']}": one["pid_aliases"]
        for one in found["items"]
        if not one["pid"].startswith("FILL-")
    }


def worked(
    files: Files, make: Maker, rows: Sequence[dict[str, str]], apart: int, **params: Any
) -> tuple[list[tuple[Any, ...]], list[int]]:
    """Preview a file of rows and apply it, and return what the preview said of each and
    its number. The preview changes nothing, and the apply does what it said, row for row."""
    text, at = spread(rows, apart)
    before = catalog(make)
    preview = files.preview("catalog_entries", text, **params)
    assert catalog(make) == before
    found = all_rows(make, preview["job"])
    others = {one["outcome"] for one in found if one["row"] not in at}
    assert others <= {"unmatched" if params.get("mode") == "update" else "create"}
    job = files.apply(preview, skip_rejected=True)
    assert (job["status"], job["stale"]) == ("applied", 0)
    for one, done in zip(found, all_rows(make, job), strict=True):
        assert done["applied_outcome"] == one["outcome"], done
        assert (done["applied_reasons"] or []) == one["reasons"]
    return [said(found[number - 1]) for number in at], at


def made(pid: str, *aliases: str, notes: Sequence[str] = (), **more: Any) -> tuple[Any, ...]:
    """What is said of a row that makes a model."""
    values = {
        "vendor": NETWORKS,
        "pid": pid,
        **({"pid_aliases": list(aliases)} if aliases else {}),
        "kind": "hardware",
        "do_not_renew": False,
        "review_status": "reviewed",
        "record_status": "active",
        **more,
    }
    return "create", {name: (None, value) for name, value in values.items()}, list(notes)


def follows(pid: str, successor: str, notes: Sequence[str] = ()) -> tuple[Any, ...]:
    """What is said of a row that makes a model with a successor of the same vendor."""
    return made(pid, notes=notes, successor_vendor=NETWORKS, successor_pid=successor)


def updated(**changed: tuple[Any, Any]) -> tuple[Any, ...]:
    return "update", changed, []


def respelled(old: list[str], new: list[str]) -> tuple[Any, ...]:
    return updated(pid_aliases=(old, new))


def refused(field: str, message: str) -> tuple[Any, ...]:
    return "rejected", {field: message}


def has_alias(text: str, pid: str, field: str = "pid_aliases", vendor: str = NETWORKS) -> Any:
    """A row is refused a spelling that another model has as an alias."""
    return refused(
        field,
        f"{text} is an alias of {vendor} {pid}: to use it here, take it off that model first",
    )


def has_pid(text: str, pid: str) -> tuple[Any, ...]:
    """A row is refused an alias that is the PID of another model."""
    return refused(
        "pid_aliases",
        f"{text} is the PID of {NETWORKS} {pid}: to use it here, give that model another PID, "
        "and retire it",
    )


def twice(number: int) -> tuple[Any, ...]:
    return refused("", f"row {number} of the file names the same record")


def to_review(pid: str) -> str:
    return f"creates the catalog entry {NETWORKS} {pid}, to be reviewed"


# --- what an earlier row gave ----------------------------------------------------------


@apart_or_not
def test_a_spelling_that_an_earlier_row_gave_is_that_rows_model(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    answers, at = worked(
        files,
        make,
        [
            row("SW-1", "SW-1-A"),
            row("SW-2", "SW-2-A;sw-1-a"),
            # The spelling finds the model that the first row made.
            row("SW-1-A", model_name="by its other name"),
            row("SW-3", "SW-1"),
            # Its own PID is no alias, and each spelling is kept once, as first written.
            row("SW-4", "SW-4;sw-4-a; SW-4-A ;SW-4-B"),
            # What the second row was refused is nobody's, and what it asked for besides.
            row("SW-5", "SW-2-A;SW-4-C"),
            row("SW-2"),
        ],
        apart,
    )
    assert answers == [
        made("SW-1", "SW-1-A"),
        has_alias("sw-1-a", "SW-1"),
        twice(at[0]),
        has_pid("SW-1", "SW-1"),
        made("SW-4", "sw-4-a", "SW-4-B"),
        made("SW-5", "SW-2-A", "SW-4-C"),
        made("SW-2"),
    ]
    assert catalog(make) == {
        "Example Networks SW-1": ["SW-1-A"],
        "Example Networks SW-2": [],
        "Example Networks SW-4": ["sw-4-a", "SW-4-B"],
        "Example Networks SW-5": ["SW-2-A", "SW-4-C"],
    }


@apart_or_not
def test_a_spelling_is_found_without_case_or_the_space_around_it(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1", "Straße-1;SW  1"),
            # As the database folds it too: a ß is ss.
            row("SW-2", "STRASSE-1"),
            row("  sw-3 ", " sw-3-a ", vendor=" example networks "),
            row("SW-4", "SW-3-A"),
            row("SW-5", "sw-3"),
            # The space within a spelling counts.
            row("SW-6", "sw 1"),
            row("SW-7", "ΣΑΣ"),
            row("SW-8", "σας"),
        ],
        apart,
    )
    assert answers == [
        made("SW-1", "Straße-1", "SW  1"),
        has_alias("STRASSE-1", "SW-1"),
        made("sw-3", "sw-3-a"),
        has_alias("SW-3-A", "sw-3"),
        has_pid("sw-3", "sw-3"),
        made("SW-6", "sw 1"),
        made("SW-7", "ΣΑΣ"),
        has_alias("σας", "SW-7"),
    ]


@apart_or_not
def test_a_spelling_is_compared_whole_and_as_it_is_written(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1", 'SW-1-A;a "quoted" \\ one,two'),
            # A part of a spelling, one with more to it, and one that a pattern would match.
            row("SW-2", "SW-1-AB;1-A;SW_1_A;SW%;%"),
            row("SW-3", 'A "QUOTED" \\ ONE,TWO'),
            row("SW-4", "one,two;quoted"),
        ],
        apart,
    )
    assert answers == [
        made("SW-1", "SW-1-A", 'a "quoted" \\ one,two'),
        made("SW-2", "SW-1-AB", "1-A", "SW_1_A", "SW%", "%"),
        has_alias('A "QUOTED" \\ ONE,TWO', "SW-1"),
        made("SW-4", "one,two", "quoted"),
    ]


# --- what an earlier row freed ---------------------------------------------------------


@apart_or_not
def test_a_spelling_that_an_earlier_row_took_off_its_model_is_free(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    model("SW-1", "SW-1-A")
    model("SW-2", "SW-2-A", "SW-2-B", "SW-2-C")
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1-A", "!clear"),
            row("SW-3", "sw-1-a"),
            row("SW-2", "SW-2-C;SW-2-D"),
            # One of the two is another's still, and the row is refused whole.
            row("SW-4", "SW-2-A;SW-2-C"),
            row("SW-5", "SW-2-D"),
            # What is free is an alias of one, and the PID of another.
            row("SW-6", "SW-2-A"),
            row("SW-2-B"),
            row("SW-7", "SW-2-B"),
        ],
        apart,
    )
    assert answers == [
        respelled(["SW-1-A"], []),
        made("SW-3", "sw-1-a"),
        respelled(["SW-2-A", "SW-2-B", "SW-2-C"], ["SW-2-C", "SW-2-D"]),
        has_alias("SW-2-C", "SW-2"),
        has_alias("SW-2-D", "SW-2"),
        made("SW-6", "SW-2-A"),
        made("SW-2-B"),
        has_pid("SW-2-B", "SW-2-B"),
    ]
    assert catalog(make) == {
        "Example Networks SW-1": [],
        "Example Networks SW-2": ["SW-2-C", "SW-2-D"],
        "Example Networks SW-2-B": [],
        "Example Networks SW-3": ["sw-1-a"],
        "Example Networks SW-6": ["SW-2-A"],
    }


@apart_or_not
@pytest.mark.parametrize("first", [0, 1], ids=["as-it-stands", "turned-round"])
def test_two_models_that_swap_their_spellings_are_both_refused_in_either_order(
    files: Files, make: Maker, model: Callable, apart: int, first: int
) -> None:
    """Each asks for what the other has until its own row, and no file names a model twice."""
    model("SW-1", "SW-1-A")
    model("SW-2", "SW-2-A")
    rows = [row("SW-1", "SW-2-A"), row("SW-2", "SW-1-A")]
    expected = [has_alias("SW-2-A", "SW-2"), has_alias("SW-1-A", "SW-1")]
    if first:
        rows, expected = rows[::-1], expected[::-1]
    answers, _ = worked(files, make, rows, apart)
    assert answers == expected
    assert catalog(make) == {
        "Example Networks SW-1": ["SW-1-A"],
        "Example Networks SW-2": ["SW-2-A"],
    }


@apart_or_not
def test_spellings_handed_on_from_model_to_model_go_in_the_order_of_the_rows(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    names = ["SW-1", "SW-2", "SW-3"]
    for name in names:
        model(name, f"{name}-A")
    # Each row but the first takes what the row before it gave up.
    handed_on = [row("SW-1", "SW-9-A"), row("SW-2", "SW-1-A"), row("SW-3", "SW-2-A")]
    answers, _ = worked(files, make, handed_on[::-1], apart)
    assert answers == [
        has_alias("SW-2-A", "SW-2"),
        has_alias("SW-1-A", "SW-1"),
        respelled(["SW-1-A"], ["SW-9-A"]),
    ]
    answers, _ = worked(files, make, [row("SW-1", "SW-1-A")], 0)
    assert answers == [respelled(["SW-9-A"], ["SW-1-A"])]
    answers, _ = worked(files, make, handed_on, 0)
    assert answers == [
        respelled(["SW-1-A"], ["SW-9-A"]),
        respelled(["SW-2-A"], ["SW-1-A"]),
        respelled(["SW-3-A"], ["SW-2-A"]),
    ]


# --- a PID that is changed -------------------------------------------------------------


@apart_or_not
def test_a_pid_changed_to_the_alias_of_another_model_is_refused_until_it_is_free(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    one, two, three = model("SW-1", "SW-1-A"), model("SW-2", "SW-2-A"), model("SW-3")
    answers, at = worked(
        files,
        make,
        [
            of(one, pid="SW-2-A"),
            # To an alias of its own, which is its alias no more: its old PID is free.
            of(two, pid="sw-2-a"),
            row("SW-2"),
            row("SW-4", "SW-2-A"),
            row("SW-2-A"),
            # The first is as it was, with its PID and its spelling.
            row("SW-5", "SW-1-A"),
            of(three, pid="SW-1"),
        ],
        apart,
    )
    assert answers == [
        has_alias("SW-2-A", "SW-2", field="pid"),
        updated(pid=("SW-2", "sw-2-a"), pid_aliases=(["SW-2-A"], [])),
        made("SW-2"),
        has_pid("SW-2-A", "sw-2-a"),
        twice(at[1]),
        has_alias("SW-1-A", "SW-1"),
        refused("pid", "this vendor already has an entry with this PID"),
    ]
    assert catalog(make) == {
        "Example Networks SW-1": ["SW-1-A"],
        "Example Networks SW-2": [],
        "Example Networks sw-2-a": [],
        "Example Networks SW-3": [],
    }


@apart_or_not
def test_the_pid_that_a_model_had_is_another_models_alias_and_its_spellings_stay(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    one, two = model("SW-1", "SW-1-A"), model("SW-2")
    answers, _ = worked(
        files,
        make,
        [
            # The third row gives SW-1 to its model, which it names by its HID alone, and
            # is worked before the first, which names SW-1 as its successor (P-377 (6)).
            row("SW-0", successor_vendor=NETWORKS_INC, successor_pid="SW-1"),
            of(one, pid="SW-9", pid_aliases="SW-1-A;SW-9-A"),
            of(two, pid_aliases="SW-1"),
            row("SW-3", "SW-9"),
            row("SW-4", "SW-1-A"),
            # By the PID it had the model is found no more: that is the second's alias.
            row("SW-5", successor_vendor=NETWORKS_INC, successor_pid="SW-1"),
        ],
        apart,
    )
    assert answers == [
        follows("SW-0", "SW-2"),
        updated(pid=("SW-1", "SW-9"), pid_aliases=(["SW-1-A"], ["SW-1-A", "SW-9-A"])),
        respelled([], ["SW-1"]),
        has_pid("SW-9", "SW-9"),
        has_alias("SW-1-A", "SW-9"),
        follows("SW-5", "SW-2"),
    ]


# --- a row that is refused once it has written -----------------------------------------


@apart_or_not
def test_what_a_refused_row_gave_is_free_again(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    there, ten = model("SW-9", "SW-9-A"), model("SW-10")
    answers, _ = worked(
        files,
        make,
        [
            # Refused for its tag, once the model is made with its spelling.
            row("SW-1", "SW-1-A", tags="no-such-tag"),
            row("SW-2", "SW-1-A;SW-1"),
            # Refused for its value, once its successor is made for the reference.
            row(
                "SW-3",
                "SW-3-A",
                successor_vendor=NETWORKS_INC,
                successor_pid="SW-NEW",
                est_value="-5",
            ),
            # By its HID. It gives no SW-NEW: a row that did would be worked before the row
            # that names it (P-377 (6)). The model that row made for the reference is gone.
            of(ten, pid_aliases="SW-3-A;SW-3"),
            # A model that was there, renamed, respelled and refused, is as it was.
            of(there, pid="SW-8", pid_aliases="SW-8-A", tags="no-such-tag"),
            row("SW-5", "SW-9-A"),
            row("SW-6", "SW-8;SW-8-A"),
            row("SW-7", "SW-9"),
            # And the spelling that is there still finds it, for the first time in the file.
            row("sw-9-a", model_name="as it was"),
            # A vendor that a refused row made is made again, and has no model yet.
            row("CAB-1", "CAB-1-A", vendor="Example Cables", est_value="-5", successor_pid="CAB-2"),
            row("CAB-3", "CAB-1-A;CAB-2", vendor="Example Cables"),
        ],
        apart,
    )
    no_tag = refused("tags", "there is no tag no-such-tag")
    assert answers == [
        no_tag,
        made("SW-2", "SW-1-A", "SW-1"),
        refused("est_value", "a number that is not negative"),
        respelled([], ["SW-3-A", "SW-3"]),
        no_tag,
        has_alias("SW-9-A", "SW-9"),
        made("SW-6", "SW-8", "SW-8-A"),
        has_pid("SW-9", "SW-9"),
        updated(model_name=(None, "as it was")),
        refused("est_value", "a number that is not negative"),
        made(
            "CAB-3",
            "CAB-1-A",
            "CAB-2",
            vendor="Example Cables",
            notes=["creates the vendor Example Cables, to be reviewed"],
        ),
    ]
    assert catalog(make) == {
        "Example Cables CAB-3": ["CAB-1-A", "CAB-2"],
        "Example Networks SW-10": ["SW-3-A", "SW-3"],
        "Example Networks SW-2": ["SW-1-A", "SW-1"],
        "Example Networks SW-6": ["SW-8", "SW-8-A"],
        "Example Networks SW-9": ["SW-9-A"],
    }


# --- successors, and the models made for a reference -----------------------------------


@apart_or_not
def test_a_successor_is_named_by_a_spelling_as_it_stands_at_its_row(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    old, other = model("SW-8", "SW-8-A"), model("SW-9", "SW-9-A", "SW-9-B")
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1", "SW-1-A"),
            row("SW-2", successor_pid="sw-1-a"),
            row("SW-3", successor_pid="SW-8-A"),
            row("SW-4", successor_pid="SW-9-A"),
            row("SW-5", successor_pid="SW-9-B"),
            of(old, pid_aliases="!clear"),
            of(other, pid_aliases="SW-9-B"),
            # A spelling that is nobody's now is found no more: the file makes a model of it.
            row("SW-6", successor_pid="SW-8-A"),
            row("SW-7", successor_pid="sw-8-a"),
            row("SW-10", successor_pid="SW-9-B"),
            # One that another row has taken since finds that row's model.
            row("SW-11", "SW-9-A"),
            row("SW-12", successor_vendor=NETWORKS_INC, successor_pid="SW-9-A"),
        ],
        apart,
    )
    assert answers == [
        made("SW-1", "SW-1-A"),
        follows("SW-2", "SW-1"),
        follows("SW-3", "SW-8"),
        # The row that takes the spelling is worked before the rows that name it so.
        follows("SW-4", "SW-11"),
        follows("SW-5", "SW-9"),
        respelled(["SW-8-A"], []),
        respelled(["SW-9-A", "SW-9-B"], ["SW-9-B"]),
        follows("SW-6", "SW-8-A", notes=[to_review("SW-8-A")]),
        follows("SW-7", "SW-8-A"),
        follows("SW-10", "SW-9"),
        made("SW-11", "SW-9-A"),
        follows("SW-12", "SW-11"),
    ]


@apart_or_not
def test_the_row_of_a_successor_is_worked_first_wherever_it_stands(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    model("SW-9", "SW-9-A")
    answers, _ = worked(
        files,
        make,
        [
            # It takes what its successor's row, further on, gives up.
            row("SW-1", "SW-9-A", successor_pid="SW-9"),
            # And is named by a spelling that only a later row gives.
            row("SW-2", successor_pid="SW-3-A"),
            row("SW-3", "SW-3-A"),
            row("SW-9", "!clear"),
        ],
        apart,
    )
    assert answers == [
        made("SW-1", "SW-9-A", successor_vendor=NETWORKS, successor_pid="SW-9"),
        follows("SW-2", "SW-3"),
        made("SW-3", "SW-3-A"),
        respelled(["SW-9-A"], []),
    ]


@apart_or_not
def test_the_row_of_a_successor_is_worked_first_whatever_name_of_the_vendor_each_uses(
    files: Files, make: Maker, vendors: dict[str, dict[str, Any]], apart: int
) -> None:
    """By the vendor's other name, by its HID or written otherwise, in the row of the
    successor or in the rows that name it: that row makes the model with what it gives, and
    no model is made of the alias that names it (P-365)."""
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1", successor_vendor=NETWORKS_INC, successor_pid="SW-2-A"),
            row("SW-3", vendor=NETWORKS_INC, successor_pid="SW-2"),
            row("SW-4", successor_vendor=vendors[NETWORKS]["hid"], successor_pid="sw-2"),
            row("SW-2", "SW-2-A", vendor=" example networks "),
        ],
        apart,
    )
    assert answers == [
        follows("SW-1", "SW-2"),
        follows("SW-3", "SW-2"),
        follows("SW-4", "SW-2"),
        made("SW-2", "SW-2-A"),
    ]


@apart_or_not
def test_a_model_made_for_a_reference_is_described_by_its_own_row(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    """Two models that name each other, by any name of the vendor: the first row of each
    pair makes the second's model for the reference, which its row then describes."""
    answers, at = worked(
        files,
        make,
        [
            row("SW-1", successor_pid="SW-2"),
            row("SW-2", "SW-2-A", successor_pid="SW-1"),
            row("SW-3", successor_vendor=NETWORKS_INC, successor_pid="SW-4"),
            # What is made for a reference has its PID, and no row may give it another.
            # Each of these names SW-3, so that it is worked after the pair (P-365).
            row("SW-5", "SW-4", successor_pid="SW-3"),
            row("sw-4", "SW-4-A", vendor=NETWORKS_INC, successor_pid="SW-3"),
            row("SW-6", "SW-4-A", successor_pid="SW-3"),
            row("SW-7", successor_vendor=NETWORKS_INC, successor_pid="SW-4-A"),
            row("SW-4", successor_pid="SW-3"),
            # One made of a spelling keeps its model from having it.
            row("SW-8", successor_vendor=NETWORKS_INC, successor_pid="SW-9-A"),
            row("SW-9", "SW-9-A", successor_pid="SW-8"),
        ],
        apart,
    )
    assert answers == [
        follows("SW-1", "SW-2", notes=[to_review("SW-2")]),
        made("SW-2", "SW-2-A", successor_vendor=NETWORKS, successor_pid="SW-1"),
        follows("SW-3", "SW-4", notes=[to_review("SW-4")]),
        # Its row may write the PID otherwise, and the model is written so from then on.
        has_pid("SW-4", "sw-4"),
        made("sw-4", "SW-4-A", successor_vendor=NETWORKS, successor_pid="SW-3"),
        has_alias("SW-4-A", "sw-4"),
        follows("SW-7", "sw-4"),
        twice(at[4]),
        follows("SW-8", "SW-9-A", notes=[to_review("SW-9-A")]),
        has_pid("SW-9-A", "SW-9-A"),
    ]
    assert catalog(make) == {
        "Example Networks SW-1": [],
        "Example Networks SW-2": ["SW-2-A"],
        "Example Networks SW-3": [],
        "Example Networks sw-4": ["SW-4-A"],
        "Example Networks SW-7": [],
        "Example Networks SW-8": [],
        "Example Networks SW-9-A": [],
    }


@apart_or_not
def test_a_model_that_names_itself_as_its_successor_is_told_so_and_leaves_nothing(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    """By its PID or by a spelling of its own, as the row leaves them, and by any name of the
    vendor: the row is told so, and no model is made for the reference (P-365). A spelling
    that another model has names that model."""
    model("SW-1", "SW-1-A")
    there, moved = model("SW-6"), model("SW-7")
    model("SW-9", "SW-9-A")
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1", successor_pid="SW-1-A"),
            row("SW-2", "SW-2-A", successor_pid="SW-2"),
            row("SW-3", "SW-3-A", successor_pid="SW-3-A"),
            row("SW-5", "SW-5-A", successor_vendor=NETWORKS_INC, successor_pid="sw-5-a"),
            of(there, pid_aliases="SW-6-A", successor_pid="SW-6-A"),
            # Its successor is of the vendor it goes to, where it is the model itself.
            of(moved, vendor=OPTICS, successor_pid="SW-7"),
            row("SW-8", "SW-9-A", successor_pid="SW-9-A"),
            row("SW-4", "SW-2;SW-2-A;SW-3-A;SW-5-A;SW-6-A"),
        ],
        apart,
    )
    itself = refused("successor_pid", "a model does not replace itself")
    assert answers == [
        *[itself] * 6,
        has_alias("SW-9-A", "SW-9"),
        made("SW-4", "SW-2", "SW-2-A", "SW-3-A", "SW-5-A", "SW-6-A"),
    ]
    assert catalog(make) == {
        "Example Networks SW-1": ["SW-1-A"],
        "Example Networks SW-4": ["SW-2", "SW-2-A", "SW-3-A", "SW-5-A", "SW-6-A"],
        "Example Networks SW-6": [],
        "Example Networks SW-7": [],
        "Example Networks SW-9": ["SW-9-A"],
    }


@pytest.mark.parametrize("last", ["refused", "unmatched", "unreadable"])
def test_an_apply_works_the_rows_in_the_order_of_the_preview(
    files: Files, make: Maker, model: Callable, last: str
) -> None:
    """The last row gives the PID that the row of SW-0 names as its successor, so the preview
    works SW-0 after it, and after the rows that change the model of that PID. The apply
    leaves the last row out, and still works SW-0 where the preview did (P-365). The order
    is worked out from every row of the file, one that could not be read among them."""
    model("SW-0")
    one, two = model("SW-1"), model("SW-2")
    answers, _ = worked(
        files,
        make,
        [
            row("SW-0", successor_pid="SW-1"),
            of(one, pid="SW-9"),
            of(two, pid_aliases="SW-1"),
            {
                "refused": row("SW-1"),
                "unmatched": row("SW-7", "SW-1"),
                "unreadable": row("SW-1", est_value="lots"),
            }[last],
        ],
        0,
        mode="update" if last == "unmatched" else "upsert",
    )
    assert answers == [
        updated(successor_vendor=(None, NETWORKS), successor_pid=(None, "SW-2")),
        updated(pid=("SW-1", "SW-9")),
        respelled([], ["SW-1"]),
        {
            "refused": twice(3),
            "unmatched": ("unmatched", {}, []),
            "unreadable": refused("est_value", "a number with at most two decimal places"),
        }[last],
    ]


# --- two vendors, and a model that goes to another ---------------------------------------


@apart_or_not
def test_the_same_spelling_is_one_models_of_each_vendor(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    answers, at = worked(
        files,
        make,
        [
            row("SW-1", "SW-A"),
            row("OPT-1", "SW-A", vendor=OPTICS),
            # By the spelling, each vendor's own.
            row("SW-A", vendor=OPTICS),
            row("SW-A", vendor=NETWORKS_INC),
            # A vendor that the file makes, and one called by two names.
            row("SW-1", "SW-A", vendor="Example Cables"),
            row("CAB-2", "SW-A", vendor="example cables"),
            row("SW-2", "SW-A", vendor=NETWORKS_INC),
            # A successor of another vendor is named by what that vendor's model has.
            row("SW-3", successor_vendor="Example Cables", successor_pid="SW-A"),
        ],
        apart,
    )
    assert answers == [
        made("SW-1", "SW-A"),
        made("OPT-1", "SW-A", vendor=OPTICS),
        twice(at[1]),
        twice(at[0]),
        made(
            "SW-1",
            "SW-A",
            vendor="Example Cables",
            notes=["creates the vendor Example Cables, to be reviewed"],
        ),
        has_alias("SW-A", "SW-1", vendor="Example Cables"),
        has_alias("SW-A", "SW-1"),
        made("SW-3", successor_vendor="Example Cables", successor_pid="SW-1"),
    ]


@apart_or_not
def test_a_model_given_another_vendor_takes_its_spellings_there(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    there = model("SW-1", "SW-1-A")
    going = model("OPT-1", "SW-1-A", "OPT-1-A", vendor=OPTICS)
    held = model("OPT-2", "SW-1", vendor=OPTICS)
    answers, _ = worked(
        files,
        make,
        [
            of(there, pid_aliases="!clear"),
            of(going, vendor=NETWORKS),
            # What it took with it is free where it was, and taken where it is.
            row("OPT-3", "OPT-1-A;OPT-1", vendor=OPTICS),
            row("SW-2", "OPT-1-A"),
            row("SW-3", "sw-1-a"),
            row("SW-4", "OPT-1"),
            # One whose spelling is a PID there stays, and keeps the spelling.
            of(held, vendor=NETWORKS),
            row("OPT-4", "SW-1", vendor=OPTICS),
        ],
        apart,
    )
    assert answers == [
        respelled(["SW-1-A"], []),
        updated(vendor=(OPTICS, NETWORKS)),
        made("OPT-3", "OPT-1-A", "OPT-1", vendor=OPTICS),
        has_alias("OPT-1-A", "OPT-1"),
        has_alias("sw-1-a", "OPT-1"),
        has_pid("OPT-1", "OPT-1"),
        has_pid("SW-1", "SW-1"),
        has_alias("SW-1", "OPT-2", vendor=OPTICS),
    ]


# --- the modes, and a model that is retired ----------------------------------------------


@apart_or_not
@pytest.mark.parametrize("mode", ["create", "upsert", "update"])
def test_each_mode_finds_a_model_by_its_spellings_as_they_stand(
    files: Files, make: Maker, model: Callable, apart: int, mode: str
) -> None:
    model("SW-1", "SW-1-A")
    model("SW-2", "SW-2-A")
    answers, at = worked(
        files,
        make,
        [
            # A row that the mode `create` refuses frees nothing, and one that `update`
            # passes over gives nothing.
            row("SW-1-A", "SW-1-B"),
            row("SW-3", "SW-1-A"),
            row("SW-4", "SW-4-A"),
            row("SW-4-A"),
            row("SW-2", "SW-2-A;SW-4-A"),
            row("SW-5", "SW-4-B"),
            row("SW-1-B"),
        ],
        apart,
        mode=mode,
    )
    # The model that the row finds is named (P-377 (3)).
    exists = ", and the mode is create"
    unmatched = ("unmatched", {}, [])
    assert (
        answers
        == {
            "create": [
                refused("", f"SW-1-A is an alias of {NETWORKS} SW-1{exists}"),
                has_alias("SW-1-A", "SW-1"),
                made("SW-4", "SW-4-A"),
                twice(at[2]),
                refused("", f"this vendor already has the PID SW-2{exists}"),
                made("SW-5", "SW-4-B"),
                made("SW-1-B"),
            ],
            "upsert": [
                respelled(["SW-1-A"], ["SW-1-B"]),
                made("SW-3", "SW-1-A"),
                made("SW-4", "SW-4-A"),
                twice(at[2]),
                has_alias("SW-4-A", "SW-4"),
                made("SW-5", "SW-4-B"),
                twice(at[0]),
            ],
            "update": [
                respelled(["SW-1-A"], ["SW-1-B"]),
                unmatched,
                unmatched,
                unmatched,
                respelled(["SW-2-A"], ["SW-2-A", "SW-4-A"]),
                unmatched,
                twice(at[0]),
            ],
        }[mode]
    )


@apart_or_not
def test_a_file_that_adds_nothing_names_a_successor_by_a_spelling_there_is(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    for number in range(1, 5):
        model(f"SW-{number}", f"SW-{number}-A")
    answers, _ = worked(
        files,
        make,
        [
            row("SW-1", successor_vendor=NETWORKS_INC, successor_pid="SW-2-A"),
            row("SW-2", "SW-2-B"),
            row("SW-3", successor_vendor=NETWORKS_INC, successor_pid="SW-2-B"),
            row("SW-4", successor_vendor=NETWORKS_INC, successor_pid="SW-2-A"),
        ],
        apart,
        mode="update",
    )
    assert answers == [
        updated(successor_vendor=(None, NETWORKS), successor_pid=(None, "SW-2")),
        respelled(["SW-2-A"], ["SW-2-B"]),
        updated(successor_vendor=(None, NETWORKS), successor_pid=(None, "SW-2")),
        refused("successor_pid", f"there is no model SW-2-A of {NETWORKS} in the catalog"),
    ]


@apart_or_not
def test_a_retired_model_keeps_its_spellings_until_a_row_takes_them_off(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    for name in ("SW-1", "SW-2"):
        entry = model(name, f"{name}-A")
        make.post(f"/catalog-entries/{entry['hid']}/retire", {"row_version": 1}, 200)
    answers, _ = worked(
        files,
        make,
        [
            row("SW-3", "SW-1-A"),
            row("SW-4", "SW-1"),
            row("SW-1-A"),
            row("SW-2", "!clear"),
            row("SW-5", "SW-2-A"),
        ],
        apart,
    )
    assert answers == [
        has_alias("SW-1-A", "SW-1"),
        has_pid("SW-1", "SW-1"),
        ("unchanged", {}, []),
        respelled(["SW-2-A"], []),
        made("SW-5", "SW-2-A"),
    ]


# --- the SNMP identifiers of a model ---------------------------------------------------


@apart_or_not
def test_an_identifier_is_held_by_one_model_as_the_rows_before_left_it(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    """Looked for in the lists of every model as a spelling is, but of every vendor."""
    model("SW-1", sys_object_ids=[f"{BENEATH}.1"])

    def taken(number: int, by: str) -> tuple[Any, ...]:
        return refused(
            "sys_object_ids",
            f"{by} has {BENEATH}.{number}. One that several models answer belongs on none of them",
        )

    answers, _ = worked(
        files,
        make,
        [
            row("SW-2", sys_object_ids=f"{BENEATH}.1"),
            row("SW-1", sys_object_ids=f"{BENEATH}.2"),
            row("OPT-1", vendor=OPTICS, sys_object_ids=f".{BENEATH}.1"),
            row("SW-3", sys_object_ids=f"{BENEATH}.3;{BENEATH}.1"),
            # What a refused row gave besides is free, and a number is compared whole.
            row("SW-4", sys_object_ids=f"{BENEATH}.3;{BENEATH}.11"),
            row("SW-5", sys_object_ids=f"{BENEATH}.4", tags="no-such-tag"),
            row("OPT-2", vendor=OPTICS, sys_object_ids=f"{BENEATH}.4"),
            row("OPT-3", vendor=OPTICS, sys_object_ids=f"{BENEATH}.2"),
        ],
        apart,
    )
    one, two = [f"{BENEATH}.1"], [f"{BENEATH}.2"]
    assert answers == [
        taken(1, f"{NETWORKS} SW-1"),
        updated(sys_object_ids=(one, two)),
        made("OPT-1", vendor=OPTICS, sys_object_ids=one),
        taken(1, f"{OPTICS} OPT-1"),
        made("SW-4", sys_object_ids=[f"{BENEATH}.3", f"{BENEATH}.11"]),
        refused("tags", "there is no tag no-such-tag"),
        made("OPT-2", vendor=OPTICS, sys_object_ids=[f"{BENEATH}.4"]),
        taken(2, f"{NETWORKS} SW-1"),
    ]


# --- a long file, and any file ---------------------------------------------------------


def test_what_the_first_rows_of_a_long_file_gave_and_freed_holds_for_the_last(
    files: Files, make: Maker, model: Callable
) -> None:
    """A run lets go of the records it has worked on every so many rows: what those rows
    did to the spellings stands all the same."""
    one, two = model("SW-1", "SW-1-A", "SW-1-B"), model("SW-2", "SW-2-A")
    first = [
        row("SW-3", "SW-3-A"),
        of(one, pid_aliases="SW-1-B"),
        of(two, pid="SW-9"),
        row("SW-4", "SW-4-A", tags="no-such-tag"),
        # No row gives SW-6, so this is worked where it stands, and makes it for the
        # reference: a row that gave it would be worked first (P-365).
        row("SW-5", successor_vendor=NETWORKS_INC, successor_pid="SW-6"),
    ]
    last = [
        row("SW-3-A"),
        row("SW-7", "SW-1-A;SW-2;SW-4;SW-4-A"),
        row("SW-8", "SW-1-B"),
        row("SW-10", "SW-2-A"),
        row("SW-11", successor_vendor=NETWORKS_INC, successor_pid="sw-6"),
    ]
    between = [filler(number) for number in range(LET_GO + 10)]
    text = table([*first, *between, *last])
    preview = files.preview("catalog_entries", text)
    found = all_rows(make, preview["job"])
    assert [said(one) for one in (*found[: len(first)], *found[-len(last) :])] == [
        made("SW-3", "SW-3-A"),
        respelled(["SW-1-A", "SW-1-B"], ["SW-1-B"]),
        updated(pid=("SW-2", "SW-9")),
        refused("tags", "there is no tag no-such-tag"),
        follows("SW-5", "SW-6", notes=[to_review("SW-6")]),
        twice(1),
        made("SW-7", "SW-1-A", "SW-2", "SW-4", "SW-4-A"),
        has_alias("SW-1-B", "SW-1"),
        has_alias("SW-2-A", "SW-9"),
        follows("SW-11", "SW-6"),
    ]
    job = files.apply(preview, skip_rejected=True)
    assert (job["status"], job["stale"], job["applied"]) == ("applied", 0, len(between) + 6)
    # Loaded again, every row that was applied finds its model as it is.
    again = files.preview("catalog_entries", text)["job"]
    assert (again["created"], again["updated"]) == (0, 0)


# The spellings that only the models there have, one to each, and two that nobody has. A row
# names a successor by one of them and gives none, so that no row waits for another (P-365).
SUCCESSORS = (*(f"T-{number}" for number in range(0, 48, 4)), "S-NEW-1", "S-NEW-2")


def any_rows(
    chance: random.Random, there: Sequence[dict[str, Any]], vendors: Sequence[str], count: int
) -> list[dict[str, str]]:
    """Rows of every kind over a few spellings, so that they meet again and again. None
    names a successor that another describes, so that they are worked as they stand."""
    spellings = [f"S-{number}" for number in range(60)]
    waiting = list(there)
    chance.shuffle(waiting)
    rows = []
    for _ in range(count):
        aliases = ";".join(chance.sample(spellings, chance.choice([0, 1, 1, 2, 3]))) or "!clear"
        more = {"pid_aliases": aliases} if chance.random() < 0.8 else {}
        if waiting and chance.random() < 0.3:
            # One that was there, renamed or given another vendor as often as not.
            one = of(waiting.pop(), **more)
            if chance.random() < 0.4:
                one["pid"] = chance.choice(spellings)
            if chance.random() < 0.2:
                one["vendor"] = chance.choice(vendors)
        else:
            one = row(chance.choice(spellings), vendor=chance.choice(vendors)) | more
        if chance.random() < 0.2:
            one["successor_vendor"] = chance.choice(vendors) + " Inc"
            one["successor_pid"] = chance.choice(SUCCESSORS)
        if chance.random() < 0.1:
            one["tags"] = "no-such-tag"
        rows.append(one)
    return rows


@pytest.mark.parametrize(("seed", "count"), [(1, 60), (2, 60), (3, 110), (4, 110)])
def test_a_file_does_what_its_rows_do_each_in_a_file_of_its_own(
    files: Files, make: Maker, seed: int, count: int
) -> None:
    """Nothing is kept from one file to the next, so a file of one row finds the catalog as
    it is stored. The same rows over the same catalog, under other vendors, are loaded in
    one file and in as many as there are rows: each says the same, and leaves the same."""
    worlds = []
    for world in ("One", "Two"):
        chance = random.Random(seed)  # noqa: S311 - a choice of rows that is made again alike
        names = [f"Maker {world} {letter}" for letter in "AB"]
        there = []
        for name in names:
            vendor = make.vendor(name, aliases=[f"{name} Inc"])
            for number in range(0, 48, 4):
                aliases = [f"S-{number + one}" for one in (1, 2) if chance.random() < 0.7]
                there.append(
                    make.entry(vendor, f"S-{number}", pid_aliases=[*aliases, f"T-{number}"])
                )
        worlds.append(any_rows(chance, there, names, count))

    def alike(answer: Any) -> Any:
        """What is said, with the vendors of the second world called as those of the first."""
        return json.loads(json.dumps(answer).replace("Maker Two", "Maker One"))

    whole = files.preview("catalog_entries", table(worlds[0]))
    expected = [said(one) for one in all_rows(make, whole["job"])]
    job = files.apply(whole, skip_rejected=True)
    assert (job["status"], job["stale"], job["rejected"]) == (
        "applied",
        0,
        sum(says[0] == "rejected" for says in expected),
    )

    row_of: dict[str, int] = {}
    for number, (one, says) in enumerate(zip(worlds[1], expected, strict=True), start=1):
        preview = files.preview("catalog_entries", table([one]))
        [alone] = preview["rows"]
        if alone["record_hid"] in row_of:
            # Within one file a second row of the same model is refused for that alone.
            assert says == twice(row_of[alone["record_hid"]]), (number, one)
            continue
        if alone["outcome"] != "rejected" and alone["record_hid"] in _made_for_a_reference(make):
            # Made by an earlier row for its successor, and within one file this row's own.
            assert says[0] == "create", (number, one)
        else:
            assert alike(said(alone)) == alike(says), (number, one)
        if alone["outcome"] != "rejected":
            [done] = all_rows(make, files.apply(preview))
            row_of[done["record_hid"]] = number
    # The rows met: some were refused a spelling, some found a model twice, some were taken.
    assert {says[0] for says in expected} >= {"create", "update", "rejected"}
    left = catalog(make)
    assert {name: left[name] for name in left if name.startswith("Maker One")} == {
        alike(name): left[name] for name in left if name.startswith("Maker Two")
    }


def _made_for_a_reference(make: Maker) -> set[str]:
    found = make.get("/catalog-entries", filter="review_status:eq:unreviewed", limit=1000)
    return {one["hid"] for one in found["items"]}


# --- somebody else changes the catalog -------------------------------------------------


class Somebody:
    """Another person, who changes the spellings of a model by the API."""

    def __init__(self, make: Maker) -> None:
        self.make = make

    def spells(self, entry: dict[str, Any], *aliases: str) -> None:
        path = f"/catalog-entries/{entry['hid']}"
        version = self.make.get(path)["row_version"]
        self.make.patch(path, {"row_version": version, "pid_aliases": list(aliases)})


def applied_as(make: Maker, job: dict[str, Any], at: Sequence[int]) -> list[Any]:
    """What the apply did with some rows of a file: why it left one out, or the outcome."""
    found = all_rows(make, job)
    return [
        [why["message"] for why in one["applied_reasons"]] or one["applied_outcome"]
        for one in (found[number - 1] for number in at)
    ]


def taken_now(text: str, pid: str) -> list[str]:
    """Why the apply leaves out a row of a new model: a spelling that it gives is another
    model's now. No record was made since the preview (P-365)."""
    return [f"{text} is an alias of {NETWORKS} {pid}: preview it again"]


DOES_OTHERWISE = ["would no longer do what was previewed: preview it again"]
CHANGED_SINCE = ["changed since the preview: preview it again"]

# Rows that each rest on the spellings as they are when the file is previewed.
RESTING = (
    row("SW-1", "SW-1-A"),
    row("SW-2", "SW-2-A"),
    row("SW-3-A"),
    row("SW-4", successor_vendor=NETWORKS_INC, successor_pid="OLD-1-A"),
    row("SW-5", successor_vendor=NETWORKS_INC, successor_pid="OLD-2-A"),
    row("SW-6", successor_vendor=NETWORKS_INC, successor_pid="SW-6-A"),
    row("OLD-3-A", model_name="found by a spelling"),
    row("SW-7", "SW-7-A"),
)


def changes_what_they_rest_on(make: Maker, model: Callable) -> Callable[[], None]:
    """Make the models that `RESTING` names, and return what changes them afterwards."""
    one, two, three = (model(f"OLD-{number}", f"OLD-{number}-A") for number in (1, 2, 3))
    four, five = model("OLD-4"), model("OLD-5", "OLD-5-A")
    somebody = Somebody(make)

    def change() -> None:
        # Given to others: what SW-1 and SW-6 would have, and the PID of SW-3-A.
        somebody.spells(four, "SW-1-A", "SW-3-A")
        somebody.spells(five, "SW-6-A")
        # Taken off: one is nobody's, one has gone to another model, one to the first.
        somebody.spells(one)
        somebody.spells(two)
        somebody.spells(three, "OLD-2-A")

    return change


AFTER_THE_CHANGE = [
    taken_now("SW-1-A", "OLD-4"),
    "create",
    taken_now("SW-3-A", "OLD-4"),
    DOES_OTHERWISE,
    DOES_OTHERWISE,
    DOES_OTHERWISE,
    CHANGED_SINCE,
    "create",
]


@apart_or_not
def test_an_apply_reads_the_spellings_as_they_are_now_and_not_as_previewed(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    change = changes_what_they_rest_on(make, model)
    text, at = spread(RESTING, apart)
    preview = files.preview("catalog_entries", text)
    assert preview["job"]["rejected"] == 0
    change()
    job = files.apply(preview)
    assert (job["status"], job["stale"]) == ("applied", 6)
    assert applied_as(make, job, at) == AFTER_THE_CHANGE
    left = catalog(make)
    assert {name.removeprefix(f"{NETWORKS} "): left[name] for name in left} == {
        "OLD-1": [],
        "OLD-2": [],
        "OLD-3": ["OLD-2-A"],
        "OLD-4": ["SW-1-A", "SW-3-A"],
        "OLD-5": ["SW-6-A"],
        "SW-2": ["SW-2-A"],
        "SW-7": ["SW-7-A"],
    }


# One batch that reads the spellings and gives some, and then the rows that rest on them.
FIRST_BATCH = [
    row("SW-0", "SW-0-A", successor_vendor=NETWORKS_INC, successor_pid="OLD-1-A"),
    *(filler(number) for number in range(1, BATCH)),
]
IN_THE_SECOND = range(BATCH + 1, BATCH + 1 + len(RESTING))


def test_each_batch_of_an_apply_reads_what_was_changed_since_the_one_before_it(
    files: Files, make: Maker, model: Callable, monkeypatch: pytest.MonkeyPatch
) -> None:
    change = changes_what_they_rest_on(make, model)
    preview = files.preview("catalog_entries", table([*FIRST_BATCH, *RESTING]))
    assert preview["job"]["rejected"] == 0
    applying = imports._apply_batch
    batches: list[int] = []

    def and_then_somebody_changes(*arguments: Any, **more: Any) -> Any:
        done = applying(*arguments, **more)
        batches.append(len(done))
        if len(batches) == 1:
            change()
        return done

    monkeypatch.setattr(imports, "_apply_batch", and_then_somebody_changes)
    job = files.apply(preview)
    assert batches == [BATCH, len(RESTING)]
    assert (job["status"], job["stale"]) == ("applied", 6)
    assert applied_as(make, job, IN_THE_SECOND) == AFTER_THE_CHANGE


def test_a_create_row_left_out_as_stale_keeps_the_field_of_its_conflict(
    files: Files, make: Maker, model: Callable
) -> None:
    """As a rejected row does, so that the page points at the cell (P-377 (4)). A row whose
    own key finds a model now is about the row as a whole, as before."""
    preview = files.preview("catalog_entries", table([row("SW-40", "SW-41"), row("SW-42")]))
    assert preview["job"]["rejected"] == 0
    model("SW-41")
    model("SW-42")
    job = files.apply(preview)
    assert [(one["applied_outcome"], one["applied_reasons"]) for one in all_rows(make, job)] == [
        (
            "stale",
            [
                {
                    "field": "pid_aliases",
                    "message": "this vendor already has the PID SW-41: preview it again",
                }
            ],
        ),
        (
            "stale",
            [{"field": "", "message": "this vendor already has the PID SW-42: preview it again"}],
        ),
    ]


@pytest.fixture
def fails_once(monkeypatch: pytest.MonkeyPatch) -> Callable[[int, Exception], None]:
    """Have the work of one row of an apply end in an error nobody foresaw, once."""

    def failing(number: int, error: Exception) -> None:
        one = imports._one
        failed: list[int] = []

        def fails(run: Any, which: Any, values: Any, result: Any) -> None:
            one(run, which, values, result)
            if result.row == number and not failed:
                failed.append(number)
                raise error

        monkeypatch.setattr(imports, "_one", fails)

    return failing


@pytest.mark.parametrize("changed", [False, True], ids=["as-it-was", "changed-meanwhile"])
def test_a_resumed_apply_reads_the_spellings_anew(
    files: Files, make: Maker, model: Callable, fails_once: Callable, changed: bool
) -> None:
    """It stops at its last row, so that what the rest of the batch gave is undone, and
    somebody may change the catalog before it is resumed."""
    change = changes_what_they_rest_on(make, model)
    preview = files.preview("catalog_entries", table([*FIRST_BATCH, *RESTING]))
    fails_once(IN_THE_SECOND[-1], RuntimeError("something nobody foresaw"))
    stopped = files.apply(preview)
    assert (stopped["status"], stopped["rows_done"]) == ("stopped", BATCH)
    if changed:
        change()
    job = files.apply(preview)
    assert (job["status"], job["rows_done"]) == ("applied", BATCH + len(RESTING))
    as_previewed = [one["outcome"] for one in all_rows(make, job)[BATCH:]]
    assert applied_as(make, job, IN_THE_SECOND) == (AFTER_THE_CHANGE if changed else as_previewed)


def test_a_resumed_apply_works_the_rows_in_the_order_of_the_preview(
    files: Files, make: Maker, model: Callable, fails_once: Callable
) -> None:
    """The first row names the model of the second as its successor, so the preview works it
    last, after the last row takes its alias off the model that has it. The first batch
    makes the successor, and the apply stops in the second. Resumed, it still works the
    first row last, and not before the row that frees its alias (P-365)."""
    there = model("OLD-1", "SW-0-A")
    rows = [
        row("SW-0", "SW-0-A", successor_pid="SW-1"),
        row("SW-1"),
        *(filler(number) for number in range(BATCH - 1)),
        of(there, pid_aliases="!clear"),
    ]
    preview = files.preview("catalog_entries", table(rows))
    assert preview["job"]["rejected"] == 0
    fails_once(1, RuntimeError("something nobody foresaw"))
    stopped = files.apply(preview)
    assert (stopped["status"], stopped["rows_done"]) == ("stopped", BATCH)
    job = files.apply(preview)
    assert (job["status"], job["applied"], job["stale"]) == ("applied", len(rows), 0)
    assert catalog(make) == {
        "Example Networks OLD-1": [],
        "Example Networks SW-0": ["SW-0-A"],
        "Example Networks SW-1": [],
    }


@pytest.mark.parametrize("changed", [False, True], ids=["as-it-was", "changed-meanwhile"])
def test_a_batch_that_waited_for_somebody_is_worked_again_from_its_first_row(
    files: Files,
    make: Maker,
    model: Callable,
    fails_once: Callable,
    monkeypatch: pytest.MonkeyPatch,
    changed: bool,
) -> None:
    """Another change held the writer's place too long: the batch is undone, with what its
    rows gave, and worked again, after that change."""
    change = changes_what_they_rest_on(make, model)
    preview = files.preview("catalog_entries", table(RESTING))
    locked = OperationalError("UPDATE", {}, sqlite3.OperationalError("database is locked"))
    fails_once(len(RESTING), locked)
    applying = imports._apply_batch
    waited: list[bool] = []

    def waits(*arguments: Any, **more: Any) -> Any:
        try:
            return applying(*arguments, **more)
        except OperationalError:
            waited.append(changed)
            if changed:
                change()
            raise

    monkeypatch.setattr(imports, "_apply_batch", waits)
    job = files.apply(preview)
    assert waited == [changed]
    assert job["status"] == "applied"
    as_previewed = [one["outcome"] for one in preview["rows"]]
    assert applied_as(make, job, range(1, len(RESTING) + 1)) == (
        AFTER_THE_CHANGE if changed else as_previewed
    )


@apart_or_not
def test_a_row_that_is_left_out_as_stale_gives_nothing_and_frees_nothing(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    """What it would do now, where it was worked to see that, is undone."""
    one, two, three, four = (model(f"OLD-{n}", f"OLD-{n}-A") for n in (1, 2, 3, 4))
    somebody = Somebody(make)
    text, at = spread(
        [
            of(one, pid_aliases="SW-1-A"),
            # The first row took the spelling off its model, and this makes a model of it.
            row("SW-2", "SW-2-A", successor_vendor=NETWORKS_INC, successor_pid="OLD-1-A"),
            of(
                two,
                pid_aliases="!clear",
                successor_vendor=NETWORKS_INC,
                successor_pid="OLD-3-A",
            ),
            row("SW-3", "OLD-2-A"),
            row("SW-4", "SW-4-A"),
        ],
        apart,
    )
    preview = files.preview("catalog_entries", text)
    found = all_rows(make, preview["job"])
    assert [said(found[number - 1]) for number in at] == [
        respelled(["OLD-1-A"], ["SW-1-A"]),
        made(
            "SW-2",
            "SW-2-A",
            successor_vendor=NETWORKS,
            successor_pid="OLD-1-A",
            notes=[to_review("OLD-1-A")],
        ),
        updated(
            pid_aliases=(["OLD-2-A"], []),
            successor_vendor=(None, NETWORKS),
            successor_pid=(None, "OLD-3"),
        ),
        made("SW-3", "OLD-2-A"),
        made("SW-4", "SW-4-A"),
    ]
    somebody.spells(one, "OLD-1-A", "OLD-1-B")
    somebody.spells(three)
    somebody.spells(four, "OLD-3-A")
    job = files.apply(preview)
    assert applied_as(make, job, at) == [
        CHANGED_SINCE,
        DOES_OTHERWISE,
        # Nobody changed its model, but the successor it names is another now.
        DOES_OTHERWISE,
        # Its spelling is still the model's that the row before would have taken it off.
        taken_now("OLD-2-A", "OLD-2"),
        "create",
    ]
    assert catalog(make) == {
        "Example Networks OLD-1": ["OLD-1-A", "OLD-1-B"],
        "Example Networks OLD-2": ["OLD-2-A"],
        "Example Networks OLD-3": [],
        "Example Networks OLD-4": ["OLD-3-A"],
        "Example Networks SW-4": ["SW-4-A"],
    }
    # What the stale rows would have given is anybody's.
    answers, _ = worked(files, make, [row("SW-5", "SW-1-A;SW-2-A;SW-2;SW-3")], 0)
    assert answers == [made("SW-5", "SW-1-A", "SW-2-A", "SW-2", "SW-3")]


# --- after a file, and other kinds of file ---------------------------------------------


@apart_or_not
def test_what_a_preview_gave_is_nobodys_once_it_ends(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    there = model("SW-1", "SW-1-A")
    text, at = spread([of(there, pid_aliases="!clear"), row("SW-2", "SW-1-A;SW-2-A")], apart)
    preview = files.preview("catalog_entries", text)
    assert preview["job"]["rejected"] == 0
    # The API answers as if the file had not been sent: the spelling is held, and the other free.
    taken = make.post(
        "/catalog-entries",
        {"vendor_hid": there["vendor_hid"], "pid": "SW-3", "pid_aliases": ["SW-1-A"]},
        409,
    )
    assert taken["detail"] == f"SW-1-A is an alias of {NETWORKS} SW-1"
    model("SW-4", "SW-2-A")
    # So does the next file.
    answers, _ = worked(files, make, [row("SW-3", "SW-1-A"), row("SW-3", "SW-2-A")], apart)
    assert answers == [has_alias("SW-1-A", "SW-1"), has_alias("SW-2-A", "SW-4")]
    job = files.apply(preview)
    assert applied_as(make, job, at) == ["update", taken_now("SW-2-A", "SW-4")]


@apart_or_not
def test_a_file_of_items_names_a_model_by_the_spellings_the_last_file_of_models_left(
    files: Files, make: Maker, model: Callable, apart: int
) -> None:
    """The items of a file are found the same way, and the two kinds are worked in turn by
    one worker, which keeps nothing of either from one file to the next."""
    switch, other = model("SW-1", "SW-1-A"), model("SW-2")
    others = [f"{NETWORKS},SW-2,FILL-{number:03d}" for number in range(apart * 2 + 1)]

    def items(prefix: str) -> list[tuple[str, dict[str, Any], list[str]]]:
        """Load items that name a model by three spellings, and say what each row did and
        the model of its item."""
        rows = [
            f" example networks , sw-1-a ,{prefix}-1",
            f"{NETWORKS},SW-1-B,{prefix}-2",
            f"{NETWORKS_INC},SW-1-B,{prefix}-3",
        ]
        text = "\n".join(["vendor,pid,serial_number", *rows[:1], *others, *rows[1:]]) + "\n"
        preview = files.preview("items", text)
        job = files.apply(preview)
        assert (job["status"], job["stale"], job["rejected"]) == ("applied", 0, 0)
        found = [all_rows(make, job)[number] for number in (0, -2, -1)]
        return [
            (
                one["outcome"],
                make.get(f"/items/{one['record_hid']}")["catalog"]["pid"],
                one["notes"],
            )
            for one in found
        ]

    # A spelling that nobody has makes a model of it, once.
    assert items("A") == [
        ("create", "SW-1", []),
        ("create", "SW-1-B", [to_review("SW-1-B")]),
        ("create", "SW-1-B", []),
    ]
    [stray] = make.get("/catalog-entries", filter="pid:eq:SW-1-B")["items"]
    rows = [
        of(stray, pid="SW-1-STRAY"),
        of(switch, pid_aliases="SW-1-B"),
        of(other, pid_aliases="SW-1-A"),
    ]
    answers, _ = worked(files, make, rows, apart)
    assert answers == [
        updated(pid=("SW-1-B", "SW-1-STRAY")),
        respelled(["SW-1-A"], ["SW-1-B"]),
        respelled([], ["SW-1-A"]),
    ]
    assert items("B") == [("create", "SW-2", []), ("create", "SW-1", []), ("create", "SW-1", [])]
    # And by the API, between one file of items and the next.
    somebody = Somebody(make)
    somebody.spells(other)
    somebody.spells(switch, "SW-1-A", "SW-1-B")
    assert items("C") == [("create", "SW-1", []), ("create", "SW-1", []), ("create", "SW-1", [])]


def test_a_file_of_items_that_adds_nothing_names_a_model_by_a_spelling_there_is(
    files: Files, make: Maker, model: Callable
) -> None:
    switch = model("SW-1", "SW-1-A")
    for number in (1, 2):
        make.item(serial_number=f"S{number}", hostname=f"site2-sw-0{number}")
    text = f"hostname,vendor,pid\nsite2-sw-01,{NETWORKS},sw-1-a\nsite2-sw-02,{NETWORKS},SW-1-B\n"
    preview = files.preview("items", text, mode="update")
    assert [said(one) for one in preview["rows"]] == [
        updated(vendor=(None, NETWORKS), pid=(None, "SW-1")),
        refused("pid", f"there is no model SW-1-B of {NETWORKS} in the catalog"),
    ]
    files.apply(preview, skip_rejected=True)
    [item] = make.get("/items", filter="hostname:eq:site2-sw-01")["items"]
    assert item["catalog_entry_hid"] == switch["hid"]


def test_a_purchase_line_finds_its_model_by_the_spellings_the_last_file_of_models_left(
    files: Files, make: Maker, model: Callable
) -> None:
    model("SW-1", "SW-1-A", "SW-1-SP=")
    model("OPT-1", "SW-A", vendor=OPTICS)
    files.load("purchase_requests", "reference\nRITM0012345\n")
    lines = [
        f"{NETWORKS},sw-1-a",
        ",SW-1-A",
        # A spare's, without the `=` that ends it.
        ",SW-1-SP",
        ",SW-A",
        f"{OPTICS},SW-1-A",
    ]
    text = "\n".join(
        [
            "request,line,vendor,part_number,quantity",
            *(f"RITM0012345,{number},{line},1" for number, line in enumerate(lines, start=1)),
        ]
    )

    def models() -> list[str | None]:
        """The model that each line has in a preview, and whether its notes say why not."""
        rows = files.preview("purchase_lines", text + "\n")["rows"]
        assert [one["outcome"] for one in rows] == ["create"] * len(lines)
        found = [changes(one).get("pid", (None, None))[1] for one in rows]
        assert [bool(one["notes"]) for one in rows] == [pid is None for pid in found]
        return found

    assert models() == ["SW-1", "SW-1", "SW-1", "OPT-1", None]
    files.load(
        "catalog_entries",
        table(
            [
                row("SW-1", "SW-1-SP"),
                row("SW-2", "SW-1-A;SW-A"),
                row("OPT-2", "SW-1-A", vendor=OPTICS),
            ]
        ),
    )
    # The second and the fourth are spellings of two vendors' models now.
    assert models() == ["SW-2", None, "SW-1", None, "OPT-2"]
    assert counts(files.load("purchase_lines", text + "\n")) == (5, 0, 0, 0)
    listed = {
        line["line"]: line["catalog"] and line["catalog"]["pid"]
        for line in make.get("/purchase-lines")["items"]
    }
    assert listed == {1: "SW-2", 2: None, 3: "SW-1", 4: None, 5: "OPT-2"}
