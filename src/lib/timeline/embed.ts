import "server-only";

/** 로컬 임베딩 (Ollama). 한국어가 잘 되는 bge-m3 기본 */
const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://localhost:11434";
export const EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || "bge-m3";

export async function embed(texts: string[]): Promise<Float32Array[]> {
  if (!texts.length) return [];
  const res = await fetch(`${OLLAMA_HOST}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Ollama embed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { embeddings: number[][] };
  return data.embeddings.map((e) => Float32Array.from(e));
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
