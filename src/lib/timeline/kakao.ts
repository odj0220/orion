import "server-only";

import { getDb } from "@/lib/db";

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

async function kakao<T>(path: string, key: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Kakao ${res.status}`);
  return (await res.json()) as T;
}

export async function lookupPlace(lat: number, lon: number): Promise<PlaceInfo> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) return { name: null, address: null, category: null };
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const db = getDb();
  const cached = db.prepare("SELECT name, address, category FROM geocode_cache WHERE key = ?").get(cacheKey) as PlaceInfo | undefined;
  if (cached) return cached;

  const xy = `x=${lon}&y=${lat}`;
  const [addr, ...near] = await Promise.all([
    kakao<{ documents: { road_address?: { address_name: string } | null; address?: { address_name: string } | null }[] }>(
      `/geo/coord2address.json?${xy}`,
      key,
    ),
    ...CATEGORIES.map((c) =>
      kakao<{ documents: KakaoPlace[] }>(`/search/category.json?category_group_code=${c}&${xy}&radius=${RADIUS_M}&sort=distance&size=1`, key)
        .then((r) => r.documents[0])
        .catch(() => undefined),
    ),
  ]);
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
