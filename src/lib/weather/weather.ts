import "server-only";

/**
 * 날씨 — Open-Meteo (무료, API 키 없음, 클라우드 예외: 위치 좌표만 보낸다).
 * 위치: WEATHER_LAT, WEATHER_LON, WEATHER_PLACE (.env.local)
 * 대답 문장은 코드가 만든다 (LLM이 숫자를 지어내지 않게).
 */

/** 날씨/기온/비/미세먼지를 묻는 말 */
const WEATHER = /날씨|기온|바깥|밖에|비\s*(?:와|올|오|소식)|눈\s*(?:와|올|오|소식)|우산|미세\s*먼지|초미세|추워|춥|더워|덥/;
/** 알림 요청처럼 보이면 알림 쪽에 맡긴다 ("내일 7시에 우산 챙기라고 알려줘") */
const LOOKS_LIKE_REMINDER = /알림|리마인|\d+\s*시에|분\s*(?:뒤|후)|시간\s*(?:뒤|후)/;

const WMO: Record<number, string> = {
  0: "맑음", 1: "대체로 맑음", 2: "구름 조금", 3: "흐림", 45: "안개", 48: "안개",
  51: "이슬비", 53: "이슬비", 55: "이슬비", 56: "어는 비", 57: "어는 비",
  61: "약한 비", 63: "비", 65: "강한 비", 66: "어는 비", 67: "어는 비",
  71: "약한 눈", 73: "눈", 75: "많은 눈", 77: "싸락눈",
  80: "소나기", 81: "소나기", 82: "강한 소나기", 85: "눈", 86: "많은 눈",
  95: "천둥번개", 96: "우박을 동반한 천둥번개", 99: "우박을 동반한 천둥번개",
};
const isSnow = (code: number) => [71, 73, 75, 77, 85, 86].includes(code);

/** 다른 지역 날씨 ("부산 날씨 어때?") — Open-Meteo 지오코딩(영문명)으로 확인한 좌표 */
const PLACES: { names: string[]; lat: number; lon: number }[] = [
  { names: ["서울"], lat: 37.5665, lon: 126.978 },
  { names: ["부산"], lat: 35.1017, lon: 129.03 },
  { names: ["대구"], lat: 35.871, lon: 128.6012 },
  { names: ["인천"], lat: 37.4565, lon: 126.7052 },
  { names: ["광주"], lat: 35.1547, lon: 126.9156 },
  { names: ["대전"], lat: 36.3502, lon: 127.3848 },
  { names: ["울산"], lat: 35.5392, lon: 129.3124 },
  { names: ["세종"], lat: 36.5925, lon: 127.2922 },
  { names: ["수원"], lat: 37.2782, lon: 127.0316 },
  { names: ["춘천"], lat: 37.883, lon: 127.7289 },
  { names: ["강릉"], lat: 37.7527, lon: 128.8724 },
  { names: ["전주"], lat: 35.8248, lon: 127.148 },
  { names: ["포항"], lat: 36.0292, lon: 129.3648 },
  { names: ["창원"], lat: 35.2281, lon: 128.6811 },
  { names: ["청주"], lat: 36.6372, lon: 127.4897 },
  { names: ["제주", "제주도"], lat: 33.5097, lon: 126.5219 },
];

/** 말에 나온 다른 지역. 없으면 null (집 기준) */
function placeIn(text: string): { name: string; lat: number; lon: number } | null {
  const compact = text.replace(/\s+/g, "");
  for (const p of PLACES) {
    const name = p.names.find((n) => compact.includes(n));
    if (name) return { name: p.names[0], lat: p.lat, lon: p.lon };
  }
  return null;
}

/** 표에 없는 지역을 말했으면 그 이름. 시·군·구·동·읍·면·도로 끝나는 말만 지역으로 본다
 *  ("양평군 날씨" → "양평군"). 날씨 앞 단어가 늘 지역은 아니다 ("내일 날씨", "다음 주 날씨"). */
