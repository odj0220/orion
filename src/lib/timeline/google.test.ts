import { describe, expect, it } from "vitest";

import { parseGoogleTimeline, parseLatLng } from "./google";

describe("구글 타임라인 내보내기", () => {
  it('"37.1°, 127.2°" 좌표 읽기', () => {
    expect(parseLatLng("37.5665°, 126.978°")).toEqual({ lat: 37.5665, lon: 126.978 });
    expect(parseLatLng("-33.5, 151.2")).toEqual({ lat: -33.5, lon: 151.2 });
    expect(parseLatLng("abc")).toBeNull();
    expect(parseLatLng("95°, 10°")).toBeNull();
  });

  it("세부 방문(hierarchyLevel 0)만, 집/회사 표시 유지, UNKNOWN은 없음으로", () => {
    const visits = parseGoogleTimeline({
      semanticSegments: [
        {
          startTime: "2025-08-02T10:00:00.000+09:00",
          endTime: "2025-08-02T13:30:00.000+09:00",
          visit: { hierarchyLevel: 0, topCandidate: { placeId: "p1", semanticType: "UNKNOWN", placeLocation: { latLng: "37.1°, 127.1°" } } },
        },
        {
          startTime: "2025-08-02T18:00:00.000+09:00",
          endTime: "2025-08-03T08:00:00.000+09:00",
          visit: { hierarchyLevel: 0, topCandidate: { placeId: "p2", semanticType: "HOME", placeLocation: { latLng: "37.2°, 127.2°" } } },
        },
        { startTime: "2025-08-02T09:00:00.000+09:00", endTime: "2025-08-02T23:00:00.000+09:00", visit: { hierarchyLevel: 1, topCandidate: { placeLocation: { latLng: "37°, 127°" } } } },
        { startTime: "2025-08-02T13:30:00.000+09:00", endTime: "2025-08-02T14:00:00.000+09:00", activity: {} },
        { timelinePath: [] },
      ],
    });
    expect(visits).toHaveLength(2);
    expect(visits[0]).toMatchObject({ id: `g_${Date.parse("2025-08-02T10:00:00+09:00")}`, lat: 37.1, lon: 127.1, semanticType: null, placeId: "p1" });
    expect(visits[1].semanticType).toBe("HOME");
  });

  it("형식이 다르면 알려준다", () => {
    expect(() => parseGoogleTimeline({ timelineObjects: [] })).toThrow(/semanticSegments/);
  });
});
