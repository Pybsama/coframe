"""
Coframe Local Voice Sidecar (OpenAI-compatible API).
Endpoints:
  GET  /health
  POST /v1/audio/transcriptions  (faster-whisper STT)
  POST /v1/audio/speech          (Kokoro-82M ONNX TTS, WAV stream)
"""
import io
import os
import tempfile
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

app = FastAPI(title="Coframe Local Voice Sidecar", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_whisper_model = None
_kokoro_engine = None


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


@app.get("/health")
def health():
    return {
        "ok": True,
        "stt": "faster-whisper",
        "stt_model": os.getenv("WHISPER_MODEL", "base"),
        "tts": "kokoro-onnx",
        "voice": os.getenv("KOKORO_VOICE", "af_heart"),
    }


@app.post("/v1/audio/transcriptions")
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


@app.post("/v1/audio/speech")
async def speech(req: SpeechRequest):
    import soundfile as sf

    kokoro = get_kokoro()
    samples, sample_rate = kokoro.create(req.input, voice=req.voice, speed=req.speed, lang="en-us")
    buf = io.BytesIO()
    sf.write(buf, samples, sample_rate, format="WAV")
    return Response(content=buf.getvalue(), media_type="audio/wav")
