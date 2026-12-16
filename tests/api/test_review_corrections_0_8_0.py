"""What the review of 0.8.0's server found: each defect as a test that failed before its
correction."""

import csv
import io
from datetime import date
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from hirdir.db.models import Circuit, CircuitCarrier, CircuitCost, CircuitGroup, CircuitGroupMember
from tests.api.inventory import API, Maker
from tests.api.test_circuit_costs import _circuit, _line, places

_ = places


def _report(client: TestClient, headers: dict[str, str], **params: Any) -> dict[str, Any]:
    response = client.get(f"{API}/reports/circuit-costs", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _listed(client: TestClient, headers: dict[str, str], found: dict[str, Any], row: Any) -> set:
    response = client.post(
        f"{API}/circuits/query",
        json={
            "filter": row["filter"],
            "include_archived": found["include_archived"],
            "include_drafts": found["include_drafts"],
            "limit": 1000,
        },
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return {one["name"] for one in response.json()["items"]}


def test_each_rows_filter_lists_the_circuits_the_row_counted(
    places: dict[str, Any], db: Session, client: TestClient, viewer: dict[str, str]
) -> None:
    room = places["hub_room"]["hid"]
    for name, more in (
        ("Since 2020", {"a_activated_on": date(2020, 1, 1)}),
        ("From 2028", {"a_activated_on": date(2028, 3, 1)}),
        (
            "Ended in 2027",
            {
                "a_activated_on": date(2020, 1, 1),
                "a_disconnected_on": date(2027, 6, 30),
                "record_status": "retired",
            },
        ),
        ("Ended in 2026", {"a_disconnected_on": date(2026, 6, 30)}),
    ):
        _line(db, _circuit(db, name, a_location_hid=room, **more), "Port", "100")
    db.commit()
    found = _report(client, viewer, fiscal_year=2027, by="site")
    (row,) = found["rows"]
    assert row["circuits"] == 2
    assert _listed(client, viewer, found, row) == {"Since 2020", "Ended in 2027"}
    assert _listed(client, viewer, found, found["totals"]) == {"Since 2020", "Ended in 2027"}


def test_a_carrier_that_bills_nothing_of_the_year_has_no_row(
    places: dict[str, Any], db: Session, client: TestClient, viewer: dict[str, str]
) -> None:
    carrier, lec = places["carrier"]["hid"], places["lec"]["hid"]
    circuit = _circuit(
        db, "Hub link", a_location_hid=places["hub_room"]["hid"], carrier_hid=carrier
    )
    db.add(
        CircuitCarrier(circuit_hid=circuit.hid, vendor_hid=lec, role="local_exchange", priority=1)
    )
    _line(db, circuit, "Port", "800")
    _line(db, circuit, "Old loop", "200", vendor_hid=lec, ends_on=date(2025, 12, 31))
    # Named as a carrier of another circuit, and billing nothing of it.
    named = _circuit(db, "Resold", a_location_hid=places["hub_room"]["hid"], carrier_hid=carrier)
    db.add(CircuitCarrier(circuit_hid=named.hid, vendor_hid=lec, role="local_exchange", priority=1))
    _line(db, named, "Port", "100")
    db.commit()
    found = _report(client, viewer, fiscal_year=2027, by="carrier")
    assert [(row["label"], row["circuits"]) for row in found["rows"]] == [("Example Telecom", 2)]
    assert _listed(client, viewer, found, found["rows"][0]) == {"Hub link", "Resold"}
    # In 2025 the local exchange carrier billed its loop, and only on the one circuit.
    earlier = _report(client, viewer, fiscal_year=2025, by="carrier")
    (lec_row,) = [row for row in earlier["rows"] if row["key"] == lec]
    assert (lec_row["circuits"], lec_row["cost"], lec_row["monthly_cost"]) == (
        1,
        "2400.00",
        "200.00",
    )
    assert _listed(client, viewer, earlier, lec_row) == {"Hub link"}


def test_a_retired_group_keeps_its_row_and_the_blank_row_lists_what_it_counted(
    places: dict[str, Any], db: Session, client: TestClient, viewer: dict[str, str]
) -> None:
    room = places["hub_room"]["hid"]
    grouped = _circuit(db, "Grouped", a_location_hid=room)
    loose = _circuit(db, "Loose", a_location_hid=room)
    for one in (grouped, loose):
        _line(db, one, "Port", "100")
    group = CircuitGroup(name="Old ring", name_key="old ring", record_status="retired")
    db.add(group)
    db.flush()
    db.add(CircuitGroupMember(group_hid=group.hid, circuit_hid=grouped.hid))
    db.commit()
    found = _report(client, viewer, fiscal_year=2027, by="group")
    rows = {row["label"]: row for row in found["rows"]}
    assert rows["Old ring"]["circuits"] == 1
    assert _listed(client, viewer, found, rows["Old ring"]) == {"Grouped"}
    assert _listed(client, viewer, found, rows[None]) == {"Loose"}


def test_a_draft_is_not_in_service_and_a_view_of_drafts_shows_what_it_will_cost(
    places: dict[str, Any], db: Session, make: Maker
) -> None:
    # P-362: a draft is in service nowhere; where drafts are shown, it is costed as planned.
    room = places["hub_room"]["hid"]
    draft = _circuit(db, "Ordered", a_location_hid=room, record_status="draft")
    _line(db, draft, "Port", "100")
    live = _circuit(db, "Live", a_location_hid=room)
    _line(db, live, "Port", "40")
    group = CircuitGroup(name="Ring", name_key="ring")
    db.add(group)
    db.flush()
    for one in (draft, live):
        db.add(CircuitGroupMember(group_hid=group.hid, circuit_hid=one.hid))
    db.commit()
    planned = ("Ordered", False, "100.00", "1200.00")

    # The list with drafts, filtered by in_service or not; without drafts it has none.
    shown = "name,in_service,monthly_cost,annual_cost"
    listed = make.get("/circuits", include_drafts=True, fields=shown, filter="name:eq:Ordered")
    assert [tuple(one[name] for name in shown.split(",")) for one in listed["items"]] == [planned]
    in_service = make.get("/circuits", include_drafts=True, filter="in_service:eq:true")
    assert [one["name"] for one in in_service["items"]] == ["Live"]
    # A filter by its cost reads what it will cost too.
    costed = make.get("/circuits", include_drafts=True, filter="annual_cost:eq:1200")
    assert [one["name"] for one in costed["items"]] == ["Ordered"]
    assert [one["name"] for one in make.get("/circuits")["items"]] == ["Live"]

    # Its record, read by itself.
    alone = make.get(f"/circuits/{draft.hid}")
    assert (alone["in_service"], alone["monthly_cost"], alone["annual_cost"]) == planned[1:]

    # A group counts no draft member, in service or in its cost; its list of circuits
    # holds the draft at what it will cost.
    whole = make.get(f"/circuit-groups/{group.hid}")
    assert (whole["circuits"], whole["in_service"], whole["monthly_cost"]) == (2, 1, "40.00")
    listed_groups = make.get("/circuit-groups", fields="name,circuits,in_service,monthly_cost")
    assert [
        (one["circuits"], one["in_service"], one["monthly_cost"]) for one in listed_groups["items"]
    ] == [(2, 1, "40.00")]
    members = make.get(f"/circuit-groups/{group.hid}/members")["items"]
    assert {
        one["circuit"]["name"]: (one["circuit"]["in_service"], one["circuit"]["monthly_cost"])
        for one in members
    } == {"Ordered": (False, "100.00"), "Live": (True, "40.00")}

    # A file of circuits with drafts.
    exported = make.client.post(
        f"{API}/exports",
        json={
            "entity": "circuits",
            "format": "csv",
            "include_drafts": True,
            "columns": shown.split(","),
        },
        headers=make.headers,
    )
    assert exported.status_code == 200, exported.text
    rows = {row["name"]: row for row in csv.DictReader(io.StringIO(exported.text))}
    assert tuple(rows["Ordered"][name] for name in shown.split(",")) == (
        "Ordered",
        "false",
        "100.00",
        "1200.00",
    )

    # The report of this year adds what a draft will cost only where drafts are asked for.
    found = _report(make.client, make.headers)
    drafts = _report(make.client, make.headers, include_drafts=True)
    assert (found["totals"]["monthly_cost"], drafts["totals"]["monthly_cost"]) == (
        "40.00",
        "140.00",
    )


def test_a_disconnected_circuit_costs_nothing_today(
    places: dict[str, Any], db: Session, make: Maker
) -> None:
    gone = _circuit(
        db,
        "Gone",
        a_location_hid=places["hub_room"]["hid"],
        a_activated_on=date(2019, 1, 1),
        a_disconnected_on=date(2021, 1, 31),
    )
    db.add(
        CircuitCost(
            circuit_hid=gone.hid,
            description="Port",
            description_key="port",
            monthly_cost=Decimal(1000),
        )
    )
    db.commit()
    record = make.get(f"/circuits/{gone.hid}")
    assert (record["in_service"], record["monthly_cost"], record["annual_cost"]) == (
        False,
        "0.00",
        "0.00",
    )
    assert make.get("/circuits", filter="monthly_cost:gt:0")["total"] == 0


def test_a_file_row_finds_a_circuit_by_its_primary_carriers_id_only(
    places: dict[str, Any], db: Session, make: Maker, client: TestClient
) -> None:
    carrier, lec = places["carrier"], places["lec"]
    circuit = _circuit(
        db,
        "Hub link",
        a_location_hid=places["hub_room"]["hid"],
        carrier_hid=carrier["hid"],
        carrier_circuit_id="EXT-1",
        carrier_circuit_id_key="ext-1",
        z_note="carrier network",
    )
    db.add(
        CircuitCarrier(
            circuit_hid=circuit.hid,
            vendor_hid=lec["hid"],
            role="local_exchange",
            carrier_circuit_id="LEC-1",
            carrier_circuit_id_key="lec-1",
            priority=1,
        )
    )
    db.commit()

    def preview(text: str) -> dict[str, Any]:
        response = client.post(
            f"{API}/imports/preview",
            params={"entity": "circuits", "mode": "upsert", "file_name": "circuits.csv"},
            content=text.encode(),
            headers={**make.headers, "Content-Type": "text/csv"},
        )
        assert response.status_code == 201, response.text
        return response.json()

    found = preview("name,carrier,carrier_circuit_id,notes\nHub link,Example Telecom,EXT-1,x\n")
    assert (found["job"]["updated"], found["job"]["rejected"]) == (1, 0), found["rows"][0][
        "reasons"
    ]
    # The local exchange carrier's ID, in the primary carrier's columns, finds nothing:
    # the row would be a new circuit, and is refused for the ID the other one has.
    other = preview(
        "name,carrier,carrier_circuit_id,a_location,z_note\n"
        "Hub link,Northwind Exchange,LEC-1,Americas > Central > Hub > Room 1,carrier network\n"
    )
    assert (other["job"]["created"], other["job"]["rejected"]) == (0, 1)
    assert other["rows"][0]["record_hid"] is None, other["rows"][0]
    assert [reason["field"] for reason in other["rows"][0]["reasons"]] == ["carrier_circuit_id"]
    assert db.get(Circuit, circuit.hid) is not None


# --- what the second review, of the corrections, found ----------------------------------


def test_a_carriers_row_lists_every_circuit_it_counted(
    places: dict[str, Any], db: Session, client: TestClient, viewer: dict[str, str]
) -> None:
    carrier, lec = places["carrier"]["hid"], places["lec"]["hid"]
    room = places["hub_room"]["hid"]
    # Its primary carrier bills nothing of it in 2027: its only line, the local exchange
    # carrier's, ended in 2025. It is counted in the primary carrier's row.
    resold = _circuit(db, "Resold", a_location_hid=room, carrier_hid=carrier)
    db.add(
        CircuitCarrier(circuit_hid=resold.hid, vendor_hid=lec, role="local_exchange", priority=1)
    )
    _line(db, resold, "Loop", "100", vendor_hid=lec, ends_on=date(2025, 12, 31))
    # No primary carrier, and a line that nobody is named to bill.
    _line(db, _circuit(db, "Unbilled", a_location_hid=room), "Port", "50")
    db.commit()
    found = _report(client, viewer, fiscal_year=2027, by="carrier")
    rows = {row["label"]: row for row in found["rows"]}
    assert rows["Example Telecom"]["circuits"] == 1
    assert _listed(client, viewer, found, rows["Example Telecom"]) == {"Resold"}
    assert rows[None]["circuits"] == 1
    assert _listed(client, viewer, found, rows[None]) == {"Unbilled"}


def test_totals_whose_filter_would_be_too_deep_have_none(
    places: dict[str, Any], db: Session, client: TestClient, viewer: dict[str, str]
) -> None:
    _line(db, _circuit(db, "Hub link", a_location_hid=places["hub_room"]["hid"]), "Port", "10")
    db.commit()
    asked = {"or": [{"field": "name", "op": "eq", "value": f"x{n}"} for n in range(96)]}
    asked["or"].append({"field": "name", "op": "eq", "value": "Hub link"})
    import json

    found = _report(client, viewer, fiscal_year=2027, filter=json.dumps(asked))
    assert found["totals"]["circuits"] == 1
    assert found["totals"]["filter"] is None


# --- what the web lane found ---------------------------------------------------------


def test_circuits_sort_by_the_name_of_the_site_they_count_at_and_export_in_service(
    places: dict[str, Any], db: Session, make: Maker, client: TestClient
) -> None:
    _circuit(db, "At the branch", a_location_hid=places["branch_room"]["hid"], z_note="carrier")
    _circuit(db, "At the hub", a_location_hid=places["hub_room"]["hid"], z_note="carrier")
    db.commit()
    by_site = make.get("/circuits", sort="cost_site.name")["items"]
    assert [one["name"] for one in by_site] == ["At the branch", "At the hub"]
    assert [one["name"] for one in make.get("/circuits", sort="-cost_site.name")["items"]] == [
        "At the hub",
        "At the branch",
    ]
    exported = client.post(
        f"{API}/exports",
        json={"entity": "circuits", "format": "json", "columns": ["name", "in_service"]},
        headers=make.headers,
    )
    assert exported.status_code == 200, exported.text
    assert {one["name"]: one["in_service"] for one in exported.json()["records"]} == {
        "At the branch": True,
        "At the hub": True,
    }
