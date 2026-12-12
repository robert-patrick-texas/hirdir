"""The hardware a tool sees of an item, kept beside what the record says (P-336, P-350).

What is seen changes nothing of the record and adds nothing to the catalog. Where it is
not what the record says, the item is marked, for a person to look at.
"""

import itertools
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from hirdir import clock, ids
from hirdir.db.models import Item, ItemReplacement
from hirdir.domain import observed
from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files, changes, counts, table

SEEN = "2026-11-02T15:00:00Z"
LATER = "2026-11-03T15:00:00Z"
OURS = ("observed_vendor", "observed_pid", "observed_serial_number", "hardware_observed_at")


class Lab:
    """Two vendors, the first with two models, and a switch of the first model. The
    model is called `C9300-48P-A` too, and the vendor has the number 9."""

    def __init__(self, make: Maker) -> None:
        self.make = make
        # With names of letters that lower case leaves as they are, and that are compared
        # as others.
        cisco = make.vendor(
            "Cisco", aliases=["Cisco Systems", "Groß GmbH", "ΟΔΌΣ"], enterprise_number=9
        )
        self.other_vendor = make.vendor("Juniper")
        self.model = make.entry(cisco, "C9300-48P", pid_aliases=["C9300-48P-A", "MAß-1"])
        self.small = make.entry(cisco, "C9300-24P")
        self.switch = self.item("FOC0000X001", name="site2-sw-01")

    def item(self, serial: str | None = None, **more: Any) -> dict[str, Any]:
        more.setdefault("catalog_entry_hid", self.model["hid"])
        return self.make.item(serial_number=serial, **more)

    def get(self, item: dict[str, Any]) -> dict[str, Any]:
        return self.make.get(f"/items/{item['hid']}")

    def patch(self, item: dict[str, Any], expect: int = 200, **fields: Any) -> dict[str, Any]:
        body = {"row_version": self.get(item)["row_version"], **fields}
        return self.make.patch(f"/items/{item['hid']}", body, expect)

    def listed(self, condition: str, **more: Any) -> set[str]:
        page = self.make.get("/items", filter=condition, limit=1000, **more)
        return {row["hid"] for row in page["items"]}


@pytest.fixture
def lab(make: Maker) -> Lab:
    return Lab(make)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _seen(item: dict[str, Any]) -> tuple[Any, ...]:
    return tuple(item[name] for name in OURS)


# --- what is seen, by hand ---------------------------------------------------------------


def test_what_is_seen_is_kept_beside_the_record_and_changes_nothing_of_it(lab: Lab) -> None:
    before = lab.get(lab.switch)
    assert (_seen(before), before["hardware_differs"], before["observed_model"]) == (
        (None, None, None, None),
        None,
        None,
    )

    after = lab.patch(
        lab.switch,
        observed_vendor="Juniper",
        observed_pid="EX4300-48P",
        observed_serial_number="PD0000X900",
        hardware_observed_at=SEEN,
    )

    assert _seen(after) == ("Juniper", "EX4300-48P", "PD0000X900", SEEN)
    assert after["hardware_differs"] is True
    assert after["review"] == [{"reason": "hardware_differs", "about": None}]
    # A model the catalog has not got is kept as it was seen, and not added.
    assert after["observed_model"] is None
    assert lab.make.get("/catalog-entries")["total"] == 2
    assert lab.make.get("/vendors")["total"] == 2
    ours = {*OURS, "hardware_differs", "review", "row_version", "updated_at"}
    assert {name: value for name, value in after.items() if name not in ours} == {
        name: value for name, value in before.items() if name not in ours
    }
    (event,) = lab.make.audit(record_hid=after["hid"], action="update")
    assert {one["field"] for one in event["changes"]} == set(OURS)


