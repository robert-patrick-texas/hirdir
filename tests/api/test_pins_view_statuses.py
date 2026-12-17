"""The statuses each view counts (P-373 (1)): `active`, `draft` where the drafts are
shown, and `retired` where a view shows the retired too. Each copy is pinned by what its
view answers of records in each status: the capacity balance's places, staff lines and
items (`io/balance.py`), and the tree of the places (`io/places.py`); a stack that is
one node only while its status is counted (`io/reports.py` `_terms`, which the
summary, the management report, the portfolio and the balance read: the summary and the
portfolio stand for them); and a vendor's contracts, agreements and capacity lines in
its portfolio (`io/planning.py`). The circuits that carry their weight are pinned in
`test_pins_circuit_days.py`. No kind of record has a status for deleted: a deleted
record is gone.
"""

from typing import Any

from tests.api.inventory import Maker

# Each record weighs, or gives units, 1 as a draft, 2 active and 4 retired, so that what a
# view adds up names the statuses it counted: 2 the active alone, 3 with the drafts.
WEIGHT = {"draft": 1, "active": 2, "retired": 4}
# The views of a report: (drafts shown, retired shown), as the query asks for them.
VIEWS: dict[tuple[bool, bool], dict[str, Any]] = {
    (False, False): {},
    (True, False): {"include_drafts": "true"},
    (False, True): {"include_archived": "true"},
    (True, True): {"include_drafts": "true", "include_archived": "true"},
}


def _in(make: Maker, path: str, status: str, body: dict[str, Any]) -> dict[str, Any]:
    """Make a record in a status: a draft or an active one, or an active one retired."""
    made = make.post(path, {**body, "record_status": "draft" if status == "draft" else "active"})
    if status == "retired":
        made = make.post(f"{path}/{made['hid']}/retire", {"row_version": made["row_version"]}, 200)
    return made


# Pins today's answer for 0.9.25 (P-370).
def test_the_capacity_balance_and_the_tree_of_places_count_each_status_in_their_view(
    make: Maker,
) -> None:
    top = make.region("Top")
    hub = make.site("Hub", top)
    model = make.entry(make.vendor(), support_weight="1")
    for status, weight in WEIGHT.items():
        _in(make, "/regions", status, {"name": f"Region {status}", "support_weight": str(weight)})
        site = {
            "name": f"Site {status}",
            "region_hid": top["hid"],
            "support_weight": str(weight * 8),
        }
        _in(make, "/sites", status, site)
        room = {
            "name": f"Room {status}",
            "site_hid": hub["hid"],
            "support_weight": str(weight * 64),
        }
        _in(make, "/locations", status, room)
        staff = {"side": "supply", "category": "staff", "name": f"Staff {status}"}
        _in(make, "/capacity-lines", status, {**staff, "quantity": "1", "units_each": str(weight)})
        item = {"catalog_entry_hid": model["hid"], "serial_number": f"SN-{status}"}
        _in(
            make,
            "/items",
            status,
            {**item, "lifecycle_state": "Prod", "support_weight": str(weight)},
        )

    def tree(params: dict[str, Any]) -> list[str]:
        listed: list[str] = []

        def walk(nodes: list[dict[str, Any]]) -> None:
            for node in nodes:
                listed.append(node["path"])
                walk(node.get("children") or [])

        walk(make.get("/geography/tree", **params)["roots"])
        return listed

    found = make.get("/reports/capacity")
    assert {
        part: (found["active"][part], found["with_drafts"][part])
        for part in ("places_weight", "supply", "items_weight")
    } == {
        # A region 1, 2, 4; a site 8 times that; a location 64 times.
        "places_weight": ("146", "219"),
        "supply": ("2", "3"),
        "items_weight": ("2", "3"),
    }
    # The tree of the places shows a place of each status in the views that show it.
    shown = ["Region active", "Top", "Top > Hub", "Top > Hub > Room active", "Top > Site active"]
    assert {view: tree(params) for view, params in VIEWS.items()} == {
        (False, False): shown,
        (True, False): sorted(
            [*shown, "Region draft", "Top > Hub > Room draft", "Top > Site draft"]
        ),
        (False, True): sorted(
            [*shown, "Region retired", "Top > Hub > Room retired", "Top > Site retired"]
        ),
        (True, True): sorted(
            [
                *shown,
                "Region draft",
                "Region retired",
                "Top > Hub > Room draft",
                "Top > Hub > Room retired",
                "Top > Site draft",
                "Top > Site retired",
            ]
        ),
    }