function unknownPlace(text: string): string | null {
  const m = /([가-힣]{1,}(?:특별시|광역시|시|군|구|동|읍|면|도))\s*(?:의|에|에서)?\s*(?:날씨|기온|미세\s*먼지)/.exec(text);
  if (!m || /^(?:제주도|우리\s*동|이번\s*동)$/.test(m[1])) return null;
  return m[1];
}

function deg(t: number): string {
  const n = Math.round(t);
  return n < 0 ? `영하 ${-n}도` : `${n}도`;
}

function dustGrade(pm10: number, pm25: number): string {
  const g10 = pm10 <= 30 ? 0 : pm10 <= 80 ? 1 : pm10 <= 150 ? 2 : 3;
  const g25 = pm25 <= 15 ? 0 : pm25 <= 35 ? 1 : pm25 <= 75 ? 2 : 3;
  return ["좋음", "보통", "나쁨", "매우 나쁨"][Math.max(g10, g25)];
}

interface Forecast {
  current: { temperature_2m: number; apparent_temperature: number; weather_code: number };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: (number | null)[];
  };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  return (await res.json()) as T;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** "다음 주 날씨", "주말 날씨" — 기온 범위와 비/눈 오는 날만 짧게 */
function weekSummary(f: Forecast, text: string, where: string): string {
  const days = f.daily.time.map((iso, i) => {
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return {
      date,
      code: f.daily.weather_code[i],
      max: f.daily.temperature_2m_max[i],
      min: f.daily.temperature_2m_min[i],
      pop: f.daily.precipitation_probability_max[i] ?? 0,
    };
  });
  const today = days[0].date;
  const mondayOffset = (today.getDay() + 6) % 7;
  let picked = days;
  let label = "앞으로 일주일";
  if (/주말/.test(text)) {
    picked = days.filter((d) => d.date.getDay() === 6 || d.date.getDay() === 0).slice(0, 2);
    label = "이번 주말";
  } else if (/다음\s*주/.test(text)) {
    const start = 7 - mondayOffset; // 다음 주 월요일까지 며칠
    picked = days.slice(start, start + 7);
    label = "다음 주";
  } else if (/이번\s*주/.test(text)) {
    picked = days.slice(0, 7 - mondayOffset);
    label = "이번 주";
  } else {
    picked = days.slice(0, 7);
  }
  if (picked.length === 0) return `${label} 예보는 아직 나오지 않았어요.`;
  const min = Math.min(...picked.map((d) => d.min));
  const max = Math.max(...picked.map((d) => d.max));
  const wetDays = picked.filter((d) => d.pop >= 50).map((d) => `${WEEKDAYS[d.date.getDay()]}요일`);
  const partial = /다음\s*주/.test(text) && picked.length < 7 ? ` 예보는 ${WEEKDAYS[picked[picked.length - 1].date.getDay()]}요일까지만 나와 있어요.` : "";
  const wet = wetDays.length ? `비나 눈 소식은 ${wetDays.join(", ")}에 있어요.` : "비나 눈 소식은 없어요.";
  return `${label} ${where}기온은 최저 ${deg(min)}, 최고 ${deg(max)}이고, ${wet}${partial}`;
}

/** 낱말 규칙: 날씨를 묻는 말인지 */
export function isWeatherQuestion(text: string): boolean {
  return WEATHER.test(text) && !LOOKS_LIKE_REMINDER.test(text);
}