def test_the_three_are_given_together_and_cleared_with_the_moment(lab: Lab) -> None:
    whole: dict[str, Any] = {
        "observed_vendor": "Cisco",
        "observed_pid": "C9300-48P",
        "observed_serial_number": "FOC0000X001",
    }
    now = lab.patch(lab.switch, **whole)
    assert now["hardware_observed_at"] is not None
    assert now["hardware_differs"] is False
    assert now["review"] == []

    # One given alone clears the other two.
    alone = lab.patch(lab.switch, observed_pid="C9300-24P", hardware_observed_at=SEEN)
    assert _seen(alone) == (None, "C9300-24P", None, SEEN)
    # The moment by itself moves, and is not cleared by itself.
    assert _seen(lab.patch(lab.switch, hardware_observed_at=LATER))[3] == LATER
    refused = lab.patch(lab.switch, 422, hardware_observed_at=None)
    assert "hardware_observed_at" in errors(refused)
    # A person who states it again has looked again.
    assert lab.patch(lab.switch, observed_pid="C9300-24P")["hardware_observed_at"] > LATER

    # All three cleared clear the moment, whether the others are named or not.
    gone = lab.patch(lab.switch, observed_pid=None)
    assert (_seen(gone), gone["hardware_differs"]) == ((None, None, None, None), None)
    refused = lab.patch(lab.switch, 422, hardware_observed_at=SEEN)
    assert "hardware_observed_at" in errors(refused)
    refused = lab.patch(lab.switch, 422, observed_pid="X", hardware_observed_at="2099-01-01T00:00Z")
    assert "hardware_observed_at" in errors(refused)


def test_an_item_is_made_with_what_is_seen_of_it(lab: Lab) -> None:
    made = lab.item("FOC0000X002", observed_serial_number="FOC0000X003", hardware_observed_at=SEEN)
    assert _seen(made) == (None, None, "FOC0000X003", SEEN)
    assert made["hardware_differs"] is True


def test_what_is_seen_finds_no_item_and_makes_none_unique(lab: Lab, files: Files) -> None:
    lab.patch(lab.switch, observed_pid="C9300-48P", observed_serial_number="FOC0000X900")
    # The number that was seen is free: another item has it as its own.
    other = lab.item("FOC0000X900")
    row = files.preview("items", "vendor,pid,serial_number,comments\nCisco,C9300-48P,FOC0000X900,x")
    assert [one["record_hid"] for one in row["rows"]] == [other["hid"]]


# --- what differs --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("seen", "differs"),
    [
        ({"observed_serial_number": " foc0000x001 "}, False),
        ({"observed_serial_number": "FOC0000X002"}, True),
        ({"observed_pid": "c9300-48p"}, False),
        ({"observed_pid": "C9300-48P-a"}, False),
        ({"observed_pid": "C9300-24P"}, True),
        ({"observed_pid": "C9300-48P", "observed_vendor": "cisco"}, False),
        ({"observed_pid": "C9300-48P-A", "observed_vendor": "Cisco systems"}, False),
        ({"observed_pid": "C9300-48P", "observed_vendor": "9"}, False),
        ({"observed_pid": "C9300-48P", "observed_vendor": "Juniper"}, True),
        ({"observed_pid": "Mass-1", "observed_vendor": "GROß GmbH"}, False),
        ({"observed_pid": "C9300-48P", "observed_vendor": "οδός"}, False),
        # A vendor alone names no model.
        ({"observed_vendor": "Juniper"}, False),
        ({"observed_pid": "C9300-48P", "observed_serial_number": "FOC0000X002"}, True),
    ],
)
def test_what_is_seen_differs_by_its_serial_number_or_its_model(
    lab: Lab, seen: dict[str, Any], differs: bool
) -> None:
    assert lab.patch(lab.switch, **seen)["hardware_differs"] is differs


def test_a_blank_on_the_record_is_no_difference(lab: Lab) -> None:
    bare = lab.make.item(name="site2-sw-02")
    seen = lab.patch(
        bare,
        observed_vendor="Cisco",
        observed_pid="C9300-48P",
        observed_serial_number="FOC0000X002",
    )
    assert seen["hardware_differs"] is False


def test_the_model_that_was_seen_is_named_where_the_catalog_has_it(lab: Lab) -> None:
    def named(**seen: Any) -> str | None:
        found = lab.patch(lab.switch, **seen)["observed_model"]
        return found["hid"] if found else None

    assert named(observed_pid="C9300-48P-A") == lab.model["hid"]
    assert named(observed_pid="C9300-24P", observed_vendor="Cisco Systems") == lab.small["hid"]
    assert named(observed_pid="C9300-24P", observed_vendor="9") == lab.small["hid"]
    assert named(observed_pid="C9300-24P", observed_vendor="Juniper") is None
    assert named(observed_pid="C9300-24P", observed_vendor="Nobody Known") is None
    assert named(observed_serial_number="FOC0000X001") is None
    # Two vendors have a model of this PID: which of them was seen is not known.
    lab.make.entry(lab.other_vendor, "C9300-24P")
    assert named(observed_pid="C9300-24P") is None
    # But the item's own model is the one that was seen, whoever else has the PID.
    lab.make.entry(lab.other_vendor, "C9300-48P")
    assert named(observed_pid="C9300-48P") == lab.model["hid"]
    shown = lab.get(lab.switch)
    assert shown["observed_model"] == shown["catalog"]


