import "server-only";

import type { ChatMessage } from "@/types/chat";

const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://localhost:11434";

export function getModel(): string {
  const model = process.env.OLLAMA_MODEL;
  if (!model) {
    throw new Error("OLLAMA_MODEL이 설정되지 않았습니다. .env.local을 확인하세요.");
  }
  return model;
}

interface OllamaChatChunk {
  message?: { role: string; content: string };
  done: boolean;
  error?: string;
}

/**
 * Ollama /api/chat 을 스트리밍으로 호출해 텍스트 조각을 순서대로 내보낸다.
 * Ollama는 줄 단위 JSON(NDJSON)으로 응답한다.
 */
export async function* streamChat(
  messages: ChatMessage[],
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const res = await fetch(`${OLLAMA_HOST}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // keep_alive: 음성 응답이 늦지 않게 모델을 메모리에 계속 올려둔다 (기본 5분 후 내려감)
    body: JSON.stringify({ model: getModel(), messages, stream: true, keep_alive: "24h" }),
    signal,
  });

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Ollama 요청 실패 (${res.status}): ${detail}`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;

    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;

      const chunk = JSON.parse(line) as OllamaChatChunk;
      if (chunk.error) throw new Error(`Ollama 오류: ${chunk.error}`);
      if (chunk.message?.content) yield chunk.message.content;
      if (chunk.done) return;
    }
  }
}

/**
 * 스트리밍 없이 JSON으로 답을 받는다 (Ollama structured outputs: format에 JSON 스키마).
 * 장기 기억 추출처럼 사람에게 보여주지 않는 내부 작업용.
 */
export async function chatJson<T>(messages: ChatMessage[], schema: object): Promise<T> {
  const res = await fetch(`${OLLAMA_HOST}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: getModel(),
      messages,
      stream: false,
      format: schema,
      keep_alive: "24h",
      options: { temperature: 0 },
    }),
  });
  if (!res.ok) {
    throw new Error(`Ollama 요청 실패 (${res.status}): ${await res.text().catch(() => "")}`);
  }
  const data = (await res.json()) as { message?: { content?: string } };
  return JSON.parse(data.message?.content ?? "{}") as T;
}
