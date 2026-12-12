"""A long answer read as of one moment, whatever is changed while it is read (P-352)."""

from sqlalchemy import func, select

from hirdir.config import Config
from hirdir.db import dialect
from hirdir.db.engine import make_engine, make_sessions
from hirdir.db.models import Vendor


def _vendors(db) -> int:
    return db.scalar(select(func.count()).select_from(Vendor)) or 0


def _add(sessions, name: str) -> None:
    with sessions() as other:
        other.add(Vendor(name=name, name_key=name.casefold()))
        other.commit()


def test_what_is_read_as_one_is_as_it_was_at_the_first_statement(config: Config) -> None:
    engine = make_engine(config.database_url)
    sessions = make_sessions(engine)
    with sessions() as plain:
        # A session of SQLite reads each statement as of its own moment.
        assert _vendors(plain) == 0
        _add(sessions, "Cisco")
        assert _vendors(plain) == 1
    with sessions() as db:
        dialect.read_as_one(db)
        assert _vendors(db) == 1
        # Nobody who writes waits for it.
        _add(sessions, "Juniper")
        assert _vendors(db) == 1
    # It ends with the session, and the connection is as any other from then on.
    with sessions() as after:
        assert _vendors(after) == 2
        _add(sessions, "Fluke Networks")
        assert _vendors(after) == 3
    engine.dispose()
