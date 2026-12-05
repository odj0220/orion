import { distanceM } from "./geo";

/**
 * 머문 곳들을 "같은 장소"끼리 묶는다 — 장소 이름은 묶음마다 한 번만 찾는다.
 * 구글 placeId가 같으면 같은 장소, 아니면 50m 안이면 같은 장소.
 */

export interface SpotInput {
  lat: number;
  lon: number;
  placeId?: string | null;
}

export interface Spot {
  lat: number;
  lon: number;
  members: number[]; // 입력 배열의 인덱스
}

export const SPOT_RADIUS_M = 50;

export function groupSpots(items: SpotInput[], radiusM = SPOT_RADIUS_M): Spot[] {
  const spots: (Spot & { placeId?: string | null })[] = [];
  const byPlaceId = new Map<string, number>();
  items.forEach((it, i) => {
    let idx = it.placeId ? byPlaceId.get(it.placeId) : undefined;
    if (idx === undefined) idx = spots.findIndex((s) => distanceM(s, it) <= radiusM);
    if (idx === -1 || idx === undefined) {
      spots.push({ lat: it.lat, lon: it.lon, members: [i], placeId: it.placeId });
      idx = spots.length - 1;
    } else {
      spots[idx].members.push(i);
    }
    if (it.placeId) byPlaceId.set(it.placeId, idx);
  });
  return spots.map(({ lat, lon, members }) => ({ lat, lon, members }));
}

/** 카카오 지도가 다루는 범위 (대략 한국, 독도 포함) */
export function inKorea(lat: number, lon: number): boolean {
  return lat >= 33.0 && lat <= 38.7 && lon >= 124.5 && lon <= 131.9;
}

/** 한국 밖이면 대략 어느 나라인지 (카카오에 보내지 않고 표시만) */
export function abroadLabel(lat: number, lon: number): string {
  if (lat >= 24 && lat <= 46 && lon >= 122.9 && lon <= 146) return "일본";
  return "해외";
}
