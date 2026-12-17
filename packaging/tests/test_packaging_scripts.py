"""packaging/build-deb.sh, and parts of packaging/package-test.sh, run with stand-ins for
docker and the other tools that they call. `make deb` and `make package-test` run them
whole."""

import hashlib
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

PACKAGING = Path(__file__).resolve().parents[1]
ROOT = PACKAGING.parent
SCRIPT = (PACKAGING / "package-test.sh").read_text(encoding="utf-8")
# The package test and every file that it reads with source.
SCRIPTS = [SCRIPT] + [
    path.read_text(encoding="utf-8") for path in sorted((PACKAGING / "package-test.d").glob("*.sh"))
]


def function(*names: str) -> str:
    """Return the text of these functions of the package test, each of one line or of
    several, wherever it is written."""
    texts = []
    for name in names:
        pattern = rf"^{name}\(\) {{( .*? }}|\n.*?^}})\n"
        found = [
            one.group(0) for text in SCRIPTS for one in re.finditer(pattern, text, re.M | re.S)
        ]
        assert len(found) == 1, name
        texts += found
    return "".join(texts)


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


# What the Python of the package runs first under the stand-in docker: a urlopen that
# writes each request it is given to the file asked, and answers with a session.
URLOPEN = """import io, urllib.request

class Answer(io.BytesIO):
    code = status = 200
    headers = {"Content-Type": "application/json"}

def urlopen(request, timeout):
    body = request.data or b""
    with open("asked", "a") as asked:
        print(request.get_method(), request.full_url, request.get_header("Authorization"),
              body.decode() if body.startswith(b"{") else len(body), file=asked)
    return Answer(b'{"token": "pkg-session-0001"}')

urllib.request.urlopen = urlopen
"""

# docker exec: fails where a token or an access code of the test is among its arguments.
# It runs the Python of the package as this Python, after URLOPEN, with the environment
# that its --env-file gives. Any other command it prints, after what the file of its
# --env-file holds and that file's mode, with what it was given on its input when it was
# given --interactive.
EXEC = r"""#!/usr/bin/env python3
import os, subprocess, sys
args = sys.argv[2:]
if any(secret in arg for arg in args for secret in ("pkg-token-0001", "pkg-code-0001")):
    sys.exit("a secret is on the command line of docker exec")
env, said, interactive = {"PATH": os.environ["PATH"]}, [], False
while args[0].startswith("--"):
    option = args.pop(0)
    if option == "--interactive":
        interactive = True
    elif option == "--env":
        args.pop(0)
    elif option == "--env-file":
        name = args.pop(0)
        text = open(name).read().strip()
        env.update([text.split("=", 1)])
        said += [text, oct(os.stat(name).st_mode & 0o777)]
args.pop(0)
if args[:3] == ["/opt/hirdir/python/bin/python3", "-I", "-c"]:
    given = sys.stdin if interactive else subprocess.DEVNULL
    code = URLOPEN + args[3]
    done = subprocess.run([sys.executable, "-I", "-c", code, *args[4:]], env=env, stdin=given)
    sys.exit(done.returncode)
print(*said, *args, sys.stdin.read().strip() if interactive else "-")
""".replace("URLOPEN", repr(URLOPEN))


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
    # HIRDIR_TOKEN on a command line is one that is no token, to be refused; and no
    # script in quotes is given the token after it, but the printf of with_token and the
    # one of authorized, which writes it to a file for curl.
    given = {found for text in SCRIPTS for found in re.findall(r"HIRDIR_TOKEN=\S+", text)}
    assert given == {"HIRDIR_TOKEN=%s\\n'", "HIRDIR_TOKEN=not-a-token"}
    lines = [line for text in SCRIPTS for line in text.splitlines()]
    assert [line for line in lines if re.search(r"'\s+\"\$token\"", line)] == [
        '    (umask 077 && printf \'HIRDIR_TOKEN=%s\\n\' "$token" >"$work/token.env")',
        '    (umask 077 && printf \'Authorization: Bearer %s\\n\' "$token" >"$work/token.header")',
    ]


