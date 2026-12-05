import type { NextRequest } from "next/server";

import { deleteMemory } from "@/lib/memory/long-term";

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/memories/[id]">) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !deleteMemory(id)) {
    return Response.json({ error: "기억을 찾을 수 없습니다." }, { status: 404 });
  }
  return new Response(null, { status: 204 });
}
