/**
 * 구글 타임라인 내보내기 파일(Timeline.json)을 Orion 타임라인에 넣는다.
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/import-google-timeline.ts ~/Downloads/Timeline.json
 * 장소 이름(카카오) → 로컬 DB → 클라우드 visits → 임베딩. 같은 파일을 다시 넣어도 중복되지 않는다.
 * 원본 파일은 저장소 밖에 두고, 다 넣은 뒤 지워도 된다.
 */
import { readFileSync } from "node:fs";

import { parseGoogleTimeline } from "../src/lib/timeline/google";
import { embedPending, importGoogleVisits } from "../src/lib/timeline/sync";

const file = process.argv[2];
if (!file) {
  console.error("사용법: scripts/import-google-timeline.ts <Timeline.json>");
  process.exit(1);
}

const visits = parseGoogleTimeline(JSON.parse(readFileSync(file, "utf8")));
const first = visits[0] ? new Date(visits[0].start).toLocaleDateString("ko-KR") : "-";
const last = visits.length ? new Date(visits[visits.length - 1].start).toLocaleDateString("ko-KR") : "-";
console.log(`머문 곳 ${visits.length}건 (${first} ~ ${last})`);

async function main() {
  let shown = 0;
  await importGoogleVisits(visits, (done, total) => {
    const pct = Math.floor((done / total) * 100);
    if (pct >= shown + 10 || done === total) {
      shown = pct;
      console.log(`  장소 이름 붙이는 중 ${pct}% (장소 ${done}/${total}곳)`);
    }
  });
  console.log("임베딩 만드는 중...");
  console.log(`완료: 임베딩 ${await embedPending()}건`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
