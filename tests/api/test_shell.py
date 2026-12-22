"""What wraps every request: headers, the URL prefix, and never a cookie."""

from fastapi.testclient import TestClient

from hirdir import app as app_module
from hirdir.app import create_app
from hirdir.config import Config

API = "/api/v1"


def test_no_response_sets_a_cookie_and_every_one_is_hardened(
    client: TestClient, admin: dict, viewer: dict
) -> None:
    document = client.get(f"{API}/openapi.json", headers=admin).json()["paths"]
    paths = sorted(path for path, item in document.items() if "get" in item and "{" not in path)
    assert f"{API}/users" in paths
    for path in [*paths, "/", "/some/page", f"{API}/no-such-route"]:
        for headers in ({}, admin, viewer):
            response = client.get(path, headers=headers)
            assert "set-cookie" not in response.headers, path
            assert response.headers["x-content-type-options"] == "nosniff", path
            assert "frame-ancestors 'none'" in response.headers["content-security-policy"], path
            assert response.headers["x-request-id"], path
    assert client.get(f"{API}/auth/me", headers=admin).headers["cache-control"] == "no-store"


def test_unknown_api_route_is_a_problem_not_a_page(client: TestClient) -> None:
    response = client.get(f"{API}/no-such-route")
    assert response.status_code == 404
    assert response.headers["content-type"] == "application/problem+json"


def test_prefix_from_a_trusted_proxy_is_honoured(client: TestClient, admin: dict) -> None:
    forwarded = {"X-Forwarded-Prefix": "/inventory", "X-Forwarded-For": "198.51.100.7"}
    assert client.get(f"{API}/health/live", headers=forwarded).status_code == 200
    document = client.get(f"{API}/openapi.json", headers={**admin, **forwarded}).json()
    assert document["servers"] == [{"url": "/inventory"}]
    assert f"{API}/users" in document["paths"]
    # A proxy that passes the prefix through, instead of stripping it, works as well.
    assert client.get(f"/inventory{API}/health/live", headers=forwarded).status_code == 200


def test_prefix_from_anyone_else_is_ignored(config: Config) -> None:
    untrusted = Config(state_dir=config.state_dir, trusted_proxies=("192.0.2.99",))
    with TestClient(create_app(untrusted)) as other:
        response = other.get("/x/api/v1/health/live", headers={"X-Forwarded-Prefix": "/x"})
        # The prefix is not stripped, so this is not the health route: it falls through
        # to the page, as any path outside the API does.
        assert "status" not in response.text


def test_bad_prefix_is_ignored(client: TestClient) -> None:
    for prefix in ('/a"><script>', "no-slash", "/a/../b"):
        response = client.get(f"{API}/health/live", headers={"X-Forwarded-Prefix": prefix})
        assert response.status_code == 200


