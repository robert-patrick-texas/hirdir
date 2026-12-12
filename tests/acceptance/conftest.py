"""What the acceptance scenarios share: a real server process on an empty database.

The server is started on a free port, and the first Admin is made with `hirdir admin`,
exactly as on a new installation. Beside the server runs what the package starts beside
it: the process of the background work, `hirdir admin work`, on the same state (P-267).
One thing is not as there: the server starts with no ceiling on its load, as
`tests/acceptance/serve.py` says and why.
"""

import os
import secrets
import socket
import subprocess
import sys
import time
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx2
import pytest

HIRDIR = [sys.executable, "-m", "hirdir.cli.main"]
ROOT = Path(__file__).resolve().parents[2]
# `hirdir`, as the server of a scenario is started: with no ceiling (P-265).
SERVER = [sys.executable, "-m", "tests.acceptance.serve"]
ADMIN = ("ada", "acceptance-admin")
# What the process of the background work says once it is at work.
UNDER_WAY = "is under way"


@dataclass
class Server:
    """A running server, and how to run `hirdir admin` against the same state."""

    url: str
    env: dict[str, str]

    def admin(self, *arguments: str) -> str:
        """Run `hirdir admin` with arguments and return what it printed."""
        result = subprocess.run(  # noqa: S603 - our own command with fixed arguments
            [*HIRDIR, "admin", *arguments],
            env=self.env,
            capture_output=True,
            text=True,
            check=False,
        )
        # A command that fails says why: its own words, which the exit status alone hides.
        assert result.returncode == 0, (
            f"hirdir admin {' '.join(arguments[:1])} ended with {result.returncode}: "
            f"{result.stderr.strip() or result.stdout.strip()}"
        )
        return result.stdout

    def sign_in(self, username: str, code: str) -> httpx2.Client:
        """Sign in and return a client that carries the session."""
        response = httpx2.post(
            f"{self.url}/auth/sign-in", json={"username": username, "access_code": code}
        )
        assert response.status_code == 200, response.text
        token = response.json()["token"]
        return httpx2.Client(base_url=self.url, headers={"Authorization": f"Bearer {token}"})


def _free_port() -> int:
    """Return a port that nothing listens on, below those the system gives out by itself
    (from 32768): one of those may be a connection of another run before the server
    starts on it."""
    while True:
        port = 20000 + secrets.randbelow(12000)
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", port))
            except OSError:
                continue
        return port


@pytest.fixture
def server(tmp_path: Path) -> Iterator[Server]:
    """Start a server on an empty database and create its first Admin."""
    with started(tmp_path) as running:
        yield running


def configured(tmp_path: Path) -> Server:
    """Return how to reach a server kept in a directory and how to run `hirdir admin`
    against it, without starting it. Its configuration is written on first use."""
    tmp_path.mkdir(parents=True, exist_ok=True)
    config = tmp_path / "config.toml"
    if not config.is_file():
        config.write_text(f'[server]\nlisten = "127.0.0.1:{_free_port()}"\nstate_dir = "."\n')
    port = int(config.read_text().split('listen = "127.0.0.1:')[1].split('"')[0])
    env = {**os.environ, "HIRDIR_CONFIG": str(config)}
    return Server(url=f"http://127.0.0.1:{port}/api/v1", env=env)


@contextmanager
def started(tmp_path: Path, first_admin: bool = True) -> Generator[Server]:
    """Start a server on an empty database in a directory, with its first Admin, and
    stop it again: a scenario that needs a second, empty inventory starts one. Without
    `first_admin` it starts on what the directory holds already, such as a restore.

    The process of the background work is started beside it once the server answers,
    which has migrated the database by then, and is at work before the scenario begins:
    what it does as it starts, the record of a week that has none, is done by then."""
    running = configured(tmp_path)
    process = subprocess.Popen(  # noqa: S603 - our own command with fixed arguments
        [*SERVER, "admin", "serve", "--dev"],
        env=running.env,
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    worker = None
    try:
        deadline = time.monotonic() + 20
        while True:
            try:
                if httpx2.get(f"{running.url}/health/ready").status_code == 200:
                    break
            except httpx2.HTTPError:
                pass
            assert process.poll() is None, "the server stopped while starting"
            assert time.monotonic() < deadline, "the server did not become ready"
            time.sleep(0.1)
        # Beside the state directory and not in it, which a scenario may look through.
        said = tmp_path.with_name(f"{tmp_path.name}.work.log")
        with said.open("wb") as log:
            worker = subprocess.Popen(  # noqa: S603 - our own command with fixed arguments
                [*HIRDIR, "admin", "work"],
                env=running.env,
                stdout=subprocess.DEVNULL,
                stderr=log,
            )
        deadline = time.monotonic() + 20
        while UNDER_WAY not in said.read_text(encoding="utf-8", errors="replace"):
            assert worker.poll() is None, (
                f"the process of the background work stopped while starting: {said.read_text()}"
            )
            assert time.monotonic() < deadline, "the background work did not get under way"
            time.sleep(0.05)
        if first_admin:
            running.admin("create-user", ADMIN[0], "--role", "admin", "--access-code", ADMIN[1])
        yield running
    finally:
        if worker is not None:
            worker.terminate()
        process.terminate()
        process.wait(timeout=10)
        if worker is not None:
            # It stops after the batch it is applying, which it is given a minute for.
            worker.wait(timeout=70)
