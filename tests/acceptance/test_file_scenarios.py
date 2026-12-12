"""Scenarios S12 to S17 and S55 of docs/build-plan.md, against a real server process.

The browser's part of S15 and S16, changing a row and copying rows on the page, is run
by `make e2e`. Here the same steps are taken through the API and the command line.
"""

import csv
import importlib.util
import io
import json
import subprocess
import time
import zipfile
from pathlib import Path
from typing import Any

import httpx2
import pytest

from tests.acceptance.conftest import ADMIN, HIRDIR, Server, configured, started

ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = ROOT / "examples"
# A file of more rows is previewed in the background, and its preview ends with an event
# of its own (P-325).
PREVIEWED_IN_THE_REQUEST = 100
LOAD_ORDER = (
    "countries",
    "states",
    "tags",
    "vendors",
    "catalog_entries",
    "contacts",
    "vendor_contacts",
    "operators",
    "regions",
    "sites",
    "locations",
    "contact_assignments",
    "owners",
    "owner_members",
    "networks",
    "external_systems",
    "agreements",
    "contracts",
    "contract_contacts",
    "purchase_requests",
    "purchase_lines",
    "device_groups",
    "items",
    "device_group_members",
    "item_replacements",
    "addresses",
    "contract_coverage",
    "registrations",
    "capacity_lines",
    "circuit_groups",
    "circuits",
    "circuit_carriers",
    "circuit_costs",
    "circuit_contacts",
    "circuit_devices",
    "external_ids",
)
# The lists of countries and states: every inventory has them from its install, a reset
# keeps them, and `hirdir admin load-examples` leaves them out (P-321).
LISTS = ("countries", "states")
LOADED = tuple(entity for entity in LOAD_ORDER if entity not in LISTS)
ROUTES = {
    "tags": "/tags",
    "vendors": "/vendors",
    "catalog_entries": "/catalog-entries",
    "regions": "/regions",
    "sites": "/sites",
    "locations": "/locations",
    "contacts": "/contacts",
    "operators": "/operators",
    "contact_assignments": "/contact-assignments",
    "owners": "/owners",
    "networks": "/networks",
    "items": "/items",
    "device_groups": "/device-groups",
    "addresses": "/addresses",
    "external_systems": "/external-systems",
    "agreements": "/agreements",
    "contracts": "/contracts",
    "purchase_requests": "/purchase-requests",
    "purchase_lines": "/purchase-lines",
    "item_replacements": "/reports/replacements",
    "contract_coverage": "/contract-coverage",
    "registrations": "/registrations",
    "capacity_lines": "/capacity-lines",
    "circuit_groups": "/circuit-groups",
    "circuits": "/circuits",
    "external_ids": "/external-ids",
}
# The parts of circuits, each listed a circuit at a time.
CIRCUIT_PARTS = {
    "circuit_carriers": "carriers",
    "circuit_costs": "costs",
    "circuit_contacts": "contacts",
    "circuit_devices": "devices",
}
IVY = ("ivy", "acceptance-inventory")
IAN = ("ian", "acceptance-second")
# An apply is worked by the server in the background (D-185). A scenario waits for it as
# a person would, looking at the job, for this long at the most, in seconds.
WAIT_FOR_JOB = 120.0


def example(entity: str, format_: str) -> Path:
    return EXAMPLES / f"{entity.replace('_', '-')}.{format_}"


def seed_counts() -> dict[str, int]:
    """Count the records of the seed that `examples/` is exported from."""
    spec = importlib.util.spec_from_file_location(
        "seed_examples", ROOT / "scripts/seed_examples.py"
    )
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.counts()


