/**
 * 날씨 질문 해석 비교: 낱말 규칙(planByRules) vs 로컬 모델(planByModel). 날씨 API는 부르지 않는다.
 * 실행: npx tsx --conditions=react-server --env-file=.env.local scripts/compare-weather-parser.ts
 */
import { planByModel, planByRules, type WeatherPlan } from "@/lib/weather/weather";

// 기준일: 2026-12-05 (토)
const NOW = new Date(2026, 11, 5, 10, 0);
type Want = { place: string | null; span: string; ask: string };
const CASES: [string, Want][] = [
  ["오늘 날씨 어때?", { place: null, span: "d0", ask: "overview" }],
  ["내일 날씨 알려줘", { place: null, span: "d1", ask: "overview" }],
  ["매일 날씨 알려줘", { place: null, span: "d1", ask: "overview" }],
  ["모레 비 와?", { place: null, span: "d2", ask: "rain" }],
  ["주말 날씨", { place: null, span: "weekend", ask: "overview" }],
  ["다음 주 날씨 어때?", { place: null, span: "next_week", ask: "overview" }],
  ["부산 날씨 어때?", { place: "부산", span: "d0", ask: "overview" }],
  ["미세먼지 어때?", { place: null, span: "d0", ask: "dust" }],
  ["내일 우산 챙겨야 돼?", { place: null, span: "d1", ask: "rain" }],
  ["화요일 날씨 어때?", { place: null, span: "d3", ask: "overview" }],
  ["다음 주 수요일 비 와?", { place: null, span: "d4", ask: "rain" }],
  ["12월 10일 날씨", { place: null, span: "d5", ask: "overview" }],
  ["강릉 내일 날씨", { place: "강릉", span: "d1", ask: "overview" }],
  ["양평군 주말 날씨 어때?", { place: "양평군", span: "weekend", ask: "overview" }],
  ["속초 가는데 비 와?", { place: "속초", span: "d0", ask: "rain" }],
  ["오늘 뭐 입고 나가지?", { place: null, span: "d0", ask: "overview" }],
  ["밖에 많이 추워?", { place: null, span: "d0", ask: "overview" }],
  ["글피 날씨", { place: null, span: "d3", ask: "overview" }],
];

const spanOf = (p: WeatherPlan) => (p.span.kind === "day" ? `d${p.span.offset}` : p.span.kind === "week" ? p.span.which : "unclear");
const ok = (p: WeatherPlan, w: Want) => (p.place ?? null) === w.place && spanOf(p) === w.span && p.ask === w.ask;
const show = (p: WeatherPlan) => `${p.place ?? "집"}/${spanOf(p)}/${p.ask}`;

(async () => {
  let r = 0;
  let m = 0;
  let total = 0;
  for (const [text, want] of CASES) {
    const rules = planByRules(text, NOW);
    const t = Date.now();
    const model = await planByModel(text, NOW);
    total += Date.now() - t;
    if (ok(rules, want)) r++;
    if (ok(model, want)) m++;
    const mark = (p: WeatherPlan) => (ok(p, want) ? "  " : "✗ ");
    console.log(`${text.padEnd(18)} 규칙 ${mark(rules)}${show(rules).padEnd(22)} 모델 ${mark(model)}${show(model)}`);
  }
  console.log(`\n규칙 ${r}/${CASES.length}, 모델 ${m}/${CASES.length}, 모델 평균 ${Math.round(total / CASES.length)}ms`);
})();
