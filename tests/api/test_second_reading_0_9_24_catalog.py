"""A second reading of P-365, written from the decision and the documents alone.

A catalog file is applied as it was previewed: in the order of the preview, also where
`skip_rejected` leaves a row out; a row left out as stale says what stands in its way;
a model that names itself as its successor is refused, `a model does not replace
itself`, and makes nothing; and a successor is worked before the model that names it,
whatever name of the vendor each row uses.
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker
from tests.api.test_files import Files

ITSELF = "a model does not replace itself"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def vendor(make: Maker) -> dict[str, Any]:
    return make.vendor("Example Networks", aliases=["ExNet"])


def _models(make: Maker, vendor: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    params: dict[str, Any] = {"limit": 500, "include_drafts": True, "include_archived": True}
    if vendor is not None:
        params["filter"] = f"vendor_hid:eq:{vendor['hid']}"
    return {one["pid"]: one for one in make.get("/catalog-entries", **params)["items"]}


def _reasons(row: dict[str, Any]) -> set[tuple[str, str]]:
    return {(one["field"], one["message"]) for one in row["reasons"]}


# (3) A model that names itself.

SELF_FILES = {
    "by_pid": (
        "vendor,pid,successor_vendor,successor_pid\nExample Networks,SW-3,Example Networks,SW-3\n"
    ),
    "by_its_alias": (
        "vendor,pid,pid_aliases,successor_vendor,successor_pid\n"
        "Example Networks,SW-3,SW-3-A,Example Networks,SW-3-A\n"
    ),
    "by_another_name_of_the_vendor": (
        "vendor,pid,successor_vendor,successor_pid\nExample Networks,SW-3,ExNet,SW-3\n"
    ),
    "by_case": (
        "vendor,pid,successor_vendor,successor_pid\nExample Networks,SW-3,Example Networks,sw-3\n"
    ),
}


@pytest.mark.parametrize("named", list(SELF_FILES))
def test_a_new_model_that_names_itself_is_refused_and_makes_nothing(
    files: Files, make: Maker, vendor: dict[str, Any], named: str
) -> None:
    preview = files.preview("catalog_entries", SELF_FILES[named], mode="upsert")
    (row,) = preview["rows"]
    assert row["outcome"] == "rejected", row
    assert _reasons(row) == {("successor_pid", ITSELF)}, row["reasons"]
    # Applied with the rejected rows left out, it leaves nothing.
    files.apply(preview, skip_rejected=True)
    assert _models(make, vendor) == {}


def test_a_model_that_is_there_and_names_itself_is_refused(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    make.entry(vendor, "SW-3", pid_aliases=["SW-3-A"])
    for successor in ("SW-3", "SW-3-A"):
        text = (
            "vendor,pid,successor_vendor,successor_pid\n"
            f"Example Networks,SW-3,Example Networks,{successor}\n"
        )
        (row,) = files.preview("catalog_entries", text, mode="upsert")["rows"]
        assert row["outcome"] == "rejected", row
        assert ("successor_pid", ITSELF) in _reasons(row), row["reasons"]


def test_the_api_refuses_a_model_that_names_itself(
    client: TestClient, inventory: dict[str, str], make: Maker, vendor: dict[str, Any]
) -> None:
    model = make.entry(vendor, "SW-3")
    response = client.patch(
        f"/api/v1/catalog-entries/{model['hid']}",
        json={"row_version": model["row_version"], "successor_hid": model["hid"]},
        headers=inventory,
    )
    assert response.status_code == 422, response.text
    said = {one["field"]: one["message"] for one in response.json()["errors"]}
    assert said.get("successor_hid") == ITSELF, said


def test_a_successor_that_another_model_spells_is_that_model(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    """Where another model has the spelling, the successor is that model: the row is no
    model naming itself."""
    other = make.entry(vendor, "SW-5")
    text = (
        "vendor,pid,successor_vendor,successor_pid\nExample Networks,SW-4,Example Networks,SW-5\n"
    )
    files.load("catalog_entries", text, mode="upsert")
    assert _models(make, vendor)["SW-4"]["successor_hid"] == other["hid"]


# (4) A successor is worked before the model that names it.

ORDER_FILES = {
    "same_name": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "Example Networks,OLD-1,Example Networks,NEW-1,Old one,reviewed\n"
        "Example Networks,NEW-1,,,New one,reviewed\n"
    ),
    "alias_then_name": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "ExNet,OLD-1,Example Networks,NEW-1,Old one,reviewed\n"
        "Example Networks,NEW-1,,,New one,reviewed\n"
    ),
    "name_then_alias": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "Example Networks,OLD-1,Example Networks,NEW-1,Old one,reviewed\n"
        "ExNet,NEW-1,,,New one,reviewed\n"
    ),
    "successor_by_alias_of_vendor": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "Example Networks,OLD-1,ExNet,NEW-1,Old one,reviewed\n"
        "Example Networks,NEW-1,,,New one,reviewed\n"
    ),
    "case_of_the_vendor": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "Example Networks,OLD-1,example networks,NEW-1,Old one,reviewed\n"
        "EXAMPLE NETWORKS,NEW-1,,,New one,reviewed\n"
    ),
    "successor_by_its_alias": (
        "vendor,pid,pid_aliases,successor_vendor,successor_pid,model_name,review_status\n"
        "Example Networks,OLD-1,,Example Networks,NEW-1-A,Old one,reviewed\n"
        "ExNet,NEW-1,NEW-1-A,,,New one,reviewed\n"
    ),
    "case_of_the_pid": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "ExNet,OLD-1,ExNet,new-1,Old one,reviewed\n"
        "Example Networks,NEW-1,,,New one,reviewed\n"
    ),
    "vendor_by_hid_and_blank_successor_vendor": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "{vendor},OLD-1,,NEW-1,Old one,reviewed\n"
        "ExNet,NEW-1,,,New one,reviewed\n"
    ),
    "successor_vendor_left_blank": (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "ExNet,OLD-1,,NEW-1,Old one,reviewed\n"
        "Example Networks,NEW-1,,,New one,reviewed\n"
    ),
}


@pytest.mark.parametrize("named", list(ORDER_FILES))
def test_a_successor_is_made_by_its_own_row_whatever_name_of_the_vendor(
    files: Files, make: Maker, vendor: dict[str, Any], named: str
) -> None:
    text = ORDER_FILES[named].replace("{vendor}", vendor["hid"])
    preview = files.preview("catalog_entries", text, mode="upsert")
    assert [row["outcome"] for row in preview["rows"]] == ["create", "create"], preview["rows"]
    job = files.apply(preview)
    assert (job["applied"], job["stale"], job["rejected"]) == (2, 0, 0), job
    models = _models(make, vendor)
    assert sorted(models) == ["NEW-1", "OLD-1"], models
    new = models["NEW-1"]
    assert (new["model_name"], new["review_status"]) == ("New one", "reviewed"), new
    assert models["OLD-1"]["successor_hid"] == new["hid"]


def test_a_vendor_the_file_makes_is_found_by_the_name_the_file_gives_it(
    files: Files, make: Maker
) -> None:
    text = (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        "Northwind Gear,OLD-2,Northwind Gear,NEW-2,Old two,reviewed\n"
        "Northwind Gear,NEW-2,,,New two,reviewed\n"
    )
    preview = files.preview("catalog_entries", text, mode="upsert")
    job = files.apply(preview)
    assert (job["applied"], job["stale"], job["rejected"]) == (2, 0, 0), job
    models = _models(make)
    assert models["NEW-2"]["model_name"] == "New two"
    assert models["NEW-2"]["review_status"] == "reviewed"
    assert models["OLD-2"]["successor_hid"] == models["NEW-2"]["hid"]


def test_a_successor_named_by_the_hid_of_its_vendor_is_worked_first(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    text = (
        "vendor,pid,successor_vendor,successor_pid,model_name,review_status\n"
        f"Example Networks,OLD-1,{vendor['hid']},NEW-1,Old one,reviewed\n"
        "Example Networks,NEW-1,,,New one,reviewed\n"
    )
    job = files.apply(files.preview("catalog_entries", text, mode="upsert"))
    assert (job["applied"], job["stale"], job["rejected"]) == (2, 0, 0), job
    models = _models(make, vendor)
    assert models["NEW-1"]["model_name"] == "New one"
    assert models["OLD-1"]["successor_hid"] == models["NEW-1"]["hid"]


# (1) The order of the apply is the order of the preview.


@pytest.mark.parametrize(
    "bad",
    [
        "Example Networks,BAD-1,,,Bad one,nonsense",  # a value no list has
        "Example Networks,BAD-1,,,Bad one,reviewed,2027-13-45",  # one that cannot be read
    ],
    ids=["rejected", "unreadable"],
)
def test_skip_rejected_applies_in_the_order_of_the_preview(
    files: Files, make: Maker, vendor: dict[str, Any], bad: str
) -> None:
    header = "vendor,pid,successor_vendor,successor_pid,model_name,review_status,end_of_sale"
    lines = [
        header,
        "Example Networks,OLD-1,Example Networks,NEW-1,Old one,reviewed,",
        bad if bad.count(",") == 6 else bad + ",",
        "Example Networks,MID-1,Example Networks,NEW-2,Mid one,reviewed,",
        "Example Networks,NEW-1,,,New one,reviewed,",
        "Example Networks,NEW-2,Example Networks,NEW-1,New two,reviewed,",
    ]
    preview = files.preview("catalog_entries", "\n".join(lines) + "\n", mode="upsert")
    outcomes = [row["outcome"] for row in preview["rows"]]
    assert outcomes.count("rejected") == 1, preview["rows"]
    job = files.apply(preview, skip_rejected=True)
    assert (job["applied"], job["stale"]) == (4, 0), job
    models = _models(make, vendor)
    assert sorted(models) == ["MID-1", "NEW-1", "NEW-2", "OLD-1"], models
    assert models["NEW-1"]["model_name"] == "New one"
    assert models["NEW-2"]["model_name"] == "New two"
    assert models["OLD-1"]["successor_hid"] == models["NEW-1"]["hid"]
    assert models["MID-1"]["successor_hid"] == models["NEW-2"]["hid"]
    assert models["NEW-2"]["successor_hid"] == models["NEW-1"]["hid"]


def test_an_update_file_applies_in_the_order_of_the_preview_past_an_unmatched_row(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    for pid in ("OLD-1", "NEW-1"):
        make.entry(vendor, pid)
    text = (
        "vendor,pid,successor_vendor,successor_pid,model_name\n"
        "Example Networks,OLD-1,Example Networks,NEW-1,Old one\n"
        "Example Networks,GONE-1,,,Not here\n"
        "Example Networks,NEW-1,,,New one\n"
    )
    preview = files.preview("catalog_entries", text, mode="update")
    assert [row["outcome"] for row in preview["rows"]] == ["update", "unmatched", "update"]
    job = files.apply(preview)
    assert (job["applied"], job["stale"], job["rejected"]) == (2, 0, 0), job


# (2) What stands in the way of a row left out as stale.


@pytest.mark.xfail(
    reason="tester-stale-reason-not-named: a row previewed as a create whose own key finds a "
    "record now is left out as stale with the words 'would no longer do what was previewed', "
    "which name nothing of what stands in its way",
    strict=True,
)
def test_a_spelling_given_since_the_preview_is_named_as_what_stands_in_the_way(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    model = make.entry(vendor, "SW-1")
    preview = files.preview(
        "catalog_entries", "vendor,pid,model_name\nExample Networks,SW-1-A,A new one\n"
    )
    assert preview["rows"][0]["outcome"] == "create"
    make.patch(
        f"/catalog-entries/{model['hid']}",
        {"row_version": model["row_version"], "pid_aliases": ["SW-1-A"]},
    )
    job = files.apply(preview)
    assert job["stale"] == 1, job
    (row,) = make.get(f"/imports/{job['hid']}/rows")["items"]
    assert row["applied_outcome"] == "stale", row
    messages = [one["message"] for one in row["applied_reasons"]]
    assert messages == ["SW-1-A is an alias of Example Networks SW-1: preview it again"], messages


@pytest.mark.xfail(
    reason="tester-stale-reason-not-named: a row previewed as a create whose own key finds a "
    "record now is left out as stale with the words 'would no longer do what was previewed', "
    "which name nothing of what stands in its way",
    strict=True,
)
def test_a_model_made_since_the_preview_is_named_as_what_stands_in_the_way(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    preview = files.preview(
        "catalog_entries", "vendor,pid,model_name\nExample Networks,SW-9,A new one\n"
    )
    make.entry(vendor, "SW-9")
    job = files.apply(preview)
    assert job["stale"] == 1, job
    (row,) = make.get(f"/imports/{job['hid']}/rows")["items"]
    (message,) = [one["message"] for one in row["applied_reasons"]]
    assert "SW-9" in message, message
    assert message.endswith(": preview it again"), message


def test_an_item_made_since_the_preview_is_named_as_what_stands_in_the_way(
    files: Files, make: Maker, vendor: dict[str, Any]
) -> None:
    """This holds for every kind of file: an item whose serial number is taken since."""
    entry = make.entry(vendor, "SW-48")
    preview = files.preview(
        "items",
        "vendor,pid,serial_number,asset_tag,hostname\nExample Networks,SW-48,SN-1,AT-9,site2-a\n",
    )
    make.item(catalog_entry_hid=entry["hid"], serial_number="SN-2", asset_tag="AT-9")
    job = files.apply(preview)
    assert job["stale"] == 1, job
    (row,) = make.get(f"/imports/{job['hid']}/rows")["items"]
    (message,) = [one["message"] for one in row["applied_reasons"]]
    assert "AT-9" in message, message
    assert message.endswith(": preview it again"), message


@pytest.mark.parametrize(
    "text",
    [
        "vendor,pid,successor_vendor,successor_pid\nNorthwind Gear,SW-3,Northwind Gear,SW-3\n",
        "vendor,pid,successor_vendor,successor_pid\nNorthwind Gear,SW-3,,SW-3\n",
        (
            "vendor,pid,pid_aliases,successor_vendor,successor_pid\n"
            "Northwind Gear,SW-3,SW-3-A,,SW-3-A\n"
        ),
    ],
    ids=["named", "blank", "by_its_alias"],
)
def test_a_new_model_of_a_new_vendor_that_names_itself_is_refused(
    files: Files, make: Maker, text: str
) -> None:
    """The vendor is one the file makes: the model is still the one the row makes."""
    preview = files.preview("catalog_entries", text, mode="upsert")
    (row,) = preview["rows"]
    assert row["outcome"] == "rejected", row
    assert _reasons(row) == {("successor_pid", ITSELF)}, row["reasons"]
    files.apply(preview, skip_rejected=True)
    assert [one for one in _models(make) if one.startswith("SW-3")] == []
