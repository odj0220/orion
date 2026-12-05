/**
 * 질문 속 기간 → [from, to) (ms, 맥의 로컬 시간대). 없으면 null.
 * "오늘", "어제", "그저께", "이번 주", "지난주", "이번 달", "지난달", "올해", "작년", "3월", "작년 8월", "여름", "작년 겨울", "주말"
 */

export interface Range {
  from: number;
  to: number;
  label: string;
}

const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();

export function parseRange(text: string, now = new Date()): Range | null {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const t = text.replace(/\s+/g, " ");
  const yearOffset = /재작년/.test(t) ? -2 : /작년|지난\s?해/.test(t) ? -1 : 0;
  const yy = y + yearOffset;

  if (/그저께|그제/.test(t)) return { from: day(y, m, d - 2), to: day(y, m, d - 1), label: "그저께" };
  if (/어제/.test(t)) return { from: day(y, m, d - 1), to: day(y, m, d), label: "어제" };
  if (/오늘/.test(t)) return { from: day(y, m, d), to: day(y, m, d + 1), label: "오늘" };

  const monday = d - ((now.getDay() + 6) % 7);
  if (/지난\s?주말/.test(t)) return { from: day(y, m, monday - 2), to: day(y, m, monday), label: "지난 주말" };
  if (/이번\s?주말|주말/.test(t) && !/주말마다/.test(t)) return { from: day(y, m, monday + 5), to: day(y, m, monday + 7), label: "이번 주말" };
  if (/지난\s?주|저번\s?주/.test(t)) return { from: day(y, m, monday - 7), to: day(y, m, monday), label: "지난주" };
  if (/이번\s?주/.test(t)) return { from: day(y, m, monday), to: day(y, m, monday + 7), label: "이번 주" };
  if (/지난\s?달|저번\s?달/.test(t)) return { from: day(y, m - 1, 1), to: day(y, m, 1), label: "지난달" };
  if (/이번\s?달/.test(t)) return { from: day(y, m, 1), to: day(y, m + 1, 1), label: "이번 달" };

  const month = /(1[0-2]|[1-9])\s?월/.exec(t);
  if (month) {
    const mm = Number(month[1]) - 1;
    // 연도를 말하지 않았는데 아직 오지 않은 달이면 작년
    const year = yearOffset ? yy : mm > m ? y - 1 : y;
    return { from: day(year, mm, 1), to: day(year, mm + 1, 1), label: `${year}년 ${mm + 1}월` };
  }

  const seasons: [RegExp, number, number, string][] = [
    [/봄/, 2, 5, "봄"],
    [/여름/, 5, 8, "여름"],
    [/가을/, 8, 11, "가을"],
  ];
  for (const [re, start, end, name] of seasons) {
    if (re.test(t)) {
      const year = yearOffset ? yy : start > m ? y - 1 : y;
      return { from: day(year, start, 1), to: day(year, end, 1), label: `${year}년 ${name}` };
    }
  }
  if (/겨울/.test(t)) {
    // 겨울 = 12월 ~ 다음 해 2월. "작년 겨울"은 작년 12월부터
    const startYear = yearOffset ? yy : m >= 11 ? y : y - 1;
    return { from: day(startYear, 11, 1), to: day(startYear + 1, 2, 1), label: `${startYear}년 겨울` };
  }
  if (yearOffset) return { from: day(yy, 0, 1), to: day(yy + 1, 0, 1), label: `${yy}년` };
  if (/올해|금년/.test(t)) return { from: day(y, 0, 1), to: day(y + 1, 0, 1), label: `${y}년` };
  if (/요즘|요새|최근/.test(t)) return { from: day(y, m, d - 30), to: day(y, m, d + 1), label: "최근 한 달" };
  return null;
}
