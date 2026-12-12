"""Text compared without regard to case, in letters that lower case leaves as they are: a ß
is compared as ss, and the sigma that ends a word as any other, by a statement as by the
application's own keys."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.db import dialect
from hirdir.domain import records
from tests.api.inventory import Maker
from tests.api.test_files import Files, table


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def test_a_statement_folds_every_letter_as_the_keys_do() -> None:
    for code in range(0x110000):
        letter = f"x{chr(code)}x"
        assert dialect._sqlite_fold(letter) == records.key(letter)
    assert dialect._sqlite_fold(None) is None


def test_a_list_is_found_and_sorted_by_such_letters(make: Maker) -> None:
    for name in ("Straße-1", "STRASSE-2", "Strasse-3", "ΟΔΌΣ", "Stratford"):
        make.item(name=name)

    def found(condition: str) -> list[str]:
        return make.found("/items", filter=condition, sort="name")

    assert found("name:eq:strasse-1") == found("name:eq:STRAßE-1") == ["Straße-1"]
    streets = ["Straße-1", "STRASSE-2", "Strasse-3"]
    assert found("name:prefix:straß") == found("name:contains:ASSE") == streets
    assert found("name:eq:οδός") == found("name:in:οδόσ,x") == ["ΟΔΌΣ"]
    # In a pattern it is two letters, as it is compared.
    assert found("name:glob:stra??e-?") == streets
    assert make.found("/items", sort="name") == [*streets, "Stratford", "ΟΔΌΣ"]


def test_a_file_names_an_item_by_such_letters(make: Maker, files: Files) -> None:
    chassis = make.item(name="Straße-1")
    make.item(name="Straße-1-psu", parent_item_hid=chassis["hid"])

    def parent() -> str:
        (row,) = table(files.export("items", filter="is_major:eq:false"))
        return row["parent"]

    # One item alone answers to the name, and is named by it.
    assert parent() == "Straße-1"
    make.item(name="STRASSE-1")
    assert parent() == chassis["hid"]


def test_a_row_waits_for_the_host_that_a_later_row_makes(make: Maker, files: Files) -> None:
    virtual = make.vendor("Example Virtual")
    make.entry(virtual, "VM", kind="virtual_machine")
    make.entry(virtual, "SRV-2U")
    rows: list[dict[str, Any]] = files.preview(
        "items",
        "vendor,pid,name,host\n"
        "Example Virtual,VM,site2-vm-01,STRASSE-1\n"
        "Example Virtual,SRV-2U,Straße-1,\n",
    )["rows"]
    assert [row["outcome"] for row in rows] == ["create", "create"], rows
