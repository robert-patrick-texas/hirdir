"""`hirdir admin`: commands that run on the server and work on the database directly.

They exist because they must work before any account does. Everything else the CLI does
goes through the API.
"""

import contextlib
import fcntl
import hashlib
import os
import shutil
import signal
import socket
import sqlite3
import stat
import threading
import tomllib
from collections.abc import Generator, Iterable
from pathlib import Path
from typing import Annotated, BinaryIO, NamedTuple, TextIO

import typer
import uvicorn
from sqlalchemy import Engine, func, inspect, select, text
from sqlalchemy.orm import Session

from hirdir import clock
from hirdir import config as config_module
from hirdir.auth.roles import Role
from hirdir.cli.client import fail, field_lines, say, typed_code
from hirdir.config import Config
from hirdir.db import migrate as migrations
from hirdir.db.engine import SQLITE_PRAGMAS, make_engine, make_sessions
from hirdir.db.models import ReferenceFile
from hirdir.domain import accounts, audit, settings
from hirdir.domain import reset as reset_rules
from hirdir.domain.errors import DomainError, counted, no_such
from hirdir.io import background, examples
from hirdir.io import store as file_store
from hirdir.io.store import Store
from hirdir.memory import settle

DEV_CONFIG = '[server]\nstate_dir = "."\n'
# How many references a message names before it says how many more there are.
NAMED_IN_A_MESSAGE = 5
# The umask of hirdir.service, UMask= in its unit: what it writes in the state directory
# is for the hirdir user and its group alone.
SERVICE_UMASK = 0o027
# The lock that one backup or restore at a time holds, in the backup directory.
BACKUP_LOCK = "backup.lock"
# The file in the state directory that the server holds a lock on while it runs; the
# process of the background work holds `background.WORKER_LOCK` beside it (P-267).
SERVER_LOCK = "server.lock"

admin = typer.Typer(
    no_args_is_help=True,
    pretty_exceptions_enable=False,
    help="Commands that run on the server itself, as root or the hirdir user.",
)


def _fail(message: str, code: int = 1) -> typer.Exit:
    say(f"hirdir: {message}", err=True)
    return typer.Exit(code)


def _refused(error: DomainError) -> typer.Exit:
    """Say why a rule refused a change, and what is wrong at each field, as a client
    command says a refusal, and return the exit for it (P-382)."""
    return fail(str(error), 4, field_lines(str(error), getattr(error, "fields", {}).items()))


def _become_owner_of(directory: Path) -> None:
    """When run as root, carry on as the user that owns directory.

    The service runs as an unprivileged user. A file that root created in the state
    directory would be one the service could not write, so root steps down first.
    """
    if os.geteuid() != 0 or not directory.is_dir():
        return
    owner = directory.stat()
    if owner.st_uid != 0:
        os.setgroups([])
        os.setgid(owner.st_gid)
        os.setuid(owner.st_uid)


def _load() -> Config:
    config = config_module.load()
    _become_owner_of(config.state_dir)
    try:
        config.state_dir.mkdir(parents=True, exist_ok=True)
        if not os.access(config.state_dir, os.W_OK):
            raise PermissionError
    except PermissionError:
        raise _fail(
            f"cannot write to {config.state_dir}: run this as root or as the hirdir user"
        ) from None
    return config


def _sqlite_path(config: Config) -> Path:
    path = config.database_path
    if path is None:
        raise _fail("this command works on a SQLite database only")
    return path


def _need_database(path: Path) -> Path:
    if not path.is_file():
        raise _fail(f"no database at {path}")
    return path


@admin.command()
def serve(
    dev: Annotated[
        bool, typer.Option("--dev", help="Keep state beside the config file and migrate at start.")
    ] = False,
    work: Annotated[
        bool,
        typer.Option(
            "--work",
            help="Do the background work in this process as well, with no second process: "
            "for development.",
        ),
    ] = False,
) -> None:
    """Run the server. This is what the hirdir service starts.

    It answers requests and does none of the background work, which is the second
    process's, `hirdir admin work`. With --work the one process does both.
    """
    from hirdir.app import create_app

    if dev:
        path = config_module.config_path()
        if not path.is_file():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(DEV_CONFIG, encoding="utf-8")
    config = _load()
    if dev:
        migrations.upgrade(config.database_url)
    host, port = config.host_port
    # The application's own gateway reads the proxy's headers, and only from the
    # proxies named in the configuration. Uvicorn must leave them alone: if it
    # rewrote the client address first, the gateway would no longer see the proxy.
    # One server to a state directory, which the store of reference files relies on,
    # and one process that does the background work: a second one would take for
    # stopped the import the first is applying, and work it twice.
    with contextlib.ExitStack() as held:
        held.enter_context(contextlib.closing(_one_server(config.state_dir)))
        if work:
            held.enter_context(contextlib.closing(_one_worker(config.state_dir)))
        app = create_app(config, scheduled=True, work=work)
        settle()
        uvicorn.run(app, host=host, port=port, server_header=False, proxy_headers=False)


