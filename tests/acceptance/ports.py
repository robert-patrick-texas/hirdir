"""A port of its own for each server of an acceptance scenario.

The scenarios run several at once, each in a worker process, and two that had drawn one
port used one server. So a port that is drawn is claimed, by a UDP socket on the same
number. No other worker can bind that number, of this run or of another on the same
host, and the server still can: UDP and TCP ports are apart. The system lets the claim go
when the worker ends, however it ends, so there is nothing to clean up.
"""

import secrets
import socket

# The claims of this worker, kept open until it ends: a scenario may stop its server and
# start it again on the port that its configuration holds.
_claims: list[socket.socket] = []


def drawn() -> int:
    """Draw a port below those the system gives out by itself (from 32768): one of those
    may be a connection of another run before the server starts on it."""
    return 20000 + secrets.randbelow(12000)


def own_port() -> int:
    """Return a port that nothing listens on and no other scenario was given."""
    while True:
        port = drawn()
        claim = socket.socket(type=socket.SOCK_DGRAM)
        try:
            claim.bind(("127.0.0.1", port))
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", port))
        except OSError:
            claim.close()
            continue
        _claims.append(claim)
        return port
