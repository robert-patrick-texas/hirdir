"""A request of the wrong shape is refused in the words of docs/words.md, as a rule
refuses a value, and never in the words of the library that reads it (P-290)."""

from typing import Any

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
