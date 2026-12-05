import { describe, expect, it } from "vitest";

import { countAnswer, dayDigest, spokenDay, tidyReply, whenAnswer } from "./answer";

const now = new Date(2026, 11, 5, 15, 0); // 2026-12-05 (토)
const v = (y: number, m: number, d: number, h: number, min: number, name: string, extra: object = {}) => ({
  start: new Date(y, m - 1, d, h).getTime(),
  end: new Date(y, m - 1, d, h).getTime() + min * 60_000,
  name,
  address: null,
  category: null,
  semanticType: null,
  ...extra,
});

describe("날짜 말하기", () => {
  it("올해는 연도 없이, 다른 해는 연도와 함께", () => {
    expect(spokenDay(new Date(2026, 10, 24).getTime(), now)).toBe("11월 24일 화요일");
    expect(spokenDay(new Date(2025, 6, 7).getTime(), now)).toBe("2025년 7월 7일 월요일");
  });
});

describe("언제 / 몇 번", () => {
  const visits = [v(2026, 12, 1, 10, 40, "가나치과"), v(2026, 11, 10, 9, 30, "다라의원"), v(2026, 11, 10, 15, 20, "다라의원"), v(2026, 11, 3, 9, 30, "가나치과")];

  it("가장 최근 날짜와 장소, 그 전 날짜들", () => {
    expect(whenAnswer(visits, "병원", null, now)).toBe(
      "병원은 가장 최근에 12월 1일 화요일에 갔어요 (가나치과). 그 전에는 11월 10일, 11월 3일에도 갔어요.",
    );
  });

  it("같은 날 두 번은 한 번으로 센다", () => {
    expect(countAnswer(visits, "병원", "지난달", now)).toBe("지난달 병원은 3번 갔어요. 가장 최근은 12월 1일 화요일이에요.");
  });

  it("기록이 없으면 없다고", () => {
    expect(whenAnswer([], "치과", "이번 달", now)).toBe("이번 달에는 치과에 간 기록이 없어요.");
    expect(countAnswer([], "카페", null, now)).toBe("기록상 카페에 간 기록이 없어요.");
  });
});

describe("요약용 날짜별 묶음", () => {
  it("집·짧게 들른 곳·지하철역은 빼고 날짜별로", () => {
    expect(
      dayDigest(
        [
          v(2026, 11, 16, 9, 600, "우리집", { semanticType: "HOME" }),
          v(2026, 11, 16, 13, 75, "가나카페"),
          v(2026, 11, 16, 15, 8, "편의점"),
          v(2026, 11, 18, 10, 30, "가나역", { category: "교통,수송 > 지하철,전철" }),
          v(2026, 11, 18, 12, 120, "도서관"),
        ],
        now,
      ),
    ).toEqual(["11월 16일 월요일: 가나카페 1시간 15분", "11월 18일 수요일: 도서관 2시간"]);
  });
});

describe("대답 다듬기", () => {
  it("목록 기호·줄바꿈을 없애고 세 문장까지", () => {
    expect(tidyReply("방문한 날짜는 다음과 같아요:\n- 7월 3일\n- 8월 6일\n특히 공원을 자주 갔어요. 네 번째. 다섯 번째.")).toBe(
      "방문한 날짜는 다음과 같아요 7월 3일 8월 6일 특히 공원을 자주 갔어요. 네 번째. 다섯 번째.",
    );
  });
});

import { tripAnswer } from "./answer";

describe("나라 여행", () => {
  const day = (m: number, d: number, h = 12) => v(2026, m, d, h, 120, "x", { address: "일본" });
  it("이어진 날짜는 한 번의 여행", () => {
    expect(tripAnswer([day(4, 24), day(4, 25, 9), day(4, 25, 18), day(4, 26)], "일본", null, now)).toBe("일본은 4월 24일부터 26일까지 다녀왔어요.");
  });
  it("떨어진 날짜는 다른 여행", () => {
    expect(tripAnswer([day(4, 24), day(4, 25), day(8, 3)], "일본", null, now)).toBe("일본은 2번 다녀왔어요. 가장 최근은 8월 3일 월요일이었어요.");
  });
  it("없으면 없다고", () => {
    expect(tripAnswer([], "해외", "작년", now)).toBe("작년에는 해외에 다녀온 기록이 없어요.");
  });
});
