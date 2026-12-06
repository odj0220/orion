import { describe, expect, it } from "vitest";

import { calendarContext, formatDue, resolveDue, weekdayDate, ymd } from "./time";

// 2026-12-05 (토) 오후 3시
const now = new Date(2026, 11, 5, 15, 0);
const at = (ms: number | null) => (ms === null ? null : new Date(ms));

describe("알림 시각 계산", () => {
  it("상대 시간 (30분 뒤)", () => {
    expect(resolveDue({ relative_minutes: 30 }, now)).toBe(now.getTime() + 30 * 60_000);
  });

  it("날짜 + 시간", () => {
    expect(at(resolveDue({ date: "2026-12-07", time: "14:30" }, now))).toEqual(new Date(2026, 11, 7, 14, 30));
  });

  it("날짜만 있으면 오전 9시", () => {
    expect(at(resolveDue({ date: "2026-12-07" }, now))).toEqual(new Date(2026, 11, 7, 9, 0));
  });

  it("시간만 있고 이미 지난 오전 시각이면 오후로 본다 (4시 → 오후 4시)", () => {
    expect(at(resolveDue({ time: "04:00" }, now))).toEqual(new Date(2026, 11, 5, 16, 0));
  });

  it("오후로 봐도 지났으면 내일", () => {
    expect(at(resolveDue({ time: "02:00" }, now))).toEqual(new Date(2026, 11, 6, 14, 0)); // 오후 2시도 지남 → 내일 오후 2시
    expect(at(resolveDue({ time: "13:00" }, now))).toEqual(new Date(2026, 11, 6, 13, 0));
  });

  it("잘못된 값은 null", () => {
    expect(resolveDue({}, now)).toBeNull();
    expect(resolveDue({ time: "25:00" }, now)).toBeNull();
  });
});

describe("알림 시각 말하기", () => {
  it.each([
    [new Date(2026, 11, 5, 18, 0), "오늘 오후 6시"],
    [new Date(2026, 11, 6, 9, 30), "내일 오전 9시 30분"],
    [new Date(2026, 11, 7, 12, 0), "모레 오후 12시"],
    [new Date(2026, 11, 10, 0, 0), "12월 10일 (목) 오전 12시"],
  ])("%s → %s", (d, text) => {
    expect(formatDue(d.getTime(), now)).toBe(text);
  });
});

describe("요일 → 날짜 (주는 월요일 시작)", () => {
  it.each([
    ["토요일", "2026-12-05"], // 오늘
    ["월요일", "2026-12-07"],
    ["이번 주 금요일", "2026-12-04"],
    ["다음주 월요일", "2026-12-07"],
    ["다음 주 수요일", "2026-12-09"],
    ["다다음주 수요일", "2026-12-16"],
  ])("%s → %s", (t, date) => {
    expect(weekdayDate(t, now)).toBe(date);
  });

  it("요일이 없으면 null", () => {
    expect(weekdayDate("내일 3시", now)).toBeNull();
  });
});

describe("LLM용 달력", () => {
  it("오늘·내일·모레 표시와 14일", () => {
    const c = calendarContext(now);
    expect(c).toContain("지금: 2026-12-05 (토) 15:00");
    expect(c).toContain("- 2026-12-06 (일) = 내일");
    expect(c.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(14);
    expect(ymd(now)).toBe("2026-12-05");
  });
});

describe("resolveDue keep_hour", () => {
  const morning = new Date(2026, 11, 6, 10, 15);
  it("오전/오후가 안 정해진 지난 시각은 오후로", () => {
    expect(new Date(resolveDue({ time: "06:30" }, morning)!)).toEqual(new Date(2026, 11, 6, 18, 30));
  });
  it("아침 알람은 내일 아침으로", () => {
    expect(new Date(resolveDue({ time: "06:30", keep_hour: true }, morning)!)).toEqual(new Date(2026, 11, 7, 6, 30));
  });
});
