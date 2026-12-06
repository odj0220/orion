import "server-only";

import { chatJson } from "@/lib/llm/ollama";
import { weekdayDate } from "@/lib/reminders/time";

/**
 * 날씨 — Open-Meteo (무료, API 키 없음, 클라우드 예외: 위치 좌표만 보낸다).
 * 위치: WEATHER_LAT, WEATHER_LON, WEATHER_PLACE (.env.local). 지역을 말하지 않으면 무조건 집 기준.
 * 질문 해석: 로컬 모델이 JSON(지역·날짜·묻는 것)으로 (WEATHER_PARSER=rules거나 모델이 실패하면 예전 낱말 규칙).
 * 대답 문장과 날짜 계산은 코드가 만든다 (LLM이 숫자를 지어내지 않게).
 * 표에 없는 국내 지역은 카카오 주소 검색(지역 이름만 전송)으로 좌표를 찾는다.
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

type Week = "weekend" | "this_week" | "next_week" | "week";
/** unclear: 특정한 날을 말한 것 같은데 코드가 날짜를 못 찾음 ("크리스마스 날씨") — 엉뚱한 날로 답하지 않고 되묻는다 */
type Span = { kind: "day"; offset: number } | { kind: "week"; which: Week } | { kind: "unclear" };
type Ask = "overview" | "rain" | "dust";

/** 질문 해석 결과: place는 말한 지역 이름 (없으면 null = 집) */
export interface WeatherPlan {
  place: string | null;
  span: Span;
  ask: Ask;
}

/** Open-Meteo가 주는 최대 예보 일수 */
const MAX_FORECAST_DAYS = 16;

/** "다음 주 날씨", "주말 날씨" — 기온 범위와 비/눈 오는 날만 짧게 */
function weekSummary(f: Forecast, which: Week, where: string): string {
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
  if (which === "weekend") {
    // 이번 주(월요일 시작)에 남은 토·일 — 일요일에 물으면 오늘만 (다음 주 토요일이 섞이지 않게)
    picked = days.slice(0, 7 - mondayOffset).filter((d) => d.date.getDay() === 6 || d.date.getDay() === 0);
    label = "이번 주말";
  } else if (which === "next_week") {
    const start = 7 - mondayOffset; // 다음 주 월요일까지 며칠
    picked = days.slice(start, start + 7);
    label = "다음 주";
  } else if (which === "this_week") {
    picked = days.slice(0, 7 - mondayOffset);
    label = "이번 주";
  } else {
    picked = days.slice(0, 7);
  }
  if (picked.length === 0) return `${label} 예보는 아직 나오지 않았어요.`;
  const min = Math.min(...picked.map((d) => d.min));
  const max = Math.max(...picked.map((d) => d.max));
  const wetDays = picked.filter((d) => d.pop >= 50).map((d) => `${WEEKDAYS[d.date.getDay()]}요일`);
  const partial = which === "next_week" && picked.length < 7 ? ` 예보는 ${WEEKDAYS[picked[picked.length - 1].date.getDay()]}요일까지만 나와 있어요.` : "";
  const wet = wetDays.length ? `비나 눈 소식은 ${wetDays.join(", ")}에 있어요.` : "비나 눈 소식은 없어요.";
  return `${label} ${where}기온은 최저 ${deg(min)}, 최고 ${deg(max)}이고, ${wet}${partial}`;
}

/** 낱말 규칙: 날씨를 묻는 말인지 */
export function isWeatherQuestion(text: string): boolean {
  return WEATHER.test(text) && !LOOKS_LIKE_REMINDER.test(text);
}

/** 예전 방식: 낱말 규칙으로 해석 (오늘/내일/모레, 주말/이번 주/다음 주, 표의 도시) */
export function planByRules(text: string, now = new Date()): WeatherPlan {
  // Whisper가 "내일"을 "매일"로 받아적는 일이 많다
  const t = text.replace(/매일/g, "내일");
  const place = placeIn(t)?.name ?? unknownPlace(t);
  let span: Span;
  const exact = exactDay(t, now);
  if (exact !== null) span = { kind: "day", offset: exact };
  else if (/주말/.test(t)) span = { kind: "week", which: "weekend" };
  else if (/다음\s*주/.test(t)) span = { kind: "week", which: "next_week" };
  else if (/이번\s*주/.test(t)) span = { kind: "week", which: "this_week" };
  else if (/일주일|주간/.test(t)) span = { kind: "week", which: "week" };
  else span = { kind: "day", offset: /모레/.test(t) ? 2 : /내일/.test(t) ? 1 : 0 };
  const ask: Ask = /미세\s*먼지|초미세/.test(t)
    ? "dust"
    : /우산|비\s*(?:와|올|오|소식)|눈\s*(?:와|올|오|소식)/.test(t) && !/날씨/.test(t)
      ? "rain"
      : "overview";
  return { place, span, ask };
}

