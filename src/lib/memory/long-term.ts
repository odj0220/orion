import "server-only";

import { getDb } from "@/lib/db";
import { chatJson } from "@/lib/llm/ollama";
import type { Memory } from "@/types/memory";

/** 시스템 프롬프트에 넣을 최대 기억 수 (많아지면 검색 기반으로 바꿀 것) */
const MAX_IN_PROMPT = 60;

export function listMemories(): Memory[] {
  return getDb()
    .prepare("SELECT id, content, created_at AS createdAt FROM memories ORDER BY id DESC")
    .all() as unknown as Memory[];
}

export function addMemory(content: string, sourceConversationId: number | null = null): number {
  const result = getDb()
    .prepare("INSERT INTO memories (content, source_conversation_id, created_at) VALUES (?, ?, ?)")
    .run(content.trim(), sourceConversationId, Date.now());
  return Number(result.lastInsertRowid);
}

export function deleteMemory(id: number): boolean {
  return getDb().prepare("DELETE FROM memories WHERE id = ?").run(id).changes > 0;
}

/** 기본 시스템 프롬프트 뒤에 "알고 있는 사실"을 붙인다 */
export function withMemories(systemPrompt: string): string {
  const memories = listMemories().slice(0, MAX_IN_PROMPT).reverse();
  if (memories.length === 0) return systemPrompt;
  return [
    systemPrompt,
    "",
    "아래는 네가 사용자에 대해 기억하고 있는 사실이야. 관련 있을 때만 자연스럽게 활용하고, 목록을 그대로 읽지는 마.",
    ...memories.map((m) => `- ${m.content}`),
  ].join("\n");
}

const EXTRACT_PROMPT = `너는 개인 비서의 장기 기억을 관리하는 역할이야.
현재 저장된 기억 목록과 사용자가 방금 한 말을 보고, 기억을 어떻게 바꿀지 JSON으로만 답해.

규칙:
- add: 오래 기억할 가치가 있는 사용자에 대한 새 사실만 넣어. 예: 이름, 가족, 반려동물, 직업, 사는 곳, 건강, 취향, 습관, 반복되는 일정, 중요한 날짜.
- 각 항목은 "사용자는 ~" 또는 "사용자의 ~" 형태의 짧은 한 문장으로 써.
- 이미 같은 내용이 기억에 있으면 넣지 마.
- 사용자가 예전과 다른 사실을 말하면(예: 이사, 바뀐 취향) 옛 기억의 id를 remove에 넣고 새 사실을 add에 넣어.
- 사용자가 잊어달라고 하면 해당 기억의 id를 remove에 넣어.
- 질문, 인사, 잡담, 한 번뿐인 요청(예: "저녁 메뉴 추천해줘")은 기억하지 마.
- 확실하지 않으면 아무것도 하지 마. 바꿀 게 없으면 두 배열 모두 비워.`;

const SCHEMA = {
  type: "object",
  properties: {
    add: { type: "array", items: { type: "string" } },
    remove: { type: "array", items: { type: "integer" } },
  },
  required: ["add", "remove"],
};

/**
 * 사용자 발언에서 장기 기억을 추출해 반영한다. 답변이 끝난 뒤(after) 백그라운드에서 호출.
 * 반환: 실제로 바뀐 내용 (로그/테스트용)
 */
export async function updateMemoriesFrom(
  userMessage: string,
  conversationId: number | null,
): Promise<{ added: string[]; removed: number[] }> {
  const existing = listMemories();
  const memoryList = existing.length ? existing.map((m) => `${m.id}: ${m.content}`).join("\n") : "(없음)";

  const { add = [], remove = [] } = await chatJson<{ add?: string[]; remove?: number[] }>(
    [
      { role: "system", content: EXTRACT_PROMPT },
      { role: "user", content: `[현재 기억]\n${memoryList}\n\n[사용자가 방금 한 말]\n${userMessage}` },
    ],
    SCHEMA,
  );

  const existingIds = new Set(existing.map((m) => m.id));
  const existingTexts = new Set(existing.map((m) => m.content));
  const removed = remove.filter((id) => existingIds.has(id) && deleteMemory(id));
  const added = add
    .map((text) => text.trim())
    .filter((text) => text && !existingTexts.has(text))
    .slice(0, 5);
  added.forEach((text) => addMemory(text, conversationId));

  if (added.length || removed.length) {
    console.log("[memory]", { added, removed });
  }
  return { added, removed };
}