def test_web_ui_gets_the_prefix_in_its_base_tag(config: Config, tmp_path, monkeypatch) -> None:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text('<html><head><base href="/" /></head></html>')
    (static / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setattr(app_module, "STATIC", static)
    with TestClient(create_app(config)) as ui:
        assert '<base href="/" />' in ui.get("/").text
        deep = ui.get("/admin/users", headers={"X-Forwarded-Prefix": "/hirdir"})
        assert '<base href="/hirdir/" />' in deep.text
        assert deep.headers["cache-control"] == "no-store"
        assert ui.get("/assets/app.js").text == "console.log(1)"
        assert (
            ui.get("/assets/app.js", headers={"X-Forwarded-Prefix": "/hirdir"}).status_code == 200
        )
        assert ui.get("/../config.py").status_code in (200, 404)
        assert "console" not in ui.get("/%2e%2e/app.py").text


def test_without_a_built_ui_the_root_says_so(config: Config, tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(app_module, "STATIC", tmp_path / "no-ui-here")
    with TestClient(create_app(config)) as bare:
        assert "web UI has not been built" in bare.get("/").text


def test_built_files_are_kept_by_the_browser_and_pages_are_not(
    config: Config, tmp_path, monkeypatch
) -> None:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text('<html><head><base href="/" /></head></html>')
    (static / "assets" / "app-abc123.js").write_text("console.log(1);" * 500)
    monkeypatch.setattr(app_module, "STATIC", static)
    with TestClient(create_app(config)) as ui:
        for headers in ({}, {"X-Forwarded-Prefix": "/hirdir"}):
            built = ui.get("/assets/app-abc123.js", headers=headers)
            assert built.headers["cache-control"] == "public, max-age=31536000, immutable"
            assert built.headers["content-encoding"] == "gzip"
            assert built.text.startswith("console.log(1);")
        assert ui.get("/items", headers={}).headers["cache-control"] == "no-store"
        missing = ui.get("/assets/no-such-file.js")
        assert "immutable" not in missing.headers.get("cache-control", "")


def test_a_browser_asks_again_for_the_files_of_the_themes(
    config: Config, tmp_path, monkeypatch
) -> None:
    """Their names stay when their content changes, so a browser that kept one asks each
    time whether it is still the one here: an upgrade never mixes old files and new (P-395)."""
    static = tmp_path / "static"
    (static / "themes").mkdir(parents=True)
    (static / "index.html").write_text('<html><head><base href="/" /></head></html>')
    sheet = static / "themes" / "themes.css"
    sheet.write_text(":root { --ink: #0b0b0b; }\n" * 100)
    monkeypatch.setattr(app_module, "STATIC", static)
    with TestClient(create_app(config)) as ui:
        for headers in ({}, {"X-Forwarded-Prefix": "/hirdir"}):
            first = ui.get("/themes/themes.css", headers=headers)
            assert first.status_code == 200
            assert first.headers["content-type"].startswith("text/css")
            assert first.headers["cache-control"] == "no-cache"
            assert "default-src 'self'" in first.headers["content-security-policy"]
            # The same file: the browser uses the one it has.
            kept = {**headers, "If-None-Match": first.headers["etag"]}
            same = ui.get("/themes/themes.css", headers=kept)
            assert same.status_code == 304
            assert same.headers["cache-control"] == "no-cache"
        # Another file by the same name, as after an upgrade.
        sheet.write_text(":root { --ink: #ffffff; }\n" * 101)
        newer = ui.get("/themes/themes.css", headers=kept)
        assert newer.status_code == 200
        assert "#ffffff" in newer.text
        # A name that is not there is no page.
        assert ui.get("/themes/no-such-file.css").status_code == 404


def test_a_compressed_file_offers_no_range_and_its_tag_is_weak(
    config: Config, tmp_path, monkeypatch
) -> None:
    """A browser resumes a cut download by a range of the bytes it holds. Bytes of the file
    as it is on disk never continue its compressed form, so a compressed answer offers no
    range, and its tag is weak, which a resumed request never matches (P-369)."""
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text('<html><head><base href="/" /></head></html>')
    (static / "assets" / "app-abc123.js").write_text("console.log(1);" * 500)
    monkeypatch.setattr(app_module, "STATIC", static)
    with TestClient(create_app(config)) as ui:
        packed = ui.get("/assets/app-abc123.js")
        assert packed.headers["content-encoding"] == "gzip"
        assert "accept-ranges" not in packed.headers
        assert packed.headers["etag"].startswith('W/"')
        resumed = ui.get(
            "/assets/app-abc123.js",
            headers={"Range": "bytes=100-", "If-Range": packed.headers["etag"]},
        )
        assert resumed.status_code == 200
        assert resumed.text == "console.log(1);" * 500
        # As it is on disk, the file is still offered by ranges, with a strong tag.
        plain = ui.get("/assets/app-abc123.js", headers={"Accept-Encoding": "identity"})
        assert plain.headers["accept-ranges"] == "bytes"
        assert plain.headers["etag"].startswith('"')
        part = ui.get(
            "/assets/app-abc123.js",
            headers={
                "Accept-Encoding": "identity",
                "Range": "bytes=100-",
                "If-Range": plain.headers["etag"],
            },
        )
        assert part.status_code == 206
        assert part.text == ("console.log(1);" * 500)[100:]


def test_a_large_answer_is_compressed_and_a_small_one_is_left_alone(
    client: TestClient, admin: dict
) -> None:
    large = client.get(f"{API}/openapi.json", headers=admin)
    assert large.headers["content-encoding"] == "gzip"
    assert large.headers["cache-control"] == "no-store"
    assert "paths" in large.json()
    assert "content-encoding" not in client.get(f"{API}/health/live").headers
    plain = client.get(f"{API}/openapi.json", headers={**admin, "Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers
