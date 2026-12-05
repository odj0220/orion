#!/data/data/com.termux/files/usr/bin/python
"""
Orion 음성 단말 (안드로이드폰 Termux용)

녹음 → 맥의 Orion(/api/voice)으로 전송 → 답변을 문장 단위로 받아 삼성 TTS로 읽는다.
필요: Termux + Termux:API 앱, `pkg install python termux-api`

사용법:
  python orion_voice.py               # Enter 누르면 녹음 시작, 다시 Enter 누르면 전송 (반복)
  python orion_voice.py --once -s 6   # 6초 녹음 후 한 번만 대화 (테스트용)

환경변수:
  ORION_URL  맥의 Orion 주소 (폰의 ~/orion/orion.env 에 ORION_URL=http://<맥 IP>:3000)
"""

import argparse
import json
import os
import select
import subprocess
import sys
import time
import urllib.request

def _load_env_file():
    """~/orion/orion.env (KEY=VALUE) — 맥 주소처럼 집마다 다른 값은 코드가 아니라 여기에 둔다."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "orion.env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            key, sep, value = line.strip().partition("=")
            if sep and not key.startswith("#"):
                os.environ.setdefault(key.strip(), value.strip())


_load_env_file()
ORION_URL = os.environ.get("ORION_URL", "").rstrip("/")
if not ORION_URL:
    sys.exit("ORION_URL이 없습니다. ~/orion/orion.env 에 ORION_URL=http://<맥 IP>:3000 을 넣어주세요.")
REC_FILE = os.path.expanduser("~/.orion_rec.m4a")
TTS_ARGS = ["termux-tts-speak", "-l", "ko", "-r", "1.1"]


def run_quiet(args):
    # Termux:API 명령은 무해한 경고를 stderr로 출력하므로 숨긴다
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)


def say(text):
    run_quiet(TTS_ARGS + [text])


def is_recording():
    out = run_quiet(["termux-microphone-record", "-i"]).stdout
    try:
        return json.loads(out).get("isRecording", False)
    except json.JSONDecodeError:
        return False


def record(max_seconds, wait_enter):
    """녹음 후 파일 경로를 반환. wait_enter=True면 Enter로 일찍 멈출 수 있다."""
    if os.path.exists(REC_FILE):
        os.remove(REC_FILE)
    run_quiet(["termux-microphone-record", "-q"])  # 혹시 남은 녹음 정리
    run_quiet([
        "termux-microphone-record", "-f", REC_FILE,
        "-e", "aac", "-r", "16000", "-b", "64", "-c", "1", "-l", str(max_seconds),
    ])
    started = time.time()
    print(f"🎙  녹음 중... (최대 {max_seconds}초{', Enter로 끝내기' if wait_enter else ''})")

    while time.time() - started < max_seconds + 0.5:
        if wait_enter and select.select([sys.stdin], [], [], 0.2)[0]:
            sys.stdin.readline()
            run_quiet(["termux-microphone-record", "-q"])
            break
        if not wait_enter:
            time.sleep(0.2)

    # 파일이 다 써질 때까지 잠깐 기다린다
    for _ in range(20):
        if not is_recording():
            break
        time.sleep(0.2)
    time.sleep(0.3)
    return REC_FILE


def converse(path):
    with open(path, "rb") as f:
        audio = f.read()
    if len(audio) < 1000:
        print("녹음이 너무 짧아요.")
        return

    req = urllib.request.Request(
        f"{ORION_URL}/api/voice", data=audio, method="POST",
        headers={"Content-Type": "audio/mp4"},
    )
    t0 = time.time()
    tts = None
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            for raw in res:
                line = raw.decode("utf-8").strip()
                if not line:
                    continue
                event = json.loads(line)
                kind = event.get("type")

                if kind == "transcript":
                    print(f"🗣  나: {event['text']}  ({time.time() - t0:.1f}s)")
                elif kind == "sentence":
                    if tts is None:
                        print(f"🤖 Orion  ({time.time() - t0:.1f}s 첫 문장)")
                        # stdin으로 한 줄씩 넣으면 줄마다 바로 읽어준다
                        tts = subprocess.Popen(TTS_ARGS, stdin=subprocess.PIPE,
                                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, text=True)
                    print(f"   {event['text']}")
                    tts.stdin.write(event["text"] + "\n")
                    tts.stdin.flush()
                elif kind == "empty":
                    print("(아무 말도 못 알아들었어요)")
                    say("잘 못 들었어요.")
                elif kind == "error":
                    print(f"⚠️  {event.get('message')}")
                    say("오류가 발생했어요.")
    except OSError as e:
        print(f"⚠️  Orion 서버에 연결하지 못했어요: {e}")
        say("서버에 연결하지 못했어요.")
    finally:
        if tts is not None:
            tts.stdin.close()
            tts.wait()


def main():
    parser = argparse.ArgumentParser(description="Orion 음성 단말")
    parser.add_argument("--once", action="store_true", help="한 번만 대화하고 종료")
    parser.add_argument("-s", "--seconds", type=int, default=15, help="최대 녹음 시간(초)")
    parser.add_argument("--no-cue", action="store_true", help="녹음 전 '네?' 안내 생략")
    args = parser.parse_args()

    print(f"Orion 음성 단말 — 서버: {ORION_URL}")
    while True:
        if not args.once:
            input("\n⏎ Enter를 누르고 말하세요 (종료: Ctrl+C) ")
        if not args.no_cue:
            say("네?")
        path = record(args.seconds, wait_enter=not args.once)
        converse(path)
        if args.once:
            break


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        run_quiet(["termux-microphone-record", "-q"])
        print("\n종료")