# Pins today's answer for 0.9.25 (P-370).
def test_the_item_reports_and_the_portfolio_count_each_status_in_its_view(make: Maker) -> None:
    cisco = make.vendor()
    model = make.entry(cisco, support_weight="1")
    for status, weight in WEIGHT.items():
        item = {"catalog_entry_hid": model["hid"], "serial_number": f"SN-{status}"}
        _in(
            make,
            "/items",
            status,
            {**item, "lifecycle_state": "Prod", "support_weight": str(weight)},
        )
        _in(make, "/agreements", status, {"name": f"EA {status}", "vendor_hid": cisco["hid"]})
        _in(make, "/contracts", status, {"number": f"CON-{status}", "vendor_hid": cisco["hid"]})
        staff = {"side": "supply", "category": "staff", "name": f"Staff {status}"}
        lines = {**staff, "quantity": "1", "units_each": "1", "vendor_hid": cisco["hid"]}
        _in(make, "/capacity-lines", status, lines)

    def answered(params: dict[str, Any]) -> tuple[Any, ...]:
        summary = make.totals(**params)
        portfolio = make.get(f"/vendors/{cisco['hid']}/portfolio", **params)
        return (
            summary["items"],
            summary["support_weight"],
            portfolio["totals"]["items"],
            [one["number"] for one in portfolio["contracts"]],
            [one["name"] for one in portfolio["agreements"]],
            [one["name"] for one in portfolio["capacity_lines"]],
        )

    assert {view: answered(params) for view, params in VIEWS.items()} == {
        # (drafts, retired): the summary's items and weight, and the portfolio's items,
        # contracts, agreements and capacity lines.
        (False, False): (1, "2", 1, ["CON-active"], ["EA active"], ["Staff active"]),
        (True, False): (
            2,
            "3",
            2,
            ["CON-active", "CON-draft"],
            ["EA active", "EA draft"],
            ["Staff active", "Staff draft"],
        ),
        (False, True): (
            2,
            "6",
            2,
            ["CON-active", "CON-retired"],
            ["EA active", "EA retired"],
            ["Staff active", "Staff retired"],
        ),
        (True, True): (
            3,
            "7",
            3,
            ["CON-active", "CON-draft", "CON-retired"],
            ["EA active", "EA draft", "EA retired"],
            ["Staff active", "Staff draft", "Staff retired"],
        ),
    }


# Pins today's answer for 0.9.25 (P-370).
def test_a_stack_is_one_node_while_its_status_is_counted_in_the_view(make: Maker) -> None:
    model = make.entry(make.vendor(), support_weight="10")
    for status in WEIGHT:
        members = make.switches(model, f"sw-{status}", 2, lifecycle_state="Prod")
        _in(
            make,
            "/device-groups",
            status,
            {
                "type": "stack",
                "name": f"Stack {status}",
                "members": [
                    {"item_hid": one["hid"], "role": role, "position": place}
                    for place, (one, role) in enumerate(
                        zip(members, ("master", "member"), strict=True), 1
                    )
                ],
            },
        )
    # A retired stack lets its members go: they count alone, as those of a draft stack
    # do where the drafts are not shown.
    assert make.get("/items", filter="hostname:prefix:sw-retired", fields="groups")["total"] == 2
    found = make.get("/reports/capacity")

    def nodes(params: dict[str, Any]) -> tuple[int, int, str]:
        summary = make.totals(**params)
        return summary["items"], summary["managed_node_count"], summary["support_weight"]

    assert {
        "summary": nodes({}),
        "summary with drafts": nodes({"include_drafts": "true"}),
        "balance": found["active"]["items_weight"],
        "balance with drafts": found["with_drafts"]["items_weight"],
    } == {
        # Six switches of weight 10: the active stack, and with the drafts the draft one,
        # is one node, and its two members take the stack discount.
        "summary": (6, 5, "50"),
        "summary with drafts": (6, 4, "40"),
        "balance": "50",
        "balance with drafts": "40",
    }