/** force: 기능 판별(LLM)이 이미 날씨로 골랐으면 낱말 규칙을 건너뛴다 */
export async function handleWeatherIntent(text: string, force = false): Promise<string | null> {
  if (!force && !isWeatherQuestion(text)) return null;
  // 지역을 말하지 않으면 무조건 집 기준 (소유자 요청)
  const other = placeIn(text);
  if (!other) {
    const unknown = unknownPlace(text);
    if (unknown) return `${unknown} 지역은 아직 날씨를 찾을 수 없어요. 주요 도시나 집 날씨는 알려드릴 수 있어요.`;
  }
  const lat = other?.lat ?? process.env.WEATHER_LAT;
  const lon = other?.lon ?? process.env.WEATHER_LON;
  if (!lat || !lon) return "아직 어느 동네 날씨를 볼지 설정되지 않았어요.";
  const place = other?.name ?? (process.env.WEATHER_PLACE || "");

  try {
    const base = `latitude=${lat}&longitude=${lon}&timezone=Asia%2FSeoul`;
    const [f, air] = await Promise.all([
      getJson<Forecast>(
        `https://api.open-meteo.com/v1/forecast?${base}&forecast_days=3` +
          "&current=temperature_2m,apparent_temperature,weather_code" +
          "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      ),
      getJson<{ current: { pm10: number; pm2_5: number } }>(
        `https://air-quality-api.open-meteo.com/v1/air-quality?${base}&current=pm10,pm2_5`,
      ).catch(() => null),
    ]);

    // Whisper가 "내일"을 "매일"로 받아적는 일이 많다
    const t = text.replace(/매일/g, "내일");
    const where0 = place ? `${place} ` : "";
    if (/다음\s*주|이번\s*주|일주일|주간|주말/.test(t)) {
      return weekSummary(await getJson<Forecast>(
        `https://api.open-meteo.com/v1/forecast?${base}&forecast_days=10` +
          "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      ), t, where0);
    }
    const day = /모레/.test(t) ? 2 : /내일/.test(t) ? 1 : 0;
    const dayName = ["오늘", "내일", "모레"][day];
    const code = f.daily.weather_code[day];
    const max = f.daily.temperature_2m_max[day];
    const min = f.daily.temperature_2m_min[day];
    const pop = f.daily.precipitation_probability_max[day] ?? 0;
    const wet = isSnow(code) ? "눈" : "비";
    const rain =
      pop >= 60
        ? `${wet} 올 확률이 ${pop}퍼센트라 우산 챙기세요`
        : pop >= 30
          ? `${wet} 올 확률은 ${pop}퍼센트예요`
          : `${wet} 소식은 없어요`;

    // 미세먼지만 물으면 미세먼지만
    if (/미세\s*먼지|초미세/.test(text)) {
      if (!air) return "지금은 미세먼지 정보를 가져오지 못했어요.";
      const { pm10, pm2_5 } = air.current;
      return `지금 미세먼지는 ${dustGrade(pm10, pm2_5)}이에요. 미세먼지 ${Math.round(pm10)}, 초미세먼지 ${Math.round(pm2_5)}이에요.`;
    }
    // 우산/비/눈만 물으면 그것만
    if (/우산|비\s*(?:와|올|오|소식)|눈\s*(?:와|올|오|소식)/.test(text) && !/날씨/.test(text)) {
      return `${dayName}은 ${rain}.`;
    }

    const where = place ? `${place} ` : "";
    const dust = air ? dustGrade(air.current.pm10, air.current.pm2_5) : null;
    if (day === 0) {
      const c = f.current;
      const feels = Math.abs(c.apparent_temperature - c.temperature_2m) >= 3 ? `, 체감 ${deg(c.apparent_temperature)}` : "";
      const dustPart = dust ? ` 미세먼지는 ${dust}이에요.` : "";
      return (
        `지금 ${where}${deg(c.temperature_2m)}${feels}, ${WMO[c.weather_code] ?? "알 수 없음"}이에요. ` +
        `오늘 최고 ${deg(max)}, 최저 ${deg(min)}이고, ${rain}.${dustPart}`
      );
    }
    return `${dayName} ${where}날씨는 ${WMO[code] ?? "알 수 없음"}, 최고 ${deg(max)}, 최저 ${deg(min)}이고, ${rain}.`;
  } catch (err) {
    console.error("[weather]", err);
    return "지금은 날씨 정보를 가져오지 못했어요.";
  }
}
