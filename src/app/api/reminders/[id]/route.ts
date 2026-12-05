import type { NextRequest } from "next/server";

import { cancelReminder } from "@/lib/reminders/store";

/** 알림 취소 */
export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/reminders/[id]">) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !cancelReminder(id)) {
    return Response.json({ error: "취소할 수 있는 알림이 아닙니다." }, { status: 404 });
  }
  return new Response(null, { status: 204 });
}
