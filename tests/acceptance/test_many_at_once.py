"""Many requests at once, against a real server process (P-368).

A burst of reads, as many pages open at once send, is answered in full: none fails and
none stalls. `/health/live`, asked again and again while the burst runs, is answered at
once, since it waits for no turn (P-372). It needs the server as it runs, with its
threads and its connections to the database, which an application inside the test
process does not have.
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
# The longest that `/health/live` may take while the burst runs. It is the rule itself,
# so it is the one limit of time here: a monitor that asks with a short timeout must not
# take a busy server for one that is down (P-368). Behind 300 it takes a few ms; before
# 0.9.24 it took 5 s.
LIVE_WITHIN = 1.0


async def _burst(url: str, token: str) -> tuple[list[tuple[int, float]], list[float]]:
    """Send AT_ONCE reads at once, and ask `/health/live` again and again while they
    run. Return the status and time of each read, and the time of each answer of
    `/health/live`."""
    limits = httpx2.Limits(max_connections=None, max_keepalive_connections=None)
    async with (
        httpx2.AsyncClient(
            base_url=url, headers={"Authorization": f"Bearer {token}"}, limits=limits, timeout=90
        ) as client,
        httpx2.AsyncClient(base_url=url, timeout=90) as monitor,
    ):

        async def one(n: int) -> tuple[int, float]:
            began = time.monotonic()
            answer = await client.get(READS[n % len(READS)])
            return answer.status_code, time.monotonic() - began

        burst = asyncio.ensure_future(asyncio.gather(*(one(n) for n in range(AT_ONCE))))
        live: list[float] = []
        while not burst.done():
            began = time.monotonic()
            answer = await monitor.get("/health/live")
            assert answer.status_code == 200, answer.text
            live.append(time.monotonic() - began)
        return await burst, live


def test_a_burst_of_requests_waits_its_turn_and_each_is_answered(server: Server) -> None:
    token = server.sign_in(*ADMIN).headers["Authorization"].removeprefix("Bearer ")
    answers, live = asyncio.run(_burst(server.url, token))
    statuses = sorted({status for status, _ in answers})
    slowest = max(taken for _, taken in answers)
    assert statuses == [200], f"answered {statuses}, the slowest in {slowest:.1f} s"
    assert slowest < SLOWEST, f"the slowest answer took {slowest:.1f} s"
    assert max(live) < LIVE_WITHIN, (
        f"/health/live took {max(live):.2f} s while the burst ran, asked {len(live)} times"
    )
