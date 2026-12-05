import "server-only";

import { chatJson } from "@/lib/llm/ollama";

/**
 * 호출 뒤에 들어온 말이 Orion에게 한 요청인지 판별한다.
 * 가족 대화 중에 잘못 호출되는 일이 있다 → 일상 대화("야!", "숙제 안 했어?")는 조용히 무시한다.
 * (소유자 요청, 2026-12-04)
 */

const PROMPT = `너는 음성 비서 "오리온"의 판별기야. 비서를 부른 직후 마이크에 들어온 말이 비서에게 하는 요청인지 판단해.
- 요청이다: 질문, 정보 요청, 부탁, 명령 ("오늘 뭐 하지?", "재밌는 얘기 해줘", "이순신이 누구야?", "고마워")
- 요청이 아니다: 가족끼리 하는 말, 꾸중, 혼잣말, 감탄사, 이름 부르기, 뜻이 통하지 않는 말
  ("야!", "숙제 안 했어?", "빨리 와", "엄마 이거 봐", "너 왜 그래")
JSON으로만 답해: {"request": true 또는 false}`;

/** 받아적기가 깨졌거나 너무 짧으면 판별할 것도 없이 무시 */
function obviouslyNotRequest(text: string): boolean {
  if (/�/.test(text)) return true;
  const hangul = text.replace(/[^가-힣a-zA-Z0-9]/g, "");
  return hangul.length < 2;
}

export async function isIntendedRequest(text: string): Promise<boolean> {
  if (obviouslyNotRequest(text)) return false;
  try {
    const r = await chatJson<{ request: boolean }>(
      [
        { role: "system", content: PROMPT },
        { role: "user", content: text },
      ],
      { type: "object", properties: { request: { type: "boolean" } }, required: ["request"] },
    );
    return r.request !== false;
  } catch (err) {
    console.error("[intended]", err);
    return true; // 판별이 안 되면 평소처럼 대답
  }
}
