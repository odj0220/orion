import "server-only";

import { embed } from "./embed";
import { distanceM } from "./geo";
import type { GoogleVisit } from "./google";
import { lookupPlace } from "./kakao";
import { detectStays, MIN_STAY_MS, type LocationPoint, STAY_RADIUS_M } from "./staypoints";
import { getVisit, labeledSpots, latestVisit, setEmbedding, upsertVisit, visitsNeedingEmbedding, type StoredVisit } from "./store";
import { visitText } from "./text";

/**
 * 클라우드 타임라인(cloud/timeline) ↔ 맥.
 *  1) OwnTracks 원본 위치를 가져와 머문 곳 계산 → 장소 이름 → 로컬 저장 + 클라우드 visits에 올리기
 *  2) 아직 임베딩이 없는 머문 곳에 임베딩 만들기 (로컬 Ollama)
 */

function config() {
  const url = process.env.TIMELINE_URL?.replace(/\/$/, "");
  const token = process.env.TIMELINE_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const c = config();
  if (!c) throw new Error("TIMELINE_URL / TIMELINE_API_TOKEN이 없습니다.");
  const res = await fetch(`${c.url}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`timeline API ${res.status}`);
  return (await res.json()) as T;
}

async function fetchLocations(since: number): Promise<LocationPoint[]> {
  const out: LocationPoint[] = [];
  let cursor = since;
  for (;;) {
    const { locations } = await api<{ locations: LocationPoint[] }>(`/api/locations?since=${cursor}&limit=5000`);
    out.push(...locations);
    if (locations.length < 5000) return out;
    cursor = locations[locations.length - 1].t;
  }
}

/** 집·회사 근처면 그 표시를 붙인다 */
function semanticNear(lat: number, lon: number): string | null {
  return labeledSpots().find((s) => distanceM(s, { lat, lon }) <= STAY_RADIUS_M)?.semanticType ?? null;
}

async function pushToCloud(visits: StoredVisit[]) {
  for (let i = 0; i < visits.length; i += 500) {
    const chunk = visits.slice(i, i + 500).map((v) => ({
      id: v.id, start: v.start, end: v.end, lat: v.lat, lon: v.lon,
      name: v.name, address: v.address, category: v.category, semanticType: v.semanticType, source: v.source,
    }));
    await api("/api/visits", { method: "PUT", body: JSON.stringify({ visits: chunk }) });
  }
}

async function saveVisit(v: Omit<StoredVisit, "name" | "address" | "category" | "embeddedText" | "embedding">): Promise<StoredVisit> {
  const known = getVisit(v.id);
  const sameSpot = known && distanceM(known, v) < 30 && (known.name || known.address);
  const isLabeled = v.semanticType && /HOME|WORK/.test(v.semanticType);
  const place = sameSpot
    ? { name: known.name, address: known.address, category: known.category }
    : isLabeled
      ? { name: null, address: null, category: null }
      : await lookupPlace(v.lat, v.lon).catch((err) => {
          console.error("[timeline] kakao", err);
          return { name: null, address: null, category: null };
        });
  const full = { ...v, ...place, embeddedText: "" };
  full.embeddedText = visitText(full);
  upsertVisit(full);
  return { ...full, embedding: null };
}

export async function embedPending(): Promise<number> {
  let done = 0;
  for (;;) {
    const batch = visitsNeedingEmbedding(64);
    if (!batch.length) return done;
    const vectors = await embed(batch.map((v) => v.embeddedText ?? visitText(v)));
    batch.forEach((v, i) => setEmbedding(v.id, vectors[i]));
    done += batch.length;
  }
}

/** OwnTracks 위치 → 머문 곳. 마지막으로 저장한 머문 곳의 시작부터 다시 계산한다 (진행 중이던 곳이 늘어나므로) */
export async function syncOwnTracks(): Promise<number> {
  if (!config()) return 0;
  const latest = latestVisit("owntracks");
  const points = await fetchLocations(latest ? latest.start - 1 : 0);
  const stays = detectStays(points).filter((s) => s.end - s.start >= MIN_STAY_MS);
  const saved: StoredVisit[] = [];
  for (const s of stays) {
    saved.push(await saveVisit({ id: s.id, start: s.start, end: s.end, lat: s.lat, lon: s.lon, semanticType: semanticNear(s.lat, s.lon), source: "owntracks" }));
  }
  if (saved.length) await pushToCloud(saved);
  return saved.length;
}

/** 구글 타임라인 내보내기 파일의 머문 곳을 넣는다 (scripts/import-google-timeline.ts) */
export async function importGoogleVisits(visits: GoogleVisit[], onProgress?: (done: number, total: number) => void): Promise<number> {
  const saved: StoredVisit[] = [];
  for (const [i, v] of visits.entries()) {
    saved.push(await saveVisit({ id: v.id, start: v.start, end: v.end, lat: v.lat, lon: v.lon, semanticType: v.semanticType, source: "google" }));
    onProgress?.(i + 1, visits.length);
  }
  if (config()) await pushToCloud(saved);
  return saved.length;
}

let running: Promise<void> | null = null;
let lastRun = 0;

/** 10분에 한 번까지, 백그라운드로 동기화 (폰이 알림을 확인할 때 같이 불린다) */
export function syncTimelineSoon() {
  if (running || Date.now() - lastRun < 10 * 60_000 || !config()) return;
  lastRun = Date.now();
  running = (async () => {
    try {
      const n = await syncOwnTracks();
      const e = await embedPending();
      if (n || e) console.log(`[timeline] 머문 곳 ${n}건 갱신, 임베딩 ${e}건`);
    } catch (err) {
      console.error("[timeline]", err);
    } finally {
      running = null;
    }
  })();
}