def test_a_request_in_a_container_has_its_token_from_a_file_and_a_code_on_its_input(
    tmp_path: Path,
) -> None:
    """The requests that the package test sends inside a container, straight to the
    service, by the Python of the package (P-371)."""
    said = run(
        tmp_path,
        "work=$PWD container=pkg-container clean_container=pkg-clean token=pkg-token-0001\n"
        f"{function('with_token')}{function('local_api')}{function('past_nginx')}"
        f"{function('stored_sums')}{function('clean_downloads')}"
        'local_api PATCH /items/IT-1 \'{"name": "Rex"}\'\n'
        'echo "$status $(cat body)"\n'
        "past_nginx 300\n"
        "stored_sums RF-1 RF-2\n"
        "clean_downloads pkg-admin pkg-code-0001 RF-3\n"
        "token= local_api GET /health/ready\n",
        {"docker": EXEC},
    )
    sha = hashlib.sha256(b'{"token": "pkg-session-0001"}').hexdigest()
    assert said.splitlines() == [
        '200 {"token": "pkg-session-0001"}',
        "200 application/json",
        sha,
        sha,
        f"RF-3 {sha}",
    ]
    api = "http://127.0.0.1:8715/api/v1"
    assert (tmp_path / "asked").read_text().splitlines() == [
        f'PATCH {api}/items/IT-1 Bearer pkg-token-0001 {{"name": "Rex"}}',
        f"POST {api}/imports/preview?entity=tags Bearer pkg-token-0001 300",
        f"GET {api}/reference-files/RF-1/content Bearer pkg-token-0001 0",
        f"GET {api}/reference-files/RF-2/content Bearer pkg-token-0001 0",
        f'POST {api}/auth/sign-in None {{"username": "pkg-admin", "access_code": "pkg-code-0001"}}',
        f"GET {api}/reference-files/RF-3/content Bearer pkg-session-0001 0",
        f"GET {api}/health/ready None 0",
    ]


def secretless(real: str) -> str:
    """A stand-in for a tool of the host that fails where a token or an access code of the
    test is among its arguments, which every user of the host sees in ps, and otherwise
    runs the tool itself."""
    return (
        "#!/bin/bash\n"
        "for given; do case $given in *pkg-token-0001* | *pkg-code-0001*)\n"
        '    echo "a secret is on the command line of ${0##*/}" >&2; exit 97 ;; esac; done\n'
        f'exec {real} "$@"\n'
    )


# curl, as the service answers through nginx: it fails where a token or an access code of
# the test is among its arguments. Each request is written to the file "asked": its
# method, its address, and each header and body that it reads from a file, with the mode
# of that file. Every answer is 200, with a session.
CURL = """#!PYTHON
import os, sys
args = sys.argv[1:]
if any(secret in arg for arg in args for secret in ("pkg-token-0001", "pkg-code-0001")):
    sys.exit("a secret is on the command line of curl")
given, files, address = {}, [], None
while args:
    option = args.pop(0)
    if not option.startswith("--"):
        address = option
    elif option not in ("--silent", "--insecure"):
        value = given[option] = args.pop(0)
        if value.startswith("@"):
            files += [open(value[1:]).read().strip(), oct(os.stat(value[1:]).st_mode & 0o777)]
with open("asked", "a") as asked:
    print(given["--request"], address, *files, file=asked)
open(given["--output"], "w").write('{"token": "pkg-session-0001"}')
open(given["--dump-header"], "w").write("HTTP/1.1 200 OK\\r\\n")
print(200, end="")
"""


def test_no_token_and_no_access_code_is_on_a_command_line_of_the_host(tmp_path: Path) -> None:
    """Every user of the host sees the command lines of the package test in ps. So curl
    reads the token and a body from files that only this user can read, python3 is given
    an access code on its input, and so is a request in the container (P-376)."""
    python = shutil.which("python3")
    assert python is not None
    said = run(
        tmp_path,
        "work=$PWD container=pkg-container prefix=/hirdir port=8443 responses=0\n"
        "declare -A codes_0016=([person]=pkg-code-0001)\n"
        + function("request", "authorized", "api", "json_field", "sign_in_body", "sign_in")
        + function("signed_0016", "fed_inside", "with_token", "local_api", "local_status")
        + "mode=fresh token=pkg-token-0001\n"
        'api POST /users \'{"access_code": "pkg-code-0001"}\'\n'
        "sign_in pkg-admin pkg-code-0001\n"
        'echo "$status $token"\n'
        "signed_0016 person\n"
        "mode=failed-upgrade token=pkg-token-0001\n"
        'api POST /users \'{"access_code": "pkg-code-0001"}\'\n'
        'local_status POST /api/v1/auth/sign-in "$(sign_in_body pkg-admin pkg-code-0001)"\n',
        {
            "curl": CURL.replace("PYTHON", sys.executable),
            "python3": secretless(python),
            "docker": EXEC,
        },
    )
    assert said.splitlines() == ["200 pkg-session-0001", "200"]
    nginx = "https://127.0.0.1:8443/hirdir/api/v1"
    service = "http://127.0.0.1:8715/api/v1"
    code = '"access_code": "pkg-code-0001"'
    admin = f'{{"username": "pkg-admin", {code}}}'
    person = f'{{"username": "upgrade-16-person", {code}}}'
    assert (tmp_path / "asked").read_text().splitlines() == [
        f"POST {nginx}/users Authorization: Bearer pkg-token-0001 0o600 {{{code}}} 0o600",
        f"POST {nginx}/auth/sign-in Authorization: Bearer 0o600 {admin} 0o600",
        f"POST {nginx}/auth/sign-in Authorization: Bearer 0o600 {person} 0o600",
        f"POST {service}/users Bearer pkg-token-0001 {{{code}}}",
        f"POST {service}/auth/sign-in None {admin}",
    ]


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
