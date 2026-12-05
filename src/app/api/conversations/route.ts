import { connection } from "next/server";

import { listConversations } from "@/lib/memory/conversations";

/** 대화 목록 (최근 순) */
export async function GET() {
  // SQLite 조회는 Next가 동적 데이터로 감지하지 못하므로, 빌드 때 미리 렌더링되지 않게 막는다
  await connection();
  return Response.json({ conversations: listConversations() });
}
