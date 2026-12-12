"""The time zone of a site, and the one check of a zone's name (P-339, P-351)."""

import json

import pytest
from fastapi.testclient import TestClient

from hirdir.domain import settings
from hirdir.domain.errors import Invalid
from tests.api import test_cli
from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files, changes, counts, table

# The fixture that runs `hirdir` against the test client.
run = test_cli.run


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def set_zone(client: TestClient, admin: dict[str, str], zone: str) -> int:
    """Set the application's time zone, and return the status of the answer."""
    path = f"{API}/settings/time_zone"
    listed = client.get(f"{API}/settings", headers=admin).json()
    (version,) = (one["row_version"] for one in listed if one["key"] == "time_zone")
    body = {"row_version": version, "value": zone}
    return client.put(path, json=body, headers=admin).status_code


def test_one_check_finds_a_zone_as_the_list_spells_it() -> None:
    assert settings.checked_zone(" america/chicago ", "time_zone") == "America/Chicago"
    assert settings.checked_zone("UTC", "time_zone") == "UTC"
    for wrong in (
        "localtime",
        "Factory",
        "factory",
        "Mars/Olympus",
        "",
        "../etc/passwd",
        "/etc/localtime",
        "posix/America/Chicago",
        "posixrules",
        5,
        None,
    ):
        with pytest.raises(Invalid) as refused:
            settings.checked_zone(wrong, "zone")
        assert set(refused.value.fields) == {"zone"}, wrong


def test_the_setting_is_held_to_the_same_check(client: TestClient, admin: dict[str, str]) -> None:
    for wrong in ("localtime", "Factory"):
        assert set_zone(client, admin, wrong) == 422, wrong
    assert set_zone(client, admin, "europe/berlin") == 200
    listed = {one["key"]: one for one in client.get(f"{API}/settings", headers=admin).json()}
    assert listed["time_zone"]["value"] == "Europe/Berlin"


def test_a_site_has_a_zone_of_its_own_or_the_settings(
    client: TestClient, make: Maker, admin: dict[str, str]
) -> None:
    places = make.layout()
    path, room = f"/sites/{places['site']['hid']}", f"/locations/{places['room']['hid']}"
    site = make.get(path)
    assert site["time_zone"] is None
    assert site["effective"]["time_zone"] == {"value": "America/New_York", "source": "setting"}
    assert make.get(room)["effective"]["time_zone"] == {
        "value": "America/New_York",
        "source": "setting",
    }
    changed = make.patch(
        path, {"row_version": site["row_version"], "time_zone": " america/chicago "}
    )
    assert changed["time_zone"] == "America/Chicago"
    assert changed["effective"]["time_zone"] == {"value": "America/Chicago", "source": "own"}
    # A location has its site's. A region has none.
    (listed,) = make.get("/locations", filter="name:eq:Room 102")["items"]
    assert listed["effective"]["time_zone"] == {"value": "America/Chicago", "source": "site"}
    assert "effective" not in make.get(f"/regions/{places['central']['hid']}")
    (event, _) = make.audit(record_type="site", record_hid=site["hid"])
    assert event["changes"] == [{"field": "time_zone", "old": None, "new": "America/Chicago"}]

    for wrong in ("Mars/Olympus", "localtime", "EST!"):
        refused = make.patch(path, {"row_version": changed["row_version"], "time_zone": wrong}, 422)
        assert "the name of a time zone" in errors(refused)["time_zone"], wrong
    make.post(
        "/locations", {"name": "Annex", "site_hid": site["hid"], "time_zone": "America/Denver"}, 422
    )
    # Blank again, the zone is read from the setting, as that is changed.
    cleared = make.patch(path, {"row_version": changed["row_version"], "time_zone": ""})
    assert cleared["time_zone"] is None
    assert set_zone(client, admin, "Europe/Berlin") == 200
    for one in (path, room):
        assert make.get(one)["effective"]["time_zone"] == {
            "value": "Europe/Berlin",
            "source": "setting",
        }


def test_sites_are_filtered_and_sorted_by_their_zone(make: Maker) -> None:
    region = make.region("Americas")
    make.site("Site-1", region, time_zone="America/New_York")
    make.site("Site-2", region, time_zone="America/Chicago")
    make.site("Site-3", region)
    assert make.found("/sites", filter="time_zone:eq:america/chicago") == ["Site-2"]
    assert make.found("/sites", filter="time_zone:empty:true") == ["Site-3"]
    assert make.found("/sites", sort="time_zone") == ["Site-2", "Site-1", "Site-3"]


def test_a_file_of_sites_sets_the_zone_and_copies_no_setting_down(
    files: Files, make: Maker
) -> None:
    make.region("Americas")
    text = (
        "name,region,time_zone\n"
        "Site-1,Americas,america/chicago\n"
        "Site-2,Americas,\n"
        # The very zone it has from the setting: it says nothing new.
        "Site-3,Americas,America/New_York\n"
    )
    assert counts(files.load("sites", text)) == (3, 0, 0, 0)
    zones = {row["name"]: row["time_zone"] for row in make.get("/sites")["items"]}
    assert zones == {"Site-1": "America/Chicago", "Site-2": None, "Site-3": None}
    assert counts(files.preview("sites", text)["job"]) == (0, 0, 3, 0)

    # An export writes the zone of its own, or the one in force with where it is from.
    own = table(files.export("sites", sort=["name"], own_values=True))
    assert [row["time_zone"] for row in own] == ["America/Chicago", "", ""]
    in_force = files.export("sites", sort=["name"], include_sources=True)
    assert [(row["time_zone"], row["time_zone_source"]) for row in table(in_force)] == [
        ("America/Chicago", "own"),
        ("America/New_York", "setting"),
        ("America/New_York", "setting"),
    ]
    assert counts(files.preview("sites", in_force)["job"]) == (0, 0, 3, 0)

    wrong = files.preview("sites", "name,region,time_zone\nSite-1,Americas,Mars/Olympus\n")
    assert wrong["rows"][0]["reasons"][0]["field"] == "time_zone"
    cleared = files.preview("sites", "name,region,time_zone\nSite-1,Americas,!clear\n")
    assert changes(cleared["rows"][0]) == {"time_zone": ("America/Chicago", None)}


def test_the_command_line_shows_a_places_zone_and_where_it_is_from(run, make: Maker) -> None:
    site = make.layout()["site"]
    path = "Americas > Central > Site-2"

    def shown(level: str, place: str) -> list[str]:
        lines = run(level, "show", place).stdout.splitlines()
        return [line for line in lines if line.startswith("time_zone:")]

    said = f"{'time_zone:':<21}"
    assert shown("sites", path) == [f"{said}America/New_York (the setting time_zone)"]
    make.patch(f"/sites/{site['hid']}", {"row_version": 1, "time_zone": "America/Chicago"})
    assert shown("sites", path) == [f"{said}America/Chicago"]
    assert shown("locations", f"{path} > Building 1") == [f"{said}America/Chicago (from its site)"]
    assert shown("regions", "Americas > Central") == []
    # As JSON, beside the contacts and the shipping address in force.
    whole = json.loads(run("sites", "show", path, "--format", "json").stdout)["effective"]
    assert whole["time_zone"] == {"value": "America/Chicago", "source": "own"}
    assert "contacts" in whole
