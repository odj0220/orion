import { after } from "next/server";

import { answer, withSearchHint } from "@/lib/llm/answer";
import { SYSTEM_PROMPT } from "@/lib/llm/system-prompt";
import {
  addMessage,
  conversationExists,
  createConversation,
  getRecentMessages,
} from "@/lib/memory/conversations";
import { updateMemoriesFrom, withMemories } from "@/lib/memory/long-term";
import { detectMusicCommand, youtubeMusicUrl } from "@/lib/music/command";
import { handleReminderIntent } from "@/lib/reminders/intent";
import { handleHomeIntent } from "@/lib/smarthome/intent";
import { handleTimelineIntent } from "@/lib/timeline/intent";
import { handleWeatherIntent } from "@/lib/weather/weather";
import { handleClockIntent } from "@/lib/clock/time";
import type { ChatMessage } from "@/types/chat";

/**
 * 웹 채팅 한 턴.
 * 요청: { message: string, conversationId?: number }  — 대화 기록은 서버(SQLite)가 관리한다
 * 응답: 답변 텍스트 스트림, 헤더 X-Conversation-Id 에 대화 id
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const requestedId = Number.isInteger(body?.conversationId) ? (body.conversationId as number) : null;

  if (!message) {
    return Response.json({ error: "message가 비어 있습니다." }, { status: 400 });
  }

  const conversationId =
    requestedId !== null && conversationExists(requestedId) ? requestedId : createConversation("web", message);
  addMessage(conversationId, "user", message);
  const headers = {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Conversation-Id": String(conversationId),
  };

  // 웹에서 음악 요청: 유튜브 뮤직 링크로 대답 (브라우저에서 눌러 재생)
  const music = detectMusicCommand(message);
  if (music?.action === "play") {
    const reply = `${music.reply}\n${youtubeMusicUrl(music.query ?? "")}`;
    addMessage(conversationId, "assistant", reply);
    return new Response(reply, { headers });
  }

  // 알림 등록/조회/취소면 처리하고 정해진 문장으로 바로 대답한다
  const reminderReply = await (async () => handleClockIntent(message) ?? (await handleHomeIntent(message)) ?? (await handleWeatherIntent(message)) ?? (await handleTimelineIntent(message)) ?? handleReminderIntent(message))().catch((err) => {
    console.error("[reminder]", err);
    return null;
  });
  if (reminderReply) {
    addMessage(conversationId, "assistant", reminderReply);
    return new Response(reminderReply, { headers });
  }

  const history: ChatMessage[] = [
    { role: "system", content: withSearchHint(withMemories(SYSTEM_PROMPT)) },
    ...getRecentMessages(conversationId),
  ];

  // 답변이 끝난 뒤 백그라운드에서 장기 기억 갱신 (응답 속도에 영향 없음)
  after(() => updateMemoriesFrom(message, conversationId).catch((err) => console.error("[memory]", err)));
  const encoder = new TextEncoder();

  // 사용자가 '중지'를 누르거나 연결이 끊기면 request.signal로 Ollama 호출도 함께 취소된다.
  // 중간에 멈춰도 그때까지 받은 답변은 저장한다.
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let reply = "";
      try {
        for await (const ev of answer(history, message, { voice: false, signal: request.signal })) {
          if (ev.type === "searching") {
            controller.enqueue(encoder.encode("🔎 검색 중…\n\n"));
            continue;
          }
          reply += ev.text;
          controller.enqueue(encoder.encode(ev.text));
        }
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("[api/chat]", err);
          controller.enqueue(encoder.encode("\n\n⚠️ 응답 중 오류가 발생했어요. Ollama가 켜져 있는지 확인해 주세요."));
        }
      } finally {
        if (reply.trim()) addMessage(conversationId, "assistant", reply);
        try {
          controller.close();
        } catch {
          // 연결이 끊겨 이미 닫힘
        }
      }
    },
  });

  return new Response(stream, { headers });
}
