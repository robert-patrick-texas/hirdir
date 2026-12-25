"""The order of a list that people arrange, saved whole by one rule (P-400)."""

import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import API, Maker, errors
from tests.api.test_contracts import Desk
from tests.api.test_hardening import _together

NOBODY = "0193a1f4-6c2e-7b41-9d0a-5e3f8c1a7b22"


@pytest.fixture
def desk(client: TestClient, inventory: dict[str, str]) -> Desk:
    desk = Desk(client, inventory)
    desk.catalog()
    return desk


@dataclass
class Ordered:
    """One list that people arrange: where its order is sent, and what with."""

    path: str
    names: dict[str, Any]
    record_type: str
    rows: Callable[[], list[dict[str, Any]]]
    add: Callable[[str, int], dict[str, Any]]
    change: Callable[[dict[str, Any]], str]
    number: str = "priority"

    def body(self, order: list[dict[str, Any]], numbers: list[int] | None = None) -> dict[str, Any]:
        rows = [{"hid": one["hid"], "row_version": one["row_version"]} for one in order]
        for row, number in zip(rows, numbers or [], strict=False):
            row[self.number] = number
        return {**self.names, "rows": rows}


def _contacts(desk: Desk, holder: str, names: dict[str, Any], record_type: str) -> Ordered:
    """The contacts that a vendor, an agreement, a contract or a circuit names."""

    def rows() -> list[dict[str, Any]]:
        listed = desk.get(f"{holder}/contacts")["items"]
        return [one for one in listed if all(one[name] == names[name] for name in names)]

    def add(name: str, priority: int) -> dict[str, Any]:
        body = {"contact_hid": desk.contact(name)["hid"], "priority": priority, **names}
        return desk.post(f"{holder}/contacts", body)

    def change(row: dict[str, Any]) -> str:
        return f"{holder}/contacts/{row['hid']}"

    return Ordered(f"{holder}/contacts/order", names, record_type, rows, add, change)


def _place(desk: Desk, level: str) -> Ordered:
    region = desk.region("Americas")
    site = desk.site("Site-2", region)
    room = desk.location("Room 102", site)
    hid = {"region": region, "site": site, "location": room}[level]["hid"]
    names = {f"{level}_hid": hid, "role": "technical"}

    def rows() -> list[dict[str, Any]]:
        listed = desk.get(
            "/contact-assignments",
            filter=f"{level}_hid:eq:{hid} role:eq:technical",
            sort="priority,contact.name",
        )
        return listed["items"]

    def add(name: str, priority: int) -> dict[str, Any]:
        body = {"contact_hid": desk.contact(name)["hid"], "priority": priority, **names}
        return desk.post("/contact-assignments", body)

    return Ordered(
        "/contact-assignments/order",
        names,
        "contact_assignment",
        rows,
        add,
        lambda row: f"/contact-assignments/{row['hid']}",
    )


def _owner(desk: Desk) -> Ordered:
    holder = f"/owners/{desk.owner()['hid']}"
    desk.post(f"{holder}/members", {"contact_hid": desk.contact("The Primary")["hid"]})

    def rows() -> list[dict[str, Any]]:
        return [one for one in desk.get(f"{holder}/members")["items"] if one["role"] == "alternate"]

    def add(name: str, priority: int) -> dict[str, Any]:
        body = {"contact_hid": desk.contact(name)["hid"], "priority": priority}
        return desk.post(f"{holder}/members", body)

    return Ordered(
        f"{holder}/members/order",
        {},
        "owner_member",
        rows,
        add,
        lambda row: f"{holder}/members/{row['hid']}",
    )


def _circuit(desk: Desk, side: str | None, role: str) -> Ordered:
    room = desk.location("Room 102", desk.site("Site-2", desk.region("Americas")))
    carrier = desk.vendor("Example Carrier")
    body = {"carrier_hid": carrier["hid"], "a_location_hid": room["hid"], "z_note": "elsewhere"}
    circuit = desk.post("/circuits", {"name": "Uplink", **body})
    names = {"side": side, "role": role}
    return _contacts(desk, f"/circuits/{circuit['hid']}", names, "circuit_contact")


