import { connection } from "next/server";

import { addMemory, listMemories } from "@/lib/memory/long-term";

/** 장기 기억 목록 */
export async function GET() {
  await connection(); // SQLite 조회 — 빌드 때 미리 렌더링되지 않게
  return Response.json({ memories: listMemories() });
}

/** 직접 기억 추가: { content: string } */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  if (!content || content.length > 300) {
    return Response.json({ error: "content는 1~300자여야 합니다." }, { status: 400 });
  }
  return Response.json({ id: addMemory(content) }, { status: 201 });
}
