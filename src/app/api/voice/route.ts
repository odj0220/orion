import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { after } from "next/server";

import { answer, withSearchHint } from "@/lib/llm/answer";
import { VOICE_SYSTEM_PROMPT } from "@/lib/llm/system-prompt";
import {
  addMessage,
  createConversation,
  findActiveVoiceConversation,
  deleteLastUserMessage,
  getRecentMessages,
} from "@/lib/memory/conversations";
import { updateMemoriesFrom, withMemories } from "@/lib/memory/long-term";
import { detectMusicCommand } from "@/lib/music/command";
import { handleReminderIntent } from "@/lib/reminders/intent";
import { handleHomeIntent } from "@/lib/smarthome/intent";
import { handleTimelineIntent } from "@/lib/timeline/intent";
import { handleWeatherIntent } from "@/lib/weather/weather";
import { handleClockIntent } from "@/lib/clock/time";
import { transcribeDetailed, type Transcript } from "@/lib/stt/whisper";
import { createSentenceSplitter } from "@/lib/voice/sentences";
import { isIntendedRequest } from "@/lib/voice/intended";
import { containsWakeWord, detectWakeWord, wakeCloseness } from "@/lib/voice/wake-word";
import type { VoiceEvent } from "@/types/voice";

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

/** 이보다 길게 이어진 말(한글 글자 수)은 명령이 아니라 대화로 보고 무시한다 (명령은 보통 한두 문장) */
const MAX_COMMAND_CHARS = 40;

/**
 * 임시 진단 (소유자 동의, 2026-12-05): 띠링이 울린 한 마디와 무시한 짧은 호출 후보를 기록해 잘못 깨거나 놓치는 발음을 찾는다.
 * 이 시각이 지나면 자동으로 기록을 멈춘다. 확인 후 파일을 지우고 이 코드도 뺀다.
 */
const WAKE_DEBUG_UNTIL = Date.parse("2026-12-06T23:59:59+09:00");
const WAKE_DEBUG_FILE = join(homedir(), "Library/Logs/orion/wake-debug.log");

function logWake(transcript: string, music: boolean, woke: boolean, score?: Transcript) {
  if (Date.now() > WAKE_DEBUG_UNTIL) return;
  const at = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
  // 깨어난 말, 그리고 놓친 호출을 찾으려고 무시한 짧은 말(6음절 이하)도 받아적은 그대로 남긴다 (소유자 요청, 2026-12-05)
  let line = JSON.stringify(transcript);
  if (!woke) {
    const { syllables, distance } = wakeCloseness(transcript);
    if (syllables > 6) return;
    line = `무시 ${line} (${syllables}음절, "오리온"과 자모 ${distance}개 차이)`;
  }
  // Whisper 확신 점수 (진짜 호출과 소리를 지어낸 경우를 가르는 기준을 찾으려고)
  if (score) line += ` [확신 ${score.avgLogprob.toFixed(2)}, 말 없음 ${score.noSpeechProb.toFixed(2)}]`;
  try {
    appendFileSync(WAKE_DEBUG_FILE, `${at}${music ? " [음악]" : ""} ${line}\n`);
  } catch {
    // 진단용이라 실패해도 무시
  }
}

/** 호출 후보를 받아적지 못했을 때 (내용 없이 종류만) */
function logWakeEmpty(blank: boolean, music: boolean) {
  if (Date.now() > WAKE_DEBUG_UNTIL) return;
  const at = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
  try {
    appendFileSync(WAKE_DEBUG_FILE, `${at}${music ? " [음악]" : ""} 빈 결과 (${blank ? "받아적은 말 없음" : "잡음·자막 문구"})\n`);
  } catch {
    // 진단용이라 실패해도 무시
  }
}

// 무음/잡음일 때 Whisper가 자주 지어내는 문장들 (유튜브 자막 학습 영향)
const HALLUCINATIONS = [
  /시청해\s*주셔서\s*감사/,
  /구독과?\s*좋아요/,
  /^MBC\s*뉴스/,
  /^\.*$/,
  // 말이 아닌 소리: "*beep*", "[음악]", "(박수)", "♪"
  /^[\s*[\]()（）♪~.,-]*(?:[*[(（][^*\])）]*[*\])）][\s.,]*)+$/,
  /^[\s♪~]+$/,
];

/**
 * 음성 대화 한 턴.
 * 요청: 녹음 파일 바이트 (Content-Type: audio/mp4 또는 audio/wav[16kHz mono])
 *       ?wake=1 이면 호출어 확인만 한다 (상시 듣기 모드): "오리온"만 말했으면 wake, 아니면 ignored
 * 응답: 줄 단위 JSON(NDJSON) 스트림 — transcript → sentence... → done
 * 대화 기록: 마지막 음성 대화 후 10분 안이면 같은 대화로 이어서 맥락을 넘긴다.
 */
