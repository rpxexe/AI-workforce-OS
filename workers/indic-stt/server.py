"""Self-hosted speech recognition over ai4bharat/indic-conformer-600m-multilingual.

Protocol: see README. The model and the VAD sit behind small interfaces so tests run without a GPU, NeMo or torch.
"""
import asyncio
import hmac
import io
import json
import os
from typing import Protocol

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile, WebSocket, WebSocketDisconnect

MODEL_ID = "ai4bharat/indic-conformer-600m-multilingual"
RATE = 16000
FRAME_BYTES = RATE * 30 // 1000 * 2  # 30 ms of PCM16, a size webrtcvad accepts
SILENCE_MS = 600  # this long after speech ends the turn
PARTIAL_EVERY_MS = 1000
MAX_UTTERANCE_BYTES = RATE * 2 * 30  # 30 s: a turn that never pauses is cut here
# "hi-en" (Hinglish) is decoded as Hindi. English is not among the model's 22 Indian languages.
UNSUPPORTED_LANGUAGE_CLOSE = 4400  # the TS adapter does not retry on this
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MODEL_LANGUAGE = {"hi": "hi", "hi-en": "hi"}


class LanguageNotSupported(Exception):
    pass


class Model(Protocol):
    def transcribe(self, pcm: bytes, language: str) -> str: ...


class Vad(Protocol):
    def is_speech(self, frame: bytes) -> bool: ...


def _cuda() -> bool:
    import torch  # noqa: PLC0415

    return torch.cuda.is_available()


class IndicConformer:
    """The real model, loaded on first use so importing this module needs no torch."""

    def __init__(self):
        self._model = None

    def _load(self):
        if self._model is None:
            from transformers import AutoModel  # noqa: PLC0415

            import torch  # noqa: PLC0415

            model = AutoModel.from_pretrained(MODEL_ID, trust_remote_code=True)
            if torch.cuda.is_available():
                model = model.to("cuda")
            self._model = model.eval()
        return self._model

    def _to_device(self, wav):
        return wav.to("cuda") if wav.is_cuda or _cuda() else wav

    def transcribe(self, pcm: bytes, language: str) -> str:
        import numpy as np  # noqa: PLC0415
        import torch  # noqa: PLC0415

        code = MODEL_LANGUAGE.get(language)
        if code is None:
            raise LanguageNotSupported(language)
        samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        return str(self._load()(self._to_device(torch.from_numpy(samples).unsqueeze(0)), code, "ctc")).strip()


class WebrtcVad:
    def __init__(self, aggressiveness: int = 2):
        import webrtcvad  # noqa: PLC0415

        self._vad = webrtcvad.Vad(aggressiveness)

    def is_speech(self, frame: bytes) -> bool:
        return self._vad.is_speech(frame, RATE)


def decode_file(data: bytes) -> bytes:
    """Any audio file the server's torchaudio/ffmpeg reads, as 16 kHz mono PCM16."""
    import torch  # noqa: PLC0415
    import torchaudio  # noqa: PLC0415

    wav, sr = torchaudio.load(io.BytesIO(data))
    wav = wav.mean(dim=0, keepdim=True)
    if sr != RATE:
        wav = torchaudio.transforms.Resample(sr, RATE)(wav)
    return (wav.squeeze(0).clamp(-1, 1) * 32767).to(torch.int16).numpy().tobytes()


def create_app(model: Model | None = None, vad: Vad | None = None, api_key: str | None = None, file_decoder=decode_file) -> FastAPI:
    model = model or IndicConformer()
    key = api_key if api_key is not None else os.environ.get("INDIC_STT_API_KEY", "")
    if not key and os.environ.get("INDIC_STT_ALLOW_NO_KEY") != "1":
        raise RuntimeError("INDIC_STT_API_KEY is not set. Set it, or set INDIC_STT_ALLOW_NO_KEY=1 to run open on a private network.")
    app = FastAPI()

    def allowed(header: str | None) -> bool:
        return not key or hmac.compare_digest((header or "").encode(), f"Bearer {key}".encode())

    @app.get("/health")
    def health(authorization: str | None = Header(None)):
        if not allowed(authorization):
            raise HTTPException(401, "bad key")
        return {"ok": True}

    @app.post("/v1/transcribe")
    async def transcribe(file: UploadFile = File(...), language: str = Form("hi"), authorization: str | None = Header(None)):
        if not allowed(authorization):
            raise HTTPException(401, "bad key")
        try:
            data = await file.read(MAX_UPLOAD_BYTES + 1)
            if len(data) > MAX_UPLOAD_BYTES:
                raise HTTPException(413, "file too large")
            pcm = await asyncio.to_thread(file_decoder, data)
            return {"text": await asyncio.to_thread(model.transcribe, pcm, language)}
        except LanguageNotSupported:
            raise HTTPException(400, "language not supported")

    @app.websocket("/v1/stream")
    async def stream(ws: WebSocket, language: str = "hi"):
        if not allowed(ws.headers.get("authorization")):
            await ws.close(code=1008)
            return
        if language not in MODEL_LANGUAGE:
            await ws.accept()  # accepted first: a refused upgrade would read as a bad key
            await ws.close(code=UNSUPPORTED_LANGUAGE_CLOSE, reason="language not supported")
            return
        await ws.accept()
        detector = vad or WebrtcVad()
        pending = b""  # audio not yet cut into frames
        utterance = b""  # the current turn so far
        silent_ms = 0
        last_partial = 0
        speaking = False

        async def decode() -> str:
            return await asyncio.to_thread(model.transcribe, utterance, language)

        try:
            while True:
                pending += await ws.receive_bytes()
                while len(pending) >= FRAME_BYTES:
                    frame, pending = pending[:FRAME_BYTES], pending[FRAME_BYTES:]
                    if detector.is_speech(frame):
                        speaking, silent_ms = True, 0
                    elif speaking:
                        silent_ms += 30
                    if not speaking:
                        continue  # nothing said yet: do not keep the line's idle noise
                    utterance += frame
                    if silent_ms >= SILENCE_MS or len(utterance) >= MAX_UTTERANCE_BYTES:
                        text = await decode()
                        if text:
                            await ws.send_text(json.dumps({"type": "final", "text": text}))
                        utterance, speaking, silent_ms, last_partial = b"", False, 0, 0
                    elif len(utterance) - last_partial >= RATE * 2 * PARTIAL_EVERY_MS // 1000 and silent_ms == 0:
                        last_partial = len(utterance)
                        text = await decode()
                        if text:
                            await ws.send_text(json.dumps({"type": "partial", "text": text}))
        except WebSocketDisconnect:
            pass

    return app


# Run with: uvicorn server:create_app --factory (the app is built at start so the key check runs).