KINDS: dict[str, Callable[[Desk], Ordered]] = {
    "region": lambda desk: _place(desk, "region"),
    "site": lambda desk: _place(desk, "site"),
    "location": lambda desk: _place(desk, "location"),
    "vendor": lambda desk: _contacts(
        desk,
        f"/vendors/{desk.vendor('Example Carrier')['hid']}",
        {"role": "account_manager"},
        "vendor_contact",
    ),
    "agreement": lambda desk: _contacts(
        desk,
        f"/agreements/{desk.agreement()['hid']}",
        {"role": "support_contact"},
        "contract_contact",
    ),
    "contract": lambda desk: _contacts(
        desk,
        f"/contracts/{desk.contract('CON-2026-0001')['hid']}",
        {"role": "account_manager"},
        "contract_contact",
    ),
    "circuit, the carrier's": lambda desk: _circuit(desk, None, "support_contact"),
    "circuit, the Z side": lambda desk: _circuit(desk, "z", "technical"),
    "owner": _owner,
}


@pytest.fixture(params=KINDS)
def ordered(request: pytest.FixtureRequest, desk: Desk) -> Ordered:
    return KINDS[request.param](desk)


def _seen(rows: list[dict[str, Any]]) -> list[tuple[str, int]]:
    return [(one["contact"]["name"], one["priority"]) for one in rows]


def _events(desk: Desk, record_type: str, action: str = "update") -> int:
    found = desk.get("/audit-events", record_type=record_type, action=action, limit=1)
    return found["total"]


def _sent(desk: Desk, ordered: Ordered, body: dict[str, Any], expect: int = 200) -> Any:
    return desk.post(ordered.path, body, expect)


def test_an_order_is_stored_whole_and_audits_each_row_that_changes(
    desk: Desk, ordered: Ordered
) -> None:
    for number, name in enumerate(("Ada Example", "Bo Example", "Cy Example", "Di Example"), 1):
        ordered.add(name, number)
    before = _events(desk, ordered.record_type)
    ada, bo, cy, di = ordered.rows()
    answer = _sent(desk, ordered, ordered.body([ada, cy, bo, di]))
    expected = [("Ada Example", 1), ("Cy Example", 2), ("Bo Example", 3), ("Di Example", 4)]
    assert _seen(answer) == expected
    assert _seen(ordered.rows()) == expected
    assert answer == ordered.rows()
    # Two rows changed: each has a new version and an event, and the others neither.
    versions = {one["contact"]["name"]: one["row_version"] for one in answer}
    assert versions == {"Ada Example": 1, "Cy Example": 2, "Bo Example": 2, "Di Example": 1}
    assert _events(desk, ordered.record_type) == before + 2
    newest = desk.get("/audit-events", record_type=ordered.record_type, action="update", limit=1)[
        "items"
    ]
    assert newest[0]["changes"][0]["field"] == "priority"
    # The same order again changes nothing.
    assert _sent(desk, ordered, ordered.body(answer)) == answer
    assert _events(desk, ordered.record_type) == before + 2


def test_contacts_that_share_a_priority_share_it_until_one_of_them_is_moved(
    desk: Desk, ordered: Ordered
) -> None:
    for name, number in (("Ada Example", 1), ("Bo Example", 1), ("Cy Example", 5)):
        ordered.add(name, number)
    ada, bo, cy = ordered.rows()
    # As it stands: nothing changes, not the 5 either.
    assert _seen(_sent(desk, ordered, ordered.body([ada, bo, cy]))) == [
        ("Ada Example", 1),
        ("Bo Example", 1),
        ("Cy Example", 5),
    ]
    # Cy moves past the two, who go on sharing one.
    cy, ada, bo = _sent(desk, ordered, ordered.body([cy, ada, bo]))
    assert _seen([cy, ada, bo]) == [("Cy Example", 1), ("Ada Example", 2), ("Bo Example", 2)]
    # Undo: the numbers that were there, given with each row.
    ada, bo, cy = _sent(desk, ordered, ordered.body([ada, bo, cy], [1, 1, 5]))
    assert _seen([ada, bo, cy]) == [("Ada Example", 1), ("Bo Example", 1), ("Cy Example", 5)]
    # One of the two is moved, and they share no more.
    moved = _sent(desk, ordered, ordered.body([bo, ada, cy]))
    assert _seen(moved) == [("Bo Example", 1), ("Ada Example", 2), ("Cy Example", 3)]


