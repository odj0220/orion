import { describe, expect, it } from "vitest";

import { handleClockIntent } from "./time";

// 2026-12-05 (토) 오후 3시 7분
const now = new Date(2026, 11, 5, 15, 7);

describe("시각·날짜 질문", () => {
  it.each([
    ["지금 몇 시야?", "지금은 오후 3시 7분이에요."],
    ["지금 시간이랑 날짜 알려줘", "지금은 12월 5일 토요일, 오후 3시 7분이에요."],
    ["오늘 며칠이야?", "오늘은 12월 5일 토요일이에요."],
    ["오늘 무슨 요일이야?", "오늘은 토요일이에요."],
    ["내일 무슨 요일이야?", "내일은 일요일이에요."],
    ["모레 며칠이야?", "모레는 12월 7일 월요일이에요."],
  ])("%s → %s", (t, reply) => {
    expect(handleClockIntent(t, now)).toBe(reply);
  });

  it("새벽/저녁 표현", () => {
    expect(handleClockIntent("몇 시야", new Date(2026, 11, 5, 2, 0))).toBe("지금은 새벽 2시예요.");
    expect(handleClockIntent("몇 시야", new Date(2026, 11, 5, 19, 30))).toBe("지금은 저녁 7시 30분이에요.");
  });

  it.each(["내일 몇 시에 약속 있어?", "3시에 알려줘", "오늘 날씨 어때?"])("%s → 시계 질문 아님", (t) => {
    expect(handleClockIntent(t, now)).toBeNull();
  });
});
