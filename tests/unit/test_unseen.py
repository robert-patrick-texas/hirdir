"""The characters that cannot be seen, which no text takes since 0.9.27 (P-390)."""

from types import SimpleNamespace
from unicodedata import category

import pytest
from sqlalchemy import String, Text

from hirdir.db.models import Base, Bookkeeping
from hirdir.domain import records
from hirdir.domain.errors import Invalid

# The characters that vakr refuses in a name, each range of them, as its `hidden_problem`
# gave them on 2026-12-18 with Unicode 17: one name with any of them in a bundle stops
# every pull of it. A later Unicode may add a control or a character of format.
REFUSED = (
    (0x0000, 0x001F), (0x007F, 0x009F), (0x00AD, 0x00AD), (0x034F, 0x034F), (0x0600, 0x0605),
    (0x061C, 0x061C), (0x06DD, 0x06DD), (0x070F, 0x070F), (0x0890, 0x0891), (0x08E2, 0x08E2),
    (0x115F, 0x1160), (0x17B4, 0x17B5), (0x180B, 0x180F), (0x200B, 0x200F), (0x2028, 0x202E),
    (0x2060, 0x206F), (0x2800, 0x2800), (0x3164, 0x3164), (0xD800, 0xDFFF), (0xFE00, 0xFE0F),
    (0xFEFF, 0xFEFF), (0xFFA0, 0xFFA0), (0xFFF0, 0xFFFB), (0x110BD, 0x110BD),
    (0x110CD, 0x110CD), (0x13430, 0x1343F), (0x1BCA0, 0x1BCA3), (0x1D159, 0x1D159),
    (0x1D173, 0x1D17A), (0xE0000, 0xE0FFF),
)  # fmt: skip


def test_the_characters_refused_are_those_vakr_refuses_in_a_name() -> None:
    wanted = {code for low, high in REFUSED for code in range(low, high + 1)}
    found = {code for code in range(0x110000) if records.unseen(chr(code))}
    assert wanted - found == set()
    added = {code for code in found - wanted if category(chr(code)) not in ("Cc", "Cf")}
    assert added == set()


def test_a_long_text_keeps_its_line_breaks_and_tabs_and_no_other() -> None:
    kept = {code for code in range(0x110000) if not records.unseen(chr(code), lines=True)}
    seen = {code for code in range(0x110000) if not records.unseen(chr(code))}
    assert kept - seen == {ord("\n"), ord("\r"), ord("\t")}


def test_the_long_texts_are_the_columns_of_long_text() -> None:
    """A column of the kind Text is a long text by its name in every table, and no other
    column has such a name but the description of a cost line, which is one line."""
    long, short = set(), set()
    for mapper in Base.registry.mappers:
        if not issubclass(mapper.class_, Bookkeeping):
            continue
        for column in mapper.columns:
            if isinstance(column.type, Text):
                long.add(column.name)
            elif isinstance(column.type, String) and column.name in records.LONG_TEXTS:
                short.add(f"{column.table.name}.{column.name}")
    assert long - {"access_code_hash"} == records.LONG_TEXTS
    assert short == {"circuit_costs.description"}


def test_a_text_is_refused_at_its_field_unless_the_record_holds_it() -> None:
    record = SimpleNamespace(name="sw\u200b1", pid_aliases=["SW\u200b48"])
    with pytest.raises(Invalid) as refused:
        records.clean(" sw\u200b1 ", "name")
    assert refused.value.fields == {"name": "holds a character that cannot be seen"}
    assert records.clean(" sw\u200b1 ", "name", record) == "sw\u200b1"
    assert records.clean("SW\u200b48", "pid_aliases", record) == "SW\u200b48"
    for name, text in (("name", "sw\u200b2"), ("hostname", "sw\u200b1"), ("pid_aliases", "\u200b")):
        with pytest.raises(Invalid):
            records.clean(text, name, record)
    # What is at either end and takes space is taken off, as ever: a line break among it.
    assert records.clean("\n sw1\u2028\t", "name") == "sw1"
    assert records.clean("one\r\n\ttwo", "notes") == "one\r\n\ttwo"
    with pytest.raises(Invalid):
        records.clean("one\ntwo", "name")
    with pytest.raises(Invalid):
        records.clean("one\x0btwo", "notes")
