import "server-only";

import { askGemini, geminiEnabled } from "@/lib/llm/gemini";
import { streamChat } from "@/lib/llm/ollama";
import type { ChatMessage } from "@/types/chat";

/**
 * 대답 만들기: 평소엔 로컬 모델(Ollama), 최신 정보가 필요하거나 로컬 모델이 모르면 Gemini(검색).
 *  1) 말에 실시간 정보를 묻는 표현이 있으면 바로 Gemini
 *  2) 아니면 로컬 모델이 대답하되, 첫마디가 [검색] 이면 로컬을 멈추고 Gemini
 */

/** 최신 정보가 필요한 질문 (뉴스·주가·환율·스포츠 결과·검색 요청 등) */
const NEEDS_SEARCH =
  /검색|찾아\s*(?:봐|줘|볼래)|뉴스|소식|주가|주식|코스피|코스닥|나스닥|환율|비트코인|시세|경기\s*결과|몇\s*대\s*몇|이겼|졌어|최근|요즘|최신|요새|개봉|발매|출시|선거|대통령|물가|금리|순위/;

export const SEARCH_MARKER = "[검색]";

/** 로컬 모델에게 "모르면 [검색]이라고만 답하라"고 알려주는 지시 (Gemini가 켜져 있을 때만) */
export function withSearchHint(systemPrompt: string): string {
  if (!geminiEnabled()) return systemPrompt;
  return (
    systemPrompt +
    ` 최신 정보(뉴스·주가·경기 결과 등)가 필요하거나 확실히 모르는 사실을 물으면, 다른 말 없이 정확히 ${SEARCH_MARKER} 이라고만 답해.` +
    " 그러면 검색해서 대신 대답해 줄 거야."
  )
    // 검색이 가능하므로 "실시간 정보는 모른다고 말하라"는 지시는 뺀다
    .replace(/너는 인터넷 검색을 할 수 없어\.[^"]*?말해\./, "");
}

export type AnswerEvent = { type: "text"; text: string } | { type: "searching" };

/**
 * messages: 시스템 프롬프트(withSearchHint 적용) + 최근 대화. 마지막이 사용자의 말.
 * 텍스트 조각을 생성되는 대로 내보내고, Gemini로 넘어가기 직전에 searching 이벤트를 낸다.
 */
export async function* answer(
  messages: ChatMessage[],
  question: string,
  opts: { voice: boolean; signal?: AbortSignal },
): AsyncGenerator<AnswerEvent> {
  const recent = messages.filter((m) => m.role !== "system");

  async function* viaGemini(): AsyncGenerator<AnswerEvent> {
    yield { type: "searching" };
    try {
      yield { type: "text", text: await askGemini(recent, opts.voice, opts.signal) };
    } catch (err) {
      if (opts.signal?.aborted) return;
      console.error("[gemini]", err);
      // Gemini가 안 되면 로컬 모델로 대답 (검색 지시는 빼고)
      const plain = messages.map((m) =>
        m.role === "system" ? { ...m, content: m.content.split(" 최신 정보(뉴스")[0] } : m,
      );
      for await (const chunk of streamChat(plain, opts.signal)) yield { type: "text", text: chunk };
    }
  }

  if (geminiEnabled() && NEEDS_SEARCH.test(question)) {
    console.log("[answer] gemini (keyword)");
    yield* viaGemini();
    return;
  }

  // 로컬 모델: 첫마디가 [검색] 인지 볼 수 있을 만큼만 모았다가 내보낸다
  const local = new AbortController();
  const signal = opts.signal ? AbortSignal.any([opts.signal, local.signal]) : local.signal;
  let head = "";
  let decided = !geminiEnabled();
  for await (const chunk of streamChat(messages, signal)) {
    if (decided) {
      yield { type: "text", text: chunk };
      continue;
    }
    head += chunk;
    const trimmed = head.trimStart();
    if (trimmed.startsWith(SEARCH_MARKER) || trimmed.startsWith("[검")) {
      if (trimmed.length < SEARCH_MARKER.length && !trimmed.startsWith(SEARCH_MARKER)) continue;
      local.abort();
      console.log("[answer] gemini (local model asked)");
      yield* viaGemini();
      return;
    }
    if (trimmed.length >= SEARCH_MARKER.length || !SEARCH_MARKER.startsWith(trimmed)) {
      decided = true;
      yield { type: "text", text: head };
    }
  }
  if (!decided && head.trim()) yield { type: "text", text: head };
}
