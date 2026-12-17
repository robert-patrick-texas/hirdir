"""The reports on the examples, on a fixed day (P-378): the summary and the management
report by each grouping the Reports page offers, and what circuits cost by each grouping
the circuit pages offer, each row of each with what it counts; and the reports that read
the items as those do: the end of life, the capacity balance, a vendor's portfolio and the
tree of the places; and the other reports of the Reports page: the coverage, the
replacements and the addresses held more than once. Round 2 changes which tables a report
joins; a row lost or counted twice changes these answers. The examples carry dates of
their own, and what is in force on a day is read on the day of the table,
`tests/pins/example-reports.json`, through `clock.now`.
"""

import json
import shutil
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from hirdir.config import Config
from hirdir.db.engine import make_engine, make_sessions
from hirdir.io import circuit_costs, examples, reports
from tests.api import pinned_day
from tests.api.inventory import Maker
from tests.conftest import VIEWER_CODE, sign_in

PINNED = json.loads((pinned_day.PINS / "example-reports.json").read_text(encoding="utf-8"))
DAY = date.fromisoformat(PINNED["day"])


@pytest.fixture
def config(tmp_path: Path, migrated: Path) -> Config:
    """A configuration whose database holds the examples, loaded on the day of the table."""
    config = Config(state_dir=tmp_path, trusted_proxies=("testclient",))
    assert config.database_path is not None, "the tests run on SQLite"
    shutil.copyfile(migrated, config.database_path)
    engine = make_engine(config.database_url)
    with pytest.MonkeyPatch.context() as patch:
        pinned_day.fix(patch, DAY)
        with make_sessions(engine)() as db:
            examples.load(db, examples.folder())
    engine.dispose()
    return config


def _health(found: dict[str, int]) -> list[int]:
    return [found["good"], found["degraded"], found["failed"], found["unknown"]]


def _counted(one: dict[str, Any]) -> list[Any]:
    """Return what a summary counts of its items, or of a row's."""
    health = one["by_health"]
    return [
        one["items"],
        one["component_count"],
        one["managed_node_count"],
        one["support_weight"],
        [health["good"], health["degraded"], health["failed"], health["unknown"]],
    ]


def _valued(one: dict[str, Any]) -> list[Any]:
    """Return what the management report counts of its items, or of a row's."""
    return [one["items"], one["component_count"], one["est_value"], one["annual_support_cost"]]


def _costed(one: dict[str, Any]) -> list[Any]:
    """Return what the report of what circuits cost counts, in its totals or a row."""
    return [one["circuits"], one["cost"], one["monthly_cost"], one["annual_cost"]]


def _report(make: Maker, name: str, groupings: tuple[str, ...], counted: Any) -> dict[str, Any]:
    """Return the totals of a report and its rows by each grouping, each row by its label.
    The totals are the same whatever the grouping, and are read where none is asked."""
    path = f"/reports/{name}"
    whole = make.get(path)
    found = {
        f"{name} totals": counted(whole["totals"]),
        f"{name} rows": [[row["label"], *counted(row)] for row in whole["rows"]],
    }
    for by in groupings:
        rows = make.get(path, by=by)["rows"]
        found[f"{name} rows by {by}"] = [[row["label"], *counted(row)] for row in rows]
    return found


def _planning(make: Maker) -> dict[str, Any]:
    """Return what the reports that look ahead count of the items: the end of life, the
    capacity balance, the portfolio of one vendor and the tree of the places."""
    ended = make.get("/reports/end-of-life")
    capacity = make.get("/reports/capacity")
    (cisco,) = make.get("/vendors", filter="name:eq:Cisco")["items"]
    portfolio = make.get(f"/vendors/{cisco['hid']}/portfolio")
    tree = make.get("/geography/tree")
    measures = ("items", "component_count", "support_weight", "covered", "uncovered")

    def balanced(view: dict[str, Any]) -> list[Any]:
        parts = ("support_weight", "items_weight", "places_weight", "circuits_weight")
        return [*(view[part] for part in parts), view["demand"], view["supply"]]

    def nodes(found: list[dict[str, Any]]) -> list[list[Any]]:
        listed = []
        for node in found:
            listed.append([node["path"], node["items"], node["component_count"], node["planned"]])
            listed += nodes(node.get("children") or [])
        return listed

    return {
        "end-of-life dates": [
            [
                name,
                *(found[when][count] for when in found for count in ("items", "component_count")),
            ]
            for name, found in ended["dates"].items()
        ],
        "end-of-life by fiscal year": [
            [one["fiscal_year"], one["items"], one["component_count"]]
            for one in ended["by_fiscal_year"]
        ],
        "capacity": [balanced(capacity["active"]), balanced(capacity["with_drafts"])],
        "capacity demand by region": [
            [one["path"], one["support_weight"]] for one in capacity["active"]["demand_by_region"]
        ],
        "portfolio of Cisco totals": [portfolio["totals"][name] for name in measures],
        "portfolio of Cisco models": [
            [one["pid"], *(one[name] for name in measures)] for one in portfolio["models"]
        ],
        "geography tree": [
            [tree[part]["items"], tree[part]["component_count"]]
            for part in ("totals", "unplaced", "hidden")
        ],
        "geography tree places": nodes(tree["roots"]),
    }


def _lists(make: Maker) -> dict[str, Any]:
    """Return what the other reports of the Reports page count or list of the items: the
    coverage by contracts, by its sections; the replacements; and the addresses held more
    than once, with the names of their holders."""
    coverage = make.get("/reports/coverage")
    replaced = make.get("/reports/replacements", limit=500)
    twice = make.get("/reports/duplicates", limit=500)
    return {
        "coverage totals": coverage["totals"],
        "coverage sections": [
            [
                name,
                one["count"],
                [[model["pid"], model["count"]] for model in one["by_model"] or []],
            ]
            for name, one in coverage["sections"].items()
        ],
        "coverage lapsed contracts": coverage["lapsed_contracts"]["count"],
        "replacements": [
            [one["old_item"]["name"], one["new_item"]["name"], one["reason"], one["replaced_on"]]
            for one in replaced["items"]
        ],
        "replacements by reason": [[one["reason"], one["count"]] for one in replaced["by_reason"]],
        "addresses held more than once": [
            [
                one["address"],
                one["network"],
                one["count"],
                [held["name"] for held in one["holders"]],
            ]
            for one in twice["items"]
        ],
    }


def answered(make: Maker) -> dict[str, Any]:
    """Return what each report answers on the examples, by each grouping it offers."""
    summary = make.get("/reports/summary")["totals"]
    costs = make.get("/reports/circuit-costs")
    return {
        **_planning(make),
        **_lists(make),
        "summary by_condition": [
            [one["label"], one["items"], one["component_count"]] for one in summary["by_condition"]
        ],
        "summary by_kind": [
            [one["label"], one["items"], one["component_count"]] for one in summary["by_kind"]
        ],
        **_report(make, "summary", reports.SUMMARY_BY, _counted),
        **_report(make, "management", reports.MANAGEMENT_BY, _valued),
        "circuit-costs year": [
            costs["fiscal_year"],
            costs["starts_on"],
            costs["ends_on"],
            costs["as_of"],
        ],
        **_report(make, "circuit-costs", circuit_costs.BY, _costed),
    }


# Pins today's answer for 0.9.25 (P-370).
def test_the_reports_on_the_examples_count_each_row_once(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned_day.fix(monkeypatch, DAY)
    found = answered(Maker(client, sign_in(client, "vic", VIEWER_CODE)))
    assert found == {name: value for name, value in PINNED.items() if name not in ("about", "day")}
