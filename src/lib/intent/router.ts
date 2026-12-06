import "server-only";

import { isClockQuestion, handleClockIntent } from "@/lib/clock/time";
import { chatJson } from "@/lib/llm/ollama";
import { detectMusicCommand, type MusicAction, type MusicCommand } from "@/lib/music/command";
import { handleReminderIntent, mightBeReminder } from "@/lib/reminders/intent";
import { handleHomeIntent, mightBeHome } from "@/lib/smarthome/intent";
import { handleTimelineIntent, isTimelineQuestion } from "@/lib/timeline/intent";
import { handleWeatherIntent, isWeatherQuestion } from "@/lib/weather/weather";

/**
 * 기능 고르기: 사용자의 말이 어느 기능(음악·시각·스마트홈·날씨·위치 기록·알림) 몫인지, 아니면 그냥 대화인지.
 *  - "model"(기본): 로컬 모델이 JSON으로 고른다. 낱말 목록에 없는 말투("6시 반에 일어나야 돼", "우산 챙겨야 돼?")도 알아듣는다.
 *  - "rules": 예전 방식. 기능마다 정규식 낱말 목록으로 거른다 (INTENT_ROUTER=rules, 또는 모델이 실패했을 때).
 * 기능 안의 세부 판단(무엇을·언제·어느 방)과 대답 문장은 지금처럼 각 기능이 한다.
 */

export const FEATURES = ["music", "clock", "home", "weather", "timeline", "reminder", "chat"] as const;
export type Feature = (typeof FEATURES)[number];
export type RouterMode = "model" | "rules";

const MUSIC_ACTIONS: MusicAction[] = ["play", "pause", "resume", "next", "previous", "volume_up", "volume_down"];

export interface Route {
  feature: Feature;
}

const PROMPT = `너는 개인 비서의 접수 담당이야. 사용자의 말이 어느 기능의 일인지 골라 JSON으로만 답해.

feature:
- "music": 음악·노래를 틀기, 멈추기, 다시 틀기, 다음/이전 곡, 음악 소리 키우기/줄이기
- "clock": 지금 몇 시인지, 오늘 며칠·무슨 요일인지
- "home": 집 기기(보일러·난방·에어컨·커튼·TV·세탁기·건조기·식기세척기)를 켜고 끄거나 상태·온도를 물을 때
- "weather": 날씨·기온·비·눈·우산·미세먼지·옷차림처럼 바깥 날씨에 관한 말
- "timeline": 사용자가 과거에 어디에 갔는지, 언제·몇 번 갔는지 (위치 방문 기록)
- "reminder": 특정 시각에 알려 달라, 알람·깨워 달라, 일정·약속 등록/조회/취소 (앞으로의 일)
- "chat": 그 외 모든 대화·질문·잡담·지식·검색

예시:
- "내일 아침 7시에 알람 맞춰줘" → reminder
- "6시 반에 일어나야 돼" → reminder
- "오늘 일정 뭐 있어?" → reminder
- "지난주에 어디 갔었지?" → timeline
- "우산 챙겨야 돼?" → weather
- "노래 좀 줄여줘" → music
- "아이유 노래 듣고 싶어" → music
- "TV 꺼줘" → home
- "요즘 환율 어때?" → chat`;

// 기능 이름 하나만 받는다 (필드를 더 받으면 답이 길어져 0.3초 → 0.7초로 느려졌다)
const SCHEMA = {
  type: "object",
  properties: { feature: { type: "string", enum: FEATURES } },
  required: ["feature"],
};

export function routeByRules(text: string): Route {
  if (detectMusicCommand(text)) return { feature: "music" };
  if (isClockQuestion(text)) return { feature: "clock" };
  if (mightBeHome(text)) return { feature: "home" };
  if (isWeatherQuestion(text)) return { feature: "weather" };
  if (isTimelineQuestion(text)) return { feature: "timeline" };
  if (mightBeReminder(text)) return { feature: "reminder" };
  return { feature: "chat" };
}

