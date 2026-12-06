/**
 * 알림 시간 계산·표시 (맥의 로컬 시간대 기준).
 * LLM은 날짜 계산을 자주 틀리므로, 달력 표를 주고 날짜를 "고르게" 한 뒤 실제 계산은 여기서 한다.
 */

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** LLM 프롬프트용: 지금 시각 + 앞으로 14일 달력 */
export function calendarContext(now = new Date()): string {
  const names = ["오늘", "내일", "모레", "글피"];
  const lines = [`지금: ${ymd(now)} (${WEEKDAYS[now.getDay()]}) ${pad(now.getHours())}:${pad(now.getMinutes())}`, "달력:"];
  for (let i = 0; i < 14; i++) {
    const d = addDays(now, i);
    lines.push(`- ${ymd(d)} (${WEEKDAYS[d.getDay()]})${names[i] ? ` = ${names[i]}` : ""}`);
  }
  return lines.join("\n");
}

export interface WhenSpec {
  /** "30분 뒤", "2시간 뒤" 같은 상대 시간 (분) */
  relative_minutes?: number | null;
  /** YYYY-MM-DD (달력에서 고른 날짜) */
  date?: string | null;
  /** HH:MM 24시간제 */
  time?: string | null;
  /** 오전/오후가 정해진 시각 (아침 알람, "오전 7시"): 지났으면 오후로 바꾸지 않고 내일로 */
  keep_hour?: boolean;
}

/**
 * 알림 시각(ms)을 계산한다. 계산할 수 없으면 null.
 * 날짜 없이 시간만 있고 이미 지난 시각이면: 12시 이전 시각은 오후로 보고, 그래도 지났으면 내일로.
 */
export function resolveDue(when: WhenSpec, now = new Date()): number | null {
  if (when.relative_minutes && when.relative_minutes > 0) {
    return now.getTime() + Math.round(when.relative_minutes) * 60_000;
  }

  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(when.time ?? "");
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when.date ?? "");
  if (!timeMatch && !dateMatch) return null;

  const hour = timeMatch ? Number(timeMatch[1]) : 9; // 날짜만 있으면 오전 9시
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  if (hour > 23 || minute > 59) return null;

  const base = dateMatch
    ? new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]))
    : startOfDay(now);
  let due = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute);

  if (!dateMatch && due.getTime() <= now.getTime()) {
    if (hour < 12 && !when.keep_hour) due = new Date(due.getTime() + 12 * 3600_000);
    if (due.getTime() <= now.getTime()) due = addDays(due, 1);
  }
  return due.getTime();
}

/** "오늘 오후 3시", "내일 오전 9시 30분", "12월 7일 (월) 오후 2시" */
export function formatDue(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const dayDiff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86_400_000);
  const day =
    ["오늘", "내일", "모레"][dayDiff] ?? `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
  const h = d.getHours();
  const ampm = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const min = d.getMinutes() ? ` ${d.getMinutes()}분` : "";
  return `${dayDiff < 0 ? `${d.getMonth() + 1}월 ${d.getDate()}일` : day} ${ampm} ${h12}시${min}`;
}

/**
 * "다음주 월요일", "이번 주 금요일", "다다음주 수요일", "토요일" → YYYY-MM-DD (주는 월요일 시작).
 * 작은 모델이 요일 계산을 자주 틀리므로 말에 요일이 있으면 코드로 정한다. 없으면 null.
 */
export function weekdayDate(text: string, now = new Date()): string | null {
  const m = /(?:(다다음|다음|이번)\s*주\s*)?([월화수목금토일])\s*요일/.exec(text);
  if (!m) return null;
  const target = WEEKDAYS.indexOf(m[2]);
  const mondayOffset = (now.getDay() + 6) % 7; // 오늘이 이번 주 월요일로부터 며칠째인지
  const targetOffset = (target + 6) % 7;
  if (m[1]) {
    const weeks = { 이번: 0, 다음: 1, 다다음: 2 }[m[1]] ?? 0;
    return ymd(addDays(now, weeks * 7 + targetOffset - mondayOffset));
  }
  // 요일만: 오늘 이후로 가장 가까운 그 요일 (오늘이면 오늘)
  return ymd(addDays(now, (targetOffset - mondayOffset + 7) % 7));
}