def _one_server(state_dir: Path) -> TextIO:
    """Hold the lock that only one server holds on a state directory, or stop."""
    state_dir.mkdir(parents=True, exist_ok=True)
    held = (state_dir / SERVER_LOCK).open("a")
    try:
        fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        held.close()
        say(f"another hirdir server is running on {state_dir}: stop it first", err=True)
        raise typer.Exit(1) from None
    return held


def _one_worker(state_dir: Path) -> BinaryIO:
    """Hold the lock that only one process of the background work holds on a state
    directory, or stop."""
    try:
        return background.hold_lock(state_dir)
    except background.AnotherWorks:
        say(
            f"another process of the background work is running on {state_dir}: stop it first",
            err=True,
        )
        raise typer.Exit(1) from None


@admin.command()
def work() -> None:
    """Do the background work. The hirdir-worker service starts it.

    It looks every second for imports and bulk edits that wait, and applies them. It
    does the work that runs by the clock. It works out the long reports ahead, at night
    and after a change, and keeps them in the database for the server. It answers
    nothing on the network. A stop waits for the end of the batch under way; apply that
    job again to finish it.
    """
    config = _load()
    lock = _one_worker(config.state_dir)
    stop = threading.Event()
    for asked in (signal.SIGTERM, signal.SIGINT):
        signal.signal(asked, lambda *_: stop.set())
    try:
        # Before any thread of the work starts, so that nothing under way is kept
        # out of the collector with what the process was made with (P-326).
        settle()
        with background.working(config):
            say(f"hirdir: the background work of {config.state_dir} is under way", err=True)
            stop.wait()
        say(f"hirdir: the background work of {config.state_dir} is stopped", err=True)
    finally:
        lock.close()


@admin.command()
def migrate() -> None:
    """Bring the database to the schema this version expects."""
    config = _load()
    migrations.upgrade(config.database_url)
    say(f"schema is at revision {migrations.head(config.database_url)}")


# --access-code of create-user and reset-access-code, which takes no value: the code is
# typed on the input, never on the command line (P-382).
TYPED_CODE = "Type your own code: twice on a terminal, or on one line of the input."
CODE_PROMPTS = ("Access code", "Access code again")


@admin.command("create-user")
def create_user(
    username: str,
    role: Annotated[str | None, typer.Option(help="viewer, inventory or admin")] = None,
    name: Annotated[
        str, typer.Option(help="The person's name: makes the contact the user is.")
    ] = "",
    email: Annotated[str, typer.Option(help="The email of that contact.")] = "",
    phone: Annotated[str, typer.Option(help="Its number.")] = "",
    phone2: Annotated[str, typer.Option(help="Its second number.")] = "",
    access_code: Annotated[bool, typer.Option("--access-code", help=TYPED_CODE)] = False,
    kind: Annotated[
        str,
        typer.Option(
            "--kind",
            metavar="person|service|agent",
            help="person: signs in with an access code. service: does a fixed job. agent: "
            "answerable to the person --for names. A service account and an agent hold "
            "tokens, made on their page.",
        ),
    ] = "person",
    answerable: Annotated[
        str | None,
        typer.Option(
            "--for",
            metavar="USERNAME",
            help="The person answerable for an agent. An agent needs one.",
        ),
    ] = None,
    group: Annotated[
        list[str] | None,
        typer.Option(
            "--group",
            help="A group to put the user in, by its name; again for another. A group "
            "that grants a role gives the user that role.",
        ),
    ] = None,
    no_role: Annotated[
        bool,
        typer.Option(
            "--no-role",
            help="Make a person with no role, own or by a group. It cannot sign in until an "
            "Admin gives it one.",
        ),
    ] = False,
) -> None:
    """Create a user and print its access code once. With --access-code, type your own
    code on the input, never on the command line.

    --name makes the contact the person is, with --email, --phone and --phone2. Without
    --name the user has no contact until an Admin gives it one, and shows by its
    username. --group puts it in each group named. A group that grants a role gives it
    that role. A person gets a role by --role or a --group, or is made with --no-role.
    --kind service and --kind agent make an account that holds tokens, not an access
    code. An agent is answerable to the person --for names, and is never Admin.
    """
    if role is not None and role not in [r.value for r in Role]:
        raise _fail("the role must be viewer, inventory or admin", 2)
    if role is not None and no_role:
        raise _fail("--role and --no-role are not given together", 2)
    if kind not in accounts.KINDS:
        raise _fail("the kind must be person, service or agent", 2)
    if kind == accounts.AGENT and not answerable:
        raise _fail("an agent is answerable to a person: name them with --for USERNAME", 2)
    if kind != accounts.AGENT and answerable is not None:
        raise _fail("--for names the person answerable for an agent: give it with --kind agent", 2)
    person = {"name": name, "email": email, "phone": phone, "phone2": phone2}
    if not name and (email or phone or phone2):
        raise _fail("--email, --phone and --phone2 are of the contact that --name makes", 2)
    typed = typed_code(*CODE_PROMPTS) if access_code else None
    config = _load()
    with make_sessions(make_engine(config.database_url))() as db:
        try:
            groups = accounts.groups_named(db, group or [])
            given = any(accounts.roles_of_groups(db, groups).values())
            if kind == accounts.PERSON and role is None and not given and not no_role:
                # An account with no role does not sign in, so a person is made with one,
                # as New user does on the web page, unless --no-role says otherwise
                # (P-313). Nothing is made.
                raise _fail(NO_ROLE_REFUSED, 4)
            responsible = None
            if answerable is not None:
                responsible = accounts.find_user(db, answerable)
                if responsible is None:
                    raise _fail(no_such("user", answerable), 4)
            user, code = accounts.create_user(
                db,
                audit.SYSTEM,
                username=username,
                kind=kind,
                answerable_hid=responsible.hid if responsible is not None else None,
                access_code=typed,
                contact={key: value for key, value in person.items() if value} if name else None,
            )
            if role:
                accounts.grant_role(db, audit.SYSTEM, role=role, user_hid=user.hid)
            for each in groups:
                accounts.add_member(db, audit.SYSTEM, each.hid, user.hid)
            db.flush()
            held = accounts.effective_role(db, user)
            force = accounts.in_force(db, [user])[user.hid]
            db.commit()
        except DomainError as error:
            raise _refused(error) from error
    # A person: `created ada with the admin role`; an agent: `created agent-reconcile, an
    # agent answerable to sam, with the inventory role`, the role left out with none.
    agent = f", an agent answerable to {responsible.username}" if responsible is not None else ""
    with_role = f"{',' if agent else ''} with the {role} role" if role else ""
    say(f"created {user.username}{agent}{with_role}")
    if groups:
        say(f"in the group{'s' if len(groups) > 1 else ''} " + ", ".join(g.name for g in groups))
        if not role and held is not None:
            say(f"{user.username} holds the {held.value} role through its groups")
    if code and not access_code:
        say(f"access code: {code}")
    if held is None:
        # An account with no role does not sign in, and the tokens of a service account
        # or an agent with none are refused (P-299, P-313).
        say(f"{user.username} holds no role, and {NO_ROLE_WARNING[kind]}", err=True)
    elif responsible is not None and force.role is None:
        # The tokens of an agent are refused while its person cannot answer for it.
        why = "is disabled" if responsible.disabled else "holds no role"
        say(f"{user.username}'s tokens are refused while {responsible.username} {why}", err=True)


