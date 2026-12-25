"""A number as a person writes it, read by a file, a setting and a rule (P-407)."""

from decimal import Decimal

import pytest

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