const PROMPT = `너는 날씨 질문을 해석해. 사용자의 말을 보고 JSON으로만 답해.

place: 사용자가 말한 지역 이름 (예: "부산", "강릉", "양평군", "제주도"). 지역을 말하지 않았거나 집·우리 동네·여기면 빈 문자열.
when:
- "today" / "tomorrow" / "day_after"(모레)
- "date": 요일이나 날짜를 짚은 특정 날 ("화요일", "다음 주 수요일", "12월 10일", "글피") — 정확한 날짜는 따로 계산하니 when만 "date"로
- "weekend"(이번 주말) / "this_week"(이번 주 전체) / "next_week"(다음 주 전체) / "week"(앞으로 일주일)
날짜를 말하지 않으면 "today".
ask: "rain"(비·눈·우산만 물을 때) / "dust"(미세먼지만 물을 때) / "overview"(그 외: 날씨·기온·추위·옷차림 등)
`;

const SCHEMA = {
  type: "object",
  properties: {
    place: { type: "string" },
    when: { type: "string", enum: ["today", "tomorrow", "day_after", "date", "weekend", "this_week", "next_week", "week"] },
    ask: { type: "string", enum: ["overview", "rain", "dust"] },
  },
  required: ["place", "when", "ask"],
};

/** 오늘부터 며칠 뒤인지 */
function daysFrom(now: Date, y: number, m: number, d: number): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86_400_000);
}

/**
 * 말에 정확한 날이 있으면 코드가 정한다 (작은 모델이 요일 계산을 자주 틀린다: "화요일" → 일주일, "글피" → 다음 주).
 * "화요일", "다음 주 수요일", "12월 10일", "10일", "글피". 없으면 null.
 */
