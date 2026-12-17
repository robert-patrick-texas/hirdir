"""What an import does with a row of items or of device groups (P-373 (6)).

Pins today's answer for 0.9.25 (P-370), so that the lane that splits `imports._one`
into a part that finds the record and a part that reads the rules of the mode sees at
once if an answer moves. One table, `tests/pins/import_rows.json`, holds every case: the kind
of file; a plain file or one read from a system; the mode; what the row gives that
finds a record; and the record, active, retired, deleted or none. Each case says the
row's outcome at the preview, why it is rejected (the field, then the words; an empty
field is the row as a whole; a create row whose record exists names that record, by
P-377 (3)), its notes, its outcome at the apply, and what the apply left of the record
and of its registration with the system.

Each case has a record of its own, named for it: `hid-retired` is the record that the
case of a row that gives an HID of a retired record names. A file holds one row for
each case of its kind, source and mode, and each row names its own record, so that no
row leans on another. In the words, `{name}` stands for the HID of the record `name`.
`hid_external_id-deleted` is the story of P-357: a record deleted, and another entered
under its identifier, `hid_external_id-deleted-again`, while the tool sends the old HID.

A second table, `REPORTED`, holds the rows from a system that find their record by its
HID where the identifier they give is not the one the system has for it
(`systems.reported`): it is another record's, the record has another, or the record's
registration was removed.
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
    (Path(__file__).resolve().parents[1] / "pins" / "import_rows.json").read_text(encoding="utf-8")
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
    """The records of the cases of one kind of file, each named for its case."""

    def __init__(self, make: Maker, admin: Maker, kind: str) -> None:
        self.make, self.admin, self.kind = make, admin, kind
        self.system = make.post(
            "/external-systems", {"name": SYSTEM, "kind": "monitoring", "integration": "registered"}
        )
        vendor = make.vendor("Example Networks")
        self.entry = make.entry(vendor, "SW-48")
        self.hids: dict[str, str] = {}
        self.kinds: dict[str, str] = {}

    def add_cases(self, source: str) -> None:
        """Make the record of every case of the table, for a plain file or one from a
        system."""
        for finder in FINDERS[self.kind, source]:
            other = finder in OTHER_KIND
            for state in states_of(finder):
                if state != "none":
                    self.add(f"{finder}-{state}", state, OTHER[self.kind] if other else self.kind)
        if source == "system":
            # A record deleted, and another entered under its identifier (P-357).
            self.add(
                "hid_external_id-deleted-again", "active", self.kind, "ext-hid_external_id-deleted"
            )

    def add(self, name: str, state: str, kind: str, external_id: str | None = None) -> None:
        """Make a record named `name` of a kind, registered with the system under
        `ext-<name>` or `external_id`, and then retired or deleted as `state` says."""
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
    lab = Lab(Maker(client, inventory), Maker(client, admin), kind)
    lab.add_cases(source)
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
    assert [case["finds_by"] + "-" + case["record"] for case in found] == [
        case["finds_by"] + "-" + case["record"] for case in wanted
    ]
    wrong = [(was, now) for was, now in zip(wanted, found, strict=True) if was != now]
    assert not wrong, wrong


# A row from a system that finds its record by its HID, where the system has another
# record under the identifier the row gives, or has this one under another, or where its
# registration was removed (`systems.reported`, `refuse_known_otherwise`). The record the
# row finds is named first, then the identifier the row gives, then what the import does
# with the row; `{what}` is the kind of record. Each case has records of its own, named
# for what they are. One record holds an identifier in each: the sentence for two changes
# by P-373 (4).
REPORTED: dict[str, tuple[str, str, dict[str, Any]]] = {
    "the identifier of another record of its kind": (
        "mine",
        "ext-theirs",
        {
            "outcome": "rejected",
            "reasons": ["external_id: the {what} theirs is registered with the system under this"],
            "notes": [],
            "applied": "rejected",
            "record_after": "same active",
            "registration_after": "as before",
        },
    ),
    "the identifier of two other records of its kind": (
        "ours",
        "ext-shared",
        {
            "outcome": "rejected",
            "reasons": [
                "external_id: the {what} both and the {what} twin are registered with the system "
                "under this"
            ],
            "notes": [],
            "applied": "rejected",
            "record_after": "same active",
            "registration_after": "as before",
        },
    ),
    "an identifier where the system has the record under another": (
        "known",
        "ext-new",
        {
            "outcome": "rejected",
            "reasons": [
                "external_id: the {what} this row finds is registered with the system as ext-known"
            ],
            "notes": [],
            "applied": "rejected",
            "record_after": "same active",
            "registration_after": "as before",
        },
    ),
    "the identifier of a registration that a person removed": (
        "removed",
        "ext-removed",
        {
            "outcome": "update",
            "reasons": [],
            "notes": [
                "its registration with Example Monitor is removed, and stays so until a person "
                "registers it again"
            ],
            "applied": "update",
            "record_after": "changed active",
            "registration_after": "as before",
        },
    ),
}
WHAT = {"items": "item", "device_groups": "device group"}


# Pins today's answer for 0.9.25 (P-370).
@pytest.mark.parametrize("mode", ["update", "upsert"])
@pytest.mark.parametrize("kind", ["items", "device_groups"])
def test_what_a_row_from_a_system_says_where_the_system_has_another_identifier_or_record(
    client: TestClient, inventory: dict[str, str], admin: dict[str, str], kind: str, mode: str
) -> None:
    lab = Lab(Maker(client, inventory), Maker(client, admin), kind)
    for name in ("mine", "theirs", "ours", "known", "removed"):
        lab.add(name, "active", kind)
    # Two records that a mistake gave one identifier: a person is refused it, a file is not.
    files = Files(client, inventory)
    for name in ("twin", "both"):
        made = lab.make.item(hostname=name) if kind == "items" else lab.make.group(name, "stack")
        holder = HOLDER[kind].removesuffix("_hid")
        text = f"system,{holder},external_id\n{SYSTEM},{made['hid']},ext-shared\n"
        files.load("registrations", text)
    [removed] = lab.make.get("/registrations", filter=f"{HOLDER[kind]}:eq:{lab.hids['removed']}")[
        "items"
    ]
    lab.make.patch(
        f"/registrations/{removed['hid']}",
        {"row_version": removed["row_version"], "status": "removed"},
    )
    before = {
        name: (lab.seen(kind, hid), lab.registration(kind, hid)) for name, hid in lab.hids.items()
    }
    field, _, new = CHANGED[kind]
    rows = [
        {"hid": lab.hids[name], "external_id": given, field: new}
        for name, given, _ in REPORTED.values()
    ]
    preview = files.preview(kind, _csv(rows), mode=mode, system=SYSTEM)
    files.apply(preview, skip_rejected="true")
    done = lab.make.get(f"/imports/{preview['job']['hid']}/rows")["items"]
    found = {}
    for (case, (name, _, _)), row in zip(REPORTED.items(), done, strict=True):
        hid = lab.hids[name]
        found[case] = {
            "outcome": row["outcome"],
            "reasons": [f"{one['field']}: {lab.words(one['message'])}" for one in row["reasons"]],
            "notes": [lab.words(note) for note in row["notes"]],
            "applied": row["applied_outcome"],
            "record_after": _record_after(kind, before[name][0], lab.seen(kind, hid), False),
            "registration_after": _registration_after(before[name][1], lab.registration(kind, hid)),
        }
    wanted = {
        case: {
            **said,
            "reasons": [reason.format(what=WHAT[kind]) for reason in said["reasons"]],
        }
        for case, (_, _, said) in REPORTED.items()
    }
    assert found == wanted
    # The record whose identifier the first row gives is as it was.
    theirs = lab.hids["theirs"]
    assert (lab.seen(kind, theirs), lab.registration(kind, theirs)) == before["theirs"]
