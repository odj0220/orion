import { describe, expect, it } from "vitest";

import { distanceM } from "./geo";
import { detectStays } from "./staypoints";

const MIN = 60_000;
const t0 = new Date(2026, 11, 5, 9, 0).getTime();
// 가상의 두 지점 (약 2km 떨어짐)
const A = { lat: 37.5, lon: 127.0 };
const B = { lat: 37.518, lon: 127.0 };
const near = (p: { lat: number; lon: number }, dm: number) => ({ lat: p.lat + dm / 111_000, lon: p.lon });

describe("거리", () => {
  it("위도 0.018도 ≈ 2km", () => {
    expect(Math.round(distanceM(A, B) / 100) * 100).toBe(2000);
  });
});

describe("머문 곳 계산", () => {
  it("한곳에 머물다 이동 → 떠난 시각은 다음 먼 점의 시각", () => {
    const stays = detectStays([
      { t: t0, ...A },
      { t: t0 + 30 * MIN, ...near(A, 40) },
      { t: t0 + 120 * MIN, ...B }, // 2시간 뒤 B에서 찍힘 → A는 2시간 머문 것
      { t: t0 + 300 * MIN, ...near(B, 30) },
    ]);
    expect(stays[0]).toMatchObject({ id: `ot_${t0}`, start: t0, end: t0 + 120 * MIN, open: false });
    expect(stays[1]).toMatchObject({ start: t0 + 120 * MIN, end: t0 + 300 * MIN, open: true });
  });

  it("이동 중 짧게 찍힌 점들은 머문 곳이 아니다", () => {
    const moving = Array.from({ length: 6 }, (_, i) => ({ t: t0 + i * 2 * MIN, lat: A.lat + i * 0.005, lon: A.lon }));
    const stays = detectStays([...moving, { t: t0 + 12 * MIN, lat: 37.6, lon: 127.0 }]);
    expect(stays.filter((s) => !s.open)).toHaveLength(0);
  });

  it("정확도가 나쁜 점(500m 넘음)은 버린다", () => {
    const stays = detectStays([
      { t: t0, ...A },
      { t: t0 + 20 * MIN, ...B, acc: 1500 },
      { t: t0 + 60 * MIN, ...near(A, 20) },
    ]);
    expect(stays).toHaveLength(1);
    expect(stays[0].open).toBe(true);
  });

  it("다음 점까지 12시간 넘게 비면 마지막 점까지만 머문 것으로 본다", () => {
    const stays = detectStays([
      { t: t0, ...A },
      { t: t0 + 20 * MIN, ...near(A, 10) },
      { t: t0 + 20 * 60 * MIN, ...B },
    ]);
    expect(stays[0].end).toBe(t0 + 20 * MIN);
  });

  it("순서가 섞여 들어와도 시간순으로 계산한다", () => {
    const stays = detectStays([
      { t: t0 + 120 * MIN, ...B },
      { t: t0, ...A },
    ]);
    expect(stays[0].start).toBe(t0);
  });
});