def test_the_mark_goes_once_the_record_is_put_right(lab: Lab) -> None:
    lab.patch(lab.switch, observed_pid="C9300-24P", observed_serial_number="FOC0000X009")
    assert lab.patch(lab.switch, serial_number="FOC0000X009")["hardware_differs"] is True
    right = lab.patch(lab.switch, catalog_entry_hid=lab.small["hid"])
    assert (right["hardware_differs"], right["review"]) == (False, [])


def test_the_mark_goes_once_the_replacement_is_recorded(
    client: TestClient, lab: Lab, admin: dict[str, str]
) -> None:
    def replaced(old: dict[str, Any], new: dict[str, Any], day: str) -> dict[str, Any]:
        body = {
            "row_version": lab.get(old)["row_version"],
            "reason": "RMA",
            "new_item_hid": new["hid"],
            "replaced_on": day,
        }
        return lab.make.post(f"/items/{old['hid']}/replace", body)

    def marked(item: dict[str, Any]) -> bool:
        shown = lab.get(item)
        found = item["hid"] in lab.listed("hardware_differs:eq:true")
        assert shown["hardware_differs"] is found
        assert (shown["review"] != []) is found
        return found

    seen: dict[str, Any] = {
        "observed_vendor": "Cisco",
        "observed_pid": "C9300-48P-A",
        "observed_serial_number": "foc0000x900",
        "hardware_observed_at": SEEN,
    }
    lab.patch(lab.switch, **seen)
    # Another item that took its place is not the one that was seen, nor is an item of
    # that serial number and another model.
    replaced(lab.switch, lab.item("FOC0000X800"), "2026-11-01")
    replaced(lab.switch, lab.item("FOC0000X900", catalog_entry_hid=lab.small["hid"]), "2026-11-02")
    assert marked(lab.switch)

    before = lab.get(lab.switch)
    last = replaced(lab.switch, lab.item("FOC0000X900"), "2026-11-03")
    assert not marked(lab.switch)
    # What was seen stays: the mark is worked out when the record is read.
    after = lab.get(lab.switch)
    assert _seen(after) == _seen(before) == tuple(seen.values())
    # A replacement removed as a mistake puts nothing right.
    response = client.post(
        f"{API}/item-replacements/{last['hid']}/remove", json={"reason": "a mistake"}, headers=admin
    )
    assert response.status_code in (200, 204), response.text
    assert marked(lab.switch)

    # A model that is not known of the item that came is no difference either.
    bare = lab.make.item(name="site2-sw-09", serial_number="FOC0000X900")
    replaced(lab.switch, bare, "2026-11-04")
    assert not marked(lab.switch)
    # What is seen there afterwards is another thing again.
    lab.patch(lab.switch, observed_serial_number="FOC0000X901")
    assert marked(lab.switch)
    # With no serial number seen, nothing says that it is the item that came.
    lab.patch(lab.switch, observed_pid="C9300-24P")
    assert marked(lab.switch)


def test_the_replacements_of_a_page_are_read_in_one_statement(lab: Lab, db: Session) -> None:
    olds = [lab.item(f"FOC0000X1{number:02d}") for number in range(6)]
    for number, old in enumerate(olds):
        lab.patch(old, observed_serial_number=f"FOC0000X2{number:02d}")
        new = lab.item(f"FOC0000X2{number:02d}")
        body = {"row_version": lab.get(old)["row_version"], "reason": "RMA"}
        lab.make.post(f"/items/{old['hid']}/replace", {**body, "new_item_hid": new["hid"]})
    items = list(db.scalars(select(Item).where(Item.hid.in_([old["hid"] for old in olds]))))
    sent: list[str] = []
    engine = db.get_bind()

    def saw(_conn: object, _cursor: object, statement: str, *_more: object) -> None:
        sent.append(statement)

    event.listen(engine, "before_cursor_execute", saw)
    try:
        assert set(observed.differs(db, items).values()) == {False}
    finally:
        event.remove(engine, "before_cursor_execute", saw)
    assert len([one for one in sent if "item_replacements" in one]) == 1
    # The models of the page, and what replaced its items, with their models.
    assert len(sent) == 2


