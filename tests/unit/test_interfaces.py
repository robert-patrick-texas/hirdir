"""The name of an interface in the one form it is compared in (P-331, P-351): the shared
table's own test vectors, and what hirdir leaves out of the table for now."""

import json
from pathlib import Path

import pytest

from hirdir.domain import interfaces

ROOT = Path(__file__).resolve().parents[2]
SHARED = json.loads(Path(interfaces.__file__).with_name("interface_names.json").read_text("utf-8"))
VECTORS = [(one["given"], one["key"]) for one in SHARED["vectors"] if one["source"] != "proposed"]


@pytest.mark.parametrize(("given", "key"), VECTORS)
def test_every_shared_vector_that_is_confirmed_holds(given: str, key: str) -> None:
    assert interfaces.key(given) == key


def test_the_proposed_forms_are_left_out_as_the_shared_table_marks_them() -> None:
    marked = {alias for one in SHARED["types"] for alias in one["aliases"]}
    assert all("alias proposed" in one["status"] for one in SHARED["types"] if one["aliases"])
    assert "short form et proposed" in next(
        one["status"] for one in SHARED["types"] if "et" in one["short"]
    )
    assert marked | {"et"} == interfaces.PROPOSED
    # Such a name is compared as it is, in lower case.
    assert len(VECTORS) == len(SHARED["vectors"]) - 2
    assert interfaces.key("HundredGigabitEthernet1/0/49") == "hundredgigabitethernet1/0/49"
    assert interfaces.key("Et1/1") == "et1/1"


def test_a_type_is_never_guessed_and_the_rest_of_a_name_stays() -> None:
    assert interfaces.key("Gig0/1") == "gig0/1"
    assert interfaces.key("Gi") == "gigabitethernet"
    assert interfaces.key("ethernet1/1.200") == "ethernet1/1.200"
    assert interfaces.key("0/0/1") == "0/0/1"
    assert interfaces.key("ge-0/0/0\tunit 5") == "ge-0/0/0unit5"


def test_the_key_of_the_longest_name_fits_its_column() -> None:
    for one in SHARED["types"]:
        for form in one["short"]:
            assert len(interfaces.key(f"{form}{'1' * (100 - len(form))}")) <= 120


def test_the_package_names_the_licence_of_the_copy_of_the_table() -> None:
    # netops-contract is under the MIT License, and the last part that matches a file is
    # the one that holds: the part of the table stands after that of the Python packages.
    parts = (ROOT / "packaging/debian/copyright").read_text("utf-8").split("\n\n")
    (ours,) = [part for part in parts if "hirdir/domain/interface_names.json" in part]
    (packages,) = [part for part in parts if part.startswith("Files: opt/hirdir/venv/lib/*")]
    assert parts.index(ours) > parts.index(packages)
    assert "License: Expat" in ours
    (licence,) = [part for part in parts if part.startswith("License: Expat")]
    assert "Permission is hereby granted, free of charge" in licence
