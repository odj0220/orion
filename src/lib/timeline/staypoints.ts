import { distanceM } from "./geo";

/**
 * 원본 위치 → 머문 곳.
 * OwnTracks "크게 움직일 때만" 모드는 가만히 있으면 거의 보내지 않는다. 그래서 한곳에 도착한 뒤
 * 다음으로 멀리 찍힌 점의 시각을 "떠난 시각"으로 본다 (그 사이가 너무 길면 마지막 점까지만).
 */

export interface LocationPoint {
  t: number; // ms
  lat: number;
  lon: number;
  acc?: number | null;
}

export interface Stay {
  id: string;
  start: number;
  end: number;
  lat: number;
  lon: number;
  /** 아직 떠나지 않았을 수 있음 (마지막 묶음) */
  open: boolean;
}

export const STAY_RADIUS_M = 150;
export const MIN_STAY_MS = 10 * 60_000;
const MAX_GAP_MS = 12 * 3600_000;
const MAX_ACCURACY_M = 500;

export function detectStays(points: LocationPoint[], opts: { idPrefix?: string } = {}): Stay[] {
  const prefix = opts.idPrefix ?? "ot";
  const pts = points
    .filter((p) => p.acc == null || p.acc <= MAX_ACCURACY_M)
    .sort((a, b) => a.t - b.t);
  const stays: Stay[] = [];
  let group: LocationPoint[] = [];
  let center = { lat: 0, lon: 0 };

  const finish = (next: LocationPoint | null) => {
    if (!group.length) return;
    const start = group[0].t;
    const last = group[group.length - 1].t;
    const end = next && next.t - last <= MAX_GAP_MS ? next.t : last;
    if (end - start >= MIN_STAY_MS || !next) {
      stays.push({ id: `${prefix}_${start}`, start, end, lat: center.lat, lon: center.lon, open: !next });
    }
  };

  for (const p of pts) {
    if (group.length && distanceM(center, p) <= STAY_RADIUS_M) {
      group.push(p);
      center = {
        lat: group.reduce((s, q) => s + q.lat, 0) / group.length,
        lon: group.reduce((s, q) => s + q.lon, 0) / group.length,
      };
      continue;
    }
    finish(p);
    group = [p];
    center = { lat: p.lat, lon: p.lon };
  }
  finish(null);
  // 마지막 묶음은 짧아도 일단 둔다 (아직 머무는 중일 수 있음). 단, 10분 미만이면 저장 단계에서 거른다.
  return stays;
}
