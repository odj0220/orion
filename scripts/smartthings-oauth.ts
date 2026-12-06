/**
 * SmartThings OAuth 처음 로그인 (한 번만, 또는 30일 넘게 못 써서 끊겼을 때).
 * 준비: .env.local에 SMARTTHINGS_CLIENT_ID, SMARTTHINGS_CLIENT_SECRET, SMARTTHINGS_REDIRECT_URI (앱 등록 때 넣은 주소와 똑같이)
 * 실행: npx tsx --env-file=.env.local scripts/smartthings-oauth.ts
 *  1) 출력된 주소를 브라우저로 열어 삼성 계정으로 로그인·허용
 *  2) 이동한 페이지의 주소창 전체(code=... 포함)를 복사해 붙여넣기
 * 토큰은 화면에 출력하지 않고 파일(권한 600)에만 저장한다.
 */
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

import { AUTHORIZE_URL, requestTokens, saveTokens, SCOPES, tokenFile } from "../src/lib/smarthome/oauth";

(async () => {
  const id = process.env.SMARTTHINGS_CLIENT_ID;
  const redirect = process.env.SMARTTHINGS_REDIRECT_URI;
  if (!id || !process.env.SMARTTHINGS_CLIENT_SECRET || !redirect) {
    console.error(".env.local에 SMARTTHINGS_CLIENT_ID, SMARTTHINGS_CLIENT_SECRET, SMARTTHINGS_REDIRECT_URI를 넣어 주세요.");
    process.exit(1);
  }
  const state = randomBytes(12).toString("hex");
  const url = `${AUTHORIZE_URL}?${new URLSearchParams({ client_id: id, response_type: "code", redirect_uri: redirect, scope: SCOPES.join(" "), state })}`;
  console.log("\n1) 이 주소를 브라우저로 열어 로그인하고 허용하세요:\n");
  console.log(url);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pasted = (await rl.question("\n2) 이동한 페이지의 주소 전체를 붙여넣으세요: ")).trim();
  rl.close();

  let code = pasted;
  try {
    const back = new URL(pasted);
    if (back.searchParams.get("state") !== state) throw new Error("state가 다릅니다. 방금 출력한 주소로 다시 해 주세요.");
    code = back.searchParams.get("code") ?? "";
  } catch (err) {
    if (err instanceof Error && /state/.test(err.message)) throw err;
    // 주소가 아니라 code만 붙여넣은 경우
  }
  if (!code) throw new Error("code를 찾지 못했어요.");

  const tokens = await requestTokens({ grant_type: "authorization_code", code, redirect_uri: redirect });
  saveTokens(tokens);
  console.log(`\n완료: ${tokenFile()} 에 저장했어요. 이제 scripts/install-autostart.sh 를 다시 실행하세요.`);
})().catch((err) => {
  console.error("실패:", err instanceof Error ? err.message : err);
  process.exit(1);
});