export async function routeByModel(text: string): Promise<Route> {
  const r = await chatJson<{ feature?: string }>(
    [
      { role: "system", content: PROMPT },
      { role: "user", content: text },
    ],
    SCHEMA,
  );
  return { feature: (FEATURES as readonly string[]).includes(r.feature ?? "") ? (r.feature as Feature) : "chat" };
}

export function routerMode(): RouterMode {
  return process.env.INTENT_ROUTER === "rules" ? "rules" : "model";
}

/** 모델이 실패하면 낱말 규칙으로 */
export async function route(text: string, mode: RouterMode = routerMode()): Promise<Route> {
  if (mode === "rules") return routeByRules(text);
  try {
    return await routeByModel(text);
  } catch (err) {
    console.error("[router] 모델 실패, 낱말 규칙으로:", err);
    return routeByRules(text);
  }
}

const MUSIC_REPLY: Record<MusicAction, string> = {
  play: "음악 틀어드릴게요.",
  pause: "음악을 멈출게요.",
  resume: "다시 틀어드릴게요.",
  next: "다음 곡이에요.",
  previous: "이전 곡이에요.",
  volume_up: "소리를 키울게요.",
  volume_down: "소리를 줄일게요.",
};

const MUSIC_PROMPT = `사용자가 음악에 관해 한 말이야. 무엇을 할지 JSON으로만 답해.
action: play(틀기) / pause(멈추기) / resume(다시 틀기) / next(다음 곡) / previous(이전 곡) / volume_up(소리 키우기) / volume_down(소리 줄이기)
query: play일 때 틀 노래·가수·분위기 (예: "아이유 노래 듣고 싶어" → "아이유"). 아무거나면 빈 문자열.`;

/** 정규식이 못 알아들은 음악 말투일 때만 모델이 동작과 검색어를 뽑는다 */
export async function musicByModel(text: string): Promise<MusicCommand> {
  const r = await chatJson<{ action?: string; query?: string }>(
    [
      { role: "system", content: MUSIC_PROMPT },
      { role: "user", content: text },
    ],
    {
      type: "object",
      properties: { action: { type: "string", enum: MUSIC_ACTIONS }, query: { type: "string" } },
      required: ["action", "query"],
    },
  );
  const action = MUSIC_ACTIONS.find((a) => a === r.action) ?? "play";
  const query = (r.query ?? "").trim();
  if (action === "play") return query ? { action, query, reply: `${query} 틀어드릴게요.` } : { action, query: "", reply: MUSIC_REPLY.play };
  return { action, reply: MUSIC_REPLY[action] };
}

export type Handled = { type: "music"; command: MusicCommand } | { type: "reply"; text: string } | null;

/**
 * 기능을 고르고 처리한다. 음악이면 명령을 돌려주고(실행은 폰/웹이), 다른 기능이면 대답 문장, 대화면 null.
 * rules 모드는 예전 순서 그대로 (기능마다 낱말 규칙으로 거르고, 못 하면 다음 기능으로).
 */
export async function handleIntent(text: string, mode: RouterMode = routerMode()): Promise<Handled> {
  const now = new Date();
  if (mode === "rules") {
    const music = detectMusicCommand(text);
    if (music) return { type: "music", command: music };
    const reply =
      handleClockIntent(text, now) ??
      (await handleHomeIntent(text)) ??
      (await handleWeatherIntent(text)) ??
      (await handleTimelineIntent(text, now)) ??
      (await handleReminderIntent(text, now));
    return reply ? { type: "reply", text: reply } : null;
  }

  const r = await route(text, mode);
  console.log("[router]", r.feature);
  let reply: string | null = null;
  switch (r.feature) {
    case "music": {
      return { type: "music", command: detectMusicCommand(text) ?? (await musicByModel(text)) };
    }
    case "clock":
      reply = handleClockIntent(text, now, true);
      break;
    case "home":
      reply = await handleHomeIntent(text, true);
      break;
    case "weather":
      reply = await handleWeatherIntent(text, true);
      break;
    case "timeline":
      reply = await handleTimelineIntent(text, now, undefined, true);
      break;
    case "reminder":
      reply = await handleReminderIntent(text, now, true);
      break;
    default:
      return null;
  }
  return reply ? { type: "reply", text: reply } : null;
}