class Desk:
    """A signed-in person who imports, exports and bulk-edits."""

    def __init__(self, client: httpx2.Client) -> None:
        self.client = client

    def get(self, path: str, **params: Any) -> Any:
        response = self.client.get(path, params=params)
        assert response.status_code == 200, response.text
        return response.json()

    def post(self, path: str, body: Any = None, expect: int = 200, **params: Any) -> Any:
        response = self.client.post(path, json=body, params=params)
        assert response.status_code == expect, response.text
        return response.json()

    def preview(self, entity: str, text: str, format_: str = "csv") -> dict[str, Any]:
        """Preview a file, and return the preview. One of more than a hundred rows is
        answered `202` and previewed by the process of the background work (P-325): it
        is waited for, and its job and first rows read, as a preview in the request
        answers them."""
        response = self.client.post(
            "/imports/preview",
            params={"entity": entity},
            content=text,
            headers={"Content-Type": "application/json" if format_ == "json" else "text/csv"},
        )
        assert response.status_code in (201, 202), response.text
        answer = response.json()
        if response.status_code == 201:
            return answer
        assert answer["job"]["status"] == "previewing", answer
        job = self.wait(answer["job"]["hid"])
        assert job["status"] == "previewed", job
        rows = self.get(f"/imports/{job['hid']}/rows", limit=100)["items"]
        return {"job": job, "rows": rows, "not_reported_first": job["not_reported_first"]}

    def apply(self, preview: dict[str, Any], expect: int = 202) -> dict[str, Any]:
        """Apply a preview, and return its job once the server has applied it."""
        return self.applied(f"/imports/{preview['job']['hid']}/apply", expect)

    def applied(self, path: str, expect: int = 202) -> dict[str, Any]:
        """Ask for an apply at path, which answers at once, and wait for its end."""
        begun = self.post(path, expect=expect)
        if expect != 202:
            return begun
        assert begun["status"] in ("applying", "queued"), begun
        return self.wait(begun["hid"])

    def wait(self, hid: str) -> dict[str, Any]:
        """Return a job once it is no longer being previewed or applied."""
        deadline = time.monotonic() + WAIT_FOR_JOB
        while True:
            job = self.get(f"/imports/{hid}")
            if job["status"] not in ("previewing", "queued", "applying"):
                return job
            assert time.monotonic() < deadline, f"the job {hid} is still {job['status']}"
            time.sleep(0.05)

    def total(self, entity: str) -> int:
        if entity in ("tags", *LISTS):
            return len(self.get(f"/{entity}"))
        if entity == "owner_members":
            owners = self.get("/owners", include_archived=True, include_drafts=True)
            return sum(len(owner["members"]) for owner in owners["items"])
        if entity == "contract_contacts":
            # The contacts of each agreement and each contract are on its record.
            return sum(
                len(record["contacts"])
                for path in ("/agreements", "/contracts")
                for record in self.get(path, include_archived=True, include_drafts=True)["items"]
            )
        if entity in CIRCUIT_PARTS:
            circuits = self.get("/circuits", include_archived=True, include_drafts=True)
            return sum(
                self.get(f"/circuits/{circuit['hid']}/{CIRCUIT_PARTS[entity]}")["total"]
                for circuit in circuits["items"]
            )
        if entity == "vendor_contacts":
            # The contacts of each vendor are on its record.
            return sum(
                len(vendor["contacts"]) for vendor in self.get("/vendors", limit=1000)["items"]
            )
        if entity == "device_group_members":
            # Memberships are listed a group at a time, the ones that have ended too.
            groups = self.get("/device-groups", include_archived=True, include_drafts=True)
            return sum(
                self.get(f"/device-groups/{group['hid']}/members", include_past=True)["total"]
                for group in groups["items"]
            )
        return self.get(ROUTES[entity], include_archived=True, include_drafts=True, limit=1)[
            "total"
        ]

    def load_examples(self, format_: str = "csv") -> dict[str, dict[str, Any]]:
        jobs = {}
        for entity in LOAD_ORDER:
            preview = self.preview(entity, example(entity, format_).read_text(), format_)
            assert preview["job"]["rejected"] == 0, preview["rows"]
            jobs[entity] = self.apply(preview)
        return jobs


