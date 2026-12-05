import { connection } from "next/server";

import { reminderSpeech } from "@/lib/reminders/intent";
import { createReminder, listDue, listUpcoming, listRecentPast } from "@/lib/reminders/store";
import { smartThingsHealthy } from "@/lib/smarthome/smartthings";
import { syncTimelineSoon } from "@/lib/timeline/sync";

const ST_EXPIRED = "스마트싱스 토큰 다시 넣기";

/** SmartThings 토큰이 만료되면 폰이 말로 알리도록 알림을 하나 만든다 (하루에 한 번까지) */
async function warnIfSmartThingsExpired() {
  if (await smartThingsHealthy()) return;
  const recent = [...listUpcoming(), ...listRecentPast(50)];
  const dayAgo = Date.now() - 24 * 3600_000;
  if (recent.some((r) => r.title === ST_EXPIRED && r.createdAt > dayAgo)) return;
  createReminder(ST_EXPIRED, Date.now());
}

/** 폰이 주기적으로 호출: 시간이 된 알림과 말할 문장 */
export async function GET() {
  await connection();
  await warnIfSmartThingsExpired().catch((err) => console.error("[home]", err));
  syncTimelineSoon(); // 위치 타임라인 동기화 (10분에 한 번, 백그라운드)
  const now = new Date();
  return Response.json({
    due: listDue(now.getTime()).map((r) => ({ id: r.id, title: r.title, speech: reminderSpeech(r.title, r.dueAt, now) })),
  });
}
