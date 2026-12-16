"""Parts of packaging/package-test.sh, each run by itself in bash, with stand-ins for the
tools that it calls. `make package-test` runs the whole on a package."""

import json
import re
import shutil
import subprocess
from pathlib import Path

PACKAGING = Path(__file__).resolve().parents[1]
ROOT = PACKAGING.parent
SCRIPT = (PACKAGING / "package-test.sh").read_text(encoding="utf-8")


def function(name: str) -> str:
    """Return the text of one function of the package test."""
    found = re.search(rf"^{name}\(\) {{\n.*?^}}\n", SCRIPT, re.MULTILINE | re.DOTALL)
    assert found is not None, name
    return found.group(0)


def run(folder: Path, script: str, tools: dict[str, str]) -> str:
    """Run a script of bash in a folder, as the package test runs, with these stand-ins
    before the tools of the host. Return what it printed."""
    stand_ins = folder / "bin"
    stand_ins.mkdir()
    for name, text in tools.items():
        (stand_ins / name).write_text(text)
        (stand_ins / name).chmod(0o755)
    bash = shutil.which("bash")
    assert bash is not None
    done = subprocess.run(  # noqa: S603 - our own script, with stand-ins of our own
        [bash, "-c", f"set -euo pipefail\n{script}"],
        cwd=folder,
        env={"PATH": f"{stand_ins}:/usr/bin:/bin"},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout


# docker run: says whether the port that the browser is to listen on is claimed, so that
# no other run of a test on the host could draw it too.
DOCKER = """#!/usr/bin/env python3
import socket, sys
if sys.argv[1] == "run":
    port = int(sys.argv[sys.argv.index("--port") + 1])
    with socket.socket(type=socket.SOCK_DGRAM) as other:
        try:
            other.bind(("127.0.0.1", port))
            print("the port is not claimed", file=sys.stderr)
        except OSError:
            print("the port is claimed", file=sys.stderr)
"""


def test_the_browser_listens_on_a_port_that_is_claimed(tmp_path: Path) -> None:
    playwright = tmp_path / "web/node_modules/@playwright/test"
    playwright.mkdir(parents=True)
    (playwright / "package.json").write_text(json.dumps({"version": "1.2.3"}))
    (tmp_path / "tests/acceptance").mkdir(parents=True)
    shutil.copy(ROOT / "tests/acceptance/ports.py", tmp_path / "tests/acceptance/ports.py")
    said = run(
        tmp_path,
        f"browser=pkg-browser\n{function('start_browser')}"
        'start_browser 2>"$PWD/docker.said"\necho "$PW_TEST_CONNECT_WS_ENDPOINT"\n',
        {"docker": DOCKER, "curl": "#!/bin/sh\n"},
    )
    endpoint = re.fullmatch(r"ws://127\.0\.0\.1:(\d+)/\n", said)
    assert endpoint is not None, said
    port = int(endpoint.group(1))
    # Below the ports that the system gives out by itself, as make acceptance draws one.
    assert 20000 <= port < 32768
    assert (tmp_path / "docker.said").read_text() == "the port is claimed\n"
