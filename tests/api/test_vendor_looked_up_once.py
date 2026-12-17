"""A file that makes many vendors looks each missing name up once (P-382 (5)): the run
keeps the names it did not find until a vendor is made, and then finds the one made."""

from collections import Counter
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.domain import catalog
from tests.api.inventory import Maker
from tests.api.test_files import Files, counts


def test_a_name_not_found_is_looked_up_once_and_found_once_it_is_made(
    client: TestClient, inventory: dict[str, str], make: Maker, monkeypatch: pytest.MonkeyPatch
) -> None:
    files = Files(client, inventory)
    asked: Counter[str] = Counter()
    real = catalog.find_vendor

    def counted(db: Any, name: str) -> Any:
        asked[name.casefold()] += 1
        return real(db, name)

    monkeypatch.setattr(catalog, "find_vendor", counted)
    text = (
        "vendor,pid\n"
        "Example New Networks,NN-100\n"
        "Example New Networks,NN-200\n"
        "example new networks,NN-300\n"
    )
    preview = files.preview("catalog_entries", text)
    assert counts(preview["job"]) == (3, 0, 0, 0), preview["rows"]
    # Looked up once, by the first row, and then checked once as the name of the vendor
    # made: the rows after it find the vendor the first row made.
    assert asked == {"example new networks": 2}
    notes = [row["notes"] for row in preview["rows"]]
    assert notes == [["creates the vendor Example New Networks, to be reviewed"], [], []]
    files.apply(preview)
    made = make.get("/vendors", filter="name:eq:Example New Networks")["items"]
    assert len(made) == 1
    entries = make.get("/catalog-entries", filter=f"vendor_hid:eq:{made[0]['hid']}")
    assert entries["total"] == 3
