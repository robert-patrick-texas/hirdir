"""The port of each acceptance scenario is its own (tests/acceptance/ports.py).

Two scenarios that were given one port used one server, and the second failed on what the
first had made.
"""

import socket
import subprocess
import sys
from pathlib import Path

import pytest

from tests.acceptance import ports

ROOT = Path(__file__).resolve().parents[2]
# Another worker of the run: it claims the one port it can draw, says so, and holds it
# until its input ends.
OTHER_WORKER = """
import sys
from tests.acceptance import ports

ports.drawn = iter([int(sys.argv[1])]).__next__
print(ports.own_port(), flush=True)
sys.stdin.read()
"""


def _draws(monkeypatch: pytest.MonkeyPatch, *numbers: int) -> None:
    """Have these numbers drawn, in this order."""
    left = iter(numbers)
    monkeypatch.setattr(ports, "drawn", lambda: next(left))


def _two_free() -> tuple[int, int]:
    """Return two ports that nothing holds, claimed by nobody."""
    found: list[int] = []
    while len(found) < 2:
        port = ports.drawn()
        with socket.socket() as tcp, socket.socket(type=socket.SOCK_DGRAM) as udp:
            try:
                tcp.bind(("127.0.0.1", port))
                udp.bind(("127.0.0.1", port))
            except OSError:
                continue
        if port not in found:
            found.append(port)
    return found[0], found[1]


def test_a_number_drawn_twice_gives_two_ports(monkeypatch: pytest.MonkeyPatch) -> None:
    first, second = _two_free()
    _draws(monkeypatch, first, first, second)
    assert [ports.own_port(), ports.own_port()] == [first, second]


def test_a_port_that_another_worker_has_is_passed_over(monkeypatch: pytest.MonkeyPatch) -> None:
    first, second = _two_free()
    with subprocess.Popen(  # noqa: S603 - our own code with a number
        [sys.executable, "-c", OTHER_WORKER, str(first)],
        cwd=ROOT,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as other:
        assert other.stdout is not None
        assert int(other.stdout.readline()) == first
        _draws(monkeypatch, first, second)
        assert ports.own_port() == second
    # Its process has ended, and the port is free again.
    _draws(monkeypatch, first)
    assert ports.own_port() == first


def test_a_port_that_a_program_listens_on_is_passed_over(monkeypatch: pytest.MonkeyPatch) -> None:
    first, second = _two_free()
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", first))
        listening.listen()
        _draws(monkeypatch, first, second)
        assert ports.own_port() == second


def test_a_server_listens_on_a_port_that_is_claimed() -> None:
    port = ports.own_port()
    with socket.socket() as server:
        server.bind(("127.0.0.1", port))
        server.listen()
        with socket.create_connection(("127.0.0.1", port), timeout=5):
            pass


def test_a_script_holds_a_claim_in_a_process_of_its_own_until_its_input_ends() -> None:
    """How scripts/browser.sh and packaging/package-test.sh claim the port of a server."""
    with subprocess.Popen(  # noqa: S603 - our own file, no argument
        [sys.executable, str(ROOT / "tests/acceptance/ports.py")],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as claim:
        assert claim.stdin is not None
        assert claim.stdout is not None
        port = int(claim.stdout.readline())
        # Below the ports that the system gives out by itself.
        assert 20000 <= port < 32768
        with socket.socket(type=socket.SOCK_DGRAM) as other, pytest.raises(OSError, match="in use"):
            other.bind(("127.0.0.1", port))
        with socket.socket() as server:
            server.bind(("127.0.0.1", port))
        claim.stdin.close()
        assert claim.wait(timeout=10) == 0
    with socket.socket(type=socket.SOCK_DGRAM) as other:
        other.bind(("127.0.0.1", port))
