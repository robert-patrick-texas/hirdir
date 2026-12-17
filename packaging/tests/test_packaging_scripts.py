"""packaging/build-deb.sh, and parts of packaging/package-test.sh, run with stand-ins for
docker and the other tools that they call. `make deb` and `make package-test` run them
whole."""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

PACKAGING = Path(__file__).resolve().parents[1]
ROOT = PACKAGING.parent
SCRIPT = (PACKAGING / "package-test.sh").read_text(encoding="utf-8")


def function(name: str) -> str:
    """Return the text of one function of the package test, of one line or of several."""
    found = re.search(rf"^{name}\(\) {{( .*? }}|\n.*?^}})\n", SCRIPT, re.MULTILINE | re.DOTALL)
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


# docker exec: fails where the token is among its arguments; else prints what the file of
# its --env-file holds, that file's mode, the command it is to run, and what it was given
# on its input when it was given --interactive.
EXEC = """#!/usr/bin/env python3
import os, sys
if any("pkg-token-0001" in arg for arg in sys.argv):
    sys.exit("the token is on the command line of docker exec")
env_file = sys.argv[sys.argv.index("--env-file") + 1]
given = sys.stdin.read().strip() if "--interactive" in sys.argv else "-"
said = open(env_file).read().strip(), oct(os.stat(env_file).st_mode & 0o777)
print(*said, *sys.argv[sys.argv.index("pkg-container") + 1:], given)
"""


def test_a_client_command_in_the_container_has_its_token_from_a_file(tmp_path: Path) -> None:
    """Never from the command line of docker exec, which every user of the host sees in
    ps (P-371)."""
    said = run(
        tmp_path,
        f"work=$PWD container=pkg-container token=pkg-token-0001\n"
        f"{function('inside')}{function('with_token')}{function('cli')}"
        "cli items list\n"
        "printf 'pkg-code-0001\\n' | with_token --interactive hirdir profile access-code\n",
        {"docker": EXEC},
    )
    assert said.splitlines() == [
        "HIRDIR_TOKEN=pkg-token-0001 0o600 "
        "env HIRDIR_URL=http://127.0.0.1:8715 hirdir items list -",
        "HIRDIR_TOKEN=pkg-token-0001 0o600 hirdir profile access-code pkg-code-0001",
    ]
    # Every command of the package test that is given a token is given it so: the one
    # HIRDIR_TOKEN on a command line is one that is no token, to be refused.
    scripts = [SCRIPT] + [
        path.read_text(encoding="utf-8") for path in (PACKAGING / "package-test.d").glob("*.sh")
    ]
    given = {found for text in scripts for found in re.findall(r"HIRDIR_TOKEN=\S+", text)}
    assert given == {"HIRDIR_TOKEN=%s\\n'", "HIRDIR_TOKEN=not-a-token"}


# Every read, of the API or of the command line, is of the day on the clock, and the
# clock turns to the next day after the read that TURN names.
CLOCK = """
work=$PWD
echo 2026-12-16 >clock
reads=0
read_day() {
    reads=$((reads + 1))
    printf '{"as_of": "%s"}\\n' "$(cat clock)"
    if [ "$reads" = "$TURN" ]; then echo 2026-12-17 >clock; fi
}
api() { read_day >"$work/body"; }
report() { code=0; read_day >"$1"; }
"""


@pytest.mark.parametrize(
    ("turn", "reads"),
    [(1, 6), (2, 6), (3, 3)],
    ids=["before the command", "after the command", "after the reads"],
)
def test_a_report_and_the_command_line_are_read_on_one_day(
    tmp_path: Path, turn: int, reads: int
) -> None:
    """The package test compares a report that the command line prints with what the API
    answers, and a report counts by the day: a midnight between two reads is read past."""
    said = run(
        tmp_path,
        f"TURN={turn}\n{CLOCK}{function('json')}{function('one_day')}"
        'one_day /reports/capacity report out.json\necho "$reads $code $answered"\n',
        {},
    )
    printed = (tmp_path / "out.json").read_text()
    assert said.split(" ", 2) == [str(reads), "0", printed]


# docker build reads its Dockerfile; docker run lists what the build is given and makes
# the package where it is to be.
BUILDER = """#!/usr/bin/env python3
import os, subprocess, sys
if sys.argv[1] == "build":
    sys.stdin.read()
if sys.argv[1] == "run":
    volumes = {}
    for option, value in zip(sys.argv, sys.argv[1:]):
        if option == "--volume":
            outside, inside = value.split(":")[:2]
            volumes[inside] = outside
    listed = subprocess.run(
        ["tar", "--list", "--file", os.path.join(volumes["/in"], "source.tar")],
        capture_output=True, text=True, check=True,
    ).stdout
    open(os.environ["LISTED"], "w").write(listed)
    for arg in sys.argv:
        if arg.startswith("HIRDIR_VERSION="):
            name = "hirdir_" + arg.split("=")[1] + "_amd64.deb"
            open(os.path.join(volumes["/out"], name), "w").write("")
"""
# The documentation as make docs builds it from the tree, into the folder it is given.
DOCS = """#!/usr/bin/env bash
if [ "$1" = --version ]; then echo "uv 0.13.15"; exit 0; fi
while [ "$1" != --out ]; do shift; done
mkdir -p "$2/images"
echo built anew >"$2/index.html"
echo built anew >"$2/images/shown.png"
touch "$2/.nojekyll"
"""


def test_the_pages_and_pictures_that_a_package_ships_are_built_anew(tmp_path: Path) -> None:
    """Never the html/ that an earlier make docs left in the tree: its pages and pictures
    may be of files that were removed since, or that git ignores (P-342)."""
    tree = tmp_path / "tree"
    for name in ("build-deb.sh", "container/build.sh", "container/Dockerfile.build"):
        (tree / "packaging" / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(PACKAGING / name, tree / "packaging" / name)
    files = {
        ".gitignore": "/html/\n/dist/\n/src/hirdir/static/\n/images/private.png\n",
        "README.md": "# hirdir\n",
        "images/shown.png": "a picture\n",
        "images/private.png": "a picture that git ignores\n",
        "src/hirdir/__init__.py": "",
        "src/hirdir/static/index.html": "the web UI\n",
        # What an earlier make docs left.
        "html/index.html": "stale\n",
        "html/gone.html": "the page of a file removed since\n",
        "html/images/shown.png": "stale\n",
        "html/images/private.png": "a picture that git ignores\n",
        "html/.nojekyll": "",
    }
    for name, text in files.items():
        (tree / name).parent.mkdir(parents=True, exist_ok=True)
        (tree / name).write_text(text)
    # Added, not committed: a commit would need a name and the host's way of signing.
    for command in (["init", "--quiet"], ["add", "."]):
        subprocess.run(["git", "-C", str(tree), *command], check=True)  # noqa: S603, S607
    run(
        tmp_path,
        f"cd {tree}\nexport LISTED={tmp_path}/listed HIRDIR_UV_CACHE=\n"
        f"packaging/build-deb.sh {tmp_path}/out\n",
        {"docker": BUILDER, "uv": DOCS, "make": "#!/bin/sh\necho 1.2.3\n"},
    )
    listed = (tmp_path / "listed").read_text().split()
    shipped = sorted(name for name in listed if name.startswith("html/") and not name.endswith("/"))
    assert shipped == ["html/.nojekyll", "html/images/shown.png", "html/index.html"]
    assert "src/hirdir/static/index.html" in listed
    assert "images/private.png" not in listed
