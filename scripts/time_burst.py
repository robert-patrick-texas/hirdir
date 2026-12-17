"""Time bursts of requests at once, against a server started as the acceptance scenarios
start one (P-372).

    uv run python -m scripts.time_burst                  every burst, on both inventories
    uv run python -m scripts.time_burst --runs 3         each burst three times
    uv run python -m scripts.time_burst --sizes 1000     one size of burst
    uv run python -m scripts.time_burst --give-up 2      clients that give up after 2 s

`make time-burst` runs the first. It is run as a module from the root of the repository,
since it starts its server with `tests/acceptance/conftest.py`: with the process of the
background work beside it and no ceiling on its load, on a folder of its own under
`TMPDIR` that is thrown away at the end. That is done for two inventories in turn: an
empty one, and the examples, which `hirdir admin load-examples` loads with the server
stopped.

A burst is as many reads at once of a page of 50 items, `GET /items?limit=50`, each on a
connection of its own. 0.2 s into it two quiet requests are sent, each alone: `GET
/health/live`, which waits for no turn at the database (P-368), and `GET /auth/me`, an
ordinary read, which waits its turn behind the burst. For each burst it prints how many
were answered, the median and the slowest of those answers, how many were answered busy
(`503`), any other answer, and the time of each quiet request.

With `--give-up`, each client of the burst gives up after so many seconds and closes its
connection, as a page of the web UI gives up after 30 s. The ordinary quiet read then
says how long the server went on with answers nobody read before it came to that read.

The host is shared, so the load average is printed beside every burst.
"""

import argparse
import asyncio
import os
import statistics
import tempfile
import time
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import httpx2
from tests.acceptance.conftest import ADMIN, Server, configured, started

SIZES = (60, 120, 300, 1000)
PAGE = "/items?limit=50"
QUIET = ("/health/live", "/auth/me")
# When the quiet requests are sent, in seconds after the burst begins, as P-368 did.
QUIET_AFTER = 0.2
# The longest any request is waited for, in seconds.
LONGEST = 600.0
WARM_UP = 5
GAVE_UP = "gave up"
NO_ANSWER = "no answer"


def load() -> float:
    """Return the load average of the host over the last minute."""
    return os.getloadavg()[0]


def shown(seconds: float) -> str:
    """Return a time in milliseconds under a second, and in seconds from one."""
    return f"{seconds * 1000:.0f} ms" if seconds < 1 else f"{seconds:.2f} s"


@dataclass(frozen=True)
class Burst:
    """What one burst came to: the time of each answer of `200`, how each other request
    ended, and the time of each quiet request."""

    size: int
    times: list[float]
    others: Counter[str]
    quiet: list[float]
    load: float

    def line(self) -> str:
        busy = self.others["503"]
        other = ", ".join(
            f"{count} {how}" for how, count in sorted(self.others.items()) if how != "503"
        )
        median = shown(statistics.median(self.times)) if self.times else "-"
        slowest = shown(max(self.times)) if self.times else "-"
        quiet = "".join(f"{shown(taken):>14}" for taken in self.quiet)
        return (
            f"{self.size:>7,}{len(self.times):>10,}{median:>10}{slowest:>10}{busy:>6}"
            f"{quiet}{self.load:>7.2f}  {other}"
        )


HEADER = (
    f"{'at once':>7}{'answered':>10}{'median':>10}{'slowest':>10}{'busy':>6}"
    + "".join(f"{path:>14}" for path in QUIET)
    + f"{'load':>7}  other"
)


async def burst(url: str, token: str, size: int, give_up: float | None) -> Burst:
    """Send a burst of reads at once, and the quiet requests among them, and return what
    came of it."""
    headers = {"Authorization": f"Bearer {token}"}
    limits = httpx2.Limits(max_connections=None, max_keepalive_connections=None)
    async with (
        httpx2.AsyncClient(base_url=url, headers=headers, limits=limits, timeout=LONGEST) as many,
        httpx2.AsyncClient(base_url=url, headers=headers, timeout=LONGEST) as alone,
    ):

        async def one() -> tuple[str, float]:
            began = time.monotonic()
            try:
                async with asyncio.timeout(give_up):
                    answer = await many.get(PAGE)
            except TimeoutError:
                return GAVE_UP, time.monotonic() - began
            except httpx2.HTTPError:
                return NO_ANSWER, time.monotonic() - began
            return str(answer.status_code), time.monotonic() - began

        async def quiet(path: str) -> float:
            await asyncio.sleep(QUIET_AFTER)
            began = time.monotonic()
            answer = await alone.get(path)
            answer.raise_for_status()
            return time.monotonic() - began

        sent = [asyncio.ensure_future(one()) for _ in range(size)]
        quiet_times = await asyncio.gather(*(quiet(path) for path in QUIET))
        answers = await asyncio.gather(*sent)
    times = [taken for how, taken in answers if how == "200"]
    others = Counter(how for how, _ in answers if how != "200")
    return Burst(size, times, others, list(quiet_times), load())


def timed(server: Server, sizes: Sequence[int], runs: int, give_up: float | None) -> None:
    """Warm the server up, then time each burst, as many times as asked."""
    signed_in = server.sign_in(*ADMIN)
    token = signed_in.headers["Authorization"].removeprefix("Bearer ")
    for _ in range(WARM_UP):
        signed_in.get(PAGE).raise_for_status()
    items = signed_in.get(PAGE).json()["total"]
    print(f"  {items:,} items, load {load():.2f}")
    print(f"  {HEADER}")
    for size in sizes:
        for _ in range(runs):
            print(f"  {asyncio.run(burst(server.url, token, size, give_up)).line()}", flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Time bursts of requests at once.")
    parser.add_argument("--sizes", type=int, nargs="+", default=SIZES, help="the bursts")
    parser.add_argument("--runs", type=int, default=1, help="how many times each burst")
    parser.add_argument(
        "--give-up", type=float, default=None, help="seconds after which a client gives up"
    )
    args = parser.parse_args(argv)
    print(f"before: load average {load():.2f} on {os.cpu_count()} cores")
    if args.give_up is not None:
        print(f"each client of a burst gives up after {args.give_up:g} s")
    with tempfile.TemporaryDirectory(prefix="time-burst-") as folder:
        print("an empty inventory:")
        with started(Path(folder) / "empty") as server:
            timed(server, args.sizes, args.runs, args.give_up)
        print("the examples:")
        state = Path(folder) / "examples"
        with started(state):
            pass
        configured(state).admin("load-examples")
        with started(state, first_admin=False) as server:
            timed(server, args.sizes, args.runs, args.give_up)
    print(f"after: load average {load():.2f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
