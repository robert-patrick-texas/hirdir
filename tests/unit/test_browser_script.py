"""Where `make browser` runs the browser scenarios (P-353): in a container with no network
of the host's, unless `--host` is given, and how many files at once. `docker`, `uv` and
`node` are stood in for here: the scenarios themselves are run by `make browser`."""

import json
import os
import shutil
import signal
import socket
import subprocess
import time
from itertools import pairwise
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
# The tools of the host that the script uses, named one by one, so that a host with no
# docker can be stood in for.
TOOLS = (
    *("bash", "cat", "date", "dirname", "env", "flock", "git", "grep", "id", "mkdir", "od"),
    *("python3", "readlink", "rm", "sed", "sleep", "sort", "ss", "tail", "touch", "tr"),
)
DOCKER = """#!/usr/bin/env python3
import json, os, signal, sys, time
with open(os.environ["CALLS"], "a") as calls:
    calls.write(json.dumps(sys.argv[1:]) + "\\n")
if sys.argv[1] == "run":
    if os.environ.get("HANG"):
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(130))
        time.sleep(60)
    sys.exit(int(os.environ.get("ENDS_WITH", "0")))
"""
# As the inventory is made, in its folder, it says whether the port there is claimed:
# whether another run, or a scenario of make acceptance, could draw it too.
UV = """#!/usr/bin/env bash
case "$*" in
    "python dir") echo /opt/pythons ;;
    *test_load.py*) echo "${FREE:-62}" ;;
    *"hirdir admin migrate")
        python3 -c 'import socket
with socket.socket(type=socket.SOCK_DGRAM) as other:
    try:
        other.bind(("127.0.0.1", int(open("port").read())))
        print("the port is not claimed")
    except OSError:
        print("the port is claimed")'
        exit 1 ;;
    *) echo "not here: uv $*" >&2; exit 1 ;;
esac
"""