# Why a person is not made with no role, and what to give (P-313).
NO_ROLE_REFUSED = (
    "an account with no role does not sign in: give --role, a --group that grants one, or --no-role"
)
# What an account made with no role is told, by its kind (P-299, P-306).
NO_ROLE_WARNING = {
    accounts.PERSON: "cannot sign in until an Admin gives it one",
    accounts.SERVICE: "its tokens are refused until an Admin gives it one",
    accounts.AGENT: "its tokens are refused until an Admin gives it one",
}


@admin.command("reset-access-code")
def reset_access_code(
    username: str,
    access_code: Annotated[bool, typer.Option("--access-code", help=TYPED_CODE)] = False,
) -> None:
    """Give a user a new access code and end every session they have."""
    typed = typed_code(*CODE_PROMPTS) if access_code else None
    config = _load()
    with make_sessions(make_engine(config.database_url))() as db:
        user = accounts.find_user(db, username)
        if user is None:
            raise _fail(no_such("user", username), 4)
        try:
            code = accounts.set_access_code(db, audit.SYSTEM, user.hid, typed)
            db.commit()
        except DomainError as error:
            raise _refused(error) from error
    say(f"every session of {user.username} has ended")
    if not access_code:
        say(f"access code: {code}")


def _copy_database(source: Path, target: Path) -> None:
    """Copy a SQLite database with the online backup, which is safe while it is in use.

    Both connections are closed before it returns, so that the copy is whole in its one
    file: `with sqlite3.connect()` alone ends a transaction and closes nothing.
    """
    with (
        contextlib.closing(sqlite3.connect(source)) as origin,
        contextlib.closing(sqlite3.connect(target)) as copy,
    ):
        origin.backup(copy)
    target.chmod(0o600)


def _integrity(path: Path) -> str:
    with contextlib.closing(sqlite3.connect(path)) as connection:
        return str(connection.execute("PRAGMA integrity_check").fetchone()[0])


class Named(NamedTuple):
    """A reference with content, as a database file names it."""

    hid: str
    title: str
    file_name: str
    sha256: str


def _named_in(path: Path) -> list[Named]:
    """Return every reference with content that a database file names, read without
    changing it. A database of 0.8.0 or before has no references, and names none.

    A backup is a copy of a database in WAL mode, and a connection that may not write
    leaves a -wal and a -shm file beside what it read. It is read as immutable instead,
    which it is once it is written, so that SQLite makes neither.
    """
    uri = f"{path.absolute().as_uri()}?mode=ro&immutable=1"
    with contextlib.closing(sqlite3.connect(uri, uri=True)) as connection:
        found = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reference_files'"
        ).fetchone()
        if found is None:
            return []
        rows = connection.execute(
            "SELECT hid, title, file_name, sha256 FROM reference_files"
            " WHERE sha256 IS NOT NULL ORDER BY title, hid"
        )
        return [Named(*row) for row in rows]


def _private_directory(path: Path) -> None:
    """Make a directory for the service and its group alone, whatever the umask of whoever
    makes it."""
    if not path.is_dir():
        path.mkdir(exist_ok=True)
        path.chmod(0o750)


