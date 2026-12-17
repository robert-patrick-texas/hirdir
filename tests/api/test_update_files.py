"""A file in the mode `update` changes only what is there (P-334): a row that finds no
record is `unmatched`, neither applied nor rejected, and holds nothing back."""

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from hirdir.domain import audit
from hirdir.io import imports
from hirdir.io.entities import ENTITIES, LISTS, LOAD_ORDER, entity
from hirdir.io.files import Row
from tests.api import test_cli
from tests.api.inventory import Maker
from tests.api.test_files import Files
from tests.api.test_removal import _delete
from tests.api.test_what_a_tool_reports import SYSTEM, _register, _registration, _system

NOWHERE = "01900000-0000-7000-8000-000000000000"
EXAMPLES = Path(__file__).parents[2] / "examples"
# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def lines(*rows: str) -> str:
    return "\n".join(rows) + "\n"


def counts(job: dict[str, Any]) -> tuple[int, int, int, int, int]:
    return tuple(  # type: ignore[return-value]
        job[name] for name in ("created", "updated", "unchanged", "unmatched", "rejected")
    )


def outcomes(preview: dict[str, Any]) -> list[str]:
    return [row["outcome"] for row in preview["rows"]]


# --- what is unmatched ---------------------------------------------------------------


def test_a_row_that_finds_no_record_is_unmatched_and_is_neither_applied_nor_rejected(
    make: Maker, files: Files, admin: dict[str, str]
) -> None:
    known, deleted = make.item(hostname="site2-sw-01"), make.item(hostname="site2-sw-02")
    _delete(make.client, admin, "/items", [deleted["hid"]])
    text = lines(
        "hid,hostname,observed_status",
        ",site2-sw-01,online",
        ",site2-sw-09,online",
        f"{NOWHERE},site2-sw-08,online",
        f"{deleted['hid']},,online",
        f"{known['hid']},,",
    )

    preview = files.preview("items", lines(*text.splitlines()[:5]), mode="update")

    job = preview["job"]
    assert (job["mode"], counts(job)) == ("update", (0, 1, 0, 3, 0))
    assert outcomes(preview) == ["update", "unmatched", "unmatched", "unmatched"]
    first = [
        {"row": 2, "key": "site2-sw-09", "note": None},
        {"row": 3, "key": "site2-sw-08", "note": None},
        # A row that gives its HID and nothing else it is known by is named by that.
        {"row": 4, "key": deleted["hid"], "note": None},
    ]
    assert job["unmatched_first"] == preview["unmatched_first"] == first
    for row in preview["rows"][1:]:
        assert (row["record_hid"], row["changes"], row["reasons"], row["notes"]) == (
            None,
            [],
            [],
            [],
        )
    applied = files.apply(preview)
    assert (applied["status"], applied["applied"], applied["stale"]) == ("applied", 1, 0)
    assert applied["rows_done"] == applied["row_count"] == 4
    # The list of them is what a person wants to see afterwards too.
    assert (applied["unmatched"], applied["unmatched_first"]) == (3, first)
    assert make.get("/items", limit=1)["total"] == 1
    assert make.get(f"/items/{known['hid']}")["observed_status"] == "online"
    rows = make.get(f"/imports/{job['hid']}/rows", applied_outcome="unmatched")
    assert [row["row"] for row in rows["items"]] == [2, 3, 4]
    assert make.get(f"/imports/{job['hid']}/rows", outcome="unmatched")["total"] == 3
    [event] = make.audit(record_type="import_job", record_hid=job["hid"], action="apply")
    assert {"field": "unmatched", "old": None, "new": 3} in event["changes"]


def test_a_row_is_named_by_its_host_name_or_by_the_identifier_its_tool_knows_it_by(
    make: Maker, files: Files
) -> None:
    _system(make)
    text = lines(
        "hid,external_id,hostname,observed_status",
        ",node-7,site2-sw-07,online",
        ",node-8,,online",
        f"{NOWHERE},node-9,,online",
    )

    preview = files.preview("items", text, mode="update", system=SYSTEM)

    assert [one["key"] for one in preview["unmatched_first"]] == ["site2-sw-07", "node-8", "node-9"]


def test_the_first_ten_are_named_in_the_order_of_the_file(files: Files) -> None:
    text = lines("hostname", *(f"site2-sw-{number:02d}" for number in range(1, 14)))

    preview = files.preview("items", text, mode="update")

    assert preview["job"]["unmatched"] == 13
    assert preview["unmatched_first"] == [
        {"row": number, "key": f"site2-sw-{number:02d}", "note": None} for number in range(1, 11)
    ]


def test_a_row_that_finds_several_or_that_a_rule_refuses_is_rejected_as_before(
    make: Maker, files: Files
) -> None:
    for _ in range(2):
        make.item(hostname="site2-sw-01")
    make.item(hostname="site2-sw-02")
    text = lines(
        "hostname,owner",
        "site2-sw-01,",
        "site2-sw-02,Nobody",
        "site2-sw-03,Nobody",
    )

    preview = files.preview("items", text, mode="update")

    assert outcomes(preview) == ["rejected", "rejected", "unmatched"]
    assert [row["reasons"][0]["field"] for row in preview["rows"][:2]] == ["hostname", "owner"]
    assert "skip_rejected" in str(files.apply(preview, expect=422))


