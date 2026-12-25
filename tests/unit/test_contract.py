"""The committed OpenAPI document and the committed examples match the code, and the copy
of the format the projects share is whole."""

import hashlib
import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

from fastapi import FastAPI
from sqlalchemy import select

from hirdir.app import create_app
from hirdir.config import Config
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


def test_no_text_of_the_contract_names_a_decision() -> None:
    """The number of a decision means nothing to whoever reads the contract (P-290)."""
    contract = (ROOT / "contract" / "openapi.json").read_text(encoding="utf-8")
    assert re.findall(r"[^\"]{0,40}\b[PDO]-\d+\b", contract) == []


def test_a_box_is_selected_and_cleared_in_the_contract_and_the_documentation() -> None:
    """A row or a box is selected, never ticked (P-392). `scripts/words.py` holds the pages
    and the messages to it; these are the texts that it does not read."""
    # The list of words names the word to leave out, and the decisions keep their history.
    pages = set((ROOT / "docs").glob("*.md")) - {
        ROOT / "docs" / "words.md",
        ROOT / "docs" / "decisions.md",
    }
    for path in (ROOT / "contract" / "openapi.json", *sorted(pages)):
        text = path.read_text(encoding="utf-8")
        found = re.findall(r"[^\"\n]{0,40}\b(?:un)?tick(?:s|ed|ing)?\b", text, re.IGNORECASE)
        assert found == [], path.name


def test_the_contract_says_a_refusal_as_it_is_sent() -> None:
    """A refusal is a problem document. The contract said that a `422` was the answer of the
    framework, with a list as its `detail`, which hirdir never sends (P-397)."""
    contract = json.loads((ROOT / "contract" / "openapi.json").read_text(encoding="utf-8"))
    problem = {"application/problem+json": {"schema": {"$ref": "#/components/schemas/Problem"}}}
    refusals = [
        answer.get("content")
        for path in contract["paths"].values()
        for operation in path.values()
        for status, answer in operation["responses"].items()
        if status.startswith("4")
    ]
    assert len(refusals) > 200
    assert all(content == problem for content in refusals)
    assert "HTTPValidationError" not in contract["components"]["schemas"]


def test_the_document_is_never_given_before_it_is_finished(tmp_path: Path) -> None:
    """The framework keeps its own document as soon as it has made it. A request that came
    then, while the first one was still finishing it, was given that one (P-397)."""
    app = create_app(Config(state_dir=tmp_path))
    raw = FastAPI.openapi(app)
    assert "HTTPValidationError" in raw["components"]["schemas"]
    finished = app.openapi()
    assert "HTTPValidationError" not in finished["components"]["schemas"]
    assert re.findall(r"\b[PDO]-\d+\b", json.dumps(finished)) == []
    assert app.openapi() is finished


def test_examples_are_current() -> None:
    result = subprocess.run(  # noqa: S603 - a fixed command on our own script
        [sys.executable, str(ROOT / "scripts" / "seed_examples.py"), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


# --- what a change takes ------------------------------------------------------------------

# A list that null empties, as [] does: the record shows it as [] where it has none. Each
# takes null, as a field the record shows blank does.
EMPTIED = {
    "tags",
    "links",
    "aliases",
    "pid_aliases",
    "sys_object_ids",
    "observed_members",
    "shows_on",
    "applies_to",
}
# The other fields of a change that take null though the answer never shows them blank.
TAKE_NULL = {
    ("GroupPatch", "description"): "read as blank text where it has none",
    ("MemberPatch", "item"): "what the item is to have as it leaves; the answer's is the member",
}
# The fields of a change that refuse null though the answer shows them blank for some record.
REFUSE_NULL = {
    ("CapacityRecordPatch", "note"): "a correction says why; a week that was kept has no note",
}
# What one changes of one's own is read in a part of the answer, `GET /auth/me`: the
# contact one is, and each operator one is behind.
READ_IN = {"OwnContactPatch": "OwnContact", "OwnOperatorPatch": "OwnOperator"}


def _shows_null(shown: dict[str, object]) -> bool:
    kinds = shown.get("anyOf", [shown])
    assert isinstance(kinds, list)
    return {"type": "null"} in kinds


def test_a_field_of_a_change_takes_null_where_the_record_shows_it_blank() -> None:
    """A field of a `PATCH` that the record never shows blank always has a value, so it is
    marked NOT_NULL: the contract shows it without null, and the API refuses null in it.
    One that the record shows blank for some record takes null, and so does a list that
    null empties. Both ways, but for the named exceptions, and for a field that the answer
    does not hold, such as what becomes of the items of a purchase line (P-383 (1))."""
    spec = json.loads((ROOT / "contract" / "openapi.json").read_text(encoding="utf-8"))
    schemas = spec["components"]["schemas"]
    differ = set()
    for ways in spec["paths"].values():
        if "patch" not in ways:
            continue
        change = ways["patch"]
        body = change["requestBody"]["content"]["application/json"]["schema"]["$ref"]
        answer = change["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        name = body.rsplit("/", 1)[-1]
        read = schemas[READ_IN.get(name, answer.rsplit("/", 1)[-1])]["properties"]
        for field, shown in schemas[name]["properties"].items():
            if field not in read:
                continue
            if _shows_null(shown) != (field in EMPTIED or _shows_null(read[field])):
                differ.add((name, field))
    assert differ == {*TAKE_NULL, *REFUSE_NULL}


# --- the format the projects share (P-346) ---------------------------------------------

NETOPS = ROOT / "contract" / "netops"
CHECKER = NETOPS / "tools" / "contract.py"
EXAMPLES = NETOPS / "contract" / "examples"
# The copy is netops-contract at v1.4.1 (7b43bb6), the release of 2026-12-24, file for file.
# A newer one is copied whole, and its digest is written here.
COPY = "v1.4.1"
DIGEST = "cb41bdf3bdeafdb953c27b016a5d6db47de19d0d1fa387277e271004f3d2b385"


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


# --- the page of the shared fields ----------------------------------------------------------

BACKTICKED = re.compile(r"`([^`]+)`")


def _shared_fields() -> list[list[str]]:
    """The rows of the table "Shared fields" in docs/integrations.md: the fact, hirdir's
    cell, vakr's and sunstone's."""
    page = (ROOT / "docs" / "integrations.md").read_text(encoding="utf-8")
    section = page.split("## Shared fields: one name, hirdir's", 1)[1].split("\n## ", 1)[0]
    rows = [line.strip().strip("|").split(" | ") for line in section.splitlines()]
    # The first row of four cells is the head.
    return [[cell.strip() for cell in row] for row in rows if len(row) == 4][1:]


def test_the_shared_fields_give_each_name_one_meaning() -> None:
    """A name that vakr or sunstone keeps, or is to take, for a fact is hirdir's for that
    fact, never hirdir's name for another fact. The device's platform, which every bundle
    gives from contract 1.4.0, has a row of its own (P-393)."""
    rows = _shared_fields()
    hirdirs = {row[0]: set(BACKTICKED.findall(row[1])) for row in rows}
    every = set().union(*hirdirs.values())
    assert any("platform" in names for names in hirdirs.values())
    for fact, _, vakr, sunstone in rows:
        for cell in (vakr, sunstone):
            proposed = cell.rsplit("→", 1)[-1]
            other = set(BACKTICKED.findall(proposed)) & (every - hirdirs[fact])
            assert not other, f"{fact}: {cell}"