def _person(server: Server, who: tuple[str, str]) -> Desk:
    admin = server.sign_in(*ADMIN)
    made = admin.post(
        "/users", json={"username": who[0], "access_code": who[1], "role": "inventory"}
    )
    assert made.status_code == 201, made.text
    return Desk(server.sign_in(*who))


@pytest.fixture
def desk(server: Server) -> Desk:
    """The scenarios are worked by a user with the Inventory role, not by the Admin."""
    return _person(server, IVY)


def test_s12_the_examples_load_into_an_empty_database_in_load_order(desk: Desk) -> None:
    jobs = desk.load_examples()
    seed = seed_counts()
    for entity in LOAD_ORDER:
        job = jobs[entity]
        assert job["status"] == "applied", entity
        # The lists an empty inventory has already come as they are.
        made = (0, 0, seed[entity], 0) if entity in LISTS else (seed[entity], 0, 0, 0)
        assert (job["created"], job["updated"], job["unchanged"], job["rejected"]) == made, entity
        assert desk.total(entity) == seed[entity], entity
    # Nothing had to be made up for a reference: the catalog came from its own file.
    assert desk.get("/catalog-entries", filter="review_status:eq:unreviewed")["total"] == 0
    assert desk.get("/vendors", filter="review_status:eq:unreviewed")["total"] == 0


def test_s12_by_hirdir_admin_load_examples_and_a_reset_takes_them_again(tmp_path: Path) -> None:
    """S12 worked by the one command of P-166, as an operator works it on the server:
    with the service stopped, into an empty inventory, and cleared again by a reset."""
    with started(tmp_path):
        pass
    stopped = configured(tmp_path)
    said = stopped.admin("load-examples")
    seed = seed_counts()
    assert f"loaded {sum(seed[entity] for entity in LOADED):,} records of the examples" in said
    with started(tmp_path, first_admin=False) as running:
        desk = Desk(running.sign_in(*ADMIN))
        for entity in LOAD_ORDER:
            assert desk.total(entity) == seed[entity], entity
        jobs = desk.get("/imports", limit=100)["items"]
        assert sorted(job["file_name"] for job in jobs) == sorted(
            example(entity, "csv").name for entity in LOADED
        )
        assert {job["status"] for job in jobs} == {"applied"}
    again = subprocess.run(  # noqa: S603 - our own command with fixed arguments
        [*HIRDIR, "admin", "load-examples"], env=stopped.env, capture_output=True, text=True
    )
    assert again.returncode == 1
    assert "the inventory is not empty" in again.stderr
    assert "backup" in stopped.admin("reset", "--yes")
    with started(tmp_path, first_admin=False) as running:
        desk = Desk(running.sign_in(*ADMIN))
        assert {entity: desk.total(entity) for entity in LOADED} == dict.fromkeys(LOADED, 0)
        # The lists stay, as a new inventory has them.
        assert {entity: desk.total(entity) for entity in LISTS} == {
            entity: seed[entity] for entity in LISTS
        }
        assert desk.get("/imports", limit=1)["total"] == 0


def test_s13_importing_the_same_files_again_changes_nothing(desk: Desk) -> None:
    desk.load_examples()
    events = desk.get("/audit-events", limit=1)["total"]
    ended = desk.get("/audit-events", action="previewed", limit=1)["total"]
    in_the_background = 0
    for format_ in ("csv", "json"):
        for entity in LOAD_ORDER:
            preview = desk.preview(entity, example(entity, format_).read_text(), format_)
            job = preview["job"]
            assert (job["created"], job["updated"], job["rejected"]) == (0, 0, 0), entity
            assert job["unchanged"] == job["row_count"] > 0, entity
            assert all(row["changes"] == [] for row in preview["rows"]), entity
            assert desk.apply(preview)["status"] == "applied"
            in_the_background += job["row_count"] > PREVIEWED_IN_THE_REQUEST
    # The only events since are the previews and the applies themselves: each apply is
    # begun and ends, and a preview of more than a hundred rows, worked in the
    # background, ends with an event of its own (P-325).
    since = desk.get("/audit-events", limit=1)["total"] - events
    previewed = desk.get("/audit-events", action="previewed", limit=1)["total"] - ended
    assert previewed == in_the_background > 0
    assert since == 2 * 3 * len(LOAD_ORDER) + in_the_background
    assert desk.get("/audit-events", record_type="item", action="update")["total"] == 0


