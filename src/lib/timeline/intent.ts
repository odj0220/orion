import "server-only";

import { streamChat } from "@/lib/llm/ollama";

import { cosine, embed } from "./embed";
import { parseRange } from "./range";
import { allEmbeddedVisits, countVisits, visitsBetween, type StoredVisit } from "./store";
import { visitText } from "./text";

/**
 * 위치 기록 질문 ("작년 여름에 어디 갔었지?", "지난달 병원 언제 갔어?") — RAG.
 * 기간을 말하면 그 기간의 기록(SQL), 표현이 애매하면 임베딩으로 비슷한 기록을 찾아 로컬 모델이 대답한다.
 * 위치 기록은 민감하므로 Gemini로 보내지 않는다.
 */

export const TIMELINE_Q =
  /어디\s*(?:갔|가\s*있었|있었|다녀|들렀|놀러)|언제\s*(?:갔|왔|다녀|들렀)|몇\s*번\s*(?:갔|다녀|들렀|왔)|갔었|다녀왔|들렀었|방문했|타임라인|동선|어디어디/;

const MAX_CONTEXT = 40;
const TOP_K = 15;

const PROMPT = `너는 개인 비서 Orion이야. 아래 [위치 기록]은 사용자가 실제로 머문 곳의 기록이야.
- 기록에 있는 내용만 근거로 대답해. 없는 장소나 날짜를 지어내지 마.
- 관련 기록이 없으면 "그 기간에는 기록이 없어요"처럼 솔직하게 말해.
- 한국어 해요체로, 소리 내어 읽기 좋게 두세 문장. 목록·마크다운·이모지 없이.
- 날짜는 "12월 5일 토요일", 시간은 "오후 3시"처럼 말해. 집은 "집"이라고만 해.`;

export function isTimelineQuestion(text: string): boolean {
  return TIMELINE_Q.test(text);
}

async function retrieve(text: string, now: Date): Promise<{ visits: StoredVisit[]; label: string | null }> {
  const range = parseRange(text, now);
  if (range) {
    const inRange = visitsBetween(range.from, range.to, 500);
    if (inRange.length <= MAX_CONTEXT) return { visits: inRange, label: range.label };
  }
  // 기간이 없거나 기록이 많으면: 질문과 비슷한 기록 (기간이 있으면 그 안에서)
  const [q] = await embed([text]);
  const pool = allEmbeddedVisits().filter((v) => !range || (v.start >= range.from && v.start < range.to));
  const top = pool
    .map((v) => ({ v, score: v.embedding ? cosine(q, v.embedding) : 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K)
    .map((x) => x.v)
    .sort((a, b) => a.start - b.start);
  return { visits: top, label: range?.label ?? null };
}

export async function handleTimelineIntent(text: string, now = new Date()): Promise<string | null> {
  if (!isTimelineQuestion(text)) return null;
  if (countVisits() === 0) return "아직 위치 기록이 없어요. 기록이 쌓이면 어디 다녀왔는지 알려드릴게요.";

  const { visits, label } = await retrieve(text, now);
  console.log(`[timeline] 질문 → 기록 ${visits.length}건${label ? ` (${label})` : ""}`);
  if (!visits.length) return label ? `${label}에는 위치 기록이 없어요.` : "관련된 위치 기록을 찾지 못했어요.";

  const context = visits.map((v, i) => `${i + 1}. ${v.embeddedText ?? visitText(v)}`).join("\n");
  const today = now.toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  let reply = "";
  for await (const chunk of streamChat([
    { role: "system", content: PROMPT },
    { role: "user", content: `[오늘] ${today}\n[위치 기록]${label ? ` (${label})` : ""}\n${context}\n\n[질문] ${text}` },
  ])) {
    reply += chunk;
  }
  return reply.trim() || "위치 기록을 정리하지 못했어요.";
}