class Tree:
    """A tree with the script in it, and a host that the test says the tools of."""

    def __init__(self, path: Path) -> None:
        self.path = path / "tree"
        self.bin = path / "bin"
        self.calls_file = path / "calls"
        for folder in ("scripts", "web/e2e", "web/node_modules/.bin"):
            (self.path / folder).mkdir(parents=True)
        self.bin.mkdir()
        for name in ("browser.sh", "browser.Dockerfile"):
            shutil.copy(ROOT / "scripts" / name, self.path / "scripts" / name)
        (self.path / "tests/acceptance").mkdir(parents=True)
        shutil.copy(ROOT / "tests/acceptance/ports.py", self.path / "tests/acceptance/ports.py")
        versions = {"devDependencies": {"@playwright/test": "1.2.3", "vite": "9.9.9"}}
        (self.path / "web/package.json").write_text(json.dumps(versions, indent=2))
        for name in ("circuits", "stack"):
            (self.path / f"web/e2e/{name}.spec.ts").write_text("")
        self.tool("web/node_modules/.bin/playwright", "#!/bin/sh\n", self.path)
        for name in TOOLS:
            found = shutil.which(name)
            assert found is not None, name
            (self.bin / name).symlink_to(found)
        self.tool("docker", DOCKER)
        self.tool("uv", UV)
        self.tool("node", '#!/bin/sh\nprintf "ordinary\\tchromium\\t\\n"\n')

    def tool(self, name: str, text: str, folder: Path | None = None) -> None:
        path = (folder or self.bin) / name
        path.write_text(text)
        path.chmod(0o755)

    def start(self, *arguments: str, **env: str) -> subprocess.Popen[str]:
        return subprocess.Popen(  # noqa: S603 - our own script with fixed arguments
            [str(self.path / "scripts/browser.sh"), *arguments],
            env={"PATH": str(self.bin), "HOME": "/nowhere", "CALLS": str(self.calls_file), **env},
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def run(self, *arguments: str, **env: str) -> tuple[int, str]:
        """Run the script to its end. Return its exit status and what it said."""
        process = self.start(*arguments, **env)
        said, _ = process.communicate(timeout=30)
        return process.returncode, said

    def calls(self, first: str) -> list[list[str]]:
        """What docker was asked, of one command of its."""
        if not self.calls_file.exists():
            return []
        asked = [json.loads(line) for line in self.calls_file.read_text().splitlines()]
        return [call for call in asked if call[0] == first]


@pytest.fixture
def tree(tmp_path: Path) -> Tree:
    return Tree(tmp_path)


def after(call: list[str], option: str) -> list[str]:
    """Return every value that an option is given in a call."""
    return [value for name, value in pairwise(call) if name == option]


def test_the_scenarios_run_in_a_container_with_no_network(tree: Tree) -> None:
    status, said = tree.run("--built", "circuits", "stack.spec.ts")
    assert status == 0, said
    (built,) = tree.calls("build")
    # The browsers of the Playwright that the web UI names, by a tag that the next build
    # reuses and one of this run's own, which goes when it ends.
    assert after(built, "--build-arg") == ["PLAYWRIGHT=1.2.3"]
    shared, own = after(built, "--tag")
    assert shared == "hirdir-browser:1.2.3"
    assert own.startswith("hirdir-browser:run-")
    (ran,) = tree.calls("run")
    assert after(ran, "--network") == ["none"]
    assert after(ran, "--user") == [f"{os.getuid()}:{os.getgid()}"]
    root = str(tree.path)
    volumes = after(ran, "--volume")
    assert f"{root}:{root}" in volumes
    assert "/opt/pythons:/opt/pythons:ro" in volumes
    # Nothing else of the host is to be written from inside.
    assert [one for one in volumes if not one.endswith(":ro")] == [f"{root}:{root}"]
    image = ran.index(own)
    assert ran[image + 1 :] == [
        *("scripts/browser.sh", "--host", "--built", "circuits.spec.ts", "stack.spec.ts"),
    ]
    assert tree.calls("image") == [["image", "rm", own]]


@pytest.mark.parametrize(
    ("env", "files"),
    [({}, "6"), ({"FREE": "4"}, "3"), ({"FREE": "1"}, "1"), ({"E2E_WORKERS": "11"}, "11")],
    ids=["many free", "few free", "one free", "asked for"],
)
def test_no_more_files_at_once_than_the_one_server_bears(
    tree: Tree, env: dict[str, str], files: str
) -> None:
    status, said = tree.run("--built", **env)
    assert status == 0, said
    (ran,) = tree.calls("run")
    assert f"E2E_WORKERS={files}" in after(ran, "--env")


def test_what_the_container_ends_with_is_what_the_run_ends_with(tree: Tree) -> None:
    status, _ = tree.run("--built", "--last-failed", ENDS_WITH="1")
    assert status == 1
    (ran,) = tree.calls("run")
    assert ran[-4:] == ["scripts/browser.sh", "--host", "--built", "--last-failed"]
    assert len(tree.calls("image")) == 1


def test_a_run_that_is_stopped_stops_its_container_and_takes_its_tag_away(tree: Tree) -> None:
    process = tree.start("--built", HANG="1")
    until = time.monotonic() + 20
    while not tree.calls("run") and time.monotonic() < until:
        time.sleep(0.05)
    process.send_signal(signal.SIGTERM)
    said, _ = process.communicate(timeout=20)
    assert process.returncode == 130, said
    assert "interrupted" in said
    assert len(tree.calls("image")) == 1


def test_what_a_stopped_run_did_not_end_is_run_again_whole(tree: Tree) -> None:
    """A run that is stopped leaves no record of the project it was in, nor of those after
    it: that is no word that nothing failed."""
    node = shutil.which("node")
    assert node is not None
    (tree.bin / "node").unlink()
    (tree.bin / "node").symlink_to(node)
    (tree.path / "web/scripts").mkdir()
    shutil.copy(ROOT / "web/scripts/e2e-plan.mjs", tree.path / "web/scripts/e2e-plan.mjs")
    state = tree.path / "dev-data/browser"
    (state / "last").mkdir(parents=True)
    for name, text in {".scratch": "", "port": "18999\n", "access-code": "x"}.items():
        (state / name).write_text(text)
    names = ("passed", "failed", "stopped", "never-begun", "broken")
    (state / "plan.tsv").write_text("".join(f"{one}\t{one} alone\te2e/{one}.ts\n" for one in names))

    def left(name: str, status: str, *failed: str) -> None:
        record = {"status": status, "failedTests": failed}
        (state / f"last/{name}.json").write_text(json.dumps(record))

    left("passed", "passed")
    left("failed", "failed", "one", "two")
    left("stopped", "interrupted", "one")
    left("broken", "failed")

    status, said = tree.run("--host", "--last-failed", "--plan")

    assert status == 0, said
    assert [line for line in said.splitlines() if "\t" in line] == [
        "failed\tfailed alone\t",
        "stopped\tstopped alone\te2e/stopped.ts",
        "never-begun\tnever-begun alone\te2e/never-begun.ts",
        "broken\tbroken alone\te2e/broken.ts",
    ]
    for name in names:
        left(name, "passed")
    status, said = tree.run("--host", "--last-failed", "--plan")
    assert (status, "nothing failed in the last run" in said) == (0, True), said


def test_a_host_with_no_docker_is_told_the_two_ways_on(tree: Tree) -> None:
    (tree.bin / "docker").unlink()
    status, said = tree.run("--built")
    assert status == 1
    assert "docker" in said
    assert "--host" in said


def test_on_the_host_and_for_a_plan_alone_no_container_is_made(tree: Tree) -> None:
    # On the host it goes on to the inventory, which the stand-in for uv refuses.
    status, said = tree.run("--host", "--built")
    assert (status, tree.calls("run")) == (1, [])
    assert "the inventory was not made" in said
    status, said = tree.run("--plan")
    assert (status, tree.calls("run")) == (0, []), said
    assert "ordinary" in said


def test_the_port_drawn_is_claimed_until_the_run_ends(tree: Tree) -> None:
    status, said = tree.run("--host", "--built")
    assert status == 1
    assert "the port is claimed" in said
    port = int((tree.path / "dev-data/browser/port").read_text())
    # Below the ports that the system gives out by itself, as make acceptance draws one.
    assert 20000 <= port < 32768
    # Let go once the run has ended.
    until = time.monotonic() + 10
    while True:
        with socket.socket(type=socket.SOCK_DGRAM) as other:
            try:
                other.bind(("127.0.0.1", port))
                break
            except OSError:
                assert time.monotonic() < until, "the claim outlived the run"
        time.sleep(0.05)