def test_an_item_that_is_out_of_hands_has_no_mark(lab: Lab) -> None:
    gone, released = lab.item("FOC0000X011"), lab.item("FOC0000X012", lifecycle_state="Prod")
    power = lab.item("FOC0000X013", parent_item_hid=released["hid"])
    for one in (gone, released, power):
        assert lab.patch(one, observed_serial_number="FOC0000X099")["review"]
    everywhere = {"include_archived": "true"}
    assert len(lab.listed("hardware_differs:eq:true", **everywhere)) == 3

    lab.make.post(f"/items/{gone['hid']}/retire", {"row_version": 2}, 200)
    lab.make.move(lab.make.move(lab.get(released), "Pending-Removal"), "Released")

    for one in (gone, released, power):
        shown = lab.get(one)
        # What was seen is kept: it is the mark that goes.
        assert shown["observed_serial_number"] == "FOC0000X099"
        assert (shown["hardware_differs"], shown["review"]) == (None, [])
    assert lab.listed("hardware_differs:empty:false", **everywhere) == set()
    assert lab.listed("review:eq:hardware_differs", **everywhere) == set()


def test_a_virtual_context_is_seen_with_the_hardware_of_its_host_and_has_no_mark(lab: Lab) -> None:
    model = lab.make.entry(lab.other_vendor, "VDC", kind="virtual_context")
    context = lab.make.item(name="site2-vdc-01", catalog_entry_hid=model["hid"])
    seen = lab.patch(context, observed_pid="C9300-48P", observed_serial_number="FOC0000X001")
    assert seen["hardware_differs"] is None
    assert "hardware_differs" not in [one["reason"] for one in seen["review"]]
    assert lab.listed("hardware_differs:empty:false") == set()