export async function POST(request: Request) {
  const params = new URL(request.url).searchParams;
  const wakeMode = params.get("wake") === "1";
  // 음악 재생 중(&music=1): 폰이 3초 구간을 계속 보내므로 문장 어디에 호출어가 있어도 인정
  const musicMode = params.get("music") === "1";
  const contentType = request.headers.get("content-type") ?? "";
  const audio = new Uint8Array(await request.arrayBuffer());
  if (audio.byteLength === 0 || audio.byteLength > MAX_AUDIO_BYTES) {
    return Response.json({ error: "오디오가 비어 있거나 너무 큽니다." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: VoiceEvent) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));

      try {
        const heard = await transcribeDetailed(audio, contentType);
        const transcript = heard.text;
        if (!transcript || HALLUCINATIONS.some((re) => re.test(transcript))) {
          if (wakeMode) logWakeEmpty(!transcript, musicMode);
          send({ type: "empty" });
          return;
        }
        send({ type: "transcript", text: transcript });

        if (wakeMode) {
          // "오리온"이라고만 불렀을 때만 깨어난다. 이어서 말한 문장은 오인식 방지를 위해 무시.
          const wake = detectWakeWord(transcript);
          const woke = musicMode ? containsWakeWord(transcript) : wake.woke && !wake.command;
          logWake(transcript, musicMode, woke, heard);
          send({ type: woke ? "wake" : "ignored" });
          return;
        }

        // 길게 이어진 말은 가족끼리 나눈 대화로 본다 (호출 뒤 대화가 그대로 들어온 경우)
        if (transcript.replace(/[^가-힣]/g, "").length > MAX_COMMAND_CHARS) {
          console.log("[voice] 너무 긴 말, 무시:", transcript.length, "자");
          send({ type: "ignored" });
          return;
        }

        const conversationId = findActiveVoiceConversation() ?? createConversation("voice", transcript);
        addMessage(conversationId, "user", transcript);
        const splitter = createSentenceSplitter();

        // 음악 명령이면 짧게 대답하고 폰에 실행을 맡긴다
        const music = detectMusicCommand(transcript);
        if (music) {
          console.log("[music]", JSON.stringify(music));
          addMessage(conversationId, "assistant", music.reply);
          send({ type: "sentence", text: music.reply });
          send({ type: "music", action: music.action, query: music.query });
          send({ type: "done" });
          return;
        }

        // 스마트홈(보일러·에어컨·커튼 등) 또는 알림이면 처리하고 정해진 문장으로 바로 대답한다
        const reminderReply = await (async () => handleClockIntent(transcript) ?? (await handleHomeIntent(transcript)) ?? (await handleWeatherIntent(transcript)) ?? (await handleTimelineIntent(transcript)) ?? handleReminderIntent(transcript))().catch((err) => {
          console.error("[reminder]", err);
          return null;
        });
        if (reminderReply) {
          addMessage(conversationId, "assistant", reminderReply);
          [...splitter.push(reminderReply), ...splitter.flush()].forEach((s) => send({ type: "sentence", text: s }));
          send({ type: "done" });
          return;
        }
        // 정해진 명령이 아니면, Orion에게 한 말인지 확인한다 (가족끼리 한 말이면 조용히 무시)
        if (!(await isIntendedRequest(transcript))) {
          console.log("[voice] 요청 아님, 무시:", transcript.length, "자");
          deleteLastUserMessage(conversationId);
          send({ type: "ignored" });
          return;
        }
        after(() => updateMemoriesFrom(transcript, conversationId).catch((err) => console.error("[memory]", err)));

        const messages = [
          { role: "system" as const, content: withSearchHint(withMemories(VOICE_SYSTEM_PROMPT)) },
          ...getRecentMessages(conversationId),
        ];
        const spoken: string[] = [];
        const speak = (raw: string) => {
          // 로컬 모델이 문장 끝에 붙인 [검색] 표시는 읽지 않는다
          const sentence = raw.replace(/\[검색\]/g, "").trim();
          if (!sentence) return;
          spoken.push(sentence);
          send({ type: "sentence", text: sentence });
        };
        try {
          for await (const ev of answer(messages, transcript, { voice: true, signal: request.signal })) {
            if (ev.type === "searching") send({ type: "sentence", text: "잠깐만요, 찾아볼게요." });
            else splitter.push(ev.text).forEach(speak);
          }
          splitter.flush().forEach(speak);
        } finally {
          if (spoken.length) addMessage(conversationId, "assistant", spoken.join(" "));
        }
        send({ type: "done" });
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("[api/voice]", err);
          send({ type: "error", message: "음성 처리 중 오류가 발생했어요." });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // 이미 닫힘
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
