import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * SmartThings OAuth: 개인 토큰(24시간) 대신, 한 번 로그인해 두면 스스로 갱신한다.
 *  - 접근 토큰은 24시간, 갱신 토큰은 30일 (쓸 때마다 새 갱신 토큰으로 바뀐다)
 *  - 1시간마다 연결을 확인하므로, 접근 토큰이 만료되기 전에 계속 갱신돼 30일이 끊기지 않는다
 * 앱 정보: SMARTTHINGS_CLIENT_ID / SMARTTHINGS_CLIENT_SECRET (.env.local)
 * 토큰 파일: ~/Library/Application Support/Orion/smartthings-oauth.json (계속 바뀌므로 .env.local이 아니라 파일에, 권한 600)
 * 처음 로그인: scripts/smartthings-oauth.ts
 */

export const TOKEN_URL = "https://api.smartthings.com/oauth/token";
export const AUTHORIZE_URL = "https://api.smartthings.com/oauth/authorize";
export const SCOPES = ["r:devices:*", "x:devices:*", "r:locations:*"];

/** 만료되기 이만큼 전에 미리 갱신한다 */
const REFRESH_EARLY_MS = 30 * 60_000;

export interface OAuthTokens {
  access_token: string;
  refresh_token: string;
  /** 접근 토큰 만료 시각 (ms) */
  expires_at: number;
}

export function tokenFile(): string {
  return process.env.SMARTTHINGS_OAUTH_FILE || join(homedir(), "Library/Application Support/Orion/smartthings-oauth.json");
}

export function oauthConfigured(): boolean {
  return Boolean(process.env.SMARTTHINGS_CLIENT_ID && process.env.SMARTTHINGS_CLIENT_SECRET);
}

export function readTokens(file = tokenFile()): OAuthTokens | null {
  try {
    const t = JSON.parse(readFileSync(file, "utf8")) as Partial<OAuthTokens>;
    return t.access_token && t.refresh_token && t.expires_at ? (t as OAuthTokens) : null;
  } catch {
    return null;
  }
}

export function saveTokens(t: OAuthTokens, file = tokenFile()): void {
  mkdirSync(dirname(file), { recursive: true });
  // 쓰다 끊겨도 기존 파일이 깨지지 않게 임시 파일에 쓴 뒤 바꿔치기
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(t), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export function needsRefresh(t: OAuthTokens, now = Date.now()): boolean {
  return t.expires_at - now < REFRESH_EARLY_MS;
}

/** 토큰 요청 (처음 로그인의 code 교환과 갱신에 같이 쓴다) */
export async function requestTokens(params: Record<string, string>, now = Date.now()): Promise<OAuthTokens> {
  const id = process.env.SMARTTHINGS_CLIENT_ID ?? "";
  const secret = process.env.SMARTTHINGS_CLIENT_SECRET ?? "";
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ client_id: id, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  // 응답 본문에는 토큰이 들어 있을 수 있어 오류 메시지에는 상태 코드와 오류 종류만 남긴다
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !data.access_token || !data.refresh_token) {
    throw new Error(`SmartThings 토큰 요청 실패 (${res.status}${data.error ? `, ${data.error}` : ""})`);
  }
  return { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: now + (data.expires_in ?? 86_400) * 1000 };
}

let refreshing: Promise<OAuthTokens> | null = null;

/** 쓸 수 있는 접근 토큰. 곧 만료되면 갱신해서 파일에 저장한다 (동시에 여러 번 갱신하지 않게 한 번만) */
export async function oauthAccessToken(): Promise<string | null> {
  const t = readTokens();
  if (!t) return null;
  if (!needsRefresh(t)) return t.access_token;
  refreshing ??= requestTokens({ grant_type: "refresh_token", refresh_token: t.refresh_token })
    .then((fresh) => {
      saveTokens(fresh);
      console.log("[home] SmartThings 토큰 갱신, 다음 만료", new Date(fresh.expires_at).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }));
      return fresh;
    })
    .finally(() => {
      refreshing = null;
    });
  return (await refreshing).access_token;
}