def test_a_row_whose_key_names_a_record_that_is_not_there_is_unmatched(
    make: Maker, files: Files
) -> None:
    vendor = make.vendor()
    item = make.item(hostname="site2-sw-01")
    make.post("/contracts", {"number": "C-1001", "vendor_hid": vendor["hid"]})
    stack = make.stack("site2-stack", [item])
    _system(make)

    for name, head, *rows in (
        (
            "contract_coverage",
            "contract,item,ends_on",
            "C-1001,site2-sw-09,2030-01-01",
            "C-1009,site2-sw-01,2030-01-01",
            # Both are there, and the one does not cover the other.
            "C-1001,site2-sw-01,2030-01-01",
        ),
        (
            "registrations",
            "system,item,group,status",
            f"{SYSTEM},site2-sw-09,,removed",
            "Example Nothing,site2-sw-01,,removed",
            f"{SYSTEM},,site2-stack-9,removed",
            f"{SYSTEM},,{stack['name']},removed",
        ),
        (
            "device_group_members",
            "group,item,role",
            "site2-stack-9,site2-sw-01,master",
            "site2-stack,site2-sw-09,master",
        ),
    ):
        preview = files.preview(name, lines(head, *rows), mode="update")
        assert set(outcomes(preview)) == {"unmatched"}, (name, preview["rows"])
        assert all(one["key"] for one in preview["unmatched_first"])