def _hold(live: Store, kept: Store, checksums: Iterable[str]) -> list[str]:
    """Put into the files of the backups each content of checksums that they lack, from
    the store, and return those that neither has.

    A hard link takes no room where the two directories are on one file system, and
    content is never changed, so a link is as good as a copy. Where they are on two, or
    the link is refused, the content is copied, under another name until it is whole.
    """
    lacking = []
    for sha256 in checksums:
        target = kept.path_of(sha256)
        if target.is_file():
            continue
        source = live.path_of(sha256)
        if not source.is_file():
            lacking.append(sha256)
            continue
        _private_directory(target.parent)
        try:
            os.link(source, target)
        except FileExistsError:
            continue
        except FileNotFoundError:
            # Erased since it was looked for.
            lacking.append(sha256)
        except OSError:
            if not _copied(source, target):
                lacking.append(sha256)
    return lacking


def _part_of(target: Path) -> Path:
    """Return the name a copy is written under until it is whole."""
    return target.with_name(f".{target.name}{file_store.PART}")


def _copied(source: Path, target: Path) -> bool:
    """Copy content to target under another name, flushed to the disk before it takes
    its own, so that a name is only ever had by content that is whole. A copy cut short
    leaves nothing. Return False where the source is gone: erased since it was listed."""
    part = _part_of(target)
    try:
        with source.open("rb") as origin, part.open("wb") as copy:
            shutil.copyfileobj(origin, copy, file_store.CHUNK)
            copy.flush()
            os.fsync(copy.fileno())
    except FileNotFoundError:
        part.unlink(missing_ok=True)
        return False
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    part.chmod(0o640)
    os.replace(part, target)
    return True


def _prune(kept: Store, backups: Iterable[Path]) -> None:
    """Remove from the files of the backups every content that no backup kept names, and
    what a copy that was cut short left. Call it holding the lock of the backups, so that
    no other backup is copying meanwhile.

    A backup that cannot be read may name any of them, so then no content is removed.
    """
    for part in kept.root.glob(f"*/.*{file_store.PART}"):
        part.unlink(missing_ok=True)
    named: set[str] = set()
    for backup in backups:
        try:
            named.update(reference.sha256 for reference in _named_in(backup))
        except sqlite3.Error as error:
            say(
                f"hirdir: {backup} cannot be read ({error}), so nothing was removed from "
                f"{kept.root}",
                err=True,
            )
            return
    for sha256 in list(kept.contents()):
        if sha256 not in named:
            path = kept.path_of(sha256)
            path.unlink(missing_ok=True)
            with contextlib.suppress(OSError):
                # The directory of the first two characters, once it holds nothing.
                path.parent.rmdir()


@contextlib.contextmanager
def _backups_held(config: Config) -> Generator[None]:
    """Hold the lock of the backup directory while a backup is taken, its rotation and
    pruning with it, or while a restore reads what the backups hold. Another backup,
    such as the daily timer's beside one taken by hand, waits for it: otherwise the
    pruning of one could remove content that the other has just been made to name.
    """
    # Readable by the service and its group and by nobody else, whatever the umask of
    # whoever takes the first backup.
    config.backup_dir.parent.mkdir(parents=True, exist_ok=True)
    _private_directory(config.backup_dir)
    descriptor = os.open(config.backup_dir / BACKUP_LOCK, os.O_RDWR | os.O_CREAT, 0o640)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            say(
                f"hirdir: another backup or restore is at work in {config.backup_dir}: "
                "waiting for it",
                err=True,
            )
            fcntl.flock(descriptor, fcntl.LOCK_EX)
        yield
    finally:
        # Closing it lets the lock go.
        os.close(descriptor)


def _backup(config: Config) -> Path:
    """Copy the database into the backup directory with the content of the reference
    files it names, keep only the newest few, and return the copy (P-161). One backup
    is taken at a time."""
    source = _need_database(_sqlite_path(config))
    with _backups_held(config):
        return _backup_held(config, source)


def _backup_held(config: Config, source: Path) -> Path:
    """Take a backup, holding the lock of the backups."""
    live, kept = Store(config.files_dir), Store(config.backup_dir / "files")
    _private_directory(kept.root)
    # The content first, so that the copy names nothing that is not there; then what was
    # uploaded while the copy was taken. Content that the copy names and that is in
    # neither place was erased in the moment between.
    _hold(live, kept, list(live.contents()))
    target = config.backup_dir / f"hirdir-{clock.stamp(clock.now(), _time_zone(config))}.db"
    _copy_database(source, target)
    lost = _hold(live, kept, sorted({reference.sha256 for reference in _named_in(target)}))
    if lost:
        say(
            f"hirdir: {target} names {counted(len(lost), 'reference file')} whose content is "
            f"not in {live.root}: {', '.join(lost[:NAMED_IN_A_MESSAGE])}"
            f"{' and more' if len(lost) > NAMED_IN_A_MESSAGE else ''}. A restore of it "
            "needs --allow-missing-files.",
            err=True,
        )
    backups = sorted(config.backup_dir.glob("hirdir-*.db"), key=_made_at)
    for old in backups[: -config.backup_keep]:
        old.unlink()
    _prune(kept, backups[-config.backup_keep :])
    return target


