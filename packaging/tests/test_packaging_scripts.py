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
from tests.stand_ins import stand_ins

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


def run(folder: Path, script: str, tools: dict[str, str], status: int = 0) -> str:
    """Run a script of bash in a folder, as the package test runs, with these stand-ins
    before the tools of the host, and see that it ends with this status. Return what it
    printed, and what it said on its errors after that."""
    tools_first = stand_ins(folder / "bin", tools)
    bash = shutil.which("bash")
    assert bash is not None
    done = subprocess.run(  # noqa: S603 - our own script, with stand-ins of our own
        [bash, "-c", f"set -euo pipefail\n{script}"],
        cwd=folder,
        env={"PATH": f"{tools_first}:/usr/bin:/bin"},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert done.returncode == status, done.stdout + done.stderr
    return done.stdout + done.stderr if status else done.stdout


# docker run: says whether the port that the browser is to listen on is claimed, so that
# no other run of a test on the host could draw it too.
DOCKER = """#!/usr/bin/env python3
import sys
sys.path.insert(0, PORTS)
import ports
if sys.argv[1] == "run":
    port = int(sys.argv[sys.argv.index("--port") + 1])
    said = "claimed" if ports.claimed(port) else "not claimed"
    print("the port is", said, file=sys.stderr)
""".replace("PORTS", repr(str(ROOT / "tests/acceptance")))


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
# given --interactive. It writes the container that it runs in to the file "into".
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
with open("into", "a") as into:
    print(args.pop(0), file=into)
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
        f"{function('inside', 'cli')}"
        "cli items list\n"
        "printf 'pkg-code-0001\\n' | inside --token --fed hirdir profile access-code\n",
        {"docker": EXEC},
    )
    assert said.splitlines() == [
        "HIRDIR_TOKEN=pkg-token-0001 0o600 "
        "env HIRDIR_URL=http://127.0.0.1:8715 hirdir items list -",
        "HIRDIR_TOKEN=pkg-token-0001 0o600 hirdir profile access-code pkg-code-0001",
    ]
    # Every command of the package test that is given a token is given it so: the one
    # HIRDIR_TOKEN on a command line is one that is no token, to be refused; and no
    # script in quotes is given the token after it, but the printf of inside --token and the
    # one of authorized, which writes it to a file for curl.
    given = {found for text in SCRIPTS for found in re.findall(r"HIRDIR_TOKEN=\S+", text)}
    assert given == {"HIRDIR_TOKEN=%s\\n'", "HIRDIR_TOKEN=not-a-token"}
    lines = [line.strip() for text in SCRIPTS for line in text.splitlines()]
    assert [line for line in lines if re.search(r"'\s+\"\$token\"", line)] == [
        '(umask 077 && printf \'HIRDIR_TOKEN=%s\\n\' "$token" >"$work/token.env")',
        '(umask 077 && printf \'Authorization: Bearer %s\\n\' "$token" >"$work/token.header")',
    ]


