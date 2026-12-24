"""How a list that people arrange is numbered (P-400)."""

from dataclasses import dataclass

import pytest

from hirdir.domain.ordering import by_tens, sharing


@dataclass
class Row:
    hid: str
    priority: int


def _numbers(stored: str, order: str) -> str:
    """The numbers of `order`, such as "cab", for a list stored as "a1 b1 c2"."""
    now = [Row(one[0], int(one[1:])) for one in stored.split()]
    held = {row.hid: row for row in now}
    found = sharing(now, [held[hid] for hid in order], "priority")
    return " ".join(f"{hid}{number}" for hid, number in zip(order, found, strict=True))


@pytest.mark.parametrize(
    ("stored", "order", "expected"),
    [
        # No tie: 1, 2, 3, whatever the numbers were.
        ("a1 b2 c3", "cab", "c1 a2 b3"),
        ("a5 b9 c20", "bac", "b1 a2 c3"),
        # A third moves past two that share one: they go on sharing.
        ("a1 b1 c2", "cab", "c1 a2 b2"),
        ("a1 b2 c2 d3", "bcad", "b1 c1 a2 d3"),
        # One of the two is moved: the tie ends.
        ("a1 b1", "ba", "b1 a2"),
        ("a1 b1 c2", "acb", "a1 c2 b3"),
        ("a1 b1 c2", "bac", "b1 a2 c3"),
        # Of three, the two that stay as they stood go on sharing.
        ("a1 b1 c1", "acb", "a1 c1 b2"),
        ("a1 b1 c1", "bca", "b1 c1 a2"),
        # Another put between the two ends it, as one of the two is moved past another.
        ("a1 b2 c2", "bac", "b1 a2 c3"),
    ],
)
def test_two_that_share_a_number_share_it_until_one_of_them_is_moved(
    stored: str, order: str, expected: str
) -> None:
    assert _numbers(stored, order) == expected


def test_a_list_of_choices_has_room_between_its_numbers() -> None:
    rows = [Row("a", 0), Row("b", 0), Row("c", 0)]
    assert by_tens(rows, rows[::-1], "sort") == [10, 20, 30]
