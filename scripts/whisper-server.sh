#!/bin/sh
# whisper.cpp 음성 인식 서버 실행 (맥에서 상시 실행)
# 준비: brew install whisper-cpp
#       모델은 처음 실행 시 자동으로 받는다 (~550MB)
set -e
MODEL_DIR="${WHISPER_MODEL_DIR:-$HOME/.cache/orion/whisper}"
MODEL="$MODEL_DIR/ggml-large-v3-turbo-q5_0.bin"

if [ ! -f "$MODEL" ]; then
  mkdir -p "$MODEL_DIR"
  echo "Whisper 모델 다운로드 중..."
  curl -L -o "$MODEL" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
fi

# -ac 768: 오디오 창을 30초 → 약 15초로 (말은 최대 12초라 충분) — 짧은 말 인식이 약 2배 빨라진다
# -nf: 온도 폴백 없이 한 번에 (호출어 판별 지연을 줄인다)
# --prompt는 쓰지 않는다: "오리온"을 힌트로 줬더니 영화 대사·생활 소리를 "오리온"으로 받아적어 잘못 깨어났다 (2026-12-05)
exec whisper-server -m "$MODEL" -l ko -ac 768 -nf --host 127.0.0.1 --port "${WHISPER_PORT:-8178}"
