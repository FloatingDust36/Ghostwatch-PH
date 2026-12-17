"""The Supabase client both apps share, against a stand-in server, and the .env reader."""

import httpx
import pytest
from ghostwatch_core import supabase as client_module
from ghostwatch_core.envfile import read_env_file
from ghostwatch_core.supabase import SupabaseClient, SupabaseError


def client_for(handler, retries: int = 0, schema: str = "public") -> SupabaseClient:
    db = SupabaseClient("https://project.example/", "secret", schema=schema, retries=retries)
    db.client = httpx.Client(transport=httpx.MockTransport(handler), headers=db.client.headers)
    return db


def test_the_secret_key_goes_with_every_request_and_the_url_loses_its_slash():
    seen = []
    db = client_for(lambda request: seen.append(request) or httpx.Response(200, json={}))
    db.rpc("anything", {})
    assert db.url == "https://project.example"
    assert seen[0].headers["apikey"] == "secret"
    assert seen[0].headers["authorization"] == "Bearer secret"


def test_a_database_function_is_called_in_the_schema_asked_for():
    seen = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True})

    db = client_for(answer, schema="test")
    assert db.rpc("track_report", {"p_code_hash": "x"}) == {"ok": True}
    assert str(seen[0].url) == "https://project.example/rest/v1/rpc/track_report"
    assert seen[0].headers["content-profile"] == "test"
    assert seen[0].headers["accept-profile"] == "test"


def test_a_function_that_returns_nothing_gives_none_and_an_error_is_raised():
    assert client_for(lambda _: httpx.Response(204)).rpc("f", {}) is None
    failing = client_for(lambda _: httpx.Response(400, text="bad input"))
    with pytest.raises(SupabaseError, match="f: 400 bad input"):
        failing.rpc("f", {})


def test_a_file_replaces_the_one_before_only_when_asked():
    sent = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(200)

    db = client_for(answer)
    db.upload("bucket", "a/b.json", b"{}", "application/json")
    db.upload("bucket", "a/b.json", b"{}", "application/json", upsert=True)
    assert [r.headers["x-upsert"] for r in sent] == ["false", "true"]
    assert sent[0].headers["content-type"] == "application/json"
    assert str(sent[0].url) == "https://project.example/storage/v1/object/bucket/a/b.json"


def test_a_missing_file_is_an_error_and_a_found_one_comes_back_whole():
    db = client_for(lambda r: httpx.Response(200, content=b"bytes"))
    assert db.download("bucket", "x") == b"bytes"
    with pytest.raises(SupabaseError, match="download bucket/x: 404"):
        client_for(lambda r: httpx.Response(404)).download("bucket", "x")


def test_a_dropped_connection_is_tried_again_for_files_only_as_often_as_allowed(monkeypatch):
    monkeypatch.setattr(client_module.time, "sleep", lambda _: None)
    calls = []

    def flaky(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if len(calls) < 3:
            raise httpx.ConnectError("dropped")
        return httpx.Response(200, content=b"here")

    assert client_for(flaky, retries=2).download("bucket", "x") == b"here"
    assert len(calls) == 3

    calls.clear()
    with pytest.raises(httpx.ConnectError):
        client_for(flaky, retries=1).download("bucket", "x")
    assert len(calls) == 2  # one more try, then the error

    calls.clear()
    with pytest.raises(httpx.ConnectError):
        client_for(flaky).download("bucket", "x")  # by default, no second try
    assert len(calls) == 1


def test_a_database_function_is_never_repeated_after_a_dropped_connection():
    calls = []

    def drop(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        raise httpx.ConnectError("dropped")

    with pytest.raises(httpx.ConnectError):
        client_for(drop, retries=3).rpc("f", {})
    assert len(calls) == 1


def test_settings_come_from_name_value_lines_and_a_missing_file_is_empty(tmp_path):
    file = tmp_path / ".env"
    file.write_text("# a comment\nSUPABASE_URL=https://x.example\n\nbad line\nKEY_2= padded \n")
    assert read_env_file(file) == {"SUPABASE_URL": "https://x.example", "KEY_2": "padded"}
    assert read_env_file(tmp_path / "missing.env") == {}
