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

export function handleClockIntent(text: string, now = new Date()): string | null {
  if (NOT_CLOCK.test(text)) return null;
  const askTime = TIME_Q.test(text);
  const askDate = DATE_Q.test(text);
  if (!askTime && !askDate) return null;

  const target = /내일/.test(text) ? new Date(now.getTime() + 86_400_000) : /모레/.test(text) ? new Date(now.getTime() + 2 * 86_400_000) : now;
  const day = target === now ? "오늘" : /내일/.test(text) ? "내일" : "모레";
  if (askTime && askDate) return `지금은 ${spokenDate(now)}, ${spokenTime(now)}이에요.`;
  if (askTime) return `지금은 ${spokenTime(now)}이에요.`;
  if (/요일/.test(text) && !/며칠|날짜/.test(text)) return `${day}은 ${WEEKDAYS[target.getDay()]}요일이에요.`;
  return `${day}은 ${spokenDate(target)}이에요.`;
}
