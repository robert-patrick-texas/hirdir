"""A folder of stand-ins for the tools of the host, for the tests that run a script of the
repository with some of its tools stood in for: `scripts/browser.sh`
(`tests/unit/test_browser_script.py`), and `packaging/package-test.sh` and
`packaging/build-deb.sh` (`packaging/tests/test_packaging_scripts.py`)."""

import shutil
from pathlib import Path


def tool(folder: Path, name: str, text: str) -> None:
    """Write a stand-in for a tool: a script of this text that the PATH finds by its name."""
    path = folder / name
    path.write_text(text)
    path.chmod(0o755)


def stand_ins(folder: Path, tools: dict[str, str], host: tuple[str, ...] = ()) -> Path:
    """Make a folder of tools to put first on the PATH: each of `tools`, a script of the
    text it is given, and each of `host`, the host's own. Return the folder."""
    folder.mkdir()
    for name in host:
        found = shutil.which(name)
        assert found is not None, name
        (folder / name).symlink_to(found)
    for name, text in tools.items():
        tool(folder, name, text)
    return folder
