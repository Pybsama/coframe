"""
Inkpair Local Voice Sidecar (OpenAI-compatible API).
Endpoints:
  GET  /health
  POST /v1/audio/transcriptions  (faster-whisper STT)
  POST /v1/audio/speech          (Kokoro-82M ONNX TTS, WAV)
  POST /v1/audio/speech/stream   (Sentence-chunked streaming PCM16 TTS for low latency)
"""
import io
import os
import re
import secrets
import tempfile
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

app = FastAPI(title="Inkpair Local Voice Sidecar", version="0.2.0-alpha")

_allowed_origins = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8787").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)

_whisper_model = None
_kokoro_engine = None
_voice_api_key = os.getenv("VOICE_API_KEY", "").strip()


def require_auth(authorization: str | None = Header(default=None)):
    if not _voice_api_key:
        return
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token.")
    provided = authorization.split(" ", 1)[1].strip()
    if not secrets.compare_digest(provided, _voice_api_key):
        raise HTTPException(status_code=403, detail="Invalid bearer token.")


def get_whisper():
    global _whisper_model
    if _whisper_model is None:
        from faster_whisper import WhisperModel
        size = os.getenv("WHISPER_MODEL", "base")
        _whisper_model = WhisperModel(size, device="auto", compute_type="int8")
    return _whisper_model


def get_kokoro():
    global _kokoro_engine
    if _kokoro_engine is None:
        from kokoro_onnx import Kokoro
        model_path = os.getenv("KOKORO_MODEL_PATH", "kokoro-v1.0.onnx")
        voices_path = os.getenv("KOKORO_VOICES_PATH", "voices-v1.0.bin")
        if not (os.path.exists(model_path) and os.path.exists(voices_path)):
            raise HTTPException(
                status_code=503,
                detail="Kokoro model files not mounted. Set KOKORO_MODEL_PATH and KOKORO_VOICES_PATH.",
            )
        _kokoro_engine = Kokoro(model_path, voices_path)
    return _kokoro_engine


def split_sentences(text: str) -> list[str]:
    parts = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s.strip()]
    return parts or ([text.strip()] if text.strip() else [])


@app.get("/health")
def health():
    model_path = os.getenv("KOKORO_MODEL_PATH", "kokoro-v1.0.onnx")
    voices_path = os.getenv("KOKORO_VOICES_PATH", "voices-v1.0.bin")
    return {
        "ok": True,
        "version": "0.2.0-alpha",
        "stt": "faster-whisper",
        "stt_model": os.getenv("WHISPER_MODEL", "base"),
        "tts": "kokoro-onnx",
        "tts_models_present": os.path.exists(model_path) and os.path.exists(voices_path),
        "voice": os.getenv("KOKORO_VOICE", "af_heart"),
        "auth_required": bool(_voice_api_key),
    }


@app.post("/v1/audio/transcriptions", dependencies=[Depends(require_auth)])
async def transcribe(file: UploadFile = File(...), model: str = Form("whisper-1")):
    raw = await file.read()
    with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tmp:
        tmp.write(raw)
        tmp_path = tmp.name
    try:
        whisper = get_whisper()
        segments, info = whisper.transcribe(tmp_path, beam_size=1, vad_filter=True)
        text = " ".join(seg.text.strip() for seg in segments).strip()
        return {"text": text, "language": info.language}
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


class SpeechRequest(BaseModel):
    model: str = "kokoro"
    input: str
    voice: str = "af_heart"
    speed: float = 1.0


@app.post("/v1/audio/speech", dependencies=[Depends(require_auth)])
async def speech(req: SpeechRequest):
    import soundfile as sf

    kokoro = get_kokoro()
    samples, sample_rate = kokoro.create(req.input, voice=req.voice, speed=req.speed, lang="en-us")
    buf = io.BytesIO()
    sf.write(buf, samples, sample_rate, format="WAV")
    return Response(content=buf.getvalue(), media_type="audio/wav")


@app.post("/v1/audio/speech/stream", dependencies=[Depends(require_auth)])
async def speech_stream(req: SpeechRequest):
    import numpy as np

    kokoro = get_kokoro()
    chunks = split_sentences(req.input)

    def gen():
        for sentence in chunks:
            samples, _sr = kokoro.create(sentence, voice=req.voice, speed=req.speed, lang="en-us")
            pcm16 = np.clip(samples * 32767.0, -32768, 32767).astype(np.int16)
            yield pcm16.tobytes()

    return StreamingResponse(gen(), media_type="audio/pcm")
