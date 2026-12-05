import "server-only";

import { getDb } from "@/lib/db";
import type { ChatMessage, Conversation, StoredMessage } from "@/types/chat";

/** LLM에 맥락으로 넘길 최근 메시지 수 */
export const CONTEXT_MESSAGES = 20;
/** 음성: 마지막 대화 후 이 시간 안에 다시 부르면 같은 대화로 이어간다 */
export const VOICE_SESSION_MS = 10 * 60 * 1000;

type Channel = Conversation["channel"];

function makeTitle(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 40 ? oneLine.slice(0, 40) + "…" : oneLine;
}

export function createConversation(channel: Channel, firstMessage: string): number {
  const now = Date.now();
  const result = getDb()
    .prepare("INSERT INTO conversations (channel, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(channel, makeTitle(firstMessage), now, now);
  return Number(result.lastInsertRowid);
}

export function conversationExists(id: number): boolean {
  return getDb().prepare("SELECT 1 FROM conversations WHERE id = ?").get(id) !== undefined;
}

export function addMessage(conversationId: number, role: StoredMessage["role"], content: string): void {
  const db = getDb();
  const now = Date.now();
  db.prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)").run(
    conversationId,
    role,
    content,
    now,
  );
  db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(now, conversationId);
}

/** 최근 메시지를 오래된 순서로 (LLM 맥락용) */
export function getRecentMessages(conversationId: number, limit = CONTEXT_MESSAGES): ChatMessage[] {
  const rows = getDb()
    .prepare(
      `SELECT role, content FROM (
         SELECT id, role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`,
    )
    .all(conversationId, limit) as unknown as ChatMessage[];
  return rows.map(({ role, content }) => ({ role, content }));
}

export function getMessages(conversationId: number): StoredMessage[] {
  return getDb()
    .prepare(
      "SELECT id, role, content, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY id",
    )
    .all(conversationId) as unknown as StoredMessage[];
}

export function listConversations(limit = 50): Conversation[] {
  return getDb()
    .prepare(
      `SELECT id, channel, title, created_at AS createdAt, updated_at AS updatedAt
       FROM conversations ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(limit) as unknown as Conversation[];
}

export function deleteConversation(id: number): void {
  getDb().prepare("DELETE FROM conversations WHERE id = ?").run(id);
}

/** 음성 대화: 최근 VOICE_SESSION_MS 안에 이어지던 대화가 있으면 그 id, 없으면 null */
export function findActiveVoiceConversation(now = Date.now()): number | null {
  const row = getDb()
    .prepare("SELECT id FROM conversations WHERE channel = 'voice' AND updated_at > ? ORDER BY updated_at DESC LIMIT 1")
    .get(now - VOICE_SESSION_MS) as { id: number } | undefined;
  return row?.id ?? null;
}

/** 마지막 사용자 메시지를 지운다 (Orion에게 한 말이 아니었을 때). 대화가 비면 대화도 지운다. */
export function deleteLastUserMessage(conversationId: number): void {
  const db = getDb();
  db.prepare(
    "DELETE FROM messages WHERE id = (SELECT id FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1)",
  ).run(conversationId);
  const left = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?").get(conversationId) as { n: number };
  if (left.n === 0) db.prepare("DELETE FROM conversations WHERE id = ?").run(conversationId);
}
