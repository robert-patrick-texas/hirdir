"""Scenario S81 of docs/build-plan.md, against a real server process."""

from typing import Any

import pytest

from tests.acceptance.conftest import ADMIN, Server
from tests.acceptance.test_geography_scenarios import Geography
from tests.acceptance.test_item_scenarios import IVY


@pytest.fixture
def desk(server: Server) -> Geography:
    """The scenario is worked by a user with the Inventory role, not by the Admin."""
    admin = Geography(server.sign_in(*ADMIN))
    admin.post("/users", {"username": IVY[0], "access_code": IVY[1], "role": "inventory"})
    return Geography(server.sign_in(*IVY))


def _rows(order: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"hid": one["hid"], "row_version": one["row_version"]} for one in order]


def _sent(desk: Geography, path: str, body: dict[str, Any], expect: int = 200) -> Any:
    """Send a new order, and return the list in it, or the refusal."""
    response = desk.client.post(f"{path}/order", json=body)
    assert response.status_code == expect, response.text
    return response.json()


def test_s81_a_list_is_put_in_order_whole_and_a_list_that_has_changed_is_not(
    desk: Geography,
) -> None:
    def versions(rows: list[dict[str, Any]]) -> dict[str, int]:
        return {one["hid"]: one["row_version"] for one in rows}

    def events(hid: str) -> int:
        return desk.get("/audit-events", record_hid=hid, action="update")["total"]

    # A list of choices is put in another order in one request.
    choices = desk.get("/choices", list="replacement_reason")
    turned = choices[::-1]
    body = {"list": "replacement_reason", "rows": _rows(turned)}
    answer = _sent(desk, "/choices", body)
    assert [one["hid"] for one in answer] == [one["hid"] for one in turned]
    assert desk.get("/choices", list="replacement_reason") == answer
    # Only the rows whose number changed have a new version and an event.
    were = {one["hid"]: (one["sort"], one["row_version"]) for one in choices}
    for one in answer:
        sort, version = were[one["hid"]]
        moved = one["sort"] != sort
        assert one["row_version"] == version + moved
        assert events(one["hid"]) == int(moved)
    # The same order is sent again, and changes nothing.
    again = {"list": "replacement_reason", "rows": _rows(answer)}
    assert _sent(desk, "/choices", again) == answer

    # So are the technical contacts of a site, two of which share a priority.
    site = desk.layout()["site"]
    names = {"site_hid": site["hid"], "role": "technical"}
    people = {name: desk.contact(name) for name in ("Ada Example", "Bo Example", "Cy Example")}
    for name, priority in (("Ada Example", 1), ("Bo Example", 1), ("Cy Example", 2)):
        desk.post(
            "/contact-assignments",
            {"contact_hid": people[name]["hid"], "priority": priority, **names},
        )

    def listed() -> list[dict[str, Any]]:
        within = f"site_hid:eq:{site['hid']} role:eq:technical"
        order = "priority,contact.name"
        return desk.get("/contact-assignments", filter=within, sort=order)["items"]

    def arrange(order: list[dict[str, Any]], expect: int = 200, **more: Any) -> Any:
        rows = _rows(order)
        for row, priority in zip(rows, more.get("priorities", ()), strict=False):
            row["priority"] = priority
        return _sent(desk, "/contact-assignments", {**names, "rows": rows}, expect)

    def shown(rows: list[dict[str, Any]]) -> list[tuple[str, int]]:
        return [(one["contact"]["name"].split()[0], one["priority"]) for one in rows]

    ada, bo, cy = listed()
    # The two still share one while the third moves past them.
    cy, ada, bo = arrange([cy, ada, bo])
    assert shown(listed()) == [("Cy", 1), ("Ada", 2), ("Bo", 2)]
    # The numbers that were there are sent back, the shared one among them.
    ada, bo, cy = arrange([ada, bo, cy], priorities=(1, 1, 2))
    assert shown(listed()) == [("Ada", 1), ("Bo", 1), ("Cy", 2)]
    # Once one of the two moves, they share none.
    bo, ada, cy = arrange([bo, ada, cy])
    assert shown(listed()) == [("Bo", 1), ("Ada", 2), ("Cy", 3)]

    # Someone else changes one row, adds one and removes one, each before an order read
    # earlier is sent: it is refused, and changes no row.
    def refused(order: list[dict[str, Any]]) -> None:
        stood = listed()
        assert arrange(order, 409)["title"] == "Stale version"
        assert listed() == stood

    path = "/contact-assignments"
    changed = desk.patch(f"{path}/{ada['hid']}", {"row_version": ada["row_version"], "priority": 7})
    refused([ada, bo, cy])
    dee = desk.post(path, {"contact_hid": desk.contact("Di Example")["hid"], **names})
    refused([changed, bo, cy])
    assert desk.client.delete(f"{path}/{bo['hid']}").status_code == 204
    refused([changed, bo, cy, dee])
    assert versions(arrange([dee, cy, changed])).keys() == {
        dee["hid"],
        cy["hid"],
        changed["hid"],
    }
    assert [one["hid"] for one in listed()] == [dee["hid"], cy["hid"], changed["hid"]]