def test_the_filter_finds_what_the_record_says_of_every_combination(lab: Lab, db: Session) -> None:
    """The rule is written twice: for a record that is read, and in SQL for the list."""
    vendors = (
        *(None, "Cisco", "cisco systems", "9", "09", "Juniper", "Nobody Known"),
        *("Groß GmbH", "GROSS GMBH", "οδός", "ΟΔΌΣ"),
    )
    pids = (None, "C9300-48P", "c9300-48p-a", "C9300-24P", "EX4300-48P", "Maß-1", "MASS-1")
    serials = (None, "its own", "another")
    models = (None, lab.model["hid"], lab.small["hid"])
    today, replaced = clock.today(), set()
    for number, (vendor, pid, serial, model) in enumerate(
        itertools.product(vendors, pids, serials, models)
    ):
        # Put where it is kept, as it is written there: a request each says nothing more.
        own = None if number % 2 else f"ser-{number}"
        seen = {"its own": f"ser-{number}", "another": f"other-{number}"}.get(serial or "")
        old = Item(
            hid=ids.new_hid(),
            name=f"site2-sw-{number:03d}",
            catalog_entry_hid=model,
            serial_number=own,
            serial_key=own,
            observed_vendor=vendor,
            observed_pid=pid,
            observed_pid_key=pid.casefold() if pid else None,
            observed_serial_number=seen,
            observed_serial_key=seen,
            hardware_observed_at=clock.now() if vendor or pid or serial else None,
            record_status="retired" if number % 19 == 0 else "active",
            lifecycle_state={3: "Released", 7: "Archived", 11: "Prod"}.get(number % 13),
        )
        db.add(old)
        if serial == "another":
            # Each was replaced: by the item that was seen, of each of the models or of
            # none, or every fourth by one of another serial number.
            came = f"more-{number}" if number % 4 == 0 else seen
            new = Item(
                hid=ids.new_hid(),
                name=f"site2-new-{number:03d}",
                catalog_entry_hid=models[number // 27 % 3],
                serial_number=came,
                serial_key=came,
            )
            db.add(new)
            db.flush()
            db.add(
                ItemReplacement(
                    old_item_hid=old.hid, new_item_hid=new.hid, reason="RMA", replaced_on=today
                )
            )
            if own is not None:
                # Its own serial number is another, so that only a replacement puts it right.
                replaced.add(old.hid)
    db.commit()
    shown = lab.make.get("/items", limit=1000, include_archived="true")["items"]
    cases = len(vendors) * len(pids) * len(serials) * len(models)
    assert len(shown) == 1 + cases + cases // len(serials)
    marks = {row["hid"]: row["hardware_differs"] for row in shown}
    assert {True, False, None} == set(marks.values())
    # Some of those are put right by the item that came, and some are not.
    assert {True, False, None} == {marks[hid] for hid in replaced}
    for value, condition in (
        (True, "hardware_differs:eq:true"),
        (False, "hardware_differs:eq:false"),
        (None, "hardware_differs:empty:true"),
    ):
        assert lab.listed(condition, include_archived="true") == {
            hid for hid, mark in marks.items() if mark is value
        }
    assert lab.listed("review:eq:hardware_differs", include_archived="true") == {
        row["hid"]
        for row in shown
        if "hardware_differs" in [one["reason"] for one in row["review"]]
    }
    assert {hid for hid, mark in marks.items() if mark} == lab.listed("review:empty:false")


def test_the_list_finds_and_sorts_by_what_was_seen(lab: Lab) -> None:
    other = lab.item("FOC0000X002", name="site2-sw-02")
    lab.patch(
        lab.switch,
        observed_vendor="Cisco",
        observed_pid="C9300-48P",
        observed_serial_number="FOC0000X001",
        hardware_observed_at=SEEN,
    )
    lab.patch(other, observed_serial_number="FOC0000X900", hardware_observed_at=LATER)
    assert lab.listed("observed_vendor:eq:cisco") == {lab.switch["hid"]}
    assert lab.listed("observed_pid:contains:9300") == {lab.switch["hid"]}
    assert lab.listed("observed_serial_number:eq:foc0000x900") == {other["hid"]}
    assert lab.listed(f"hardware_observed_at:gt:{SEEN}") == {other["hid"]}

    def by(name: str) -> list[str]:
        return [row["name"] for row in lab.make.get("/items", sort=name)["items"]]

    assert by("-hardware_observed_at") == ["site2-sw-02", "site2-sw-01"]
    assert by("observed_serial_number") == ["site2-sw-01", "site2-sw-02"]
    assert by("-hardware_differs") == ["site2-sw-02", "site2-sw-01"]


# --- in a file ------------------------------------------------------------------------------


def test_a_file_gives_what_is_seen_and_the_same_file_again_changes_nothing(
    lab: Lab, files: Files
) -> None:
    text = (
        "name,observed_vendor,observed_pid,observed_serial_number\n"
        "site2-sw-01,Cisco,C9300-24P,FOC0000X009\n"
    )
    preview = files.preview("items", text)
    (row,) = preview["rows"]
    # The moment is the clock's, so what the row does is said without it.
    assert changes(row) == {
        "observed_vendor": (None, "Cisco"),
        "observed_pid": (None, "C9300-24P"),
        "observed_serial_number": (None, "FOC0000X009"),
    }
    files.apply(preview)
    shown = lab.get(lab.switch)
    assert shown["hardware_observed_at"] is not None
    assert (shown["hardware_differs"], shown["catalog"]["pid"]) == (True, "C9300-48P")
    assert shown["observed_model"]["hid"] == lab.small["hid"]
    assert counts(files.preview("items", text)["job"]) == (0, 0, 1, 0)

    # A row that gives one alone clears the other two, and says so.
    alone = files.preview("items", "name,observed_pid\nsite2-sw-01,C9300-48P\n")
    assert changes(alone["rows"][0]) == {
        "observed_vendor": ("Cisco", None),
        "observed_pid": ("C9300-24P", "C9300-48P"),
        "observed_serial_number": ("FOC0000X009", None),
    }
    # A model the catalog has not got is no model for the file to make.
    unknown = files.load("items", "name,observed_vendor,observed_pid\nsite2-sw-01,Nobody,NEW-1\n")
    assert counts(unknown) == (0, 1, 0, 0)
    assert lab.make.get("/catalog-entries")["total"] == 2
    assert lab.make.get("/vendors")["total"] == 2


def test_an_export_holds_what_is_seen_and_loads_back(lab: Lab, files: Files) -> None:
    lab.patch(lab.switch, observed_serial_number="FOC0000X009", hardware_observed_at=SEEN)
    text = files.export("items")
    (row,) = table(text)
    assert [row[name] for name in OURS] == ["", "", "FOC0000X009", SEEN]
    assert counts(files.preview("items", text)["job"]) == (0, 0, 1, 0)


def test_what_is_seen_is_not_set_on_many_items_at_once(lab: Lab) -> None:
    other = lab.item("FOC0000X002")
    hids = [lab.switch["hid"], other["hid"]]
    for name, value in zip(OURS, ("Cisco", "C9300-48P", "FOC0000X001", SEEN), strict=True):
        refused = lab.make.post("/items/bulk-update", {"hids": hids, "set": {name: value}}, 422)
        assert set(errors(refused)) == {f"set.{name}"}
