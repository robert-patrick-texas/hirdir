"""What every shell script that git tracks, and the Makefile, hold to."""

import importlib.util
import re
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[2]


def _load() -> ModuleType:
    """Load scripts/shell_scripts.py, which finds the scripts for make check too."""
    spec = importlib.util.spec_from_file_location(
        "shell_scripts", ROOT / "scripts" / "shell_scripts.py"
    )
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


FINDS = _load()
# A file that a script reads with source by its own name, from the root of the tree, as
# packaging/package-test.sh reads its sections: shellcheck -x -a checks it there.
SOURCED = re.compile(r"^\. (packaging/[\w./-]+\.sh)$", re.M)
# A remove, up to the end of its command, but not one of docker's.
REMOVE = re.compile(
    r"(?<!docker )(?<!image )(?<![\w./-])(?:rm|rmdir|unlink)\s[^;&|)>]*|\bfind\s[^;&|>]*-delete"
)
# A variable, or the output of a command, that is not guarded as ${name:?}.
UNGUARDED = re.compile(r"\$(?!\{\w+:\?\})[{(\w]")


def shell_scripts() -> list[Path]:
    found = FINDS.shell_scripts()
    for path in list(found):
        found += [ROOT / name for name in SOURCED.findall(path.read_text(encoding="utf-8"))]
    return found


@pytest.mark.parametrize(
    ("first", "shell"),
    [
        (b"#!/bin/sh\n", True),
        (b"#!/bin/bash -e\n", True),
        (b"#!/usr/bin/env bash\n", True),
        (b"#!/usr/bin/env -S bash -e\n", True),
        (b"#! /bin/sh\n", True),
        (b"#!/bin/sh\r\n", True),
        (b"# shellcheck shell=bash\n", True),
        (b"#!/usr/bin/env python3\n", False),
        (b"#!/bin/zsh\n", False),
        (b"#!/bin/dash\n", False),
        (b"#!/bin/shell-tool\n", False),
        (b"echo sh\n", False),
    ],
)
def test_a_shell_script_is_known_by_its_first_line(first: bytes, shell: bool) -> None:
    """One rule, for shellcheck in make check and for the test of removes below."""
    assert FINDS.is_shell(first) is shell


def test_every_shell_script_is_found() -> None:
    names = {path.relative_to(ROOT).as_posix() for path in shell_scripts()}
    assert {
        "packaging/package-test.sh",
        "packaging/package-test.d/migration-0015.sh",
        "packaging/package-test.d/helpers.sh",
        "packaging/debian/postrm",
        "scripts/browser.sh",
    } <= names
    assert "packaging/hirdir-setup" not in names


def test_a_remove_guards_each_part_of_its_path_that_a_variable_holds() -> None:
    """A blank variable must stop the remove, never remove another path: ${name:?} (P-371)."""
    unguarded = []
    for path in [*shell_scripts(), ROOT / "Makefile"]:
        lines = path.read_text(encoding="utf-8").replace("\\\n", " ").splitlines()
        for line in lines:
            if line.lstrip().startswith("#"):
                continue
            for remove in REMOVE.finditer(line):
                if UNGUARDED.search(remove.group(0)):
                    unguarded.append(f"{path.relative_to(ROOT)}: {line.strip()}")
    assert unguarded == []
