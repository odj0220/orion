/**
 * 시간·날짜 질문 ("지금 몇 시야?", "오늘 며칠이야?", "무슨 요일이야?") — 맥의 시계로 바로 대답한다.
 */

const TIME_Q = /몇\s*시(?:야|지|예요|에요|냐|니|인가|\s*됐|\s*이야|$|\?)|지금\s*시간|시간\s*(?:알려|몇)|현재\s*시각/;
const DATE_Q = /며칠|몇\s*월\s*몇\s*일|오늘\s*날짜|날짜\s*(?:알려|뭐|좀)|무슨\s*요일|몇\s*요일/;
/** 일정·알림을 묻는 말은 알림 쪽에 맡긴다 ("내일 몇 시에 약속 있어?") */
const NOT_CLOCK = /일정|알림|약속|예약|회의|알려\s*줘.*에|시에/;

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function spokenTime(d: Date): string {
  const h = d.getHours();
  const ampm = h < 6 ? "새벽" : h < 12 ? "오전" : h < 18 ? "오후" : "저녁";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const m = d.getMinutes();
  return `${ampm} ${h12}시${m ? ` ${m}분` : ""}`;
}

function spokenDate(d: Date): string {
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEKDAYS[d.getDay()]}요일`;
}

/** 받침에 따라 "이에요/예요" ("3시예요", "7분이에요") */
function ieyo(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 ? "이에요" : "예요";
}

/** 낱말 규칙: 시각·날짜를 묻는 말인지 */
export function isClockQuestion(text: string): boolean {
  return !NOT_CLOCK.test(text) && (TIME_Q.test(text) || DATE_Q.test(text));
}

/** force: 기능 판별(LLM)이 이미 시각 질문으로 골랐으면 낱말 규칙을 건너뛴다 (날짜를 묻는 말이 아니면 시각으로 답한다) */
export function handleClockIntent(text: string, now = new Date(), force = false): string | null {
  if (!force && !isClockQuestion(text)) return null;
  const askDate = DATE_Q.test(text);
  const askTime = TIME_Q.test(text) || (force && !askDate);

  const target = /내일/.test(text) ? new Date(now.getTime() + 86_400_000) : /모레/.test(text) ? new Date(now.getTime() + 2 * 86_400_000) : now;
  const day = target === now ? "오늘은" : /내일/.test(text) ? "내일은" : "모레는";
  const time = spokenTime(now);
  if (askTime && askDate) return `지금은 ${spokenDate(now)}, ${time}${ieyo(time)}.`;
  if (askTime) return `지금은 ${time}${ieyo(time)}.`;
  if (/요일/.test(text) && !/며칠|날짜/.test(text)) return `${day} ${WEEKDAYS[target.getDay()]}요일이에요.`;
  return `${day} ${spokenDate(target)}이에요.`;
}