export function exactDay(text: string, now = new Date()): number | null {
  if (/글피/.test(text)) return 3;
  if (/내일\s*모레|모레/.test(text)) return 2;
  const wd = weekdayDate(text, now);
  if (wd) {
    const [y, m, d] = wd.split("-").map(Number);
    return daysFrom(now, y, m, d);
  }
  const md = /(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일(?!\s*(?:뒤|후|동안|간))/.exec(text);
  if (md && !/며칠|몇\s*일/.test(text)) {
    const day = Number(md[2]);
    const y = now.getFullYear();
    if (md[1]) {
      const off = daysFrom(now, y, Number(md[1]), day);
      return off >= 0 ? off : daysFrom(now, y + 1, Number(md[1]), day); // 12월에 "1월 3일"
    }
    const off = daysFrom(now, y, now.getMonth() + 1, day);
    return off >= 0 ? off : daysFrom(now, y, now.getMonth() + 2, day); // 이번 달에 지난 날이면 다음 달
  }
  return null;
}

/** 로컬 모델이 지역·대략의 때·묻는 것을 JSON으로. 정확한 날짜는 코드가 정한다 */
export async function planByModel(raw: string, now = new Date()): Promise<WeatherPlan> {
  // Whisper가 "내일"을 "매일"로 받아적는 일이 많다
  const text = raw.replace(/매일/g, "내일");
  const r = await chatJson<{ place?: string; when?: string; date?: string; ask?: string }>(
    [
      { role: "system", content: PROMPT },
      { role: "user", content: text },
    ],
    SCHEMA,
  );
  const place = (r.place ?? "").trim();
  const ask: Ask = r.ask === "rain" || r.ask === "dust" ? r.ask : "overview";
  const weeks: Record<string, Week> = { weekend: "weekend", this_week: "this_week", next_week: "next_week", week: "week" };
  let span: Span;
  const exact = exactDay(text, now);
  if (exact !== null) span = { kind: "day", offset: exact };
  else if (r.when && weeks[r.when]) span = { kind: "week", which: weeks[r.when] };
  else if (r.when === "tomorrow") span = { kind: "day", offset: 1 };
  else if (r.when === "day_after") span = { kind: "day", offset: 2 };
  else if (r.when === "date") span = { kind: "unclear" };
  else span = { kind: "day", offset: 0 };
  return { place: place && !isHome(place) ? place : null, span, ask };
}

/** 모델이 "집", "우리 동네", 집 동네 이름을 지역으로 낸 경우 */
function isHome(place: string): boolean {
  const p = place.replace(/\s+/g, "");
  const home = (process.env.WEATHER_PLACE ?? "").replace(/\s+/g, "");
  return /^(?:집|우리집|우리동네|동네|여기|이곳)$/.test(p) || (home !== "" && (p === home || home.endsWith(p) || p.endsWith(home)));
}

/** 표에 없는 국내 지역: 카카오 주소 검색 (지역 이름만 보낸다). 키가 없거나 못 찾으면 null */
async function kakaoPlace(name: string): Promise<{ name: string; lat: number; lon: number } | null> {
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) return null;
  try {
    const res = await fetch(`https://dapi.kakao.com/v2/local/search/address.json?query=${encodeURIComponent(name)}&size=1`, {
      headers: { Authorization: `KakaoAK ${key}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const doc = ((await res.json()) as { documents?: { x: string; y: string }[] }).documents?.[0];
    return doc ? { name, lat: Number(doc.y), lon: Number(doc.x) } : null;
  } catch {
    return null;
  }
}

async function resolvePlace(name: string): Promise<{ name: string; lat: number; lon: number } | null> {
  return placeIn(name) ?? (await kakaoPlace(name));
}

function dayLabel(offset: number, now: Date): string {
  if (offset <= 2) return ["오늘", "내일", "모레"][offset];
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEKDAYS[d.getDay()]}요일`;
}

/** 질문 해석 방식: "model"(로컬 모델, 기본) 또는 "rules"(낱말 규칙) */
export type WeatherParser = "model" | "rules";

/** force: 기능 판별(LLM)이 이미 날씨로 골랐으면 낱말 규칙을 건너뛴다 */
export async function handleWeatherIntent(
  text: string,
  force = false,
  parser: WeatherParser = process.env.WEATHER_PARSER === "rules" ? "rules" : "model",
  now = new Date(),
): Promise<string | null> {
  if (!force && !isWeatherQuestion(text)) return null;

  const plan =
    parser === "model"
      ? await planByModel(text, now).catch((err) => {
          console.error("[weather] 모델 해석 실패, 낱말 규칙으로:", err instanceof Error ? err.message : err);
          return planByRules(text, now);
        })
      : planByRules(text, now);
  console.log("[weather]", JSON.stringify({ ...plan, place: plan.place ? "(지역)" : null }));

  // 지역을 말하지 않으면 무조건 집 기준 (소유자 요청)
  let other: { name: string; lat: number; lon: number } | null = null;
  if (plan.place) {
    other = await resolvePlace(plan.place);
    if (!other) return `${plan.place} 지역은 아직 날씨를 찾을 수 없어요. 주요 도시나 집 날씨는 알려드릴 수 있어요.`;
  }
  const lat = other?.lat ?? process.env.WEATHER_LAT;
  const lon = other?.lon ?? process.env.WEATHER_LON;
  if (!lat || !lon) return "아직 어느 동네 날씨를 볼지 설정되지 않았어요.";
  const place = other?.name ?? (process.env.WEATHER_PLACE || "");
  const where = place ? `${place} ` : "";

  if (plan.span.kind === "unclear") return "어느 날 날씨인지 요일이나 날짜로 다시 말씀해 주세요.";
  if (plan.span.kind === "day" && plan.span.offset >= MAX_FORECAST_DAYS) {
    return `날씨 예보는 ${MAX_FORECAST_DAYS - 1}일 뒤까지만 나와요.`;
  }

  try {
    const base = `latitude=${lat}&longitude=${lon}&timezone=Asia%2FSeoul`;
    const daily = "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max";
    if (plan.span.kind === "week") {
      return weekSummary(await getJson<Forecast>(`https://api.open-meteo.com/v1/forecast?${base}&forecast_days=10${daily}`), plan.span.which, where);
    }
    const day = plan.span.offset;
    const [f, air] = await Promise.all([
      getJson<Forecast>(
        `https://api.open-meteo.com/v1/forecast?${base}&forecast_days=${Math.max(3, day + 1)}` +
          "&current=temperature_2m,apparent_temperature,weather_code" +
          daily,
      ),
      getJson<{ current: { pm10: number; pm2_5: number } }>(
        `https://air-quality-api.open-meteo.com/v1/air-quality?${base}&current=pm10,pm2_5`,
      ).catch(() => null),
    ]);

    // 미세먼지는 지금 값만 있다
    if (plan.ask === "dust") {
      if (!air) return "지금은 미세먼지 정보를 가져오지 못했어요.";
      const { pm10, pm2_5 } = air.current;
      return `지금 미세먼지는 ${dustGrade(pm10, pm2_5)}이에요. 미세먼지 ${Math.round(pm10)}, 초미세먼지 ${Math.round(pm2_5)}이에요.`;
    }

    if (day >= f.daily.time.length) return `날씨 예보는 ${f.daily.time.length - 1}일 뒤까지만 나와요.`;
    const dayName = dayLabel(day, now);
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

    // 우산/비/눈만 물으면 그것만
    if (plan.ask === "rain") return other ? `${dayName} ${other.name}에는 ${rain}.` : `${dayName}은 ${rain}.`;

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
