"""`hirdir admin` holds a code that is typed to the least length the setting says, and
makes its own codes whatever it says (P-295). A code of a person's choosing is typed on the
input, never on the command line: `--access-code` asks for it twice on a terminal, and
reads one line where the input is not one, as a pipe (P-382)."""

import io
import sys
from pathlib import Path

import pytest
from sqlalchemy import select
from typer.testing import CliRunner

from hirdir.auth import codes
from hirdir.cli.client import typed_code
from hirdir.cli.main import app
from hirdir.config import Config
from hirdir.db import migrate
from hirdir.db.engine import make_engine, make_sessions
from hirdir.db.models import User
from hirdir.domain import audit, settings
from tests.conftest import TerminalRunner

runner = CliRunner()


def _installed(tmp_path: Path, monkeypatch) -> Config:
    path = tmp_path / "config.toml"
    path.write_text('[server]\nlisten = "127.0.0.1:1"\nstate_dir = "."\n')
    monkeypatch.setenv("HIRDIR_CONFIG", str(path))
    config = Config(state_dir=tmp_path, listen="127.0.0.1:1")
    migrate.upgrade(config.database_url)
    return config


def _accepts(config: Config, username: str, code: str) -> bool:
    with make_sessions(make_engine(config.database_url))() as db:
        held = db.scalar(select(User.access_code_hash).where(User.username == username))
        return codes.verify(held, code)


def _usernames(config: Config) -> list[str]:
    with make_sessions(make_engine(config.database_url))() as db:
        return list(db.scalars(select(User.username).order_by(User.username)))


# A person made with a code of one's choosing, which the input gives.
MADE = ["admin", "create-user", "--role", "viewer", "--access-code", "ada"]


def test_create_user_refuses_a_typed_code_that_is_too_short_and_says_the_length(
    tmp_path: Path, monkeypatch
) -> None:
    config = _installed(tmp_path, monkeypatch)
    short = runner.invoke(app, MADE, input="eleven-char\n")
    assert short.exit_code == 4, short.output
    assert "the access code is too short: at least 12 characters" in short.output
    assert _usernames(config) == []

    made = runner.invoke(app, MADE, input="twelve-chars\n")
    assert made.exit_code == 0, made.output
    # A code that was typed is not printed back.
    assert "twelve-chars" not in made.output
    assert _accepts(config, "ada", "twelve-chars")


def test_reset_access_code_refuses_a_typed_code_that_is_too_short_and_changes_nothing(
    tmp_path: Path, monkeypatch
) -> None:
    config = _installed(tmp_path, monkeypatch)
    runner.invoke(app, MADE, input="twelve-chars\n")
    reset = ["admin", "reset-access-code", "--access-code", "ada"]
    short = runner.invoke(app, reset, input="short\n")
    assert short.exit_code == 4, short.output
    assert "the access code is too short: at least 12 characters" in short.output
    assert "every session" not in short.output
    assert _accepts(config, "ada", "twelve-chars")

    changed = runner.invoke(app, reset, input="thirteen-char\n")
    assert changed.exit_code == 0, changed.output
    assert "thirteen-char" not in changed.output
    assert _accepts(config, "ada", "thirteen-char")
    assert not _accepts(config, "ada", "twelve-chars")


@pytest.mark.parametrize("command", ["create-user", "reset-access-code"])
def test_a_pipe_gives_the_code_on_its_first_line_and_nothing_is_asked(
    tmp_path: Path, monkeypatch, command: str
) -> None:
    """One line of the input, its end left off; what follows it is not read as the code. A
    script gives the code so, and `ps` and the shell's history never see it. CliRunner
    turns a CRLF of its input into LF, so the CRLF of a real pipe is the next test's."""
    config = _installed(tmp_path, monkeypatch)
    if command == "reset-access-code":
        runner.invoke(app, ["admin", "create-user", "--role", "viewer", "ada"])
    given = ["admin", command, "--access-code", "ada"]
    if command == "create-user":
        given[2:2] = ["--role", "viewer"]
    done = runner.invoke(app, given, input="kim-lee-code-01\r\nkim-lee-code-02\n")
    assert done.exit_code == 0, done.output
    assert "Access code" not in done.output
    assert "access code:" not in done.output
    assert _accepts(config, "ada", "kim-lee-code-01")


def test_a_line_of_a_real_pipe_that_ends_in_crlf_gives_the_code_without_its_end(
    monkeypatch,
) -> None:
    """Python on Linux reads a pipe as it came, a CR before the LF too, as a file written on
    Windows ends its lines. The code is the line without either (P-382)."""
    piped = io.TextIOWrapper(io.BytesIO(b"kim-lee-code-01\r\nkim-lee-code-02\n"), newline="\n")
    monkeypatch.setattr(sys, "stdin", piped)
    assert typed_code("Access code", "Access code again") == "kim-lee-code-01"
    assert typed_code("Access code") == "kim-lee-code-02"