def test_an_order_made_from_a_list_that_has_changed_is_stale_and_writes_nothing(
    desk: Desk, ordered: Ordered
) -> None:
    for number, name in enumerate(("Ada Example", "Bo Example", "Cy Example"), 1):
        ordered.add(name, number)
    ada, bo, cy = ordered.rows()
    turned = ordered.body([cy, bo, ada])

    def refused() -> None:
        stood = ordered.rows()
        answer = _sent(desk, ordered, turned, 409)
        assert answer["title"] == "Stale version"
        assert ordered.rows() == stood

    # Someone else changed one of the rows, the last of the new order.
    changed = desk.patch(ordered.change(ada), {"row_version": ada["row_version"], "priority": 9})
    refused()
    # Added one.
    turned = ordered.body([cy, bo, changed])
    added = ordered.add("Di Example", 4)
    refused()
    # Removed one, with the added one in the order.
    turned = ordered.body([cy, added, bo, changed])
    desk.delete(ordered.change(bo))
    refused()
    # As the list now is, it is taken.
    assert [one["hid"] for one in _sent(desk, ordered, ordered.body([changed, added, cy]))] == [
        changed["hid"],
        added["hid"],
        cy["hid"],
    ]


def test_what_an_order_must_be(desk: Desk, ordered: Ordered) -> None:
    for number, name in enumerate(("Ada Example", "Bo Example", "Cy Example"), 1):
        ordered.add(name, number)
    ada, bo, cy = stood = ordered.rows()
    # Each row once.
    assert "rows" in errors(_sent(desk, ordered, ordered.body([ada, ada, bo, cy]), 422))
    # The numbers of every row or of none, none lower than the one before.
    assert "rows" in errors(_sent(desk, ordered, ordered.body([ada, bo, cy], [1, 2]), 422))
    assert "rows" in errors(_sent(desk, ordered, ordered.body([ada, bo, cy], [1, 3, 2]), 422))
    for numbers in ([0, 1, 2], [1, 2, 1001]):
        _sent(desk, ordered, ordered.body([ada, bo, cy], numbers), 422)
    _sent(desk, ordered, {**ordered.names, "rows": []}, 422)
    # A row of no list, and one of no version.
    stranger = {"hid": NOBODY, "row_version": 1}
    _sent(desk, ordered, ordered.body([ada, bo, cy, stranger]), 409)
    _sent(desk, ordered, {**ordered.names, "rows": [{"hid": ada["hid"]}]}, 422)
    assert ordered.rows() == stood


def test_an_order_is_the_inventory_roles(
    desk: Desk, ordered: Ordered, viewer: dict[str, str]
) -> None:
    ordered.add("Ada Example", 1)
    ordered.add("Bo Example", 2)
    ada, bo = ordered.rows()
    response = desk.client.post(API + ordered.path, json=ordered.body([bo, ada]), headers=viewer)
    assert response.status_code == 403
    assert desk.client.post(API + ordered.path, json=ordered.body([bo, ada])).status_code == 401


def test_the_order_of_a_role_leaves_the_other_roles_and_sides_alone(desk: Desk) -> None:
    ordered = _circuit(desk, "z", "technical")
    ordered.add("Ada Example", 1)
    ordered.add("Bo Example", 2)
    holder = ordered.path.removesuffix("/order")
    others = [
        desk.post(holder, {"contact_hid": desk.contact(name)["hid"], **names})
        for name, names in (
            ("Cy Example", {"side": "a", "role": "technical"}),
            ("Di Example", {"side": "z", "role": "shipping"}),
            ("Ed Example", {"role": "support_contact"}),
        )
    ]
    ada, bo = ordered.rows()
    # One of another side is not in the list.
    _sent(desk, ordered, ordered.body([bo, ada, others[0]]), 409)
    assert _seen(_sent(desk, ordered, ordered.body([bo, ada]))) == [
        ("Bo Example", 1),
        ("Ada Example", 2),
    ]
    listed = {one["hid"]: one for one in desk.get(holder)["items"]}
    assert [listed[one["hid"]] for one in others] == others


