"""The committed OpenAPI document and the committed examples match the code, and the copy
of the format the projects share is whole."""

import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

from sqlalchemy import select

from hirdir.db.models import ExternalSystem
from hirdir.domain import nodes
from hirdir.io import bundle, reports

ROOT = Path(__file__).resolve().parents[2]


def test_contract_file_is_current() -> None:
    result = subprocess.run(  # noqa: S603 - a fixed command on our own script
        [sys.executable, str(ROOT / "scripts" / "write_contract.py"), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


def test_examples_are_current() -> None:
    result = subprocess.run(  # noqa: S603 - a fixed command on our own script
        [sys.executable, str(ROOT / "scripts" / "seed_examples.py"), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


# --- what a change takes ------------------------------------------------------------------

# The yes or no fields of a change that a blank says something in: an item's do_not_renew,
# which is then its model's; an item's expected_online, which an item with no lifecycle
# state has none of; and a lifecycle rule's entry_online, which is then worked out from
# the disposition.
BLANK_SAYS = {
    ("ItemPatch", "do_not_renew"),
    ("ItemPatch", "expected_online"),
    ("LifecycleRulePatch", "entry_online"),
}


def test_a_yes_or_no_field_of_a_change_takes_no_null_unless_a_blank_says_something() -> None:
    """Every other yes or no field always has a value, so it is marked NOT_NULL: the
    contract shows it without null, and the API refuses null on it (P-373 (7))."""
    spec = json.loads((ROOT / "contract" / "openapi.json").read_text(encoding="utf-8"))
    nullable = set()
    for ways in spec["paths"].values():
        if "patch" not in ways:
            continue
        body = ways["patch"]["requestBody"]["content"]["application/json"]["schema"]
        name = body["$ref"].rsplit("/", 1)[-1]
        for field, shown in spec["components"]["schemas"][name]["properties"].items():
            kinds = {one.get("type") for one in shown.get("anyOf", [shown])}
            if {"boolean", "null"} <= kinds:
                nullable.add((name, field))
    assert nullable == BLANK_SAYS


# --- the format the projects share (P-346) ---------------------------------------------

NETOPS = ROOT / "contract" / "netops"
CHECKER = NETOPS / "tools" / "contract.py"
EXAMPLES = NETOPS / "contract" / "examples"
# The copy is netops-contract at 7ad9423, the draft of 1.0.0 of 2026-12-12, file for file.
# A newer one is copied whole, and its digest is written here.
COPY = "7ad9423"
DIGEST = "f431925ff7ceff9075a6e3f0737608996d828e40544bc7ae8bbc275c40a0b6f0"


def _checked(*files: Path) -> subprocess.CompletedProcess[str]:
    """Run the contract's own checker, as a program, on some bundles."""
    return subprocess.run(  # noqa: S603 - a fixed command on the copy of the contract
        [sys.executable, str(CHECKER), "validate", "--strict", *map(str, files)],
        capture_output=True,
        text=True,
        check=False,
    )


def test_the_copy_of_the_shared_format_is_as_it_was_copied() -> None:
    """Nothing here edits the copy, a formatter least of all: a change of the format is
    made in netops-contract and copied."""
    files = sorted(path for path in NETOPS.rglob("*") if path.is_file() and path.suffix != ".pyc")
    digest = hashlib.sha256()
    for path in files:
        digest.update(f"{path.relative_to(NETOPS).as_posix()}\0".encode())
        digest.update(path.read_bytes())
    assert digest.hexdigest() == DIGEST, f"the copy is not netops-contract at {COPY}"


def test_hirdir_writes_the_version_of_the_format_it_has_a_copy_of() -> None:
    schema = json.loads((NETOPS / "contract" / "netops-exchange.schema.json").read_text("utf-8"))
    assert schema["x-version"] == bundle.CONTRACT_VERSION
    assert schema["$id"] == bundle.CONTRACT


def test_the_checker_of_the_shared_format_runs_here() -> None:
    """It takes what it should and refuses what it should, so that a bundle of hirdir's
    that passes it says something."""
    valid = _checked(*sorted((EXAMPLES / "valid").glob("*.json")))
    assert valid.returncode == 0, valid.stdout + valid.stderr
    refused = _checked(EXAMPLES / "invalid" / "unknown-field.json")
    assert refused.returncode == 1, refused.stdout + refused.stderr


def test_the_bundles_of_the_examples_pass_the_checker(tmp_path: Path) -> None:
    """The whole one, and the one of each system that something is registered with: what
    hirdir writes is held to the format by the format's own checker (P-346)."""
    spec = importlib.util.spec_from_file_location(
        "seed_examples", ROOT / "scripts" / "seed_examples.py"
    )
    assert spec is not None
    assert spec.loader is not None
    examples = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(examples)
    written = {}
    with examples.seeded() as db:
        for system in (None, *db.scalars(select(ExternalSystem).order_by(ExternalSystem.name))):
            if system is not None and system.integration != "registered":
                continue
            name = "whole" if system is None else system.short_name
            hid = None if system is None else system.hid
            file = tmp_path / f"{name}.json"
            file.write_text("".join(bundle.Bundle(db, hid).written()), encoding="utf-8")
            written[name] = json.loads(file.read_text(encoding="utf-8"))
        counted = nodes.counted(db, nodes.layout(db))
        assert len(counted.items | counted.groups) == (
            reports.summary(db).totals.managed_node_count
        )
    done = _checked(*(tmp_path / f"{name}.json" for name in written))
    assert done.returncode == 0, done.stdout + done.stderr

    # The whole one holds each managed node that the summary counts, but for a switch that
    # was replaced and is still to be moved: what took its place is the device.
    whole = written.pop("whole")
    replaced = {one["id"] for one in whole["tombstones"] if one["reason"] == "replaced"}
    devices = {one["id"] for one in whole["devices"]}
    assert devices == (counted.items | counted.groups) - replaced
    assert len(devices) > 20
    assert len(replaced & counted.items) == 1
    assert all(whole[name] for name in ("sites", "locations", "operators", "circuits"))
    assert all("carriers" not in circuit for circuit in whole["circuits"])
    # The IDs a person entered in a system that is only linked are among what is shared.
    known = {
        (given["system"], given["id"])
        for place in (*whole["sites"], *whole["locations"])
        for given in place["external_ids"]
    }
    assert known == {("building-desk", one) for one in ("B-1042", "B-1042-1", "B-1007")}
    # And one for each system that something is registered with, with that system's alone.
    assert len(written) > 1
    for name, one in written.items():
        assert one["audience"] == name
        assert one["devices"], name
        told = {
            given["system"]
            for record in (*one["devices"], *one["device_groups"])
            for given in record["registrations"]
        }
        assert told == {name}
