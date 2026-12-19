"""The parsing and editing that hirdir-setup does, without nginx or a host to change."""

import re
import subprocess
from pathlib import Path

import hirdir_setup as setup
import pytest

from hirdir import config

PACKAGING = Path(__file__).resolve().parents[1]
SNIPPET = (PACKAGING / "nginx" / "snippet.conf").read_text(encoding="utf-8")

NGINX_CONF = """\
user www-data;
events { worker_connections 768; }
http {
    include /etc/nginx/mime.types;
    log_format main '$remote_addr "$request" {braces} in a string';
    include /etc/nginx/conf.d/*.conf;
    include /etc/nginx/sites-enabled/*;
}
mail {
    server { listen 993 ssl; }
}
stream {
    server { listen 8443 ssl; proxy_pass backend; }
}
"""

PLAIN_SITE = """\
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    location / { try_files $uri $uri/ =404; }
}
"""

TLS_SITE = """\
# The site of the example network.
server {
    listen 80;
    server_name www.example.net;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name www.example.net
                example.net;   # two names, on two lines
    ssl_certificate     /etc/ssl/example.net.pem;
    ssl_certificate_key /etc/ssl/example.net.key;

    location ~ \\.php$ { return 404; }
    location / {
        root /var/www/html;
    }
}
"""

TWO_TLS = (
    TLS_SITE
    + """
server {
\tlisten 8443 ssl;
\tssl_certificate /etc/ssl/example.org.pem;
\tssl_certificate_key /etc/ssl/example.org.key;
}
"""
)

FILES = {
    "/etc/nginx/nginx.conf": NGINX_CONF,
    "/etc/nginx/sites-enabled/default": PLAIN_SITE,
    "/etc/nginx/sites-enabled/example": TLS_SITE,
}


def dump(files: dict[str, str]) -> str:
    """Build what `nginx -T` prints for these files."""
    return "".join(f"# configuration file {path}:\n{text}\n" for path, text in files.items())


def test_parse_builds_a_tree_with_line_numbers() -> None:
    tree = setup.parse(TLS_SITE)
    assert [directive.name for directive in tree] == ["server", "server"]
    second = tree[1]
    assert (second.line, second.end, second.close) == (8, 8, 20)
    assert second.block is not None
    names = next(child for child in second.block if child.name == "server_name")
    assert names.args == ["www.example.net", "example.net"]
    assert (names.line, names.end) == (11, 12)


def test_parse_ignores_comments_and_braces_inside_strings() -> None:
    tree = setup.parse(NGINX_CONF)
    http = next(directive for directive in tree if directive.name == "http")
    assert http.block is not None
    assert [child.name for child in http.block] == ["include", "log_format", "include", "include"]
    assert setup.parse("# server { listen 443 ssl; }\n") == []


def test_parse_keeps_a_variable_in_braces_inside_one_word() -> None:
    (directive,) = setup.parse("return 301 https://example.net${request_uri};\n")
    assert directive.args == ["301", "https://example.net${request_uri}"]


def test_split_dump_gives_each_file_its_text() -> None:
    files = setup.split_dump("nginx: a line before the first file\n" + dump(FILES))
    assert list(files) == list(FILES)
    assert files["/etc/nginx/sites-enabled/example"].rstrip("\n") == TLS_SITE.rstrip("\n")


def test_only_http_servers_that_listen_with_ssl_are_listed() -> None:
    (server,) = setup.tls_servers(FILES)
    assert server.file == "/etc/nginx/sites-enabled/example"
    assert server.line == 8
    assert server.names == ["www.example.net", "example.net"]
    assert server.listens == ["443 ssl", "[::]:443 ssl"]
    assert not server.included
    assert "www.example.net" in server.label()


def test_a_port_named_443_without_ssl_is_not_tls() -> None:
    assert setup.tls_servers({"/etc/nginx/conf.d/a.conf": "server { listen 443; }\n"}) == []


def test_the_include_goes_after_server_name_with_its_indent() -> None:
    (server,) = setup.tls_servers(FILES)
    edited = setup.add_include(TLS_SITE, server)
    lines = edited.splitlines()
    assert lines[11] == "                example.net;   # two names, on two lines"
    assert lines[12] == "    include snippets/hirdir.conf;  # added by hirdir-setup"
    assert len(lines) == len(TLS_SITE.splitlines()) + 1
    (after,) = setup.tls_servers({server.file: edited})
    assert after.included


def test_adding_twice_changes_nothing_the_second_time() -> None:
    (server,) = setup.tls_servers(FILES)
    once = setup.add_include(TLS_SITE, server)
    (again,) = setup.tls_servers({server.file: once})
    assert setup.add_include(once, again) == once


def test_without_a_server_name_the_include_goes_after_the_last_listen() -> None:
    servers = setup.tls_servers({"/etc/nginx/sites-enabled/example": TWO_TLS})
    assert [server.line for server in servers] == [8, 22]
    edited = setup.add_include(TWO_TLS, servers[1])
    assert edited.splitlines()[23] == "\tinclude snippets/hirdir.conf;  # added by hirdir-setup"
    assert [s.included for s in setup.tls_servers({"x": edited})] == [False, True]


def test_a_server_block_on_one_line_is_refused_not_guessed_at() -> None:
    text = "server { listen 443 ssl; server_name www.example.net; }\n"
    (server,) = setup.tls_servers({"/etc/nginx/conf.d/one.conf": text})
    with pytest.raises(setup.SetupError, match="by hand"):
        setup.add_include(text, server)


def test_removing_gives_back_the_file_as_it_was() -> None:
    (server,) = setup.tls_servers(FILES)
    assert setup.remove_include(setup.add_include(TLS_SITE, server)) == TLS_SITE
    assert setup.remove_include(TLS_SITE) == TLS_SITE


def test_removing_takes_an_include_written_by_hand_too() -> None:
    text = "server {\n    listen 443 ssl;\n    include /etc/nginx/snippets/hirdir.conf;\n}\n"
    assert setup.remove_include(text) == "server {\n    listen 443 ssl;\n}\n"
    other = "server {\n    include snippets/hirdir.conf.d/*.conf;\n}\n"
    assert setup.remove_include(other) == other


def test_the_packaged_snippet_serves_under_hirdir() -> None:
    assert setup.snippet_prefix(SNIPPET) == "/hirdir"
    assert setup.with_prefix(SNIPPET, "/hirdir") == SNIPPET


