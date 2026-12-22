"""Words that many refusals share, said once (P-290)."""

from hirdir.api.problems import shape_words
from hirdir.domain.errors import counted, with_article
from hirdir.domain.purchases import arrivals


def test_a_kind_takes_a_or_an_as_it_is_said() -> None:
    assert [with_article(kind) for kind in ("tag", "owner", "item", "user")] == [
        "a tag",
        "an owner",
        "an item",
        "a user",
    ]


def test_a_count_of_one_is_said_of_one() -> None:
    """The refusals and the command line said "1 items", and "1 addresses are" (P-397)."""
    assert [counted(count, "item") for count in (0, 1, 2)] == ["0 items", "1 item", "2 items"]
    assert [counted(count, "address") for count in (1, 2)] == ["1 address", "2 addresses"]
    assert arrivals(1) == "1 item has arrived on this line"
    assert arrivals(2) == "2 items have arrived on this line"


def test_a_fault_of_shape_is_said_in_the_words_of_a_rule() -> None:
    def said(kind: str, **ctx: object) -> str:
        return shape_words({"type": kind, "msg": "the library's words", "ctx": ctx, "input": 1})

    assert said("missing") == "required"
    assert said("bool_type") == "true or false"
    assert said("string_too_short", min_length=1) == "required"
    assert said("string_too_short", min_length=8) == "at least 8 characters"
    assert said("string_too_long", max_length=1000) == "at most 1,000 characters"
    assert said("too_long", max_length=5000) == "a list of at most 5,000"
    assert said("less_than_equal", le=1000) == "at most 1000"
    assert said("literal_error", expected="'draft', 'active' or 'retired'") == (
        "one of draft, active, retired"
    )
    # Null where a value is needed: "required", or "true or false" for a yes or no.
    assert shape_words({"type": "string_type", "msg": "", "input": None}) == "required"
    assert shape_words({"type": "bool_type", "msg": "", "input": None}) == "true or false"
    # A fault no rule names keeps its own words.
    assert said("uuid_version") == "the library's words"
