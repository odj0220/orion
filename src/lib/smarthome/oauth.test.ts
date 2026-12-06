import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { needsRefresh, oauthAccessToken, readTokens, requestTokens, saveTokens } from "./oauth";

const dir = mkdtempSync(join(tmpdir(), "st-oauth-"));
const file = join(dir, "tokens.json");

beforeEach(() => {
  process.env.SMARTTHINGS_OAUTH_FILE = file;
  process.env.SMARTTHINGS_CLIENT_ID = "id";
  process.env.SMARTTHINGS_CLIENT_SECRET = "secret";
});
afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: object) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("토큰 파일", () => {
  it("저장하고 다시 읽는다 (본인만 읽을 수 있게 600)", () => {
    saveTokens({ access_token: "a", refresh_token: "r", expires_at: 123 });
    expect(readTokens()).toEqual({ access_token: "a", refresh_token: "r", expires_at: 123 });
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
  it("만료 30분 전부터 갱신한다", () => {
    const t = { access_token: "a", refresh_token: "r", expires_at: 1_000_000_000 };
    expect(needsRefresh(t, t.expires_at - 60 * 60_000)).toBe(false);
    expect(needsRefresh(t, t.expires_at - 10 * 60_000)).toBe(true);
  });
});

describe("requestTokens", () => {
  it("앱 정보로 Basic 인증하고 만료 시각을 계산한다", async () => {
    const fetchMock = reply(200, { access_token: "A", refresh_token: "R", expires_in: 86_400 });
    vi.stubGlobal("fetch", fetchMock);
    expect(await requestTokens({ grant_type: "refresh_token", refresh_token: "r" }, 0)).toEqual({ access_token: "A", refresh_token: "R", expires_at: 86_400_000 });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("id:secret").toString("base64")}`);
  });
  it("실패하면 토큰 없이 상태와 오류 종류만 알린다", async () => {
    vi.stubGlobal("fetch", reply(401, { error: "invalid_grant" }));
    await expect(requestTokens({ grant_type: "refresh_token", refresh_token: "r" })).rejects.toThrow("401, invalid_grant");
  });
});

describe("oauthAccessToken", () => {
  it("아직 유효하면 그대로 쓴다", async () => {
    saveTokens({ access_token: "a", refresh_token: "r", expires_at: Date.now() + 3 * 3600_000 });
    vi.stubGlobal("fetch", vi.fn());
    expect(await oauthAccessToken()).toBe("a");
  });
  it("곧 만료되면 갱신하고 새 갱신 토큰을 저장한다", async () => {
    saveTokens({ access_token: "a", refresh_token: "r", expires_at: Date.now() + 60_000 });
    vi.stubGlobal("fetch", reply(200, { access_token: "A2", refresh_token: "R2", expires_in: 86_400 }));
    expect(await oauthAccessToken()).toBe("A2");
    expect(readTokens()?.refresh_token).toBe("R2");
  });
});