@pytest.mark.parametrize("command", ["create-user", "reset-access-code"])
def test_a_pipe_that_gives_no_code_is_refused_with_why_and_nothing_is_changed(
    tmp_path: Path, monkeypatch, command: str
) -> None:
    """The refusal says what is wrong at its field, as a client command does: an empty
    line, or a space at either end, is no code (P-382)."""
    config = _installed(tmp_path, monkeypatch)
    given = MADE
    if command == "reset-access-code":
        runner.invoke(app, MADE, input="twelve-chars\n")
        given = ["admin", "reset-access-code", "--access-code", "ada"]
    for typed in ("", "\n", " kim-lee-code-01\n"):
        refused = runner.invoke(app, given, input=typed)
        assert refused.exit_code == 4, refused.output
        assert refused.stderr.splitlines() == [
            "hirdir: the access code is not acceptable",
            "  access_code: must not be empty or begin or end with a space",
        ]
    if command == "create-user":
        assert _usernames(config) == []
    else:
        assert _accepts(config, "ada", "twelve-chars")


@pytest.mark.parametrize("command", ["create-user", "reset-access-code"])
def test_a_terminal_is_asked_for_the_code_twice_and_again_where_the_two_differ(
    tmp_path: Path, monkeypatch, command: str
) -> None:
    config = _installed(tmp_path, monkeypatch)
    if command == "reset-access-code":
        runner.invoke(app, ["admin", "create-user", "--role", "viewer", "ada"])
    given = ["admin", command, "--access-code", "ada"]
    if command == "create-user":
        given[2:2] = ["--role", "viewer"]
    typed = "kim-lee-code-01\nkim-lee-code-02\nkim-lee-code-03\nkim-lee-code-03\n"
    done = TerminalRunner().invoke(app, given, input=typed)
    assert done.exit_code == 0, done.output
    asked = [line for line in done.output.splitlines() if line.startswith("Access code")]
    assert asked == ["Access code: ", "Access code again: "] * 2
    assert "Error: The two entered values do not match." in done.output
    # Nothing typed is shown, nor printed back.
    assert "kim-lee-code" not in done.output
    assert _accepts(config, "ada", "kim-lee-code-03")


def test_a_code_given_after_the_option_as_before_is_a_mistake_of_usage(
    tmp_path: Path, monkeypatch
) -> None:
    """A script of 0.9.25, which gave the code on the command line, changes nothing."""
    config = _installed(tmp_path, monkeypatch)
    old = ["admin", "create-user", "--role", "viewer", "--access-code", "twelve-chars", "ada"]
    refused = runner.invoke(app, old, input="")
    assert refused.exit_code == 2, refused.output
    assert _usernames(config) == []
    runner.invoke(app, MADE, input="twelve-chars\n")
    for old in (
        ["admin", "reset-access-code", "--access-code", "thirteen-char", "ada"],
        ["admin", "reset-access-code", "ada", "--access-code", "thirteen-char"],
    ):
        refused = runner.invoke(app, old, input="")
        assert refused.exit_code == 2, refused.output
    assert _accepts(config, "ada", "twelve-chars")


def test_the_setting_holds_for_hirdir_admin_and_a_made_code_is_as_long_as_it_asks(
    tmp_path: Path, monkeypatch
) -> None:
    config = _installed(tmp_path, monkeypatch)
    with make_sessions(make_engine(config.database_url))() as db:
        settings.set_setting(db, audit.SYSTEM, settings.CODE_LENGTH_SETTING, 0, 20)
        db.commit()
    short = runner.invoke(app, MADE, input="twelve-chars\n")
    assert short.exit_code == 4, short.output
    assert "at least 20 characters" in short.output

    made = runner.invoke(app, ["admin", "create-user", "--no-role", "ada"])
    assert made.exit_code == 0, made.output
    code = made.output.split("access code: ")[1].splitlines()[0]
    # Made as long as the setting asks: five groups of four against 20 (P-300).
    assert len(code) == 24
    assert "ada holds no role, and cannot sign in until an Admin gives it one" in made.output
    assert _accepts(config, "ada", code)
    again = runner.invoke(app, ["admin", "reset-access-code", "ada"])
    assert again.exit_code == 0, again.output
    assert _accepts(config, "ada", again.output.split("access code: ")[1].splitlines()[0])


def test_reset_access_code_gives_a_retired_account_none(tmp_path: Path, monkeypatch) -> None:
    """A retired account is given no code by `hirdir admin` either, which comes to
    `set_access_code` with no route (P-296)."""
    from hirdir.domain import accounts

    config = _installed(tmp_path, monkeypatch)
    # Two Admins, so that retiring one leaves an Admin.
    for name in ("ada", "bo"):
        made = runner.invoke(app, ["admin", "create-user", "--role", "admin", name])
        assert made.exit_code == 0, made.output
    with make_sessions(make_engine(config.database_url))() as db:
        user = db.scalar(select(User).where(User.username == "ada"))
        assert user is not None
        accounts.retire_user(db, audit.SYSTEM, user.hid, None)
        db.commit()

    for typed in ([], ["--access-code"]):
        refused = runner.invoke(
            app, ["admin", "reset-access-code", *typed, "ada"], input="twelve-chars\n"
        )
        assert refused.exit_code == 4, refused.output
        assert "the account ada is retired and is given no access code" in refused.output
    with make_sessions(make_engine(config.database_url))() as db:
        assert db.scalar(select(User.access_code_hash).where(User.username == "ada")) is None
