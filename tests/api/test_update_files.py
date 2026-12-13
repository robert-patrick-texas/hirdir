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


def test_the_command_names_the_first_ten_and_counts_the_rest(
    run: Any, client: TestClient, tmp_path: Path
) -> None:
    report = tmp_path / "seen.csv"
    report.write_text(lines("hostname", *(f"site2-sw-{one:02d}" for one in range(1, 13))))

    preview = run("import", str(report), "--entity", "items", "--mode", "update")

    assert "12 rows find no record here and are left out: site2-sw-01, " in preview.stderr
    assert "site2-sw-10 and 2 more" in preview.stderr
