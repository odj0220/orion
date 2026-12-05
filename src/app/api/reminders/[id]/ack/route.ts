import type { NextRequest } from "next/server";

import { markDelivered } from "@/lib/reminders/store";

/** 폰이 알림을 말한 뒤 호출 — 다시 알리지 않도록 표시 */
export async function POST(_req: NextRequest, ctx: RouteContext<"/api/reminders/[id]/ack">) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !markDelivered(id)) {
    return Response.json({ error: "알림을 찾을 수 없습니다." }, { status: 404 });
  }
  return new Response(null, { status: 204 });
}
