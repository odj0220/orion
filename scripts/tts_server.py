"""
Orion TTS 서버 — 소유자 본인 목소리로 말한다 (Qwen3-TTS 음성 복제, mlx-audio, 맥 로컬)

POST /tts  {"text": "..."}  →  raw PCM 스트림 (signed 16-bit LE, mono, 24000Hz)
  응답 헤더 X-Sample-Rate 에 샘플레이트. 생성되는 대로 청크 단위로 흘려보낸다 (첫 소리 ~0.3초).
GET  /health  →  200

목소리 샘플: $ORION_VOICE_DIR (기본 ~/.cache/orion/voice) 의 ref.wav + ref.txt(샘플에서 실제로 말한 문장)
실행: ~/.cache/orion/tts-venv/bin/python tts_server.py   (scripts/install-autostart.sh 가 launchd로 실행)
"""

import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from mlx_audio.tts.utils import load_model

MODEL_ID = os.environ.get("ORION_TTS_MODEL", "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16")
VOICE_DIR = os.path.expanduser(os.environ.get("ORION_VOICE_DIR", "~/.cache/orion/voice"))
HOST = os.environ.get("ORION_TTS_HOST", "127.0.0.1")
PORT = int(os.environ.get("ORION_TTS_PORT", "8179"))
MAX_TEXT = 500
LOUDNESS_GAIN = float(os.environ.get("ORION_TTS_GAIN", "2.5"))

REF_AUDIO = os.path.join(VOICE_DIR, "ref.wav")
with open(os.path.join(VOICE_DIR, "ref.txt"), encoding="utf-8") as f:
    REF_TEXT = f.read().strip()


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, file=sys.stderr, flush=True)


log(f"모델 로딩: {MODEL_ID}")
model = load_model(MODEL_ID)
SAMPLE_RATE = model.sample_rate
# MLX 생성은 동시에 돌리면 안 되므로 한 번에 하나씩
lock = threading.Lock()


def synthesize(text):
    """텍스트 → int16 PCM 바이트 청크를 생성되는 대로 내보낸다."""
    for result in model.generate(
        text=text,
        ref_audio=REF_AUDIO,
        ref_text=REF_TEXT,
        lang_code="korean",
        stream=True,
        streaming_interval=0.32,
    ):
        audio = np.array(result.audio, dtype=np.float32)
        # 음성은 음악보다 평균 음량이 낮아 작게 들린다 → 키우고 부드럽게 눌러서(소프트 클리핑) 꽉 채운다
        audio = np.tanh(audio * LOUDNESS_GAIN) / np.tanh(LOUDNESS_GAIN)
        yield (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2").tobytes()


# 워밍업: 첫 요청이 느리지 않게
with lock:
    for _ in synthesize("준비됐어요."):
        pass
log(f"준비 완료 — http://{HOST}:{PORT}  (sample rate {SAMPLE_RATE})")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 기본 접근 로그는 끈다
        pass

    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path != "/tts":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            text = json.loads(self.rfile.read(length) or b"{}").get("text", "").strip()
        except (ValueError, json.JSONDecodeError):
            text = ""
        if not text or len(text) > MAX_TEXT:
            self.send_error(400, "text는 1~500자")
            return

        self.send_response(200)
        self.send_header("Content-Type", "audio/L16")
        self.send_header("X-Sample-Rate", str(SAMPLE_RATE))
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

        started = time.time()
        first = None
        try:
            with lock:
                for chunk in synthesize(text):
                    if first is None:
                        first = time.time() - started
                    self.wfile.write(f"{len(chunk):X}\r\n".encode() + chunk + b"\r\n")
                    self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
            log(f"tts {len(text)}자 — 첫 소리 {first:.2f}s, 전체 {time.time() - started:.2f}s")
        except (BrokenPipeError, ConnectionResetError):
            log("클라이언트 연결 끊김")


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
