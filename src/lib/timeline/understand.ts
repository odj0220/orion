import "server-only";

import { chatJson } from "@/lib/llm/ollama";

/**
 * 위치 기록 질문의 뜻을 로컬 모델이 JSON으로 뽑는다 ("일본 여행 언제 갔지?" → 장소: 일본, 나라, 언제).
 * 모델은 뜻만 정하고, 기간 계산·검색·횟수 세기는 코드가 한다. 질문만 보내고 위치 기록은 보내지 않는다.
 */

export interface Understood {
  /** 사용자가 가리킨 장소나 장소 종류 ("일본", "병원", "카페", "스타벅스"). 특정하지 않았으면 null */
  place: string | null;
  /** place가 나라(또는 "해외")인지 */
  country: boolean;
  /** 질문 속 기간 표현을 그대로 ("작년 여름", "이번 달"). 없으면 null */
  period: string | null;
  ask: "when" | "count" | "where" | "other";
}

const PROMPT = `너는 위치 기록 검색을 돕는다. 사용자의 질문을 보고 JSON으로만 답해.
- place: 사용자가 묻는 장소나 장소 종류를 짧은 명사 하나로. 나라·도시·가게 이름("일본", "부산", "스타벅스") 또는 종류("병원", "카페", "치과", "공원", "바다").
  "여행", "놀러", "데이트", "외출"처럼 장소가 아닌 말은 place가 아니다. 특정 장소를 묻지 않으면 null.
- country: place가 나라 이름이거나 "해외"면 true
- period: 질문에 있는 기간 표현을 그대로 ("작년 여름", "이번 달", "지난주", "3월"). 없으면 null
- ask: "when"(언제), "count"(몇 번·얼마나 자주), "where"(어디 갔는지), 그 밖은 "other"

예시
"일본 여행 언제 갔었는지 확인해 줘" → {"place":"일본","country":true,"period":null,"ask":"when"}
"이번 달 카페 몇 번 갔어?" → {"place":"카페","country":false,"period":"이번 달","ask":"count"}
"작년 여름에 어디 놀러 갔었어?" → {"place":null,"country":false,"period":"작년 여름","ask":"where"}
"마지막으로 치과 간 게 언제야?" → {"place":"치과","country":false,"period":null,"ask":"when"}`;

const SCHEMA = {
  type: "object",
  properties: {
    place: { type: ["string", "null"] },
    country: { type: "boolean" },
    period: { type: ["string", "null"] },
    ask: { type: "string", enum: ["when", "count", "where", "other"] },
  },
  required: ["place", "country", "period", "ask"],
};

export async function understandQuestion(text: string): Promise<Understood> {
  const u = await chatJson<Understood>(
    [
      { role: "system", content: PROMPT },
      { role: "user", content: text },
    ],
    SCHEMA,
  );
  const place = u.place?.trim() || null;
  return {
    place: place && !/^(?:여행|놀러|데이트|외출|어디|장소)$/.test(place) ? place : null,
    country: Boolean(u.country && place),
    period: u.period?.trim() || null,
    ask: ["when", "count", "where", "other"].includes(u.ask) ? u.ask : "other",
  };
}