@admin.command()
def backup() -> None:
    """Copy the database and the reference files it names into the backup directory. Keep
    only the newest few."""
    config = _load()
    try:
        made = _backup(config)
    except OSError as error:
        raise _fail(f"the backup could not be made: {error}") from None
    say(str(made))


def _time_zone(config: Config) -> str:
    """Return the application's time zone, or the default where it cannot be read.

    A backup is taken before a migration too, when the database may be older than the
    settings themselves.
    """
    try:
        with make_sessions(make_engine(config.database_url))() as db:
            return settings.value(db, "time_zone")
    except Exception:
        return clock.DEFAULT_ZONE


def _made_at(path: Path) -> float:
    """Return when a backup was made: from its name, or from the file when it has none.

    The names are not put in order as text, because their zone can change.
    """
    moment = clock.of_stamp(path.name)
    return moment.timestamp() if moment is not None else path.stat().st_mtime


def _checksum(path: Path) -> str | None:
    """Return the SHA-256 of a file read through, or None where there is no such file or
    it cannot be read, whatever the reason: it is then counted with what is missing."""
    try:
        with path.open("rb") as handle:
            return hashlib.file_digest(handle, "sha256").hexdigest()
    except OSError:
        return None


def _listed(references: list[Named]) -> str:
    """Name the first few references for a message, and say how many more there are."""
    shown = ", ".join(f"{one.hid} ({one.file_name})" for one in references[:NAMED_IN_A_MESSAGE])
    more = len(references) - NAMED_IN_A_MESSAGE
    return shown + (f" and {more} more" if more > 0 else "")


def _linked(source: Path, target: Path) -> bool:
    """Put content into the store as a hard link to source, and say whether it was. It
    is not where the two are on two file systems, or the link is refused."""
    target.parent.mkdir(mode=file_store.DIRECTORY_MODE, parents=True, exist_ok=True)
    try:
        os.link(source, target)
    except FileExistsError:
        return True
    except OSError:
        return False
    return True


def _copy_into(live: Store, source: Path, sha256: str) -> None:
    """Copy content into the store, checked again on the way."""
    with file_store.LOCK, source.open("rb") as handle:
        upload = live.receive(limit=os.fstat(handle.fileno()).st_size)
        try:
            while piece := handle.read(file_store.CHUNK):
                upload.write(piece)
            if upload.finish() != sha256:
                raise _fail(f"{source} changed while it was copied: run the restore again")
            live.keep(upload)
        finally:
            upload.discard()


@admin.command()
def restore(
    file: Path,
    files: Annotated[
        Path | None,
        typer.Option(
            "--files",
            metavar="DIR",
            help="Take the content of the reference files from DIR, not from the files/ "
            "directory beside FILE.",
        ),
    ] = None,
    allow_missing_files: Annotated[
        bool,
        typer.Option(
            "--allow-missing-files",
            help="Restore even where the content of some reference files is in neither "
            "place, and list them.",
        ),
    ] = False,
) -> None:
    """Put a backup in place of the database, with the content of the reference files it
    names. Stop the hirdir service first, which it refuses without.

    Nothing is changed until every file that the backup names has been found, in the
    store or in DIR with its checksum. The database as it was is kept beside it, and the
    files it named that the backup does not are set aside beside the store.
    """
    config = _load()
    target = _sqlite_path(config)
    aside = target.with_name(target.name + ".before-restore")
    if not file.is_file():
        raise _fail(f"no file {file}")
    # A restore writes the database over its copy before it reads the file it restores.
    if file.resolve() in (target.resolve(), aside.resolve()):
        kept = config.backup_dir / "before-restore.db"
        raise _fail(
            f"{file} is the database, or the copy of it that a restore keeps, which a "
            "restore writes over before it reads it. Copy it elsewhere first and restore "
            f"the copy: sudo cp -p {file} {kept} && sudo hirdir admin restore {kept} "
            f"--files {config.files_dir.with_name(config.files_dir.name + '.before-restore')}"
        )
    # By the locks alone: a restore is run where nothing may be listening for it to ask.
    _need_stopped(
        config, "nothing reads or writes the database while it is put back", listening=False
    )
    with _backups_held(config):
        _restore(config, target, aside, file, files, allow_missing_files)


def _set_aside(live: Store, aside: Path, named: set[str]) -> int:
    """Move each content of the store that named lacks into aside, under its checksum,
    beside what earlier restores set aside there, and return how many were moved.

    Content is named by its checksum, so one there already is the same and the store's
    is let go. Each is moved under another name and then given its own, so that a name
    there is only ever had by content that is whole.
    """
    unnamed = [sha256 for sha256 in live.contents() if sha256 not in named]
    for sha256 in unnamed:
        _private_directory(aside)
        moved = file_store.path_in(aside, sha256)
        if moved.is_file():
            live.path_of(sha256).unlink()
            continue
        _private_directory(moved.parent)
        # A rename, or a copy where a site keeps the store on a volume of its own.
        shutil.move(live.path_of(sha256), _part_of(moved))
        os.replace(_part_of(moved), moved)
    return len(unnamed)


