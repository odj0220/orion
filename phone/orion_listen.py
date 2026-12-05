#!/data/data/com.termux/files/usr/bin/python
"""
Orion 상시 듣기 (웨이크워드) — 안드로이드폰 Termux용

마이크를 계속 듣다가 말소리가 나면 그 한 마디를 잘라 맥의 Orion으로 보낸다.
맥이 Whisper로 받아적어 "오리온"이라고만 불렀으면 깨어난다.
  1. "오리온"  → 띠링 (듣기 시작)
  2. "저녁 뭐 먹을까?"  → 띵 (듣기 끝) → 대답
"오리온, 저녁 뭐 먹을까?"처럼 이어서 말하면 무시한다 (오인식 방지).

필요: pkg install python pulseaudio sox termux-api
사용법: python orion_listen.py [--debug]
환경변수: ORION_URL (폰의 ~/orion/orion.env 에 ORION_URL=http://<맥 IP>:3000)
"""

import argparse
import array
import collections
import io
import json
import math
import os
import queue
import struct
import subprocess
import sys
import threading
import time
import urllib.request
import wave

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
TTS_ARGS = ["termux-tts-speak", "-l", "ko", "-r", "1.1"]
# mine: 맥의 본인 목소리 TTS(/api/tts), samsung: 폰 내장 삼성 TTS
TTS_MODE = os.environ.get("ORION_TTS", "mine")
# Orion이 말할 때의 음악 스트림 볼륨 (0~15). 음악이 안 나올 때 "소리 줄여줘/키워줘"로 바뀌고 파일에 남는다.
VOICE_VOLUME_FILE = os.path.expanduser("~/.orion_voice_volume")


def voice_volume():
    try:
        with open(VOICE_VOLUME_FILE) as f:
            return max(1, min(15, int(f.read().strip())))
    except (OSError, ValueError):
        return 12  # 소유자 요청 (2026-12-04)


def set_voice_volume(v):
    with open(VOICE_VOLUME_FILE, "w") as f:
        f.write(str(max(1, min(15, v))))

RATE = 16000
FRAME_MS = 30
FRAME_SAMPLES = RATE * FRAME_MS // 1000
FRAME_BYTES = FRAME_SAMPLES * 2

PREROLL_FRAMES = 10      # 말 시작 전 0.3초도 같이 보낸다 (첫 음절 잘림 방지)
START_FRAMES = 3         # 0.09초 이상 소리가 이어지면 말 시작
WAKE_END_FRAMES = 23     # 호출어: 0.7초 조용해야 말 끝 ("오리온" 뒤 공백 — 1초는 길어서 0.7초로, 소유자 요청)
WAKE_QUIET_BEFORE = 23   # 호출어: 말 시작 전에도 0.7초 이상 조용했어야 한다 (긴 대화 중간에 깨지 않게)
# 주변이 시끄러울 때(대화·TV): 지금 주변 소리보다 확실히 크게 부른 짧은 소리 한 덩어리를 호출어 후보로 본다
AMBIENT_FRAMES = 100     # 최근 3초 소리 크기의 평균 = "지금 주변 소리"
LOUD_RATIO = 1.6         # 주변보다 1.6배(+4dB) 이상 크면 "크게 부른 소리" (2배는 너무 커야 했음 — 소유자)
BURST_MIN_FRAMES = 10    # 0.3초 이상
BURST_MAX_FRAMES = 50    # 1.5초 이하 (더 길면 그냥 큰 소리로 떠드는 것)
BURST_END_FRAMES = 8     # 0.24초 동안 주변 수준으로 돌아오면 끝
WAKE_MAX_FRAMES = 60     # 호출어: 1.8초보다 길게 말했으면 "오리온" 한 마디가 아니므로 맥에 보내지도 않는다
CMD_END_FRAMES = 23      # 명령: 0.7초 조용하면 말 끝 (문장 중간 쉼은 허용)
MIN_SPEECH_FRAMES = 8    # 실제 소리가 0.24초보다 짧으면 잡음으로 보고 버림 (앞 여유분 제외)
MAX_SPEECH_FRAMES = 400  # 12초에서 강제로 자름
NOISE_DOWN = 0.1         # 배경 소음 추정: 더 조용해지면 빠르게 따라 내려가고
NOISE_UP = 0.005         # 시끄러워지면 천천히 (약 6초) 따라 올라간다 — 잠깐 난 소리로 문턱이 뛰지 않게
MIN_THRESHOLD = 90       # 절대 최소 문턱 (int16 RMS). 150이면 방 건너편에서 부른 "오리온"이 문턱을 못 넘었다 (조용한 방 배경 30~55)
FOLLOWUP_SECONDS = 6     # 띠링 이후 명령을 기다리는 시간
SOUND_DIR = os.path.expanduser("~/.orion_sounds")

