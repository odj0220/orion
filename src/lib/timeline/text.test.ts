import { describe, expect, it } from "vitest";

import { isTimelineQuestion } from "./intent";
import { placeLabel, visitText } from "./text";

const v = {
  start: new Date(2025, 7, 2, 10, 0).getTime(),
  end: new Date(2025, 7, 2, 13, 30).getTime(),
  name: "경포해변",
  address: "강원 강릉시 창해로 514",
  category: "여행 > 관광,명소 > 해수욕장,해변",
  semanticType: null,
};

describe("머문 곳 문장", () => {
  it("날짜·시간·머문 시간·장소·분류·주소", () => {
    expect(visitText(v)).toBe("2025년 8월 2일 (토) 오전 10시부터 3시간 30분 동안 경포해변 (관광,명소 > 해수욕장,해변, 강원 강릉시 창해로 514)");
  });

  it("집·회사는 이름 대신 표시", () => {
    expect(placeLabel({ ...v, semanticType: "HOME" })).toBe("집");
    expect(placeLabel({ ...v, semanticType: "INFERRED_WORK" })).toBe("회사");
    expect(placeLabel({ ...v, name: null })).toBe("강원 강릉시 창해로 514");
    expect(placeLabel({ ...v, name: null, address: null })).toBe("이름 모를 곳");
  });
});

describe("위치 기록 질문인지", () => {
  it.each(["작년 여름에 어디 갔었지?", "지난달 병원 언제 갔어?", "이번 달 카페 몇 번 갔어?", "어제 어디 있었어?", "주말에 어디 놀러 갔지"])(
    "%s → 예",
    (t) => expect(isTimelineQuestion(t)).toBe(true),
  );
  it.each(["오늘 날씨 어때?", "음악 틀어줘", "내일 3시에 치과 알려줘", "어디야?"])("%s → 아니오", (t) => {
    expect(isTimelineQuestion(t)).toBe(false);
  });
});

import { placeWords } from "./intent";

describe("질문 속 장소 낱말", () => {
  it.each([
    ["병원 언제 갔었지?", ["병원"]],
    ["지난달 스타벅스 몇 번 갔어?", ["스타벅스"]],
    ["작년 여름에 바다 어디 갔었지", ["바다"]],
    ["3월에 카페에서 뭐 했지 어디 갔었어", ["카페"]],
    ["어제 어디 있었어?", []],
  ])("%s → %j", (t, words) => {
    expect(placeWords(t).filter((w) => w.length >= 2)).toEqual(words.filter((w) => w.length >= 2));
  });
});

describe("장소 낱말: 요청하는 말과 \"여행\"은 빼기", () => {
  it("일본 여행 언제 갔었는지 확인해 줘", async () => {
    const { placeWords } = await import("./intent");
    expect(placeWords("일본 여행 언제 갔었는지 확인해 줘")).toEqual(["일본"]);
    expect(placeWords("병원 언제 갔는지 알려줘")).toEqual(["병원"]);
  });
});

describe("위치 질문 관문: 여러 말투", () => {
  it.each(["일본 갔던 거 언제였지?", "마지막으로 치과 간 게 언제야?", "부산 다녀온 날 언제야?"])("%s", (q) => {
    expect(isTimelineQuestion(q)).toBe(true);
  });
  it.each(["내일 어디 갈까?", "간식 먹을래", "이거 간단하게 해줘"])("%s → 아님", (q) => {
    expect(isTimelineQuestion(q)).toBe(false);
  });
});
