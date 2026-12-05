import "server-only";

import { getDb } from "@/lib/db";

import { lookupAbroad } from "./osm";
import { abroadLabel, inKorea } from "./spots";

/**
 * 좌표 → 장소 이름 (카카오 로컬 API, 클라우드 예외: 좌표만 보낸다). 결과는 SQLite에 캐시한다.
 * 이름: 반경 안 가장 가까운 장소(카페·음식점·병원 등), 주소: 도로명(없으면 지번).
 */

const API = "https://dapi.kakao.com/v2/local";
const CATEGORIES = ["CE7", "FD6", "HP8", "PM9", "MT1", "CS2", "SW8", "AT4", "CT1", "AD5", "SC4", "BK9", "PO3", "OL7", "PK6", "AC5", "PS3"];
const RADIUS_M = 60;

export interface PlaceInfo {
  name: string | null;
  address: string | null;
  category: string | null;
}

interface KakaoPlace {
  place_name: string;
  distance: string;
  category_name: string;
}

class KakaoError extends Error {
  constructor(readonly status: number) {
    super(`Kakao ${status}`);
  }
}

// 카카오는 초당 요청 수 제한이 있어 한 번에 몇 개씩만 보낸다 (429면 잠시 쉬었다 다시)
const MAX_CONCURRENT = 4;
let active = 0;
const waiting: (() => void)[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

async function kakao<T>(path: string, key: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await slot(() =>
      fetch(`${API}${path}`, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(8000) }),
    );
    if (res.ok) return (await res.json()) as T;
    if (res.status === 429 && attempt < 5) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    throw new KakaoError(res.status);
  }
}

export async function lookupPlace(lat: number, lon: number): Promise<PlaceInfo> {
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const db = getDb();
  const cached = db.prepare("SELECT name, address, category FROM geocode_cache WHERE key = ?").get(cacheKey) as PlaceInfo | undefined;
  if (cached && (cached.name || cached.address)) return cached;
  const save = (info: PlaceInfo) => {
    db.prepare("INSERT OR REPLACE INTO geocode_cache (key, name, address, category, created_at) VALUES (?, ?, ?, ?, ?)").run(
      cacheKey, info.name, info.address, info.category, Date.now(),
    );
    return info;
  };

  // 한국 밖(일본 여행 등)은 카카오가 모르므로 OpenStreetMap으로
  if (!inKorea(lat, lon)) {
    const country = abroadLabel(lat, lon);
    return save(
      await lookupAbroad(lat, lon, country).catch((err) => {
        console.error("[timeline] osm", err instanceof Error ? err.message : err);
        return { name: null, address: country, category: null };
      }),
    );
  }
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) return { name: null, address: null, category: null };

  const xy = `x=${lon}&y=${lat}`;
  const [addr, ...near] = await Promise.all([
    kakao<{ documents: { road_address?: { address_name: string } | null; address?: { address_name: string } | null }[] }>(
      `/geo/coord2address.json?${xy}`,
      key,
    ).catch((err) => {
      if (err instanceof KakaoError && err.status === 400) return null; // 지원하지 않는 좌표
      throw err;
    }),
    ...CATEGORIES.map((c) =>
      kakao<{ documents: KakaoPlace[] }>(`/search/category.json?category_group_code=${c}&${xy}&radius=${RADIUS_M}&sort=distance&size=1`, key)
        .then((r) => r.documents[0])
        .catch(() => undefined),
    ),
  ]);
  if (!addr) {
    // 카카오 지도 범위 밖(해외 등): 이름 없이 저장해 다시 묻지 않는다
    db.prepare("INSERT OR REPLACE INTO geocode_cache (key, name, address, category, created_at) VALUES (?, NULL, NULL, NULL, ?)").run(cacheKey, Date.now());
    return { name: null, address: null, category: null };
  }
  const closest = near.filter((p): p is KakaoPlace => Boolean(p)).sort((a, b) => Number(a.distance) - Number(b.distance))[0];
  const a = addr.documents[0];
  const info: PlaceInfo = {
    name: closest?.place_name ?? null,
    address: a?.road_address?.address_name ?? a?.address?.address_name ?? null,
    category: closest?.category_name ?? null,
  };
  db.prepare("INSERT OR REPLACE INTO geocode_cache (key, name, address, category, created_at) VALUES (?, ?, ?, ?, ?)").run(
    cacheKey,
    info.name,
    info.address,
    info.category,
    Date.now(),
  );
  return info;
}