def test_a_request_in_a_container_has_its_token_from_a_file_and_a_code_on_its_input(
    tmp_path: Path,
) -> None:
    """The requests that the package test sends inside a container, straight to the
    service, by the Python of the package (P-371)."""
    said = run(
        tmp_path,
        "work=$PWD container=pkg-container clean_container=pkg-clean token=pkg-token-0001\n"
        + function("inside", "local_api", "past_nginx", "stored_sums", "clean_downloads")
        + 'local_api PATCH /items/IT-1 \'{"name": "Rex"}\'\n'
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
    # Each in the container of the pass, but the download on the second, clean host.
    assert (tmp_path / "into").read_text().split() == [
        *["pkg-container"] * 3,
        "pkg-clean",
        "pkg-container",
    ]


def test_hirdir_admin_is_given_a_code_on_its_input_from_0_9_26(tmp_path: Path) -> None:
    """From 0.9.26 `--access-code` of `hirdir admin` takes no value and reads the code on
    its input, so the package test gives it there. A release before takes the code only
    as the value of the option, on the command line, and is given it so (P-382)."""
    said = run(
        tmp_path,
        "work=$PWD container=pkg-container\n"
        + function("inside", "admin_code")
        + "admin_code 0.9.26 pkg-code-0001 create-user pkg-admin --role admin\n"
        "admin_code 1.0.0 pkg-code-0001 reset-access-code pkg-admin\n"
        "admin_code 0.9.25 old-code-0001 reset-access-code pkg-admin\n",
        {"docker": EXEC},
    )
    assert said.splitlines() == [
        "hirdir admin create-user pkg-admin --role admin --access-code pkg-code-0001",
        "hirdir admin reset-access-code pkg-admin --access-code pkg-code-0001",
        "hirdir admin reset-access-code pkg-admin --access-code old-code-0001 -",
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
        + function("signed_0016", "inside", "local_api", "local_status")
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
    # Nor does grep look for one in a file, which would put it on grep's command line: the
    # shell itself looks, by contains.
    secret = r'"\$\{?\w*(code|token|secret|value)\w*\}?"'
    lines = [line for text in SCRIPTS for line in text.splitlines()]
    assert [line for line in lines if re.search(rf"\bgrep\b[^|;]*{secret}", line)] == []


# Every read, of the API or of the command line, is of the day on the clock, and the
# clock turns to the next day after the read that TURN names. The API answers a report
# as JSON and an export as CSV, and so does the command line.
CLOCK = """
work=$PWD
echo 2026-12-16 >clock
reads=0
read_day() {
    reads=$((reads + 1))
    case $FORMAT in
        json) printf '{"as_of": "%s"}\\n' "$(cat clock)" ;;
        csv) printf 'as_of\\n%s\\n' "$(cat clock)" ;;
    esac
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
@pytest.mark.parametrize(
    ("read", "form"),
    [("GET /reports/capacity", "json"), ('POST /exports \'{"format": "csv"}\'', "csv")],
    ids=["a report", "an export"],
)
def test_the_api_and_the_command_line_are_read_on_one_day(
    tmp_path: Path, turn: int, reads: int, read: str, form: str
) -> None:
    """The package test compares a report or an export that the command line prints with
    what the API answers, and both count by the day: a midnight between two reads is read
    past (P-367, P-376)."""
    said = run(
        tmp_path,
        f"TURN={turn} FORMAT={form}\n{CLOCK}{function('json', 'one_day')}"
        f'one_day {read} -- report out\necho "$reads $code"\necho "$answered"\n',
        {},
    )
    printed = (tmp_path / "out").read_text()
    # The answer of the API is left as it came, and a report's is kept as JSON too.
    assert (tmp_path / "body").read_text() == printed
    counted, answered = said.split("\n", 1)
    assert counted == f"{reads} 0"
    assert answered == printed or form == "csv"


# S16 on a clock: every read of the API or of the command line is of the day on the clock,
# which turns to the next day after the read that TURN names. An export is CSV, or JSON
# where it is asked for so.
S16_CLOCK = """
work=$PWD
echo 2026-12-16 >clock
reads=0
read_day() {
    reads=$((reads + 1))
    case $1 in
        json) printf '{"records": [{"as_of": "%s"}]}\\n' "$(cat clock)" ;;
        *) printf 'as_of\\n%s\\n' "$(cat clock)" ;;
    esac
    if [ "$reads" = "$TURN" ]; then echo 2026-12-17 >clock; fi
}
api() { case $3 in *'"format": "json"'*) read_day json ;; *) read_day csv ;; esac >"$work/body"; }
cli_run() {
    local out=$1
    shift
    code=0
    case "$*" in *"--format json"*) read_day json ;; *) read_day csv ;; esac >"$out"
}
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1"; }
"""


@pytest.mark.parametrize("turn", range(1, 14))
def test_s16_compares_each_export_of_items_with_one_of_the_same_day(
    tmp_path: Path, turn: int
) -> None:
    """S16 compares what the command line writes of the items a filter finds with what
    POST /exports gives, and an export of items has columns worked out by the day. The
    export that files() made earlier in the pass is the first read here; wherever the day
    turns, the two of each pair are read on one day, and each check passes (P-382 (3))."""
    said = run(
        tmp_path,
        f"TURN={turn}\n{S16_CLOCK}"
        + function("expect", "json", "one_day", "export_request", "items_exported")
        + "filter='lifecycle_state:eq:Prod'\n"
        'api POST /exports "$(export_request csv "$filter")"\n'
        'cp "$work/body" "$work/export.csv"\n'
        'items_exported "$filter"\n',
        {},
    )
    assert [line.split(" ", 1)[0] for line in said.splitlines()] == ["PASS"] * 3, said


@pytest.mark.parametrize(
    ("given", "said"),
    [
        ("--fresh --browser-check", "usage: packaging/package-test.sh [--e2e] [--upgrade | "),
        ("--browser-check --e2e", "package-test: there is no dist/hirdir_1.2.3_amd64.deb."),
        ("--upgrade-alone", "package-test: there is no dist/hirdir_1.2.3_amd64.deb."),
        ("--nothing", "usage: packaging/package-test.sh [--e2e] [--upgrade | "),
    ],
    ids=["two passes", "the short check", "the upgrade alone", "no such option"],
)
def test_one_pass_is_named_at_most(tmp_path: Path, given: str, said: str) -> None:
    """A pass that is named is known, and two named together are refused before anything
    is looked for; the short browser check is a pass of its own (P-305)."""
    (tmp_path / "packaging").mkdir()
    shutil.copy(PACKAGING / "package-test.sh", tmp_path / "packaging/package-test.sh")
    out = run(
        tmp_path,
        f"bash packaging/package-test.sh {given}\n",
        {"make": "#!/bin/sh\necho 1.2.3\n"},
        status=2,
    )
    assert out.startswith(said)


# dpkg-deb, as it reads a package of version 1.2.3 with one migration.
DPKG_DEB = """#!PYTHON
import io, sys, tarfile
if sys.argv[1] == "-f":
    print("1.2.3")
