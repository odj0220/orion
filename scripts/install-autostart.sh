#!/bin/sh
# 맥 로그인 시 Orion 서비스를 자동 실행하도록 launchd에 등록한다.
#   - com.orion.web        Next.js 프로덕션 서버 (0.0.0.0:3000, 폰에서 접속)
#   - com.orion.whisper    whisper.cpp 음성 인식 서버 (127.0.0.1:8178)
#   - com.orion.tts        본인 목소리 TTS 서버 (127.0.0.1:8179) — TTS venv와 목소리 샘플이 있을 때만
#   - com.orion.caffeinate 전원 연결 중 시스템 잠자기 방지 (화면은 꺼짐)
# Ollama는 Ollama.app이 로그인 항목으로 스스로 실행한다.
#
# macOS는 백그라운드 서비스가 ~/Documents 에 접근하는 것을 막으므로,
# 빌드 결과(standalone)를 ~/Library/Application Support/Orion 으로 복사해 거기서 실행한다.
# 코드를 바꾼 뒤에는 이 스크립트를 다시 실행하면 새 버전으로 교체된다.
# 서버 환경변수는 .env.local 값을 그대로 launchd에 넘긴다.
#
# 사용법: scripts/install-autostart.sh            설치(또는 갱신) — 빌드 후 재시작
#         scripts/install-autostart.sh uninstall  제거
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOY="$HOME/Library/Application Support/Orion"
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs/orion"
UID_NUM="$(id -u)"
TTS_PYTHON="$HOME/.cache/orion/tts-venv/bin/python"
VOICE_DIR="$HOME/.cache/orion/voice"
LABELS="com.orion.web com.orion.whisper com.orion.caffeinate com.orion.tts"

unload_all() {
  for label in $LABELS; do
    launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
    # bootout은 비동기라, 완전히 내려갈 때까지 기다려야 다시 등록할 수 있다
    i=0
    while launchctl print "gui/$UID_NUM/$label" >/dev/null 2>&1 && [ $i -lt 50 ]; do
      sleep 0.2; i=$((i + 1))
    done
  done
}

if [ "$1" = "uninstall" ]; then
  unload_all
  for label in $LABELS; do rm -f "$AGENTS/$label.plist"; done
  echo "Orion 자동 시작을 제거했습니다."
  exit 0
fi

NODE="$(command -v node)"
[ -n "$NODE" ] || { echo "node를 찾을 수 없습니다."; exit 1; }
command -v whisper-server >/dev/null || { echo "whisper-server가 없습니다: brew install whisper-cpp"; exit 1; }

echo "▶ 프로덕션 빌드"
(cd "$ROOT" && "$NODE" node_modules/next/dist/bin/next build >/dev/null)

echo "▶ 배포: $DEPLOY"
unload_all
mkdir -p "$DEPLOY" "$AGENTS" "$LOGS"
rm -rf "$DEPLOY/web"
cp -R "$ROOT/.next/standalone" "$DEPLOY/web"
cp -R "$ROOT/.next/static" "$DEPLOY/web/.next/static"
[ -d "$ROOT/public" ] && cp -R "$ROOT/public" "$DEPLOY/web/public"
cp "$ROOT/scripts/whisper-server.sh" "$DEPLOY/whisper-server.sh"
cp "$ROOT/scripts/tts_server.py" "$DEPLOY/tts_server.py"

# .env.local → launchd 환경변수 (KEY=VALUE 줄만, 주석/빈 줄 제외)
ENV_XML=""
if [ -f "$ROOT/.env.local" ]; then
  ENV_XML="$(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$ROOT/.env.local" | while IFS='=' read -r key value; do
    printf '    <key>%s</key><string>%s</string>\n' "$key" "$value"
  done)"
fi
PATH_ENV="$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# write_agent <label> <program args...>
write_agent() {
  label="$1"; shift
  {
    cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
EOF
    for arg in "$@"; do echo "    <string>$arg</string>"; done
    cat <<EOF
  </array>
  <key>WorkingDirectory</key><string>$DEPLOY</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$PATH_ENV</string>
    <key>NODE_ENV</key><string>production</string>
    <key>HOSTNAME</key><string>0.0.0.0</string>
    <key>PORT</key><string>3000</string>
$ENV_XML
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOGS/${label#com.orion.}.log</string>
  <key>StandardErrorPath</key><string>$LOGS/${label#com.orion.}.log</string>
</dict>
</plist>
EOF
  } > "$AGENTS/$label.plist"
}

write_agent com.orion.web "$NODE" "$DEPLOY/web/server.js"
write_agent com.orion.whisper /bin/sh "$DEPLOY/whisper-server.sh"
write_agent com.orion.caffeinate /usr/bin/caffeinate -s

# TTS 준비: uv venv ~/.cache/orion/tts-venv --python 3.12 && uv pip install mlx-audio soundfile
#           목소리 샘플 ~/.cache/orion/voice/ref.wav + ref.txt
ACTIVE_LABELS="com.orion.web com.orion.whisper com.orion.caffeinate"
if [ -x "$TTS_PYTHON" ] && [ -f "$VOICE_DIR/ref.wav" ] && [ -f "$VOICE_DIR/ref.txt" ]; then
  write_agent com.orion.tts "$TTS_PYTHON" "$DEPLOY/tts_server.py"
  ACTIVE_LABELS="$ACTIVE_LABELS com.orion.tts"
else
  rm -f "$AGENTS/com.orion.tts.plist"
  echo "  (TTS 서버 건너뜀: venv 또는 목소리 샘플 없음 — 폰은 삼성 TTS로 말한다)"
fi

echo "▶ launchd 등록"
for label in $ACTIVE_LABELS; do
  launchctl bootstrap "gui/$UID_NUM" "$AGENTS/$label.plist"
done

echo "✓ 완료. 로그: $LOGS"
echo "  상태 확인: launchctl list | grep com.orion"
