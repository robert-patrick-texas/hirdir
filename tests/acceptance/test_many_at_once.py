"""Many requests at once, against a real server process (P-368).

A burst of reads, as many pages open at once send, is answered in full: none fails and
none stalls. It needs the server as it runs, with its threads and its connections to the
database, which an application inside the test process does not have.
"""

import asyncio
import time

import httpx2

from tests.acceptance.conftest import ADMIN, Server

# Many more requests at once than the server has threads (40) and connections (50): until
# 0.9.24, 120 at once stalled for a minute, and half were answered 500.
AT_ONCE = 300
# What a page of the web UI reads: the lists, the account and About.
READS = ("/auth/me", "/users", "/user-groups", "/items", "/about")
# The burst takes some 2 s on a busy host. A request that waited for a connection gave
# up after 30 s and was answered 500.
SLOWEST = 15.0


async def _burst(url: str, token: str) -> list[tuple[int, float]]:
    """Send AT_ONCE reads at once, and return the status and time of each."""
    limits = httpx2.Limits(max_connections=None, max_keepalive_connections=None)
    async with httpx2.AsyncClient(
        base_url=url, headers={"Authorization": f"Bearer {token}"}, limits=limits, timeout=90
    ) as client:

        async def one(n: int) -> tuple[int, float]:
            began = time.monotonic()
            answer = await client.get(READS[n % len(READS)])
            return answer.status_code, time.monotonic() - began

        return await asyncio.gather(*(one(n) for n in range(AT_ONCE)))


def test_a_burst_of_requests_waits_its_turn_and_each_is_answered(server: Server) -> None:
    token = server.sign_in(*ADMIN).headers["Authorization"].removeprefix("Bearer ")
    answers = asyncio.run(_burst(server.url, token))
    statuses = sorted({status for status, _ in answers})
    slowest = max(taken for _, taken in answers)
    assert statuses == [200], f"answered {statuses}, the slowest in {slowest:.1f} s"
    assert slowest < SLOWEST, f"the slowest answer took {slowest:.1f} s"
