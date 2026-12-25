"""A number as a person writes it, read by a file, a setting and a rule (P-407)."""

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError

from hirdir.api import circuit_schemas, records
from hirdir.domain import capacity, geography, settings
from hirdir.domain.errors import Invalid
from hirdir.io import columns
from hirdir.io.columns import Column

WHOLE = Column("quantity", "integer")
AMOUNT = Column("est_value", "money")
DEGREES = Column("latitude", "degrees")
SETTING = settings.SPECS["default_item_weight"]


@pytest.mark.parametrize("written", ["1_0", "_1", "1_", "1__0"])
def test_a_number_with_an_underscore_is_refused(written: str) -> None:
    for column, says in (
        (WHOLE, "a whole number"),
        (AMOUNT, "a number with at most two decimal places"),
        (DEGREES, "decimal degrees with at most six decimal places"),
    ):
        for read in (columns.from_cell, columns.from_json):
            with pytest.raises(columns.Unreadable) as refused:
                read(column, written)
            assert str(refused.value) == says
    with pytest.raises(Invalid) as invalid:
        SETTING.check(written)
    assert invalid.value.fields == {
        "value": "a number from 0 to 1000000, with at most two decimal places"
    }
    with pytest.raises(Invalid, match="the latitude is not valid"):
        geography._coordinates({"latitude": written}, {}, None)
    with pytest.raises(Invalid, match="demand is not valid"):
        capacity._figure("demand", written)


@pytest.mark.parametrize(
    ("written", "number"),
    [(" 12 ", 12), ("+12", 12), ("1.2e1", 12), ("\u0661\u0662", 12), ("12.50", 12.5)],
)
def test_every_other_way_of_writing_a_number_is_read_as_before(written: str, number: float) -> None:
    assert Decimal(columns.from_json(AMOUNT, written)) == Decimal(str(number))
    assert Decimal(columns.from_json(DEGREES, written)) == Decimal(str(number))
    assert SETTING.check(written) == number
    if written.strip("+ ").isdecimal():
        assert columns.from_json(WHOLE, written) == number
    else:
        with pytest.raises(columns.Unreadable):
            columns.from_json(WHOLE, written)


@pytest.mark.parametrize(
    "kind",
    [
        records.Money,
        records.Weight,
        records.Percent,
        records.Latitude,
        records.Longitude,
        records.Units,
        records.Share,
        circuit_schemas.Mbps,
        circuit_schemas.SignedMoney,
    ],
)
def test_every_decimal_of_a_request_refuses_an_underscore(kind: Any) -> None:
    reads = TypeAdapter(kind)
    assert reads.validate_python(" +1 ") == 1
    with pytest.raises(ValidationError) as refused:
        reads.validate_python("0_1")
    assert refused.value.errors()[0]["type"] == "decimal_parsing"


def _named(schema: Any) -> set[str]:
    """The names of the schemas that a part of the contract refers to."""
    if isinstance(schema, list):
        return {name for one in schema for name in _named(one)}
    if not isinstance(schema, dict):
        return set()
    here = {schema["$ref"].rpartition("/")[2]} if "$ref" in schema else set()
    return here.union(*(_named(one) for one in schema.values()))


def test_every_whole_number_of_a_request_refuses_an_underscore() -> None:
    """Each one that a person gives: `row_version` is only sent back as it was read."""
    contract = json.loads((Path(__file__).parents[2] / "contract" / "openapi.json").read_text())
    shapes = contract["components"]["schemas"]
    asked = _named([way.get("requestBody") for path in contract["paths"].values()
                    for way in path.values() if isinstance(way, dict)])  # fmt: skip
    while more := _named([shapes[name] for name in asked]) - asked:
        asked |= more
    checked = 0
    for name in sorted(asked):
        shape = getattr(records, name, None) or getattr(circuit_schemas, name, None)
        for field, says in shapes[name].get("properties", {}).items():
            kinds = [one.get("type") for one in [says, *says.get("anyOf", [])]]
            if "integer" not in kinds or field == "row_version":
                continue
            assert shape is not None, name
            with pytest.raises(ValidationError) as refused:
                shape.model_validate({field: "1_0"})
            found = {one["loc"]: one["type"] for one in refused.value.errors()}
            assert found.get((field,)) == "int_parsing", f"{name}.{field}"
            checked += 1
    assert checked
