/**
 * 위치 기록 대답 중 숫자·날짜가 중요한 부분은 코드가 만든다 (작은 모델은 요일·횟수를 자주 틀린다).
 */
import { placeLabel, type VisitLike } from "./text";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export function spokenDay(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const year = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()}년 `;
  return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEKDAYS[d.getDay()]}요일`;
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** 같은 날 여러 번은 한 번으로, 최근 날짜부터 */
function distinctDays<T extends VisitLike>(visits: T[]): T[] {
  const seen = new Set<string>();
  return [...visits]
    .sort((a, b) => b.start - a.start)
    .filter((v) => {
      const k = dayKey(v.start);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

function topic(word: string): string {
  const last = word.charCodeAt(word.length - 1) - 0xac00;
  return `${word}${last >= 0 && last <= 11171 && last % 28 ? "은" : "는"}`;
}

/** "병원 언제 갔지?" */
export function whenAnswer(visits: VisitLike[], word: string, label: string | null, now = new Date()): string {
  const days = distinctDays(visits);
  if (!days.length) return `${label ? `${label}에는 ` : ""}${word}에 간 기록이 없어요.`;
  const [latest, ...rest] = days;
  const before = rest.slice(0, 3).map((v) => spokenDay(v.start, now).replace(/ \S+요일$/, ""));
  return (
    `${label ? `${label} ` : ""}${topic(word)} 가장 최근에 ${spokenDay(latest.start, now)}에 갔어요 (${placeLabel(latest)}).` +
    (before.length ? ` 그 전에는 ${before.join(", ")}에도 갔어요.` : "")
  );
}

/** "카페 몇 번 갔어?" — 같은 날 여러 번은 한 번으로 센다 */
export function countAnswer(visits: VisitLike[], word: string, label: string | null, now = new Date()): string {
  const days = distinctDays(visits);
  const when = label ? `${label} ` : "기록상 ";
  if (!days.length) return `${when}${word}에 간 기록이 없어요.`;
  return `${when}${topic(word)} ${days.length}번 갔어요. 가장 최근은 ${spokenDay(days[0].start, now)}이에요.`;
}

const SKIP_IN_DIGEST = /지하철|버스|주차장/;

/** 요약용: 날짜별로 묶은 기록 (집·회사·10분 남짓 들른 곳·교통 시설은 뺀다) */
export function dayDigest(visits: VisitLike[], now = new Date()): string[] {
  const byDay = new Map<string, { start: number; items: string[] }>();
  for (const v of [...visits].sort((a, b) => a.start - b.start)) {
    const label = placeLabel(v);
    if (label === "집" || label === "회사" || v.end - v.start < 15 * 60_000 || SKIP_IN_DIGEST.test(v.category ?? "")) continue;
    const min = Math.round((v.end - v.start) / 60_000);
    const dur = min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간${min % 60 >= 10 ? ` ${min % 60}분` : ""}`;
    const k = dayKey(v.start);
    const day = byDay.get(k) ?? { start: v.start, items: [] };
    day.items.push(`${label} ${dur}`);
    byDay.set(k, day);
  }
  return [...byDay.values()].map((d) => `${spokenDay(d.start, now)}: ${d.items.join(", ")}`);
}

/** 모델 대답을 말하기 좋게: 목록 기호·줄바꿈 정리, 세 문장까지 */
export function tidyReply(text: string): string {
  const flat = text
    .replace(/^\s*(?:[-•*]|\d+[.)])\s+/gm, "")
    .replace(/[:：]\s*\n/g, " ")
    .replace(/\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return (flat.match(/[^.!?]+[.!?]?/g) ?? []).slice(0, 3).join("").trim();
}
