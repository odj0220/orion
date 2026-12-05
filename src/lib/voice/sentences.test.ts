import { describe, expect, it } from "vitest";

import { cleanForSpeech, createSentenceSplitter } from "./sentences";

describe("cleanForSpeech", () => {
  it("마크다운·이모지·목록 기호를 지운다", () => {
    expect(cleanForSpeech("## 제목\n- **굵게** 말해요 😀\n1. [링크](https://x.y) `코드`")).toBe(
      "제목\n굵게 말해요 \n링크 코드",
    );
  });

  it("TTS가 못 읽는 다른 문자(한자·가나·키릴 등)를 지운다", () => {
    expect(cleanForSpeech("안녕하세요 你好 こんにちは привет")).toBe("안녕하세요");
  });
});

describe("문장 분리 (스트리밍)", () => {
  it("조각이 들어오는 대로 완성된 문장만 내보낸다", () => {
    const s = createSentenceSplitter();
    expect(s.push("안녕하세요. 오늘")).toEqual(["안녕하세요."]);
    expect(s.push("은 맑아요! 내일은")).toEqual(["오늘은 맑아요!"]);
    expect(s.push(" 비가 와요")).toEqual([]);
    expect(s.flush()).toEqual(["내일은 비가 와요"]);
  });

  it("줄바꿈도 문장 경계로 본다", () => {
    const s = createSentenceSplitter();
    expect(s.push("첫째 줄\n둘째 줄\n")).toEqual(["첫째 줄", "둘째 줄"]);
  });

  it("소수점은 자르지 않는다", () => {
    const s = createSentenceSplitter();
    expect([...s.push("지금 3.5도예요. "), ...s.flush()]).toEqual(["지금 3.5도예요."]);
  });
});
