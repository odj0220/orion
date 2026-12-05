"""
폰 상시 듣기(orion_listen.py) 테스트 — 맥에서도 돈다 (Termux·마이크 없이 가짜 소리로).
실행: python3 -m unittest discover -s phone   (또는 npm test)
"""
import io
import os
import random
import struct
import sys
import tempfile
import unittest
import wave

os.environ.setdefault("ORION_URL", "http://test.invalid:3000")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import orion_listen as o  # noqa: E402

o.log = lambda *a, **k: None  # 테스트 중엔 로그 출력 안 함


class FakeMic:
    """(크기, 초) 목록대로 가우스 잡음 프레임을 내보내는 가짜 마이크. 다 쓰면 EOFError."""

    def __init__(self, spec, seed=1):
        rnd = random.Random(seed)
        self.frames = []
        for amp, sec in spec:
            for _ in range(int(sec * 1000 / o.FRAME_MS)):
                self.frames.append(
                    struct.pack("<%dh" % o.FRAME_SAMPLES,
                                *[max(-32768, min(32767, int(rnd.gauss(0, amp)))) for _ in range(o.FRAME_SAMPLES)]))

    def read_frame(self):
        if not self.frames:
            raise EOFError
        return self.frames.pop(0)


SILENCE, VOICE, CHATTER, LOUD = 30, 1500, 700, 2500


def capture(spec, wake=True):
    """호출어 판별 단계: 맥에 보낼 소리를 돌려준다 (없으면 None)."""
    o.QUIET["frames"] = 0
    o.AMBIENT.clear()
    o.AMBIENT_DELAY.clear()
    try:
        return o.capture_utterance(FakeMic(spec), [30.0], o.WAKE_END_FRAMES if wake else o.CMD_END_FRAMES, wake=wake)
    except EOFError:
        return None


def seconds(pcm):
    return len(pcm) / 2 / o.RATE


