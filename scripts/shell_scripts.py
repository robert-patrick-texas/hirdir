"""Print every shell script that git tracks, one to a line: each file whose first line
runs sh or bash, by its path or through env, or names the shell of a file that another
script reads with source by a name that it works out. `make check` runs shellcheck on
them, and tests/unit/test_shell_scripts.py holds each to the rule of removes."""

import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# The first line of a shell script: a #! that runs sh or bash, with env and its options or
# without, or the shell that shellcheck is told a file is written for. A line may end in
# CRLF.
FIRST = re.compile(r"#!\s*\S*/(env\s+(-\S+\s+)*)?(ba)?sh(\s|$)|# shellcheck shell=")


def is_shell(first: bytes) -> bool:
    """Say whether the first line of a file makes it a shell script."""
    return FIRST.match(first.decode("utf-8", "replace")) is not None


def shell_scripts() -> list[Path]:
    """Return every shell script that git tracks."""
    listed = subprocess.run(
        ["git", "ls-files", "-z"],  # noqa: S607 - git from the PATH, as make check runs it
        cwd=ROOT,
        capture_output=True,
        check=True,
    ).stdout.split(b"\0")
    found = []
    for name in filter(None, listed):
        path = ROOT / name.decode()
        if path.is_file():
            with path.open("rb") as text:
                if is_shell(text.readline()):
                    found.append(path)
    return found


if __name__ == "__main__":
    for path in shell_scripts():
        print(path.relative_to(ROOT))
