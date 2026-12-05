import { describe, expect, it } from "vitest";

import { containsWakeWord, detectWakeWord, soundsLikeWakeWord } from "./wake-word";

/** 평소(음악 없음) 호출 규칙: "오리온" 한 마디일 때만 깨어난다 */
const wakes = (t: string) => {
  const w = detectWakeWord(t);
  return w.woke && !w.command;
};

describe("호출어 — 평소", () => {
  it.each(["오리온", "오리온.", "오리온!", " 오리온? ", "오리 온", "오리옹", "Orion"])("%s → 호출", (t) => {
    expect(wakes(t)).toBe(true);
  });

  it.each(["어리온", "오리원", "우리온", "오리오", "고리온", "오디온", "올리온?", "운이 온", "운이온"])(
    "비슷한 3음절 %s → 호출 (Whisper 오인식 대응)",
    (t) => expect(wakes(t)).toBe(true),
  );

  it.each([
    ["뒤에 명령이 붙음", "오리온 내일 날씨 알려줘"],
    ["뒤에 말이 붙음", "오리온 이리 와"],
    ["부르는 꼬리", "오리온아"],
    ["앞에 말이 붙음", "야 오리온"],
    ["반복", "오리온 오리온"],
    ["존칭", "오리온님"],
  ])("%s: %s → 무시", (_, t) => expect(wakes(t)).toBe(false));

  it.each(["우리언", "우리원", "오늘은", "어디야", "우리는", "그리운", "모르는", "오리", "우리", "오른쪽", "아이온", "이빙고"])("%s → 무시", (t) => {
    expect(wakes(t)).toBe(false);
  });

  it("뒤에 붙은 말은 command로 돌려준다", () => {
    expect(detectWakeWord("오리온, 불 꺼줘")).toEqual({ woke: true, command: "불 꺼줘" });
  });
});

describe("호출어 — 음악 재생 중 (문장 어디든)", () => {
  it.each(["사랑해 오리온 너를", "그땐 어리온 그랬지", "오리원", "가사 중간에 오리온이"])("%s → 호출", (t) => {
    expect(containsWakeWord(t)).toBe(true);
  });

  it.each(["우리 언제 만나", "너의 모든 순간", "오리가 날아", "돌아온 너"])("%s → 무시", (t) => {
    expect(containsWakeWord(t)).toBe(false);
  });
});

describe("soundsLikeWakeWord", () => {
  it("3음절이 아니면 비슷해도 아니다", () => {
    expect(soundsLikeWakeWord("오리온이")).toBe(false);
    expect(soundsLikeWakeWord("오리")).toBe(false);
  });
});

import { wakeCloseness } from "./wake-word";

describe("진단용 가까움", () => {
  it("음절 수와 가장 가까운 자모 차이", () => {
    expect(wakeCloseness("오리온")).toEqual({ syllables: 3, distance: 0 });
    expect(wakeCloseness("리온")).toEqual({ syllables: 2, distance: 2 });
    expect(wakeCloseness("저 오리옹 봐")).toEqual({ syllables: 5, distance: 1 });
  });
});

describe("받아적기 실제 사례", () => {
  it("\"오늘\"은 호출이 아니다, 음악 중에도 \"운이 온\"은 가사로 본다", () => {
    expect(detectWakeWord("오늘")).toEqual({ woke: false, command: "" });
    expect(detectWakeWord("운이 온다")).toMatchObject({ woke: true, command: "다" });
    expect(containsWakeWord("행운이 온다")).toBe(false);
  });
});
