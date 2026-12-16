"""A server that an acceptance scenario started is never left running
(tests/acceptance/conftest.py): one that does not stop in time is killed."""

import signal
import subprocess
import sys

from tests.acceptance.conftest import wait_or_kill

# A process that does not stop when it is told to, as a server that hangs on its way down.
DEAF = """
import signal, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print("ready", flush=True)
time.sleep(60)
"""


def test_a_process_that_does_not_stop_in_time_is_killed() -> None:
    process = subprocess.Popen(  # noqa: S603 - our own command with fixed arguments
        [sys.executable, "-c", DEAF], stdout=subprocess.PIPE
    )
    try:
        assert process.stdout is not None
        assert process.stdout.readline() == b"ready\n"
        process.terminate()
        wait_or_kill(process, 0.2)
        assert process.returncode == -signal.SIGKILL
    finally:
        process.kill()
        process.wait()
