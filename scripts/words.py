"""Find the words to leave out and the sentences over their limit in hirdir's texts.

The rules are in docs/words.md (P-290). This reads the texts that a person sees: the
strings and JSX text of the web UI, and the strings of the server and the command line,
with the help of each command. It prints each hit by file and line, then a count by file.

    uv run python scripts/words.py [--check] [PATH ...]

With no PATH it reads web/src and src/hirdir. --check exits 1 when there is a hit.
"""

import argparse
import ast
import html
import re
import sys
from collections import Counter
from collections.abc import Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PATHS = ("web/src", "src/hirdir")

# Words to leave out, each with what to write instead ("" to drop it).
LEAVE_OUT = {
    "please": "",
    "successfully": "",
    "meanwhile": "now",
    "in order to": "to",
    "utilize": "use",
    "utilise": "use",
    "ensure": "make sure",
    "via": "by, through",
    "are you sure": "say what happens",
    "simply": "",
    "just": "",
    "currently": "now",
    "at this time": "now",
    "prior to": "before",
    "subsequently": "then",
    "in the event that": "if",
    "due to the fact that": "because",
    "in addition": "also",
    "a number of": "some",
    "oops": "",
    "kindly": "",
    "therefore": "so",
    "thus": "so",
    "whilst": "while",
    "obtain": "get",
    "commence": "start",
    "terminate": "end",
    "approximately": "about",
    "erase": "delete",
    "erased": "deleted",
    "erases": "deletes",
    "tick": "select",
    "ticks": "selects",
    "ticked": "selected",
    "ticking": "selecting",
    "untick": "clear",
    "unticks": "clears",
    "unticked": "not selected",
}
LEAVE_OUT_RE = re.compile(
    r"(?<![\w-])(" + "|".join(map(re.escape, LEAVE_OUT)) + r")(?![\w-])", re.I
)
# An internal reference (a decision's number) means nothing to the reader.
REFERENCE_RE = re.compile(r"\b[PD]-\d+\b")

# A sentence that tells the reader what to do holds 20 words at most; any other, 25.
INSTRUCTION_LIMIT = 20
DESCRIPTION_LIMIT = 25
INSTRUCTION_VERBS = frozenset(
    [
        "add",
        "apply",
        "ask",
        "change",
        "check",
        "choose",
        "clear",
        "click",
        "copy",
        "drag",
        "edit",
        "enter",
        "fill",
        "find",
        "give",
        "go",
        "keep",
        "load",
        "look",
        "make",
        "mark",
        "name",
        "open",
        "paste",
        "pick",
        "preview",
        "press",
        "put",
        "read",
        "reload",
        "remove",
        "retire",
        "run",
        "save",
        "see",
        "select",
        "set",
        "sign",
        "try",
        "type",
        "upload",
        "use",
        "wait",
        "write",
    ]
)

# Texts that never change: the owner's words, chosen for a page. A sentence that holds
# one of these is not reported.
KEEP = (
    "Record changed.",
    "Not saved: someone else changed it first. Reload, then try again.",
    "Not saved: your last save got no answer but may be stored. Reload, then try again.",
    "Not saved: settings changed after this Try. Try again.",
    "Save replaces it.",
    "Not sent: record still loading. Check it, then try again.",
)

SKIP_NAMES = ("schema.d.ts",)
# The API's own documentation, for programmers, in the OpenAPI contract: not a message.
API_DOCUMENTATION = ("description", "summary")
SKIP_SUFFIXES = (".test.ts", ".test.tsx")
SKIP_DIRS = ("db", "node_modules", "__pycache__")
SQL_RE = re.compile(r"\b(SELECT|INSERT|UPDATE|DELETE FROM|CREATE|ALTER|WHERE|JOIN)\b")
# A sentence ends at a full stop, or where a placeholder (…) is followed by a capital: the
# value in its place may end one.
SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=…)\s+(?=[A-Z])")
# A word: letters or digits, with an apostrophe (straight or curly) or a hyphen inside.
WORD_RE = re.compile("[\\w…\u2019'-]*[A-Za-z0-9…][\\w…\u2019'-]*")
QUOTES = "'\"`"


def is_text(value: str) -> bool:
    """A string a person reads: two words or more, or one word with a capital."""
    value = value.strip()
    if not re.search(r"[A-Za-z]", value) or SQL_RE.search(value):
        return False
    two_words = re.search(r"[A-Za-z]\S*\s+\S*[A-Za-z]", value)
    return bool(two_words or re.fullmatch(r"[A-Z][a-z]+\W*", value))


def _names_a_command(decorator: ast.expr) -> bool:
    text = ast.unparse(decorator)
    return "command" in text or "callback" in text


def _api_documentation(tree: ast.Module) -> set[int]:
    """The nodes that hold the API's own documentation: a description= or summary=, a
    response's "description", a constant that a description= names, and a __doc__ that
    code sets, which becomes a route's summary."""
    found: list[ast.expr] = []
    named: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.keyword) and node.arg in API_DOCUMENTATION:
            found.append(node.value)
            named.update(n.id for n in ast.walk(node.value) if isinstance(n, ast.Name))
        if isinstance(node, ast.Dict):
            found.extend(
                value
                for key, value in zip(node.keys, node.values, strict=True)
                if isinstance(key, ast.Constant) and key.value in API_DOCUMENTATION
            )
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Attribute) and t.attr == "__doc__" for t in node.targets
        ):
            found.append(node.value)
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id in named for t in node.targets
        ):
            found.append(node.value)
    return {id(node) for node in found}