def test_s14_a_blank_leaves_a_clear_inherits_and_an_unknown_model_is_created_unreviewed(
    desk: Desk,
) -> None:
    desk.load_examples()
    firewall = desk.get("/items", filter="hostname:eq:site2-fw-edge-01")["items"][0]
    assert firewall["est_value"] == "36500.00"
    assert firewall["comments"] is None
    desk.client.patch(
        f"/items/{firewall['hid']}",
        json={"row_version": firewall["row_version"], "comments": "kept as it is"},
    )
    text = (
        "vendor,pid,serial_number,comments,est_value\n"
        "Palo Alto Networks,PA-3410,PA0000X001,,!clear\n"
        "Arista,DCS-7050SX3-48YC8,JPE0000X001,,\n"
    )
    preview = desk.preview("items", text)
    known, unknown = preview["rows"]
    assert known["outcome"] == "update"
    assert known["changes"] == [
        {"field": "est_value", "old": "36500.00", "new": None, "as_in_file": None}
    ]
    assert unknown["outcome"] == "create"
    assert len(unknown["notes"]) == 2
    assert desk.apply(preview)["status"] == "applied"

    after = desk.get(f"/items/{firewall['hid']}")
    assert after["comments"] == "kept as it is"
    assert after["est_value"] is None
    assert after["effective"]["est_value"]["value"] == "31000.00"
    assert after["effective"]["est_value"]["source"] == "catalog"
    entry = desk.get("/catalog-entries", filter="pid:eq:DCS-7050SX3-48YC8")["items"][0]
    assert (entry["review_status"], entry["vendor"]["name"]) == ("unreviewed", "Arista")
    assert desk.get("/vendors", filter="name:eq:Arista")["items"][0]["review_status"] == (
        "unreviewed"
    )


def test_s15_a_row_changed_after_the_preview_is_left_out_and_the_rest_are_applied(
    desk: Desk,
) -> None:
    desk.load_examples()
    text = (
        "hostname,asset_tag,comments\n"
        "site2-sw-core-01,AT-000121,Uplinks moved to the new core\n"
        "site2-sw-core-02,AT-000122,Uplinks moved to the new core\n"
    )
    preview = desk.preview("items", text)
    assert preview["job"]["updated"] == 2
    # Somebody changes the item of one of its rows on the item's page.
    core = desk.get("/items", filter="hostname:eq:site2-sw-core-02")["items"][0]
    changed = desk.client.patch(
        f"/items/{core['hid']}", json={"row_version": core["row_version"], "fqdn": None}
    )
    assert changed.status_code == 200, changed.text

    job = desk.apply(preview)
    assert (job["status"], job["rows_done"], job["applied"], job["stale"]) == (
        "applied",
        2,
        1,
        1,
    )
    rows = desk.get(f"/imports/{preview['job']['hid']}/rows")["items"]
    assert [row["applied_outcome"] for row in rows] == ["update", "stale"]
    assert rows[1]["applied_reasons"][0]["message"].startswith("changed since the preview")
    stale = desk.get(f"/imports/{preview['job']['hid']}/rows", applied_outcome="stale")
    assert [row["key"] for row in stale["items"]] == [rows[1]["key"]]
    # Every other row is applied; the changed item keeps the change made on its page.
    moved = desk.get("/items", filter="comments:prefix:Uplinks")["items"]
    assert [item["hostname"] for item in moved] == ["site2-sw-core-01"]
    assert desk.get(f"/items/{core['hid']}")["fqdn"] is None
    # A new preview of that row is what goes through.
    again = desk.apply(desk.preview("items", text))
    assert (again["status"], again["applied"], again["stale"]) == ("applied", 2, 0)
    assert desk.get("/items", filter="comments:prefix:Uplinks")["total"] == 2


