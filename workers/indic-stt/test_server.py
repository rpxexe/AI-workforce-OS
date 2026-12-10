import pytest
from fastapi.testclient import TestClient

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


def test_stream_rejects_english(client):
    with pytest.raises(Exception):
        with client.websocket_connect("/v1/stream?language=en", headers={"authorization": "Bearer k"}):
            pass


def test_transcribe_returns_text(client):
    r = client.post("/v1/transcribe", headers={"authorization": "Bearer k"}, files={"file": ("a.wav", b"\x00" * 3200)}, data={"language": "hi"})
    assert r.status_code == 200
    assert r.json() == {"text": "namaste"}


def test_transcribe_english_is_400(client):
    r = client.post("/v1/transcribe", headers={"authorization": "Bearer k"}, files={"file": ("a.wav", b"\x00" * 3200)}, data={"language": "en"})
    assert r.status_code == 400
    assert "language not supported" in r.json()["detail"]
