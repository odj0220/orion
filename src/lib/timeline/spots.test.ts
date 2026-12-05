import { describe, expect, it } from "vitest";

import { abroadLabel, groupSpots, inKorea } from "./spots";

const A = { lat: 37.5, lon: 127.0 };
const near = (dm: number) => ({ lat: A.lat + dm / 111_000, lon: A.lon });

describe("같은 장소 묶기", () => {
  it("50m 안은 같은 장소, 멀면 다른 장소", () => {
    const spots = groupSpots([A, near(20), near(45), near(300), A]);
    expect(spots.map((s) => s.members)).toEqual([[0, 1, 2, 4], [3]]);
  });

  it("구글 placeId가 같으면 좌표가 조금 달라도 같은 장소", () => {
    const spots = groupSpots([
      { ...A, placeId: "p1" },
      { ...near(80), placeId: "p1" },
      { ...near(80), placeId: "p2" },
    ]);
    expect(spots.map((s) => s.members)).toEqual([[0, 1], [2]]);
  });
});

describe("한국 밖 좌표", () => {
  it.each([
    [37.5665, 126.978, true], // 서울
    [33.5097, 126.5219, true], // 제주
    [37.2417, 131.8647, true], // 독도
    [35.6812, 139.7671, false], // 도쿄
    [34.6937, 135.5023, false], // 오사카
  ])("%s, %s → 한국 %s", (lat, lon, korea) => {
    expect(inKorea(lat, lon)).toBe(korea);
  });

  it("일본은 일본, 그 밖은 해외", () => {
    expect(abroadLabel(35.6812, 139.7671)).toBe("일본");
    expect(abroadLabel(21.3069, -157.8583)).toBe("해외");
  });
});
