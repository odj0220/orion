/** 머문 곳 한 건 → 검색·대답용 한국어 문장 */

export interface VisitLike {
  start: number;
  end: number;
  name: string | null;
  address: string | null;
  category: string | null;
  semanticType: string | null;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const SEMANTIC: Record<string, string> = {
  HOME: "집",
  INFERRED_HOME: "집",
  WORK: "회사",
  INFERRED_WORK: "회사",
  SEARCHED_ADDRESS: "검색한 장소",
};

function hm(d: Date): string {
  const h = d.getHours();
  const ampm = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${ampm} ${h12}시${d.getMinutes() ? ` ${d.getMinutes()}분` : ""}`;
}

function duration(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest >= 10 ? `${h}시간 ${rest}분` : `${h}시간`;
}

export function placeLabel(v: VisitLike): string {
  const semantic = v.semanticType ? SEMANTIC[v.semanticType] : null;
  if (semantic && (semantic === "집" || semantic === "회사")) return semantic;
  return v.name ?? v.address ?? "이름 모를 곳";
}

export function visitText(v: VisitLike): string {
  const s = new Date(v.start);
  const date = `${s.getFullYear()}년 ${s.getMonth() + 1}월 ${s.getDate()}일 (${WEEKDAYS[s.getDay()]})`;
  const extra = [v.category?.split(" > ").slice(-2).join(" > "), v.address].filter(Boolean).join(", ");
  return `${date} ${hm(s)}부터 ${duration(v.end - v.start)} 동안 ${placeLabel(v)}${extra ? ` (${extra})` : ""}`;
}
