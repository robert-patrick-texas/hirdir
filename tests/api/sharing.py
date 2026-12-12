"""Helpers for the tests of the bundle: what it reads, set up, and the bundle, checked.

What a rule refuses and a bundle may still find, a registration where no box shows or a
system that has lost its level, is set here through the models.
"""

import json
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from hirdir.db.models import (
    CircuitDevice,
    ExternalSystem,
    Registration,
)
from tests.api.inventory import API, Maker

CHECKER = Path(__file__).resolve().parents[2] / "contract" / "netops" / "tools" / "contract.py"
SEEN = datetime(2026, 12, 1, 15, 0, tzinfo=UTC)
# The entity a tombstone names, and the list its record would be in.
LISTS = {
    "region": "regions",
    "site": "sites",
    "location": "locations",
    "operator": "operators",
    "device_group": "device_groups",
    "device": "devices",
    "carrier_network": "carrier_networks",
    "circuit": "circuits",
}


def check(text: str | bytes, folder: Path) -> dict[str, Any]:
    """Hold a bundle to the contract with the contract's own checker, in its strict mode,
    and to the one rule it does not check: a key is a record or a tombstone, never both
    and never two tombstones. Return the bundle."""
    file = folder / "bundle.json"
    file.write_bytes(text.encode() if isinstance(text, str) else text)
    done = subprocess.run(  # noqa: S603 - a fixed command on the copy of the contract
        [sys.executable, str(CHECKER), "validate", "--strict", str(file)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    bundle = json.loads(text)
    ended = [(one["entity"], one["id"]) for one in bundle["tombstones"]]
    assert len(ended) == len(set(ended)), "two tombstones of one record"
    held = {(entity, one["id"]) for entity, name in LISTS.items() for one in bundle[name]}
    assert held.isdisjoint(ended), "a record and its tombstone in one bundle"
    return bundle


class Sharing:
    """Sets up what a bundle reads, and asks for it as a View-only account."""

    def __init__(
        self, client: TestClient, viewer: dict[str, str], make: Maker, db: Session, folder: Path
    ) -> None:
        self.client, self.viewer, self.make = client, viewer, make
        self.db, self.folder = db, folder

    def get(self, path: str = "", expect: int = 200, audience: str | None = None) -> Any:
        params = {} if audience is None else {"audience": audience}
        response = self.client.get(
            f"{API}/exports/netops{path}", params=params, headers=self.viewer
        )
        assert response.status_code == expect, response.text
        return response

    def bundle(self, audience: str | None = None) -> dict[str, Any]:
        return check(self.get(audience=audience).content, self.folder)

    def left_out(self, audience: str | None = None) -> list[tuple[str, str, str]]:
        return [
            (one["entity"], one["label"], one["reason"])
            for one in self.get("/left-out", audience=audience).json()["items"]
        ]

    def system(self, name: str = "vakr", shows_on: tuple[str, ...] = (), **fields: Any) -> str:
        """Make an external system that items and groups are registered with. `fields` are
        what no rule would let a new one have."""
        body = {"name": name, "integration": "registered", "shows_on": list(shows_on)}
        hid = self.make.post("/external-systems", body)["hid"]
        if fields:
            self.set(ExternalSystem, hid, **fields)
        return hid

    def register(
        self, system: str, holder: dict[str, Any], external_id: str | None = None, **fields: Any
    ) -> str:
        whose = "group_hid" if "member_count" in holder else "item_hid"
        one = Registration(
            system_hid=system, **{whose: holder["hid"]}, external_id=external_id, **fields
        )
        self.db.add(one)
        self.db.commit()
        return one.hid

    def known_as(self, system: str, record_type: str, hid: str, external_id: str) -> None:
        """Enter the ID a record has in a system that shows on its kind."""
        body = {"system_hid": system, "record_type": record_type, "record_hid": hid}
        self.make.post("/external-ids", {**body, "external_id": external_id})

    def set(self, model: Any, hid: str, **values: Any) -> None:
        self.db.execute(update(model).where(model.hid == hid).values(**values))
        self.db.commit()

    def circuit(self, name: str, *devices: tuple[Any, ...], **fields: Any) -> dict[str, Any]:
        """Make a circuit with its devices: each a holder, its side, and its interface. Its
        Z side is somewhere outside unless it is given."""
        far = {} if {"z_location_hid", "z_group_hid"} & set(fields) else {"z_note": "outside"}
        made = self.make.post("/circuits", {"name": name, **far, **fields})
        for holder, side, *port in devices:
            self.connect(made, holder, side, *port)
        return made

    def connect(
        self, circuit: dict[str, Any], holder: dict[str, Any], side: str, port: str | None = None
    ) -> str:
        whose = "group_hid" if "member_count" in holder else "item_hid"
        self.make.post(
            f"/circuits/{circuit['hid']}/devices",
            {"devices": [{whose: holder["hid"], "side": side}]},
        )
        link = next(
            one
            for one in self.make.get(f"/circuits/{circuit['hid']}/devices")["items"]
            if (one.get("item_hid") or one.get("group_hid")) == holder["hid"]
        )
        self.set(CircuitDevice, link["hid"], interface=port)
        return link["hid"]

    def replace(
        self,
        old: dict[str, Any],
        *,
        by: dict[str, Any] | None = None,
        keep: bool = False,
        on: str | None = None,
        **new: Any,
    ) -> dict[str, Any]:
        """Replace an item by another, a new one unless it is named, on a day, today unless
        it is given, and return that. Its registrations are handed on, unless they are to be
        kept."""
        body: dict[str, Any] = {"new_item_hid": by["hid"]} if by is not None else {"new_item": new}
        body |= {"row_version": self.version(old), "reason": "rma", "keep_registrations": keep}
        if on is not None:
            body["replaced_on"] = on
        return self.make.post(f"/items/{old['hid']}/replace", body)["new_item"]

    def version(self, item: dict[str, Any]) -> int:
        return self.make.get(f"/items/{item['hid']}")["row_version"]

    def move(self, item: dict[str, Any], to: str, **more: Any) -> None:
        self.make.post(
            f"/items/{item['hid']}/transition",
            {"to": to, "row_version": self.version(item), **more},
            200,
        )

    def make_stack(self, item: dict[str, Any], name: str) -> dict[str, Any]:
        return self.make.post(
            f"/items/{item['hid']}/make-stack", {"row_version": self.version(item), "name": name}
        )


def by_name(records: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Return records by the name a person knows each by."""
    return {str(one["name"]): one for one in records}


def ends(bundle: dict[str, Any], entity: str = "device") -> dict[str, tuple[str, str | None]]:
    """Return the tombstones of one kind: why each ended, and what took its place."""
    return {
        one["id"]: (one["reason"], one.get("replaced_by"))
        for one in bundle["tombstones"]
        if one["entity"] == entity
    }