elif sys.argv[1] == "--fsys-tarfile":
    name = "./opt/hirdir/venv/lib/site-packages/hirdir/db/migrations/versions/m_0001.py"
    entry, held = tarfile.TarInfo(name), b'revision = "0001"\\n'
    entry.size = len(held)
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as out:
        out.addfile(entry, io.BytesIO(held))
"""


@pytest.mark.parametrize(
    ("given", "stops", "at"),
    [
        ("--fresh", "build", 'docker build --quiet --tag "$image" -'),
        ("--fresh", "port", 'port=$(docker port "$container" 443/tcp'),
        ("", "build", ""),
    ],
    ids=["a command that fails", "an output that is read into a name", "every pass"],
)
def test_a_pass_that_stops_says_so_and_names_the_command(
    tmp_path: Path, given: str, stops: str, at: str
) -> None:
    """set -e stops a pass at a command that fails. The pass then ends with a FAIL line
    that names the command, and never without one (P-397)."""
    shutil.copytree(PACKAGING, tmp_path / "packaging", ignore=shutil.ignore_patterns("tests"))
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist/hirdir_1.2.3_amd64.deb").write_text("")
    said = run(
        tmp_path,
        f"bash packaging/package-test.sh {given}\n",
        {
            "make": "#!/bin/sh\necho 1.2.3\n",
            "git": "#!/bin/sh\ncat >/dev/null\n",
            "dpkg-deb": DPKG_DEB.replace("PYTHON", sys.executable),
            "docker": f'#!/bin/sh\ncase "$*" in "{stops} "*) echo "no $1 today" >&2; exit 7 ;;'
            " *is-system-running) echo running ;; esac\n",
        },
        status=1 if not given else 7,
    )
    assert f"no {stops} today" in said
    failed = [line for line in said.splitlines() if line.startswith("FAIL  ")]
    fresh = "FAIL  pkg the fresh pass ran to its end (it stopped with status 7 at container.sh, "
    if given:
        assert len(failed) == 1, said
        assert failed[0].startswith(fresh), said
        assert at in failed[0]
    else:
        # Each pass says it once, and the list at the end says it again.
        assert len(failed) == 4, said
        assert sum(line.startswith(fresh) for line in failed) == 2, said


@pytest.mark.parametrize(
    ("said", "shown"),
    [
        ("schema revision: 0024 (this version expects 0024)\nintegrity check: ok", "0024"),
        ("reading\nhirdir: the database is locked", "hirdir: the database is locked"),
    ],
    ids=["read", "not read"],
)
def test_the_schema_revision_is_read_or_why_it_is_not(
    tmp_path: Path, said: str, shown: str
) -> None:
    """A check of the schema revision that finds none shows what hirdir admin check said,
    and does not stop the pass (P-397)."""
    script = (
        f"container=pkg\n{function('inside', 'revision_now')}"
        'revision=$(revision_now)\necho "$revision"\n'
    )
    answer = f"#!/bin/sh\ncat <<'SAID' >&2\n{said}\nSAID\nexit 1\n"
    assert run(tmp_path, script, {"docker": answer}) == f"{shown}\n"


@pytest.mark.parametrize("e2e", [0, 1], ids=["by itself", "with every browser scenario"])
def test_every_pass_runs_the_short_check_last_once_the_others_have_ended(
    tmp_path: Path, e2e: int
) -> None:
    """The first three passes may run side by side, and the short browser check runs by
    itself once they have ended: a container that starts changes the host's network under
    a browser (P-309). With --e2e, the fresh pass runs every browser scenario, the short
    check's among them, and the check does not run again."""
    (tmp_path / "packaging/container").mkdir(parents=True)
    (tmp_path / "packaging/container/Dockerfile.systemd").write_text("")
    out = run(
        tmp_path,
        f"ended= stopped_at= mode= e2e={e2e} deb=dist/new.deb version=1.2.3 head=0021\n"
        "previous=dist/old.deb previous_version=1.2.2 previous_head=0020 crossing='no migration'\n"
        "passes_at_once() { echo 3; }\n"
        "one_pass() {\n"
        '    echo "began $*" >>"$OLDPWD/order"\n'
        "    sleep 0.1\n"
        '    echo "ended $1" >>"$OLDPWD/order"\n'
        '    echo "package-test: ${1#--}: 1 PASS, 0 FAIL, 0 SKIP"\n'
        "}\n"
        f"cd {tmp_path}\nOLDPWD={tmp_path}\n{function('stopped', 'every_pass')}every_pass\n",
        {"docker": "#!/bin/sh\ncat >/dev/null\n"},
    )
    assert out.endswith("package-test: all checks passed\n"), out
    order = (tmp_path / "order").read_text().splitlines()
    others = ["--upgrade", "--failed-upgrade", "--fresh --e2e" if e2e else "--fresh"]
    assert sorted(line for line in order if line.startswith("began")) == sorted(
        [f"began {one}" for one in others] + ([] if e2e else ["began --browser-check"])
    )
    if not e2e:
        assert order[-2:] == ["began --browser-check", "ended --browser-check"]