def _without_hids(name: str) -> str:
    """The example file of a table as a site writes its own: with no HID."""
    rows = list(csv.DictReader(io.StringIO((EXAMPLES / f"{name}.csv").read_text())))
    written = io.StringIO()
    heads = [head for head in rows[0] if head != "hid"]
    writer = csv.DictWriter(written, heads, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(rows)
    return written.getvalue()


@pytest.mark.parametrize("name", [name for name in LOAD_ORDER if name not in LISTS])
def test_every_kind_of_file_takes_the_mode_and_makes_nothing(
    make: Maker, files: Files, name: str
) -> None:
    file = name.replace("_", "-")
    by_hid = (EXAMPLES / f"{file}.csv").read_text()

    for text in (by_hid, _without_hids(file)):
        job = files.preview(name, text, mode="update")["job"]
        assert job["row_count"] > 0
        assert counts(job) == (0, 0, 0, job["row_count"], 0), job

    assert files.apply({"job": job})["applied"] == 0
    assert make.audit(record_type=entity(name).record_type) == []


# --- what it adds nothing to ---------------------------------------------------------


def test_a_model_or_a_vendor_that_is_not_known_is_rejected_and_is_not_made(
    make: Maker, files: Files
) -> None:
    entry = make.entry(make.vendor("Cisco"), "C9300-48P")
    item = make.item(catalog_entry_hid=entry["hid"], serial_number="FCW0000X001", hostname="sw-1")
    room = make.layout()["room"]
    ends = {"a_location_hid": room["hid"], "z_note": "the carrier"}
    make.post("/circuits", {"name": "Site-2 primary", **ends})
    make.post("/circuit-groups", {"name": "Example WAN", "kind": "network"})

    for name, text, field, said in (
        ("items", f"hid,vendor,pid\n{item['hid']},Cisco,C9300-99X\n", "pid", "C9300-99X"),
        ("items", f"hid,vendor,pid\n{item['hid']},Acme,X-1\n", "vendor", "Acme"),
        (
            "catalog_entries",
            "vendor,pid,successor_pid\nCisco,C9300-48P,C9350-48P\n",
            "successor_pid",
            "C9350-48P",
        ),
        (
            "catalog_entries",
            "vendor,pid,successor_vendor,successor_pid\nCisco,C9300-48P,Acme,X-1\n",
            "successor_vendor",
            "Acme",
        ),
        ("circuits", "name,carrier\nSite-2 primary,Acme\n", "carrier", "Acme"),
        ("circuit_groups", "name,carrier\nExample WAN,Acme\n", "carrier", "Acme"),
    ):
        preview = files.preview(name, text, mode="update")
        [row] = preview["rows"]
        assert row["outcome"] == "rejected", (name, row)
        assert [reason["field"] for reason in row["reasons"]] == [field], (name, row)
        assert said in row["reasons"][0]["message"]
        assert row["notes"] == []
    assert [vendor["name"] for vendor in make.get("/vendors")["items"]] == ["Cisco"]
    assert make.get("/catalog-entries")["total"] == 1


# --- with what a tool reports --------------------------------------------------------


def test_an_unmatched_row_holds_back_neither_the_apply_nor_what_complete_marks(
    make: Maker, files: Files
) -> None:
    system = _system(make)
    there, gone = make.item(hostname="site2-sw-01"), make.item(hostname="site2-sw-02")
    _register(make, system, there, "node-1")
    _register(make, system, gone, "node-2")
    text = lines("external_id,hostname", "node-1,", "node-9,site2-sw-09")

    preview = files.preview("items", text, mode="update", system=SYSTEM, complete="true")

    job = preview["job"]
    assert counts(job) == (0, 0, 1, 1, 0)
    assert (job["not_reported"], job["not_reported_held"]) == (1, None)
    assert [one["label"] for one in preview["not_reported_first"]] == ["site2-sw-02"]
    applied = files.apply(preview)
    assert (applied["not_reported"], applied["not_reported_held"]) == (1, None)
    assert _registration(make, system, gone)["status"] == "not_reported"
    assert _registration(make, system, there)["status"] == "registered"


@pytest.mark.parametrize("kind", ["items", "device_groups"])
def test_a_record_whose_identifier_stands_beside_the_hid_of_a_deleted_one_is_reported(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    """An Admin deleted a record and it was entered anew, under the identifier its tool
    still reports with the HID of the old one (P-357)."""
    system = _system(make)
    route, holder = f"/{kind.replace('_', '-')}", f"{kind.removeprefix('device_')[:-1]}_hid"

    def entered(name: str, external_id: str | None) -> dict[str, Any]:
        record = make.item(name=name) if kind == "items" else make.group(name, "stack")
        if external_id is not None:
            body = {"system_hid": system["hid"], holder: record["hid"], "external_id": external_id}
            make.post("/registrations", body)
        return record

    def status(record: dict[str, Any]) -> str:
        [one] = make.get(f"{route}/{record['hid']}")["registrations"]
        return one["status"]

    old = entered("site2-sw-01", None)
    _delete(make.client, admin, route, [old["hid"]])
    anew, there = entered("site2-sw-01", "node-1"), entered("site2-sw-02", "node-2")
    gone = entered("site2-sw-03", "node-3")
    text = lines("hid,external_id", f"{old['hid']}, node-1 ", f"{there['hid']},node-2")

    preview = files.preview(kind, text, mode="update", system=SYSTEM, complete="true")

    assert outcomes(preview) == ["unmatched", "unchanged"]
    assert preview["job"]["not_reported"] == 1
    assert [one["hid"] for one in preview["not_reported_first"]] == [gone["hid"]]
    applied = files.apply(preview)
    assert (applied["unmatched"], applied["not_reported"]) == (1, 1)
    assert [status(one) for one in (anew, there, gone)] == [
        "registered",
        "registered",
        "not_reported",
    ]


# The kind of record a file is of, as its route, its registration and a message name it.
KINDS = {
    "items": ("/items", "item_hid", "item", "items"),
    "device_groups": ("/device-groups", "group_hid", "device group", "device groups"),
}


def _known(
    make: Maker, system: dict[str, Any], kind: str, name: str, ident: str, **more: Any
) -> dict[str, Any]:
    """A record of a kind that a system knows under an identifier. A file registers it: a
    person is refused an identifier that another record has (P-349)."""
    record = make.item(name=name) if kind == "items" else make.group(name, "stack")
    values = {"system": system["name"], KINDS[kind][1].removesuffix("_hid"): record["hid"]}
    row = {**values, "external_id": ident, **more}
    text = lines(",".join(row), ",".join(str(value) for value in row.values()))
    Files(make.client, make.headers).load("registrations", text)
    return record


def _deleted(make: Maker, admin: dict[str, str], kind: str) -> str:
    """The HID of a record of a kind that an Admin deleted."""
    record = make.item(name="site2-old") if kind == "items" else make.group("site2-old", "stack")
    _delete(make.client, admin, KINDS[kind][0], [record["hid"]])
    return record["hid"]


def _retire(make: Maker, kind: str, record: dict[str, Any]) -> None:
    path = f"{KINDS[kind][0]}/{record['hid']}"
    make.post(f"{path}/retire", {"row_version": make.get(path)["row_version"]}, 200)


def _bring_back(make: Maker, kind: str, record: dict[str, Any]) -> None:
    path = f"{KINDS[kind][0]}/{record['hid']}"
    body = {"row_version": make.get(path)["row_version"], "record_status": "active"}
    make.patch(path, body)


def _unregister(make: Maker, kind: str, record: dict[str, Any]) -> None:
    [held] = make.get(f"{KINDS[kind][0]}/{record['hid']}")["registrations"]
    make.delete(f"/registrations/{held['hid']}")


def _found(files: Files, kind: str, record: dict[str, Any], ident: str) -> bool:
    """Whether a file finds a record by its HID and its identifier, as a note asks for."""
    text = lines("hid,external_id", f"{record['hid']},{ident}")
    [row] = files.preview(kind, text, mode="update", system=SYSTEM)["rows"]
    assert row["outcome"] in ("unchanged", "rejected"), row
    return row["outcome"] == "unchanged" and row["record_hid"] == record["hid"]


@pytest.mark.parametrize("kind", list(KINDS))
def test_a_row_whose_hid_names_no_record_says_which_record_has_its_identifier_now(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    """The tool still sends the HID of a record that was deleted and entered anew, and
    nothing else says that the two are one (P-358)."""
    system, route, what = _system(make), KINDS[kind][0], KINDS[kind][2]
    old = _deleted(make, admin, kind)
    anew = _known(make, system, kind, "site2-sw-01", "node-1")
    before = make.get(f"{route}/{anew['hid']}")
    text = lines(
        "hid,external_id,observed_status",
        # Compared without the space at its ends, as a registration is found by it.
        f"{old}, node-1 ,online",
        f"{NOWHERE},node-1,online",
        # Nothing is registered under this one, and these two give none.
        f"{old},node-9,online",
        f"{old},,online",
        f"{old},  ,online",
    )

    preview = files.preview(kind, text, mode="update", system=SYSTEM)

    note = (
        f"the {what} site2-sw-01 is registered with {SYSTEM} as node-1: give {SYSTEM} its "
        f"HID, {anew['hid']}"
    )
    assert outcomes(preview) == ["unmatched"] * 5
    assert [row["notes"] for row in preview["rows"]] == [[note], [note], [], [], []]
    said = [note, note, None, None, None]
    assert [one["note"] for one in preview["unmatched_first"]] == said
    assert [one["note"] for one in preview["job"]["unmatched_first"]] == said
    # It says the same once it is applied, and nothing of the row is applied to the record.
    applied = files.apply(preview)
    assert (applied["applied"], applied["unmatched"]) == (0, 5)
    assert [one["note"] for one in applied["unmatched_first"]] == said
    stored = make.get(f"/imports/{applied['hid']}/rows", outcome="unmatched")["items"]
    assert [row["notes"] for row in stored] == [[note], [note], [], [], []]
    # Those that have a note are found among many (P-364).
    noted = make.get(f"/imports/{applied['hid']}/rows", outcome="unmatched", noted="true")
    assert ([row["row"] for row in noted["items"]], noted["total"]) == ([1, 2], 2)
    noted = make.get(f"/imports/{applied['hid']}/rows", noted="false")
    assert noted["total"] == 5
    assert make.get(f"{route}/{anew['hid']}") == before

    # What the note asks for puts it right.
    right = text.splitlines()[1].replace(old, anew["hid"])
    corrected = files.preview(
        kind, lines(text.splitlines()[0], right), mode="update", system=SYSTEM
    )
    [row] = corrected["rows"]
    assert (row["outcome"], row["record_hid"], row["notes"]) == ("update", anew["hid"], [])


@pytest.mark.parametrize(("kind", "other"), [tuple(KINDS), tuple(reversed(KINDS))])
def test_the_record_with_the_identifier_may_be_of_the_other_kind_and_the_row_is_not_rejected(
    make: Maker, files: Files, admin: dict[str, str], kind: str, other: str
) -> None:
    system = _system(make)
    old = _deleted(make, admin, kind)
    found = _known(make, system, other, "site2-core", "node-1")

    text = lines("hid,external_id", f"{old},node-1", f"{found['hid']},node-1")

    preview = files.preview(kind, text, mode="update", system=SYSTEM)

    assert outcomes(preview) == ["unmatched", "unmatched"]
    known = f"the {KINDS[other][2]} site2-core is registered with {SYSTEM} as node-1"
    file = f"What {SYSTEM} reports of it goes in a file of {KINDS[other][3]}"
    assert [row["notes"] for row in preview["rows"]] == [
        [f"{known}: give {SYSTEM} its HID, {found['hid']}. {file}"],
        # A tool that sends all it has in one file has this HID right.
        [f"{known}. {file}"],
    ]
    assert _found(files, other, found, "node-1")


@pytest.mark.parametrize(("kind", "other"), [tuple(KINDS), tuple(reversed(KINDS))])
def test_a_retired_record_of_the_other_kind_is_to_be_brought_back_whichever_hid_the_row_gives(
    make: Maker, files: Files, admin: dict[str, str], kind: str, other: str
) -> None:
    system = _system(make)
    old = _deleted(make, admin, kind)
    gone = _known(make, system, other, "site2-core", "node-1")
    _retire(make, other, gone)
    text = lines("hid,external_id", f"{old},node-1", f"{gone['hid']},node-1")

    preview = files.preview(kind, text, mode="update", system=SYSTEM)

    assert outcomes(preview) == ["unmatched", "unmatched"]
    known = f"the retired {KINDS[other][2]} site2-core is registered with {SYSTEM} as node-1: "
    file = f"What {SYSTEM} reports of it goes in a file of {KINDS[other][3]}"
    assert [row["notes"] for row in preview["rows"]] == [
        [f"{known}bring it back, then give {SYSTEM} its HID, {gone['hid']}. {file}"],
        [f"{known}bring it back. {file}"],
    ]
    # The file alone puts nothing right: what the note asks for first does.
    assert not _found(files, other, gone, "node-1")
    _bring_back(make, other, gone)
    assert _found(files, other, gone, "node-1")


@pytest.mark.parametrize(("kind", "other"), [tuple(KINDS), tuple(reversed(KINDS))])
def test_a_row_with_no_hid_is_told_too_that_the_record_of_the_other_kind_is_retired(
    make: Maker, files: Files, kind: str, other: str
) -> None:
    """It was told only which file the record goes in, where it is refused as retired
    (P-364)."""
    gone = _known(make, _system(make), other, "site2-core", "node-1")
    _retire(make, other, gone)
    text = lines("external_id,observed_status", "node-1,online")

    updating = files.preview(kind, text, mode="update", system=SYSTEM)
    making = files.preview(kind, text, system=SYSTEM)

    said = (
        f"the retired {KINDS[other][2]} site2-core is registered with the system under this: "
        f"bring it back first. What the system reports of it goes in a file of {KINDS[other][3]}"
    )
    assert (outcomes(updating), updating["rows"][0]["notes"]) == (["unmatched"], [said])
    assert making["rows"][0]["reasons"] == [{"field": "external_id", "message": said}]


@pytest.mark.parametrize("kind", list(KINDS))
def test_where_two_records_have_the_identifier_the_note_names_both(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    system = _system(make)
    old = _deleted(make, admin, kind)
    what = KINDS[kind][2]
    second = _known(make, system, kind, "site2-sw-02", "node-1")
    first = _known(make, system, kind, "site2-sw-01", "node-1")
    item = _known(make, system, "items", "site2-sw-03", "node-2")
    group = _known(make, system, "device_groups", "site2-core", "node-2")
    text = lines("hid,external_id", f"{old},node-1", f"{old},node-2")

    preview = files.preview(kind, text, mode="update", system=SYSTEM)

    assert outcomes(preview) == ["unmatched", "unmatched"]
    keep = "leave only the right one registered, then give Example vCenter its HID"
    other = "device groups" if kind == "items" else "items"
    of_other = "a device group" if kind == "items" else "an item"
    assert [row["notes"] for row in preview["rows"]] == [
        [
            f"the {what} site2-sw-01 ({first['hid']}) and the {what} site2-sw-02 "
            f"({second['hid']}) are registered with {SYSTEM} as node-1: {keep}"
        ],
        [
            f"the item site2-sw-03 ({item['hid']}) and the device group site2-core "
            f"({group['hid']}) are registered with {SYSTEM} as node-2: {keep}. What {SYSTEM} "
            f"reports of {of_other} goes in a file of {other}"
        ],
    ]
    assert not _found(files, kind, first, "node-1")
    _unregister(make, kind, second)
    assert _found(files, kind, first, "node-1")


@pytest.mark.parametrize("kind", list(KINDS))
def test_a_row_whose_identifier_two_records_have_says_they_are_registered(
    make: Maker, files: Files, kind: str
) -> None:
    """One sentence names one record or two (P-373 (4)): two of the other kind, and one of
    each kind, are both refused on the identifier, in a file that makes records."""
    system = _system(make)
    other = "device_groups" if kind == "items" else "items"
    of_other, mine = KINDS[other][2], KINDS[kind][2]
    _known(make, system, other, "site2-a", "node-1")
    _known(make, system, other, "site2-b", "node-1")
    _known(make, system, kind, "site2-c", "node-2")
    _known(make, system, other, "site2-d", "node-2")

    preview = files.preview(kind, lines("external_id", "node-1", "node-2"), system=SYSTEM)

    under = "registered with the system under this"
    # The item first, whichever kind the file is of, then by name (P-383 (3)).
    each = [f"the {mine} site2-c", f"the {of_other} site2-d"]
    if kind == "device_groups":
        each.reverse()
    assert [row["reasons"] for row in preview["rows"]] == [
        [
            {
                "field": "external_id",
                "message": f"the {of_other} site2-a and the {of_other} site2-b are {under}: "
                f"what the system reports of it goes in a file of {KINDS[other][3]}",
            }
        ],
        [{"field": "external_id", "message": f"{each[0]} and {each[1]} are {under}"}],
    ]


@pytest.mark.parametrize("kind", list(KINDS))
def test_where_one_of_several_is_retired_the_note_says_to_bring_back_the_right_one(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    system = _system(make)
    old, what = _deleted(make, admin, kind), KINDS[kind][2]
    right = _known(make, system, kind, "site2-sw-01", "node-1")
    wrong = _known(make, system, kind, "site2-sw-02", "node-1")
    _retire(make, kind, right)

    preview = files.preview(
        kind, lines("hid,external_id", f"{old},node-1"), mode="update", system=SYSTEM
    )

    assert preview["rows"][0]["notes"] == [
        f"the retired {what} site2-sw-01 ({right['hid']}) and the {what} site2-sw-02 "
        f"({wrong['hid']}) are registered with {SYSTEM} as node-1: leave only the right one "
        f"registered, bring it back if it is retired, then give {SYSTEM} its HID"
    ]
    _unregister(make, kind, wrong)
    assert not _found(files, kind, right, "node-1")
    _bring_back(make, kind, right)
    assert _found(files, kind, right, "node-1")


@pytest.mark.parametrize("kind", list(KINDS))
def test_a_registration_that_is_removed_names_no_record_for_the_row(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    system = _system(make)
    old = _deleted(make, admin, kind)
    _known(make, system, kind, "site2-sw-01", "node-1", status="removed")
    _known(make, system, kind, "site2-sw-02", "node-2", status="removed")
    live = _known(make, system, kind, "site2-sw-03", "node-2", status="not_reported")
    text = lines("hid,external_id", f"{old},node-1", f"{old},node-2")

    preview = files.preview(kind, text, mode="update", system=SYSTEM)

    first, second = preview["rows"]
    assert first["notes"] == []
    # Any that is not removed counts, whatever its status, and it alone is named.
    [note] = second["notes"]
    assert "site2-sw-03" in note
    assert note.endswith(f"give {SYSTEM} its HID, {live['hid']}")


@pytest.mark.parametrize("kind", list(KINDS))
def test_a_retired_record_with_the_identifier_is_to_be_brought_back_first(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    """A row that names a retired record is rejected, so its HID alone puts nothing right."""
    system = _system(make)
    old = _deleted(make, admin, kind)
    gone = _known(make, system, kind, "site2-sw-01", "node-1")
    _retire(make, kind, gone)

    preview = files.preview(
        kind, lines("hid,external_id", f"{old},node-1"), mode="update", system=SYSTEM
    )

    assert outcomes(preview) == ["unmatched"]
    assert preview["rows"][0]["notes"] == [
        f"the retired {KINDS[kind][2]} site2-sw-01 is registered with {SYSTEM} as node-1: "
        f"bring it back, then give {SYSTEM} its HID, {gone['hid']}"
    ]
    assert not _found(files, kind, gone, "node-1")
    _bring_back(make, kind, gone)
    assert _found(files, kind, gone, "node-1")


@pytest.mark.parametrize("mode", ["create", "update", "upsert"])
@pytest.mark.parametrize("from_system", [False, True])
@pytest.mark.parametrize("kind", list(KINDS))
def test_a_row_that_names_a_retired_record_is_refused_whatever_it_names_it_by(
    make: Maker, files: Files, kind: str, from_system: bool, mode: str
) -> None:
    """By its HID alone a row changed a retired record, which the same row with its
    identifier beside the HID was refused (P-363), and so did a row that found it by an
    asset tag or a name. Every such row is refused, and says what P-358's note says: the
    record is brought back first. So in a file that changes only what is there, and in a
    tool's file in every mode, since a tool's report changes no retired record (P-248).
    In create a row that names the record is refused as one that exists already."""
    route, what = KINDS[kind][0], KINDS[kind][2]
    gone = _known(make, _system(make), kind, "site2-sw-01", "node-1")
    path = f"{route}/{gone['hid']}"
    # What else it is known by: an item by its asset tag, a group by its name.
    key, value = ("asset_tag", "AT-0001") if kind == "items" else ("name", "site2-sw-01")
    if kind == "items":
        make.patch(path, {"row_version": make.get(path)["row_version"], key: value})
    _retire(make, kind, gone)
    before = make.get(path)
    said = f"the {what} site2-sw-01 is retired: bring it back first"
    given = [
        ("hid,observed_status", f"{gone['hid']},online", "hid"),
        # Found with no HID, the row as a whole is refused.
        (f"{key},observed_status", f"{value},online", ""),
    ]
    if from_system:
        given += [
            ("hid,external_id,observed_status", f"{gone['hid']},node-1,online", "hid"),
            # Its identifier alone: in a file that makes nothing, no new record either.
            ("external_id,observed_status", "node-1,online", "external_id"),
        ]
    system: dict[str, Any] = {"system": SYSTEM} if from_system else {}
    # Where the mode makes records, a row that its identifier alone finds may make one.
    anew = ", or remove its registration so that the row makes a new record"

    for head, row, field in given:
        preview = files.preview(kind, lines(head, row), mode=mode, **system)
        [one] = preview["rows"]
        if mode == "upsert" and not from_system:
            # A plain file that makes records changes it, as before (P-311).
            assert (one["outcome"], one["reasons"]) == ("update", [])
            continue
        more = anew if mode != "update" and field == "external_id" else ""
        reason = {"field": field, "message": said + more}
        if mode == "create" and field != "external_id":
            # The record that the row finds is named (P-377 (3)).
            named = value if field == "" else "site2-sw-01"
            said_now = f"{named} is the {what} site2-sw-01 now, and the mode is create"
            reason = {"field": "", "message": said_now}
        assert (one["outcome"], one["reasons"]) == ("rejected", [reason])

    assert make.get(path) == before
    # Brought back, the same rows change it. In create they are still refused, since that
    # mode only makes records.
    _bring_back(make, kind, gone)
    for head, row, _ in given:
        preview = files.preview(kind, lines(head, row), mode=mode, **system)
        assert outcomes(preview) == ["rejected" if mode == "create" else "update"]


def test_a_row_is_told_of_the_record_of_its_own_system_alone(
    make: Maker, files: Files, admin: dict[str, str]
) -> None:
    _system(make)
    other = _system(make, "NetWatch")
    old = _deleted(make, admin, "items")
    _known(make, other, "items", "site2-sw-01", "node-1")

    preview = files.preview(
        "items", lines("hid,external_id", f"{old},node-1"), mode="update", system=SYSTEM
    )

    assert preview["rows"][0]["notes"] == []


@pytest.mark.parametrize("mode", ["update", "upsert"])
def test_a_complete_file_in_which_no_row_finds_a_record_marks_nothing_and_says_why(
    run: Any, make: Maker, files: Files, tmp_path: Path, mode: str
) -> None:
    system = _system(make)
    item = make.item(hostname="site2-sw-01")
    _register(make, system, item, "node-1")
    # A report sent under the wrong system's name knows nothing of what is registered.
    text = lines("external_id,hostname", "other-1,site9-sw-01", "other-2,site9-sw-02")

    preview = files.preview("items", text, mode=mode, system=SYSTEM, complete="true")

    job = preview["job"]
    assert (job["not_reported"], job["not_reported_held"]) == (0, "none_found")
    assert preview["not_reported_first"] == []
    report = tmp_path / "report.csv"
    report.write_text(text)
    said = run(
        "import", str(report), "--entity", "items", "--mode", mode, "--system", SYSTEM,
        "--complete",
    )  # fmt: skip
    assert f"it marks nothing as not reported by {SYSTEM}: no row finds a record" in said.stderr
    applied = files.apply(preview)
    assert applied["status"] == "applied"
    assert (applied["not_reported"], applied["not_reported_held"]) == (0, "none_found")
    assert _registration(make, system, item)["status"] == "registered"


def test_a_row_that_finds_its_record_registers_it(make: Maker, files: Files) -> None:
    system = _system(make)
    item = make.item(hostname="site2-sw-01")

    files.load("items", "external_id,hostname\nnode-1,site2-sw-01\n", mode="update", system=SYSTEM)

    assert _registration(make, system, item)["external_id"] == "node-1"


# --- the preview, the apply and the rest ---------------------------------------------


def test_a_preview_in_the_background_counts_them_too(make: Maker, files: Files) -> None:
    item = make.item(hostname="site2-sw-001")
    make.item(hostname="site2-sw-999")
    text = lines(
        "hostname,observed_status",
        *(f"site2-sw-{number:03d},online" for number in range(1, 121)),
        "site2-sw-999,asleep",
    )

    preview = files.preview("items", text, mode="update")

    job = preview["job"]
    assert (job["status"], counts(job)) == ("previewed", (0, 1, 0, 119, 1))
    assert len(job["unmatched_first"]) == 10
    [event] = make.audit(record_type="import_job", record_hid=job["hid"], action="previewed")
    assert {"field": "unmatched", "old": None, "new": 119} in event["changes"]
    applied = files.apply(preview, skip_rejected="true")
    assert (applied["status"], applied["applied"], applied["rows_done"]) == ("applied", 1, 121)
    assert make.get(f"/items/{item['hid']}")["observed_status"] == "online"


@pytest.mark.parametrize("kind", list(KINDS))
def test_a_preview_in_the_background_says_whose_an_identifier_is_too(
    make: Maker, files: Files, admin: dict[str, str], kind: str
) -> None:
    system = _system(make)
    old = _deleted(make, admin, kind)
    anew = _known(make, system, kind, "site2-sw-01", "node-1")
    there = _known(make, system, kind, "site2-sw-02", "node-2")
    gone = _known(make, system, kind, "site2-sw-03", "node-3")
    text = lines(
        "hid,external_id",
        *(f"{NOWHERE},other-{number}" for number in range(1, 111)),
        f"{old},node-1",
        f"{there['hid']},node-2",
    )

    preview = files.preview(kind, text, mode="update", system=SYSTEM, complete="true")

    # It marks what it does not name, and not the record that the note is about (P-357).
    job = preview["job"]
    assert (job["status"], job["unmatched"], job["not_reported"]) == ("previewed", 111, 1)
    assert [one["hid"] for one in job["not_reported_first"]] == [gone["hid"]]
    note = (
        f"the {KINDS[kind][2]} site2-sw-01 is registered with {SYSTEM} as node-1: give "
        f"{SYSTEM} its HID, {anew['hid']}"
    )

    def stored() -> list[list[str]]:
        rows = make.get(f"/imports/{job['hid']}/rows", outcome="unmatched", limit=200)["items"]
        return [row["notes"] for row in rows]

    assert stored() == [[]] * 110 + [[note]]
    applied = files.apply(preview)
    assert (applied["unmatched"], applied["stale"], applied["not_reported"]) == (111, 0, 1)
    assert stored() == [[]] * 110 + [[note]]


def test_a_record_deleted_after_the_preview_leaves_its_row_stale(
    make: Maker, files: Files, admin: dict[str, str]
) -> None:
    item, other = make.item(hostname="site2-sw-01"), make.item(hostname="site2-sw-02")
    text = lines("hostname,comments", "site2-sw-01,seen", "site2-sw-02,seen")
    preview = files.preview("items", text, mode="update")
    _delete(make.client, admin, "/items", [item["hid"]])

    applied = files.apply(preview)

    assert (applied["applied"], applied["stale"], applied["unmatched"]) == (1, 1, 0)
    assert make.get(f"/items/{other['hid']}")["comments"] == "seen"


def test_a_json_file_names_the_mode_in_its_envelope(files: Files) -> None:
    envelope = {
        "schema": "hirdir/1",
        "entity": "items",
        "mode": "update",
        "records": [{"hostname": "site2-sw-09"}],
    }
    preview = files.preview(None, envelope)
    assert (preview["job"]["mode"], preview["job"]["unmatched"]) == ("update", 1)


def test_a_bulk_edit_still_rejects_a_record_that_has_gone(
    db: Session, client: TestClient, make: Maker
) -> None:
    item = make.item(hostname="site2-sw-01")
    rows = [Row(values={"hid": hid, "comments": "x"}) for hid in (item["hid"], NOWHERE)]

    job = imports.preview_rows(
        db,
        audit.AuditContext(actor_hid=None, via="api"),
        None,
        source="bulk",
        which=ENTITIES["items"],
        mode="update",
        rows=rows,
    )

    assert (job.updated, job.unmatched, job.rejected) == (1, 0, 1)


def test_the_list_of_imports_is_sorted_by_how_many_were_unmatched(
    make: Maker, files: Files
) -> None:
    files.preview("items", "hostname\nsite2-sw-01\n", mode="update")
    files.preview("items", "hostname\nsite2-sw-01\nsite2-sw-02\n", mode="update")

    listed = make.get("/imports", sort="unmatched")["items"]

    assert [job["unmatched"] for job in listed] == [1, 2]


# --- the command line ----------------------------------------------------------------


def test_the_command_says_what_was_unmatched_and_ends_well(
    run: Any, make: Maker, tmp_path: Path
) -> None:
    item = make.item(hostname="site2-sw-01")
    report = tmp_path / "seen.csv"
    report.write_text(lines("hostname,observed_status", "site2-sw-01,online", "site2-sw-08,online"))
    sent = ("import", str(report), "--entity", "items", "--mode", "update")

    preview = run(*sent)

    assert "row 2  unmatched  site2-sw-08" in preview.stdout
    assert "0 created, 1 updated, 0 unchanged, 1 unmatched, 0 rejected" in preview.stderr
    assert "1 row finds no record here and is left out: site2-sw-08" in preview.stderr
    applied = run(*sent, "--apply")
    assert "applied: 0 created, 1 updated, 0 unchanged, 1 unmatched" in applied.stderr
    assert make.get(f"/items/{item['hid']}")["observed_status"] == "online"
    # A file in another mode says nothing of it.
    plain = run("import", str(report), "--entity", "items")
    assert "unmatched" not in plain.output
    shown = json.loads(run(*sent, "--format", "json").stdout)
    assert shown["unmatched_first"] == [{"row": 2, "key": "site2-sw-08", "note": None}]


def test_the_command_says_which_record_has_the_identifier_of_a_row(
    run: Any, make: Maker, admin: dict[str, str], tmp_path: Path
) -> None:
    old = _deleted(make, admin, "items")
    anew = _known(make, _system(make), "items", "site2-sw-01", "node-1")
    report = tmp_path / "seen.csv"
    report.write_text(lines("hid,external_id", f"{old},node-1"))
    sent = ("import", str(report), "--entity", "items", "--mode", "update", "--system", SYSTEM)

    for said in (run(*sent), run(*sent, "--apply")):
        assert said.stdout.splitlines() == [
            "row 1  unmatched  node-1",
            f"    the item site2-sw-01 is registered with {SYSTEM} as node-1: give {SYSTEM} its "
            f"HID, {anew['hid']}",
        ]


def test_the_command_prints_each_note_once_where_the_file_is_too_long_for_its_rows(
    run: Any, make: Maker, files: Files, admin: dict[str, str], tmp_path: Path
) -> None:
    """Of more than a hundred rows a preview prints the first hundred, and an apply none."""
    system = _system(make)
    old = _deleted(make, admin, "items")
    _known(make, system, "items", "site2-new-1", "node-1")
    _known(make, system, "items", "site2-new-2", "node-2")
    _known(make, system, "device_groups", "site2-core", "node-3")
    there = [f"site2-sw-{number:03d}" for number in range(1, 101)]
    files.load("items", lines("hostname", *there))
    report = tmp_path / "seen.csv"
    report.write_text(
        lines(
            "hid,external_id,hostname",
            f"{old},node-1,",
            *(f",,{name}" for name in there),
            f"{old},node-2,",
            # Of the other kind, named by a row with no HID (P-350), and one with no note.
            ",node-3,",
            f"{old},node-9,",
        )
    )
    sent = ("import", str(report), "--entity", "items", "--mode", "update", "--system", SYSTEM)
    notes = [
        ("row 1  unmatched  node-1", "    the item site2-new-1 is registered "),
        ("row 102  unmatched  node-2", "    the item site2-new-2 is registered "),
        ("row 103  unmatched  node-3", "    the device group site2-core is registered "),
    ]

    def said(result: Any) -> None:
        printed = result.stdout.splitlines()
        for row, note in notes:
            assert printed.count(row) == 1, (row, printed)
            assert printed[printed.index(row) + 1].startswith(note)
        assert len(printed) == 2 * len(notes), printed

    said(run(*sent))
    said(run(*sent, "--apply"))
    hid = files.preview("items", report.read_text(), mode="update", system=SYSTEM)["job"]["hid"]
    said(run("imports", "show", hid, "--wait"))
    said(run("imports", "apply", hid))
    said(run("imports", "show", hid, "--wait"))
    # JSON holds the notes in its own form, and nothing is printed beside it.
    for command in ((*sent, "--apply"), ("imports", "show", hid, "--wait")):
        plain = run(*command, "--format", "json")
        assert json.loads(plain.stdout)["unmatched_first"][1]["row"] == 102
        assert "site2-new" not in plain.stderr


def test_the_command_prints_the_first_ten_notes_however_many_rows_find_nothing_before_them(
    run: Any, make: Maker, files: Files, admin: dict[str, str], tmp_path: Path
) -> None:
    """A tool that reports many devices that hirdir does not hold hid the note that
    matters: the command printed the notes of the first ten unmatched rows alone (P-364)."""
    system = _system(make)
    old = _deleted(make, admin, "items")
    _known(make, system, "items", "site2-sw-01", "node-1")
    report = tmp_path / "seen.csv"
    report.write_text(
        lines(
            "hid,external_id,hostname",
            *(f",,site9-sw-{number:03d}" for number in range(1, 102)),
            *[f"{old},node-1,"] * 11,
        )
    )
    sent = ("import", str(report), "--entity", "items", "--mode", "update", "--system", SYSTEM)
    noted = [f"row {number}  unmatched  node-1" for number in range(102, 112)]

    def said(result: Any) -> None:
        printed = result.stdout.splitlines()
        assert [line for line in printed if line.endswith("  node-1")] == noted
        assert printed[printed.index(noted[0]) + 1].startswith("    the item site2-sw-01 is ")
        assert "the first 10 of 11 unmatched rows with a note are shown" in result.stderr

    said(run(*sent))
    said(run(*sent, "--apply"))
    hid = files.preview("items", report.read_text(), mode="update", system=SYSTEM)["job"]["hid"]
    said(run("imports", "show", hid, "--wait"))
    said(run("imports", "apply", hid))


def test_the_notes_that_follow_a_preview_are_those_it_did_not_print(
    run: Any, make: Maker, admin: dict[str, str], tmp_path: Path
) -> None:
    """The notes printed with the rows of a preview took the place of the ten that follow
    it, so a note after the hundredth row was not printed, and the count said that fewer
    were shown than were (P-364)."""
    system = _system(make)
    old = _deleted(make, admin, "items")
    _known(make, system, "items", "site2-sw-01", "node-1")
    noted, head = f"{old},node-1,", "hid,external_id,hostname"
    short, long = tmp_path / "short.csv", tmp_path / "long.csv"
    short.write_text(lines(head, *[noted] * 12))
    unnoted = (f",,site9-sw-{number:03d}" for number in range(1, 101))
    long.write_text(lines(head, *[noted] * 15, *unnoted, *[noted] * 5))
    sent = ("--entity", "items", "--mode", "update", "--system", SYSTEM)

    def printed(result: Any) -> list[int]:
        rows = [line.split() for line in result.stdout.splitlines()]
        return [int(row[1]) for row in rows if row[-1:] == ["node-1"]]

    for said in (run("import", str(short), *sent), run("import", str(short), *sent, "--apply")):
        assert printed(said) == list(range(1, 13))
        assert "with a note are shown" not in said.stderr
    said = run("import", str(long), *sent)
    assert printed(said) == [*range(1, 16), *range(116, 121)]
    assert "with a note are shown" not in said.stderr
    # An apply of more rows than a preview prints prints the first ten.
    said = run("import", str(long), *sent, "--apply")
    assert printed(said) == list(range(1, 11))
    assert "the first 10 of 20 unmatched rows with a note are shown" in said.stderr


def test_an_apply_with_a_row_left_out_prints_the_notes_too(
    run: Any, make: Maker, files: Files, admin: dict[str, str]
) -> None:
    old = _deleted(make, admin, "items")
    _known(make, _system(make), "items", "site2-sw-01", "node-1")
    moved = make.item(hostname="site2-sw-02")
    text = lines("hid,external_id,comments", f"{old},node-1,", f"{moved['hid']},,seen")
    hid = files.preview("items", text, mode="update", system=SYSTEM)["job"]["hid"]
    make.patch(f"/items/{moved['hid']}", {"row_version": 1, "comments": "moved"})

    said = run("imports", "apply", hid, expect=5).stdout

    assert "row 1  unmatched  node-1\n    the item site2-sw-01 is registered" in said
    assert "row 2  stale" in said


def test_the_command_names_the_first_ten_and_counts_the_rest(
    run: Any, client: TestClient, tmp_path: Path
) -> None:
    report = tmp_path / "seen.csv"
    report.write_text(lines("hostname", *(f"site2-sw-{one:02d}" for one in range(1, 13))))

    preview = run("import", str(report), "--entity", "items", "--mode", "update")

    assert "12 rows find no record here and are left out: site2-sw-01, " in preview.stderr
    assert "site2-sw-10 and 2 more" in preview.stderr
