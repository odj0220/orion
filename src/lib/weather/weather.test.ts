import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chatJson = vi.fn();
vi.mock("@/lib/llm/ollama", () => ({ chatJson: (...a: unknown[]) => chatJson(...a) }));

const { handleWeatherIntent, planByModel } = await import("./weather");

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
  // 아래 "날씨" 묶음은 예전 낱말 규칙 해석을 확인한다 (모델 해석은 맨 아래 묶음)
  vi.stubEnv("WEATHER_PARSER", "rules");
  vi.stubEnv("KAKAO_REST_API_KEY", "");
  chatJson.mockReset();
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

describe("주말·지역 문장", () => {
  it("일요일에 주말을 물으면 오늘만 (다음 주 토요일이 섞이지 않는다)", async () => {
    const week = {
      ...forecast,
      daily: {
        time: ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"],
        weather_code: [61, 0, 0, 0, 0, 0, 61],
        temperature_2m_max: [5, 9, 9, 9, 9, 9, 20],
        temperature_2m_min: [1, 3, 3, 3, 3, 3, -9],
        precipitation_probability_max: [80, 0, 0, 0, 0, 0, 90],
      },
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(week)));
    expect(await handleWeatherIntent("주말 날씨", true, "rules", new Date(2026, 11, 6, 10))).toBe(
      "이번 주말 우리 동네 기온은 최저 1도, 최고 5도이고, 비나 눈 소식은 일요일에 있어요.",
    );
  });

  it("다른 지역의 비 소식에는 지역 이름을 넣는다", async () => {
    expect(await handleWeatherIntent("부산 내일 비 와?", true, "rules")).toBe("내일 부산에는 비 올 확률이 80퍼센트라 우산 챙기세요.");
  });
});

describe("모델 해석", () => {
  const now = new Date(2026, 11, 5, 10, 0); // 토요일

  it("요일·날짜는 모델 답과 상관없이 코드가 계산한다", async () => {
    chatJson.mockResolvedValue({ place: "", when: "week", ask: "overview" });
    expect((await planByModel("월요일 날씨 어때?", now)).span).toEqual({ kind: "day", offset: 2 });
    expect((await planByModel("다음 주 수요일 날씨", now)).span).toEqual({ kind: "day", offset: 4 });
    expect((await planByModel("12월 10일 날씨", now)).span).toEqual({ kind: "day", offset: 5 });
    expect((await planByModel("1월 3일 날씨", now)).span).toEqual({ kind: "day", offset: 29 });
    expect((await planByModel("글피 날씨", now)).span).toEqual({ kind: "day", offset: 3 });
    expect((await planByModel("모레 비 와?", now)).span).toEqual({ kind: "day", offset: 2 });
  });

  it("특정한 날인데 날짜를 못 찾으면 되묻는다 (엉뚱한 날로 답하지 않게)", async () => {
    vi.stubEnv("WEATHER_PARSER", "model");
    chatJson.mockResolvedValueOnce({ place: "", when: "date", ask: "overview" });
    expect(await handleWeatherIntent("크리스마스 날씨", true, undefined, now)).toBe("어느 날 날씨인지 요일이나 날짜로 다시 말씀해 주세요.");
    expect(urls).toHaveLength(0);
  });

  it("집이나 집 동네 이름은 지역으로 보지 않는다", async () => {
    chatJson.mockResolvedValueOnce({ place: "우리 동네", when: "today", ask: "overview" });
    expect((await planByModel("우리 동네 날씨", now)).place).toBeNull();
  });

  it("모레보다 먼 날은 날짜와 요일로 말한다", async () => {
    vi.stubEnv("WEATHER_PARSER", "model");
    const longer = {
      ...forecast,
      daily: {
        time: ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"],
        weather_code: [0, 61, 73, 3],
        temperature_2m_max: [9, 7, -1, 5],
        temperature_2m_min: [1, 3, -6, 0],
        precipitation_probability_max: [0, 80, 40, 10],
      },
    };
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(url.includes("air-quality") ? air : longer));
    });
    chatJson.mockResolvedValueOnce({ place: "", when: "date", ask: "overview" });
    expect(await handleWeatherIntent("화요일 날씨 어때?", true, undefined, now)).toBe(
      "12월 8일 화요일 우리 동네 날씨는 흐림, 최고 5도, 최저 0도이고, 비 소식은 없어요.",
    );
    expect(urls[0]).toContain("forecast_days=4");
  });

  it("예보 범위(15일 뒤)를 넘으면 그렇다고 말한다 (네트워크 호출 없음)", async () => {
    vi.stubEnv("WEATHER_PARSER", "model");
    chatJson.mockResolvedValueOnce({ place: "", when: "date", ask: "overview" });
    expect(await handleWeatherIntent("12월 25일 날씨", true, undefined, now)).toBe("날씨 예보는 15일 뒤까지만 나와요.");
    expect(urls).toHaveLength(0);
  });

  it("모델이 실패하면 낱말 규칙으로", async () => {
    vi.stubEnv("WEATHER_PARSER", "model");
    chatJson.mockRejectedValueOnce(new Error("ollama down"));
    expect(await handleWeatherIntent("내일 날씨 알려줘", true, undefined, now)).toMatch(/^내일 우리 동네 날씨는/);
  });

  it("표에 없는 지역은 카카오 주소 검색으로 좌표를 찾는다", async () => {
    vi.stubEnv("WEATHER_PARSER", "model");
    vi.stubEnv("KAKAO_REST_API_KEY", "k");
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      if (url.includes("dapi.kakao.com")) return new Response(JSON.stringify({ documents: [{ x: "127.48", y: "37.49" }] }));
      return new Response(JSON.stringify(url.includes("air-quality") ? air : forecast));
    });
    chatJson.mockResolvedValueOnce({ place: "양평군", when: "today", ask: "overview" });
    expect(await handleWeatherIntent("양평군 날씨 어때?", true, undefined, now)).toMatch(/^지금 양평군 /);
    expect(urls[1]).toContain("latitude=37.49&longitude=127.48");
  });
});