def _cli(server: Server, token: str, *arguments: str) -> subprocess.CompletedProcess[str]:
    root = server.url.removesuffix("/api/v1")
    return subprocess.run(  # noqa: S603 - our own command with fixed arguments
        [*HIRDIR, *arguments, "--url", root, "--token", token],
        capture_output=True,
        text=True,
        check=False,
        env={**server.env, "XDG_CONFIG_HOME": str(Path(server.env["HIRDIR_CONFIG"]).parent)},
    )


def test_s16_the_api_and_the_command_line_export_the_same_rows_and_columns(
    server: Server, desk: Desk
) -> None:
    desk.load_examples()
    wanted = "lifecycle_state:eq:Prod catalog.type:eq:switch"
    columns = ["hostname", "pid", "serial_number", "lifecycle_state", "ldos"]
    body = {"entity": "items", "filter": wanted, "sort": ["hostname"], "columns": columns}

    as_csv = desk.client.post("/exports", json=body)
    assert as_csv.status_code == 200, as_csv.text
    rows = list(csv.reader(io.StringIO(as_csv.text)))
    assert rows[0] == ["hid", *columns]
    listed = desk.get("/items", filter=wanted, sort="hostname")["items"]
    assert [row[0] for row in rows[1:]] == [item["hid"] for item in listed]
    assert len(rows) - 1 == 11

    as_json = desk.client.post("/exports", json={**body, "format": "json"}).json()
    assert [list(record) for record in as_json["records"]] == [rows[0]] * 11
    assert [
        ["" if value is None else value for value in record.values()]
        for record in as_json["records"]
    ] == rows[1:]

    # The rows the page would select are exported by their HIDs, and are the same rows.
    selected = [row[0] for row in rows[1:4]]
    by_hid = desk.client.post("/exports", json={**body, "hids": selected})
    assert list(csv.reader(io.StringIO(by_hid.text))) == [rows[0], *rows[1:4]]

    token = desk.client.headers["authorization"].removeprefix("Bearer ")
    arguments = ("export", "items", "--filter", wanted, "--sort", "hostname")
    arguments += ("--columns", ",".join(columns))
    from_cli = _cli(server, token, *arguments, "--format", "csv")
    assert from_cli.returncode == 0, from_cli.stderr
    assert from_cli.stdout == as_csv.text
    json_from_cli = _cli(server, token, *arguments, "--format", "json")
    assert json.loads(json_from_cli.stdout) == as_json
    listed_by_cli = _cli(
        server,
        token,
        "items",
        "list",
        "--filter",
        wanted,
        "--sort",
        "hostname",
        "--format",
        "csv",
        "--columns",
        ",".join(columns),
    )
    assert listed_by_cli.returncode == 0, listed_by_cli.stderr
    assert listed_by_cli.stdout == as_csv.text


