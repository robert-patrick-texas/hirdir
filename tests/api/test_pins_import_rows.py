"""What an import does with a row of items or of device groups (P-373 (6)).

Pins today's answer for 0.9.25 (P-370), so that the lane that splits `imports._one`
into a part that finds the record and a part that reads the rules of the mode sees at
once if an answer moves. One table, `pins/import_rows.json`, holds every case: the kind
of file; a plain file or one read from a system; the mode; what the row gives that
finds a record; and the record, active, retired, deleted or none. Each case says the
row's outcome at the preview, why it is rejected (the field, then the words; an empty
field is the row as a whole; the words of a create row whose record exists are not
pinned, since P-377 (3) makes them name the record), its notes, its outcome at the
apply, and what the apply left of the record and of its registration with the system.

Each case has a record of its own, named for it: `hid-retired` is the record that the
case of a row that gives an HID of a retired record names. A file holds one row for
each case of its kind, source and mode, and each row names its own record, so that no
row leans on another. In the words, `{name}` stands for the HID of the record `name`.
`hid_external_id-deleted` is the story of P-357: a record deleted, and another entered
under its identifier, `hid_external_id-deleted-again`, while the tool sends the old HID.
"""

import json
import re
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.inventory import Maker
from tests.api.test_files import Files

CASES: list[dict[str, Any]] = json.loads(
    (Path(__file__).parent / "pins" / "import_rows.json").read_text(encoding="utf-8")
)
SYSTEM = "Example Monitor"
STATES = ("active", "retired", "deleted", "none")
# What a row gives that finds its record, for each kind of file and source. The last two
# give the identifier of a record of the other kind, alone or beside an HID of no record.
FINDERS = {
    ("items", "plain"): ("hid", "serial", "asset_tag", "nothing"),
    ("items", "system"): (
        "hid",
        "serial",
        "asset_tag",
        "external_id",
        "hid_external_id",
        "nothing",
        "other_external_id",
        "hid_other_external_id",
    ),
    ("device_groups", "plain"): ("hid", "name", "nothing"),
    ("device_groups", "system"): (
        "hid",
        "name",
        "external_id",
        "hid_external_id",
        "nothing",
        "other_external_id",
        "hid_other_external_id",
    ),
}
OTHER_KIND = ("other_external_id", "hid_other_external_id")
OTHER = {"items": "device_groups", "device_groups": "items"}
# The reason a create row is refused where its record exists, whose words name the record
# from P-377 (3): its field is pinned, and not its words.
EXISTS = ": {exists: its words change by P-377 (3)}"
# When a record was deleted, as the words of a row that names it say.
WHEN = re.compile(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \S+")
# The field a row changes, what it was and what the row gives.
CHANGED = {
    "items": ("description", "as it was", "changed"),
    "device_groups": ("fqdn", "old.example.com", "new.example.com"),
}
PATH = {"items": "/items", "device_groups": "/device-groups"}
HOLDER = {"items": "item_hid", "device_groups": "group_hid"}


class Lab:
    """The records of every case of one kind of file, each named for its case."""

    def __init__(self, make: Maker, admin: Maker, kind: str, source: str) -> None:
        self.make, self.admin, self.kind = make, admin, kind
        self.system = make.post(
            "/external-systems", {"name": SYSTEM, "kind": "monitoring", "integration": "registered"}
        )
        vendor = make.vendor("Example Networks")
        self.entry = make.entry(vendor, "SW-48")
        self.hids: dict[str, str] = {}
        self.kinds: dict[str, str] = {}
        for finder in FINDERS[kind, source]:
            other = finder in OTHER_KIND
            for state in states_of(finder):
                if state != "none":
                    self._record(f"{finder}-{state}", state, OTHER[kind] if other else kind)
        if source == "system":
            # A record deleted, and another entered under its identifier (P-357).
            self._record(
                "hid_external_id-deleted-again", "active", kind, "ext-hid_external_id-deleted"
            )

    def _record(self, name: str, state: str, kind: str, external_id: str | None = None) -> None:
        field, was, _ = CHANGED[kind]
        if kind == "items":
            record = self.make.item(
                catalog_entry_hid=self.entry["hid"],
                serial_number=f"SN-{name}",
                asset_tag=f"AT-{name}",
                hostname=name,
                **{field: was},
            )
        else:
            record = self.make.group(name, "stack", fqdn=was)
        self.make.post(
            "/registrations",
            {
                "system_hid": self.system["hid"],
                HOLDER[kind]: record["hid"],
                "external_id": external_id or f"ext-{name}",
            },
        )
        path = f"{PATH[kind]}/{record['hid']}"
        if state == "retired":
            again = self.make.get(path)
            self.make.post(f"{path}/retire", {"row_version": again["row_version"]}, 200)
        elif state == "deleted":
            self.admin.post(
                f"{PATH[kind]}/delete", {"hids": [record["hid"]], "reason": "a mistake"}, 200
            )
        self.hids[name], self.kinds[name] = record["hid"], kind

    def row(self, finder: str, state: str) -> dict[str, str]:
        """Return what the row of a case gives, beside the change it makes."""
        name = f"{finder}-{state}"
        hid = self.hids.get(name, "") if finder in ("hid", "hid_external_id") else ""
        given = {
            "hid": {"hid": hid or no_record(name)},
            "serial": {"vendor": "Example Networks", "pid": "SW-48", "serial_number": f"SN-{name}"},
            "asset_tag": {"asset_tag": f"AT-{name}"},
            "name": {"name": name},
            "external_id": {"external_id": f"ext-{name}"},
            "hid_external_id": {"hid": hid or no_record(name), "external_id": f"ext-{name}"},
            "nothing": {},
            "other_external_id": {"external_id": f"ext-{name}"},
            "hid_other_external_id": {"hid": no_record(name), "external_id": f"ext-{name}"},
        }[finder]
        field, _, new = CHANGED[self.kind]
        if self.kind == "device_groups":
            given = {**given, "type": "stack"}
        if finder != "nothing":
            # What the record is called, as a tool's row gives it beside what finds it, so
            # that a row that finds nothing makes its record. It finds no other: a host
            # name finds no item that is retired, and no group or item has another's name.
            label = f"new-{name}" if finder in OTHER_KIND else name
            given = {"name" if self.kind == "device_groups" else "hostname": label, **given}
        return {**given, field: new}

    def seen(self, kind: str, hid: str) -> tuple[Any, ...] | None:
        """Return what a record holds of the case, or None where there is no record."""
        response = self.make.client.get(f"/api/v1{PATH[kind]}/{hid}", headers=self.make.headers)
        if response.status_code == 404:
            return None
        assert response.status_code == 200, response.text
        record = response.json()
        return record["record_status"], record[CHANGED[kind][0]], record["row_version"]

    def registration(self, kind: str, hid: str) -> tuple[Any, ...] | None:
        """Return a record's registration with the system: its status, its identifier and
        when it was confirmed; None where it has none."""
        found = self.make.get(
            "/registrations", filter=f"{HOLDER[kind]}:eq:{hid}", include_archived=True
        )["items"]
        assert len(found) <= 1, found
        return (
            (found[0]["status"], found[0]["external_id"], found[0]["confirmed_at"])
            if found
            else None
        )

    def words(self, text: str) -> str:
        """Return words with each HID of the lab as `{name}`, and when a record was
        deleted as `{when}`."""
        for name, hid in self.hids.items():
            text = text.replace(hid, "{" + name + "}")
        return WHEN.sub("{when}", text)


def states_of(finder: str) -> tuple[str, ...]:
    """Return the records a row that finds by `finder` is tried on."""
    if finder == "nothing":
        return ("none",)
    if finder in OTHER_KIND:
        return ("active", "retired")
    return STATES


def no_record(name: str) -> str:
    """Return an HID as the server makes one, a UUID of version 7, that no record has, of
    its own for each case, since two rows of a file that name one HID clash."""
    return f"0190a0b0-0000-7000-8000-{int.from_bytes(name.encode()) % 10**12:012d}"


def _csv(rows: list[dict[str, str]]) -> str:
    columns = list(dict.fromkeys(name for row in rows for name in row))
    lines = [",".join(columns)]
    lines += [",".join(row.get(name, "") for name in columns) for row in rows]
    return "\n".join(lines) + "\n"


def _record_after(
    kind: str, before: tuple[Any, ...] | None, after: tuple[Any, ...] | None, made: bool
) -> str:
    if after is None:
        return "-"
    status, value, _ = after
    if made:
        return f"made {status}"
    changed = "changed" if value == CHANGED[kind][2] else "same"
    if before is not None and changed == "same":
        assert after == before, (before, after)
    return f"{changed} {status}"


def _registration_after(before: tuple[Any, ...] | None, after: tuple[Any, ...] | None) -> str:
    if after is None:
        return "-"
    if before is None:
        return f"made {after[0]} {after[1]}"
    if after == before:
        return "as before"
    if after[:2] == before[:2]:
        return "confirmed"
    return f"{after[0]} {after[1]}"


def observe(
    client: TestClient,
    inventory: dict[str, str],
    admin: dict[str, str],
    kind: str,
    source: str,
    mode: str,
) -> list[dict[str, Any]]:
    """Return what an import answers today for every case of one kind, source and mode."""
    lab = Lab(Maker(client, inventory), Maker(client, admin), kind, source)
    cases = [(finder, state) for finder in FINDERS[kind, source] for state in states_of(finder)]
    names = {case: f"{case[0]}-{case[1]}" for case in cases}
    before = {
        case: (
            lab.seen(lab.kinds[name], lab.hids[name]),
            lab.registration(lab.kinds[name], lab.hids[name]),
        )
        if name in lab.hids
        else (None, None)
        for case, name in names.items()
    }
    files = Files(client, inventory)
    params: dict[str, Any] = {"mode": mode}
    if source == "system":
        params["system"] = SYSTEM
    preview = files.preview(kind, _csv([lab.row(*case) for case in cases]), **params)
    files.apply(preview, skip_rejected="true")
    rows = lab.make.get(f"/imports/{preview['job']['hid']}/rows", limit=100)["items"]
    found = []
    for case, row in zip(cases, rows, strict=True):
        finder, state = case
        made = row["applied_outcome"] == "create"
        whose_kind = kind if made else lab.kinds.get(names[case], kind)
        whose = row["record_hid"] if made else lab.hids.get(names[case])
        found.append(
            {
                "kind": kind,
                "source": source,
                "mode": mode,
                "finds_by": finder,
                "record": state,
                "outcome": row["outcome"],
                "reasons": [
                    f"{one['field']}: {lab.words(one['message'])}" for one in row["reasons"]
                ],
                "notes": [lab.words(note) for note in row["notes"]],
                "applied": row["applied_outcome"],
                "record_after": _record_after(
                    whose_kind,
                    before[case][0],
                    lab.seen(whose_kind, whose) if whose else None,
                    made,
                ),
                "registration_after": _registration_after(
                    None if made else before[case][1],
                    lab.registration(whose_kind, whose) if whose else None,
                ),
            }
        )
    return found


RUNS = sorted({(case["kind"], case["source"], case["mode"]) for case in CASES})


# Pins today's answer for 0.9.25 (P-370).
@pytest.mark.parametrize(("kind", "source", "mode"), RUNS, ids=["-".join(run) for run in RUNS])
def test_what_an_import_does_with_a_row_by_mode_source_finder_and_record(
    client: TestClient,
    inventory: dict[str, str],
    admin: dict[str, str],
    kind: str,
    source: str,
    mode: str,
) -> None:
    wanted = [
        case
        for case in CASES
        if (case["kind"], case["source"], case["mode"]) == (kind, source, mode)
    ]
    found = observe(client, inventory, admin, kind, source, mode)
    for case in found:
        if case["reasons"] and case["reasons"][0].startswith(": this record exists already"):
            case["reasons"] = [EXISTS]
    assert [case["finds_by"] + "-" + case["record"] for case in found] == [
        case["finds_by"] + "-" + case["record"] for case in wanted
    ]
    wrong = [(was, now) for was, now in zip(wanted, found, strict=True) if was != now]
    assert not wrong, wrong
