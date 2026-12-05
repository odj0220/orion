import "server-only";

import type { ChatMessage } from "@/types/chat";

/**
 * Google Gemini + 구글 검색 그라운딩 — 최신 정보가 필요하거나 로컬 모델이 모를 때만 쓴다.
 * CLAUDE.md의 LLM 원칙 예외 (소유자 결정, 2026-12-04). 보내는 것: 질문 + 최근 대화 몇 마디뿐
 * (장기 기억·일정 등 개인 정보는 보내지 않는다).
 */

const API = "https://generativelanguage.googleapis.com/v1beta/models";

export function geminiEnabled(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

/** 검색 도구가 할당량 문제로 막혔으면 한동안 검색 없이 부른다 (1시간 뒤 다시 시도) */
let searchBlockedUntil = 0;

function instruction(voice: boolean, search: boolean): string {
  const now = new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "full", timeStyle: "short" });
  return [
    "너는 개인 비서 Orion이야. 한국어 해요체로 대답해.",
    `지금은 ${now}, 사용자는 서울에 살아.`,
    search
      ? "필요하면 구글 검색으로 최신 정보를 확인하고, 확인한 사실만 말해."
      : "지금은 검색을 쓸 수 없어. 아는 범위에서만 대답하고, 오늘 뉴스·현재 시세처럼 최신 정보가 필요한 건 지금은 확인할 수 없다고 솔직히 말해.",
    voice
      ? "답변은 소리 내어 읽히니 마크다운·목록·이모지·링크 없이 말하듯 두세 문장으로 핵심만."
      : "답변은 짧고 핵심만. 마크다운은 최소한으로.",
  ].join(" ");
}

/** recent: 최근 대화 (마지막이 사용자의 질문) */
export async function askGemini(recent: ChatMessage[], voice: boolean, signal?: AbortSignal): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY가 없습니다.");
  const model = process.env.GEMINI_MODEL || "gemini-flash-latest";

  const contents = recent
    .filter((m) => m.role !== "system" && m.content.trim())
    .slice(-6)
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));

  const call = (search: boolean) =>
    fetch(`${API}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instruction(voice, search) }] },
        contents,
        ...(search ? { tools: [{ google_search: {} }] } : {}),
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
    });

  let res = Date.now() < searchBlockedUntil ? null : await call(true);
  if (!res || res.status === 429) {
    if (res) {
      console.warn("[gemini] 검색 도구 할당량 없음(429) — 1시간 동안 검색 없이 대답");
      searchBlockedUntil = Date.now() + 60 * 60_000;
    }
    res = await call(false);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini 응답이 비었습니다.");
  return text;
}
