import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleWeatherIntent } from "./weather";

/** Open-Meteo 응답 흉내 (네트워크 없이) */
const forecast = {
  current: { temperature_2m: 6.2, apparent_temperature: 2.1, weather_code: 0 },
  daily: {
    time: ["2026-12-05", "2026-12-06", "2026-12-07"],
    weather_code: [0, 61, 73],
    temperature_2m_max: [9, 7, -1],
    temperature_2m_min: [1, 3, -6],
    precipitation_probability_max: [0, 80, 40],
  },
};
const air = { current: { pm10: 95, pm2_5: 20 } };

let urls: string[] = [];

beforeEach(() => {
  urls = [];
  vi.stubEnv("WEATHER_LAT", "1.11");
  vi.stubEnv("WEATHER_LON", "2.22");
  vi.stubEnv("WEATHER_PLACE", "우리 동네");
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(url.includes("air-quality") ? air : forecast));
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("날씨", () => {
  it("지역을 말하지 않으면 집 기준, 오늘은 현재 기온·체감·미세먼지", async () => {
    expect(await handleWeatherIntent("오늘 날씨 어때?")).toBe(
      "지금 우리 동네 6도, 체감 2도, 맑음이에요. 오늘 최고 9도, 최저 1도이고, 비 소식은 없어요. 미세먼지는 나쁨이에요.",
    );
    expect(urls[0]).toContain("latitude=1.11&longitude=2.22");
  });

  it('"내일"은 지역 이름이 아니다', async () => {
    expect(await handleWeatherIntent("내일 날씨 알려줘")).toBe(
      "내일 우리 동네 날씨는 약한 비, 최고 7도, 최저 3도이고, 비 올 확률이 80퍼센트라 우산 챙기세요.",
    );
  });

  it('Whisper가 "내일"을 "매일"로 받아적어도 내일로', async () => {
    expect(await handleWeatherIntent("매일 날씨 알려줘")).toMatch(/^내일 /);
  });

  it("모레, 눈, 영하", async () => {
    expect(await handleWeatherIntent("모레 날씨")).toBe(
      "모레 우리 동네 날씨는 눈, 최고 영하 1도, 최저 영하 6도이고, 눈 올 확률은 40퍼센트예요.",
    );
  });

  it("우산만 물으면 비 소식만", async () => {
    expect(await handleWeatherIntent("내일 우산 챙겨야 돼?")).toBe("내일은 비 올 확률이 80퍼센트라 우산 챙기세요.");
  });

  it("미세먼지만 물으면 미세먼지만", async () => {
    expect(await handleWeatherIntent("미세먼지 어때?")).toBe("지금 미세먼지는 나쁨이에요. 미세먼지 95, 초미세먼지 20이에요.");
  });

  it("표에 있는 도시는 그 도시 좌표로", async () => {
    expect(await handleWeatherIntent("부산 날씨 어때?")).toMatch(/^지금 부산 /);
    expect(urls[0]).toContain("latitude=35.1017");
  });

  it("표에 없는 지역은 모른다고 말한다 (네트워크 호출 없음)", async () => {
    expect(await handleWeatherIntent("양평군 날씨 어때?")).toMatch(/^양평군 지역은 아직/);
    expect(urls).toHaveLength(0);
  });

  it("집 위치가 설정되지 않았으면 알려준다", async () => {
    vi.stubEnv("WEATHER_LAT", "");
    expect(await handleWeatherIntent("날씨 어때?")).toBe("아직 어느 동네 날씨를 볼지 설정되지 않았어요.");
  });

  it("Open-Meteo가 실패하면 사과한다", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    expect(await handleWeatherIntent("날씨 어때?")).toBe("지금은 날씨 정보를 가져오지 못했어요.");
  });

  it.each(["내일 7시에 우산 챙기라고 알려줘", "오늘 뭐 먹지?", "티비 꺼줘"])("%s → 날씨 질문 아님", async (t) => {
    expect(await handleWeatherIntent(t)).toBeNull();
  });
});