DEBUG = False


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, flush=True)


def run_quiet(args, **kw):
    return subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)


def say(text):
    """짧은 안내 한 마디를 말하고 끝날 때까지 기다린다."""
    speaker = start_tts()
    speaker.say(text)
    speaker.finish()


class SamsungSpeaker:
    """폰 내장 삼성 TTS. stdin으로 한 줄씩 넣으면 바로 읽는다."""

    def __init__(self):
        self.proc = subprocess.Popen(TTS_ARGS, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL, text=True)

    def say(self, text):
        self.proc.stdin.write(text + "\n")
        self.proc.stdin.flush()

    def finish(self):
        self.proc.stdin.close()
        self.proc.wait()


class MyVoiceSpeaker:
    """
    맥의 본인 목소리 TTS. 문장마다 /api/tts 에서 PCM을 스트리밍으로 받아 바로 재생한다.
      fetcher 스레드: 문장 큐 → /api/tts → 오디오 청크 큐 (앞 문장 재생 중에 다음 문장을 미리 받는다)
      writer 스레드:  오디오 청크 큐 → play(stdin)
    맥 TTS가 실패하면 그 문장은 삼성 TTS로 대신 읽는다.
    """

    RATE = 24000

    def __init__(self):
        self.sentences = queue.Queue()
        self.chunks = queue.Queue()
        self.play = subprocess.Popen(
            ["play", "-q", "-t", "raw", "-r", str(self.RATE), "-e", "signed-integer", "-b", "16", "-c", "1", "-"],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        self.fetcher = threading.Thread(target=self._fetch, daemon=True)
        self.writer = threading.Thread(target=self._write, daemon=True)
        self.fetcher.start()
        self.writer.start()

    def say(self, text):
        self.sentences.put(text)

    def finish(self):
        self.sentences.put(None)
        self.fetcher.join()
        self.writer.join()
        try:
            self.play.stdin.close()
        except OSError:
            pass
        self.play.wait()

    def _fetch(self):
        while (text := self.sentences.get()) is not None:
            req = urllib.request.Request(
                f"{ORION_URL}/api/tts", data=json.dumps({"text": text}).encode(), method="POST",
                headers={"Content-Type": "application/json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=30) as res:
                    leftover = b""
                    while chunk := res.read(4800):
                        chunk = leftover + chunk
                        cut = len(chunk) - len(chunk) % 2  # 16비트 샘플 경계 맞추기
                        leftover = chunk[cut:]
                        self.chunks.put(chunk[:cut])
            except OSError as e:
                log(f"⚠️  본인 목소리 TTS 실패, 삼성 TTS로 대신: {e}")
                self.chunks.put(("fallback", text))
        self.chunks.put(None)

    wait_volume = None  # start_tts가 넣어 준다: 볼륨이 올라갈 때까지 기다리는 함수

    def _write(self):
        first = True
        while (item := self.chunks.get()) is not None:
            if first and self.wait_volume:
                self.wait_volume()
            first = False
            if isinstance(item, tuple):
                run_quiet(TTS_ARGS + [item[1]])
                continue
            try:
                self.play.stdin.write(item)
            except OSError:
                pass


def ensure_sounds():
    """sox로 알림음을 만든다: 띠링(듣기 시작, 올라가는 두 음), 띵(듣기 끝, 내려가는 음)."""
    os.makedirs(SOUND_DIR, exist_ok=True)
    sounds = {
        "start": ["synth", "0.09", "sine", "1319", ":", "synth", "0.22", "sine", "1760",
                  "fade", "0", "0.22", "0.15"],
        "end": ["synth", "0.16", "sine", "1175", "fade", "0", "0.16", "0.12"],
        # 알림: 띠링 띠링 띠링 (올라가는 세 음 두 번)
        "alert": ["synth", "0.12", "sine", "1047", ":", "synth", "0.12", "sine", "1319", ":",
                  "synth", "0.25", "sine", "1568", "fade", "0", "0.25", "0.18", "pad", "0", "0.15",
                  "repeat", "1"],
    }
    for name, effect in sounds.items():
        path = os.path.join(SOUND_DIR, f"{name}.wav")
        if not os.path.exists(path):
            run_quiet(["sox", "-n", "-r", "44100", "-c", "1", path] + effect + ["vol", "0.6"])


def chime(name, wait=True):
    args = ["play", "-q", os.path.join(SOUND_DIR, f"{name}.wav")]
    if wait:
        run_quiet(args)
    else:
        subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class VoiceVolume:
    """Orion이 말하는 동안만 음악 볼륨(=TTS가 나가는 스트림)을 voice_volume()으로, 끝나면 원래대로.
    termux-volume은 1초 가까이 걸리므로 백그라운드에서 바꾼다 (맥이 대답을 만드는 동안 끝난다)."""

    def __init__(self):
        self.saved = None
        self.thread = threading.Thread(target=self._raise, daemon=True)
        self.thread.start()

    def _raise(self):
        try:
            vols = json.loads(subprocess.run(["termux-volume"], capture_output=True, text=True, timeout=10).stdout)
            music = next(v for v in vols if v["stream"] == "music")
            target = min(voice_volume(), music["max_volume"])
            if music["volume"] != target:
                self.saved = music["volume"]
                run_quiet(["termux-volume", "music", str(target)])
        except (OSError, ValueError, StopIteration, subprocess.TimeoutExpired):
            pass

    def restore(self):
        self.thread.join(timeout=10)
        if self.saved is not None:
            run_quiet(["termux-volume", "music", str(self.saved)])


def start_tts():
    """대답이 오기 전에 미리 켜 둔다 (삼성 TTS는 켜지는 데 1초 넘게 걸림).
    say(문장)으로 넣고, finish()는 다 읽을 때까지 기다린다. 말하는 동안만 볼륨 최대."""
    speaker = MyVoiceSpeaker() if TTS_MODE == "mine" else SamsungSpeaker()
    volume = VoiceVolume()
    speaker.wait_volume = lambda: volume.thread.join(timeout=1.5)
    finish = speaker.finish

    def finish_and_restore():
        finish()
        volume.restore()

    speaker.finish = finish_and_restore
    return speaker


def keep_wifi_awake():
    """폰 와이파이 절전 때문에 맥에 묻는 시간이 0.6초 ↔ 1.9초로 들쭉날쭉하다.
    0.2초마다 작은 UDP 패킷을 맥에 보내 무선을 깨어 있게 한다 (충전 중이라 배터리 걱정 없음)."""
    import socket
    from urllib.parse import urlparse
    host = urlparse(ORION_URL).hostname
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)

    def loop():
        while True:
            try:
                sock.sendto(b"\0", (host, 9))  # discard 포트: 맥은 아무것도 하지 않는다
            except OSError:
                pass
            time.sleep(0.2)

    threading.Thread(target=loop, daemon=True).start()


def ensure_pulseaudio():
    if run_quiet(["pulseaudio", "--check"]).returncode != 0:
        run_quiet(["pulseaudio", "--start", "--load=module-sles-source", "--exit-idle-time=-1"])
        time.sleep(1.5)


def rms(frame_bytes):
    samples = array.array("h", frame_bytes)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) if samples else 0.0


class Mic:
    """parec로 16kHz mono PCM을 계속 읽는다. 말하는 동안(TTS)엔 stop()으로 끈다.
    읽기 스레드가 프레임을 큐에 쌓아 두므로, 맥에 호출어를 묻는 동안(~1초)에도 소리를 놓치지 않는다
    (그 사이에 "오리온"을 불러도 다음 차례에 잡힌다)."""

    def __init__(self):
        self.proc = None
        self.frames = queue.Queue(maxsize=1000)  # 30초

    def start(self):
        if self.proc is None:
            self.clear()
            self.proc = subprocess.Popen(
                ["parec", "-d", "OpenSL_ES_source", f"--rate={RATE}", "--channels=1", "--format=s16le",
                 "--latency-msec=30"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            )
            threading.Thread(target=self._reader, args=(self.proc,), daemon=True).start()

    def _reader(self, proc):
        while True:
            data = proc.stdout.read(FRAME_BYTES)
            if len(data) < FRAME_BYTES:
                self.frames.put(None)
                return
            try:
                self.frames.put_nowait(data)
            except queue.Full:  # 오래 안 읽었으면 오래된 소리부터 버린다
                try:
                    self.frames.get_nowait()
                except queue.Empty:
                    pass
                self.frames.put_nowait(data)

    def clear(self):
        """쌓인 소리를 버린다 (띠링 소리나 이미 처리한 말이 다시 읽히지 않게). 버린 소리 중 가장 큰 크기를 돌려준다."""
        peak = 0.0
        while True:
            try:
                data = self.frames.get_nowait()
            except queue.Empty:
                return peak
            if data:
                peak = max(peak, rms(data))

    def stop(self):
        if self.proc is not None:
            self.proc.kill()
            self.proc.wait()
            self.proc = None
        self.clear()

    def read_frame(self):
        data = self.frames.get(timeout=5)
        if data is None:
            raise RuntimeError("마이크 입력이 끊겼어요")
        return data


# 직전 말이 끝난 뒤 이어진 조용한 프레임 수 (다음 말 "앞의 공백"을 셀 때 이어 쓴다)
QUIET = {"frames": 0}
# 조용했다가 말이 시작될 때는 "시끄러운 상태"로 보지 않도록, 기준이 될 만큼 쌓인 뒤에만 쓴다
AMBIENT = collections.deque(maxlen=AMBIENT_FRAMES)
AMBIENT_DELAY = collections.deque(maxlen=10)  # 0.3초 늦게 넣는다 (방금 시작한 큰 소리가 기준을 끌어올리지 않게)


def track_ambient(level):
    if len(AMBIENT_DELAY) == AMBIENT_DELAY.maxlen:
        AMBIENT.append(AMBIENT_DELAY[0])
    AMBIENT_DELAY.append(level)


def capture_utterance(mic, noise, end_frames, timeout=None, wake=False):
    """
    말 한 마디를 잡아 PCM 바이트로 반환한다. timeout(초) 안에 말이 없으면 None.
    noise: [현재 소음 수준] (리스트로 넘겨 갱신값을 유지)
    wake: 호출어용 — 앞뒤로 0.7초 이상 조용하고 짧은 말만 돌려준다 (나머지는 끝까지 듣고 버린다)
    """
    preroll = collections.deque(maxlen=PREROLL_FRAMES)
    speech = []
    loud_run = 0
    silent_run = 0
    quiet_run = QUIET["frames"]
    quiet_before = 0
    lead = 0
    burst, burst_pre, burst_run, burst_quiet, burst_ref = None, collections.deque(maxlen=PREROLL_FRAMES), 0, 0, 0.0
    burst_lead = 0
    soft_run, soft_peak = 0, 0.0  # 진단: 문턱 절반 이상이지만 문턱은 못 넘은 소리 (작게 부른 호출을 놓쳤는지 보려고)
    burst_block = False  # 조용할 때 시작된 말이 이어지는 중 (그 말 자체가 주변 수준을 끌어올린 것이므로 크게 부른 소리가 아니다)
    started = time.time()

    while True:
        frame = mic.read_frame()
        level = rms(frame)
        threshold = max(MIN_THRESHOLD, noise[0] * 3.0)

        if wake:
            # 시끄러울 때의 호출: 지금 주변 소리보다 크게 튀어나온 짧은 소리만 떼어 낸다
            ambient = sum(AMBIENT) / len(AMBIENT) if len(AMBIENT) >= AMBIENT_FRAMES // 2 else 0.0
            if burst is None:
                burst_pre.append(frame)
                busy = ambient > threshold  # 조용할 땐 앞뒤 0.7초 공백 규칙만 쓴다
                if not busy and level > threshold:
                    burst_block = True
                elif level < max(threshold, ambient * LOUD_RATIO):
                    burst_block = False
                if busy and level > ambient * LOUD_RATIO and not burst_block:
                    burst_run += 1
                    if burst_run >= START_FRAMES:
                        burst, burst_ref, burst_quiet = list(burst_pre), ambient, 0
                        burst_lead = len(burst) - burst_run  # 앞 여유분은 길이에 넣지 않는다
                else:
                    burst_run = 0
            else:
                burst.append(frame)
                burst_quiet = burst_quiet + 1 if level < burst_ref * LOUD_RATIO else 0
                if burst_quiet >= BURST_END_FRAMES:
                    loud = len(burst) - burst_quiet - burst_lead
                    if BURST_MIN_FRAMES <= loud <= BURST_MAX_FRAMES:
                        log(f"🔊 크게 부른 소리 ({loud * FRAME_MS}ms, 주변 {burst_ref:.0f})")
                        QUIET["frames"] = 0
                        return b"".join(burst[: len(burst) - burst_quiet + 3])
                    burst, burst_run = None, 0
                elif len(burst) - burst_lead > BURST_MAX_FRAMES + BURST_END_FRAMES:
                    burst, burst_run = None, 0  # 계속 크게 떠드는 중: 그 소리가 새 기준이 되도록 버린다
            track_ambient(level)

        if not speech:
            if timeout and time.time() - started > timeout:
                QUIET["frames"] = quiet_run
                return None
            preroll.append(frame)
            if level > threshold:
                loud_run += 1
                if loud_run >= START_FRAMES:
                    speech = list(preroll)
                    lead = len(speech) - loud_run  # 앞 여유분(말 시작 전 소리)은 말 길이에 넣지 않는다
                    silent_run = 0
                    quiet_before = quiet_run
                    if DEBUG:
                        log(f"말 시작 (level={level:.0f}, threshold={threshold:.0f})")
            else:
                if wake:
                    if level > threshold * 0.5:
                        soft_run, soft_peak = soft_run + 1, max(soft_peak, level)
                    else:
                        if soft_run >= MIN_SPEECH_FRAMES:  # 0.24초 이상 이어진 작은 소리
                            log(f"·  작은 소리 놓침 (최대 {soft_peak:.0f}, 문턱 {threshold:.0f}, {soft_run * FRAME_MS / 1000:.1f}초)")
                        soft_run, soft_peak = 0, 0.0
                # 0.09초보다 짧은 딸깍·바스락 소리는 말이 아니므로 앞 공백을 끊지 않는다
                # (예전엔 한 프레임만 튀어도 0.7초를 처음부터 다시 세서, 또렷이 불러도 버려졌다)
                quiet_run += loud_run
                loud_run = 0
                quiet_run += 1
                # 조용할 때만 배경 소음을 따라간다: 내려갈 땐 빠르게, 올라갈 땐 아주 천천히 (약 6초).
                # 예전엔 양쪽 다 2%씩이라 말끝 여운·작은 "아"·띠링 꼬리가 배경으로 섞여 문턱이 두 배(204)까지 올라
                # 평소 목소리로 부른 "오리온"을 놓쳤다 (2026-12-05)
                noise[0] += (level - noise[0]) * (NOISE_DOWN if level < noise[0] else NOISE_UP)
        else:
            speech.append(frame)
            silent_run = silent_run + 1 if level < threshold else 0
            if silent_run >= end_frames or len(speech) >= MAX_SPEECH_FRAMES:
                voiced = len(speech) - silent_run - lead
                if voiced < MIN_SPEECH_FRAMES:
                    if DEBUG:
                        log(f"너무 짧아서 버림 ({voiced * FRAME_MS}ms)")
                    speech, preroll, loud_run = [], collections.deque(maxlen=PREROLL_FRAMES), 0
                    quiet_run = silent_run
                    continue
                QUIET["frames"] = silent_run
                if wake and (quiet_before < WAKE_QUIET_BEFORE or voiced > WAKE_MAX_FRAMES or silent_run < end_frames):
                    if DEBUG or voiced <= WAKE_MAX_FRAMES:
                        log(f"·  짧은 말 버림: 앞 공백 {quiet_before * FRAME_MS / 1000:.1f}초, "
                            f"길이 {voiced * FRAME_MS / 1000:.1f}초 (기준: 앞뒤 {WAKE_QUIET_BEFORE * FRAME_MS / 1000:.1f}초)")
                    speech, preroll, loud_run = [], collections.deque(maxlen=PREROLL_FRAMES), 0
                    quiet_run = silent_run
                    continue
                if wake:
                    peak = max(rms(f) for f in speech)
                    log(f"·  호출 후보 보냄 (최대 소리 {peak:.0f}, 문턱 {threshold:.0f})")
                return b"".join(speech[: len(speech) - silent_run + 5])


def to_wav(pcm):
    """소리가 작게 들어오므로 최대 음량을 맞춘 뒤 WAV로 만든다."""
    samples = array.array("h", pcm)
    peak = max((abs(s) for s in samples), default=0)
    if peak > 0:
        gain = min(20.0, 0.7 * 32767 / peak)
        samples = array.array("h", (max(-32768, min(32767, int(s * gain))) for s in samples))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(samples.tobytes())
    return buf.getvalue()


def send(pcm, wake, tts=None, music=False):
    """맥으로 보내고 이벤트를 처리한다. 반환: 'wake' | 'answered' | 'ignored' | 'empty' | 'error'
    tts: 미리 켜 둔 TTS 프로세스 — 닫는 건 호출한 쪽 책임 (없으면 여기서 켜고 닫는다)"""
    url = f"{ORION_URL}/api/voice" + ("?wake=1" if wake else "") + ("&music=1" if music else "")
    req = urllib.request.Request(url, data=to_wav(pcm), method="POST",
                                 headers={"Content-Type": "audio/wav"})
    t0 = time.time()
    result = "empty"
    transcript = ""
    own_tts = None
    send.music = None
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            for raw in res:
                line = raw.decode("utf-8").strip()
                if not line:
                    continue
                event = json.loads(line)
                kind = event.get("type")
                if kind == "transcript":
                    if DEBUG or not wake:
                        log(f"🗣  {event['text']}  ({time.time() - t0:.1f}s)")
                    transcript = event["text"]
                elif kind == "ignored":
                    if DEBUG:
                        log(f"   (호출 아님, 무시: {transcript})")
                    elif wake:
                        log("·  맥: 호출어 아님")  # 받아적은 내용은 남기지 않는다
                    result = "ignored"
                elif kind == "wake":
                    log("✨ 호출됨")
                    result = "wake"
                elif kind == "sentence":
                    if result != "answered":
                        log(f"🤖 ({time.time() - t0:.1f}s)")
                    if tts is None:
                        tts = own_tts = start_tts()
                    print(f"     {event['text']}", flush=True)
                    tts.say(event["text"])
                    result = "answered"
                elif kind == "music":
                    send.music = event  # 대답을 다 말한 뒤 실행한다
                elif kind == "error":
                    log(f"⚠️  {event.get('message')}")
                    say("오류가 발생했어요.")
                    result = "error"
    except OSError as e:
        log(f"⚠️  서버 연결 실패: {e}")
        result = "error"
    finally:
        if own_tts is not None:
            own_tts.finish()
    return result


# ── 음악 (유튜브 뮤직 앱) ─────────────────────────────────────────────
# 폰이 자기 자신에게 무선 ADB(127.0.0.1:5555)로 붙어 화면 터치·미디어 버튼을 쓴다.
# 재부팅하면 꺼진다 → 맥에 USB를 한 번 꽂고 scripts/phone-adb-wifi.sh 실행.
YTMUSIC = "com.google.android.apps.youtube.music"
SELF_ADB = "127.0.0.1:5555"


def adb_shell(*args, timeout=10):
    """폰 자신의 adb shell 권한으로 실행. 연결이 없으면 한 번 연결을 시도한다. 실패하면 None."""
    for attempt in range(2):
        try:
            r = subprocess.run(["adb", "-s", SELF_ADB, "shell", *args], capture_output=True, text=True,
                               timeout=timeout)
        except (OSError, subprocess.TimeoutExpired):
            return None
        if r.returncode == 0:
            return r.stdout
        if attempt == 0:
            run_quiet(["adb", "connect", SELF_ADB])
    return None


def music_playing():
    out = adb_shell("dumpsys", "media_session")
    if not out or YTMUSIC not in out:
        return False
    section = out[out.index(YTMUSIC):][:3000]
    return "state=PlaybackState {state=3" in section


def find_play_button():
    """화면을 캡처해 검색 결과 맨 위의 흰색 버튼('재생'/'셔플') 안쪽 좌표를 찾는다."""
    try:
        data = subprocess.run(["adb", "-s", SELF_ADB, "exec-out", "screencap"], capture_output=True,
                              timeout=10).stdout
        w, h, _fmt = struct.unpack_from("<III", data, 0)
    except (OSError, subprocess.TimeoutExpired, struct.error):
        return None
    px = memoryview(data)[12:]
    if len(px) < w * h * 4:
        return None
    rows = []
    for y in range(250, int(h * 0.8), 3):
        base = y * w * 4
        count, first, last = 0, None, None
        for x in range(0, w, 3):
            i = base + x * 4
            if px[i] > 225 and px[i + 1] > 225 and px[i + 2] > 225:
                count += 3
                first = x if first is None else first
                last = x
        if count >= w * 0.22 and last - first >= w * 0.3:
            rows.append((y, first))
        elif rows and y - rows[-1][0] > 9:
            if len(rows) >= 8:
                break
            rows = []  # 얇은 흰 줄(글자 등)은 버린다
    if len(rows) < 8:
        return None
    return min(r[1] for r in rows) + int(w * 0.14), (rows[0][0] + rows[-1][0]) // 2


def music_play(query):
    """검색해서 맨 위 결과를 재생한다. 반환: True(재생됨) / False(검색 화면만 열림)"""
    if not query:  # "음악 틀어줘" → 하던 것 이어서 / 앱이 알아서
        if adb_shell("media", "dispatch", "play") is not None:
            return True
    adb_shell("input", "keyevent", "KEYCODE_WAKEUP")
    run_quiet(["am", "start", "-a", "android.media.action.MEDIA_PLAY_FROM_SEARCH", "-p", YTMUSIC,
               "--es", "query", query, "--es", "android.intent.extra.focus", "vnd.android.cursor.item/*"])
    if adb_shell("true") is None:
        log("⚠️  무선 ADB 없음 — 검색 화면만 열었어요")
        return False
    for _ in range(8):  # 검색 결과가 뜰 때까지 (최대 약 8초)
        time.sleep(1)
        xy = find_play_button()
        if xy:
            adb_shell("input", "tap", str(xy[0]), str(xy[1]))
            for _ in range(5):
                time.sleep(1)
                if music_playing():
                    return True
            return False
    return False


def music_command(action, query=None, music_was_playing=None):
    """music_was_playing: 오리온을 부르기 전에 음악이 나오고 있었는지 (호출 중엔 잠깐 멈추므로)"""
    log(f"🎵 {action}" + (f": {query}" if query else ""))
    if action == "play":
        if not music_play(query or ""):
            say("검색 화면을 열어뒀어요. 재생 버튼을 눌러 주세요.")
        return
    if action in ("volume_up", "volume_down"):
        playing = music_playing() if music_was_playing is None else music_was_playing
        if not playing:  # 음악이 안 나올 땐 Orion 목소리 볼륨
            v = voice_volume() + (1 if action == "volume_up" else -1)
            set_voice_volume(v)
            log(f"🔊 Orion 목소리 볼륨 {voice_volume()}")
            return
        try:
            vols = json.loads(subprocess.run(["termux-volume"], capture_output=True, text=True, timeout=10).stdout)
            music = next(v for v in vols if v["stream"] == "music")
            step = 2 if action == "volume_up" else -2
            run_quiet(["termux-volume", "music", str(max(0, min(music["max_volume"], music["volume"] + step)))])
        except (OSError, ValueError, StopIteration, subprocess.TimeoutExpired) as e:
            log(f"⚠️  볼륨 조절 실패: {e}")
        return
    key = {"pause": "pause", "resume": "play", "next": "next", "previous": "previous"}[action]
    if adb_shell("media", "dispatch", key) is None:
        say("지금은 음악을 조작할 수 없어요. 무선 디버깅 연결을 확인해 주세요.")


MUSIC_WINDOW_FRAMES = 100  # 3초
MUSIC_STEP_FRAMES = 50     # 1.5초마다


def listen_during_music(mic, seconds):
    """음악이 나오는 중엔 조용한 틈이 없어 말 단위로 자를 수 없다.
    최근 3초를 1.5초마다 맥에 보내 '오리온'이 있는지 본다 (구간이 겹쳐서 경계에 걸려도 잡힌다).
    맥에 묻는 동안(~0.7초)에도 마이크는 계속 켜 두고 파이프에 쌓인 소리를 다음에 읽는다.
    호출되면 True, seconds 동안 없으면 False."""
    window = collections.deque(maxlen=MUSIC_WINDOW_FRAMES)
    started = time.time()
    while time.time() - started < seconds:
        for _ in range(MUSIC_STEP_FRAMES if len(window) == MUSIC_WINDOW_FRAMES else MUSIC_WINDOW_FRAMES):
            window.append(mic.read_frame())
        if send(b"".join(window), wake=True, music=True) == "wake":
            return True
    return False


class MusicPause:
    """오리온을 부르거나 알림이 울리는 동안 음악을 잠깐 멈췄다가, 끝나면 다시 튼다."""

    def __enter__(self):
        self.was_playing = music_playing()
        if self.was_playing:
            adb_shell("media", "dispatch", "pause")
            time.sleep(0.7)  # 앱의 페이드아웃 + 스피커 지연이 끝난 뒤에 듣기 시작
        self.keep_paused = False
        return self

    def __exit__(self, *exc):
        if self.was_playing and not self.keep_paused:
            adb_shell("media", "dispatch", "play")


REMINDER_CHECK_SECONDS = 20
_reminder_error = False


def check_reminders(mic):
    """맥에 시간이 된 알림이 있으면 알림음 + 목소리로 말하고, 말한 알림은 완료 처리한다."""
    global _reminder_error
    try:
        with urllib.request.urlopen(f"{ORION_URL}/api/reminders/due", timeout=5) as res:
            due = json.load(res).get("due", [])
        if _reminder_error:
            log("✅ 알림 확인 다시 연결됨")
        _reminder_error = False
    except (OSError, ValueError) as e:
        if not _reminder_error:  # 맥이 꺼져 있을 때 20초마다 로그가 쌓이지 않게 한 번만
            log(f"⚠️  알림 확인 실패: {e}")
        _reminder_error = True
        return
    if not due:
        return

    mic.stop()
    with MusicPause():
        chime("alert")
        speaker = start_tts()
        for item in due:
            log(f"⏰ 알림: {item['title']}")
            speaker.say(item["speech"])
        speaker.finish()
    for item in due:
        try:
            req = urllib.request.Request(f"{ORION_URL}/api/reminders/{item['id']}/ack", data=b"", method="POST")
            urllib.request.urlopen(req, timeout=5).close()
        except OSError as e:
            log(f"⚠️  알림 완료 처리 실패 ({item['id']}): {e}")
    time.sleep(0.3)


def main():
    global DEBUG
    parser = argparse.ArgumentParser(description="Orion 상시 듣기")
    parser.add_argument("--debug", action="store_true", help="음량/무시된 말까지 출력")
    DEBUG = parser.parse_args().debug

    ensure_pulseaudio()
    ensure_sounds()
    keep_wifi_awake()
    mic = Mic()
    noise = [300.0]
    log(f"👂 듣는 중... '오리온'이라고 불러주세요  (서버: {ORION_URL})")

    last_check = 0.0
    music_on = False
    while True:
        if time.time() - last_check >= REMINDER_CHECK_SECONDS:
            check_reminders(mic)
            last_check = time.time()

            music_on = music_playing()

        mic.start()
        if music_on:
            # 음악 중: 3초 구간을 계속 맥에 물어본다
            if not listen_during_music(mic, REMINDER_CHECK_SECONDS):
                continue
            mic.stop()
        else:
            # 말이 없으면 20초마다 빠져나와 알림을 확인한다 (말하는 도중에는 끊지 않음)
            pcm = capture_utterance(mic, noise, WAKE_END_FRAMES, timeout=REMINDER_CHECK_SECONDS, wake=True)
            if pcm is None:
                continue
            # 호출어인지 묻는 동안에도 마이크는 켜 둔다 (그 사이 소리는 큐에 쌓였다가 다음에 읽힌다)
            if send(pcm, wake=True) != "wake":
                continue
            dropped = mic.clear()
            if dropped > max(MIN_THRESHOLD, noise[0] * 3.0):
                # 맥이 확인하는 1~2초 사이에 한 번 더 부른 경우 (진단, 크기만)
                log(f"·  호출 확인 중에 들어온 소리 버림 (최대 {dropped:.0f})")

        QUIET["frames"] = 0
        with MusicPause() as paused:
            chime("start")
            mic.start()
            time.sleep(0.2)  # 블루투스 스피커 지연만큼 띠링 꼬리를 기다렸다가
            mic.clear()  # 띠링 소리가 명령으로 들어가지 않게
            follow = capture_utterance(mic, noise, CMD_END_FRAMES, timeout=FOLLOWUP_SECONDS)
            mic.stop()
            chime("end", wait=False)
            if follow is None:
                log("   (명령 없음)")
                continue
            tts = start_tts()  # 맥이 받아적고 답을 만드는 동안 TTS를 미리 켠다
            if send(follow, wake=False, tts=tts) == "empty":
                tts.say("잘 못 들었어요.")
            tts.finish()
            music = send.music
            if music:
                paused.keep_paused = True  # 음악 명령이 직접 상태를 정한다
                if music["action"] == "volume_up" or music["action"] == "volume_down":
                    paused.keep_paused = False
                music_command(music["action"], music.get("query"), music_was_playing=paused.was_playing)
        music_on = music_playing()
        time.sleep(0.3)  # 스피커 잔향이 마이크에 들어가지 않게 잠깐 쉰다


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n종료")
