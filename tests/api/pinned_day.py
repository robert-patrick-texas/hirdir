"""A fixed day for the tests that pin today's answers (P-370): every clock of hirdir, in
Python and in the database, reads the day the test names, and moves on from its noon in
the application's time zone as the real clock does, so that a wait still ends."""

from datetime import date, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from hirdir import clock

# The tables of cases that the Python tests and the web UI's tests share.
PINS = Path(__file__).resolve().parents[1] / "pins"


def fix(monkeypatch: pytest.MonkeyPatch, day: date) -> None:
    """Make `clock.now`, and so today in Python and in SQL, read `day`."""
    real = clock.now
    started = real()
    noon = datetime.combine(day, time(12), ZoneInfo(clock.DEFAULT_ZONE))
    monkeypatch.setattr(clock, "now", lambda: noon + (real() - started))