# The answers of the API to a preview of more than a hundred rows: the job, at once, and
# then the job as it is read, previewing until its third read.
PREVIEWED = """
work=$PWD reads=0
posted() {
    status=$ANSWER
    echo '{"job": {"hid": "IJ-1", "status": "previewing"}, "rows": []}' >"$work/body"
}
api() {
    status=200
    case $2 in
        /imports/IJ-1)
            reads=$((reads + 1))
            if [ "$reads" -lt 3 ]; then now=previewing; else now=previewed; fi
            echo '{"hid": "IJ-1", "status": "'$now'", "not_reported_first": ["IT-1"]}' >"$work/body"
            ;;
        "/imports/IJ-1/rows?limit=100") echo '{"items": [{"row": 2}]}' >"$work/body" ;;
    esac
}
"""


@pytest.mark.parametrize(
    ("path", "answer", "body"),
    [
        (
            "/imports/preview?entity=tags",
            202,
            {
                "job": {"hid": "IJ-1", "not_reported_first": ["IT-1"], "status": "previewed"},
                "rows": [{"row": 2}],
                "not_reported_first": ["IT-1"],
            },
        ),
        (
            "/imports/preview?entity=tags",
            201,
            {"job": {"hid": "IJ-1", "status": "previewing"}, "rows": []},
        ),
        ("/items/bulk-update", 202, {"job": {"hid": "IJ-1", "status": "previewing"}, "rows": []}),
    ],
    ids=["previewed in the background", "previewed at once", "no preview"],
)
def test_a_preview_answered_202_is_followed_until_it_is_previewed(
    tmp_path: Path, path: str, answer: int, body: dict
) -> None:
    """Whatever reads the answer of a preview reads a preview worked in the background as
    one worked in its request, with the status as it came (P-325)."""
    out = run(
        tmp_path,
        f"ANSWER={answer}\n{PREVIEWED}"
        + function("json_field", "json", "previewed_by", "followed", "send")
        + f"send '{path}' file.csv\n"
        + 'echo "$status $reads"\n',
        {},
    )
    assert out == f"{answer} {3 if body.get('not_reported_first') else 0}\n"
    assert json.loads((tmp_path / "body").read_text()) == body


