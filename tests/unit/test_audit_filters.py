"""The Audit page suggests every action and kind of record that the trail is given (P-397)."""

import ast
import importlib
import re
from pathlib import Path

from hirdir.domain import reset

ROOT = Path(__file__).parents[2]
LISTS = ROOT / "web" / "src" / "lib" / "audit.ts"


def _suggested(name: str) -> set[str]:
    listed = LISTS.read_text(encoding="utf-8").split(f"export const {name}")[1].split("];")[0]
    return set(re.findall(r'"([a-z_]+)"', listed))


def _named(node: ast.expr, module: object) -> set[str]:
    """The text an argument is, where it is written there or in a constant."""
    if isinstance(node, ast.IfExp):
        return _named(node.body, module) | _named(node.orelse, module)
    if isinstance(node, ast.Constant):
        found = node.value
    elif isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
        found = getattr(getattr(module, node.value.id, None), node.attr, None)
    else:
        found = getattr(module, node.id, None) if isinstance(node, ast.Name) else None
    return {found} if isinstance(found, str) else set()


def _written() -> tuple[set[str], set[str]]:
    """Every action and every kind of record that the code gives an audit event."""
    actions, kinds = {"update"}, set(reset.RECORD_TYPES)
    for path in sorted((ROOT / "src" / "hirdir").rglob("*.py")):
        text = path.read_text(encoding="utf-8")
        if "audit.record(" not in text and "action=" not in text:
            continue
        name = ".".join(path.relative_to(ROOT / "src").with_suffix("").parts)
        module = importlib.import_module(name.removesuffix(".__init__"))
        for call in ast.walk(ast.parse(text)):
            if not isinstance(call, ast.Call):
                continue
            called = ast.unparse(call.func)
            if called == "audit.record":
                actions |= _named(call.args[2], module)
                kinds |= _named(call.args[3], module) if len(call.args) > 3 else set()
            elif called == "records.apply":
                for given in call.keywords:
                    actions |= _named(given.value, module) if given.arg == "action" else set()
    return actions, kinds


def test_the_audit_page_suggests_every_action_and_kind_that_is_written() -> None:
    actions, kinds = _written()
    assert {"renew", "sign_in_no_role", "download"} <= actions
    assert {"contract", "circuit", "country"} <= kinds
    assert actions - _suggested("ACTIONS") == set()
    assert kinds - _suggested("RECORD_TYPES") == set()