def test_a_place_is_named_once_and_what_it_inherits_is_not_in_its_list(desk: Desk) -> None:
    region = desk.region("Americas")
    site = desk.site("Site-2", region)
    body = {"contact_hid": desk.contact("Ada Example")["hid"], "role": "technical"}
    above = desk.post("/contact-assignments", {**body, "region_hid": region["hid"]})
    rows = [{"hid": above["hid"], "row_version": 1}]
    order = {"role": "technical", "rows": rows}
    path = "/contact-assignments/order"
    assert {"region_hid", "site_hid", "location_hid"} <= set(errors(desk.post(path, order, 422)))
    both = {**order, "region_hid": region["hid"], "site_hid": site["hid"]}
    assert {"region_hid", "site_hid"} <= set(errors(desk.post(path, both, 422)))
    # A place that is not there is refused at its field (P-403).
    for level in ("region", "site", "location"):
        refused = desk.post(path, {**order, f"{level}_hid": NOBODY}, 422)
        assert errors(refused) == {f"{level}_hid": f"no {level} {NOBODY}"}
    desk.post(path, {**order, "site_hid": site["hid"]}, 409)
    desk.post(path, {**order, "region_hid": region["hid"]}, 200)


def test_the_primary_of_an_owner_is_not_in_the_order_of_its_alternates(desk: Desk) -> None:
    ordered = _owner(desk)
    ordered.add("Ada Example", 1)
    ordered.add("Bo Example", 2)
    ada, bo = ordered.rows()
    holder = ordered.path.removesuffix("/order")
    primary = desk.get(holder)["items"][0]
    _sent(desk, ordered, ordered.body([primary, bo, ada]), 409)
    _sent(desk, ordered, ordered.body([bo, ada]))
    assert [one["contact"]["name"] for one in desk.get(holder)["items"]] == [
        "The Primary",
        "Bo Example",
        "Ada Example",
    ]


# --- choices ---------------------------------------------------------------------------


def _values(make: Maker, name: str) -> list[dict[str, Any]]:
    return make.get("/choices", list=name)


def _order(rows: list[dict[str, Any]], name: str = "item_condition") -> dict[str, Any]:
    sent = [{"hid": one["hid"], "row_version": one["row_version"]} for one in rows]
    return {"list": name, "rows": sent}


def test_the_values_of_a_list_are_put_in_order_whole(desk: Desk) -> None:
    stood = _values(desk, "item_condition")
    others = _values(desk, "catalog_type")
    first, second, *rest = stood
    answer = desk.post("/choices/order", _order([second, first, *rest]), 200)
    assert answer == _values(desk, "item_condition")
    assert [one["value"] for one in answer][:2] == [second["value"], first["value"]]
    assert [one["sort"] for one in answer] == [10 * place for place in range(1, len(stood) + 1)]
    changed = [one["hid"] for one in answer if one["row_version"] > 1]
    assert _events(desk, "choice") == len(changed)
    assert _values(desk, "catalog_type") == others
    # Undo gives the numbers that were there.
    numbers = {one["hid"]: one["sort"] for one in stood}
    back = _order(sorted(answer, key=lambda one: [row["hid"] for row in stood].index(one["hid"])))
    for row in back["rows"]:
        row["sort"] = numbers[row["hid"]]
    undone = desk.post("/choices/order", back, 200)
    assert [(one["hid"], one["sort"]) for one in undone] == [
        (one["hid"], one["sort"]) for one in stood
    ]