def _tidy_aside(aside: Path, keep: set[str]) -> int:
    """Let go of each content set aside that keep does not hold, with any part a move cut
    short left there, and return how many contents were let go (P-165).

    What is set aside is what undoing the last restore needs: the content that the copy
    of the database as it was names and the restored database does not. What an earlier
    restore set aside for a copy that is gone since is named by no database that remains.
    """
    held = Store(aside)
    let_go = [sha256 for sha256 in held.contents() if sha256 not in keep]
    for sha256 in let_go:
        held.path_of(sha256).unlink(missing_ok=True)
    if aside.is_dir():
        for directory in aside.iterdir():
            if not directory.is_dir():
                continue
            for part in directory.glob(f"*{file_store.PART}"):
                part.unlink(missing_ok=True)
            if not any(directory.iterdir()):
                directory.rmdir()
    return len(let_go)


def _restore(
    config: Config,
    target: Path,
    aside: Path,
    file: Path,
    files: Path | None,
    allow_missing_files: bool,
) -> None:
    """Restore a backup, holding the lock of the backups."""
    verdict = _integrity(file)
    if verdict != "ok":
        raise _fail(f"{file} fails its integrity check: {verdict}")
    live = Store(config.files_dir)
    source = Store(files if files is not None else file.parent / "files")
    references = _named_in(file)
    named = {reference.sha256 for reference in references}
    needed, missing = [], set()
    for sha256 in sorted(named):
        if live.has(sha256):
            continue
        if _checksum(source.path_of(sha256)) == sha256:
            needed.append(sha256)
        else:
            missing.add(sha256)
    lost = [reference for reference in references if reference.sha256 in missing]
    if lost and not allow_missing_files:
        where = f"in {source.root}" if source.root.is_dir() else f"no {source.root}"
        raise _fail(
            f"{len(lost)} of the {counted(len(references), 'reference file')} that {file} names "
            f"{'has its' if len(lost) == 1 else 'have their'} content neither in {live.root} nor, "
            f"readable and with its checksum, {where}: {_listed(lost)}. Nothing was changed. "
            "Name where the files are with --files DIR, or restore without them with "
            "--allow-missing-files."
        )

    if target.is_file():
        _copy_database(target, aside)
        say(f"the database as it was is kept at {aside}")
    # The content that the backup names first, then what the database as it was names
    # set aside, and the database last: a restore that stops on the way leaves every
    # content in the store or set aside, and a database whose files are all there. The
    # content of the backups' own files/ is linked, as the backup linked it; from
    # anywhere else it is copied. The store makes its directories as the service does,
    # under its umask, whatever the umask of whoever restores.
    _private_directory(live.root)
    own = source.root.resolve() == (config.backup_dir / "files").resolve()
    umask = os.umask(SERVICE_UMASK)
    try:
        for sha256 in needed:
            if not (own and _linked(source.path_of(sha256), live.path_of(sha256))):
                _copy_into(live, source.path_of(sha256), sha256)
        aside_files = live.root.with_name(f"{live.root.name}.before-restore")
        moved = _set_aside(live, aside_files, named)
        # Kept there is only what undoing this restore takes (P-165).
        undo = {one.sha256 for one in _named_in(aside)} if aside.is_file() else set()
        tidied = _tidy_aside(aside_files, undo - named)
    finally:
        os.umask(umask)
    if needed:
        say(f"the content of {counted(len(needed), 'file')} was taken from {source.root}")
    if moved:
        say(
            f"the content of {counted(moved, 'file')} that the restored database does not name "
            f"is kept at {aside_files}"
        )
    if tidied:
        say(
            f"the content of {counted(tidied, 'file')} that an earlier restore set aside, and that "
            f"undoing this one does not need, was let go from {aside_files}"
        )
    # Written beside it under another name and then put in its place in one step, so
    # that a copy that stops leaves the database as it was rather than none.
    staged = target.with_name(target.name + ".restoring")
    try:
        shutil.copyfile(file, staged)
    except BaseException:
        staged.unlink(missing_ok=True)
        raise
    staged.chmod(0o600)
    for leftover in (Path(f"{target}-wal"), Path(f"{target}-shm")):
        leftover.unlink(missing_ok=True)
    os.replace(staged, target)
    migrations.upgrade(config.database_url)
    say(f"restored {file} to {target}")
    if lost:
        say(
            "the content of this reference file is missing, and a download of it says so; "
            "upload a new edition of it, or delete it:"
            if len(lost) == 1
            else f"the content of these {len(lost)} reference files is missing, and a download of "
            "one says so; upload a new edition of each, or delete it:"
        )
        for reference in lost:
            say(f"  {reference.hid}  {reference.title}  ({reference.file_name})")


def _is_serving(config: Config) -> bool:
    """Say whether something answers where the service listens."""
    try:
        with socket.create_connection(config.host_port, timeout=1):
            return True
    except OSError:
        return False


def _running(config: Config, listening: bool = True) -> list[str]:
    """Name what of the service runs on the state directory of a configuration: the
    server, which holds its lock there, or with `listening` answers where it listens,
    and the process of the background work, which holds its own (P-267)."""
    found = []
    if background.is_held(config.state_dir / SERVER_LOCK) or (listening and _is_serving(config)):
        found.append(f"the server on {config.listen} (hirdir.service)")
    if background.is_held(config.state_dir / background.WORKER_LOCK):
        found.append("the process of the background work (hirdir-worker.service)")
    return found


