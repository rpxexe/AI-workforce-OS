import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import server

FRAME = 960  # 30 ms of 16 kHz PCM16
SPEECH = b"\x10\x10" * (FRAME // 2)
SILENCE = b"\x00\x00" * (FRAME // 2)


class StubModel:
    def transcribe(self, pcm: bytes, language: str) -> str:
        if language == "en":
            raise server.LanguageNotSupported(language)
        return "namaste"


class LoudVad:
    """Treats any non-zero frame as speech, so the test needs no real voice."""

    def is_speech(self, frame: bytes) -> bool:
        return any(frame)


@pytest.fixture
def client():
    return TestClient(server.create_app(model=StubModel(), vad=LoudVad(), api_key="k", file_decoder=lambda data: data))


def test_final_after_speech_then_600ms_silence(client):
    with client.websocket_connect("/v1/stream?language=hi-en", headers={"authorization": "Bearer k"}) as ws:
        for _ in range(10):
            ws.send_bytes(SPEECH)
        for _ in range(20):  # 600 ms
            ws.send_bytes(SILENCE)
        messages = []
        while True:
            m = ws.receive_json()
            messages.append(m)
            if m["type"] == "final":
                break
    assert messages[-1] == {"type": "final", "text": "namaste"}


def test_stream_needs_the_key(client):
    with pytest.raises(Exception):
        with client.websocket_connect("/v1/stream?language=hi"):
            pass


def test_stream_refuses_english_with_the_unsupported_close_code(client):
    with client.websocket_connect("/v1/stream?language=en", headers={"authorization": "Bearer k"}) as ws:
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
    assert e.value.code == server.UNSUPPORTED_LANGUAGE_CLOSE


def test_refuses_to_start_without_a_key(monkeypatch):
    monkeypatch.delenv("INDIC_STT_API_KEY", raising=False)
    monkeypatch.delenv("INDIC_STT_ALLOW_NO_KEY", raising=False)
    with pytest.raises(RuntimeError):
        server.create_app(model=StubModel(), vad=LoudVad())
    monkeypatch.setenv("INDIC_STT_ALLOW_NO_KEY", "1")
    server.create_app(model=StubModel(), vad=LoudVad())


def test_non_ascii_bearer_is_401(client):
    r = client.get("/health", headers={"authorization": "Bearer k\u00e9".encode("utf-8")})
    assert r.status_code == 401


def test_oversized_upload_is_413(client, monkeypatch):
    monkeypatch.setattr(server, "MAX_UPLOAD_BYTES", 10)
    r = client.post("/v1/transcribe", headers={"authorization": "Bearer k"}, files={"file": ("a.wav", b"\x00" * 11)}, data={"language": "hi"})
    assert r.status_code == 413


def test_transcribe_returns_text(client):
    r = client.post("/v1/transcribe", headers={"authorization": "Bearer k"}, files={"file": ("a.wav", b"\x00" * 3200)}, data={"language": "hi"})
    assert r.status_code == 200
    assert r.json() == {"text": "namaste"}


def test_transcribe_english_is_400(client):
    r = client.post("/v1/transcribe", headers={"authorization": "Bearer k"}, files={"file": ("a.wav", b"\x00" * 3200)}, data={"language": "en"})
    assert r.status_code == 400
    assert "language not supported" in r.json()["detail"]
