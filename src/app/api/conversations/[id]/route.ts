import type { NextRequest } from "next/server";

import { conversationExists, deleteConversation, getMessages } from "@/lib/memory/conversations";

async function parseId(ctx: RouteContext<"/api/conversations/[id]">): Promise<number | null> {
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && conversationExists(id) ? id : null;
}

/** 대화 하나의 전체 메시지 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/conversations/[id]">) {
  const id = await parseId(ctx);
  if (id === null) return Response.json({ error: "대화를 찾을 수 없습니다." }, { status: 404 });
  return Response.json({ messages: getMessages(id) });
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/conversations/[id]">) {
  const id = await parseId(ctx);
  if (id === null) return Response.json({ error: "대화를 찾을 수 없습니다." }, { status: 404 });
  deleteConversation(id);
  return new Response(null, { status: 204 });
}
