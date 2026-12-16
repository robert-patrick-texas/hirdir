"""A second reading of P-367, written from the decision and the documents alone.

(2) A shell script claims a port by running `tests/acceptance/ports.py` as a process of
its own. It prints a port drawn below 32768 and holds the claim until its input ends.
(3) `make upgrade` prints `uv --version` first, runs `npm --prefix web update` after
`npm --prefix web install`, and no longer runs `uv self update`.
(7) The description of the worker's service names previews beside the other long work.
"""

import errno
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
PORTS = ROOT / "tests" / "acceptance" / "ports.py"


def _claimed(port: int) -> bool:
    """Whether a UDP socket on the port is held by another, as the claim is made."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.bind(("127.0.0.1", port))
    except OSError as error:
        if error.errno == errno.EADDRINUSE:
            return True
        raise
    finally:
        probe.close()
    return False


def _claim() -> tuple[subprocess.Popen, int]:
    process = subprocess.Popen(  # noqa: S603 - our own script with fixed arguments
        [sys.executable, str(PORTS)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        cwd=ROOT,
    )
    assert process.stdout is not None
    line = process.stdout.readline()
    return process, int(line.strip())


def test_the_port_is_held_until_the_input_ends_and_let_go_then() -> None:
    first, port = _claim()
    second, other = _claim()
    try:
        assert 1024 <= port < 32768
        assert 1024 <= other < 32768
        assert port != other
        assert _claimed(port)
        assert _claimed(other)
        # It holds on: it has not ended of itself.
        with pytest.raises(subprocess.TimeoutExpired):
            first.wait(timeout=0.5)
    finally:
        for process in (first, second):
            assert process.stdin is not None
            process.stdin.close()
            process.wait(timeout=10)
    assert first.returncode == 0
    assert second.returncode == 0
    assert not _claimed(port)
    assert not _claimed(other)


def test_make_upgrade_updates_the_web_and_not_uv_itself() -> None:
    make = shutil.which("make")
    if make is None:
        pytest.skip("make is not installed")
    planned = subprocess.run(  # noqa: S603 - a fixed command, run dry
        [make, "-n", "upgrade"], cwd=ROOT, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    steps = [line.strip() for line in planned if not line.startswith("make[")]
    assert steps[0] == "uv --version", steps[:3]
    assert not [line for line in steps if "uv self update" in line]
    install = steps.index("npm --prefix web install")
    assert steps.index("npm --prefix web update") > install


def test_the_worker_service_names_the_previews() -> None:
    unit = (ROOT / "packaging" / "systemd" / "hirdir-worker.service").read_text()
    (description,) = [line for line in unit.splitlines() if line.startswith("Description=")]
    words = description.lower()
    for said in ("imports", "bulk edits", "previewed", "applied", "reports"):
        assert said in words, description
