const TTS_HOST = process.env.TTS_HOST || "http://127.0.0.1:8179";

/**
 * 본인 목소리 TTS (scripts/tts_server.py 중계).
 * 요청: { text: string }
 * 응답: raw PCM 스트림 (signed 16-bit LE, mono), 헤더 X-Sample-Rate
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 500) {
    return Response.json({ error: "text는 1~500자여야 합니다." }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${TTS_HOST}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: request.signal,
    });
    if (!upstream.ok || !upstream.body) {
      return Response.json({ error: `TTS 서버 오류 (${upstream.status})` }, { status: 502 });
    }
    return new Response(upstream.body, {
      headers: {
        "Content-Type": "audio/L16",
        "X-Sample-Rate": upstream.headers.get("X-Sample-Rate") ?? "24000",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (err) {
    if (!request.signal.aborted) console.error("[api/tts]", err);
    return Response.json({ error: "TTS 서버에 연결하지 못했습니다." }, { status: 502 });
  }
}