def python_texts(source: str, help_too: bool) -> Iterator[tuple[int, str]]:
    """The strings of a Python file, but docstrings and the API's own documentation. In
    the command line a command's docstring is its help, so it is read: the docstring of a
    function that is a command, or that a function makes."""
    tree = ast.parse(source)
    functions = [
        n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
    ]
    inner = {id(n) for f in functions for n in ast.walk(f) if n is not f and n in functions}
    skipped: set[int] = set()
    documentation = _api_documentation(tree)
    for node in ast.walk(tree):
        if id(node) in documentation:
            skipped.update(id(n) for n in ast.walk(node))
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            first = node.body[0] if node.body else None
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                is_help = isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and (
                    id(node) in inner or any(_names_a_command(d) for d in node.decorator_list)
                )
                if not (help_too and is_help):
                    skipped.add(id(first.value))
        if isinstance(node, ast.JoinedStr):
            skipped.update(id(part) for part in node.values)
            if id(node) in skipped:
                continue
            text = "".join(
                str(p.value) if isinstance(p, ast.Constant) else "…" for p in node.values
            )
            yield node.lineno, " ".join(str(text).split())
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in skipped
        ):
            yield node.lineno, " ".join(node.value.split())


# A comment, or a string: '…', "…" or `…`.
TOKEN_RE = re.compile(
    r"//[^\n]*|/\*.*?\*/|'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\"|`(?:\\.|[^`\\])*`", re.S
)
# The text between a tag's end and the next tag.
JSX_TEXT_RE = re.compile(r"(?<=[\w\"'}/])>([^<>]*?)<(?=[/A-Za-z{>])", re.S)
BRACES_RE = re.compile(r"\{[^{}]*\}")
# A text that holds one of these is code. A semicolon is prose, but for one that ends a
# statement in what the JSX pattern finds between two tags.
CODE_SIGNS = ("=>", "&&", "||", "==", "{", "}")
STATEMENT_END_RE = re.compile(
    r";\s*(?:$|(?:function|const|let|var|export|import|interface|type|return|if)\b)"
)


def web_texts(source: str, jsx: bool) -> Iterator[tuple[int, str]]:
    """The string literals of a TypeScript file, and its JSX text when it holds JSX."""
    code = []
    last = 0
    for match in TOKEN_RE.finditer(source):
        token = match.group()
        is_string = token[0] in QUOTES
        if is_string:
            line = source.count("\n", 0, match.start()) + 1
            text = re.sub(r"\$\{[^}]*\}", "…", " ".join(token[1:-1].split()))
            if not any(sign in text for sign in CODE_SIGNS):
                yield line, text
        # Keep the line breaks, so each JSX text keeps its line.
        code.append(
            source[last : match.start()] + ("_" if is_string else "") + "\n" * token.count("\n")
        )
        last = match.end()
    code.append(source[last:])
    if not jsx:
        return
    blanked = "".join(code)
    for match in JSX_TEXT_RE.finditer(blanked):
        text = match.group(1)
        while BRACES_RE.search(text):
            text = BRACES_RE.sub("…", text)
        if (
            not re.search(r"[A-Za-z]", text)
            or any(sign in text for sign in CODE_SIGNS)
            or STATEMENT_END_RE.search(text)
        ):
            continue
        line = blanked.count("\n", 0, match.start(1)) + 1 + len(text) - len(text.lstrip("\n"))
        yield line, " ".join(html.unescape(text).split())


def texts(path: Path) -> Iterator[tuple[int, str]]:
    """Each text of a file that a person reads, with its line, in the order of the lines."""
    source = path.read_text(encoding="utf-8")
    if path.suffix == ".py":
        found = python_texts(source, help_too="cli" in path.parts)
    else:
        found = web_texts(source, jsx=path.suffix == ".tsx")
    yield from sorted((line, text) for line, text in found if is_text(text))


def problems(text: str) -> Iterator[str]:
    """What breaks the rules in one text: a word to leave out, a reference, a long sentence."""
    for sentence in SENTENCE_END.split(text):
        if any(kept in sentence for kept in KEEP):
            continue
        for match in LEAVE_OUT_RE.finditer(sentence):
            word = match.group(1).lower()
            instead = LEAVE_OUT[word]
            yield f"leave out '{word}'" + (f" (write '{instead}')" if instead else "")
        for match in REFERENCE_RE.finditer(sentence):
            yield f"leave out '{match.group()}' (explain it, or leave it out)"
        words = WORD_RE.findall(sentence)
        first = words[0].lower() if words else ""
        limit = INSTRUCTION_LIMIT if first in INSTRUCTION_VERBS else DESCRIPTION_LIMIT
        if len(words) > limit:
            yield f"{len(words)} words, over {limit}"


def files(paths: list[str]) -> Iterator[Path]:
    """The .py, .ts and .tsx files under each path, but tests and generated files."""
    for name in paths:
        top = ROOT / name
        for path in [top] if top.is_file() else sorted(top.rglob("*")):
            if path.suffix not in (".py", ".ts", ".tsx") or path.name in SKIP_NAMES:
                continue
            if path.name.endswith(SKIP_SUFFIXES) or set(path.parts) & set(SKIP_DIRS):
                continue
            yield path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check hirdir's texts against docs/words.md.")
    parser.add_argument("paths", nargs="*", default=list(DEFAULT_PATHS))
    parser.add_argument("--check", action="store_true", help="exit 1 when there is a hit")
    args = parser.parse_args(argv)
    by_file: Counter[str] = Counter()
    for path in files(args.paths):
        shown = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        for line, text in texts(path):
            for problem in problems(text):
                by_file[str(shown)] += 1
                print(f"{shown}:{line}: {problem}: {text[:100]}")
    for name, count in sorted(by_file.items()):
        print(f"{count:5}  {name}")
    print(f"{sum(by_file.values())} hits in {len(by_file)} files")
    return 1 if args.check and by_file else 0


if __name__ == "__main__":
    sys.exit(main())
