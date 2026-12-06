/**
 * 기능 고르기 비교: 낱말 규칙(routeByRules) vs 로컬 모델(routeByModel).
 * 기기를 조작하거나 알림을 만들지 않는다 (어느 기능인지만 고른다).
 * 실행: npx tsx --conditions=react-server --env-file=.env.local scripts/compare-intent-router.ts
 */
import { routeByModel, routeByRules, type Feature } from "@/lib/intent/router";

const CASES: [string, Feature][] = [
  // 알림
  ["내일 아침 7시에 알람 맞춰줘", "reminder"],
  ["6시 반에 일어나야 돼", "reminder"],
  ["30분 뒤에 빨래 꺼내라고 말해줘", "reminder"],
  ["오늘 일정 뭐 있어?", "reminder"],
  ["치과 알림 취소해줘", "reminder"],
  ["금요일 저녁에 엄마한테 전화하는 거 잊지 않게 해줘", "reminder"],
  // 음악
  ["퇴사할께여 틀어줘", "music"],
  ["아이유 노래 듣고 싶어", "music"],
  ["노래 좀 줄여줘", "music"],
  ["다음 곡", "music"],
  ["음악 꺼줘", "music"],
  ["신나는 거 아무거나 틀어봐", "music"],
  // 스마트홈
  ["거실 에어컨 꺼줘", "home"],
  ["보일러 몇 도야?", "home"],
  ["집이 좀 추운데 난방 올려줘", "home"],
  ["빨래 다 됐어?", "home"],
  ["커튼 열어줘", "home"],
  // 날씨
  ["우산 챙겨야 돼?", "weather"],
  ["내일 날씨 어때?", "weather"],
  ["밖에 많이 추워?", "weather"],
  ["오늘 뭐 입고 나가지?", "weather"],
  ["미세먼지 어때?", "weather"],
  // 시각
  ["지금 몇 시야?", "clock"],
  ["오늘 무슨 요일이지?", "clock"],
  ["오늘 며칠이야?", "clock"],
  // 위치 기록
  ["지난주에 어디 갔었지?", "timeline"],
  ["일본 여행 언제 갔었어?", "timeline"],
  ["작년에 병원 몇 번 갔어?", "timeline"],
  // 대화
  ["재밌는 얘기 해줘", "chat"],
  ["요즘 환율 어때?", "chat"],
  ["고마워", "chat"],
  ["김치찌개 맛있게 끓이는 법 알려줘", "chat"],
  ["일정한 속도로 걷는 게 좋아?", "chat"],
  ["내일 시험인데 너무 떨려", "chat"],
];

(async () => {
  let rulesOk = 0;
  let modelOk = 0;
  let total = 0;
  for (const [text, want] of CASES) {
    const rules = routeByRules(text).feature;
    const t = Date.now();
    const model = (await routeByModel(text)).feature;
    const ms = Date.now() - t;
    total += ms;
    if (rules === want) rulesOk++;
    if (model === want) modelOk++;
    const mark = (f: Feature) => (f === want ? "  " : "✗ ");
    console.log(`${text.padEnd(30)} 정답 ${want.padEnd(8)} 규칙 ${mark(rules)}${rules.padEnd(8)} 모델 ${mark(model)}${model.padEnd(8)} ${ms}ms`);
  }
  console.log(`\n규칙 ${rulesOk}/${CASES.length}, 모델 ${modelOk}/${CASES.length}, 모델 평균 ${Math.round(total / CASES.length)}ms`);
})();
