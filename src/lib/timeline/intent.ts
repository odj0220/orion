import "server-only";

import { streamChat } from "@/lib/llm/ollama";

import { countAnswer, dayDigest, spokenDay, tidyReply, tripAnswer, whenAnswer } from "./answer";
import { cosine, embed } from "./embed";
import { parseRange } from "./range";
import { allEmbeddedVisits, countVisits, visitsBetween, visitsMatching, type StoredVisit } from "./store";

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
- 기록에 있는 내용만 근거로 질문에 바로 답해. 없는 장소나 날짜를 지어내지 마.
- "언제"를 물으면 날짜를, "몇 번"을 물으면 횟수를 먼저 말해.
- 눈에 띄는 곳 위주로 말해. 집과 오래 머문 시간은 굳이 말하지 않아도 돼.
- 한국어 해요체로 최대 세 문장, 짧게. 목록·마크다운·이모지 없이.
- 날짜는 "11월 23일 월요일", 시간은 "오후 3시"처럼 말해.`;

/** 질문에서 장소를 가리킬 만한 낱말 ("병원", "카페", "스타벅스") — 기간·의문 표현과 조사는 뺀다 */
const STOP = /^(?:언제|어디|어디어디|몇|번|갔|갔었|갔어|갔었지|갔었어|갔지|다녀|왔|들렀|놀러|방문|있었|오늘|어제|그저께|이번|지난|저번|주|주말|달|지난달|저번달|이번달|지난주|저번주|이번주|지난해|올해|작년|재작년|봄|여름|가을|겨울|최근|요즘|내가|나|우리|좀|혹시|마지막|마지막으로|처음|가장|제일|자주|많이|여행|여행은|여행을|놀러간|기록|기록을)$/;
// 요청하는 말 ("확인해 줘", "알려줘", "찾아봐") — 장소 이름이 아니다
const REQUEST_WORD = /^(?:확인|알려|찾아|말해|보여|얘기|궁금)/;

export function placeWords(text: string): string[] {
  return text
    .replace(/[?!.,~]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/(?:에서|에|은|는|이|가|을|를|도|랑|이랑|하고|으로|로|까지|부터)$/, ""))
    .filter((w) => /^[가-힣A-Za-z0-9]{2,}$/.test(w) && !STOP.test(w) && !REQUEST_WORD.test(w) && !/\d+월$/.test(w) && !/(?:갔|왔|다녀|들렀|있었|했)/.test(w));
}

export function isTimelineQuestion(text: string): boolean {
  return TIMELINE_Q.test(text);
}

type Retrieved = { visits: StoredVisit[]; label: string | null; word: string | null };

async function retrieve(text: string, now: Date): Promise<Retrieved> {
  const range = parseRange(text, now);
  // 장소 이름·종류로 물으면 ("병원 언제 갔지?") 이름·분류에서 바로 찾는다
  // 나라를 물으면 ("일본 여행 언제 갔지?") 그 나라 기록만 — 다른 낱말이 섞이면 엉뚱한 기록까지 걸린다
  const country = placeWords(text).find((w) => /^(?:일본|해외)$/.test(w));
  const words = country ? [country] : placeWords(text);
  const matched = visitsMatching(words, range?.from, range?.to, 500);
  if (matched.length) {
    const word = words.find((w) => matched.some((v) => [v.name, v.category, v.address].some((f) => f?.includes(w)))) ?? words[0];
    return { visits: matched.reverse(), label: range?.label ?? null, word };
  }
  if (range) {
    const inRange = visitsBetween(range.from, range.to, 500);
    if (inRange.length <= 200) return { visits: inRange, label: range.label, word: null };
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
  return { visits: top, label: range?.label ?? null, word: null };
}


export async function handleTimelineIntent(text: string, now = new Date()): Promise<string | null> {
  if (!isTimelineQuestion(text)) return null;
  if (countVisits() === 0) return "아직 위치 기록이 없어요. 기록이 쌓이면 어디 다녀왔는지 알려드릴게요.";

  const { visits, label, word } = await retrieve(text, now);
  console.log(`[timeline] 질문 → 기록 ${visits.length}건${label ? ` (${label})` : ""}${word ? " [장소 낱말]" : ""}`);

  // 장소를 짚어 "몇 번" / "언제"를 물으면 코드가 센다
  const asksCount = /몇\s*번|몇\s*회|얼마나\s*자주/.test(text);
  const asksWhen = /언제/.test(text);
  if (word && /^(?:일본|해외)$/.test(word) && (asksCount || asksWhen)) return tripAnswer(visits, word, label, now);
  if (word && asksCount) return countAnswer(visits, word, label, now);
  if (word && asksWhen) return whenAnswer(visits, word, label, now);
  // 장소를 짚었는데 맞는 기록이 없으면 없다고 (다른 기록으로 지어내지 않게)
  const asked = placeWords(text)[0];
  if (asked && (asksCount || asksWhen)) return asksCount ? countAnswer([], asked, label, now) : whenAnswer([], asked, label, now);
  if (!visits.length) return label ? `${label}에는 위치 기록이 없어요.` : "관련된 위치 기록을 찾지 못했어요.";

  const digest = dayDigest(visits, now).slice(-MAX_CONTEXT);
  if (!digest.length) return `${label ? `${label}에는 ` : ""}주로 집에 계셨어요.`;
  const today = spokenDay(now.getTime(), new Date(0)); // 연도까지
  let reply = "";
  for await (const chunk of streamChat([
    { role: "system", content: PROMPT },
    { role: "user", content: `[오늘] ${today}\n[위치 기록]${label ? ` (${label})` : ""} — 날짜와 요일은 적힌 그대로 써\n${digest.join("\n")}\n\n[질문] ${text}` },
  ])) {
    reply += chunk;
  }
  return tidyReply(reply) || "위치 기록을 정리하지 못했어요.";
}