def test_s17_the_second_of_two_overlapping_bulk_edits_is_shown_the_conflict(
    server: Server, desk: Desk
) -> None:
    desk.load_examples()
    other = _person(server, IAN)
    mine = desk.post(
        "/items/bulk-update",
        {"filter": "hostname:prefix:site2-sw-access-0", "set": {"owner": "Voice Services"}},
        expect=201,
    )
    theirs = other.post(
        "/items/bulk-update",
        {
            "filter": "catalog.pid:eq:C9300-48P lifecycle_state:eq:Prod",
            "set": {"comments": "Checked in the autumn audit"},
            "add_tags": ["refresh-2030"],
        },
        expect=201,
    )
    assert (mine["job"]["updated"], theirs["job"]["updated"]) == (8, 7)

    applied = desk.applied(f"/items/bulk-update/{mine['job']['hid']}/apply")
    assert applied["status"] == "applied"
    # The second is shown the conflict: each of its rows that the first changed is left
    # out as stale, with why.
    ended = other.applied(f"/items/bulk-update/{theirs['job']['hid']}/apply")
    assert (ended["status"], ended["applied"], ended["stale"]) == ("applied", 0, 7)
    stale = other.get(f"/imports/{theirs['job']['hid']}/rows", applied_outcome="stale")
    assert stale["total"] == 7
    assert all(
        row["applied_reasons"][0]["message"].startswith("changed since the preview")
        for row in stale["items"]
    )

    switches = desk.get("/items", filter="hostname:prefix:site2-sw-access-0")["items"]
    assert {item["owner"]["label"] for item in switches} == {"Voice Services"}
    assert all(item["comments"] != "Checked in the autumn audit" for item in switches)
    assert desk.get("/items", filter="tags:has:refresh-2030 catalog.pid:eq:C9300-48P")["total"] == 0
    # Shown the conflict, the second person previews again and goes through.
    again = other.post(
        "/items/bulk-update",
        {
            "filter": "catalog.pid:eq:C9300-48P lifecycle_state:eq:Prod",
            "set": {"comments": "Checked in the autumn audit"},
        },
        expect=201,
    )
    assert other.applied(f"/items/bulk-update/{again['job']['hid']}/apply")["status"] == "applied"
    kept = desk.get("/items", filter="comments:prefix:Checked")["items"]
    assert {item["owner"]["label"] for item in kept} == {"Voice Services"}


def test_s55_every_table_is_exported_as_its_template_or_whole_and_loads_back(desk: Desk) -> None:
    """S55 (P-286): from an empty inventory every table exports as the header row of its
    file, the template of its import; with the examples loaded, every table exported
    whole, by itself and in the zip of all of them, loads back as nothing to change;
    and taking everything out is in the audit trail, once."""
    tables = desk.get("/exports/tables")
    assert [table["entity"] for table in tables] == list(LOAD_ORDER)
    # Every table is empty but the lists of countries and states, which it starts with.
    assert {table["count"] for table in tables if table["entity"] in LOADED} == {0}
    assert [table["count"] for table in tables if table["entity"] in LISTS] == [55, 633]

    def whole(entity: str, format_: str) -> str:
        body = {
            "entity": entity,
            "format": format_,
            "own_values": True,
            "include_archived": True,
            "include_drafts": True,
        }
        response = desk.client.post("/exports", json=body)
        assert response.status_code == 200, response.text
        return response.text

    for table in (table for table in tables if table["entity"] in LOADED):
        template = whole(table["entity"], "csv")
        assert next(csv.reader(io.StringIO(template))) == table["columns"], table["entity"]
        assert len(template.splitlines()) == 1, table["entity"]

    desk.load_examples()
    seed = seed_counts()
    counted = {table["entity"]: table["count"] for table in desk.get("/exports/tables")}
    assert counted == {entity: seed[entity] for entity in LOAD_ORDER}

    events = desk.get("/audit-events", limit=1)["total"]
    for format_ in ("csv", "json"):
        taken = desk.client.post("/exports/all", json={"format": format_})
        assert taken.status_code == 200, taken.text
        archive = zipfile.ZipFile(io.BytesIO(taken.content))
        assert archive.namelist() == [example(entity, format_).name for entity in LOAD_ORDER]
        for entity, name in zip(LOAD_ORDER, archive.namelist(), strict=True):
            text = archive.read(name).decode()
            assert text == whole(entity, format_), entity
            job = desk.preview(entity, text, format_)["job"]
            assert (job["created"], job["updated"], job["rejected"]) == (0, 0, 0), entity
            assert job["unchanged"] == job["row_count"] == seed[entity], entity
    # Two zips taken, two events; a table by itself and a preview that is not applied
    # leave none that says the inventory changed, nor does the end of a preview in the
    # background (P-325).
    taken_events = desk.get("/audit-events", action="export", record_type="inventory")
    assert taken_events["total"] == 2
    since = desk.get("/audit-events", limit=200)
    assert since["total"] > events
    assert {event["action"] for event in since["items"][: since["total"] - events]} <= {
        "export",
        "preview",
        "previewed",
    }
