# Indic STT worker

Self-hosted speech recognition for Hindi calls: FastAPI over `ai4bharat/indic-conformer-600m-multilingual` with `webrtcvad` cutting turns.
Connect it in the dashboard as the "Indic STT" provider (base URL and optional API key). Deepgram stays the default; nothing switches to this by itself.

## Protocol

- `wss://<base>/v1/stream?language=hi|hi-en`, header `Authorization: Bearer <key>`. Client sends binary PCM16 16 kHz mono. Server sends `{"type":"partial","text"}` and `{"type":"final","text"}`; a final is the end of a turn (600 ms of silence after speech).
- `POST <base>/v1/transcribe` multipart `file`, `language` returns `{"text"}`. `GET /health` for the connection test.
- `en` is refused (400 "language not supported"): the model covers 22 Indian languages and English is not among them. `hi-en` is decoded as Hindi. Custom words are not supported.

## Run

Needs an NVIDIA GPU and Docker with the NVIDIA runtime. The model repo is gated on Hugging Face: accept its conditions, then pass a token (`HF_TOKEN`).

```bash
docker build -t indic-stt .
docker run --gpus all -p 8000:8000 -v indic-models:/models -e HF_TOKEN=... -e INDIC_STT_API_KEY=choose-a-long-secret indic-stt
```

`INDIC_STT_API_KEY` is the bearer key. The server refuses to start without it; set `INDIC_STT_ALLOW_NO_KEY=1` to run open on a private network. Put the container behind TLS (Caddy or nginx reverse proxy, with WebSocket upgrade enabled) and use the https URL as the base URL. The platform connects over `wss://` only, to a public address it re-checks at every connection. A language the model cannot decode closes the socket with code 4400, which the adapter does not retry. Uploads are capped at 25 MB.

## Tests

`python -m venv .venv`, install `requirements.txt` (or just fastapi, httpx, python-multipart, webrtcvad-wheels, pytest), `python -m pytest`. Tests use a stub model and VAD; no GPU, torch or download.

## Confirmed and not

Confirmed on the model page: id, MIT licence, 16 kHz input, call `model(wav, lang, "ctc")`, language list. Unconfirmed from the docs: loading through `AutoModel` on this CUDA image, the call's return type, ogg reading through torchaudio and ffmpeg, GPU speed. The page also points to a newer `bodhan-ai/indic-transcribe-core`. Never run against a real GPU here.
