"""How the catalog says a tool recognizes a model (P-337, P-351): the enterprise number of
a vendor, and the other spellings of a PID and the SNMP identifiers of a model."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker, errors
from tests.api.test_files import Files, changes, counts

# The number kept for examples in documents (RFC 5612).
EXAMPLE = 32473
BENEATH = f"1.3.6.1.4.1.{EXAMPLE}"


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


@pytest.fixture
def maker(make: Maker) -> dict[str, Any]:
    return make.vendor("Example Networks", enterprise_number=EXAMPLE)


# --- the enterprise number of a vendor -------------------------------------------------


def test_a_vendor_has_an_enterprise_number_that_no_other_has(make: Maker) -> None:
    vendor = make.vendor("Example Networks", enterprise_number=EXAMPLE)
    assert vendor["enterprise_number"] == EXAMPLE
    other = make.vendor("Example Optics")
    assert other["enterprise_number"] is None
    make.vendor("Example Cables")  # two vendors may have none
    taken = make.patch(
        f"/vendors/{other['hid']}", {"row_version": 1, "enterprise_number": EXAMPLE}, 409
    )
    assert errors(taken) == {
        "enterprise_number": f"{EXAMPLE} is the number of the vendor Example Networks"
    }
    assert taken["existing"]["hid"] == vendor["hid"]
    for number in (0, -9, 1_000_000_001, "nine", 9.5):
        refused = make.post("/vendors", {"name": "Example", "enterprise_number": number}, 422)
        assert "enterprise_number" in errors(refused), number
    cleared = make.patch(f"/vendors/{vendor['hid']}", {"row_version": 1, "enterprise_number": None})
    assert cleared["enterprise_number"] is None
    (event, _) = make.audit(record_type="vendor", record_hid=vendor["hid"])
    assert event["changes"] == [{"field": "enterprise_number", "old": EXAMPLE, "new": None}]


def test_a_number_is_refused_while_a_model_holds_an_identifier_outside_it(
    make: Maker, maker: dict[str, Any]
) -> None:
    make.entry(maker, "SW-24P")
    make.entry(maker, "SW-48P", sys_object_ids=[f"{BENEATH}.1.48"])
    path = f"/vendors/{maker['hid']}"
    # Text that begins alike is not beneath it: 3247 is another number than 32473.
    for number in (3247, 324, EXAMPLE + 1):
        refused = make.patch(path, {"row_version": 1, "enterprise_number": number}, 422)
        assert "SW-48P" in errors(refused)["enterprise_number"]
        assert f"{BENEATH}.1.48" in errors(refused)["enterprise_number"]
    # With none the identifiers stand, and the number they are beneath is taken again.
    make.patch(path, {"row_version": 1, "enterprise_number": None})
    assert make.patch(path, {"row_version": 2, "enterprise_number": EXAMPLE})


# --- the SNMP identifiers of a model ---------------------------------------------------


def test_an_identifier_is_kept_in_dotted_decimal_and_held_by_one_model(
    make: Maker, maker: dict[str, Any]
) -> None:
    entry = make.entry(maker, "SW-48P", sys_object_ids=[f" .{BENEATH}.1.48 ", f"{BENEATH}.1.48"])
    assert entry["sys_object_ids"] == [f"{BENEATH}.1.48"]
    assert make.entry(maker, "SW-24P")["sys_object_ids"] == []
    for other in (maker, make.vendor("Example Optics")):
        taken = make.post(
            "/catalog-entries",
            {"vendor_hid": other["hid"], "pid": "X", "sys_object_ids": [f"{BENEATH}.1.48"]},
            409,
        )
        assert "Example Networks SW-48P" in errors(taken)["sys_object_ids"]
        assert taken["existing"]["hid"] == entry["hid"]
    path = f"/catalog-entries/{entry['hid']}"
    changed = make.patch(path, {"row_version": 1, "sys_object_ids": [f"{BENEATH}.1.49"]})
    assert changed["sys_object_ids"] == [f"{BENEATH}.1.49"]
    (event, _) = make.audit(record_type="catalog_entry", record_hid=entry["hid"])
    assert event["changes"] == [
        {"field": "sys_object_ids", "old": [f"{BENEATH}.1.48"], "new": [f"{BENEATH}.1.49"]}
    ]
    assert make.patch(path, {"row_version": 2, "sys_object_ids": None})["sys_object_ids"] == []


def test_an_identifier_lies_beneath_the_number_of_its_vendor(
    make: Maker, maker: dict[str, Any]
) -> None:
    base = {"vendor_hid": maker["hid"], "pid": "X"}
    for wrong in (
        "0.0",  # what some agents answer for none
        "1.3.6.1.4.1",
        "1.3.6.1.2.1.1",
        "enterprises.9.1",
        f"{BENEATH}..1",
        f"{BENEATH}.1.",
        f"..{BENEATH}.1",
        f"{BENEATH}.01",
        f"{BENEATH}.4294967296",
        f"{BENEATH}.1 {BENEATH}.2",
        f"{BENEATH}.\N{ARABIC-INDIC DIGIT ONE}",
        # Beneath another vendor's, or the vendor's number itself.
        "1.3.6.1.4.1.99999.1",
        f"{BENEATH}0.1",
        BENEATH,
    ):
        refused = make.post("/catalog-entries", {**base, "sys_object_ids": [wrong]}, 422)
        assert "sys_object_ids" in errors(refused), wrong
    assert make.get("/catalog-entries")["total"] == 0
    # A vendor with no number takes any that lies beneath an enterprise.
    unnumbered = make.vendor("Example Optics")
    entry = make.entry(unnumbered, "OPT-1", sys_object_ids=["1.3.6.1.4.1.99999.1"])
    # A model given another vendor has its identifiers held to that one's number.
    moved = make.patch(
        f"/catalog-entries/{entry['hid']}", {"row_version": 1, "vendor_hid": maker["hid"]}, 422
    )
    assert "Example Networks" in errors(moved)["sys_object_ids"]


# --- the other spellings of a PID ------------------------------------------------------


def test_an_alias_is_one_models_alone_within_its_vendor(make: Maker, maker: dict[str, Any]) -> None:
    entry = make.entry(
        maker, "SW-48P", pid_aliases=[" SW-48P-A ", "sw-48p-a", "sw-48p", "SW-48P-E"]
    )
    assert entry["pid_aliases"] == ["SW-48P-A", "SW-48P-E"]
    other = make.entry(maker, "SW-24P")
    assert other["pid_aliases"] == []
    path = f"/catalog-entries/{other['hid']}"
    label = "Example Networks SW-48P"

    # What another model has, as its PID or as an alias, says which model and the way on.
    # It is said in words: the model's HID is in `existing` alone.
    for field, value, detail, said in (
        (
            "pid_aliases",
            ["SW-24P-A", "sw-48p"],
            "this vendor already has the PID SW-48P",
            "another PID, and retire it",
        ),
        ("pid_aliases", ["sw-48p-e"], f"sw-48p-e is an alias of {label}", "take it off"),
        ("pid", "SW-48p-a", f"SW-48p-a is an alias of {label}", "take it off"),
    ):
        taken = make.patch(path, {"row_version": 1, field: value}, 409)
        assert taken["detail"] == detail
        assert label in errors(taken)[field], value
        assert said in errors(taken)[field], value
        assert taken["existing"]["hid"] == entry["hid"]
    made = make.post("/catalog-entries", {"vendor_hid": maker["hid"], "pid": "SW-48P-A"}, 409)
    assert label in errors(made)["pid"]

    # Another vendor may have the same spelling, until the model is given this vendor.
    optics = make.vendor("Example Optics")
    same = make.entry(optics, "OPT-1", pid_aliases=["SW-48P-A"])
    moved = make.patch(
        f"/catalog-entries/{same['hid']}", {"row_version": 1, "vendor_hid": maker["hid"]}, 409
    )
    assert label in errors(moved)["pid_aliases"]
    refused = make.patch(path, {"row_version": 1, "pid_aliases": ["SW-1; SW-2"]}, 422)
    assert "semicolon" in errors(refused)["pid_aliases"]


def test_a_pid_changed_to_an_alias_of_its_own_is_an_alias_no_more(
    make: Maker, maker: dict[str, Any]
) -> None:
    entry = make.entry(maker, "SW-48P-A", pid_aliases=["SW-48P", "SW-48P-E"])
    changed = make.patch(f"/catalog-entries/{entry['hid']}", {"row_version": 1, "pid": "SW-48P"})
    assert (changed["pid"], changed["pid_aliases"]) == ("SW-48P", ["SW-48P-E"])
    # The PID it had is free: the way out for a stray model that has a spelling.
    assert make.entry(maker, "SW-48P-A")


def test_a_stray_model_gives_its_pid_up_to_be_an_alias(make: Maker, maker: dict[str, Any]) -> None:
    entry, stray = make.entry(maker, "SW-48P"), make.entry(maker, "SW-48P-A")
    path = f"/catalog-entries/{entry['hid']}"
    make.post(f"/catalog-entries/{stray['hid']}/retire", {"row_version": 1}, 200)
    make.patch(path, {"row_version": 1, "pid_aliases": ["SW-48P-A"]}, 409)
    make.patch(f"/catalog-entries/{stray['hid']}", {"row_version": 2, "pid": "SW-48P-A (wrong)"})
    assert make.patch(path, {"row_version": 1, "pid_aliases": ["SW-48P-A"]})


# --- the lists -------------------------------------------------------------------------


def test_the_lists_are_filtered_and_sorted_by_them(make: Maker, maker: dict[str, Any]) -> None:
    make.vendor("Example Optics", enterprise_number=99999)
    make.vendor("Example Cables")
    make.entry(maker, "SW-48P", pid_aliases=["zz-1", "SW-48P-A"], sys_object_ids=[f"{BENEATH}.2"])
    make.entry(maker, "SW-24P", pid_aliases=["AA-1"], sys_object_ids=[f"{BENEATH}.1"])
    make.entry(maker, "SW-8P")

    def found(path: str, name: str, **params: Any) -> list[str]:
        return [row[name] for row in make.get(path, **params)["items"]]

    def pids(**params: Any) -> list[str]:
        return found("/catalog-entries", "pid", **params)

    assert found("/vendors", "name", filter=f"enterprise_number:eq:{EXAMPLE}") == [
        "Example Networks"
    ]
    assert found("/vendors", "name", sort="-enterprise_number") == [
        "Example Optics",
        "Example Networks",
        "Example Cables",
    ]
    assert pids(filter="pid_aliases:eq:sw-48p-a") == ["SW-48P"]
    assert pids(filter="pid_aliases:contains:-1") == ["SW-24P", "SW-48P"]
    assert pids(filter="pid_aliases:empty:true") == ["SW-8P"]
    assert pids(filter="pid_aliases:ne:aa-1") == ["SW-48P", "SW-8P"]
    assert pids(filter=f"sys_object_ids:eq:{BENEATH}.2") == ["SW-48P"]
    assert pids(filter=f"sys_object_ids:prefix:{BENEATH}.") == ["SW-24P", "SW-48P"]
    assert pids(sort="pid_aliases") == ["SW-24P", "SW-48P", "SW-8P"]
    assert pids(sort="-sys_object_ids") == ["SW-48P", "SW-24P", "SW-8P"]
    # A filter on a PID compares the PID.
    assert pids(filter="pid:eq:SW-48P-A") == []


# --- files -----------------------------------------------------------------------------


def test_a_file_names_a_model_by_an_alias_and_makes_none(
    files: Files, make: Maker, maker: dict[str, Any]
) -> None:
    entry = make.entry(maker, "SW-48P", pid_aliases=["SW-48P-A"])
    text = (
        "vendor,pid,serial_number,hostname\n"
        "Example Networks,sw-48p-a,S1,sw-01\n"
        "Example Networks,SW-48P,S2,sw-02\n"
        "Example Networks,SW-48P-A,S3,sw-03\n"
    )
    job = files.load("items", text)
    assert counts(job) == (3, 0, 0, 0)
    assert make.get("/catalog-entries")["total"] == 1
    assert {row["catalog_entry_hid"] for row in make.get("/items")["items"]} == {entry["hid"]}
    # Loaded again, by the spelling or by the PID, each row finds its item.
    assert counts(files.preview("items", text)["job"]) == (0, 0, 3, 0)
    assert counts(files.preview("items", text.replace("-A", ""))["job"]) == (0, 0, 3, 0)


def test_a_catalog_row_found_by_an_alias_does_not_rename_the_model(
    files: Files, make: Maker, maker: dict[str, Any]
) -> None:
    entry = make.entry(maker, "SW-48P", pid_aliases=["SW-48P-A"], sys_object_ids=[f"{BENEATH}.1"])
    preview = files.preview(
        "catalog_entries", "vendor,pid,model_name\nExample Networks,SW-48P-A,48 ports\n"
    )
    assert changes(preview["rows"][0]) == {"model_name": (None, "48 ports")}
    files.apply(preview)
    path = f"/catalog-entries/{entry['hid']}"
    assert make.get(path)["pid"] == "SW-48P"
    # By its HID the row says what the PID is to be.
    renamed = files.preview("catalog_entries", f"hid,pid\n{entry['hid']},SW-48P-A\n")
    assert changes(renamed["rows"][0]) == {
        "pid": ("SW-48P", "SW-48P-A"),
        "pid_aliases": (["SW-48P-A"], []),
    }
    # The mark that clears empties a list.
    cleared = files.load(
        "catalog_entries",
        "vendor,pid,pid_aliases,sys_object_ids\nExample Networks,SW-48P,!clear,!clear\n",
    )
    assert counts(cleared) == (0, 1, 0, 0)
    assert (make.get(path)["pid_aliases"], make.get(path)["sys_object_ids"]) == ([], [])


def test_vendors_and_models_load_with_them_and_load_again(files: Files, make: Maker) -> None:
    loads = {
        "vendors": f"name,enterprise_number\nExample Networks,{EXAMPLE}\nExample Optics,\n",
        "catalog_entries": "vendor,pid,pid_aliases,sys_object_ids\n"
        f"Example Networks,SW-48P,SW-48P-A;SW-48P-E,{BENEATH}.1;.{BENEATH}.2\n"
        "Example Networks,SW-24P,,\n",
    }
    for entity, text in loads.items():
        assert counts(files.load(entity, text)) == (2, 0, 0, 0), entity
    (entry,) = make.get("/catalog-entries", filter="pid:eq:SW-48P")["items"]
    assert entry["pid_aliases"] == ["SW-48P-A", "SW-48P-E"]
    assert entry["sys_object_ids"] == [f"{BENEATH}.1", f"{BENEATH}.2"]
    for entity, text in loads.items():
        assert counts(files.preview(entity, text)["job"]) == (0, 0, 2, 0), entity
        assert counts(files.preview(entity, files.export(entity))["job"]) == (0, 0, 2, 0), entity
    cleared = files.load("vendors", "name,enterprise_number\nExample Networks,!clear\n")
    assert counts(cleared) == (0, 1, 0, 0)


def test_a_successor_named_by_an_alias_is_the_row_that_describes_it(
    files: Files, make: Maker, maker: dict[str, Any]
) -> None:
    """The row that names it comes first, and would otherwise make a model of the alias."""
    job = files.load(
        "catalog_entries",
        "vendor,pid,pid_aliases,successor_pid\n"
        "Example Networks,SW-OLD,,SW-NEW-A\n"
        "Example Networks,SW-NEW,SW-NEW-A,\n",
    )
    assert counts(job) == (2, 0, 0, 0)
    listed = {row["pid"]: row for row in make.get("/catalog-entries")["items"]}
    assert set(listed) == {"SW-OLD", "SW-NEW"}
    assert listed["SW-OLD"]["successor_hid"] == listed["SW-NEW"]["hid"]


def test_a_row_whose_spelling_another_model_has_is_rejected(
    files: Files, make: Maker, maker: dict[str, Any]
) -> None:
    make.entry(maker, "SW-48P")
    preview = files.preview(
        "catalog_entries", "vendor,pid,pid_aliases\nExample Networks,SW-24P,SW-48P\n"
    )
    assert counts(preview["job"]) == (0, 0, 0, 1)
    (reason,) = preview["rows"][0]["reasons"]
    assert reason["field"] == "pid_aliases"
    assert "Example Networks SW-48P" in reason["message"]


def test_a_bulk_edit_gives_a_model_by_an_alias(make: Maker, maker: dict[str, Any]) -> None:
    entry = make.entry(maker, "SW-48P", pid_aliases=["SW-48P-A"])
    item = make.item(hostname="sw-01")
    preview = make.post(
        "/items/bulk-update",
        {"hids": [item["hid"]], "set": {"vendor": "Example Networks", "pid": "SW-48P-A"}},
    )
    make.apply(f"/items/bulk-update/{preview['job']['hid']}/apply")
    assert make.get(f"/items/{item['hid']}")["catalog_entry_hid"] == entry["hid"]
    assert make.get("/catalog-entries")["total"] == 1


# --- purchase lines --------------------------------------------------------------------


def test_a_part_number_finds_a_model_by_an_alias_after_every_pid(
    files: Files, make: Maker, maker: dict[str, Any]
) -> None:
    make.entry(maker, "SW-48P", pid_aliases=["SW-48P-A", "SW-48P-SP="])
    optics = make.vendor("Example Optics")
    make.entry(optics, "SW-48P-A")
    make.entry(optics, "OPT-1", pid_aliases=["OPT-1="])
    make.entry(optics, "OPT-2", pid_aliases=["OPT-X"])
    make.entry(optics, "OPT-X=")
    files.load("purchase_requests", "reference\nRITM0012345\n")
    preview = files.preview(
        "purchase_lines",
        "request,line,vendor,part_number,quantity\n"
        # The exact PID of one vendor, before the alias that another vendor's model has.
        "RITM0012345,1,,SW-48P-A,1\n"
        "RITM0012345,2,Example Networks,sw-48p-a,1\n"
        # A spare's, over PIDs and aliases together; a model that answers twice is one.
        "RITM0012345,3,,SW-48P-SP,1\n"
        "RITM0012345,4,,SW-48P-A=,1\n"
        "RITM0012345,5,,OPT-1=,1\n"
        # An exact alias, before the PID that differs by the `=`.
        "RITM0012345,6,,OPT-X,1\n",
    )
    assert counts(preview["job"]) == (6, 0, 0, 0)
    assert "Example Networks SW-48P" in preview["rows"][3]["notes"][0]
    assert "Example Optics SW-48P-A" in preview["rows"][3]["notes"][0]
    files.apply(preview)
    models = {
        line["line"]: line["catalog"] and (line["catalog"]["vendor"], line["catalog"]["pid"])
        for line in make.get("/purchase-lines")["items"]
    }
    assert models == {
        1: ("Example Optics", "SW-48P-A"),
        2: ("Example Networks", "SW-48P"),
        3: ("Example Networks", "SW-48P"),
        4: None,
        5: ("Example Optics", "OPT-1"),
        6: ("Example Optics", "OPT-2"),
    }


def test_a_purchase_line_is_found_by_another_spelling_of_the_pid_of_its_model(
    make: Maker, maker: dict[str, Any]
) -> None:
    """The name on the box that arrived may be an alias, and is what a person types."""
    switch = make.entry(maker, "SW-48P", pid_aliases=["SW-48P-A", "zz-1"])
    plain = make.entry(maker, "SW-8P")
    lines: list[dict[str, Any]] = [
        {"catalog_entry_hid": switch["hid"], "quantity": 2},
        {"catalog_entry_hid": plain["hid"], "quantity": 1},
        {"part_number": "LICENSE-1", "quantity": 1},
    ]
    make.post("/purchase-requests", {"reference": "RITM0077001", "lines": lines})

    def numbers(**params: Any) -> list[int]:
        return [line["line"] for line in make.get("/purchase-lines", **params)["items"]]

    assert numbers(filter="catalog.pid_aliases:eq:sw-48p-a") == [1]
    assert numbers(filter="catalog.pid_aliases:contains:48P-A") == [1]
    # The PID alone is what `catalog.pid` compares, and a line with no model has no alias.
    assert numbers(filter="catalog.pid:eq:SW-48P-A") == []
    assert numbers(filter="catalog.pid_aliases:empty:true") == [2, 3]
    assert numbers(sort="catalog.pid_aliases")[0] == 1