def test_a_preview_of_more_than_a_hundred_rows_is_answered_202_from_0_9_19(tmp_path: Path) -> None:
    """As a release before it answers 201 to every file it previews (P-325)."""
    out = run(
        tmp_path,
        "in_request_rows=100\n"
        + function("preview_status")
        + "for version in 0.9.18 0.9.19 1.0.0; do\n"
        + '    echo "$version $(preview_status 100) $(preview_status 101)"\n'
        + "done\n",
        {},
    )
    assert out.splitlines() == ["0.9.18 201 201", "0.9.19 201 202", "1.0.0 201 202"]


# What a package lists, as dpkg-deb -c prints it, and the calls of docker, each written to
# the file "said" with the PASS and FAIL lines of the package test, in their order.
LISTED = "-rw-r--r-- root/root 10 2026-12-01 00:00 ./usr/share/doc/hirdir/html/{}\n"
STARTED = """#!/bin/sh
echo "docker $1" >>said
case $1 in
    build) cat >/dev/null ;;
    exec) echo running ;;
    port) echo 127.0.0.1:12345 ;;
esac
"""


@pytest.mark.parametrize(
    ("pages", "seen"),
    [
        (["index.html", "docs/install.html"], "PASS  pkg the package has no HTML page"),
        (
            ["index.html", "STATUS.html", "notes/index.html"],
            "FAIL  pkg the package has no HTML page",
        ),
    ],
    ids=["none ignored", "two ignored"],
)
def test_a_package_with_a_page_of_a_file_that_git_ignores_fails_before_anything_starts(
    tmp_path: Path, pages: list[str], seen: str
) -> None:
    """Each page is asked about by its source: X.html is of X.md, and a directory's
    index.html of its README.md (P-342)."""
    (tmp_path / ".gitignore").write_text("/STATUS.md\n/notes/\n")
    (tmp_path / "packaging/container").mkdir(parents=True)
    (tmp_path / "packaging/container/Dockerfile.systemd").write_text("")
    subprocess.run(["git", "init", "--quiet", str(tmp_path)], check=True)  # noqa: S603, S607
    (tmp_path / "listed").write_text("".join(LISTED.format(page) for page in pages))
    run(
        tmp_path,
        "deb=new.deb container=pkg-container image=pkg-image work=$PWD mode=fresh\n"
        "section() { :; }\n"
        'pass() { echo "PASS  $*" >>said; }\n'
        'fail() { echo "FAIL  $*" >>said; }\n'
        + function("check", "expect", "inside", "start_container")
        + "start_container\n",
        {"dpkg-deb": "#!/bin/sh\ncat listed\n", "docker": STARTED},
    )
    said = (tmp_path / "said").read_text().splitlines()
    checked = next(n for n, line in enumerate(said) if "has no HTML page" in line)
    assert said[checked].startswith(seen)
    assert said.index("docker build") > checked
    if seen.startswith("FAIL"):
        assert said[checked : checked + 2] == [
            f"{seen} of a file that git ignores (got 'STATUS.md",
            "notes/README.md', wanted '')",
        ]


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
    # A new file that git does not ignore goes with what git tracks.
    (tree / "src/hirdir/new.py").write_text("")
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
    # The wheel is hatchling's, which leaves out what .gitignore names: the file goes
    # into the container with the source, and so does a new file that git does not ignore.
    assert {".gitignore", "src/hirdir/new.py"} <= set(listed)
