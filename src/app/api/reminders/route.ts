import { connection } from "next/server";

import { listRecentPast, listUpcoming } from "@/lib/reminders/store";

/** 웹 목록: 예정된 알림 + 최근에 지나간(알림/취소) 알림 */
export async function GET() {
  await connection(); // SQLite 조회 — 빌드 때 미리 렌더링되지 않게
  return Response.json({ upcoming: listUpcoming(), past: listRecentPast() });
}
