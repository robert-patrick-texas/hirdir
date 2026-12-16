"""`make upgrade`, and the helper that moves the web UI's npm dependencies for it."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "latest_npm.py"


def _load():
    spec = importlib.util.spec_from_file_location("latest_npm", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MANIFEST = {
    "dependencies": {"react": "19.3.1", "react-dom": "19.3.1"},
    "devDependencies": {"vite": "8.3.8", "vitest": "5.1.0"},
}


def test_behind_moves_only_production_releases_that_differ() -> None:
    latest = {"react": "19.4.0", "react-dom": "19.3.1", "vite": "9.0.0-beta.2", "vitest": "5.2.0"}
    module = _load()
    moves = module.behind(MANIFEST, latest)
    assert moves == {"dependencies": {"react": "19.4.0"}, "devDependencies": {"vitest": "5.2.0"}}
    assert module.prereleases(MANIFEST, latest) == ["vite@9.0.0-beta.2"]
    # Written into the manifest, exact, each in its own section, the rest as it was.
    assert module.moved({"name": "web", **MANIFEST}, moves) == {
        "name": "web",
        "dependencies": {"react": "19.4.0", "react-dom": "19.3.1"},
        "devDependencies": {"vite": "8.3.8", "vitest": "5.2.0"},
    }


def test_nothing_to_move_when_every_package_is_latest() -> None:
    latest = {"react": "19.3.1", "react-dom": "19.3.1", "vite": "8.3.8", "vitest": "5.1.0"}
    module = _load()
    assert module.behind(MANIFEST, latest) == {}
    assert module.prereleases(MANIFEST, latest) == []


def test_make_upgrade_moves_what_other_packages_bring_in_and_leaves_the_host_alone() -> None:
    makefile = (ROOT / "Makefile").read_text(encoding="utf-8")
    recipe = makefile.split("\nupgrade:", 1)[1].split("\n\n", 1)[0].splitlines()[1:]
    steps = [line.strip() for line in recipe]
    # Installed as package.json names them, then every package that they bring in moved
    # within what each allows, before the build.
    install = steps.index("npm --prefix web install")
    assert steps[install + 1 : install + 3] == [
        "npm --prefix web update",
        "npm --prefix web run build",
    ]
    # uv is a tool of the host, which a target of the project does not change.
    assert not [step for step in steps if "uv self" in step]
