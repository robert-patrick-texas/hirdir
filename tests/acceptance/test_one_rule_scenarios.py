"""Scenario S77 of docs/build-plan.md, against a real server process: an item is named one
way in every answer, a page that read a circuit before another person retired it is told
that the circuit has changed, and a file's `!clear` is refused in a column that says what
a record belongs to and in a member's `role` (P-383 to P-385)."""

import csv
import io
import zipfile
from datetime import timedelta
from typing import Any

import pytest

from hirdir import clock
from hirdir.domain.errors import REQUIRED
from tests.acceptance.conftest import ADMIN, Server
from tests.acceptance.test_circuit_scenarios import Desk, _hirdir, _person, _two_sites
from tests.acceptance.test_file_scenarios import Desk as Files

SERIAL = "FCW0000X077"
# What the two items are called: the first by its name, the second by its serial number.
NAMES = ["Core A", SERIAL]
STALE = "Stale version"


@pytest.fixture
def desk(server: Server) -> Desk:
    return _person(server)


def _cleared(text: str, column: str) -> str:
    """Return the file of a table with `!clear` in one column of its first row."""
    rows = list(csv.DictReader(io.StringIO(text)))
    rows[0][column] = "!clear"
    written = io.StringIO()
    writer = csv.DictWriter(written, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return written.getvalue()


def _items_named(desk: Desk) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The two items, each beside its model, in a stack that a tool saw otherwise, and on
    a reference file: every answer names them by their names as people read them."""
    model = desk.entry()
    first = desk.post(
        "/items",
        {
            "catalog_entry_hid": model["hid"],
            "name": "Core A",
            "hostname": "site2-core-a",
            "serial_number": "FCW0000X076",
        },
    )
    second = desk.post("/items", {"catalog_entry_hid": model["hid"], "serial_number": SERIAL})
    both = [first, second]
    stack = desk.post(
        "/device-groups",
        {
            "type": "stack",
            "name": "site2-stack-77",
            "members": [
                {"item_hid": one["hid"], "role": role, "position": place}
                for place, (one, role) in enumerate(zip(both, ("master", "member"), strict=True), 1)
            ],
        },
    )
    # The tool saw each at the other's number.
    seen = [
        {"position": place, "serial_number": one["serial_number"], "vendor": None, "pid": None}
        for place, one in ((1, second), (2, first))
    ]
    differ = desk.patch(
        f"/device-groups/{stack['hid']}",
        {"row_version": stack["row_version"], "observed_members": seen},
    )["members_differ"]
    assert [one["member"]["name"] for one in differ] == NAMES
    assert [one["item"]["name"] for one in differ] == NAMES[::-1]

    kinds = desk.get("/choices", list="reference_kind")
    made = desk.post(
        "/reference-files/links",
        {
            "title": "Example datasheet",
            "kind": kinds[0]["value"],
            "url": "https://example.com/datasheet.pdf",
            "attach_to": [one["hid"] for one in both],
        },
    )
    labels = {one["record_hid"]: one["label"] for one in made["attachments"]}
    assert [labels[one["hid"]] for one in both] == NAMES
    listed = [desk.get(f"/items/{one['hid']}/references")["items"][0] for one in both]
    assert [one["source_label"] for one in listed] == NAMES
    return both, stack


def test_s77_an_item_is_named_one_way_a_stale_page_is_told_and_a_clear_is_refused(
    server: Server, desk: Desk
) -> None:
    both, stack = _items_named(desk)
    model = both[0]["catalog_entry_hid"]

    # Each is replaced: the item that came names the one that left, and so do the
    # replacement and its report, by the API and by the command line.
    came = []
    for number, left in enumerate(both):
        new = desk.post(
            "/items", {"catalog_entry_hid": model, "serial_number": f"FCW0000X08{number}"}
        )
        now = desk.get(f"/items/{left['hid']}")
        desk.post(
            f"/items/{left['hid']}/replace",
            {
                "row_version": now["row_version"],
                "reason": "rma",
                "new_item_hid": new["hid"],
                "replaced_on": clock.today().isoformat(),
            },
        )
        came.append(desk.get(f"/items/{new['hid']}"))
    assert [one["replaces"]["name"] for one in came] == NAMES
    assert [one["replacements"][0]["item"]["name"] for one in came] == NAMES
    report = desk.get("/reports/replacements", limit=100)["items"]
    by_old = {row["old_item_hid"]: row["old_item"]["name"] for row in report}
    assert [by_old[one["hid"]] for one in both] == NAMES
    for name, one in zip(NAMES, came, strict=True):
        shown = _hirdir(server, desk, "items", "show", one["hid"])
        assert shown.returncode == 0, shown.stderr
        assert f"{name} on " in shown.stdout, shown.stdout

    # A circuit read by two people: the first retires it; the second, by the version read
    # before, gives it a disconnection to come, then retires it. Each is a 409.
    places = _two_sites(desk)
    read = desk.circuit(
        "Site-2 to Site-3",
        a_location_hid=places["room"]["hid"],
        z_location_hid=places["annex"]["hid"],
    )
    path = f"/circuits/{read['hid']}"
    retired = desk.post(f"{path}/retire", {"row_version": read["row_version"]}, 200)
    second = Desk(server.sign_in(*ADMIN))
    later = (clock.today() + timedelta(days=40)).isoformat()
    changed = {"row_version": read["row_version"], "a_disconnected_on": later}
    assert second.patch(path, changed, 409)["title"] == STALE
    assert second.post(f"{path}/retire", {"row_version": read["row_version"]}, 409)["title"] == (
        STALE
    )
    again = second.get(path)
    assert (again["row_version"], again["record_status"], again["a_disconnected_on"]) == (
        retired["row_version"],
        "retired",
        None,
    )

    # A file of every table with `!clear` in what a replacement belongs to and in a
    # member's role: each row is refused at that column, in a preview as in an apply.
    files = Files(desk.client)
    taken = desk.client.post("/exports/all", json={"format": "csv"})
    assert taken.status_code == 200, taken.text
    archive = zipfile.ZipFile(io.BytesIO(taken.content))
    for entity, column in (("device_group_members", "role"), ("item_replacements", "old_item")):
        name = next(one for one in archive.namelist() if one.startswith(entity.replace("_", "-")))
        text = _cleared(archive.read(name).decode("utf-8"), column)
        preview = files.preview(entity, text)
        refused = [row for row in preview["rows"] if row["outcome"] == "rejected"]
        assert [row["reasons"] for row in refused] == [[{"field": column, "message": REQUIRED}]]
        apply = f"/imports/{preview['job']['hid']}/apply"
        files.post(apply, expect=422)
        job = files.wait(files.post(apply, expect=202, skip_rejected="true")["hid"])
        assert (job["rejected"], job["updated"], job["created"]) == (1, 0, 0), job
    members = desk.get(f"/device-groups/{stack['hid']}/members")["items"]
    assert all(one["role"] for one in members)