def test_an_order_of_choices_is_refused_where_the_list_has_changed(desk: Desk) -> None:
    stood = _values(desk, "item_condition")
    turned = _order(stood[::-1])
    added = desk.post("/choices", {"list": "item_condition", "value": "on-loan"})
    assert desk.post("/choices/order", turned, 409)["title"] == "Stale version"
    desk.delete(f"/choices/{added['hid']}")
    desk.patch(f"/choices/{stood[0]['hid']}", {"row_version": 1, "label": "As new"})
    assert desk.post("/choices/order", turned, 409)["title"] == "Stale version"
    assert [one["sort"] for one in _values(desk, "item_condition")] == [
        one["sort"] for one in stood
    ]
    assert "list" in errors(desk.post("/choices/order", _order(stood, "colours"), 422))
    # The values of one list are no others' rows.
    desk.post("/choices/order", _order(stood, "catalog_type"), 409)


def test_an_order_of_choices_is_the_inventory_roles(desk: Desk, viewer: dict[str, str]) -> None:
    stood = _values(desk, "item_condition")
    path, body = f"{API}/choices/order", _order(stood[::-1])
    assert desk.client.post(path, json=body, headers=viewer).status_code == 403
    assert desk.client.post(path, json=body).status_code == 401
    assert _values(desk, "item_condition") == stood


# --- two people at one moment ------------------------------------------------------------


def test_of_two_orders_sent_at_one_moment_one_is_stored_whole(desk: Desk) -> None:
    ordered = _place(desk, "site")
    for number, name in enumerate(("Ada Example", "Bo Example", "Cy Example", "Di Example"), 1):
        ordered.add(name, number)
    for _ in range(5):
        ada, bo, cy, di = ordered.rows()
        orders = [[di, cy, bo, ada], [bo, ada, di, cy]]
        gate = threading.Barrier(2, timeout=30)

        def send(order: list[dict[str, Any]], gate: threading.Barrier = gate) -> Any:
            def call(caller: TestClient) -> Any:
                gate.wait()
                return caller.post(
                    API + ordered.path, json=ordered.body(order), headers=desk.headers
                )

            return call

        assert _together(desk.client, [send(order) for order in orders]) == [200, 409]
        after = ordered.rows()
        # One of the two, whole, and never a part of each.
        assert [one["hid"] for one in after] in [[one["hid"] for one in order] for order in orders]
        assert [one["priority"] for one in after] == [1, 2, 3, 4]


def test_an_order_and_a_removal_at_one_moment_leave_a_whole_list(desk: Desk) -> None:
    ordered = _place(desk, "site")
    for number, name in enumerate(("Ada Example", "Bo Example", "Cy Example"), 1):
        ordered.add(name, number)
    ada, bo, cy = ordered.rows()
    gate = threading.Barrier(2, timeout=30)

    def order(caller: TestClient) -> Any:
        gate.wait()
        body = ordered.body([cy, bo, ada])
        return caller.post(API + ordered.path, json=body, headers=desk.headers)

    def remove(caller: TestClient) -> Any:
        gate.wait()
        return caller.delete(API + ordered.change(bo), headers=desk.headers)

    # Whichever is first: the order is stored before the removal, or is refused after it.
    answers = _together(desk.client, [order, remove])
    assert answers in ([200, 204], [204, 409])
    left = [one["contact"]["name"] for one in ordered.rows()]
    first, last = ("Cy Example", "Ada Example") if 200 in answers else ("Ada Example", "Cy Example")
    assert left == [first, last]


def test_an_order_sent_again_with_its_key_is_answered_as_the_first_was(desk: Desk) -> None:
    stood = _values(desk, "item_condition")
    headers = {**desk.headers, "Idempotency-Key": "order-1"}
    body = _order(stood[::-1])
    first = desk.client.post(f"{API}/choices/order", json=body, headers=headers)
    again = desk.client.post(f"{API}/choices/order", json=body, headers=headers)
    assert (first.status_code, again.status_code) == (200, 200)
    assert again.headers["Idempotency-Replayed"] == "true"
    assert again.json() == first.json()