def _need_stopped(config: Config, so_that: str, listening: bool = True) -> None:
    """Stop here, with words that say which runs, unless the service is stopped: the
    server and the process of the background work both."""
    found = _running(config, listening)
    if found:
        raise _fail(
            f"the service is running, {' and '.join(found)}: stop it first, so that "
            f"{so_that}. `sudo systemctl stop hirdir` stops the server and the background work."
        )


@admin.command()
def reset(
    everything: Annotated[
        bool,
        typer.Option(
            "--everything",
            help="Accounts, settings and the audit trail as well: back to a fresh installation.",
        ),
    ] = False,
    yes: Annotated[bool, typer.Option("--yes", help="Go on without asking. For a script.")] = False,
) -> None:
    """Clear the inventory, to start over after a trial. Stop the service first.

    Removes every item with its addresses and memberships. Removes every device group,
    network, catalog entry, vendor, owner and tag. Removes every reference with its
    file, the stored imports and the history of those records. Accounts, roles, the
    contact each user is, settings, choices, lifecycle rules and the lists of countries
    and states stay. --everything removes those too, as on a new installation. A backup
    is taken first, with the files.
    """
    config = _load()
    target = _need_database(_sqlite_path(config))
    _need_stopped(config, "nobody is at work while the inventory goes")
    engine = make_engine(config.database_url)
    with make_sessions(engine)() as db:
        held = reset_rules.counts(db)
        # Every account is kept, the retired too (P-296).
        accounts_held = len(accounts.list_users(db, limit=1_000_000, retired="yes")[0])
    live = Store(config.files_dir)
    contents, size = live.size()
    say("This removes, for good:")
    for name, count in held.items():
        say(f"  {count:>8,}  {name.replace('_', ' ')}")
    if contents:
        files = "file" if contents == 1 else "files"
        say(f"  the content of {contents:,} {files}, {size:,} bytes, in {live.root}")
    say("  and the history of those records.")
    if everything:
        say("  and, with --everything:")
        whose = "its" if accounts_held == 1 else "their"
        say(f"    the {counted(accounts_held, 'account')}, with {whose} groups, roles and tokens;")
        say("    the settings, the choices and the lifecycle rules;")
        say("    the changes to the lists of countries and states;")
        say("    the whole audit trail.")
    else:
        say(
            "Accounts, roles, the contact each user is, settings, choices, the lists of "
            "countries and states and lifecycle rules stay."
        )
    if not yes and typer.prompt('Type "reset" to go on', default="", show_default=False) != "reset":
        raise _fail("nothing was changed")
    kept = _backup(config)
    say(f"backup: {kept}")
    if everything:
        engine.dispose()
        for file in (target, Path(f"{target}-wal"), Path(f"{target}-shm")):
            file.unlink(missing_ok=True)
        migrations.upgrade(config.database_url)
        target.chmod(0o600)
        engine = make_engine(config.database_url)
    else:
        with make_sessions(engine)() as db:
            reset_rules.clear_inventory(db, audit.SYSTEM, kept.name)
            db.commit()
    # No record names any content now; the backup holds it all.
    with make_sessions(engine)() as db:
        erased = live.remove_unnamed(db, list(live.contents()))
    engine.dispose()
    if erased:
        files = "file" if len(erased) == 1 else "files"
        say(
            f"the content of {len(erased):,} {files} was deleted from {live.root}; the backup "
            f"holds it in {kept.parent / 'files'}"
        )
    if everything:
        say("the database is as a fresh installation has it: create the first Admin with")
        say("  hirdir admin create-user --role admin NAME")
    else:
        say("the inventory is empty. Accounts and settings are as they were.")
    say(f"to put back what was there: hirdir admin restore {kept}")


@admin.command("load-examples")
def load_examples() -> None:
    """Load the fictional inventory of the examples, to try hirdir. Stop the service first.

    It imports every file of the examples, in the load order, into an empty inventory.
    `hirdir admin reset` then removes them, and nothing else. The lists of countries and
    states stay as they are, as a reset keeps them. It refuses an inventory that holds
    any record. It leaves accounts and settings alone.
    """
    config = _load()
    if config.database_path is not None:
        _need_database(config.database_path)
    _need_stopped(config, "nobody is at work while the examples load")
    loaded: list[examples.Loaded] = []

    def told(done: examples.Loaded) -> None:
        loaded.append(done)
        say(f"  {done.created:>6,}  {done.file_name}")

    engine = make_engine(config.database_url)
    try:
        source = examples.folder()
        with make_sessions(engine)() as db:
            examples.check(db)
            say(f"loading the examples from {source}:")
            examples.load(db, source, told)
    except DomainError as error:
        say(f"hirdir: {error}", err=True)
        for line in field_lines(str(error), getattr(error, "fields", {}).items()):
            say(line, err=True)
        if loaded:
            stay, them = ("stays", "it") if len(loaded) == 1 else ("stay", "them")
            say(
                f"the {counted(len(loaded), 'file')} before it {stay} loaded; "
                f"to clear {them}: hirdir admin reset",
                err=True,
            )
        raise typer.Exit(1) from error
    finally:
        engine.dispose()
    say(f"loaded {sum(done.created for done in loaded):,} records of the examples")
    say("to clear them, with the service stopped: hirdir admin reset")