class WakeCaptureTest(unittest.TestCase):
    def test_quiet_call_with_gaps(self):
        """조용하다가 짧게 "오리온", 다시 조용 → 보낸다"""
        pcm = capture([(SILENCE, 2), (VOICE, 0.6), (SILENCE, 1.2)])
        self.assertIsNotNone(pcm)
        self.assertLess(seconds(pcm), 1.5)

    def test_gap_after_too_short(self):
        """말 뒤에 0.7초 공백 없이 계속 말함 → 보내지 않는다"""
        self.assertIsNone(capture([(SILENCE, 2), (VOICE, 0.6), (SILENCE, 0.3), (VOICE, 2), (SILENCE, 0.3)]))

    def test_gap_before_too_short(self):
        """앞 공백이 0.7초보다 짧음 → 보내지 않는다"""
        self.assertIsNone(capture([(SILENCE, 2), (VOICE, 2), (SILENCE, 0.4), (VOICE, 0.6), (SILENCE, 0.3)]))

    def test_distant_quiet_call(self):
        """방 건너편에서 부른 작은 "오리온"(배경 35, 목소리 130)도 잡는다"""
        o.log = lambda m: None
        pcm = o.capture_utterance(FakeMic([(35, 2), (130, 0.6), (35, 1.2)]), [35.0], o.WAKE_END_FRAMES, wake=True) if self.reset() else None
        self.assertIsNotNone(pcm)

    def reset(self):
        o.QUIET["frames"] = 0
        o.AMBIENT.clear()
        o.AMBIENT_DELAY.clear()
        return True

    def test_soft_sounds_do_not_raise_threshold(self):
        """작은 소리("아", 여운 등)가 이어진 뒤에도 문턱이 뛰지 않아 평소 목소리 호출을 잡는다"""
        o.log = lambda m: None
        noise = [35.0]
        self.reset()
        spec = [(35, 1)] + [(110, 0.4), (35, 0.6)] * 4 + [(35, 1), (150, 0.6), (35, 1.2)]
        pcm = o.capture_utterance(FakeMic(spec), noise, o.WAKE_END_FRAMES, wake=True)
        self.assertIsNotNone(pcm)
        self.assertLess(noise[0], 55)

    def test_steady_background_raises_threshold(self):
        """선풍기처럼 계속되는 소리는 몇 초 지나면 배경으로 따라간다"""
        noise = [35.0]
        self.reset()
        try:
            o.capture_utterance(FakeMic([(80, 15)]), noise, o.WAKE_END_FRAMES, wake=True)
        except EOFError:
            pass
        self.assertGreater(noise[0], 65)

    def test_click_in_gap_does_not_reset(self):
        """앞 공백 중간에 짧은 딸깍 소리(0.06초)가 있어도 공백으로 본다"""
        pcm = capture([(SILENCE, 0.5), (LOUD, 0.06), (SILENCE, 0.4), (VOICE, 0.6), (SILENCE, 1.2)])
        self.assertIsNotNone(pcm)

    def test_loud_call_keeps_soft_start(self):
        """크게 부른 소리는 앞쪽 0.2초 이상을 같이 보낸다 (작게 시작하는 "오"가 잘리지 않게)"""
        pcm = capture([(SILENCE, 1), (CHATTER, 4), (LOUD, 0.6), (CHATTER, 1)])
        self.assertIsNotNone(pcm)
        self.assertGreaterEqual(seconds(pcm), 0.85)

    def test_long_speech_is_not_a_call(self):
        """앞뒤 공백이 있어도 1.8초보다 길면 "오리온" 한 마디가 아니다"""
        self.assertIsNone(capture([(SILENCE, 2), (VOICE, 3), (SILENCE, 1.2)]))

    def test_loud_call_over_chatter(self):
        """주변이 떠드는 중 크게(1.6배 이상) 부름 → 그 부분만 떼어 보낸다"""
        pcm = capture([(SILENCE, 1), (CHATTER, 3), (LOUD, 0.6), (CHATTER, 3)])
        self.assertIsNotNone(pcm)
        self.assertLess(seconds(pcm), 1.5)

    def test_loud_call_over_tv(self):
        pcm = capture([(400, 4), (1500, 0.6), (400, 2)])
        self.assertIsNotNone(pcm)

    def test_slightly_louder_is_ignored(self):
        """주변보다 조금(1.3배) 큰 정도는 무시"""
        self.assertIsNone(capture([(SILENCE, 1), (CHATTER, 3), (900, 0.6), (CHATTER, 3)]))

    def test_chatter_only(self):
        self.assertIsNone(capture([(SILENCE, 1), (CHATTER, 8)]))

    def test_loud_long_talk_becomes_new_baseline(self):
        """계속 크게 떠들면 그게 새 기준이 되어 깨지 않는다"""
        self.assertIsNone(capture([(SILENCE, 1), (CHATTER, 3), (LOUD, 3), (CHATTER, 2)]))

    def test_short_noise_dropped(self):
        """0.24초보다 짧은 소리(문 닫는 소리 등)는 잡음으로 버린다"""
        self.assertIsNone(capture([(SILENCE, 2), (VOICE, 0.15), (SILENCE, 2)]))


class CommandCaptureTest(unittest.TestCase):
    def test_command_allows_short_pause(self):
        """명령은 문장 중간 0.3초 쉼을 허용하고 0.7초 조용하면 끝"""
        pcm = capture([(SILENCE, 0.5), (VOICE, 1.5), (SILENCE, 0.3), (VOICE, 1.0), (SILENCE, 1.0)], wake=False)
        self.assertIsNotNone(pcm)
        self.assertGreater(seconds(pcm), 2.5)


class VolumeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(delete=False)
        self.tmp.close()
        os.unlink(self.tmp.name)
        self.saved, o.VOICE_VOLUME_FILE = o.VOICE_VOLUME_FILE, self.tmp.name

    def tearDown(self):
        o.VOICE_VOLUME_FILE = self.saved
        if os.path.exists(self.tmp.name):
            os.unlink(self.tmp.name)

    def test_default_and_clamp(self):
        self.assertEqual(o.voice_volume(), 12)
        o.set_voice_volume(20)
        self.assertEqual(o.voice_volume(), 15)
        o.set_voice_volume(0)
        self.assertEqual(o.voice_volume(), 1)


class WavTest(unittest.TestCase):
    def test_to_wav_normalizes_quiet_audio(self):
        pcm = struct.pack("<4h", 100, -100, 50, 0)
        with wave.open(io.BytesIO(o.to_wav(pcm))) as w:
            self.assertEqual((w.getnchannels(), w.getframerate()), (1, o.RATE))
            samples = struct.unpack("<4h", w.readframes(4))
        self.assertEqual(samples[0], 2000)  # 최대 20배까지만 키운다


if __name__ == "__main__":
    unittest.main()
