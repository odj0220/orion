/**
 * 구글 타임라인 내보내기(폰의 "타임라인 데이터 내보내기" → Timeline.json) → 머문 곳.
 * 형식: { semanticSegments: [{ startTime, endTime, visit: { hierarchyLevel, topCandidate: { placeId, semanticType, placeLocation: { latLng: "37.1°, 127.2°" } } } }, ...] }
 */

export interface GoogleVisit {
  id: string;
  start: number;
  end: number;
  lat: number;
  lon: number;
  semanticType: string | null;
  placeId: string | null;
}

interface Segment {
  startTime?: string;
  endTime?: string;
  visit?: {
    hierarchyLevel?: number;
    topCandidate?: { placeId?: string; semanticType?: string; placeLocation?: { latLng?: string } };
  };
}

export function parseLatLng(text: string | undefined): { lat: number; lon: number } | null {
  const m = /(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)°?/.exec(text ?? "");
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

export function parseGoogleTimeline(json: unknown): GoogleVisit[] {
  const segments = (json as { semanticSegments?: Segment[] })?.semanticSegments;
  if (!Array.isArray(segments)) throw new Error("semanticSegments가 없습니다 (폰의 타임라인 내보내기 파일이 맞는지 확인)");
  const out: GoogleVisit[] = [];
  for (const s of segments) {
    const v = s.visit;
    if (!v || (v.hierarchyLevel ?? 0) !== 0) continue; // 큰 범위(도시 등) 방문은 건너뛴다
    const pos = parseLatLng(v.topCandidate?.placeLocation?.latLng);
    const start = Date.parse(s.startTime ?? "");
    const end = Date.parse(s.endTime ?? "");
    if (!pos || Number.isNaN(start) || Number.isNaN(end) || end < start) continue;
    const type = v.topCandidate?.semanticType;
    out.push({
      id: `g_${start}`,
      start,
      end,
      ...pos,
      semanticType: type && type !== "UNKNOWN" ? type : null,
      placeId: v.topCandidate?.placeId ?? null,
    });
  }
  return out;
}