def _check_files(config: Config, engine: Engine) -> bool:
    """Report the store of reference files beside what the database names, and say
    whether every content that a reference names is there. Content that none names is
    reported and is no failure: the server removes it when it starts, a day after it was
    put there.

    The service may be at work meanwhile, and the names and the store are not read in
    one moment: content erased between the two would look missing, and content uploaded
    between them unnamed. So each that looks so is looked at again, in a transaction
    begun after the store was read, and reported only where it is so still.
    """
    live = Store(config.files_dir)
    with make_sessions(engine)() as db:
        references = db.scalar(
            select(func.count()).select_from(ReferenceFile).where(ReferenceFile.sha256.is_not(None))
        )
        named = file_store.named_by(db)
    held = set(live.contents())
    with make_sessions(engine)() as db:
        missing = [
            sha256
            for sha256 in sorted(named - held)
            if not live.has(sha256) and _named_now(db, sha256)
        ]
        lacking = db.execute(
            select(ReferenceFile.sha256, ReferenceFile.hid, ReferenceFile.file_name)
            .where(ReferenceFile.sha256.in_(missing))
            .order_by(ReferenceFile.sha256, ReferenceFile.hid)
        ).all()
        unnamed = [
            sha256
            for sha256 in sorted(held - named)
            if live.has(sha256) and not _named_now(db, sha256)
        ]
    count, size = live.size()
    say(
        f"reference files: {references:,} with content, kept in {count:,} "
        f"{'file' if count == 1 else 'files'} of {size:,} bytes in {live.root}"
    )
    for sha256, hid, file_name in lacking:
        say(f"missing content: {sha256} of {hid} ({file_name})")
    for sha256 in unnamed:
        say(f"unnamed content: {sha256}, which no reference names")
    return not missing


def _named_now(db: Session, sha256: str) -> bool:
    """Say whether a reference names content with this checksum, as the database has it
    now."""
    found = select(ReferenceFile.hid).where(ReferenceFile.sha256 == sha256).limit(1)
    return db.scalar(found) is not None


@admin.command()
def check() -> None:
    """Report the schema revision, the database's integrity and its settings, and the
    reference files beside it."""
    config = _load()
    engine = make_engine(config.database_url)
    at, wanted = migrations.current(engine), migrations.head(config.database_url)
    say(f"configuration:   {config.source or 'defaults (no file)'}")
    say(f"database:        {config.database_url}")
    say(f"schema revision: {at} (this version expects {wanted})")
    healthy = at == wanted
    if engine.dialect.name == "sqlite":
        with engine.connect() as connection:
            verdict = connection.execute(text("PRAGMA integrity_check")).scalar()
            say(f"integrity check: {verdict}")
            healthy = healthy and verdict == "ok"
            for name, expected in SQLITE_PRAGMAS.items():
                value = connection.execute(text(f"PRAGMA {name}")).scalar()
                say(f"{name + ':':<17}{value}")
                healthy = healthy and str(value) == str(expected)
    # A database of a version before 0.9.0, not yet migrated, has no references.
    if inspect(engine).has_table(ReferenceFile.__tablename__):
        healthy = _check_files(config, engine) and healthy
    engine.dispose()
    if not healthy:
        raise typer.Exit(1)


@admin.command("config")
def write_config(
    current: Annotated[
        bool,
        typer.Option(
            "--current", help="Set what the configuration file in force sets, as it sets it."
        ),
    ] = False,
    output: Annotated[
        Path | None, typer.Option("--output", help="Write to this file, not to standard output.")
    ] = None,
    force: Annotated[
        bool, typer.Option("--force", help="With --output, write over a file that is there.")
    ] = False,
) -> None:
    """Write a complete configuration file: every key, with its default and what it is
    for, commented out at its default."""
    given, source = None, None
    if current:
        source = config_module.config_path()
        try:
            given = config_module.read(source)
        except (OSError, tomllib.TOMLDecodeError) as error:
            raise _fail(f"{source} cannot be read: {error}") from None
    text = config_module.written(given)
    if output is None:
        typer.echo(text, nl=False)
        return
    if output.exists() and not force:
        raise _fail(f"{output} is there already: add --force to write over it")
    try:
        if source is not None and source.is_file():
            _write_as(output, text, source)
        else:
            output.write_text(text, encoding="utf-8")
    except OSError as error:
        raise _fail(f"{output} cannot be written: {error}") from None
    say(f"wrote {output}", err=True)


def _write_as(path: Path, text: str, like: Path) -> None:
    """Write text to a file that may be read by whoever may read the file `like` and by
    nobody else: what that file sets, the password of a proxy among it, is in text."""
    held = like.stat()
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        os.fchmod(handle.fileno(), 0o600)
        handle.write(text)
    with contextlib.suppress(OSError):
        # Only root gives a file to another group; anybody else keeps their own.
        os.chown(path, -1, held.st_gid)
    path.chmod(stat.S_IMODE(held.st_mode))
