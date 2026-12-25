"""A request of the wrong shape is refused in the words of docs/words.md, as a rule
refuses a value, and never in the words of the library that reads it (P-290)."""

from typing import Any

from fastapi.testclient import TestClient

from tests.api.inventory import Maker, errors

SHAPE = "the request has the wrong shape"


def test_a_field_of_the_wrong_shape_is_said_as_a_rule_says_it(make: Maker) -> None:
    vendor = make.vendor()

    def said(**body: Any) -> dict[str, str]:
        problem = make.post("/catalog-entries", {"vendor_hid": vendor["hid"], **body}, 422)
        assert problem["detail"] == SHAPE, problem
        return errors(problem)

    # One fault, one text: missing, empty, null and spaces are all "required".
    assert said() == {"pid": "required"}
    assert said(pid="") == {"pid": "required"}
    assert said(pid=None) == {"pid": "required"}
    assert errors(
        make.post("/catalog-entries", {"vendor_hid": vendor["hid"], "pid": "  "}, 422)
    ) == {"pid": "required"}
    assert said(pid=5) == {"pid": "a text"}
    assert said(pid="SW-1", pid_aliases=["x" * 101]) == {"pid_aliases.0": "at most 100 characters"}
    assert said(pid="SW-1", pid_aliases="SW-2") == {"pid_aliases": "a list"}
    assert said(pid="SW-1", est_value="ten") == {"est_value": "a number"}
    assert said(pid="SW-1", est_value="1.234") == {
        "est_value": "a number with at most two decimal places"
    }
    assert said(pid="SW-1", record_status="gone") == {"record_status": "one of draft, active"}
    assert said(pid="SW-1", colour="#1f6feb") == {"colour": "not a field of this request"}


def test_a_query_of_the_wrong_shape_is_said_the_same_way(make: Maker) -> None:
    problem = make.get("/items", 422, limit="many")
    assert problem["detail"] == SHAPE
    assert errors(problem) == {"query.limit": "a whole number"}


def test_a_number_with_an_underscore_is_refused_by_every_way_in(
    make: Maker, client: TestClient
) -> None:
    """Python reads 1_000 as 1000, and a person does not write a number so (P-407)."""
    vendor = make.vendor()
    body = {"vendor_hid": vendor["hid"], "pid": "SW-1", "est_value": "1_000"}
    assert errors(make.post("/catalog-entries", body, 422)) == {"est_value": "a number"}
    region = make.region("Americas")
    site = {"name": "Site-1", "region_hid": region["hid"], "latitude": "4_1", "longitude": "1"}
    assert errors(make.post("/sites", site, 422)) == {"latitude": "a number"}
    line = {"name": "A", "side": "supply", "category": "staff", "quantity": "1_0"}
    assert errors(make.post("/capacity-lines", line, 422))["quantity"] == "a number"
    known = make.post("/vendors", {"name": "Example Two", "enterprise_number": "1_000"}, 422)
    assert errors(known) == {"enterprise_number": "a whole number"}
    listed = make.get("/items", 422, limit="1_0", offset="1_0")
    assert errors(listed) == {"query.limit": "a whole number", "query.offset": "a whole number"}
    for path, name in (
        ("/reports/coverage", "within_days"),
        ("/reports/renewals", "within_days"),
        ("/reports/end-of-life", "within_days"),
        ("/reports/circuit-costs", "fiscal_year"),
    ):
        problem = make.get(path, 422, **{name: "2_026"})
        assert errors(problem) == {f"query.{name}": "a whole number"}, path

    for short, says in (
        ("quantity:gt:1_000", "a whole number"),
        ("effective.est_value:gt:1_000", "a number with at most 2 decimal places"),
    ):
        assert says in errors(make.get("/items", 422, filter=short))["filter"]

    def tried(body: dict[str, Any], expect: int) -> dict[str, Any]:
        answer = client.post("/api/v1/reports/capacity/try", json=body, headers=make.headers)
        assert answer.status_code == expect, answer.text
        return answer.json()

    units = {"add": [{"name": "Kim", "quantity": "1_0", "units_each": "1"}]}
    assert errors(tried({"default_item_weight": "1_0", "staff": units}, 422)) == {
        "default_item_weight": "a number from 0 to 1000000, with at most two decimal places",
        "staff.add.0.quantity": "a number that is not negative, with at most two decimal places",
    }
    # The rest of what is read as a number is read as before.
    assert (
        tried({"default_item_weight": " +1e1 "}, 200)["parameters"]["default_item_weight"] == "10"
    )
    assert make.post("/catalog-entries", body | {"est_value": " +1e3 "})["est_value"] == "1000.00"
