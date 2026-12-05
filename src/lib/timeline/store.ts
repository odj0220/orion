import "server-only";

import { getDb } from "@/lib/db";

export interface StoredVisit {
  id: string;
  start: number;
  end: number;
  lat: number;
  lon: number;
  name: string | null;
  address: string | null;
  category: string | null;
  semanticType: string | null;
  source: string;
  embeddedText: string | null;
  embedding: Float32Array | null;
}

interface Row {
  id: string;
  start: number;
  end: number;
  lat: number;
  lon: number;
  name: string | null;
  address: string | null;
  category: string | null;
  semantic_type: string | null;
  source: string;
  embedded_text: string | null;
  embedding: Uint8Array | null;
}

const toVisit = (r: Row): StoredVisit => ({
  id: r.id,
  start: r.start,
  end: r.end,
  lat: r.lat,
  lon: r.lon,
  name: r.name,
  address: r.address,
  category: r.category,
  semanticType: r.semantic_type,
  source: r.source,
  embeddedText: r.embedded_text,
  embedding: r.embedding ? new Float32Array(r.embedding.buffer.slice(r.embedding.byteOffset, r.embedding.byteOffset + r.embedding.byteLength)) : null,
});

/** 저장/갱신. 검색용 문장(embeddedText)이 바뀌면 임베딩을 지워 다시 만들게 한다 */
export function upsertVisit(v: Omit<StoredVisit, "embedding">) {
  getDb()
    .prepare(
      `INSERT INTO timeline_visits (id, start, end, lat, lon, name, address, category, semantic_type, source, embedded_text, embedding, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT (id) DO UPDATE SET start = excluded.start, end = excluded.end, lat = excluded.lat, lon = excluded.lon,
         name = excluded.name, address = excluded.address, category = excluded.category, semantic_type = excluded.semantic_type,
         source = excluded.source,
         embedding = CASE WHEN excluded.embedded_text IS timeline_visits.embedded_text THEN timeline_visits.embedding ELSE NULL END,
         embedded_text = excluded.embedded_text,
         updated_at = excluded.updated_at`,
    )
    .run(v.id, v.start, v.end, v.lat, v.lon, v.name, v.address, v.category, v.semanticType, v.source, v.embeddedText, Date.now());
}

export function setEmbedding(id: string, embedding: Float32Array) {
  getDb()
    .prepare("UPDATE timeline_visits SET embedding = ? WHERE id = ?")
    .run(new Uint8Array(embedding.buffer, embedding.byteOffset, embedding.byteLength), id);
}

export function getVisit(id: string): StoredVisit | null {
  const r = getDb().prepare("SELECT * FROM timeline_visits WHERE id = ?").get(id) as Row | undefined;
  return r ? toVisit(r) : null;
}

/** 집·회사로 표시된 곳 (구글 타임라인의 HOME/WORK) */
export function labeledSpots(): { lat: number; lon: number; semanticType: string }[] {
  return getDb()
    .prepare(
      `SELECT ROUND(lat, 3) AS lat, ROUND(lon, 3) AS lon, semantic_type AS semanticType, COUNT(*) AS n FROM timeline_visits
       WHERE semantic_type IN ('HOME', 'INFERRED_HOME', 'WORK', 'INFERRED_WORK') GROUP BY 1, 2, 3 HAVING n >= 3`,
    )
    .all() as { lat: number; lon: number; semanticType: string }[];
}

export function deleteVisit(id: string) {
  getDb().prepare("DELETE FROM timeline_visits WHERE id = ?").run(id);
}

export function visitsBetween(from: number, to: number, limit = 200): StoredVisit[] {
  return (getDb().prepare("SELECT * FROM timeline_visits WHERE start >= ? AND start < ? ORDER BY start LIMIT ?").all(from, to, limit) as unknown as Row[]).map(toVisit);
}

/** 장소 이름·분류·주소에 낱말이 들어간 기록 (최근 것부터) */
/** 한국 밖 머문 곳은 address가 나라 이름으로 시작한다 ("일본 ○○시 …") — "일본"은 일식집이 아니라 이걸로 찾는다 */
const COUNTRY_WORDS = new Set(["일본"]);
/** "해외": 좌표가 한국 밖인 곳 전부 (spots.ts inKorea와 같은 경계) */
const ABROAD_SQL =
  "(NOT (lat BETWEEN 33.0 AND 38.7 AND lon BETWEEN 124.5 AND 131.9) OR (lat < 36.0 AND lon > 129.65) OR (lat < 34.75 AND lon > 129.1))";

export function visitsMatching(words: string[], from = 0, to = Number.MAX_SAFE_INTEGER, limit = 30): StoredVisit[] {
  if (!words.length) return [];
  const cond = words
    .map((w) => (w === "해외" ? ABROAD_SQL : COUNTRY_WORDS.has(w) ? "(address = ? OR address LIKE ?)" : "(name LIKE ? OR category LIKE ? OR address LIKE ?)"))
    .join(" OR ");
  const args = words.flatMap((w) => (w === "해외" ? [] : COUNTRY_WORDS.has(w) ? [w, `${w} %`] : [`%${w}%`, `%${w}%`, `%${w}%`]));
  return (
    getDb()
      .prepare(`SELECT * FROM timeline_visits WHERE (${cond}) AND start >= ? AND start < ? ORDER BY start DESC LIMIT ?`)
      .all(...args, from, to, limit) as unknown as Row[]
  ).map(toVisit);
}

export function allEmbeddedVisits(): StoredVisit[] {
  return (getDb().prepare("SELECT * FROM timeline_visits WHERE embedding IS NOT NULL").all() as unknown as Row[]).map(toVisit);
}

export function visitsNeedingEmbedding(limit = 64): StoredVisit[] {
  return (getDb().prepare("SELECT * FROM timeline_visits WHERE embedding IS NULL ORDER BY start LIMIT ?").all(limit) as unknown as Row[]).map(toVisit);
}

export function latestVisit(source: string): StoredVisit | null {
  const r = getDb().prepare("SELECT * FROM timeline_visits WHERE source = ? ORDER BY start DESC LIMIT 1").get(source) as Row | undefined;
  return r ? toVisit(r) : null;
}

export function countVisits(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM timeline_visits").get() as { n: number }).n;
}

export function getKv(key: string): string | null {
  return (getDb().prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
}

export function setKv(key: string, value: string) {
  getDb().prepare("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)").run(key, value);
}
