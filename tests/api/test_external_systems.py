"""The fields of an external system (P-341, P-349): how far hirdir works with it, what it
identifies, the kinds of record it shows on, its vendor, its link and its short name."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api import test_cli
from tests.api.inventory import API, Maker, errors
from tests.api.test_files import Files, counts, table

# The fixture that runs `hirdir` against the test client.
run = test_cli.run
SYSTEMS = "/external-systems"
BUILDING = "https://building.example/detail/{external_id}"


@pytest.fixture
def desk(client: TestClient, admin: dict[str, str]) -> Maker:
    """An Admin, who alone changes what a system identifies."""
    return Maker(client, admin)


@pytest.fixture
def files(client: TestClient, inventory: dict[str, str]) -> Files:
    return Files(client, inventory)


def _change(make: Maker, system: dict[str, Any], expect: int = 200, **fields: Any) -> Any:
    now = make.get(f"{SYSTEMS}/{system['hid']}")
    body = {"row_version": now["row_version"], **fields}
    return make.patch(f"{SYSTEMS}/{system['hid']}", body, expect)


def _last(make: Maker, system: dict[str, Any]) -> dict[str, Any]:
    """What the latest event of a system changed, by field."""
    event = make.audit(record_type="external_system", record_hid=system["hid"])[0]
    return {one["field"]: (one["old"], one["new"]) for one in event["changes"]}


# --- what a system is made with ------------------------------------------------------


def test_a_system_made_with_its_name_alone_is_general_and_shows_on_nothing(make: Maker) -> None:
    vault = make.post(SYSTEMS, {"name": "Config Vault"})
    assert {
        name: vault[name]
        for name in (
            "short_name",
            "integration",
            "identifies",
            "shows_on",
            "vendor_hid",
            "vendor",
            "link_template",
        )
    } == {
        "short_name": "config-vault",
        "integration": "general",
        "identifies": "node",
        "shows_on": [],
        "vendor_hid": None,
        "vendor": None,
        "link_template": None,
    }
    made = _last(make, vault)
    assert made["short_name"] == (None, "config-vault")
    assert made["integration"] == (None, "general")
    assert made["identifies"] == (None, "node")


def test_every_field_of_a_system_is_given_and_changed_and_audited(make: Maker) -> None:
    carrier = make.vendor("Example Carrier")
    portal = make.post(
        SYSTEMS,
        {
            "name": "Carrier portal",
            "short_name": "portal",
            "integration": "linked",
            "shows_on": ["vendors", "circuits"],
            "vendor_hid": carrier["hid"],
            "link_template": "https://carrier.example/portal/{carrier_circuit_id}",
        },
    )
    assert (portal["short_name"], portal["integration"], portal["vendor"]) == (
        "portal",
        "linked",
        "Example Carrier",
    )
    # In one order, however they were given, so that the same kinds are no change.
    assert portal["shows_on"] == ["circuits", "vendors"]
    same = _change(make, portal, shows_on=["vendors", "circuits", "vendors"])
    assert same["row_version"] == portal["row_version"]
    changed = _change(make, portal, shows_on=None, vendor_hid=None, link_template=None)
    assert (changed["shows_on"], changed["vendor"], changed["link_template"]) == ([], None, None)
    assert _last(make, portal) == {
        "shows_on": (["circuits", "vendors"], []),
        "vendor_hid": (carrier["hid"], None),
        "link_template": ("https://carrier.example/portal/{carrier_circuit_id}", None),
    }


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("integration", "deep"),
        ("identifies", "person"),
        ("shows_on", ["items", "contracts"]),
        ("vendor_hid", "0199a0b0-0000-7000-8000-000000000000"),
    ],
)
def test_a_value_a_system_cannot_have_is_refused_at_its_field(
    make: Maker, field: str, value: Any
) -> None:
    refused = make.post(SYSTEMS, {"name": "X-Watch", field: value}, 422)
    assert any(name.startswith(field) for name in errors(refused))


# --- the short name ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "short"),
    [
        ("NetWatch", "netwatch"),
        ("  Config   Vault (East) ", "config-vault-east"),
        ("A" + "b" * 60, "a" + "b" * 39),
        # None can be worked out of these: one letter, and a digit first.
        ("Q", None),
        ("3rd Eye", None),
        ("監視", None),
    ],
)
def test_the_short_name_is_worked_out_from_the_name(
    make: Maker, name: str, short: str | None
) -> None:
    assert make.post(SYSTEMS, {"name": name})["short_name"] == short


def test_a_short_name_that_is_taken_is_left_blank_and_refused_where_it_is_given(
    make: Maker,
) -> None:
    first = make.post(SYSTEMS, {"name": "Config Vault"})
    second = make.post(SYSTEMS, {"name": "Config-Vault"})
    assert second["short_name"] is None
    refused = make.post(SYSTEMS, {"name": "Third", "short_name": "config-vault"}, 409)
    assert "Config Vault" in errors(refused)["short_name"]
    assert refused["existing"]["hid"] == first["hid"]
    assert "short_name" in errors(_change(make, second, 409, short_name="config-vault"))
    assert _change(make, second, short_name="vault-2")["short_name"] == "vault-2"
    # It stays as it is while the name changes.
    assert _change(make, first, name="Archive")["short_name"] == "config-vault"


def test_a_short_name_worked_out_is_not_the_name_of_another_system(
    make: Maker, files: Files
) -> None:
    """Net-Watch would be net-watch, which is how a report names the system of that name:
    it would then name two, and be refused until it gave the HID."""
    first = make.post(SYSTEMS, {"name": "net-watch", "short_name": "nw"})
    second = make.post(SYSTEMS, {"name": "Net Watch"})
    assert second["short_name"] is None
    preview = files.preview("items", "hostname\nsite2-sw-01\n", system="net-watch")
    assert preview["job"]["system_hid"] == first["hid"]


@pytest.mark.parametrize("short", ["a", "Vakr", "2go", "-x", "a_b", "a b", "a" * 41, "ünit"])
def test_a_short_name_is_lower_case_letters_digits_and_hyphens(make: Maker, short: str) -> None:
    refused = make.post(SYSTEMS, {"name": "NetWatch", "short_name": short}, 422)
    assert "short_name" in errors(refused)


def test_a_registered_system_has_a_short_name(make: Maker) -> None:
    refused = make.post(SYSTEMS, {"name": "3rd Eye", "integration": "registered"}, 422)
    assert set(errors(refused)) == {"short_name"}
    eye = make.post(SYSTEMS, {"name": "3rd Eye", "short_name": "eye", "integration": "registered"})
    assert "short_name" in errors(_change(make, eye, 422, short_name=None))
    make.post(SYSTEMS, {"name": "Config Vault"})
    taken = make.post(SYSTEMS, {"name": "Config-Vault", "integration": "registered"}, 422)
    assert "short_name" in errors(taken)
    # One that is general may have none, and is given one as it is made registered.
    plain = make.post(SYSTEMS, {"name": "4th Eye"})
    assert "short_name" in errors(_change(make, plain, 422, integration="registered"))
    made = _change(make, plain, short_name="fourth-eye", integration="registered")
    assert (made["integration"], made["short_name"]) == ("registered", "fourth-eye")


def test_a_system_is_named_by_its_short_name_in_a_file(make: Maker, files: Files) -> None:
    make.post(SYSTEMS, {"name": "The Watch", "short_name": "vakr", "integration": "registered"})
    make.item(name="sw-1")
    files.load("registrations", "system,item\nvakr,sw-1\n")
    assert [one["system"]["name"] for one in make.get("/registrations")["items"]] == ["The Watch"]


# --- how far hirdir works with it ----------------------------------------------------


def test_a_registered_system_shows_on_items_and_groups_at_least(make: Maker) -> None:
    watch = make.post(SYSTEMS, {"name": "NetWatch", "integration": "registered"})
    assert watch["shows_on"] == ["items", "device_groups"]
    more = _change(make, watch, shows_on=["sites"])
    assert more["shows_on"] == ["items", "device_groups", "sites"]
    linked = make.post(
        SYSTEMS, {"name": "Map", "integration": "linked", "shows_on": ["circuits", "items"]}
    )
    assert linked["shows_on"] == ["items", "circuits"]
    raised = _change(make, linked, integration="registered")
    assert raised["shows_on"] == ["items", "device_groups", "circuits"]
    # Lowered again, it keeps the kinds it showed on, which a person takes away.
    assert _change(make, linked, integration="linked")["shows_on"] == raised["shows_on"]
    assert _change(make, linked, shows_on=["circuits"])["shows_on"] == ["circuits"]


def test_the_integration_is_not_lowered_while_a_record_is_registered(make: Maker) -> None:
    watch = make.post(SYSTEMS, {"name": "NetWatch", "integration": "registered"})
    kept = [
        make.post(
            "/registrations", {"system_hid": watch["hid"], "item_hid": make.item(name=name)["hid"]}
        )
        for name in ("sw-1", "sw-2")
    ]
    for level in ("general", "linked"):
        refused = errors(_change(make, watch, 422, integration=level))
        assert "2 records" in refused["integration"]
    for one in kept[:1]:
        make.patch(f"/registrations/{one['hid']}", {"row_version": 1, "status": "removed"})
    assert "1 record " in errors(_change(make, watch, 422, integration="linked"))["integration"]
    make.patch(f"/registrations/{kept[1]['hid']}", {"row_version": 1, "status": "removed"})
    assert _change(make, watch, integration="linked")["integration"] == "linked"


# --- what it identifies --------------------------------------------------------------


def test_what_a_system_identifies_comes_from_its_kind_and_is_an_admins_to_change(
    make: Maker, desk: Maker, viewer: dict[str, str], client: TestClient
) -> None:
    of = {
        kind: make.post(SYSTEMS, {"name": kind, "kind": kind})
        for kind in ("cloud_service", "sdn_controller", "monitoring")
    }
    assert {kind: one["identifies"] for kind, one in of.items()} == {
        "cloud_service": "hardware",
        "sdn_controller": "hardware",
        "monitoring": "node",
    }
    # What the kind gives may be said; anything else is an Admin's.
    said = {"name": "Cloud", "kind": "cloud_service", "identifies": "hardware"}
    assert make.post(SYSTEMS, said)["identifies"] == "hardware"
    refused = make.post(
        SYSTEMS, {"name": "Odd", "kind": "monitoring", "identifies": "hardware"}, 403
    )
    assert "identifies" in refused["detail"]
    watch = of["monitoring"]
    _change(make, watch, 403, identifies="hardware")
    assert _change(make, watch, identifies="node", notes="Ours.")["notes"] == "Ours."
    assert _change(desk, watch, identifies="hardware")["identifies"] == "hardware"
    assert _last(make, watch) == {"identifies": ("node", "hardware")}
    # Once changed it stays through a change of the kind, and one that says it again.
    moved = _change(make, watch, kind="dns", identifies="hardware")
    assert (moved["kind"], moved["identifies"]) == ("dns", "hardware")
    # What its kind gives is said by name, and is then a change like any other. Null is no
    # value, and is refused as blank, as in every PATCH (P-373 (7)).
    assert "identifies" in errors(_change(desk, watch, 422, identifies=None))
    _change(make, watch, 403, identifies="node")
    assert _change(desk, watch, identifies="node")["identifies"] == "node"
    made = desk.post(SYSTEMS, {"name": "Odd", "kind": "monitoring", "identifies": "hardware"})
    assert made["identifies"] == "hardware"
    body = {"row_version": 1, "notes": "x"}
    path = f"{API}{SYSTEMS}/{made['hid']}"
    assert client.patch(path, json=body, headers=viewer).status_code == 403


# --- the link ------------------------------------------------------------------------


def test_a_link_template_is_an_address_with_the_placeholders_there_are(make: Maker) -> None:
    every = (
        "https://x.example/{hid}/{name}/{external_id}?h={hostname}&f={fqdn}&s={serial_number}"
        "&a={asset_tag}&p={pid}&c={code}&e={enterprise_circuit_id}&k={carrier_circuit_id}"
    )
    made = make.post(SYSTEMS, {"name": "All", "link_template": every})
    assert made["link_template"] == every
    for template in (
        "building.example/{hid}",
        "javascript:alert({hid})",
        "https://x.example/{hid} {name}",
        "https://x.example/<{hid}>",
        "https://x.example/" + "a" * 2000,
        "{hid}",
    ):
        refused = make.post(SYSTEMS, {"name": "X", "link_template": template}, 422)
        assert "link_template" in errors(refused), template
        # A person reads it beside the form, and not the name of the field.
        assert "link_template" not in refused["detail"], template
    unknown = make.post(SYSTEMS, {"name": "X", "link_template": "https://x.example/{serial}"}, 422)
    assert unknown["detail"] == "the link is not acceptable"
    assert "{serial}" in errors(unknown)["link_template"]
    assert "{serial_number}" in errors(unknown)["link_template"]
    for broken in ("{", "}", "{hid", "{}", "{{hid}}", "{ hid }", "{Hid}"):
        refused = make.post(
            SYSTEMS, {"name": "X", "link_template": f"https://x.example/{broken}"}, 422
        )
        assert "link_template" in errors(refused), broken


def test_a_link_takes_what_a_kind_the_system_shows_on_has(make: Maker) -> None:
    """A placeholder that no kind of `shows_on` has would give a link on no record."""
    code = "https://x.example/{code}"
    linked = {"name": "Floors", "integration": "linked", "link_template": code}
    refused = errors(make.post(SYSTEMS, {**linked, "shows_on": ["items", "circuits"]}, 422))
    assert list(refused) == ["link_template"]
    assert refused["link_template"] == (
        "{code} is a value of regions, sites and locations, which the system does not show "
        "on: take it out, or change what the system shows on"
    )
    floors = make.post(SYSTEMS, {**linked, "shows_on": ["items", "sites"]})
    # A change that leaves it with no such kind is refused likewise, and one of a vendor's:
    # a vendor's system shows on no place.
    assert list(errors(_change(make, floors, 422, shows_on=["items"]))) == ["link_template"]
    vendor = make.vendor("Maker")
    assert list(errors(_change(make, floors, 422, vendor_hid=vendor["hid"]))) == ["link_template"]
    _change(make, floors, shows_on=["items"], link_template="https://x.example/{serial_number}")
    # The site of a device is of items and groups, as any value of theirs is.
    device = {"integration": "linked", "link_template": "https://{fqdn}/"}
    body = {"name": "Device", **device, "shows_on": ["circuits", "sites"]}
    assert list(errors(make.post(SYSTEMS, body, 422))) == ["link_template"]
    make.post(SYSTEMS, {**body, "shows_on": ["device_groups"]})
    # A general system shows on nothing, and one that shows on nothing yet has no such kind.
    make.post(SYSTEMS, {"name": "Wiki", "link_template": code})
    make.post(SYSTEMS, {"name": "Later", "integration": "linked", "link_template": code})


def test_a_link_goes_to_the_system_or_to_the_device_itself_and_nowhere_else(make: Maker) -> None:
    for template in (
        "https://{name}/",
        "https://{external_id}/",
        "https://{serial_number}.example.net/",
        "https://tool.example.net{name}/x",
        "https://tool.example.net:{code}/",
        "https://{hostname}:{asset_tag}/",
        "https://{hostname}{fqdn}/",
        "https://{hostname}.{name}/",
        "https://{hostname}example.net/",
        "https://{hostname}./",
        "https://{hostname}..example.net/",
        "https://{hostname}.-example.net/",
        # What a browser reads as an IP address, or as the reader's own computer.
        "https://{hostname}.1/",
        "https://{hostname}.example.0x7F:8443/",
        "https://{hostname}.0x/",
        "https://{hostname}.localhost/",
        "https://{hostname}.LOCALHOST:8443/",
        "https://tool.{hostname}/",
        "https://{fqdn}.example.net/",
        "https://{fqdn}:/",
        "https://{fqdn}:0/",
        "https://{fqdn}:65536/",
        "https://{fqdn}:8443x/",
        "https://{hostname}@tool.example.net/",
        "https://{hostname}.example.net\\{name}/",
        "https://{fqdn}\\@tool.example.net/",
        "https://{Fqdn}/",
        "https://a@{name}/",
        "https://tool.example.net@198.51.100.7/{hid}",
        "https:///{name}",
        "https://?to={name}",
        "https://\\{name}/",
        "https://#{hid}",
    ):
        refused = make.post(SYSTEMS, {"name": "X", "link_template": template}, 422)
        assert errors(refused)["link_template"] == (
            "the site, between // and the next /, is written out, or is the device's own: "
            "{fqdn}, {hostname}, or {hostname} and a domain, as {hostname}.mgmt.example.net, "
            "with a port after it or none. It holds nothing else of the record, and no @"
        ), template
    for template in (
        "https://tool.example.net?to={name}",
        "https://tool.example.net:8443/{name}",
        "https://{fqdn}",
        "https://{fqdn}/",
        "https://{fqdn}:8443/status?of={name}",
        "http://{hostname}:65535#top",
        "https://{hostname}.mgmt.example.net",
        "https://{hostname}.mgmt-2.example.net:8443/ui/{serial_number}",
        "https://{hostname}.1a.example.net/",
        # What is written out is the site that whoever wrote it means.
        "https://192.0.2.10:8443/{name}",
    ):
        made = make.post(SYSTEMS, {"name": template, "link_template": template})
        assert made["link_template"] == template


# --- the list and the file -----------------------------------------------------------


def test_the_list_is_filtered_and_sorted_by_the_new_fields(make: Maker) -> None:
    maker = make.vendor("Maker")
    make.post(SYSTEMS, {"name": "Wiki"})
    make.post(
        SYSTEMS,
        {
            "name": "Support",
            "integration": "linked",
            "vendor_hid": maker["hid"],
            "shows_on": ["items"],
            "link_template": "https://support.example/{serial_number}",
        },
    )
    make.post(SYSTEMS, {"name": "Cloud", "kind": "cloud_service", "integration": "registered"})

    def found(**params: Any) -> list[str]:
        return [one["name"] for one in make.get(SYSTEMS, **params)["items"]]

    assert found(filter="integration:eq:linked") == ["Support"]
    assert found(filter="integration:in:linked,registered") == ["Cloud", "Support"]
    assert found(filter="identifies:eq:hardware") == ["Cloud"]
    assert found(filter="short_name:eq:wiki") == ["Wiki"]
    assert found(filter=f"vendor_hid:eq:{maker['hid']}") == ["Support"]
    assert found(filter="vendor.name:eq:Maker") == ["Support"]
    assert found(filter="link_template:contains:support.example") == ["Support"]
    assert found(sort="-short_name") == ["Wiki", "Support", "Cloud"]
    assert found(sort="integration,name") == ["Wiki", "Support", "Cloud"]
    assert found(sort="vendor.name")[0] == "Support"
    assert len(found(sort="shows_on,identifies")) == 3


def test_a_file_carries_every_field_of_a_system(make: Maker, files: Files, desk: Maker) -> None:
    carrier = make.vendor("Example Carrier")
    made = make.post(
        SYSTEMS,
        {
            "name": "Carrier portal",
            "short_name": "portal",
            "integration": "linked",
            "shows_on": ["circuits", "vendors"],
            "vendor_hid": carrier["hid"],
            "link_template": "https://carrier.example/portal/{carrier_circuit_id}",
        },
    )
    desk.post(SYSTEMS, {"name": "Odd", "identifies": "hardware"})
    text = files.export("external_systems")
    portal = next(one for one in table(text) if one["name"] == "Carrier portal")
    assert {
        name: portal[name]
        for name in ("short_name", "integration", "identifies", "vendor", "shows_on")
    } == {
        "short_name": "portal",
        "integration": "linked",
        "identifies": "node",
        "vendor": "Example Carrier",
        "shows_on": "circuits;vendors",
    }
    assert portal["link_template"] == made["link_template"]
    # It loads back as it was, what an Admin said of a system included.
    assert counts(files.preview("external_systems", text)["job"]) == (0, 0, 2, 0)
    files.load(
        "external_systems",
        "name,integration,shows_on,vendor,link_template\n"
        "Building desk,linked,sites;locations,,https://building.example/detail/{external_id}\n"
        "Carrier portal,,!clear,!clear,\n",
    )
    found = {one["name"]: one for one in make.get(SYSTEMS)["items"]}
    assert found["Building desk"]["shows_on"] == ["sites", "locations"]
    assert found["Building desk"]["short_name"] == "building-desk"
    assert (found["Carrier portal"]["shows_on"], found["Carrier portal"]["vendor"]) == ([], None)
    rejected = files.preview(
        "external_systems",
        "name,identifies,vendor,shows_on\nA1,hardware,,\nA2,,Nobody,\nA3,,,contracts\n",
    )["rows"]
    assert ["identifies" in rejected[0]["reasons"][0]["message"], rejected[0]["outcome"]] == [
        True,
        "rejected",
    ]
    assert [one["reasons"][0]["field"] for one in rejected[1:]] == ["vendor", "shows_on"]


def test_the_rows_that_give_a_short_name_are_worked_before_those_that_do_not(
    make: Maker, files: Files
) -> None:
    # As an export has them: the first has none, since the second had it first. Worked in
    # the order of the file, the first would be given what the second says.
    rows = [
        {"name": "Config Vault", "integration": "general"},
        {"name": "Config-Vault", "short_name": "config-vault", "integration": "registered"},
    ]
    envelope = json.loads(files.export("external_systems", format="json"))
    files.load("external_systems", {**envelope, "records": rows})
    found = {one["name"]: one["short_name"] for one in make.get(SYSTEMS)["items"]}
    assert found == {"Config Vault": None, "Config-Vault": "config-vault"}


# --- a text that names two -----------------------------------------------------------


def test_a_text_that_is_ones_name_and_anothers_short_name_names_neither(
    run: Any, make: Maker, files: Files
) -> None:
    first = make.post(
        SYSTEMS, {"name": "Core", "short_name": "core-watch", "integration": "registered"}
    )
    second = make.post(
        SYSTEMS, {"name": "Net Watch", "short_name": "core", "integration": "registered"}
    )
    item = make.item(hostname="site2-sw-01")
    said = "core is the name of Core and the short name of Net Watch: give the HID of the one meant"

    for params in ({"system": "core"}, {"system": " Core "}):
        refused = files.preview("items", "hostname\nsite2-sw-01\n", 422, **params)
        assert errors(refused)["system"].casefold() == said.casefold()
    bundle = make.get("/exports/netops", 422, audience="core")
    assert errors(bundle)["audience"] == said
    for mode in ("upsert", "update"):
        preview = files.preview("registrations", "system,item\ncore,site2-sw-01\n", mode=mode)
        assert preview["rows"][0]["reasons"] == [{"field": "system", "message": said}]
    entered = files.preview(
        "external_ids", "system,record_type,record,external_id\ncore,item,site2-sw-01,7\n"
    )
    assert entered["rows"][0]["reasons"] == [{"field": "system", "message": said}]
    asked = run("items", "set", "site2-sw-01", "--register", "core", expect=4)
    assert "more than one external system answers to core" in asked.output
    assert first["hid"] in asked.output
    assert second["hid"] in asked.output
    # What names one of them alone still does, and one whose own two are the same.
    for text in ("core-watch", "net watch", first["hid"], second["hid"]):
        files.preview("items", "hostname\nsite2-sw-01\n", system=text)
    make.post(SYSTEMS, {"name": "vakr", "short_name": "vakr"})
    files.preview("items", "hostname\nsite2-sw-01\n", system="vakr")

    # An export names a system by a text that finds it alone, and so loads back.
    for system in (first, second):
        make.post("/registrations", {"system_hid": system["hid"], "item_hid": item["hid"]})
    written = files.export("registrations", own_values=True)
    assert {row["system"] for row in table(written)} == {first["hid"], "Net Watch"}
    assert files.preview("registrations", written)["job"]["unchanged"] == 2
