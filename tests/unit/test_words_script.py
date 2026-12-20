"""The check of the words that hirdir shows, by docs/words.md (P-290)."""

import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "words.py"


def _load():
    spec = importlib.util.spec_from_file_location("words", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


words = _load()


def test_a_word_to_leave_out_is_found_with_what_to_write() -> None:
    assert list(words.problems("Please wait.")) == ["leave out 'please'"]
    assert list(words.problems("Changed meanwhile to Room 5.")) == [
        "leave out 'meanwhile' (write 'now')"
    ]
    assert list(words.problems("Sent via the API.")) == ["leave out 'via' (write 'by, through')"]


def test_a_word_inside_another_is_not_found() -> None:
    assert list(words.problems("Adjust the viaduct.")) == []
    assert list(words.problems("the field just_now")) == []


def test_a_decision_number_is_found() -> None:
    assert list(words.problems("Make a person (P-316).")) == [
        "leave out 'P-316' (explain it, or leave it out)"
    ]


def test_an_instruction_over_20_words_and_a_description_over_25() -> None:
    twenty_one = "Choose " + " ".join(["word"] * 20) + "."
    assert list(words.problems(twenty_one)) == ["21 words, over 20"]
    assert list(words.problems("A " + " ".join(["word"] * 24) + ".")) == []
    assert list(words.problems("A " + " ".join(["word"] * 25) + ".")) == ["26 words, over 25"]


def test_each_sentence_is_counted_alone() -> None:
    two = "A " + " ".join(["word"] * 20) + ". Another " + " ".join(["word"] * 20) + "."
    assert list(words.problems(two)) == []


def test_the_owner_s_words_are_kept() -> None:
    assert (
        list(words.problems("Not saved: someone else changed it first. Reload, then try again."))
        == []
    )


def test_web_texts_are_strings_and_jsx_text(tmp_path: Path) -> None:
    page = tmp_path / "Page.tsx"
    page.write_text(
        'const a = "Please choose a site";\n'
        "// Please: a comment is not a text.\n"
        'const b = "notice-warning";\n'
        "export const C = () => (\n"
        "  <p className={b}>\n"
        "    Saved successfully {a}.\n"
        "  </p>\n"
        ");\n",
        encoding="utf-8",
    )
    assert list(words.texts(page)) == [(1, "Please choose a site"), (6, "Saved successfully ….")]


def test_python_texts_skip_docstrings_but_a_command_s_help(tmp_path: Path) -> None:
    rule = tmp_path / "rule.py"
    rule.write_text(
        '"""Please: a module\'s docstring."""\n'
        "def f(x):\n"
        '    """Please: a docstring."""\n'
        '    raise ValueError(f"there is no site {x}")\n',
        encoding="utf-8",
    )
    assert list(words.texts(rule)) == [(4, "there is no site …")]
    command = tmp_path / "cli" / "main.py"
    command.parent.mkdir()
    command.write_text(
        "@app.command()\n"
        "def show():\n"
        '    """Show a site."""\n'
        "def _helper():\n"
        '    """Return a site."""\n',
        encoding="utf-8",
    )
    assert list(words.texts(command)) == [(3, "Show a site.")]


def test_the_api_documentation_and_sql_are_not_texts(tmp_path: Path) -> None:
    api = tmp_path / "api.py"
    api.write_text(
        'x = Field(description="Please read it via the API.")\n'
        'y = "SELECT name FROM items WHERE hid = :hid"\n',
        encoding="utf-8",
    )
    assert list(words.texts(api)) == []


def test_the_api_documentation_by_a_name_a_response_or_a_doc_is_not_a_text(
    tmp_path: Path,
) -> None:
    api = tmp_path / "api.py"
    api.write_text(
        'NOTE = "Please read it via the API."\n'
        "x = Field(description=NOTE)\n"
        'GONE = {404: {"model": Problem, "description": f"Please see {x} via the API."}}\n'
        "def route():\n"
        "    pass\n"
        'route.__doc__ = f"Please list the {x} via the API."\n'
        'y = "Please wait."\n',
        encoding="utf-8",
    )
    assert list(words.texts(api)) == [(7, "Please wait.")]


def test_a_typescript_file_with_no_jsx_holds_no_jsx_text(tmp_path: Path) -> None:
    lib = tmp_path / "lib.ts"
    lib.write_text(
        "export function f(a: Pick<Item, 'hid'> | null): string { return a; }\n"
        "export function g(b: Array<Item>): number { return 1; }\n"
        "\n"
        'const t = "Please wait";\n',
        encoding="utf-8",
    )
    assert list(words.texts(lib)) == [(4, "Please wait")]


def test_a_semicolon_is_prose_but_where_it_ends_a_statement(tmp_path: Path) -> None:
    page = tmp_path / "Page.tsx"
    page.write_text(
        'const a = "Tick it to hand them over; the server says if it may";\n'
        "const b = useState<Row>(base); const c = useRef<Row>(null);\n"
        "export const C = () => (\n"
        "  <p>\n"
        "    It is shown lighter; it follows the contract.\n"
        "  </p>\n"
        ");\n",
        encoding="utf-8",
    )
    assert list(words.texts(page)) == [
        (1, "Tick it to hand them over; the server says if it may"),
        (5, "It is shown lighter; it follows the contract."),
    ]


def test_an_entity_in_jsx_text_is_read_as_its_character(tmp_path: Path) -> None:
    page = tmp_path / "Page.tsx"
    page.write_text("export const C = () => <p>The site&apos;s name.</p>;\n", encoding="utf-8")
    assert list(words.texts(page)) == [(1, "The site's name.")]


def test_a_placeholder_before_a_capital_may_end_a_sentence() -> None:
    two = "A " + " ".join(["word"] * 20) + " … Another " + " ".join(["word"] * 20) + "."
    assert list(words.problems(two)) == []
    one = "A " + " ".join(["word"] * 20) + " … another " + " ".join(["word"] * 20) + "."
    assert list(words.problems(one)) == ["43 words, over 25"]


def test_check_exits_1_on_a_hit_and_0_on_none(tmp_path: Path, capsys) -> None:
    bad = tmp_path / "bad.ts"
    bad.write_text('const t = "Please wait";\n', encoding="utf-8")
    good = tmp_path / "good.ts"
    good.write_text('const t = "Loading…";\n', encoding="utf-8")
    assert words.main(["--check", str(bad)]) == 1
    out = capsys.readouterr().out
    assert "bad.ts:1: leave out 'please': Please wait" in out
    assert "1 hits in 1 files" in out
    assert words.main(["--check", str(good)]) == 0
    assert words.main([str(bad)]) == 0
