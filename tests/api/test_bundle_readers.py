"""Who reads a long answer, and what a reader that goes away or stalls may hold (P-352)."""

import gc
import socket
import threading
import time
from collections.abc import Iterator
from typing import Any

import pytest
import uvicorn
from fastapi.testclient import TestClient

from hirdir.io import bundle, exports
from tests.api.inventory import API, Maker


@pytest.fixture
def served(client: TestClient) -> Iterator[int]:
    """The application of the test behind a real server, on a port of its own."""
    server = uvicorn.Server(
        uvicorn.Config(client.app, host="127.0.0.1", port=0, lifespan="off", log_level="critical")
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.01)
    yield server.servers[0].sockets[0].getsockname()[1]
    server.should_exit = True
    thread.join(10)


def _left_half_way(port: int, headers: dict[str, str], request: str, body: str) -> bytes:
    """Ask for something, take the first bytes of the answer, and go away."""
    given = {"Host": "x", "Content-Type": "application/json", "Content-Length": len(body)}
    lines = [f"{name}: {value}" for name, value in (headers | given).items()]
    with socket.create_connection(("127.0.0.1", port), timeout=20) as reader:
        reader.sendall("\r\n".join([f"{request} HTTP/1.1", *lines, "", body]).encode())
        return reader.recv(4096)


@pytest.mark.parametrize(
    ("request_", "body", "where"),
    [
        (f"GET {API}/exports/netops", "", (bundle, "stream")),
        (f"POST {API}/exports", '{"entity": "items", "format": "json"}', (exports, "stream")),
        (f"POST {API}/exports/all", '{"format": "csv"}', (exports, "stream_zip")),
    ],
)
def test_a_reader_that_goes_away_gives_back_what_its_answer_held(
    served: int,
    inventory: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    request_: str,
    body: str,
    where: tuple[Any, str],
) -> None:
    """The connection and, for a bundle, the one reading of the database, as the reader
    goes, and not whenever Python comes to collect what is left of the answer."""
    closed = threading.Event()

    def slowly(*_: Any) -> Iterator[bytes]:
        try:
            for number in range(400):
                yield bytes([number % 256]) * 100_000
                time.sleep(0.02)
        finally:
            closed.set()

    monkeypatch.setattr(*where, slowly)
    gc.collect()
    gc.disable()
    try:
        answer = _left_half_way(served, inventory, request_, body)
        assert answer.startswith(b"HTTP/1.1 200")
        assert closed.wait(3)
    finally:
        gc.enable()


def test_few_bundles_are_written_at_once(
    client: TestClient, viewer: dict[str, str], make: Maker
) -> None:
    """A tool needs one at a time: readers that stall never hold every connection."""
    make.item(name="sw-1")
    app: Any = client.app
    sessions = app.state.sessions
    stalled = [bundle.stream(sessions, None) for _ in range(bundle.AT_ONCE)]
    for one in stalled:
        next(one)
    refused = client.get(f"{API}/exports/netops", headers=viewer)
    assert refused.status_code == 503
    assert refused.headers["retry-after"].isdigit()
    problem = refused.json()
    assert problem["title"] == "Busy"
    assert f"{bundle.AT_ONCE} bundles" in problem["detail"]
    # The lists that people work in go on, and so does what a bundle leaves out.
    assert client.get(f"{API}/items", headers=viewer).status_code == 200
    assert client.get(f"{API}/exports/netops/left-out", headers=viewer).status_code == 200
    # One that ends, at its end or half-way, makes room for the next.
    assert b"".join(stalled.pop())
    assert client.get(f"{API}/exports/netops", headers=viewer).status_code == 200
    stalled.pop().close()
    assert client.get(f"{API}/exports/netops", headers=viewer).status_code == 200
    for one in stalled:
        one.close()
    for _ in range(bundle.AT_ONCE + 1):
        assert client.get(f"{API}/exports/netops", headers=viewer).status_code == 200