def test_a_new_prefix_rewrites_the_three_prefix_lines_and_nothing_else() -> None:
    moved = setup.with_prefix(SNIPPET, "/inventory")
    assert setup.snippet_prefix(moved) == "/inventory"
    changed = [
        (old, new)
        for old, new in zip(SNIPPET.splitlines(), moved.splitlines(), strict=True)
        if old != new
    ]
    assert len(changed) == 3
    assert all(old.rstrip().endswith("# prefix") for old, _ in changed)
    location, redirect = setup.parse(moved)
    assert location.args == ["^~", "/inventory/"]
    assert location.block is not None
    header = next(d for d in location.block if d.args[:1] == ["X-Forwarded-Prefix"])
    assert header.args == ["X-Forwarded-Prefix", "/inventory"]
    assert redirect.args == ["=", "/inventory"]
    assert redirect.block is not None
    assert redirect.block[-1].args == ["301", "/inventory/"]
    assert "hirdir/;" in moved  # The upstream keeps its name: proxy_pass http://hirdir/;
    assert setup.with_prefix(moved, "/hirdir") == SNIPPET


def test_at_the_root_there_is_no_redirect_and_no_prefix_header() -> None:
    root = setup.with_prefix(SNIPPET, "/")
    assert setup.snippet_prefix(root) == "/"
    (location,) = setup.parse(root)
    assert location.args == ["^~", "/"]
    assert location.block is not None
    header = next(d for d in location.block if d.args[:1] == ["X-Forwarded-Prefix"])
    assert header.args == ["X-Forwarded-Prefix", ""]
    assert setup.with_prefix(root, "/") == root
    assert setup.with_prefix(root, "/hirdir") == SNIPPET


def test_a_deeper_prefix_is_written_whole() -> None:
    moved = setup.with_prefix(SNIPPET, "/tools/inventory")
    assert "location ^~ /tools/inventory/ {" in moved
    assert "return 301 /tools/inventory/;" in moved


def test_a_snippet_without_the_prefix_lines_is_refused() -> None:
    with pytest.raises(setup.SetupError, match="by hand"):
        setup.with_prefix("location /hirdir/ { proxy_pass http://hirdir/; }\n", "/inventory")
    with pytest.raises(setup.SetupError):
        setup.snippet_prefix("# nothing here\n")


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("/hirdir", "/hirdir"),
        ("/inventory/", "/inventory"),
        ("/", "/"),
        ("/a/b-c_d.e~f", "/a/b-c_d.e~f"),
    ],
)
def test_a_prefix_is_normalised(given: str, expected: str) -> None:
    assert setup.normalise_prefix(given) == expected


@pytest.mark.parametrize("given", ["", "inventory", "/two words", "//", "/a//b", "/a;b", "/a{b}"])
def test_what_is_not_a_prefix_is_refused(given: str) -> None:
    with pytest.raises(setup.SetupError, match="not a prefix"):
        setup.normalise_prefix(given)


def test_the_prefix_shape_is_the_one_the_server_accepts() -> None:
    app = (PACKAGING.parent / "src" / "hirdir" / "app.py").read_text(encoding="utf-8")
    assert f'PREFIX = re.compile(r"{setup.PREFIX.pattern}")' in app


@pytest.mark.parametrize("ipv6", [True, False])
def test_the_self_signed_site_listens_with_ssl_and_includes_the_snippet(ipv6: bool) -> None:
    text = setup.self_signed_site(ipv6)
    assert text.startswith(setup.SELF_SIGNED_MARK)
    assert "not for production" in text
    (server,) = setup.tls_servers({str(setup.SELF_SIGNED_SITE): text})
    assert server.included
    assert ("[::]:443 ssl" in server.listens) is ipv6


def test_choosing_a_server() -> None:
    with pytest.raises(setup.SetupError, match="no nginx site listens with ssl"):
        setup.choose_server([], None)
    (one,) = setup.tls_servers(FILES)
    assert setup.choose_server([one], None) is one
    two = setup.tls_servers({"/etc/nginx/sites-enabled/example": TWO_TLS})
    assert setup.choose_server(two, None) is None
    assert setup.choose_server(two, "/etc/nginx/sites-enabled/example:22") is two[1]
    with pytest.raises(setup.SetupError, match="FILE:LINE"):
        setup.choose_server(two, "/etc/nginx/sites-enabled/example")
    with pytest.raises(setup.SetupError, match="no server block"):
        setup.choose_server(two, "/etc/nginx/sites-enabled/other")
    assert setup.choose_server([one], "/etc/nginx/sites-enabled/example") is one


def test_choosing_a_server_by_the_file_its_link_points_to(tmp_path: Path) -> None:
    available = tmp_path / "sites-available" / "example"
    enabled = tmp_path / "sites-enabled" / "example"
    available.parent.mkdir()
    enabled.parent.mkdir()
    available.write_text(TLS_SITE, encoding="utf-8")
    enabled.symlink_to(available)
    (server,) = setup.tls_servers({str(enabled): TLS_SITE})
    assert setup.choose_server([server], str(available)) is server


def test_a_diff_names_the_file_and_shows_the_added_line() -> None:
    (server,) = setup.tls_servers(FILES)
    shown = setup.diff(server.file, TLS_SITE, setup.add_include(TLS_SITE, server))
    assert shown.startswith(f"--- {server.file}\n+++ {server.file}\n")
    added = [line for line in shown.splitlines() if line.startswith("+ ")]
    assert added == ["+    include snippets/hirdir.conf;  # added by hirdir-setup"]
    assert setup.diff("/etc/nginx/new", None, "a\n").startswith(
        "--- /dev/null\n+++ /etc/nginx/new\n"
    )
    assert setup.diff(server.file, TLS_SITE, TLS_SITE) == ""


def test_purging_the_package_finds_what_hirdir_setup_wrote() -> None:
    """postrm removes the include and the self-signed site by the marks this tool writes."""
    postrm = (PACKAGING / "debian" / "postrm").read_text(encoding="utf-8")
    found = re.search(r"^INCLUDE='(.+)'$", postrm, re.MULTILINE)
    assert found is not None
    pattern = found.group(1).replace("[[:space:]]", r"\s")
    assert re.search(pattern, f"    {setup.INCLUDE_LINE}")
    assert setup.SELF_SIGNED_MARK.rstrip(".") in postrm
    assert str(setup.SELF_SIGNED_SITE) in postrm
    assert str(setup.SELF_SIGNED_DIR).startswith("/etc/hirdir/")
    # The snippet is written by postinst and is no conffile, so postrm removes it.
    assert f"rm -f {setup.SNIPPET}\n" in postrm


# --- the snippet at an install and at an upgrade ---------------------------------------

# The snippets of earlier versions, each named for the last version that shipped it.
EARLIER = sorted((PACKAGING / "tests" / "snippets").glob("*.conf"))
# The snippet this version ships, by the hash hirdir-setup knows a snippet by. When
# packaging/nginx/snippet.conf changes, three things go together: the text it had is
# kept in packaging/tests/snippets/ under the last version that shipped it, this value
# is added to SHIPPED_BEFORE in hirdir_setup.py, and the new value is written here.
# Without the first two, an upgrade would take the snippet of a host for one edited by
# hand and leave it as it was.
SHIPPED_NOW = "4c3b7f2fb616aa2cfbac701b3b4bc86dea5483845aa659e09bb73054da4638a3"


def test_a_changed_snippet_is_not_shipped_without_remembering_the_one_before() -> None:
    assert setup.body_hash(SNIPPET) == SHIPPED_NOW, "see the comment on SHIPPED_NOW"
    assert SHIPPED_NOW not in setup.SHIPPED_BEFORE
    kept = {setup.body_hash(path.read_text(encoding="utf-8")) for path in EARLIER}
    assert kept == set(setup.SHIPPED_BEFORE)


def test_the_body_of_a_snippet_is_the_same_under_every_prefix_and_every_limit() -> None:
    assert len(setup.body(SNIPPET).splitlines()) == len(SNIPPET.splitlines()) - 4
    for prefix in ("/inventory", "/tools/inventory", "/"):
        assert setup.body(setup.with_prefix(SNIPPET, prefix)) == setup.body(SNIPPET)
    for megabytes in (1, 20, 250, 2048):
        assert setup.body(setup.with_limit(SNIPPET, megabytes)) == setup.body(SNIPPET)


def test_a_new_limit_rewrites_the_line_of_the_limit_and_nothing_else() -> None:
    changed = setup.with_limit(SNIPPET, 250)
    lines = [
        (old, new)
        for old, new in zip(SNIPPET.splitlines(), changed.splitlines(), strict=True)
        if old != new
    ]
    assert lines == [("    client_max_body_size 100m;", "    client_max_body_size 250m;")]
    assert setup.with_limit(changed, 100) == SNIPPET
    # A snippet of before 0.3.0 has no such line, and none is added to it.
    first = EARLIER[0].read_text(encoding="utf-8")
    assert setup.with_limit(first, 250) == first


@pytest.mark.parametrize(
    ("settings", "megabytes"),
    [
        (None, 100),
        ("", 100),
        ("[files]\nmax_megabytes = 50\n", 100),
        ("[files]\nmax_megabytes = 250\n", 250),
        ("[files]\nmax_reference_megabytes = 250\n", 250),
        ("[files]\nmax_megabytes = 50\nmax_reference_megabytes = 30\n", 50),
        ("[files]\nmax_reference_megabytes = 0\nmax_megabytes = 0\n", 1),
        ("[files]\nmax_reference_megabytes = 9999\n", 2048),
        ("[files]\nmax_megabytes = 3000\n", 3000),
        ("# [files]\n# max_megabytes = 50\n[backup]\nkeep = 7\n", 100),
    ],
)
def test_the_limit_is_the_larger_of_the_two_of_the_configuration_file(
    settings: str | None, megabytes: int
) -> None:
    assert setup.limit_megabytes(settings) == megabytes


@pytest.mark.parametrize(
    "settings", ["[files\n", '[files]\nmax_megabytes = "lots"\n', "[files]\nmax_megabytes = []\n"]
)
def test_a_limit_that_cannot_be_read_is_refused(settings: str) -> None:
    with pytest.raises(setup.SetupError, match=str(setup.SETTINGS)):
        setup.limit_megabytes(settings)


def test_the_limits_and_their_bounds_are_those_of_hirdir() -> None:
    hirdir_reads = {
        "max_megabytes": (config.default("files", "max_megabytes"), 1, None),
        "max_reference_megabytes": (
            config.default("files", "max_reference_megabytes"),
            1,
            config.MOST_REFERENCE_MEGABYTES,
        ),
    }
    assert hirdir_reads == setup.LIMITS
    # And so the shipped snippet has the limit of a configuration file that sets neither.
    (limit,) = [line for line in SNIPPET.splitlines() if setup.LIMIT_LINE.match(line)]
    assert limit.strip() == f"client_max_body_size {setup.limit_megabytes(None)}m;"


@pytest.mark.parametrize("prefix", ["/hirdir", "/inventory", "/tools/inventory", "/"])
@pytest.mark.parametrize("earlier", EARLIER, ids=lambda path: path.stem)
def test_the_snippet_of_an_earlier_version_is_renewed_under_the_prefix_it_has(
    earlier: Path, prefix: str
) -> None:
    before = setup.with_prefix(earlier.read_text(encoding="utf-8"), prefix)
    after = setup.renewed(before, SNIPPET)
    assert after == setup.with_prefix(SNIPPET, prefix)
    assert setup.snippet_prefix(after) == prefix
    assert "client_max_body_size 100m;" in after
    # Renewed a second time, it is left as it is.
    assert setup.renewed(after, SNIPPET) == after
    # With the limit of the configuration file, that limit.
    assert setup.renewed(before, SNIPPET, megabytes=250) == setup.with_limit(after, 250)


@pytest.mark.parametrize("megabytes", [5, 50, 250])
def test_a_snippet_of_0_8_0_whose_limit_was_changed_by_hand_is_renewed(megabytes: int) -> None:
    """install.md of 0.8.0 told a site that wanted larger files to raise the limit in the
    snippet by hand, together with max_megabytes. That snippet is still the package's."""
    of_0_8_0 = (PACKAGING / "tests" / "snippets" / "0.8.0.conf").read_text(encoding="utf-8")
    assert "    client_max_body_size 20m;" in of_0_8_0
    raised = setup.with_prefix(setup.with_limit(of_0_8_0, megabytes), "/inventory")
    assert setup.shipped(raised, SNIPPET)
    renewed = setup.renewed(raised, SNIPPET, megabytes=max(megabytes, 100))
    assert renewed == setup.with_limit(
        setup.with_prefix(SNIPPET, "/inventory"), max(megabytes, 100)
    )


def test_with_no_snippet_on_the_host_the_shipped_one_is_written() -> None:
    assert setup.renewed(None, SNIPPET) == SNIPPET
    assert setup.renewed(None, SNIPPET, "/inventory/") == setup.with_prefix(SNIPPET, "/inventory")


def test_a_prefix_given_with_renew_takes_the_place_of_the_one_the_snippet_has() -> None:
    before = setup.with_prefix(EARLIER[0].read_text(encoding="utf-8"), "/inventory")
    assert setup.renewed(before, SNIPPET, "/tools") == setup.with_prefix(SNIPPET, "/tools")


@pytest.mark.parametrize("source", [SNIPPET, *(path.read_text("utf-8") for path in EARLIER)])
def test_a_snippet_edited_by_hand_is_left_as_it_is(source: str) -> None:
    edited = setup.with_prefix(source, "/inventory").replace(
        "    proxy_set_header Host", "    proxy_read_timeout 300s;\n    proxy_set_header Host"
    )
    assert edited != setup.with_prefix(source, "/inventory")
    with pytest.raises(setup.SetupError, match="left as it is") as refused:
        setup.renewed(edited, SNIPPET)
    assert str(setup.TEMPLATE) in str(refused.value)


class Host:
    """A host for --renew: the two files in a directory of the test, and an nginx that
    answers as the test says. No command is run."""

    def __init__(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.snippet = tmp_path / "etc" / "nginx" / "snippets" / "hirdir.conf"
        self.template = tmp_path / "share" / "snippet.conf"
        self.template.parent.mkdir(parents=True)
        self.template.write_text(SNIPPET, encoding="utf-8")
        self.nginx = tmp_path / "nginx"
        # The configuration file, which is not there until a test writes it.
        self.settings = tmp_path / "etc" / "hirdir" / "config.toml"
        self.site = str(tmp_path / "etc" / "nginx" / "site")
        self.includes = True  # Whether a site includes the snippet.
        self.loads = True  # Whether nginx accepts its configuration before the change.
        self.accepts = True  # Whether it accepts it afterwards.
        self.commands: list[list[str]] = []
        monkeypatch.setattr(setup, "SNIPPET", self.snippet)
        monkeypatch.setattr(setup, "TEMPLATE", self.template)
        monkeypatch.setattr(setup, "NGINX", str(self.nginx))
        monkeypatch.setattr(setup, "SETTINGS", self.settings)
        monkeypatch.setattr(setup, "_run", self.run)

    def install_nginx(self) -> None:
        self.nginx.write_text("", encoding="utf-8")

    def run(self, command: list[str]) -> subprocess.CompletedProcess[str]:
        self.commands.append(command)
        code, out, err = 0, "", ""
        if command == [str(self.nginx), "-T"]:
            files = {self.site: TLS_SITE}
            if self.includes and self.snippet.is_file():
                files[str(self.snippet)] = self.snippet.read_text(encoding="utf-8")
            out = dump(files)
            code = 0 if self.loads else 1
        elif command == [str(self.nginx), "-t"]:
            code, err = (0, "") if self.accepts else (1, "nginx: [emerg] unknown directive")
        return subprocess.CompletedProcess(command, code, out, err)

    def renew(self, *options: str) -> int:
        return setup._renew(setup._arguments(["--renew", "--yes", *options]))

    def reloaded(self) -> bool:
        return any("reload" in command for command in self.commands)


@pytest.fixture
def host(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Host:
    return Host(tmp_path, monkeypatch)


def test_renew_writes_the_snippet_on_a_host_without_nginx(
    host: Host, capsys: pytest.CaptureFixture[str]
) -> None:
    assert host.renew() == 0
    assert host.snippet.read_text(encoding="utf-8") == SNIPPET
    assert host.snippet.stat().st_mode & 0o777 == 0o644
    assert "nginx is not installed" in capsys.readouterr().out
    assert host.commands == []

    assert host.renew() == 0
    assert capsys.readouterr().out.startswith("Nothing to change: ")


def test_renew_keeps_the_prefix_and_reloads_nginx_when_a_site_includes_the_snippet(
    host: Host, capsys: pytest.CaptureFixture[str]
) -> None:
    host.install_nginx()
    host.snippet.parent.mkdir(parents=True)
    before = setup.with_prefix(EARLIER[0].read_text(encoding="utf-8"), "/inventory")
    host.snippet.write_text(before, encoding="utf-8")

    assert host.renew() == 0
    assert host.snippet.read_text(encoding="utf-8") == setup.with_prefix(SNIPPET, "/inventory")
    shown = capsys.readouterr().out
    assert "+    client_max_body_size 100m;" in shown
    last = shown.splitlines()[-1]
    assert last.startswith(f"{host.snippet} is now as this version of hirdir ships it, for ")
    assert "for /inventory/. " in last
    assert host.reloaded()


def test_renew_leaves_the_reload_to_the_package_when_told_to(
    host: Host, capsys: pytest.CaptureFixture[str]
) -> None:
    host.install_nginx()
    host.snippet.parent.mkdir(parents=True)
    host.snippet.write_text(EARLIER[0].read_text(encoding="utf-8"), encoding="utf-8")

    assert host.renew("--no-reload") == 0
    assert host.snippet.read_text(encoding="utf-8") == SNIPPET
    # postinst prints this line, and says itself whether it had nginx reload.
    assert capsys.readouterr().out.splitlines()[-1] == (
        f"{host.snippet} is now as this version of hirdir ships it, for /hirdir/."
    )
    assert [command[1:] for command in host.commands] == [["-T"], ["-t"]]
    assert not host.reloaded()


def test_renew_reloads_nothing_when_no_site_includes_the_snippet(
    host: Host, capsys: pytest.CaptureFixture[str]
) -> None:
    host.install_nginx()
    host.includes = False

    assert host.renew() == 0
    assert host.snippet.read_text(encoding="utf-8") == SNIPPET
    assert "No site includes it yet" in capsys.readouterr().out
    assert not host.reloaded()


def test_renew_puts_the_snippet_back_when_nginx_refuses_the_new_one(host: Host) -> None:
    host.install_nginx()
    host.accepts = False
    host.snippet.parent.mkdir(parents=True)
    before = setup.with_prefix(EARLIER[0].read_text(encoding="utf-8"), "/inventory")
    host.snippet.write_text(before, encoding="utf-8")

    with pytest.raises(setup.SetupError, match="every file was put back"):
        host.renew()
    assert host.snippet.read_text(encoding="utf-8") == before
    assert not host.reloaded()


def test_renew_leaves_the_snippet_when_nginx_is_already_out_of_order(host: Host) -> None:
    host.install_nginx()
    host.loads = False
    host.snippet.parent.mkdir(parents=True)
    before = EARLIER[0].read_text(encoding="utf-8")
    host.snippet.write_text(before, encoding="utf-8")

    with pytest.raises(setup.SetupError, match="does not accept its configuration"):
        host.renew()
    assert host.snippet.read_text(encoding="utf-8") == before


def test_renew_still_writes_a_first_snippet_when_nginx_is_out_of_order(host: Host) -> None:
    host.install_nginx()
    host.loads = False

    assert host.renew() == 0
    assert host.snippet.read_text(encoding="utf-8") == SNIPPET
    assert not host.reloaded()


def test_renew_leaves_a_snippet_edited_by_hand_and_says_where_the_shipped_one_is(
    host: Host,
) -> None:
    host.install_nginx()
    host.snippet.parent.mkdir(parents=True)
    edited = SNIPPET.replace(
        "    proxy_set_header Host", "    proxy_read_timeout 300s;\n    proxy_set_header Host"
    )
    host.snippet.write_text(edited, encoding="utf-8")

    with pytest.raises(setup.SetupError, match="left as it is") as refused:
        host.renew()
    assert str(host.template) in str(refused.value)
    assert host.snippet.read_text(encoding="utf-8") == edited
    assert host.commands == []


def test_renew_writes_the_limit_that_the_configuration_file_gives(
    host: Host, capsys: pytest.CaptureFixture[str]
) -> None:
    host.install_nginx()
    host.snippet.parent.mkdir(parents=True)
    of_0_8_0 = (PACKAGING / "tests" / "snippets" / "0.8.0.conf").read_text(encoding="utf-8")
    host.snippet.write_text(setup.with_prefix(of_0_8_0, "/inventory"), encoding="utf-8")
    host.settings.parent.mkdir(parents=True)
    host.settings.write_text(
        "[files]\nmax_megabytes = 50\nmax_reference_megabytes = 250\n", encoding="utf-8"
    )

    assert host.renew() == 0
    moved = setup.with_prefix(SNIPPET, "/inventory")
    assert host.snippet.read_text(encoding="utf-8") == setup.with_limit(moved, 250)
    shown = capsys.readouterr().out
    assert "-    client_max_body_size 20m;" in shown
    assert "+    client_max_body_size 250m;" in shown
    assert host.reloaded()

    # A site that changes the limit in the configuration file alone, and runs it again.
    host.settings.write_text("[files]\n# max_reference_megabytes = 100\n", encoding="utf-8")
    assert host.renew() == 0
    assert host.snippet.read_text(encoding="utf-8") == moved
    assert host.renew() == 0
    assert capsys.readouterr().out.splitlines()[-1].startswith("Nothing to change: ")


def test_renew_leaves_the_snippet_when_the_configuration_file_cannot_be_read(host: Host) -> None:
    host.install_nginx()
    host.snippet.parent.mkdir(parents=True)
    before = (PACKAGING / "tests" / "snippets" / "0.8.0.conf").read_text(encoding="utf-8")
    host.snippet.write_text(before, encoding="utf-8")
    host.settings.parent.mkdir(parents=True)
    host.settings.write_text("[files\nmax_megabytes = 50\n", encoding="utf-8")

    with pytest.raises(setup.SetupError, match="not well-formed TOML"):
        host.renew()
    assert host.snippet.read_text(encoding="utf-8") == before
    assert host.commands == []


@pytest.mark.parametrize(
    "options",
    [
        ["--renew", "--site", "/etc/nginx/sites-enabled/example"],
        ["--renew", "--self-signed"],
        ["--renew", "--remove"],
        ["--no-reload"],
        ["--no-reload", "--prefix", "/inventory"],
    ],
)
def test_options_that_do_not_go_together_are_refused(options: list[str]) -> None:
    with pytest.raises(SystemExit):
        setup._arguments(options)


# --- the settings file ---------------------------------------------------------------

SETTINGS_NOW = (PACKAGING / "config.toml").read_text(encoding="utf-8")
SETTINGS_OF_0_2_1 = (PACKAGING / "tests" / "settings" / "0.2.1.toml").read_text(encoding="utf-8")
EDITED = SETTINGS_OF_0_2_1.replace("# session_hours = 12", "session_hours = 11").replace(
    "[backup]", "# Our own note: the off-site copy is taken at 03:00.\n[backup]"
)


# 0.7.0 says what [database] url is for. A file that has the key already keeps its own
# lines for it, comment and all, as it keeps every line of its own.
URL_COMMENT = "# The database, as a SQLAlchemy URL. Left out, hirdir.db in the state directory.\n"
# 0.9.10 names a third unit that needs the drop-in of a state directory elsewhere, the
# one of the background work (P-267). A file that has the key keeps its own lines here
# too, which name two: docs/install.md tells such a site of the third.
UNITS_NOW = (
    "# let the service write to /var/lib/hirdir alone. So a change here needs the same\n"
    "# change to ReadWritePaths, in a drop-in for hirdir.service, hirdir-worker.service and\n"
    "# hirdir-backup.service. A relative path is from this file's directory.\n"
)
UNITS_BEFORE = (
    "# let the service write to /var/lib/hirdir and nowhere else, so a change here needs\n"
    "# the same change to ReadWritePaths in a drop-in for hirdir.service and\n"
    "# hirdir-backup.service. A relative path is taken from this file's directory.\n"
)
# 0.9.28 says the words at the head of the file plainly (P-290). A file keeps its own.
HEAD_NOW = (
    "# Settings that change in daily work are in the database, not in this file. An Admin\n"
    "# edits them in the web UI.\n"
)
HEAD_BEFORE = (
    "# Values that people change in the course of work are settings in the database,\n"
    "# edited in the web UI by an Admin. They are not in this file.\n"
)


def test_a_settings_file_nobody_edited_becomes_the_one_this_version_ships() -> None:
    merged, added = setup.with_new_settings(SETTINGS_OF_0_2_1, SETTINGS_NOW)
    assert added == ["files.max_megabytes", "files.max_reference_megabytes", "upgrades.proxy"]
    assert URL_COMMENT in SETTINGS_NOW
    assert UNITS_NOW in SETTINGS_NOW
    assert UNITS_BEFORE in SETTINGS_OF_0_2_1
    assert HEAD_NOW in SETTINGS_NOW
    assert HEAD_BEFORE in SETTINGS_OF_0_2_1
    assert merged == (
        SETTINGS_NOW.replace(URL_COMMENT, "")
        .replace(UNITS_NOW, UNITS_BEFORE)
        .replace(HEAD_NOW, HEAD_BEFORE)
    )


def test_new_settings_are_put_in_and_nothing_a_site_wrote_is_changed() -> None:
    merged, added = setup.with_new_settings(EDITED, SETTINGS_NOW)
    assert added == ["files.max_megabytes", "files.max_reference_megabytes", "upgrades.proxy"]
    # Every line of the site's file is still there, in its place, and the rest follows.
    assert merged.startswith(EDITED.rstrip("\n") + "\n")
    assert "# Our own note: the off-site copy is taken at 03:00." in merged
    assert setup.tomllib.loads(merged) == {
        "server": {},
        "database": {},
        "access": {"session_hours": 11},
        "backup": {},
        "files": {},
        "upgrades": {},
    }
    assert "\n[files]\n" in merged
    assert merged.endswith('# proxy = ""\n')
    # Brought up to date once, it is up to date.
    assert setup.with_new_settings(merged, SETTINGS_NOW) == (merged, [])


def test_a_setting_missing_from_a_table_goes_to_the_end_of_that_table() -> None:
    current = '[server]\nlisten = "127.0.0.1:9000"\n\n[access]\nsession_hours = 2\n'
    merged, added = setup.with_new_settings(current, SETTINGS_NOW)
    assert "server.trusted_proxies" in added
    assert "server.listen" not in added
    assert "access.session_hours" not in added
    lines = merged.splitlines()
    assert lines.index('# state_dir = "/var/lib/hirdir"') < lines.index("[access]")
    assert lines.index("# sign_in_failures_before_delay = 5") > lines.index("[access]")
    parsed = setup.tomllib.loads(merged)
    assert (parsed["server"], parsed["access"]) == (
        {"listen": "127.0.0.1:9000"},
        {"session_hours": 2},
    )
    assert setup.with_new_settings(merged, SETTINGS_NOW) == (merged, [])


def test_a_setting_that_is_set_or_commented_out_counts_as_there() -> None:
    current = SETTINGS_NOW.replace("# max_megabytes = 20", "max_megabytes = 50")
    assert setup.with_new_settings(current, SETTINGS_NOW) == (current, [])
    assert setup.with_new_settings(SETTINGS_NOW, SETTINGS_NOW) == (SETTINGS_NOW, [])


def test_a_settings_file_that_is_not_toml_is_left_alone() -> None:
    with pytest.raises((setup.SetupError, setup.tomllib.TOMLDecodeError)):
        setup.with_new_settings("[server\nlisten = \n", SETTINGS_NOW)


@pytest.fixture
def etc(tmp_path: Path, monkeypatch) -> Path:
    """A settings file and the shipped text in a directory of the test's own."""
    shipped = tmp_path / "share" / "config.toml"
    shipped.parent.mkdir()
    shipped.write_text(SETTINGS_NOW, encoding="utf-8")
    monkeypatch.setattr(setup, "SETTINGS_TEMPLATE", shipped)
    monkeypatch.setattr(setup, "SETTINGS", tmp_path / "etc" / "config.toml")
    monkeypatch.setattr(setup.os, "geteuid", lambda: 0)
    return tmp_path / "etc"


def test_settings_writes_the_file_on_a_first_install_and_adds_to_it_at_an_upgrade(
    etc: Path, capsys
) -> None:
    file = etc / "config.toml"
    assert setup.main(["--settings", "--yes"]) == 0
    assert file.read_text(encoding="utf-8") == SETTINGS_NOW
    assert setup.main(["--settings", "--yes"]) == 0
    assert "Nothing to change" in capsys.readouterr().out
    assert list(etc.iterdir()) == [file]

    file.write_text(EDITED, encoding="utf-8")
    file.chmod(0o640)
    assert setup.main(["--settings", "--yes"]) == 0
    said = capsys.readouterr().out
    assert "files.max_megabytes" in said
    assert "Nothing you set was changed" in said
    assert "session_hours = 11" in file.read_text(encoding="utf-8")
    assert "# max_megabytes = 20" in file.read_text(encoding="utf-8")
    assert oct(file.stat().st_mode & 0o777) == "0o640"
    (kept,) = [path for path in etc.iterdir() if path != file]
    assert kept.name.startswith("config.toml.")
    assert kept.name.endswith(".bak")
    assert kept.read_text(encoding="utf-8") == EDITED

    file.write_text("[server\n", encoding="utf-8")
    assert setup.main(["--settings", "--yes"]) == 1
    assert file.read_text(encoding="utf-8") == "[server\n"


class Upgrade:
    """What the setup tool finds on the host and on GitHub, for a test to arrange."""

    def __init__(self, tmp_path: Path, monkeypatch) -> None:
        self.installed = "0.3.0"
        self.fields = {"Package": "hirdir", "Version": "0.4.0"}
        self.github: dict[str, bytes] = {}
        self.fetched: list[tuple[str, str | None]] = []
        self.apt: list[tuple[list[str], dict[str, str]]] = []
        self.apt_exit = 0
        self.handed_over: list[list[str]] = []
        self.downloads = tmp_path / "cache"
        monkeypatch.setattr(setup, "DOWNLOADS", self.downloads)
        monkeypatch.setattr(setup, "_field", lambda _package, name: self.fields[name])
        monkeypatch.setattr(setup, "_run", self.run)
        monkeypatch.setattr(setup, "_fetch", self.fetch)
        monkeypatch.setattr(setup.subprocess, "run", self.run_apt)
        monkeypatch.setattr(setup.os, "execv", lambda _path, argv: self.handed_over.append(argv))
        monkeypatch.setattr(setup.os, "geteuid", lambda: 0)

    def run(self, command: list[str]) -> subprocess.CompletedProcess[str]:
        if command[0] == setup.DPKG_QUERY:
            return subprocess.CompletedProcess(command, 0, stdout=self.installed, stderr="")
        if command[:2] == [setup.DPKG, "--print-architecture"]:
            return subprocess.CompletedProcess(command, 0, stdout="amd64\n", stderr="")
        if command[:2] == [setup.DPKG, "--compare-versions"]:
            one, other = (tuple(int(n) for n in v.split(".")) for v in (command[2], command[4]))
            return subprocess.CompletedProcess(command, 0 if one < other else 1, "", "")
        raise AssertionError(command)

    def run_apt(self, command: list[str], **more) -> subprocess.CompletedProcess[str]:
        self.apt.append((command, more["env"]))
        return subprocess.CompletedProcess(command, self.apt_exit)

    def fetch(self, url: str, proxy: str | None, limit: int) -> bytes:
        self.fetched.append((url, proxy))
        return self.github[url]

    def publish(
        self, version: str, package: bytes = b"a package", checksum: str | None = None
    ) -> None:
        name = f"hirdir_{version}_amd64.deb"
        base = f"https://github.com/robert-patrick-texas/hirdir/releases/download/v{version}"
        document = {
            "tag_name": f"v{version}",
            "assets": [
                {"name": name, "browser_download_url": f"{base}/{name}"},
                {"name": f"{name}.sha256", "browser_download_url": f"{base}/{name}.sha256"},
            ],
        }
        digest = checksum or setup.hashlib.sha256(package).hexdigest()
        self.github = {
            setup.LATEST_RELEASE: setup.json.dumps(document).encode(),
            f"{base}/{name}": package,
            f"{base}/{name}.sha256": f"{digest}  {name}\n".encode(),
        }
        self.fields["Version"] = version


@pytest.fixture
def upgrading(tmp_path: Path, monkeypatch) -> Upgrade:
    return Upgrade(tmp_path, monkeypatch)


def test_check_says_whether_a_newer_release_has_been_published(upgrading: Upgrade, capsys) -> None:
    upgrading.publish("0.4.0")
    assert setup.main(["--check"]) == 0
    said = capsys.readouterr().out
    assert "hirdir 0.3.0 is installed. Release 0.4.0 is newer." in said
    assert "sudo hirdir-setup --upgrade" in said
    upgrading.installed = "0.4.0"
    assert setup.main(["--check", "--proxy", "http://proxy.example.com:2025/"]) == 0
    assert "no newer release has been published" in capsys.readouterr().out
    # Only GitHub was asked, the second time through the proxy, and nothing was installed.
    assert upgrading.fetched == [
        (setup.LATEST_RELEASE, None),
        (setup.LATEST_RELEASE, "http://proxy.example.com:2025"),
    ]
    assert upgrading.apt == []


def test_upgrade_fetches_the_latest_release_checks_it_and_installs_it(
    upgrading: Upgrade, capsys
) -> None:
    upgrading.publish("0.4.0")
    setup.main(["--upgrade", "--yes", "--proxy", "http://proxy.example.com:2025"])
    package = upgrading.downloads / "hirdir_0.4.0_amd64.deb"
    assert package.read_bytes() == b"a package"
    assert (upgrading.downloads / "hirdir_0.4.0_amd64.deb.sha256").is_file()
    assert {proxy for _, proxy in upgrading.fetched} == {"http://proxy.example.com:2025"}
    ((command, env),) = upgrading.apt
    assert command[:3] == [setup.APT_GET, "install", "--yes"]
    assert "Dpkg::Options::=--force-confold" in command
    assert command[-1] == str(package)
    assert env["DEBIAN_FRONTEND"] == "noninteractive"
    # Once apt is done, the hirdir-setup of the new package finishes the upgrade.
    assert upgrading.handed_over == [[setup.SELF, "--after-upgrade", "0.3.0"]]
    assert "0.3.0 -> 0.4.0" in capsys.readouterr().out


def test_the_proxy_of_the_settings_file_is_used_when_none_is_given(
    upgrading: Upgrade, etc: Path, capsys
) -> None:
    upgrading.publish("0.4.0")
    etc.mkdir()
    settings = etc / "config.toml"
    settings.write_text('[upgrades]\nproxy = "http://proxy.example.com:2025/"\n', encoding="utf-8")
    assert setup.main(["--check"]) == 0
    assert setup.main(["--check", "--proxy", "http://other.example.com:3128"]) == 0
    assert [proxy for _, proxy in upgrading.fetched] == [
        "http://proxy.example.com:2025",
        "http://other.example.com:3128",
    ]
    # No proxy named, an empty one, or a file that cannot be read: straight to GitHub.
    for text in ("[upgrades]\n", '[upgrades]\nproxy = ""\n', "[upgrades\n"):
        settings.write_text(text, encoding="utf-8")
        assert setup.configured_proxy() is None
    settings.write_text('[upgrades]\nproxy = "not a proxy"\n', encoding="utf-8")
    assert setup.main(["--check"]) == 1
    assert "--proxy takes the address" in capsys.readouterr().err


def test_upgrade_does_nothing_when_the_latest_release_is_installed(
    upgrading: Upgrade, capsys
) -> None:
    upgrading.publish("0.3.0")
    assert setup.main(["--upgrade", "--yes"]) == 0
    assert "no newer release has been published" in capsys.readouterr().out
    assert (upgrading.apt, upgrading.handed_over) == ([], [])
    assert not upgrading.downloads.exists()


def test_a_package_that_arrives_without_its_checksum_is_not_kept_or_installed(
    upgrading: Upgrade, capsys
) -> None:
    upgrading.publish("0.4.0", checksum="0" * 64)
    assert setup.main(["--upgrade", "--yes"]) == 1
    assert "does not have the checksum published with it" in capsys.readouterr().err
    assert upgrading.apt == []
    assert not upgrading.downloads.exists()

    # A release that publishes no package for this upgrading, or no checksum, is refused.
    document = setup.json.loads(upgrading.github[setup.LATEST_RELEASE])
    for assets in (document["assets"][:1], []):
        with pytest.raises(setup.SetupError, match="nothing for this host"):
            setup.release_of({**document, "assets": assets}, "amd64")
    with pytest.raises(setup.SetupError, match="nothing for this host"):
        setup.release_of(document, "arm64")
    elsewhere = [
        {**asset, "browser_download_url": "https://downloads.example.net/" + asset["name"]}
        for asset in document["assets"]
    ]
    with pytest.raises(setup.SetupError):
        setup.release_of({**document, "assets": elsewhere}, "amd64")
    with pytest.raises(setup.SetupError, match="names no release"):
        setup.release_of({"message": "Not Found"}, "amd64")


def test_only_the_newest_two_packages_are_kept(upgrading: Upgrade) -> None:
    for version in ("0.4.0", "0.5.0", "0.6.0"):
        upgrading.publish(version)
        setup._download(setup.latest_release(None), None)
        newest = upgrading.downloads / f"hirdir_{version}_amd64.deb"
        setup.os.utime(newest, (int(version[2]) * 1000, int(version[2]) * 1000))
    assert sorted(path.name for path in upgrading.downloads.iterdir()) == [
        "hirdir_0.5.0_amd64.deb",
        "hirdir_0.5.0_amd64.deb.sha256",
        "hirdir_0.6.0_amd64.deb",
        "hirdir_0.6.0_amd64.deb.sha256",
    ]


def test_upgrade_installs_a_package_that_is_already_on_the_host(
    upgrading: Upgrade, tmp_path: Path, capsys
) -> None:
    package = tmp_path / "hirdir_0.4.0_amd64.deb"
    package.write_bytes(b"not really a package")
    setup.main(["--upgrade", str(package), "--yes"])
    ((command, _),) = upgrading.apt
    assert command[-1] == str(package)
    assert "--reinstall" not in command
    assert upgrading.fetched == []
    assert upgrading.handed_over == [[setup.SELF, "--after-upgrade", "0.3.0"]]

    # The version that is installed is installed again, and an older one is refused.
    upgrading.fields["Version"] = "0.3.0"
    setup.main(["--upgrade", str(package), "--yes"])
    assert "--reinstall" in upgrading.apt[1][0]
    upgrading.fields["Version"] = "0.2.1"
    assert setup.main(["--upgrade", str(package), "--yes"]) == 1
    assert "older than the 0.3.0 that is installed" in capsys.readouterr().err

    # A checksum beside the package is compared, and one that differs stops it.
    upgrading.fields["Version"] = "0.4.0"
    (tmp_path / "hirdir_0.4.0_amd64.deb.sha256").write_text("0" * 64 + "  x\n")
    assert setup.main(["--upgrade", str(package), "--yes"]) == 1
    upgrading.fields["Package"] = "something-else"
    assert setup.main(["--upgrade", str(tmp_path / "absent.deb"), "--yes"]) == 1
    assert len(upgrading.apt) == 2


def test_when_apt_fails_the_new_tool_is_not_run(upgrading: Upgrade, tmp_path: Path, capsys) -> None:
    package = tmp_path / "hirdir_0.4.0_amd64.deb"
    package.write_bytes(b"x")
    upgrading.apt_exit = 100
    assert setup.main(["--upgrade", str(package), "--yes"]) == 1
    assert "apt did not install" in capsys.readouterr().err
    assert upgrading.handed_over == []


@pytest.mark.parametrize(
    ("given", "taken"),
    [
        ("http://proxy.example.com:2025/", "http://proxy.example.com:2025"),
        ("http://proxy.example.com:2025", "http://proxy.example.com:2025"),
        ("https://user:secret@proxy.example.com", "https://user:secret@proxy.example.com"),
        ("http://[2001:db8::10]:3128/", "http://[2001:db8::10]:3128"),
    ],
)
def test_a_proxy_is_an_address_with_a_scheme_and_a_host(given: str, taken: str) -> None:
    assert setup.checked_proxy(given) == taken
    assert "secret" not in setup.shown_proxy(taken)


@pytest.mark.parametrize(
    "given", ["proxy.example.com:2025", "socks5://proxy.example.com", "http://", "http://p/x"]
)
def test_what_is_not_a_proxy_is_refused(given: str) -> None:
    with pytest.raises(setup.SetupError, match="--proxy takes the address"):
        setup.checked_proxy(given)


def test_a_release_is_fetched_from_github_over_https_and_from_nowhere_else() -> None:
    assert setup.from_github(setup.LATEST_RELEASE)
    assert setup.from_github("https://objects.githubusercontent.com/some/file")
    for elsewhere in (
        "http://github.com/robert-patrick-texas/hirdir",
        "https://github.com.example.net/x",
        "https://notgithub.com/x",
        "file:///etc/passwd",
    ):
        assert not setup.from_github(elsewhere), elsewhere
        with pytest.raises(setup.SetupError):
            setup._fetch(elsewhere, None, 10)
    with pytest.raises(setup.SetupError, match="was not followed"):
        setup._WithinGitHub().redirect_request(
            None, None, 302, "Found", {}, "http://198.51.100.7/x"
        )


def test_github_out_of_reach_is_said_with_the_proxy_and_without_its_password(monkeypatch) -> None:
    def refused(*_, **__):
        raise setup.urllib.error.URLError("connection refused")

    monkeypatch.setattr(setup.urllib.request.OpenerDirector, "open", refused)
    with pytest.raises(setup.SetupError) as failure:
        setup._fetch(setup.LATEST_RELEASE, "http://user:secret@proxy.example.com:2025", 10)
    said = str(failure.value)
    assert "through the proxy http://proxy.example.com:2025" in said
    assert "secret" not in said
    assert "--proxy" in said


def test_after_an_upgrade_the_new_tool_reports_and_brings_the_settings_up_to_date(
    etc: Path, monkeypatch, capsys
) -> None:
    etc.mkdir()
    (etc / "config.toml").write_text(EDITED, encoding="utf-8")
    # The service is two units, the server and the process of the background work.
    serving = {"hirdir.service": "active", "hirdir-worker.service": "active"}

    def run(command: list[str]) -> subprocess.CompletedProcess[str]:
        if command[0] == setup.DPKG_QUERY:
            return subprocess.CompletedProcess(command, 0, stdout="0.4.0", stderr="")
        if command[0] == setup.HIRDIR:
            return subprocess.CompletedProcess(command, 0, "schema revision: 0004\n", "")
        assert command[:2] == [setup.SYSTEMCTL, "is-active"]
        return subprocess.CompletedProcess(command, 0, stdout=f"{serving[command[2]]}\n", stderr="")

    monkeypatch.setattr(setup, "_run", run)
    assert setup.main(["--after-upgrade", "0.3.0"]) == 0
    said = capsys.readouterr().out
    assert "files.max_megabytes" in said
    assert "hirdir.service: active\nhirdir-worker.service: active\n" in said
    assert "hirdir 0.4.0 is installed, in place of 0.3.0, and is running." in said
    assert "# max_megabytes = 20" in (etc / "config.toml").read_text(encoding="utf-8")
    # Either of the two not running is an upgrade that does not check out.
    for unit in serving:
        serving[unit] = "failed"
        assert setup.main(["--after-upgrade", "0.3.0"]) == 1
        told = capsys.readouterr()
        assert f"{unit}: failed\n" in told.out
        assert "does not check out" in told.err
        assert "`journalctl -u hirdir -u hirdir-worker`" in told.err
        serving[unit] = "active"


def test_settings_and_upgrade_are_used_on_their_own() -> None:
    for wrong in (
        ["--settings", "--renew"],
        ["--settings", "--prefix", "/x"],
        ["--upgrade", "a.deb", "--settings"],
        ["--upgrade", "a.deb", "--remove"],
        ["--check", "--upgrade"],
        ["--proxy", "http://proxy.example.com:2025/"],
        ["--renew", "--proxy", "http://proxy.example.com:2025/"],
        ["--upgrade", "a.deb", "--proxy", "http://proxy.example.com:2025/"],
    ):
        with pytest.raises(SystemExit):
            setup._arguments(wrong)
